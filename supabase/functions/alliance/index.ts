// ============================================================
//  ALLIANCE TRACKER — SUPABASE EDGE FUNCTION
//  File: supabase/functions/alliance/index.ts
//
//  Deploy:
//    supabase functions deploy alliance --no-verify-jwt
//
//  Environment variables needed (set in Supabase Dashboard →
//  Project Settings → Edge Functions → Secrets):
//    SUPABASE_URL            (auto-provided)
//    SUPABASE_SERVICE_ROLE_KEY (auto-provided)
//    ADMIN_EMAILS            comma-separated list (bootstrap fallback)
//    SUPER_ADMIN_EMAILS      comma-separated list (bootstrap fallback)
//
//  Fine-grained roles (Super Admin / Drops Handler / Admin / Restricted)
//  are stored on roster.role and managed in-app via the Roster page
//  (super admin only) — see the "Roles" section below. ADMIN_EMAILS/
//  SUPER_ADMIN_EMAILS still work as a permanent bootstrap so the
//  original admins can't lock themselves out.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ── Config (mirrors GAS CONFIG) ───────────────────────────────
const ADMIN_EMAILS = (Deno.env.get('ADMIN_EMAILS') || 'retisoverminetwom@gmail.com,hopesanddreams2294@gmail.com,huggableimo@gmail.com').split(',').map(e => e.trim()).filter(Boolean);
const SUPER_ADMIN_EMAILS = (Deno.env.get('SUPER_ADMIN_EMAILS') || 'retisoverminetwom@gmail.com').split(',').map(e => e.trim()).filter(Boolean);

const GROUP_WINDOW_MS = 4 * 60 * 60 * 1000;

// A member can only submit attendance for a boss/mini if a scheduled
// event for it actually started (or, for Siege, ended) within this many
// ms ago — see checkAttendanceEligibility() below.
const ATTENDANCE_WINDOW_MS = 3 * 60 * 60 * 1000;

// ── Summoned bosses ────────────────────────────────────────────
// A summoned boss is a player-triggered extra spawn of one of the bosses
// below. It is stored as its own event whose event_id starts with
// SUM_ (real events are EVT_...), so every downstream consumer that already
// groups by event_id (runs, late-linking, dedupe, loot splits) keeps a
// summon completely separate from the real boss of the same name.
// Members pick the exact summon they attended on the Attendance page
// (see get_active_summons), so a real spawn and a summon (or two quick
// summons) can never be confused for each other.
const SUMMON_ID_PREFIX = 'SUM_';
const SUMMON_WINDOW_MS = 60 * 60 * 1000;              // attendance open for 1h after the summon
const SUMMON_DUPLICATE_GUARD_MS = 5 * 60 * 1000;      // same boss summoned again within 5 min -> ask "separate summon?"
// Points multiplier for summoned attendance. 0 = summons are loot-split
// only (no points), 1 = same points as the real boss. Player-triggered
// spawns can be repeated at will, so default 0 keeps the points economy
// from being farmed. Change to 1 to award full points.
const SUMMON_POINT_MULTIPLIER = 0;
const SUMMONABLE_BOSSES = new Set(['Illust', 'Barslaf', 'BIGMAMA', 'Ukpana', 'Darlene', 'Sephia', 'Faith', 'Billiard', 'Devilang']);
function isSummonEventId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith(SUMMON_ID_PREFIX);
}

// ── Web Push config (see push_subscriptions/notification_prefs below) ──
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY: generate once with
//   npx web-push generate-vapid-keys
// and store both as Supabase Edge Function secrets. VAPID_SUBJECT should
// be a mailto: address (any real inbox — used by push services to
// contact you if they need to, never shown to members).
// CRON_SECRET: any random string — shared between this function and the
// pg_cron job so notify_tick can't be called by a random outsider.
const VAPID_PUBLIC_KEY  = Deno.env.get('VAPID_PUBLIC_KEY')  || '';
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') || '';
const VAPID_SUBJECT      = Deno.env.get('VAPID_SUBJECT')      || 'mailto:admin@example.com';
const CRON_SECRET         = Deno.env.get('CRON_SECRET')         || '';

const BOSS_CATEGORIES = [
  {
    category: 'Raid Bosses', emoji: '⚔️',
    bosses: [
      { name: 'BIGMAMA',    points: 2,  emoji: '🐍' },
      { name: 'Ukpana',     points: 2,  emoji: '😈' },
      { name: 'Barslaf',    points: 4,  emoji: '☃️' },
      { name: 'Illust',     points: 10, emoji: '☃️' },
      { name: 'Sephia',     points: 5,  emoji: '🐕' },
      { name: 'Aiyo',       points: 7,  emoji: '🪴' },
      { name: 'Darlene',    points: 4,  emoji: '🪴' },
      { name: 'Caligo',     points: 25, emoji: '🪴' },
      { name: 'Platanista', points: 20, emoji: '🐳' },
      { name: 'Siege',      points: 50, emoji: '🏰' },
    ]
  },
  {
    category: 'Mini Bosses', emoji: '🗡️',
    bosses: [
      { name: 'Devilang',  points: 1, emoji: '😈' },
      { name: 'Actaemon',  points: 2, emoji: '🦌' },
      { name: 'Billiard',  points: 5, emoji: '🎱' },
      { name: 'Faith',     points: 5, emoji: '👻' },
      { name: 'Soul Lich', points: 2, emoji: '🌳' },
    ]
  },
  {
    category: 'Library Bosses', emoji: '📚',
    bosses: [
      { name: 'Library Boss', points: 3, emoji: '📖' },
    ]
  },
  // Temporary event content — lives for a few weeks around a game event,
  // then goes dormant for months. Visibility is controlled at runtime via
  // event_boss_settings (Settings page, Super Admin only) rather than by
  // editing this list, so it can be toggled without a redeploy — see
  // getConfig(), which filters this category down (or removes it
  // entirely if both are hidden) before sending config to the client.
  {
    category: 'Event Bosses', emoji: '🎉',
    bosses: [
      { name: 'Summer Sephia', points: 1, emoji: '☀️' },
      { name: 'Kooby Dic',     points: 0, emoji: '🐶' },
    ]
  },
];

const BOSS_DROPS: Record<string, string[]> = {
  'BIGMAMA':      ['Mother Nature','Weap S','Arm S'],
  'Ukpana':       ['Passionate Cloak','Harden Body 2','Chainstrike 4','Swamp Treasure','Weap S','Arm S'],
  'Barslaf':      ['Snowfield Treasure','Broken Necklace','Weap S','Arm S'],
  'Illust':       ['Breath','Mercy Rune','Penitence Rune','Resurrection Rune','Atonement Rune','Weap S','Arm S'],
  'Sephia':       ['5 Color Leather','Execution Rune','Torture Rune','Bio Magic Rune','Corruption Rune','Weap S','Arm S'],
  'Aiyo':         ['Aiyo Orb','Aiyo Glove','Weap S','Arm S','Weap SS','Arm SS'],
  'Darlene':      ['Faded Ring','Maze Treasure','Weap S','Arm S'],
  'Caligo':       ['Caligo Hand','Caligo Scales','Caligo Glove','Caligo Boots','Otherworld Belt','Weap S','Arm S'],
  'Platanista':   ['Surge Cycle','Giant Rune','Depredation Rune','Judgement Rune','Supremacy Rune','Weap S','Arm S','Weap SS','Arm SS'],
  'Siege':        [],
  'Devilang':     ['Wingwing Boots'],
  'Actaemon':     ['Relic of Infinity','Actaemon Horn','Weap S','Arm S'],
  'Billiard':     ['Spartan Shield','Execution Rune','Torture Rune','Bio Magic Rune','Corruption Rune','Weap S','Arm S'],
  'Faith':        ['Breath','Mercy Rune','Penitence Rune','Resurrection Rune','Atonement Rune','Weap S','Arm S'],
  'Soul Lich':    ['Surge Cycle','Tree Armor', ' Legacy of the Steel Wind', 'Weap S', 'Arm S'],
  'Library Boss': ['Broken Oath','Rune Piece','Pure Knowledge'],
  'Summer Sephia': ['Weap S','Arm S'],
  'Kooby Dic':     ['Weap S','Arm S'],
};

// ── Boss point lookup ─────────────────────────────────────────
const BOSS_POINTS: Record<string, number> = {};
BOSS_CATEGORIES.forEach(cat => cat.bosses.forEach(b => { BOSS_POINTS[b.name] = b.points; }));

// ── Minimum character level required for attendance credit ─────
// A flat number applies to every class. An object maps char_class ->
// its own minimum level, for the few bosses where the requirement
// differs by class (currently just Platanista: Magicians need less
// than Warriors/Rangers/Breakers). A boss with no entry here has no
// level requirement (Siege has its own uniform entry; Summer Sephia,
// Kooby Dic, Maintenance, and Library Boss's per-instance bosses use
// the shared 'Library Boss' key below and are intentionally omitted
// where the alliance doesn't gate them).
const BOSS_LEVEL_REQ: Record<string, number | Record<string, number>> = {
  'BIGMAMA': 46, 'Ukpana': 46, 'Barslaf': 46, 'Illust': 46, 'Sephia': 46,
  'Aiyo': 46, 'Darlene': 46, 'Caligo': 46,
  'Platanista': { Warrior: 48, Ranger: 48, Breaker: 48, Magician: 40 },
  'Soul Lich': 46, 'Library Boss': 48,
  'Faith': 46, 'Billiard': 46, 'Actaemon': 46, 'Devilang': 30,
  'Siege': 30,
};
function levelReqForBoss(boss: string, charClass: string): number {
  const req = BOSS_LEVEL_REQ[boss];
  if (req == null) return 0;
  if (typeof req === 'number') return req;
  return req[charClass] ?? 0;
}

// ── Notification grouping — which settings-page toggle a boss falls
// under. "Mini Bosses" category -> mini notifications; everything else
// (Raid Bosses, Library Bosses) -> boss notifications.
const NOTIF_GROUP: Record<string, 'boss' | 'mini'> = {};
BOSS_CATEGORIES.forEach(cat => cat.bosses.forEach(b => {
  NOTIF_GROUP[b.name] = cat.category === 'Mini Bosses' ? 'mini' : 'boss';
}));
function notifGroupForBoss(boss: string): 'boss' | 'mini' {
  return NOTIF_GROUP[boss] || 'boss';
}

// ── Boss event duration by category ────────────────────────────
// Fixed fight-window lengths, not admin-editable: Raid Bosses = 5min,
// Mini Bosses = 2min, Library Bosses = 3min. Computed server-side so a
// tampered or stale client payload can never override it.
const CATEGORY_DURATION_MINUTES: Record<string, number> = {
  'Raid Bosses': 5, 'Mini Bosses': 2, 'Library Bosses': 5,
};
const BOSS_DURATION_MINUTES: Record<string, number> = {};
BOSS_CATEGORIES.forEach(cat => cat.bosses.forEach(b => {
  BOSS_DURATION_MINUTES[b.name] = CATEGORY_DURATION_MINUTES[cat.category] ?? 5;
}));
function durationForBoss(boss: string): number {
  return BOSS_DURATION_MINUTES[boss] ?? 5;
}

// Bosses/events whose duration is manually set by the admin (start +
// end time) instead of being derived from a fixed boss category —
// currently just Maintenance windows, which vary in length every time.
// Everything else keeps ignoring client-sent duration (see durationForBoss).
const MANUAL_DURATION_BOSSES = new Set(['Maintenance']);

// Bosses exempt from the normal submission restrictions — no per-window
// duplicate-submission cooldown (see submitAttendance) and no requirement
// that a recent scheduled event exists (see checkAttendanceEligibility).
// Currently just Kooby Dic: it can spawn several times within minutes, so
// a member legitimately needs to log the same char+boss repeatedly in
// quick succession, which the normal GROUP_WINDOW_MS-based dedupe would
// otherwise block for 4h after the first submission. Since submissions
// for these bosses are never deduped, the Drops confirm popup shows every
// individual submission rather than one row per unique character — see
// getGroupedRuns/buildRun's `submissions` field.
const NO_COOLDOWN_BOSSES = new Set(['Kooby Dic']);
function resolveEventDuration(boss: string, clientDuration: unknown): number {
  if (MANUAL_DURATION_BOSSES.has(boss)) {
    const n = Number(clientDuration);
    if (Number.isFinite(n) && n > 0 && n <= 1440) return Math.round(n);
    return 60; // sane fallback if the client sends something bogus
  }
  return durationForBoss(boss);
}

// ── Nickname / display-name resolution ─────────────────────────
// Everywhere in the app that used to show a raw email now shows
// "Nickname (FirstIGN)" instead (falling back gracefully if either
// piece is missing). The only screen allowed to show a raw email at
// all is the admin Roster page, and even there it's blurred for
// plain admins — only a super admin sees it in the clear.
async function resolveDisplayNames(supabase: ReturnType<typeof db>, emails: string[]): Promise<Record<string, { nickname: string; ign: string; display: string }>> {
  const uniq = [...new Set(emails.filter(Boolean))];
  if (!uniq.length) return {};

  const [{ data: rosterRows }, { data: charRows }] = await Promise.all([
    supabase.from('roster').select('email, nickname').in('email', uniq),
    supabase.from('characters').select('email, ign, char_id, created_at').in('email', uniq).order('created_at', { ascending: true }),
  ]);

  const nicknameByEmail: Record<string, string> = {};
  (rosterRows || []).forEach(r => { if (r.nickname) nicknameByEmail[r.email] = r.nickname; });

  // First character *registered* (oldest created_at) — char_id can't be
  // used for this, it's 'CHAR_' + a random UUID, so sorting by it was
  // effectively a random pick, not the actual registration order.
  const firstIgnByEmail: Record<string, string> = {};
  (charRows || [])
    .forEach(c => { if (!firstIgnByEmail[c.email]) firstIgnByEmail[c.email] = c.ign; });

  const out: Record<string, { nickname: string; ign: string; display: string }> = {};
  for (const e of uniq) {
    const nick = nicknameByEmail[e] || '';
    const ign  = firstIgnByEmail[e] || '';
    out[e] = { nickname: nick, ign, display: nick && ign ? `${nick} (${ign})` : (nick || ign || 'Unknown Member') };
  }
  return out;
}

async function updateNickname(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!email) return { error: 'No email provided' };
  let nickname = (data.nickname as string || '').trim();
  if (nickname.length > 10) return { error: 'Nickname must be 10 characters or fewer.' };

  const { error } = await supabase.from('roster').update({ nickname }).eq('email', email);
  if (error) throw error;
  return { success: true, nickname };
}

// ── Roles ────────────────────────────────────────────────────
// Four-tier hierarchy, stored on roster.role (nullable — a null role is
// a plain Member): 'super_admin' > 'drops_handler' / 'admin' (parallel,
// see below) > 'restricted'. ADMIN_EMAILS/SUPER_ADMIN_EMAILS remain as a
// hardcoded bootstrap fallback (e.g. so the original admins never lock
// themselves out if the roster row is missing/misconfigured) — the
// roster.role column is the source of truth for anyone super admin has
// explicitly assigned a role to.
//
// Permission summary:
//   super_admin    — everything, incl. Inventory/Payouts/Roster pages
//                    and granting/revoking roles
//   drops_handler  — can additionally confirm runs / register drops
//                    (on top of baseline admin-ish access below)
//   admin          — announcements, KOS list edits, sees the Drops
//                    page/tables/popup UI, but cannot confirm/save a run
//   pk_officer     — normal member PLUS can add/remove/edit rows on the KOS
//                    list (nothing else). Sits above Member, below Admin
//   restricted     — normal member, EXCEPT cannot submit attendance
type Role = 'super_admin' | 'drops_handler' | 'admin' | 'pk_officer' | 'restricted' | null;

// Request-scoped memo: db() builds a fresh client for every request, so a
// WeakMap keyed on that client lives exactly as long as one request. A single
// admin login runs ~25 role checks (isAdmin/isSuperAdmin/... each call this);
// without the memo every one is its own `roster?select=role` round trip, each
// logged and billed. Within one request a role can only change via
// setMemberRole(), which clears its entry below.
const roleMemo = new WeakMap<object, Map<string, Role>>();

async function getRole(supabase: ReturnType<typeof db>, email: string): Promise<Role> {
  if (!email) return null;
  let memo = roleMemo.get(supabase as object);
  if (!memo) { memo = new Map(); roleMemo.set(supabase as object, memo); }
  if (memo.has(email)) return memo.get(email) as Role;
  const { data } = await supabase.from('roster').select('role').eq('email', email).maybeSingle();
  const role = (data?.role as Role) || null;
  memo.set(email, role);
  return role;
}

// PostgREST silently caps any select at 1000 rows (see the long note in
// getGroupedRuns). Use this for any query that can legitimately exceed that.
// `build` must apply a stable .order() so pages never overlap or skip.
async function fetchAllPages<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

// BEGIN run-participants helpers
// run_participants is the biggest table in the app (≈50-60 rows per confirmed
// run). Reading it row-by-row from here has two failure modes that were both
// visible in production: (1) `.in('run_id', <every run id>)` builds a URL so
// long the gateway answers 400, and (2) any result over 1000 rows is silently
// truncated, so only the first ~20 runs' participants ever came back. Both
// helpers below ask Postgres to do the grouping instead, through the SQL
// functions in stage0b_run_participants.sql (ids travel in a POST body, and
// the result has one row per run, not one per participant).
//
// ROLLOUT SAFETY: if the SQL functions haven't been created yet — or the RPC
// fails for any reason — each helper falls back to the exact query this file
// used before, so deploying this code before (or without) the SQL can never
// make a page worse than it was.
async function getParticipantsByRunLegacy(supabase: ReturnType<typeof db>, runIds: string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  if (!runIds.length) return out;
  const { data: rpRows } = await supabase.from('run_participants').select('run_id, char_id').in('run_id', runIds);
  (rpRows || []).forEach((r: { run_id: string; char_id: string }) => { (out[r.run_id] ||= []).push(r.char_id); });
  return out;
}

async function getParticipantsByRun(supabase: ReturnType<typeof db>, runIds: string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  if (!runIds.length) return out;
  const CHUNK = 500; // one result row per id, so each call stays under the 1000-row cap
  for (let i = 0; i < runIds.length; i += CHUNK) {
    const { data, error } = await supabase.rpc('get_run_participants', { p_run_ids: runIds.slice(i, i + CHUNK) });
    if (error) {
      console.error('get_run_participants RPC failed, using legacy query:', (error as { message?: string }).message);
      return await getParticipantsByRunLegacy(supabase, runIds);
    }
    ((data || []) as Array<{ run_id: string; char_ids: string[] }>).forEach(r => { out[r.run_id] = r.char_ids || []; });
  }
  return out;
}

// Participant count per run, for every run that has inventory (Inventory page).
async function getParticipantCountsByRun(supabase: ReturnType<typeof db>): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  try {
    const rows = await fetchAllPages<{ run_id: string; participant_count: number }>((from, to) =>
      supabase.rpc('get_run_participant_counts').range(from, to));
    rows.forEach(r => { out[r.run_id] = Number(r.participant_count) || 0; });
    return out;
  } catch (e) {
    console.error('get_run_participant_counts RPC failed, using legacy query:', (e as { message?: string })?.message);
  }
  const { data: rpRows } = await supabase.from('run_participants').select('run_id');
  (rpRows || []).forEach((r: { run_id: string }) => { out[r.run_id] = (out[r.run_id] || 0) + 1; });
  return out;
}
// END run-participants helpers

// "Admin or above" — gates the general run-of-the-mill admin surface
// (announcements, KOS edits, seeing the Drops page, event edit/delete,
// roster approvals, etc). Drops Handler counts as admin-or-above too,
// since it sits alongside/above plain Admin in capability.
async function isAdmin(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  if (ADMIN_EMAILS.includes(email) || SUPER_ADMIN_EMAILS.includes(email)) return true;
  const role = await getRole(supabase, email);
  return role === 'admin' || role === 'drops_handler' || role === 'super_admin';
}

async function isSuperAdmin(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  if (SUPER_ADMIN_EMAILS.includes(email)) return true;
  const role = await getRole(supabase, email);
  return role === 'super_admin';
}

// Only Drops Handler and Super Admin can actually confirm a run / save
// registered drops — plain Admin can view the Drops page but not save.
async function isDropsHandler(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  if (SUPER_ADMIN_EMAILS.includes(email)) return true;
  const role = await getRole(supabase, email);
  return role === 'drops_handler' || role === 'super_admin';
}

// PK Officer: a normal member who may also edit the KOS list. Admin-or-above
// can always edit it too (see canEditKos).
async function isPkOfficer(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  const role = await getRole(supabase, email);
  return role === 'pk_officer';
}
async function canEditKos(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  return (await isAdmin(supabase, email)) || (await isPkOfficer(supabase, email));
}

// The one and only restriction Restricted carries: no attendance submission.
async function isRestricted(supabase: ReturnType<typeof db>, email: string): Promise<boolean> {
  const role = await getRole(supabase, email);
  return role === 'restricted';
}
function ok(data: unknown)  { return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }); }
function err(msg: string)   { return new Response(JSON.stringify({ error: msg }), { status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }); }
function monthStr(d: Date)  { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`; }

// ── Supabase client (service role — bypasses RLS) ─────────────
function db() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );
}

// ============================================================
//  VERIFIED SESSIONS
//
//  Until now every request was identified by the bare `email` field in the
//  request body, which anyone can type. The war-points endpoints need real
//  proof of who is calling, so:
//    1. At sign-in the browser sends its Google token to `auth_login`.
//       We ask Google to confirm it (right app, verified email, not expired).
//    2. We answer with OUR OWN signed session token (HMAC-SHA256, 7 days).
//    3. War endpoints require that token and use the email inside it.
//       The token can't be forged without SESSION_SECRET, which only exists
//       as a server secret.
//  Existing endpoints are untouched unless ENFORCE_SESSIONS=true (see the
//  top of the request handler). Secrets to set:
//    SESSION_SECRET      32+ random characters (REQUIRED for sessions)
//    GOOGLE_CLIENT_ID    optional; defaults to the app's public client id
//    ENFORCE_SESSIONS    leave unset for now; "true" later (see handler)
// ============================================================
// BEGIN session helpers
const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID') || '465273345673-7mdusmgk0bppo6clk5pr3pensgfmq637.apps.googleusercontent.com';
const SESSION_SECRET   = Deno.env.get('SESSION_SECRET') || '';
const ENFORCE_SESSIONS = (Deno.env.get('ENFORCE_SESSIONS') || '').toLowerCase() === 'true';
const SESSION_TTL_MS   = 7 * 24 * 60 * 60 * 1000;
// Actions that never carry a user session: the login calls themselves, and
// the cron tick (authorized by its own shared-secret header instead).
const SESSION_EXEMPT_ACTIONS = new Set(['auth_login', 'auth_refresh', 'notify_tick']);

const _enc = new TextEncoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str: string) {   // return type inferred: Uint8Array<ArrayBuffer>, which WebCrypto accepts as BufferSource
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', _enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signSession(secret: string, email: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  if (!secret || secret.length < 32) throw new Error('Sessions are not configured on the server (SESSION_SECRET missing or too short)');
  const expiresAt = now + SESSION_TTL_MS;
  const payload = b64urlEncode(_enc.encode(JSON.stringify({ v: 1, sub: email, iat: now, exp: expiresAt })));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), _enc.encode(payload)));
  return { token: payload + '.' + b64urlEncode(sig), expiresAt };
}

// Returns the verified email, or null for ANY problem (missing, malformed,
// tampered, expired, wrong secret). Never throws.
async function verifySession(secret: string, token: unknown, now = Date.now()): Promise<string | null> {
  if (!secret || secret.length < 32 || typeof token !== 'string' || token.length === 0 || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    // crypto.subtle.verify compares in constant time
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64urlDecode(parts[1]), _enc.encode(parts[0]));
    if (!valid) return null;
    const p = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    if (p.v !== 1 || typeof p.sub !== 'string' || !p.sub || typeof p.exp !== 'number' || p.exp <= now) return null;
    return p.sub;
  } catch {
    return null;
  }
}

// Ask Google whether this token is genuine and was issued to OUR app.
// tokeninfo works for both token types the sign-in page can produce
// (ID token from the One Tap prompt, access token from the button).
type FetchLike = (url: string) => Promise<{ ok: boolean; json(): Promise<any> }>;
async function verifyGoogleLogin(fetchFn: FetchLike, clientId: string, body: Record<string, unknown>, now = Date.now()): Promise<string> {
  const idToken     = typeof body.credential   === 'string' ? body.credential   : '';
  const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
  if (!idToken && !accessToken) throw new Error('Missing Google sign-in token');
  const url = 'https://oauth2.googleapis.com/tokeninfo?' + (idToken
    ? 'id_token=' + encodeURIComponent(idToken)
    : 'access_token=' + encodeURIComponent(accessToken));
  const res = await fetchFn(url);
  if (!res.ok) throw new Error('Google did not accept this sign-in token');
  const info = await res.json();
  if (info.aud !== clientId && info.azp !== clientId) throw new Error('This sign-in token was not issued for this app');
  if (!(info.email_verified === true || info.email_verified === 'true')) throw new Error('Google email is not verified');
  if (info.exp && Number(info.exp) * 1000 <= now) throw new Error('Sign-in token has expired');
  const email = typeof info.email === 'string' ? info.email.toLowerCase().trim() : '';
  if (!email) throw new Error('Google did not return an email');
  return email;
}

async function authLogin(data: Record<string, unknown>) {
  if (!SESSION_SECRET) return { error: 'Sessions are not configured on the server yet' };
  const email = await verifyGoogleLogin(fetch as unknown as FetchLike, GOOGLE_CLIENT_ID, data);
  const { token, expiresAt } = await signSession(SESSION_SECRET, email);
  return { session: token, email, expiresAt };
}

// Sliding renewal: trade a still-valid session for a fresh 7-day one.
async function authRefresh(data: Record<string, unknown>) {
  const email = await verifySession(SESSION_SECRET, data.session);
  if (!email) return { error: 'needs_login' };
  const { token, expiresAt } = await signSession(SESSION_SECRET, email);
  return { session: token, email, expiresAt };
}
// END session helpers

// ============================================================
//  WAR POINTS  (data lives in a SECOND Supabase project)
//
//  The Hub never touches that project's tables directly: every ledger/balance
//  change goes through the war_* SQL functions in war_schema.sql, called here
//  with the war project's service-role key. Secrets to set:
//    WAR_SUPABASE_URL        https://<war-project-ref>.supabase.co
//    WAR_SERVICE_ROLE_KEY    that project's service_role key
//  Permission levels:
//    member  any signed-in member (reads only, own history)
//    admin   moderators: roster role admin / drops_handler / super_admin
//    super   super admin only
//  Mass awards additionally need the caller to be a super admin OR listed in
//  war_config 'mass_award_emails' (managed by a super admin).
// ============================================================
// BEGIN war handlers
let _warClient: any = null;
function warDb() {
  const url = Deno.env.get('WAR_SUPABASE_URL');
  const key = Deno.env.get('WAR_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('War points are not configured on the server yet');
  if (!_warClient) _warClient = createClient(url, key, { auth: { persistSession: false } });
  return _warClient;
}
async function warRpc(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await warDb().rpc(fn, args);
  if (error) throw error;
  return data;
}

type WarLevel = 'member' | 'admin' | 'super' | 'kos';
// Proves WHO is calling (valid signed session) and that they hold the level.
// Throws 'needs_login' (the app reacts by asking the user to sign in again).
async function requireWar(supabase: ReturnType<typeof db>, data: Record<string, unknown>, level: WarLevel): Promise<string> {
  const verified = await verifySession(SESSION_SECRET, data.session);
  if (!verified) throw new Error('needs_login');
  const email = verified.toLowerCase().trim();
  if (level === 'admin' && !(await isAdmin(supabase, email))) throw new Error('Not authorized');
  if (level === 'super' && !(await isSuperAdmin(supabase, email))) throw new Error('Not authorized');
  if (level === 'kos' && !(await canEditKos(supabase, email))) throw new Error('Only a PK Officer or an admin can edit the KOS list.');
  return email;
}

async function ownsCharacter(supabase: ReturnType<typeof db>, email: string, charId: string): Promise<boolean> {
  const { data } = await supabase.from('character_links').select('char_id').eq('email', email).eq('char_id', charId).maybeSingle();
  return !!data;
}

async function warMassAwardEmails(): Promise<string[]> {
  const { data } = await warDb().from('war_config').select('value').eq('key', 'mass_award_emails').maybeSingle();
  const v = data?.value;
  return Array.isArray(v) ? v.filter((x: unknown) => typeof x === 'string').map((x: string) => x.toLowerCase().trim()) : [];
}

const DISCORD_ID_RE = /^\d{15,25}$/;

async function handleWar(supabase: ReturnType<typeof db>, action: string, data: Record<string, unknown>): Promise<unknown> {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : (typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? parseInt(v, 10) : NaN));
  const discordIds = (v: unknown): string[] | null => {
    if (!Array.isArray(v)) return [];
    const ids = v.map(x => str(x)).filter(Boolean);
    return ids.every(x => DISCORD_ID_RE.test(x)) ? [...new Set(ids)] : null;
  };

  // Testing phase: until the WAR_PUBLIC secret is 'true', even the open reads are super-admin only.
  if (Deno.env.get('WAR_PUBLIC') !== 'true' && ['war_get_queues', 'war_get_summaries', 'war_get_history'].includes(action)) {
    const who = await verifySession(SESSION_SECRET, data.session);
    if (!who || !(await isSuperAdmin(supabase, who.toLowerCase().trim()))) return { error: 'War Points are not available yet' };
  }

  switch (action) {
    // ── reads (same openness as the existing leaderboard) ──────────
    case 'war_get_queues':
      return await warRpc('war_get_queues');

    case 'war_get_summaries': {
      const ids = (Array.isArray(data.charIds) ? data.charIds : []).filter((x: unknown) => typeof x === 'string').slice(0, 300);
      return await warRpc('war_get_character_summaries', { p_char_ids: ids });
    }

    // Recent history of any character, readable by every signed-in member (opened by clicking an IGN on the
    // War Points page). Non-admins don't see who made an entry: actor ids and emails stay staff-only.
    case 'war_get_history': {
      const actor = await requireWar(supabase, data, 'member');
      const charId = str(data.charId);
      if (!charId) return { error: 'charId required' };
      const limit = Math.min(Math.max(Number.isFinite(Number(data.limit)) ? Number(data.limit) : 50, 1), 200);
      const rows = await warRpc('war_get_history', { p_char_id: charId, p_limit: limit });
      if (await isAdmin(supabase, actor)) return rows;
      return (Array.isArray(rows) ? rows : []).map((r: any) => ({ ...r, actor: /^bot/i.test(String(r.actor || '')) ? 'bot' : 'staff' }));
    }

    // ── moderator (admin) ──────────────────────────────────────────
    case 'war_get_recent_ledger': {
      await requireWar(supabase, data, 'admin');
      const limit = Math.min(Math.max(Number.isFinite(Number(data.limit)) ? Number(data.limit) : 100, 1), 300);
      const { data: rows, error } = await warDb().from('war_ledger')
        .select('id, char_id, kind, balance_delta, lifetime_delta, reason, actor, mass_event_id, reverses_id, created_at, war_characters(ign)')
        .order('id', { ascending: false }).limit(limit);
      if (error) throw error;
      return rows;
    }

    case 'war_get_mass_events': {
      await requireWar(supabase, data, 'admin');
      const { data: rows, error } = await warDb().from('war_mass_events').select('*').order('id', { ascending: false }).limit(50);
      if (error) throw error;
      return rows;
    }

    case 'war_reverse_entry': {
      const actor = await requireWar(supabase, data, 'admin');
      const ledgerId = int(data.ledgerId);
      if (!Number.isInteger(ledgerId)) return { error: 'ledgerId required' };
      return await warRpc('war_reverse_entry', { p_ledger_id: ledgerId, p_reason: str(data.reason), p_actor: 'hub:' + actor });
    }

    case 'war_mass_award': {
      const actor = await requireWar(supabase, data, 'admin');
      if (!(await isSuperAdmin(supabase, actor)) && !(await warMassAwardEmails()).includes(actor)) {
        return { error: 'You are not authorized to run mass awards' };
      }
      const items = (Array.isArray(data.items) ? data.items : []).map((i: any) => ({ char_id: str(i?.charId), points: int(i?.points) }));
      if (!items.length) return { error: 'Select at least one recipient' };
      if (items.some((i: { char_id: string; points: number }) => !i.char_id || !Number.isInteger(i.points) || i.points <= 0)) {
        return { error: 'Every recipient needs a character and a positive whole number of points' };
      }
      return await warRpc('war_mass_award', { p_reason: str(data.reason), p_actor: 'hub:' + actor, p_items: items });
    }

    // ── super admin ────────────────────────────────────────────────
    case 'war_get_config': {
      await requireWar(supabase, data, 'super');
      const w = warDb();
      const [cfg, maps] = await Promise.all([
        w.from('war_config').select('*'), w.from('war_maps').select('*').order('map_key'),
      ]);
      for (const r of [cfg, maps]) if (r.error) throw r.error;
      return { config: cfg.data, maps: maps.data, massAwardEmails: await warMassAwardEmails() };
    }

    case 'war_enroll_character': {
      const actor = await requireWar(supabase, data, 'super');
      const charId = str(data.charId);
      if (!charId) return { error: 'charId required' };
      const ids = discordIds(data.discordIds);
      if (ids === null) return { error: 'Discord IDs must be numeric user IDs (17-20 digits)' };
      // The in-game name always comes from the main app's character record.
      const { data: ch, error } = await supabase.from('characters').select('ign').eq('char_id', charId).maybeSingle();
      if (error) throw error;
      if (!ch) return { error: 'Character not found' };
      return await warRpc('war_enroll_character', { p_char_id: charId, p_ign: ch.ign, p_queue: str(data.queue), p_discord_ids: ids, p_actor: 'hub:' + actor });
    }

    case 'war_set_discord_links': {
      const actor = await requireWar(supabase, data, 'super');
      const ids = discordIds(data.discordIds);
      if (ids === null) return { error: 'Discord IDs must be numeric user IDs (17-20 digits)' };
      return await warRpc('war_set_discord_links', { p_char_id: str(data.charId), p_discord_ids: ids, p_actor: 'hub:' + actor });
    }

    case 'war_deactivate_character': {
      const actor = await requireWar(supabase, data, 'super');
      return await warRpc('war_deactivate_character', { p_char_id: str(data.charId), p_reason: str(data.reason), p_actor: 'hub:' + actor });
    }

    case 'war_adjust': {
      const actor = await requireWar(supabase, data, 'super');
      const points = int(data.points);
      if (!Number.isInteger(points) || points === 0) return { error: 'points must be a non-zero whole number' };
      return await warRpc('war_adjust', { p_char_id: str(data.charId), p_points: points, p_reason: str(data.reason), p_actor: 'hub:' + actor });
    }

    case 'war_award_item': {
      const actor = await requireWar(supabase, data, 'super');
      const next = str(data.nextQueue);
      return await warRpc('war_award_item', {
        p_char_id: str(data.charId), p_next_queue: next || null, p_reason: str(data.reason),
        p_actor: 'hub:' + actor, p_force: data.force === true,
      });
    }

    case 'war_reverse_mass_event': {
      const actor = await requireWar(supabase, data, 'super');
      const eventId = int(data.eventId);
      if (!Number.isInteger(eventId)) return { error: 'eventId required' };
      return await warRpc('war_reverse_mass_event', { p_event_id: eventId, p_reason: str(data.reason), p_actor: 'hub:' + actor });
    }

    case 'war_set_mass_award_emails': {
      const actor = await requireWar(supabase, data, 'super');
      const emails = [...new Set((Array.isArray(data.emails) ? data.emails : []).map(str).map((e: string) => e.toLowerCase()).filter(Boolean))];
      if (emails.some((e: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return { error: 'One of those emails looks invalid' };
      const w = warDb();
      const { error } = await w.from('war_config').upsert({ key: 'mass_award_emails', value: emails, updated_at: new Date().toISOString(), updated_by: 'hub:' + actor }, { onConflict: 'key' });
      if (error) throw error;
      await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'set_mass_award_emails', p_target_type: 'config', p_target_id: 'mass_award_emails', p_details: { emails } });
      return { ok: true, emails };
    }

    case 'war_get_discord_links': {
      await requireWar(supabase, data, 'super');
      const charId = str(data.charId);
      if (!charId) return { error: 'charId required' };
      const { data: rows, error } = await warDb().from('war_character_discord').select('discord_id').eq('char_id', charId);
      if (error) throw error;
      return (rows || []).map((r: { discord_id: string }) => r.discord_id);
    }

    // ── KOS list (merged with the war enemy list) ──────────────────
    // war_enemies IS the KOS list now: one row per enemy account (a sub account is just another row).
    case 'war_kos_get': {
      const who = (await verifySession(SESSION_SECRET, data.session)) || str(data.email);
      if (!who) return { error: 'No email provided' };
      return await kosGet(supabase);
    }
    case 'war_kos_save': {
      const actor = await requireWar(supabase, data, 'kos');
      return await kosSave(supabase, actor, data);
    }
    case 'war_kos_migrate_legacy': {
      const actor = await requireWar(supabase, data, 'super');
      return await kosMigrateLegacy(supabase, actor);
    }

    // Enemies and maps share the same shape (key, display, aliases, active); enemies also have points.
    case 'war_save_enemy':
    case 'war_save_map': {
      const actor = await requireWar(supabase, data, 'super');
      const isEnemy = action === 'war_save_enemy';
      if (isEnemy) return { error: 'Enemies are now managed on the KOS List page.' };
      const table = isEnemy ? 'war_enemies' : 'war_maps';
      const keyCol = isEnemy ? 'enemy_key' : 'map_key';
      const key = str(data.key).toLowerCase();
      if (!/^[a-z0-9_]{1,24}$/.test(key)) return { error: 'Key must be 1-24 letters, numbers or underscores' };
      const display = str(data.display);
      if (!display || display.length > 40) return { error: 'A display name (up to 40 characters) is required' };
      const aliases = [...new Set((Array.isArray(data.aliases) ? data.aliases : []).map(str).map((a: string) => a.toLowerCase()).filter(Boolean))];
      if (aliases.length > 12 || aliases.some((a: string) => a.length > 30 || /\s/.test(a))) return { error: 'Aliases must be single words (max 12, 30 characters each)' };
      const row: Record<string, unknown> = { [keyCol]: key, display, aliases, active: data.active !== false };
      if (isEnemy) {
        const points = int(data.points);
        if (!Number.isInteger(points) || points <= 0 || points > 1000) return { error: 'Points must be a whole number from 1 to 1000' };
        row.points = points;
        row.updated_at = new Date().toISOString();
        row.updated_by = 'hub:' + actor;
      }
      const w = warDb();
      // A name or alias may only point at ONE enemy/map, otherwise callouts become ambiguous.
      const { data: others, error: e1 } = await w.from(table).select(keyCol + ', aliases').neq(keyCol, key);
      if (e1) throw e1;
      const mine = new Set([key, ...aliases]);
      for (const o of (others || []) as any[]) {
        for (const n of [o[keyCol], ...(o.aliases || [])]) if (mine.has(String(n).toLowerCase())) return { error: `"${n}" is already used by ${o[keyCol]}` };
      }
      const { error } = await w.from(table).upsert(row, { onConflict: keyCol });
      if (error) throw error;
      await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: isEnemy ? 'save_enemy' : 'save_map', p_target_type: isEnemy ? 'enemy' : 'map', p_target_id: key, p_details: row });
      return { ok: true };
    }

    case 'war_set_config': {
      const actor = await requireWar(supabase, data, 'super');
      const key = str(data.key);
      const raw = data.value;
      let value: number | null;
      if (key === 'daily_cap_per_character' && (raw === null || raw === '' || raw === undefined)) value = null;
      else {
        const n = int(raw);
        const range: Record<string, [number, number]> = { evidence_retention_days: [7, 365], daily_cap_per_character: [1, 100000] };
        if (!range[key]) return { error: 'Unknown setting' };
        if (!Number.isInteger(n) || n < range[key][0] || n > range[key][1]) return { error: `Value must be a whole number from ${range[key][0]} to ${range[key][1]}` };
        value = n;
      }
      const { error } = await warDb().from('war_config').upsert({ key, value, updated_at: new Date().toISOString(), updated_by: 'hub:' + actor }, { onConflict: 'key' });
      if (error) throw error;
      await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'set_config', p_target_type: 'config', p_target_id: key, p_details: { value } });
      return { ok: true };
    }

    // Diminishing returns: per character per UTC day, base points are credited band by band.
    // Stored as war_config 'diminishing_returns' = { enabled, tiers: [{ upto, pct }, ..., { upto: null, pct }] }.
    // The bot reads it; it is OFF until a super admin turns it on.
    case 'war_set_diminishing': {
      const actor = await requireWar(supabase, data, 'super');
      const rawTiers = Array.isArray(data.tiers) ? data.tiers : [];
      if (rawTiers.length < 1 || rawTiers.length > 8) return { error: 'Use between 1 and 8 tiers' };
      const tiers: { upto: number | null; pct: number }[] = [];
      let prev = 0;
      for (let i = 0; i < rawTiers.length; i++) {
        const t: any = rawTiers[i];
        const pct = int(t?.pct);
        if (!Number.isInteger(pct) || pct < 1 || pct > 100) return { error: `Tier ${i + 1}: the rate must be a whole number from 1 to 100` };
        if (i === rawTiers.length - 1) { tiers.push({ upto: null, pct }); break; }
        const upto = int(t?.upto);
        if (!Number.isInteger(upto) || upto <= prev || upto > 100000) return { error: `Tier ${i + 1}: "up to" must be a whole number above the previous tier (${prev})` };
        tiers.push({ upto, pct });
        prev = upto;
      }
      const value = { enabled: data.enabled === true, tiers };
      const { error } = await warDb().from('war_config').upsert({ key: 'diminishing_returns', value, updated_at: new Date().toISOString(), updated_by: 'hub:' + actor }, { onConflict: 'key' });
      if (error) throw error;
      await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'set_diminishing', p_target_type: 'config', p_target_id: 'diminishing_returns', p_details: value });
      return { ok: true };
    }

    // OCR auto-accept: the bot skips the dropdowns for screenshots it reads with at least min_conf confidence.
    // Stored as war_config 'ocr_auto' = { enabled, min_conf }. OFF until a super admin turns it on.
    case 'war_set_ocr_auto': {
      const actor = await requireWar(supabase, data, 'super');
      const minConf = Number(data.minConf);
      if (!Number.isFinite(minConf) || minConf < 0.5 || minConf > 0.99) return { error: 'Minimum confidence must be between 50% and 99%' };
      const value = { enabled: data.enabled === true, min_conf: Math.round(minConf * 100) / 100 };
      const { error } = await warDb().from('war_config').upsert({ key: 'ocr_auto', value, updated_at: new Date().toISOString(), updated_by: 'hub:' + actor }, { onConflict: 'key' });
      if (error) throw error;
      await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'set_ocr_auto', p_target_type: 'config', p_target_id: 'ocr_auto', p_details: value });
      return { ok: true };
    }

    default:
      return { error: 'Unknown war action: ' + action };
  }
}
// END war handlers

// ============================================================
//  ENTRY POINT
// ============================================================
Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      }
    });
  }

  let data: Record<string, unknown>;
  try {
    data = await req.json();
  } catch {
    return err('Invalid JSON');
  }

  const action = data.action as string;
  let email    = (data.email as string || '').toLowerCase().trim();

  // Verified sessions (see "VERIFIED SESSIONS"). A valid session ALWAYS wins
  // over whatever email the browser claims. With ENFORCE_SESSIONS=true, every
  // action except the login calls and the cron tick must carry one; leave it
  // off until members have signed in again (so nobody gets locked out).
  const sessionEmail = data.session ? await verifySession(SESSION_SECRET, data.session) : null;
  if (sessionEmail) email = sessionEmail.toLowerCase().trim();
  if (ENFORCE_SESSIONS && !sessionEmail && !SESSION_EXEMPT_ACTIONS.has(action)) return err('needs_login');

  const supabase = db();

  try {
    switch (action) {
      // ── Public ──────────────────────────────────────────────
      case 'auth_login':         return ok(await authLogin(data));
      case 'auth_refresh':       return ok(await authRefresh(data));
      case 'get_config':          return ok(await getConfig(supabase));
      case 'set_event_boss_visibility': return ok(await setEventBossVisibility(supabase, email, data));
      case 'get_leaderboard':     return ok(await getLeaderboard(supabase));
      case 'get_char_profile':    return ok(await getCharProfile(supabase, email, data.charId as string));

      // ── User ────────────────────────────────────────────────
      case 'get_current_user':    return ok(await getCurrentUser(supabase, email));
      case 'request_access':      return ok(await requestAccess(supabase, email));
      case 'update_nickname':     return ok(await updateNickname(supabase, email, data));
      case 'request_access_with_info': return ok(await requestAccessWithInfo(supabase, email, data));
      case 'submit_attendance':   return ok(await submitAttendance(supabase, email, data.charId as string, data.bosses as string[], data.summonedEventIds as string[] | undefined));
      case 'get_my_attendance':   return ok(await getMyAttendance(supabase, email, data.charId as string));
      case 'get_all_attendance':  return ok(await getAllAttendance(supabase, email));
      case 'get_runs_for_boss':   return ok(await getRunsForBoss(supabase, email, data.boss as string));
      case 'edit_attendance_row': return ok(await editAttendanceRow(supabase, email, data));
      case 'get_my_payouts':      return ok(await getMyPayouts(supabase, email, data.charId as string));
      case 'get_all_data':        return ok(await getAllData(supabase, email));

      // ── Admin ────────────────────────────────────────────────
      case 'get_roster':          return ok(await getRosterAdmin(supabase, email));
      case 'register_member':     return ok(await adminRegisterMember(supabase, email, data));
      case 'decline_member':      return ok(await declineMember(supabase, email, data.memberEmail as string));
      case 'get_char_details':    return ok(await getCharDetails(supabase, email, data.charId as string));
      case 'update_character':    return ok(await updateCharacter(supabase, email, data.charId as string, data.fields as Record<string, string>));
      case 'add_character':       return ok(await adminAddCharacter(supabase, email, data));
      case 'remove_character':    return ok(await removeCharacter(supabase, email, data.charId as string, data.memberEmail as string));
      case 'link_character':      return ok(await linkCharacter(supabase, email, data.memberEmail as string, data.charId as string));
      case 'get_all_characters':  return ok(await getAllCharacters(supabase, email));
      case 'set_member_role':     return ok(await setMemberRole(supabase, email, data));
      case 'get_grouped_runs':    return ok(await getGroupedRuns(supabase, email, data.days as number | undefined));
      case 'confirm_run':         return ok(await confirmRun(supabase, email, data.runData as Record<string, unknown>));
      // One-time repair for the fixed-window SQL backfill incident — see
      // repairRunLinks() above. Safe to leave wired in; it's idempotent
      // and super-admin gated, but feel free to remove this line (and
      // the function) once you've confirmed the Drops page looks right.
      case 'repair_run_links':    return ok(await repairRunLinks(supabase, email));
      // One-time repair for the 2026-09-22 post-maintenance event_id
      // collision incident — see the function's own comment. Safe to
      // leave wired in; it's idempotent (no-op once nothing's left
      // contaminated), super-admin gated, and cheap to re-run.
      case 'repair_maintenance_event_contamination': return ok(await repairMaintenanceEventContamination(supabase, email));
      // Reset Window (get_window_resets / reset_window / schedule_window_reset
      // / execute_scheduled_reset) was removed — Maintenance events now serve
      // as the global cutoff automatically (see checkAttendanceEligibility's
      // maintAnchor capping and getGroupedRuns' event-anchored grouping).
      case 'get_char_attendance': return ok(await getAttendanceForChar(supabase, email, data.charId as string));
      case 'delete_attendance':   return ok(await deleteAttendance(supabase, email, data.id as string));
      case 'get_late_linked_attendance': return ok(await getLateLinkedAttendance(supabase, email));
      case 'get_inventory':       return ok(await getInventory(supabase, email));
      case 'mark_items_sold':     return ok(await markItemsSold(supabase, email, data));
      case 'update_sale_price':   return ok(await updateSalePrice(supabase, email, data));
      case 'get_drop_history':    return ok(await getDropHistory(supabase, email));
      case 'get_payouts_page':    return ok(await getPayoutsPage(supabase, email, data.month as string));
      case 'get_available_months':return ok(await getAvailableMonths(supabase, email));
      case 'mark_char_paid':      return ok(await markCharPaid(supabase, email, data));
      case 'add_run_participant': return ok(await addRunParticipant(supabase, email, data));

      // ── Announcements ───────────────────────────────────────
      case 'get_announcements':   return ok(await getAnnouncements(supabase, email));
      case 'create_announcement': return ok(await createAnnouncement(supabase, email, data));
      case 'delete_announcement': return ok(await deleteAnnouncement(supabase, email, data.announcementId as string));
      case 'mark_announcements_read': return ok(await markAnnouncementsRead(supabase, email, data.announcementIds as string[]));

      // ── Schedule / Calendar ──────────────────────────────────
      case 'get_events':          return ok(await getEvents(supabase, email, data));
      case 'get_schedule':        return ok(await getSchedule(supabase, email, data));
      case 'get_active_summons':  return ok(await getActiveSummons(supabase, email));
      case 'create_event':        return ok(await createEvent(supabase, email, data));
      case 'update_event':        return ok(await updateEvent(supabase, email, data));
      case 'delete_event':        return ok(await deleteEvent(supabase, email, data.eventId as string));

      // ── Push notifications ───────────────────────────────────
      case 'save_push_subscription':   return ok(await savePushSubscription(supabase, email, data));
      case 'remove_push_subscription': return ok(await removePushSubscription(supabase, email, data));
      case 'get_notification_prefs':   return ok(await getNotificationPrefs(supabase, email));
      case 'update_notification_prefs':return ok(await updateNotificationPrefs(supabase, email, data));
      // Called only by the pg_cron job (see migration/setup notes) — no
      // member email, authorized purely by the shared secret header
      // instead, since a cron job has no signed-in user to check.
      case 'notify_tick': {
        if (!CRON_SECRET || req.headers.get('x-cron-secret') !== CRON_SECRET) return err('Unauthorized');
        return ok(await notifyTick(supabase));
      }

      default:
        if (typeof action === 'string' && action.startsWith('war_')) return ok(await handleWar(supabase, action, data));
        return err('Unknown action: ' + action);
    }
  } catch (e: unknown) {
    // Supabase/Postgrest errors are plain objects with a `.message` (not
    // `instanceof Error`), so the old `String(e)` fallback rendered them
    // as the literal text "[object Object]" — that's what showed up in
    // the character profile popup (and anywhere else a query threw).
    // Fall back to the object's own `.message`/`.error_description` before
    // giving up and stringifying it.
    let message: string;
    if (e instanceof Error) {
      message = e.message;
    } else if (e && typeof e === 'object' && 'message' in e && typeof (e as { message?: unknown }).message === 'string') {
      message = (e as { message: string }).message;
    } else {
      try { message = JSON.stringify(e); } catch { message = String(e); }
    }
    return err(message);
  }
});

// ============================================================
//  CONFIG
// ============================================================
// event_boss_settings is a single-row table (id=1), same pattern as
// window_resets — each event boss's visibility is an independent flag so
// they can be shown/hidden separately; if both end up hidden, getConfig
// drops the whole 'Event Bosses' category rather than send an empty one.
async function getEventBossVisibility(supabase: ReturnType<typeof db>) {
  // select('*') on purpose: summon_enabled is a newer column, and naming it
  // explicitly would make this whole query error (and hide Summer Sephia /
  // Kooby Dic) on a database that hasn't had the ALTER TABLE run yet.
  const { data } = await supabase.from('event_boss_settings').select('*').eq('id', 1).maybeSingle();
  return {
    summerSephia: !!data?.summer_sephia_visible,
    koobyDic: !!data?.kooby_dic_visible,
    summonEnabled: !!data?.summon_enabled,
  };
}

async function setEventBossVisibility(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Super Admin only.' };
  const fields: Record<string, unknown> = { id: 1 };
  if (data.summerSephia !== undefined) fields.summer_sephia_visible = !!data.summerSephia;
  if (data.koobyDic !== undefined) fields.kooby_dic_visible = !!data.koobyDic;
  if (data.summonEnabled !== undefined) fields.summon_enabled = !!data.summonEnabled;
  const { error } = await supabase.from('event_boss_settings').upsert(fields);
  if (error) throw error;
  return { success: true };
}

async function getConfig(supabase: ReturnType<typeof db>) {
  const visibility = await getEventBossVisibility(supabase);
  const categories = BOSS_CATEGORIES.map(cat => {
    if (cat.category !== 'Event Bosses') return cat;
    const bosses = cat.bosses.filter(b =>
      (b.name === 'Summer Sephia' && visibility.summerSephia) ||
      (b.name === 'Kooby Dic' && visibility.koobyDic)
    );
    return { ...cat, bosses };
  }).filter(cat => cat.category !== 'Event Bosses' || cat.bosses.length > 0);

  return { bossCategories: categories, bossDrops: BOSS_DROPS, eventBossVisibility: visibility, summonEnabled: visibility.summonEnabled };
}

// ============================================================
//  LEADERBOARD
// ============================================================
async function getLeaderboard(supabase: ReturnType<typeof db>) {
  // Limit raised from 20 to 500 (alliance is ~160 members) so the
  // frontend's per-class filter can compute accurate class rankings —
  // filtering client-side against only the top 20 overall would silently
  // miss lower-ranked players of an underrepresented class.
  // Was .gt('points', 0), which silently hid anyone sitting at exactly 0
  // or below (e.g. a manual admin correction that pushed someone
  // negative) instead of just ranking them at the bottom.
  const { data, error } = await supabase
    .from('characters')
    .select('char_id, ign, points, char_class')
    .order('points', { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data || []).map((c, i) => ({ charId: c.char_id, ign: c.ign, points: c.points, charClass: c.char_class, rank: i + 1 }));
}

// ============================================================
//  CHARACTER PROFILE POPUP (leaderboard — click any character)
//  Open to any signed-in member, not admin-gated: it's the same info
//  already visible on the public leaderboard plus a lifetime-points
//  line and that character's point-deduction history.
// ============================================================
async function getCharProfile(supabase: ReturnType<typeof db>, email: string, charId: string) {
  if (!email) return { error: 'No email provided' };
  if (!charId) return { error: 'charId required' };

  const { data: char, error: ce } = await supabase.from('characters').select('*').eq('char_id', charId).maybeSingle();
  if (ce) throw ce;
  if (!char) return { error: 'Character not found' };

  // NOTE: the primary key on this table is `deduction_id`, not `id` (see
  // the insert in sellItem() below) — selecting `id` here throws
  // "column point_deductions.id does not exist".
  const { data: deductionRows, error: de } = await supabase
    .from('point_deductions')
    .select('deduction_id, amount, item_name, created_at')
    .eq('char_id', charId)
    .order('created_at', { ascending: false });
  if (de) throw de;

  return {
    charId, ign: char.ign, level: char.level, charClass: char.char_class, guild: char.guild,
    points: Number(char.points) || 0,
    lifetimePoints: Number(char.lifetime_points) || Number(char.points) || 0,
    deductions: (deductionRows || []).map(d => ({
      id: d.deduction_id, amount: Number(d.amount) || 0, itemName: d.item_name || '', createdAt: d.created_at,
    })),
  };
}

// ============================================================
//  CURRENT USER
// ============================================================
async function getCurrentUser(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email provided' };

  // NOTE: both errors are checked and thrown here. Previously they were
  // silently discarded, which meant a transient Supabase hiccup on this
  // specific query got treated as "no roster row found" -> status
  // defaulted to 'unregistered', showing already-approved members the
  // pending/awaiting-approval screen until they refreshed. Now a failed
  // query surfaces as a real error (Connection Failed screen in app.js)
  // instead of a wrong status.
  const { data: rosterRow, error: rosterErr } = await supabase
    .from('roster')
    .select('status, nickname')
    .eq('email', email)
    .maybeSingle();
  if (rosterErr) throw rosterErr;

  const { data: linkRows, error: linkErr } = await supabase.from('character_links').select('char_id').eq('email', email);
  if (linkErr) throw linkErr;
  const linkedCharIds = (linkRows || []).map(r => r.char_id);

  // Ordered by created_at so App.user.characters[0] on the frontend
  // (the default active character shown in header/sidebar) is always
  // the first character this member registered, not an arbitrary one.
  const { data: chars, error: charsErr } = linkedCharIds.length
    ? await supabase.from('characters').select('*').in('char_id', linkedCharIds).order('created_at', { ascending: true })
    : { data: [] as Array<Record<string, unknown>>, error: null };
  if (charsErr) throw charsErr;

  const role = await getRole(supabase, email);
  return {
    email,
    isAdmin: (await isAdmin(supabase, email)),
    isSuperAdmin: (await isSuperAdmin(supabase, email)),
    isDropsHandler: (await isDropsHandler(supabase, email)),
    isRestricted: (await isRestricted(supabase, email)),
    isPkOfficer: (await isPkOfficer(supabase, email)),
    canEditKos: (await canEditKos(supabase, email)),
    role: SUPER_ADMIN_EMAILS.includes(email) ? 'super_admin' : (role || null),
    status: rosterRow?.status || 'unregistered',
    nickname: rosterRow?.nickname || '',
    characters: (chars || []).map(c => ({
      charId: c.char_id, email: c.email, ign: c.ign,
      level: c.level, charClass: c.char_class, guild: c.guild,
      faction: c.faction, points: Number(c.points) || 0,
    })),
  };
}

// ============================================================
//  BATCH LOADER
// ============================================================
async function getAllData(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email' };

  const [user, config, leaderboard] = await Promise.all([
    getCurrentUser(supabase, email),
    Promise.resolve(getConfig(supabase)),
    getLeaderboard(supabase),
  ]);

  const characters = (user as { characters?: Array<{ charId: string }> }).characters || [];
  const [myAttendance, myPayouts] = await Promise.all([
    Promise.all(characters.map(c => getMyAttendance(supabase, email, c.charId).then(d => [c.charId, d] as [string, unknown]))),
    Promise.all(characters.map(c => getMyPayouts(supabase, email, c.charId).then(d => [c.charId, d] as [string, unknown]))),
  ]);

  const result: Record<string, unknown> = {
    user, config, leaderboard,
    myAttendance: Object.fromEntries(myAttendance),
    myPayouts:    Object.fromEntries(myPayouts),
  };

  if ((await isAdmin(supabase, email))) {
    // groupedRuns is deliberately NOT bundled here any more. It was ~4.6 MB
    // of JSON (30 days of runs, every attendee listed twice) — ~95% of this
    // whole response — and the only thing that ever read the seeded copy was
    // the confirm-run flow. The Drops page loads its own `{days}` window on
    // demand (get_grouped_runs). app.js seeds the cache only `if
    // (payload.groupedRuns)`, so omitting it is safe.
    const [roster, inventory, months] = await Promise.all([
      getRosterAdmin(supabase, email),
      getInventory(supabase, email),
      getAvailableMonths(supabase, email),
    ]);
    result.roster      = roster;
    result.inventory   = inventory;
    result.months      = months;
    if (Array.isArray(months) && months.length > 0) {
      result.payoutsPage = await getPayoutsPage(supabase, email, months[0] as string);
    }
  }
  return result;
}

// ============================================================
//  REQUEST ACCESS
// ============================================================
async function requestAccess(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email' };
  const { data: existing, error: exErr } = await supabase.from('roster').select('email').eq('email', email).maybeSingle();
  if (exErr) throw exErr;
  if (existing) return { success: true };
  const { error } = await supabase.from('roster').insert({ email, status: 'pending' });
  if (error) throw error;
  return { success: true };
}

async function requestAccessWithInfo(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!email) return { error: 'No email' };
  const { data: existing, error: exErr } = await supabase.from('roster').select('status').eq('email', email).maybeSingle();
  if (exErr) throw exErr;
  if (existing) return { success: true, status: existing.status };
  const { error } = await supabase.from('roster').insert({
    email, status: 'pending',
    pending_ign:   data.ign   || '',
    pending_level: data.level || '',
    pending_class: data.charClass || '',
    pending_guild: data.guild || '',
  });
  if (error) throw error;
  return { success: true, status: 'pending' };
}

// ============================================================
//  ROSTER (admin)
// ============================================================
async function getRosterAdmin(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  const { data: roster, error: re } = await supabase.from('roster')
    .select('email, nickname, role, status, registered_at, registered_by, pending_ign, pending_level, pending_class, pending_guild');
  if (re) throw re;
  const { data: chars, error: ce } = await supabase.from('characters')
    .select('char_id, ign, level, char_class, guild, faction, points')
    .order('created_at', { ascending: true });
  if (ce) throw ce;
  const { data: links, error: le } = await supabase.from('character_links').select('char_id, email');
  if (le) throw le;

  // Build charId -> [every email linked to it] so each roster card can
  // show a character it shares as well as who else it's shared with.
  const emailsByChar: Record<string, string[]> = {};
  (links || []).forEach(l => { (emailsByChar[l.char_id] ||= []).push(l.email); });
  const charIdsByEmail: Record<string, string[]> = {};
  (links || []).forEach(l => { (charIdsByEmail[l.email] ||= []).push(l.char_id); });

  return (roster || []).map(r => ({
    email:        r.email,
    nickname:     r.nickname || '',
    role:         SUPER_ADMIN_EMAILS.includes(r.email) ? 'super_admin' : (r.role || null),
    status:       r.status,
    registeredAt: r.registered_at || '',
    registeredBy: r.registered_by || '',
    pendingIGN:   r.pending_ign   || '',
    pendingLevel: r.pending_level || '',
    pendingClass: r.pending_class || '',
    pendingGuild: r.pending_guild || '',
    characters: (chars || [])
      .filter(c => (charIdsByEmail[r.email] || []).includes(c.char_id))
      .map(c => ({
        charId:       c.char_id,
        ign:          c.ign,
        level:        c.level,
        charClass:    c.char_class,
        guild:        c.guild,
        faction:      c.faction,
        points:       Number(c.points) || 0,
        linkedEmails: (emailsByChar[c.char_id] || []).filter(e => e !== r.email),
      })),
  }));
}

const ASSIGNABLE_ROLES = ['super_admin', 'drops_handler', 'admin', 'pk_officer', 'restricted'] as const;

// Only a super admin can grant or revoke roles — this is the "unique
// permission" that sits alongside Inventory/Payouts/Roster access.
// Passing role: null clears it back to a plain Member.
async function setMemberRole(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Only a super admin can change roles.' };

  const memberEmail = (data.memberEmail as string || '').toLowerCase().trim();
  const role = (data.role as string) || null;
  if (!memberEmail) return { error: 'memberEmail is required.' };
  if (role !== null && !ASSIGNABLE_ROLES.includes(role as typeof ASSIGNABLE_ROLES[number])) {
    return { error: 'Invalid role.' };
  }
  if (SUPER_ADMIN_EMAILS.includes(memberEmail)) {
    return { error: 'This member is a permanent super admin and cannot be changed here.' };
  }

  const { error } = await supabase.from('roster').update({ role }).eq('email', memberEmail);
  if (error) throw error;
  roleMemo.get(supabase as object)?.delete(memberEmail);
  return { success: true, memberEmail, role };
}

async function adminRegisterMember(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const memberEmail = (data.memberEmail as string || '').toLowerCase().trim();

  const { data: existing, error: exErr } = await supabase.from('roster').select('email').eq('email', memberEmail).maybeSingle();
  if (exErr) throw exErr;
  if (!existing) {
    const { error } = await supabase.from('roster').insert({ email: memberEmail, status: 'active', registered_by: email });
    if (error) throw error;
  } else {
    const { error } = await supabase.from('roster').update({ status: 'active' }).eq('email', memberEmail);
    if (error) throw error;
  }
  return adminAddCharacter(supabase, email, data);
}

async function adminAddCharacter(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const memberEmail = (data.memberEmail as string || '').toLowerCase().trim();
  const { data: memberRow } = await supabase.from('roster').select('status').eq('email', memberEmail).maybeSingle();
  if (!memberRow || memberRow.status !== 'active') {
    return { error: 'Member must be an approved (active) roster member before adding a character.' };
  }
  const charId = 'CHAR_' + crypto.randomUUID();
  const { error } = await supabase.from('characters').insert({
    char_id:    charId,
    email:      memberEmail, // primary/payee email — unaffected by sharing
    ign:        data.ign       || '',
    level:      data.level     || '',
    char_class: data.charClass || '',
    guild:      data.guild     || '',
    faction:    data.faction   || '',
    points:     0,
  });
  if (error) throw error;
  // The creator is always linked to their own new character.
  const { error: le } = await supabase.from('character_links').insert({ char_id: charId, email: memberEmail });
  if (le) throw le;
  return { success: true, charId };
}

// Shares an already-existing character with another approved member —
// used both from the "Approve & Set Up" flow (linking a brand-new pending
// member to a character someone else already plays) and from an existing
// member's roster card ("Link Existing Character"). Does NOT touch
// characters.email (the payout/payee email stays whoever created it) —
// this only grants the new member visibility + submit access via
// character_links.
async function linkCharacter(supabase: ReturnType<typeof db>, email: string, memberEmail: string, charId: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  memberEmail = (memberEmail || '').toLowerCase().trim();
  if (!memberEmail || !charId) return { error: 'Member email and character required.' };

  const { data: memberRow } = await supabase.from('roster').select('status').eq('email', memberEmail).maybeSingle();
  if (!memberRow) {
    const { error } = await supabase.from('roster').insert({ email: memberEmail, status: 'active', registered_by: email });
    if (error) throw error;
  } else if (memberRow.status !== 'active') {
    await supabase.from('roster').update({ status: 'active' }).eq('email', memberEmail);
  }

  const { data: char } = await supabase.from('characters').select('char_id').eq('char_id', charId).maybeSingle();
  if (!char) return { error: 'Character not found.' };

  const { error } = await supabase.from('character_links').upsert(
    { char_id: charId, email: memberEmail },
    { onConflict: 'char_id,email', ignoreDuplicates: true }
  );
  if (error) throw error;
  return { success: true };
}

// Flat list of every character (id, ign, level, class, guild, primary
// email) for the admin "link an existing character" search/picker.
async function getAllCharacters(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const { data, error } = await supabase.from('characters').select('char_id, ign, level, char_class, guild, email');
  if (error) throw error;
  return (data || []).map(c => ({
    charId: c.char_id, ign: c.ign, level: c.level, charClass: c.char_class, guild: c.guild, primaryEmail: c.email,
  }));
}

// Unlinks memberEmail from charId. If that was the character's last
// remaining link, the character (and its links row) is fully deleted —
// same end result as the old single-owner "remove character" behavior.
// If other members are still linked, the character survives for them.
async function removeCharacter(supabase: ReturnType<typeof db>, email: string, charId: string, memberEmail?: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!charId) return { error: 'No character ID' };

  if (memberEmail) {
    const { error: ule } = await supabase.from('character_links').delete().eq('char_id', charId).eq('email', memberEmail.toLowerCase().trim());
    if (ule) throw ule;
  } else {
    // No specific member given — caller wants the character gone entirely.
    await supabase.from('character_links').delete().eq('char_id', charId);
  }

  const { count } = await supabase.from('character_links').select('email', { count: 'exact', head: true }).eq('char_id', charId);
  if (!count) {
    const { error } = await supabase.from('characters').delete().eq('char_id', charId);
    if (error) throw error;
  }
  return { success: true };
}

// Access-control check used by submit_attendance and the "my X" endpoints:
// is this email allowed to act as/view this character right now?
async function isLinkedToChar(supabase: ReturnType<typeof db>, email: string, charId: string): Promise<boolean> {
  const { data } = await supabase.from('character_links').select('email').eq('char_id', charId).eq('email', email).maybeSingle();
  return !!data;
}

async function declineMember(supabase: ReturnType<typeof db>, email: string, memberEmail: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const { error } = await supabase.from('roster').delete().eq('email', memberEmail);
  if (error) throw error;
  return { success: true };
}

async function updateCharacter(supabase: ReturnType<typeof db>, email: string, charId: string, fields: Record<string, string>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const update: Record<string, string> = {};
  if (fields.ign       !== undefined) update.ign        = fields.ign;
  if (fields.level     !== undefined) update.level      = fields.level;
  if (fields.charClass !== undefined) update.char_class = fields.charClass;
  if (fields.guild     !== undefined) update.guild      = fields.guild;
  if (fields.faction   !== undefined) update.faction    = fields.faction;
  if (fields.email     !== undefined) update.email      = fields.email;
  const { error } = await supabase.from('characters').update(update).eq('char_id', charId);
  if (error) throw error;

  // An IGN change is a straight rename of this same char_id — points,
  // lifetime_points, run_participants, character_links etc. all live keyed
  // off char_id, so they carry over automatically with no extra work. But
  // `ign` is also copied (denormalized) onto individual rows at write time
  // for display — attendance.ign and payouts.ign — rather than looked up
  // live each time. Without this cascade, only NEW rows created after the
  // rename would show the new name; every existing Attendance History row,
  // Drops run popup entry, and Payouts page row for this character would
  // keep showing the old IGN forever. This is what makes a plain
  // characters.ign edit (e.g. directly in Supabase) insufficient on its
  // own — this is the one extra step that makes it actually equivalent to
  // the old sheet's find-and-replace.
  if (fields.ign !== undefined && fields.ign) {
    const [{ error: ae }, { error: pe }] = await Promise.all([
      supabase.from('attendance').update({ ign: fields.ign }).eq('char_id', charId),
      supabase.from('payouts').update({ ign: fields.ign }).eq('char_id', charId),
    ]);
    if (ae) throw ae;
    if (pe) throw pe;
  }

  return { success: true };
}

async function getCharDetails(supabase: ReturnType<typeof db>, email: string, charId: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  const { data: char, error: ce } = await supabase.from('characters').select('*').eq('char_id', charId).maybeSingle();
  if (ce) throw ce;
  if (!char) return { error: 'Character not found' };

  // Find runs this character participated in
  const { data: rpRows } = await supabase.from('run_participants').select('run_id').eq('char_id', charId);
  const charRunIds = (rpRows || []).map(r => r.run_id);

  let itemsWon: unknown[] = [];
  if (charRunIds.length > 0) {
    const { data: salesData } = await supabase.from('sales').select('*').in('run_id', charRunIds);
    itemsWon = (salesData || [])
      .map(s => ({ itemName: s.item_name, boss: s.boss, totalGold: s.total_gold, winner: s.winner, soldAt: s.sold_at || '' }))
      .sort((a: { soldAt: string }, b: { soldAt: string }) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime());
  }

  return {
    charId, ign: char.ign, level: char.level, charClass: char.char_class,
    guild: char.guild, faction: char.faction, points: Number(char.points) || 0,
    email: char.email,
    linkedEmails: (char.linked_emails || '').split(',').map((e: string) => e.trim()).filter(Boolean),
    itemsWon,
  };
}

// ============================================================
//  ATTENDANCE
// ============================================================
// ── ATTENDANCE ELIGIBILITY WINDOW ───────────────────────────────
// A member can only submit attendance for a boss/mini if a scheduled
// event for it genuinely occurred recently — this is what actually
// stops "wrong boss" clicks and stale-timestamp submissions from ever
// reaching the grouping/repair logic in the first place, instead of
// trying to reconstruct sane data after the fact.
//
// The anchor is normally the event's START time (a 3h window opens once
// the fight begins) — except Siege, which anchors to the event's END
// (Siege runs long and attendance naturally gets logged once it's over,
// not while it's still ongoing).
//
// Exception: a Maintenance event's END time opens the same 3h window for
// EVERY boss/mini except Library Boss and Siege (those stay on their own
// fixed schedule regardless of maintenance).
async function checkAttendanceEligibility(supabase: ReturnType<typeof db>, bosses: string[], nowMs: number): Promise<{ ok: true; eventIdByBoss: Record<string, string> } | { ok: false; blocked: string[] }> {
  // Generous lookback pad — Maintenance windows can run long, and this
  // is a cheap over-fetch either way.
  const lookbackMs = nowMs - ATTENDANCE_WINDOW_MS - 24 * 60 * 60 * 1000;
  const relevantBosses = [...new Set([...bosses, 'Maintenance'])];

  const { data: evRows } = await supabase
    .from('events')
    .select('event_id, boss, scheduled_at, duration_minutes')
    .in('boss', relevantBosses)
    .gte('scheduled_at', new Date(lookbackMs).toISOString())
    .lte('scheduled_at', new Date(nowMs).toISOString());

  const anchorsByBoss: Record<string, Array<{ eventId: string; anchorMs: number }>> = {};
  let maintAnchor: number | null = null;
  let maintEventId: string | null = null;
  (evRows || []).forEach(r => {
    // Summoned events are never matched by boss name — members pick them
    // explicitly (see checkSummonEligibility). Without this skip, a summon
    // would hijack the real boss's "latest anchor" and vice versa.
    if (isSummonEventId(r.event_id)) return;
    const startMs = new Date(r.scheduled_at as string).getTime();
    const endMs = startMs + (Number(r.duration_minutes) || 0) * 60000;
    if (r.boss === 'Maintenance') {
      if (maintAnchor === null || endMs > maintAnchor) { maintAnchor = endMs; maintEventId = r.event_id as string; }
      return;
    }
    (anchorsByBoss[r.boss as string] ||= []).push({ eventId: r.event_id as string, anchorMs: r.boss === 'Siege' ? endMs : startMs });
  });

  // Fixed Library Boss / Siege schedule — never written to `events`, so
  // synthesize a stable per-occurrence id instead (RECUR_<boss>_<ms>) —
  // deterministic across calls for the same occurrence, used as the
  // grouping key in getGroupedRuns exactly like a real event_id.
  _recurringOccurrencesInWindow(lookbackMs, nowMs).forEach(o => {
    const anchor = o.boss === 'Siege' ? o.occMs + o.durationMinutes * 60000 : o.occMs;
    (anchorsByBoss[o.boss] ||= []).push({ eventId: o.id, anchorMs: anchor });
  });

  const eventIdByBoss: Record<string, string> = {};
  const blocked: string[] = [];

  for (const boss of bosses) {
    if (NO_COOLDOWN_BOSSES.has(boss)) continue; // no restrictions — see NO_COOLDOWN_BOSSES

    // A Maintenance that ENDED after a given anchor means the server came
    // back up (every boss respawned) partway through that anchor's normal
    // eligibility window — cap that specific anchor's window at the
    // maintenance's end instead of its usual +3h, so late stragglers for
    // the PRE-maintenance kill get blocked once the server's back up,
    // rather than silently attaching to (and merging with) whatever kill
    // happens next. An anchor created AFTER the maintenance ended (a fresh
    // post-restart event) is completely unaffected by this.
    const anchors = anchorsByBoss[boss] || [];
    let best: { eventId: string; anchorMs: number } | null = null;
    for (const a of anchors) {
      const cappedEnd = (maintAnchor !== null && a.anchorMs < maintAnchor)
        ? Math.min(a.anchorMs + ATTENDANCE_WINDOW_MS, maintAnchor)
        : a.anchorMs + ATTENDANCE_WINDOW_MS;
      if (nowMs >= a.anchorMs && nowMs <= cappedEnd && (!best || a.anchorMs > best.anchorMs)) best = a;
    }

    // Fallback: no dedicated event for this boss at all, but a Maintenance
    // just ended — treat its end as a substitute anchor (unchanged from
    // before). Library Boss/Siege never use this; they have their own
    // fixed schedule above.
    //
    // BUG FIX (2026-09-22): this used to hand out `maintEventId` verbatim
    // — the Maintenance event's OWN id — to every boss that fell into
    // this fallback. Since every boss/mini killed in the post-maintenance
    // window (before its own dedicated event exists) took this same
    // branch, they all ended up sharing ONE identical event_id across
    // completely different bosses. event_id is treated as an authoritative,
    // boss-unique run boundary everywhere downstream (getGroupedRuns'
    // grouping/status matching, linkLateSubmissions' late-link matching),
    // so that collision meant: (a) confirming any ONE of those bosses'
    // runs made every OTHER boss sharing the id display as "Confirmed"
    // too (getGroupedRuns matches a saved run by event_id alone), and
    // (b) late submissions for one boss got silently late-linked into a
    // different boss's confirmed run (linkLateSubmissions matched by
    // event_id alone). Deriving a per-boss id from the maintenance anchor
    // keeps every submitter of the SAME boss sharing the same id (so that
    // boss's own attendance still groups into one run, which is the whole
    // point of this fallback) while keeping different bosses apart.
    if (!best && maintAnchor !== null && maintEventId && boss !== 'Library Boss' && boss !== 'Siege') {
      if (nowMs >= maintAnchor && nowMs <= maintAnchor + ATTENDANCE_WINDOW_MS) {
        best = { eventId: `MAINT_${maintEventId}_${boss.replace(/[^a-zA-Z0-9]/g, '_')}`, anchorMs: maintAnchor };
      }
    }

    if (best) eventIdByBoss[boss] = best.eventId;
    else blocked.push(boss);
  }

  return blocked.length ? { ok: false, blocked } : { ok: true, eventIdByBoss };
}

// Validates the exact summoned events a member ticked on the Attendance
// page: each must exist, be a summonable boss, and be inside its 1h window.
async function checkSummonEligibility(supabase: ReturnType<typeof db>, eventIds: string[], nowMs: number): Promise<{ ok: true; entries: Array<{ eventId: string; boss: string }> } | { ok: false; message: string }> {
  const ids = [...new Set(eventIds)];
  if (ids.some(id => !isSummonEventId(id))) return { ok: false, message: 'Invalid summoned event. Nothing in this submission was recorded.' };
  const { data } = await supabase.from('events').select('event_id, boss, scheduled_at').in('event_id', ids);
  const byId: Record<string, { boss: string; startMs: number }> = {};
  (data || []).forEach(r => { byId[r.event_id as string] = { boss: r.boss as string, startMs: new Date(r.scheduled_at as string).getTime() }; });
  const entries: Array<{ eventId: string; boss: string }> = [];
  const closed: string[] = [];
  for (const id of ids) {
    const ev = byId[id];
    if (!ev || !Number.isFinite(ev.startMs) || !SUMMONABLE_BOSSES.has(ev.boss)) { closed.push('an unknown summon'); continue; }
    if (nowMs < ev.startMs || nowMs > ev.startMs + SUMMON_WINDOW_MS) { closed.push(`summoned ${ev.boss}`); continue; }
    entries.push({ eventId: id, boss: ev.boss });
  }
  if (closed.length) {
    return { ok: false, message: `Attendance for ${closed.join(', ')} is closed — summoned bosses only accept attendance for 1 hour after they're summoned. Nothing in this submission was recorded.` };
  }
  return { ok: true, entries };
}

// Summoned events whose 1h attendance window is open right now — powers the
// "Summoned" picker on the Attendance page.
async function getActiveSummons(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email provided' };
  const nowMs = Date.now();
  const { data, error } = await supabase.from('events')
    .select('event_id, boss, scheduled_at, created_by')
    .like('event_id', SUMMON_ID_PREFIX + '%')
    .gte('scheduled_at', new Date(nowMs - SUMMON_WINDOW_MS).toISOString())
    .lte('scheduled_at', new Date(nowMs).toISOString())
    .order('scheduled_at', { ascending: true });
  if (error) throw error;
  const displayByEmail = await resolveDisplayNames(supabase, (data || []).map(r => r.created_by as string));
  return (data || []).map(r => ({
    id: r.event_id, boss: r.boss, scheduledAt: r.scheduled_at,
    expiresAt: new Date(new Date(r.scheduled_at as string).getTime() + SUMMON_WINDOW_MS).toISOString(),
    points: Math.round((BOSS_POINTS[r.boss as string] || 0) * SUMMON_POINT_MULTIPLIER),
    createdBy: displayByEmail[r.created_by as string]?.display || 'Unknown Member',
  }));
}

async function submitAttendance(supabase: ReturnType<typeof db>, email: string, charId: string, bosses: string[], summonedEventIds: string[] = []) {
  if (await isRestricted(supabase, email)) {
    return { success: false, message: 'Your account is restricted from submitting attendance. Contact an admin if you believe this is a mistake.' };
  }
  bosses = Array.isArray(bosses) ? bosses : [];
  const summonIds = (Array.isArray(summonedEventIds) ? summonedEventIds : []).filter(x => typeof x === 'string').slice(0, 20);
  if (!bosses.length && !summonIds.length) return { success: false, message: 'No bosses selected.' };

  const { data: char } = await supabase.from('characters').select('ign, points, level, char_class').eq('char_id', charId).maybeSingle();
  if (!char) return { success: false, message: 'Invalid character.' };
  if (!(await isLinkedToChar(supabase, email, charId))) return { success: false, message: 'You are not linked to this character.' };

  const now = new Date();

  // Summoned events the member ticked (validated first — same all-or-nothing
  // rule as the schedule gate below).
  let summonEntries: Array<{ eventId: string; boss: string }> = [];
  if (summonIds.length) {
    const se = await checkSummonEligibility(supabase, summonIds, now.getTime());
    if (!se.ok) return { success: false, message: se.message };
    summonEntries = se.entries;
  }

  // All-or-nothing level gate: every boss has a minimum character level
  // (a few, like Platanista, vary by class). Same as the schedule gate
  // below — one under-leveled boss in the batch rejects the WHOLE
  // submission rather than silently dropping just that boss.
  const charLevel = Number(char.level) || 0;
  const underleveled = [...new Set([...bosses, ...summonEntries.map(e => e.boss)])].filter(b => charLevel < levelReqForBoss(b, char.char_class || ''));
  if (underleveled.length) {
    const reqList = underleveled.map(b => `${b} (Lv.${levelReqForBoss(b, char.char_class || '')}+)`).join(', ');
    return {
      success: false,
      message: `${char.ign} is Lv.${charLevel}, which doesn't meet the level requirement for ${reqList}. Nothing in this submission was recorded.`,
    };
  }

  // All-or-nothing schedule gate: if ANY selected boss has no recent
  // scheduled event backing it, the WHOLE submission is rejected — not
  // just the offending boss — so a mixed batch can't partially land.
  const eligibility = bosses.length
    ? await checkAttendanceEligibility(supabase, bosses, now.getTime())
    : { ok: true as const, eventIdByBoss: {} as Record<string, string> };
  if (!eligibility.ok) {
    return {
      success: false,
      message: `No recent event found for ${eligibility.blocked.join(', ')} within the last 3 hours. Check the schedule and make sure you selected the right boss(es) — nothing in this submission was recorded.`,
    };
  }

  const nowIso = now.toISOString();

  // A submission is a duplicate if this character already has an
  // attendance row tied to the SAME event — not "within some rolling time
  // window" like before. Each real boss kill is its own scheduled event
  // (confirmed: an event gets created for every boss/mini spawn), so
  // "already submitted for this event" is the correct, unambiguous
  // definition of a dupe — and it's what makes a late straggler for one
  // kill structurally unable to bleed into the next kill's run, which is
  // exactly the bug this replaces.
  const dedupeCheckBosses = bosses.filter(b => !NO_COOLDOWN_BOSSES.has(b));
  const eventIdsToCheck = dedupeCheckBosses.map(b => eligibility.eventIdByBoss[b]).filter(Boolean);
  const { data: recent } = eventIdsToCheck.length
    ? await supabase.from('attendance').select('event_id').eq('char_id', charId).in('event_id', eventIdsToCheck)
    : { data: [] as Array<{ event_id: string }> };
  const alreadySubmittedEventIds = new Set((recent || []).map(r => r.event_id));
  const duplicateBosses = dedupeCheckBosses.filter(b => alreadySubmittedEventIds.has(eligibility.eventIdByBoss[b]));
  const newBosses = bosses.filter(b => !duplicateBosses.includes(b));

  // Same per-event dedupe for summons: one submission per character per
  // summoned event.
  const summonIdList = summonEntries.map(e => e.eventId);
  const { data: recentSummons } = summonIdList.length
    ? await supabase.from('attendance').select('event_id').eq('char_id', charId).in('event_id', summonIdList)
    : { data: [] as Array<{ event_id: string }> };
  const alreadySummonIds = new Set((recentSummons || []).map(r => r.event_id));
  const duplicateSummons = summonEntries.filter(e => alreadySummonIds.has(e.eventId));
  const newSummons = summonEntries.filter(e => !alreadySummonIds.has(e.eventId));
  const duplicateLabels = [...duplicateBosses, ...duplicateSummons.map(e => `${e.boss} (summoned)`)];

  if (!newBosses.length && !newSummons.length) {
    return {
      success: false,
      message: `Already recorded for ${duplicateLabels.join(', ')} in this window. If this is a genuine second kill, message an admin on Kakao with a screenshot of your attendance and they'll add it manually.`,
    };
  }

  let totalPoints = 0;
  const rows = newBosses.map(boss => {
    const pts = BOSS_POINTS[boss] || 0;
    totalPoints += pts;
    // NO_COOLDOWN_BOSSES (Kooby Dic) are intentionally never tied to an
    // event — they fall back to the legacy rolling-gap grouping in
    // getGroupedRuns instead, which is actually the right behavior for a
    // boss that legitimately spawns several times in quick succession.
    return { ts: nowIso, email, char_id: charId, ign: char.ign, boss, points: pts, run_id: '', event_id: eligibility.eventIdByBoss[boss] || '' };
  });
  newSummons.forEach(e => {
    const pts = Math.round((BOSS_POINTS[e.boss] || 0) * SUMMON_POINT_MULTIPLIER);
    totalPoints += pts;
    rows.push({ ts: nowIso, email, char_id: charId, ign: char.ign, boss: e.boss, points: pts, run_id: '', event_id: e.eventId });
  });

  const { data: inserted, error: ae } = await supabase.from('attendance').insert(rows).select('id, boss, ts, event_id');
  if (ae) throw ae;

  // lifetime_points only ever goes up (mirrors every point gain, never
  // reduced by a point deduction) — points is the current/spendable total
  // shown as "Current Points" and used for leaderboard ranking.
  const { data: charForLifetime } = await supabase.from('characters').select('lifetime_points').eq('char_id', charId).maybeSingle();
  const { error: ue } = await supabase.from('characters')
    .update({
      points: (Number(char.points) || 0) + totalPoints,
      lifetime_points: (Number(charForLifetime?.lifetime_points) || 0) + totalPoints,
    })
    .eq('char_id', charId);
  if (ue) throw ue;

  // A submission can still land inside a run's 2h window after that run
  // has already been confirmed (e.g. a straggler, or a fast respawn).
  // Confirming a run only locks in its loot — it was never meant to cut
  // off attendance — so instead of leaving these orphaned, fold the
  // submitter straight into the confirmed run's payout split.
  await linkLateSubmissions(supabase, charId, inserted || []);

  return {
    success: true, count: newBosses.length + newSummons.length, pointsEarned: totalPoints, ign: char.ign,
    skipped: duplicateLabels.length ? duplicateLabels : undefined,
    skippedMessage: duplicateLabels.length
      ? `${duplicateLabels.join(', ')} already recorded in this window — if that's a genuine second kill, message an admin on Kakao with a screenshot and they'll add it manually.`
      : undefined,
  };
}

// For each newly-submitted row, check whether a Confirmed run already
// exists for that boss whose window contains this submission's
// timestamp. If so: stamp the row with that run's id, mark it
// late_linked (purely informational, for the admin review list), and
// add the character to run_participants so future — not yet sold —
// items from that run split to include them. Already-sold items in
// that run are not retroactively re-split; see deleteAttendance for
// the corresponding undo path.
async function linkLateSubmissions(supabase: ReturnType<typeof db>, charId: string, rows: Array<{ id: string; boss: string; ts: string; event_id: string }>) {
  if (!rows.length) return;

  const bosses = [...new Set(rows.map(r => r.boss))];
  const { data: confirmedRuns } = await supabase
    .from('runs')
    .select('run_id, boss, window_start, event_id')
    .eq('status', 'Confirmed')
    .in('boss', bosses);
  if (!confirmedRuns || !confirmedRuns.length) return;

  // Legacy rolling-gap fallback data — only needed for rows with no
  // event_id (NO_COOLDOWN_BOSSES / Kooby Dic, or pre-migration history).
  // Every normal boss submission now carries an event_id and matches
  // exactly below, no gap math involved.
  const needsLegacy = rows.some(r => !r.event_id);
  const lastTsByRun: Record<string, number> = {};
  if (needsLegacy) {
    const runIds = confirmedRuns.map(r => r.run_id);
    const { data: linkedRows } = runIds.length
      ? await supabase.from('attendance').select('run_id, ts').in('run_id', runIds)
      : { data: [] as Array<{ run_id: string; ts: string }> };
    (linkedRows || []).forEach(r => {
      const t = new Date(r.ts).getTime();
      if (!lastTsByRun[r.run_id] || t > lastTsByRun[r.run_id]) lastTsByRun[r.run_id] = t;
    });
  }

  for (const row of rows) {
    let match: { run_id: string; boss: string; window_start: string; event_id: string | null } | undefined;
    if (row.event_id) {
      // Authoritative: this row's event IS the run boundary — exact match,
      // no gap heuristics needed, and no risk of crossing into a
      // different real kill's run.
      //
      // DEFENSE-IN-DEPTH (2026-09-22): also require r.boss === row.boss.
      // event_id is supposed to be boss-unique already, but the
      // post-maintenance eligibility fallback used to hand the SAME
      // event_id to every boss killed shortly after a Maintenance (see
      // checkAttendanceEligibility) — which let a late submission for
      // one boss get silently late-linked into a DIFFERENT boss's
      // already-confirmed run purely because they shared that id. The
      // boss check keeps that from ever happening again even if some
      // other future bug reintroduces a shared event_id.
      match = confirmedRuns.find(r => r.event_id === row.event_id && r.boss === row.boss);
    } else {
      const ts = new Date(row.ts).getTime();
      match = confirmedRuns.find(r => {
        if (r.boss !== row.boss || r.event_id) return false; // never gap-match into an event-anchored run
        const startMs = new Date(r.window_start).getTime();
        const lastMs  = lastTsByRun[r.run_id] ?? startMs;
        return ts >= startMs && ts - lastMs <= GROUP_WINDOW_MS;
      });
    }
    if (!match) continue;

    await supabase.from('attendance').update({ run_id: match.run_id, late_linked: true }).eq('id', row.id);
    // ignoreDuplicates so resubmitting doesn't error or double-count —
    // membership in run_participants is per-character, not per-submission.
    await supabase.from('run_participants').upsert(
      { run_id: match.run_id, char_id: charId },
      { onConflict: 'run_id,char_id', ignoreDuplicates: true }
    );
  }
}

async function getMyAttendance(supabase: ReturnType<typeof db>, email: string, charId: string) {
  if (!(await isLinkedToChar(supabase, email, charId))) return { error: 'Not linked to this character.' };
  // Filtered by char_id only (not by submitter email) so a shared
  // character shows its full history to everyone linked to it, not just
  // whichever of the linked members happened to tap the boss in-app.
  const { data, error } = await supabase
    .from('attendance')
    .select('ts, boss, points, run_id, event_id')
    .eq('char_id', charId)
    .order('ts', { ascending: false });
  if (error) throw error;
  return (data || []).map(r => ({ timestamp: r.ts || '', boss: r.boss, points: r.points, runId: r.run_id, summoned: isSummonEventId(r.event_id) }));
}

// Admin-only: every attendance submission across the whole alliance, most
// recent first. Powers the "Show history for: All" option on the
// Attendance History page so admins can audit the full log in one place.
async function getAllAttendance(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  // Same class of bug as getGroupedRuns used to have (see the comment
  // there): an unbounded .select() with no .range() gets silently capped
  // at 1000 rows by PostgREST. Here that showed up as the Attendance
  // History "Total Submissions" stat chip (which just does att.length on
  // the frontend) freezing at 1000 once the table passed that size,
  // rather than dropping any particular rows — the whole result set was
  // truncated. Paginate through in pages of PAGE_SIZE until a short page
  // comes back.
  const PAGE_SIZE = 1000;
  const rows: Array<{ id: string; ts: string; boss: string; points: number; run_id: string; char_id: string; ign: string; email: string; event_id: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('attendance')
      .select('id, ts, boss, points, run_id, char_id, ign, email, event_id')
      .order('ts', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows.map(r => ({
    id: r.id, timestamp: r.ts || '', boss: r.boss, points: r.points, runId: r.run_id,
    charId: r.char_id, ign: r.ign, email: r.email, summoned: isSummonEventId(r.event_id),
  }));
}

// Powers the "Assign to run" dropdown in the attendance-fix modal — the
// last 100 confirmed runs for a given boss, most recent first, so an
// admin correcting a wrong-boss or wrong-time submission can pick the
// actual run it belongs to instead of relying on any auto-grouping.
async function getRunsForBoss(supabase: ReturnType<typeof db>, email: string, boss: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const { data, error } = await supabase
    .from('runs')
    .select('run_id, window_start')
    .eq('boss', boss)
    .order('window_start', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data || []).map(r => ({ runId: r.run_id, windowStart: r.window_start }));
}

// The escape hatch this whole run-grouping saga was missing: a direct way
// to fix ONE bad submission (wrong boss picked, or a timestamp glitch that
// landed it in the wrong window) without needing a full historical
// repair script. Either or both of `boss` / `runId` may be provided:
//   - boss: corrects a wrong-boss submission. If runId isn't also given
//     and the boss actually changed, the row is detached (run_id='') since
//     its old run_id belonged to the old boss and can't still apply.
//   - runId: '' detaches the row (back to Not Confirmed/unlinked);
//     a specific run_id reassigns it — but only if that run's own boss
//     matches the row's (possibly just-corrected) boss, so this can't
//     silently create a cross-boss run_participants entry.
// Keeps run_participants AND runs.participant_ids in sync for both the
// old and new run, so this doesn't quietly drift from ground truth that
// a future repair might rely on.
async function editAttendanceRow(supabase: ReturnType<typeof db>, email: string, params: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!(await isDropsHandler(supabase, email))) return { error: 'Only a Drops Handler or Super Admin can fix attendance.' };

  const attendanceId = params.attendanceId as string;
  const newBoss = params.boss as string | undefined;
  const newRunIdParam = params.runId as string | undefined; // undefined = leave as-is, '' = detach

  const { data: row, error: fe } = await supabase
    .from('attendance').select('id, boss, run_id, char_id').eq('id', attendanceId).maybeSingle();
  if (fe) throw fe;
  if (!row) return { error: 'Attendance row not found.' };

  const oldRunId  = row.run_id || '';
  const finalBoss = (newBoss && newBoss !== row.boss) ? newBoss : row.boss;
  const bossChanged = finalBoss !== row.boss;

  let finalRunId = oldRunId;
  if (newRunIdParam !== undefined) {
    if (newRunIdParam === '') {
      finalRunId = '';
    } else {
      const { data: targetRun } = await supabase.from('runs').select('run_id, boss').eq('run_id', newRunIdParam).maybeSingle();
      if (!targetRun) return { error: 'Target run not found.' };
      if (targetRun.boss !== finalBoss) return { error: `That run is for ${targetRun.boss}, not ${finalBoss}.` };
      finalRunId = newRunIdParam;
    }
  } else if (bossChanged) {
    finalRunId = ''; // old run_id belonged to the old boss — can't still apply
  }

  await supabase.from('attendance').update({ boss: finalBoss, run_id: finalRunId }).eq('id', attendanceId);

  // Sync run_participants + runs.participant_ids for whichever of the old
  // and new runs actually changed.
  for (const runId of new Set([oldRunId, finalRunId].filter(Boolean))) {
    const { data: stillThere } = await supabase
      .from('attendance').select('id').eq('run_id', runId).eq('char_id', row.char_id).limit(1);
    const { data: runRow } = await supabase.from('runs').select('participant_ids').eq('run_id', runId).maybeSingle();
    const pids = new Set((runRow?.participant_ids as string || '').split(',').map(s => s.trim()).filter(Boolean));

    if (!stillThere || !stillThere.length) {
      await supabase.from('run_participants').delete().eq('run_id', runId).eq('char_id', row.char_id);
      pids.delete(row.char_id);
    } else if (runId === finalRunId) {
      await supabase.from('run_participants').upsert(
        { run_id: runId, char_id: row.char_id }, { onConflict: 'run_id,char_id', ignoreDuplicates: true }
      );
      pids.add(row.char_id);
    }
    await supabase.from('runs').update({ participant_ids: [...pids].join(',') }).eq('run_id', runId);
  }

  return { success: true };
}

// ============================================================
//  RUNS
// ============================================================
async function getGroupedRuns(supabase: ReturnType<typeof db>, email: string, days?: number) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  // Drops page pagination: the frontend asks for a small lookback window
  // first (5 days) and grows it 5 days at a time via "Show more", so a
  // typical page load only groups a handful of days of attendance instead
  // of the full 30-day history every time. Callers that don't care about
  // pagination (the login-time dashboard prefetch) omit `days` and keep
  // getting the original 30-day window.
  const lookbackDays = (typeof days === 'number' && days > 0) ? days : 30;

  // IMPORTANT: this query used to have no date bound and no explicit
  // .range()/.limit(). Supabase/PostgREST caps unbounded selects at 1000
  // rows by default, and since we sort ascending by ts, that cap silently
  // keeps the OLDEST 1000 rows and drops everything newer once the table
  // passes ~1000 total attendance rows — which is why recent boss kills
  // (e.g. today's Actaemon/Billiard runs) stopped appearing on the Drops
  // page while older runs kept showing fine. Bounding to a recent window
  // helps keep this from re-scanning the whole table's history on every
  // load, but it does NOT by itself dodge the 1000-row cap: once the
  // alliance's submission volume passes ~1000 rows within the 30-day
  // window itself (which happens quickly once the alliance is active —
  // see the identical cap bug already found in getAllAttendance), the
  // cap kicks back in and silently drops the newest rows again — which
  // is exactly what was still happening here. Paginating with .range()
  // is the actual fix; the date bound is just an optimization on top of
  // it, not a substitute for it.
  const groupedRunsCutoff = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();
  const PAGE_SIZE = 1000;
  const attRows: Array<{ id: string; ts: string; char_id: string; ign: string; email: string; boss: string; manually_added: boolean; run_id: string; event_id: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error: ae } = await supabase
      .from('attendance')
      .select('id, ts, char_id, ign, email, boss, manually_added, run_id, event_id')
      .gte('ts', groupedRunsCutoff)
      .order('ts', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (ae) throw ae;
    attRows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }

  // Saved runs: only the columns this function reads, and only runs that can
  // matter for the attendance window above. This used to be
  // `runs.select('*')` with no filter — every run ever confirmed, on every
  // admin login (and silently truncated at 1000 rows once history grew past
  // that). A saved run can only be matched to a displayed window three ways:
  //   - by run_id stamped on an attendance row  -> fetched by id below
  //   - by event_id / boss                      -> its window_start is inside
  //   - by boss + window_start proximity           the window (+ GROUP_WINDOW_MS)
  // so the date bound plus the by-id top-up cover every match path the old
  // unbounded query could produce.
  type SavedRunRow = { run_id: string; boss: string; window_start: string; event_id: string | null; drops: string; status: string; notes: string; confirmed_at: string | null; confirmed_by: string | null };
  const RUN_COLS = 'run_id, boss, window_start, event_id, drops, status, notes, confirmed_at, confirmed_by';
  const runsCutoff = new Date(new Date(groupedRunsCutoff).getTime() - GROUP_WINDOW_MS).toISOString();
  const savedRuns = await fetchAllPages<SavedRunRow>((from, to) =>
    supabase.from('runs').select(RUN_COLS)
      .gte('window_start', runsCutoff)
      .order('window_start', { ascending: false }).order('run_id', { ascending: true })
      .range(from, to));
  {
    const haveRunIds = new Set(savedRuns.map(r => r.run_id));
    const missingRunIds = [...new Set((attRows || []).map(r => r.run_id).filter(id => id && !haveRunIds.has(id)))];
    for (let i = 0; i < missingRunIds.length; i += 80) {
      const { data: extra, error: xe } = await supabase.from('runs').select(RUN_COLS).in('run_id', missingRunIds.slice(i, i + 80));
      if (xe) throw xe;
      savedRuns.push(...((extra || []) as SavedRunRow[]));
    }
  }

  // Confirmed runs are authoritative from run_participants (the actual
  // payout-split source of truth, including anyone late-linked after
  // confirmation) rather than the live attendance regroup below — the
  // regroup is still used for Not Confirmed runs, which don't have a
  // run_participants row yet.
  const savedRunIds = (savedRuns || []).map(r => r.run_id).filter(Boolean);
  const participantsByRun = await getParticipantsByRun(supabase, savedRunIds);

  // Ground truth for the confirm popup's per-submission list (raw
  // attendance rows, not deduped by charId — a boss like Kooby Dic has no
  // submission cooldown, see NO_COOLDOWN_BOSSES, so the same character can
  // legitimately have several rows in one run). Built from attRows, same
  // 30-day cutoff as everything else here.
  const submissionsByRun: Record<string, Array<{ charId: string; ign: string; email: string; attendanceId: string; manuallyAdded: boolean; ts: string }>> = {};
  (attRows || []).forEach(r => {
    if (!r.run_id) return;
    (submissionsByRun[r.run_id] ||= []).push({
      charId: r.char_id, ign: r.ign, email: r.email, attendanceId: r.id,
      manuallyAdded: !!r.manually_added, ts: r.ts,
    });
  });

  // Group attendance into runs. Two paths:
  //  - Rows with an event_id (the normal case now — every real boss/mini
  //    kill gets a dedicated scheduled event) group by that event_id
  //    directly. The event itself is the authoritative run boundary, so
  //    there's no gap-threshold heuristic left to get wrong: a late
  //    straggler for one kill can never bleed into the next kill's run,
  //    because they're tied to different events regardless of how close
  //    their timestamps land.
  //  - Rows with no event_id (NO_COOLDOWN_BOSSES / Kooby Dic — always —
  //    plus any pre-migration history) fall back to the old rolling-gap
  //    clustering, unchanged.
  const bossGroups: Record<string, Array<{ id: string; ts: number; charId: string; ign: string; email: string; manuallyAdded: boolean; runId: string; eventId: string }>> = {};
  (attRows || []).forEach(r => {
    if (!bossGroups[r.boss]) bossGroups[r.boss] = [];
    bossGroups[r.boss].push({ id: r.id, ts: new Date(r.ts).getTime(), charId: r.char_id, ign: r.ign, email: r.email, manuallyAdded: !!r.manually_added, runId: r.run_id || '', eventId: r.event_id || '' });
  });

  const runs: Array<{ boss: string; windowStart: number; windowEnd: number; linkedRunId: string; eventId: string; participants: Array<{ charId: string; ign: string; email: string; attendanceId: string; manuallyAdded: boolean }>; submissions: Array<{ charId: string; ign: string; email: string; attendanceId: string; manuallyAdded: boolean; ts: string }> }> = [];
  Object.keys(bossGroups).forEach(boss => {
    const entries = bossGroups[boss].sort((a, b) => a.ts - b.ts);

    const eventGroups: Record<string, typeof entries> = {};
    const legacyEntries: typeof entries = [];
    entries.forEach(e => { if (e.eventId) (eventGroups[e.eventId] ||= []).push(e); else legacyEntries.push(e); });

    Object.values(eventGroups).forEach(group => {
      const windowStart = Math.min(...group.map(e => e.ts));
      runs.push(buildRun(boss, windowStart, group));
    });

    // Legacy rolling-gap fallback, same algorithm as before.
    let windowStart: number | null = null;
    let lastTs: number | null = null;
    let windowEntries: typeof entries = [];
    legacyEntries.forEach(e => {
      if (windowStart === null) { windowStart = e.ts; lastTs = e.ts; windowEntries = [e]; }
      else if (e.ts - lastTs! <= GROUP_WINDOW_MS) { windowEntries.push(e); lastTs = e.ts; }
      else { runs.push(buildRun(boss, windowStart!, windowEntries)); windowStart = e.ts; lastTs = e.ts; windowEntries = [e]; }
    });
    if (windowEntries.length > 0) runs.push(buildRun(boss, windowStart!, windowEntries));
  });

  runs.sort((a, b) => b.windowStart - a.windowStart);

  // Lookup for ign/email/attendanceId by charId, used to hydrate
  // run_participants (which only stores charId) back into the shape the
  // frontend expects. Built from the same attendance rows above. When a
  // char has multiple attendance rows (e.g. re-linked late submission),
  // the most recent one wins — good enough for display + the "remove"
  // action, which targets whichever row is currently linked to this run.
  const charInfo: Record<string, { charId: string; ign: string; email: string; attendanceId: string; manuallyAdded: boolean }> = {};
  (attRows || []).forEach(r => { charInfo[r.char_id] = { charId: r.char_id, ign: r.ign, email: r.email, attendanceId: r.id, manuallyAdded: !!r.manually_added }; });

  return runs.map(run => {
    // Prefer the run_id actually stamped on this window's attendance rows
    // (ground truth, immune to windowStart drift). Next, an exact event_id
    // match — equally authoritative, and the only option for a run that's
    // event-anchored but hasn't had any of its rows' run_id set yet (e.g.
    // just-confirmed before linkAttendanceToRun's update lands). Only fall
    // back to the old boss+windowStart proximity match for legacy rows
    // that predate both run_id and event_id being reliably set.
    //
    // DEFENSE-IN-DEPTH (2026-09-22): also require r.boss === run.boss on
    // the event_id branch. event_id is *supposed* to be boss-unique, but
    // the post-maintenance eligibility fallback used to hand out one
    // shared event_id to every boss (see checkAttendanceEligibility) —
    // which meant confirming ANY one of those bosses made every other
    // boss sharing that id display as "Confirmed" too, since this match
    // ignored boss entirely. Keeping the boss check here means a future
    // event_id collision (whatever its cause) can never again bleed one
    // boss's confirmed status/participants/drops onto an unrelated boss.
    const saved = run.linkedRunId
      ? (savedRuns || []).find(r => r.run_id === run.linkedRunId)
      : run.eventId
      ? (savedRuns || []).find(r => r.event_id === run.eventId && r.boss === run.boss)
      : (savedRuns || []).find(r =>
          r.boss === run.boss && Math.abs(new Date(r.window_start).getTime() - run.windowStart) < 60000
        );
    const confirmedParticipants = saved ? (participantsByRun[saved.run_id] || []).map(id => charInfo[id]).filter(Boolean) : null;
    // NOTE: confirmedParticipants is either null (no matching saved run) or
    // an array. An empty array is still truthy in JS, so `confirmedParticipants
    // || run.participants` was silently keeping a genuine [] (run_participants
    // has zero rows for this run — e.g. it was confirmed while the modal was
    // showing an empty roster, see confirmRun) instead of falling back to the
    // live attendance regroup, which still has the real attendee list. Only
    // trust confirmedParticipants when it actually has entries; otherwise the
    // raw regroup from attendance is the best available truth.
    const participants = (confirmedParticipants && confirmedParticipants.length) ? confirmedParticipants : run.participants;
    // Same null-vs-empty-array caution as confirmedParticipants above: only
    // trust the confirmed-run's raw submission rows when there actually are
    // any, otherwise fall back to the live regroup's submissions.
    const confirmedSubmissions = saved ? (submissionsByRun[saved.run_id] || []) : null;
    const submissions = (confirmedSubmissions && confirmedSubmissions.length) ? confirmedSubmissions : run.submissions;
    return {
      runId:            saved ? saved.run_id : null,
      boss:             run.boss,
      eventId:          run.eventId || null,
      summoned:         isSummonEventId(run.eventId),
      windowStart:      new Date(run.windowStart).toISOString(),
      windowEnd:        new Date(run.windowEnd).toISOString(),
      participants,
      participantCount: participants.length,
      submissions,
      drops:            saved ? saved.drops : '',
      status:           saved ? saved.status : 'Not Confirmed',
      notes:            saved ? saved.notes  : '',
      confirmedAt:      saved?.confirmed_at  || '',
      confirmedBy:      saved?.confirmed_by  || '',
    };
  });
}

function buildRun(boss: string, windowStart: number, entries: Array<{ id: string; ts: number; charId: string; ign: string; email: string; manuallyAdded: boolean; runId: string; eventId: string }>) {
  const seen = new Set<string>();
  const participants: Array<{ charId: string; ign: string; email: string; attendanceId: string; manuallyAdded: boolean }> = [];
  entries.forEach(e => { if (!seen.has(e.charId)) { seen.add(e.charId); participants.push({ charId: e.charId, ign: e.ign, email: e.email, attendanceId: e.id, manuallyAdded: e.manuallyAdded }); } });

  // Raw per-submission list (NOT deduped by charId) for the Drops confirm
  // popup — see NO_COOLDOWN_BOSSES / submissionsByRun above for why a
  // single character can have more than one row here. Most recent first,
  // matching how Attendance History orders things.
  const submissions = [...entries]
    .sort((a, b) => b.ts - a.ts)
    .map(e => ({ charId: e.charId, ign: e.ign, email: e.email, attendanceId: e.id, manuallyAdded: e.manuallyAdded, ts: new Date(e.ts).toISOString() }));

  // Every entry in a group shares the same eventId by construction (they
  // were partitioned by it) — '' for the legacy/gap-clustered path.
  const eventId = entries[0]?.eventId || '';

  // Which confirmed run (if any) this window is actually linked to — read
  // directly off the attendance rows' own run_id rather than re-derived
  // from timing. Previously getGroupedRuns() matched a saved run to this
  // window by comparing windowStart values within a 60s tolerance, which
  // silently breaks (run appears to have 0/wrong participants, or drops
  // out of the confirmed list entirely) whenever the live regroup's
  // computed windowStart drifts from the value frozen in runs.window_start
  // at confirm time — e.g. after a late-linked submission reshuffles which
  // entry anchors the window. attendance.run_id is the ground truth written
  // by confirmRun/linkAttendanceToRun and never needs to be recomputed, so
  // take a majority vote of the non-empty run_ids actually present on this
  // window's rows instead of guessing from timestamps.
  const runIdCounts: Record<string, number> = {};
  entries.forEach(e => { if (e.runId) runIdCounts[e.runId] = (runIdCounts[e.runId] || 0) + 1; });
  let linkedRunId = '';
  let bestCount = 0;
  Object.keys(runIdCounts).forEach(id => { if (runIdCounts[id] > bestCount) { bestCount = runIdCounts[id]; linkedRunId = id; } });

  return { boss, windowStart, windowEnd: windowStart + GROUP_WINDOW_MS, linkedRunId, eventId, participants, submissions };
}

// ============================================================
//  ONE-TIME REPAIR: undo the fixed-window SQL backfill
// ============================================================
// A manual SQL backfill (run directly against Supabase, outside this
// codebase) tried to re-link orphaned attendance rows (run_id = '') to
// their confirmed run using `ts BETWEEN runs.window_start AND
// runs.window_end` — a *fixed* 4h window anchored to the run's original
// confirm-time windowStart. That's not how this app actually groups
// runs: the real algorithm (see the loop in getGroupedRuns / buildRun
// above) is a *rolling* gap — a new run only starts once GROUP_WINDOW_MS
// has elapsed since the boss's LAST recorded kill, not 4h from its first.
// For any boss killed more than once within 4h of an earlier confirmed
// run (Devilang/Faith/Actaemon/Billiard all qualify), the backfill
// force-stamped later, genuinely separate kills' attendance onto that
// earlier run's run_id, scrambling participant counts.
//
// A first version of this repair (recompute the true rolling-gap windows
// and match each whole window to at most one saved run) was ALSO wrong:
// a single rolling window can legitimately contain multiple, genuinely
// separate confirmed runs of the same boss chained together by a handful
// of bridging/late entries — e.g. two Actaemon kills ~6h apart still
// count as one rolling window if a straggler submission lands in between.
// Assuming a strict 1-window-to-1-run mapping silently merged those runs'
// participants into whichever one a `.find()` happened to return first,
// zeroing out the other — which is exactly what made things worse.
//
// This version instead trusts `runs.participant_ids` as ground truth —
// it's the admin-confirmed record from the moment each run was actually
// confirmed, and neither the bad SQL backfill nor the first repair
// attempt ever touched it. For each attendance row:
//   1. If its char_id appears in some saved run's participant_ids for
//      the same boss, assign it to whichever such run's window_start is
//      closest in time (handles a person attending the same recurring
//      boss on many different days — and correctly splits merged
//      rolling windows, since each half's real participants are still
//      listed against their own run).
//   2. Otherwise (char was never part of any confirmed run's original
//      participant list — i.e. a genuine straggler), fall back to the
//      true rolling-gap window, but ONLY assign it when that window
//      unambiguously matches exactly one saved run.
//   3. Anything still unresolved is left at run_id = '' rather than
//      guessed — safe: it stays visible in Attendance History and can be
//      attached to a run manually via "add participant" if needed.
// Then run_participants is rebuilt from scratch to mirror the corrected
// attendance.run_id values (safe: every run_participants row always has
// a matching attendance row — see addRunParticipant).
// Super-admin only. Safe to re-run: fully idempotent, and rows that are
// already correct are left untouched.
async function repairRunLinks(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Super Admin only.' };

  const PAGE_SIZE = 1000;
  const attRows: Array<{ id: string; ts: string; char_id: string; boss: string; run_id: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error: ae } = await supabase
      .from('attendance')
      .select('id, ts, char_id, boss, run_id')
      .order('ts', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (ae) throw ae;
    attRows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }

  const { data: savedRunsRaw } = await supabase.from('runs').select('run_id, boss, window_start, participant_ids');
  const savedRuns = (savedRunsRaw || []).map(r => ({
    runId: r.run_id as string,
    boss: r.boss as string,
    ws: new Date(r.window_start as string).getTime(),
    pids: new Set((r.participant_ids as string || '').split(',').map(s => s.trim()).filter(Boolean)),
  }));
  const { data: resetRow } = await supabase.from('window_resets').select('reset_at').eq('id', 1).maybeSingle();
  const globalResetMs = resetRow ? new Date(resetRow.reset_at).getTime() : null;

  const correctedRunId: Record<string, string> = {}; // attendance.id -> rightful run_id ('' = leave unlinked)

  // Tier 1: ground truth from runs.participant_ids, nearest-window_start
  // tie-break for chars who've attended this boss on multiple days —
  // but ONLY among candidates whose ts actually falls within that run's
  // own original [window_start, window_start+GROUP_WINDOW_MS] span.
  // Without this bound, a straggler from a genuinely later/separate kill
  // (never listed in THAT run's participant_ids, because that's exactly
  // what made them a straggler) could still be "the nearest match" for
  // an EARLIER run simply because they legitimately also attended that
  // earlier one and are listed there — wrongly pulling them 12+ hours
  // away from where their attendance row actually belongs.
  const savedByBoss: Record<string, typeof savedRuns> = {};
  savedRuns.forEach(r => { (savedByBoss[r.boss] ||= []).push(r); });
  attRows.forEach(r => {
    const ts = new Date(r.ts).getTime();
    const candidates = (savedByBoss[r.boss] || []).filter(s =>
      s.pids.has(r.char_id) && ts >= s.ws && ts <= s.ws + GROUP_WINDOW_MS
    );
    if (!candidates.length) return;
    const best = candidates.reduce((a, b) => Math.abs(a.ws - ts) <= Math.abs(b.ws - ts) ? a : b);
    correctedRunId[r.id] = best.runId;
  });

  // Tier 2: for rows tier 1 couldn't place, recompute the true rolling-gap
  // windows (same algorithm as getGroupedRuns/buildRun) and assign only
  // where a window unambiguously matches exactly one saved run.
  const byBoss: Record<string, Array<{ id: string; ts: number; charId: string }>> = {};
  attRows.forEach(r => { (byBoss[r.boss] ||= []).push({ id: r.id, ts: new Date(r.ts).getTime(), charId: r.char_id }); });

  Object.keys(byBoss).forEach(boss => {
    const entries = byBoss[boss].sort((a, b) => a.ts - b.ts);
    const bossSavedRuns = savedByBoss[boss] || [];
    let windowStart: number | null = null;
    let lastTs: number | null = null;
    let windowEntries: typeof entries = [];

    const flush = () => {
      if (windowEntries.length === 0) return;
      const unresolved = windowEntries.filter(e => correctedRunId[e.id] === undefined);
      if (unresolved.length === 0) return;
      const firstTs = windowEntries[0].ts;
      const lastEntryTs = windowEntries[windowEntries.length - 1].ts;
      const matches = bossSavedRuns.filter(r => r.ws >= firstTs && r.ws <= lastEntryTs);
      if (matches.length === 1) {
        unresolved.forEach(e => { correctedRunId[e.id] = matches[0].runId; });
      }
      // matches.length === 0 or > 1: leave unresolved (tier 3, run_id='')
    };

    entries.forEach(e => {
      const crossesReset = globalResetMs != null && windowStart !== null && windowStart < globalResetMs && e.ts >= globalResetMs;
      if (windowStart === null) { windowStart = e.ts; lastTs = e.ts; windowEntries = [e]; }
      else if (!crossesReset && e.ts - lastTs! <= GROUP_WINDOW_MS) { windowEntries.push(e); lastTs = e.ts; }
      else { flush(); windowStart = e.ts; lastTs = e.ts; windowEntries = [e]; }
    });
    flush();
  });

  // Tier 3: anything still unresolved is left alone at run_id=''.
  Object.keys(byBoss).forEach(boss => {
    byBoss[boss].forEach(e => { if (correctedRunId[e.id] === undefined) correctedRunId[e.id] = ''; });
  });

  const rebuiltParticipants: Record<string, Set<string>> = {};
  attRows.forEach(r => {
    const rid = correctedRunId[r.id];
    if (rid) (rebuiltParticipants[rid] ||= new Set()).add(r.char_id);
  });

  // Only touch rows whose run_id is actually wrong.
  const toCorrect = attRows.filter(r => correctedRunId[r.id] !== (r.run_id || ''));
  const CHUNK = 200;
  for (let i = 0; i < toCorrect.length; i += CHUNK) {
    const chunk = toCorrect.slice(i, i + CHUNK);
    const byTarget: Record<string, string[]> = {};
    chunk.forEach(r => { (byTarget[correctedRunId[r.id]] ||= []).push(r.id); });
    for (const target of Object.keys(byTarget)) {
      await supabase.from('attendance').update({ run_id: target }).in('id', byTarget[target]);
    }
  }

  // Rebuild run_participants for every confirmed run from scratch so it
  // exactly mirrors the now-corrected attendance.run_id values.
  let participantRowsWritten = 0;
  for (const run of savedRuns) {
    await supabase.from('run_participants').delete().eq('run_id', run.runId);
    const charIds = [...(rebuiltParticipants[run.runId] || [])];
    if (charIds.length) {
      await supabase.from('run_participants').upsert(
        charIds.map(charId => ({ run_id: run.runId, char_id: charId })),
        { onConflict: 'run_id,char_id', ignoreDuplicates: true }
      );
      participantRowsWritten += charIds.length;
    }
  }

  const unresolvedCount = attRows.filter(r => correctedRunId[r.id] === '' && !r.run_id).length
    + attRows.filter(r => correctedRunId[r.id] === '').length;

  return {
    success: true,
    attendanceRowsCorrected: toCorrect.length,
    runsRebuilt: savedRuns.length,
    participantRowsWritten,
    leftUnlinked: attRows.filter(r => correctedRunId[r.id] === '').length,
  };
}

// One-time repair for the 2026-09-22 post-maintenance event_id collision
// incident. checkAttendanceEligibility used to hand out the Maintenance
// event's OWN event_id, verbatim, to every boss/mini that lacked its own
// dedicated scheduled event shortly after a Maintenance ended — instead
// of a boss-specific id (now fixed there; see the comment on that
// fallback branch). Since event_id is treated everywhere downstream as
// an authoritative, boss-unique run boundary, that collision let:
//   - confirming any ONE of the affected bosses make every OTHER boss
//     sharing the id display as "Confirmed" too (getGroupedRuns matched
//     a saved run by event_id alone — now also requires matching boss),
//   - late submissions for one boss get silently linked into a
//     different boss's confirmed run, and the run's own participant
//     link pass do the same at confirm time (linkLateSubmissions /
//     linkAttendanceToRun both matched by event_id alone — now also
//     require matching boss).
// This function finds any event_id that (still) spans more than one
// distinct boss — the exact fingerprint that incident left behind, and
// the only way this pattern can occur even for older/legacy data — and:
//   1. splits it into a distinct, boss-scoped id per boss on `attendance`,
//   2. moves any `runs` row using that event_id onto the matching new id
//      for ITS OWN boss (so a genuinely-confirmed run keeps its status),
//   3. clears run_id (and late_linked) on any attendance row that had
//      been cross-linked into a run belonging to a DIFFERENT boss,
//   4. rebuilds run_participants from scratch for every run so it
//      exactly mirrors the corrected attendance.run_id values.
// Idempotent — running it again with nothing left contaminated is a
// no-op (returns contaminatedEventIds: 0). Safe to leave wired in.
async function repairMaintenanceEventContamination(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Super Admin only.' };

  const PAGE_SIZE = 1000;
  const attRows: Array<{ id: string; char_id: string; boss: string; event_id: string; run_id: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('attendance')
      .select('id, char_id, boss, event_id, run_id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    attRows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }

  const bossesByEvent: Record<string, Set<string>> = {};
  attRows.forEach(r => {
    if (!r.event_id) return;
    (bossesByEvent[r.event_id] ||= new Set()).add(r.boss);
  });
  const contaminatedEventIds = new Set(Object.keys(bossesByEvent).filter(e => bossesByEvent[e].size > 1));

  if (!contaminatedEventIds.size) {
    return { success: true, contaminatedEventIds: 0, attendanceRowsFixed: 0, runsFixed: 0, wrongLinksCleared: 0, participantRowsWritten: 0 };
  }

  const CHUNK = 200;
  const sanitize = (b: string) => b.replace(/[^a-zA-Z0-9]/g, '_');
  const correctedEventId = (oldId: string, boss: string) => `${oldId}__FIX__${sanitize(boss)}`;

  // 1) Split every contaminated event_id into a distinct id per boss.
  let attendanceRowsFixed = 0;
  for (const eventId of contaminatedEventIds) {
    for (const boss of bossesByEvent[eventId]!) {
      const idsForBoss = attRows.filter(r => r.event_id === eventId && r.boss === boss).map(r => r.id);
      const newId = correctedEventId(eventId, boss);
      for (let i = 0; i < idsForBoss.length; i += CHUNK) {
        const chunk = idsForBoss.slice(i, i + CHUNK);
        const { error } = await supabase.from('attendance').update({ event_id: newId }).in('id', chunk);
        if (error) throw error;
        attendanceRowsFixed += chunk.length;
      }
    }
  }

  // 2) Move any runs row off a contaminated event_id onto the corrected
  //    id for its own boss, so a genuinely-confirmed run stays matched.
  const { data: runsRaw } = await supabase.from('runs').select('run_id, boss, event_id');
  const runs = (runsRaw || []) as Array<{ run_id: string; boss: string; event_id: string | null }>;
  let runsFixed = 0;
  for (const run of runs) {
    if (!run.event_id || !contaminatedEventIds.has(run.event_id)) continue;
    const newId = correctedEventId(run.event_id, run.boss);
    const { error } = await supabase.from('runs').update({ event_id: newId }).eq('run_id', run.run_id);
    if (error) throw error;
    runsFixed++;
  }

  // 3) Clear run_id on any attendance row cross-linked into a run
  //    belonging to a DIFFERENT boss than the row's own.
  const runBossById: Record<string, string> = {};
  runs.forEach(r => { runBossById[r.run_id] = r.boss; });
  const wrongLinkIds = new Set(
    attRows.filter(r => r.run_id && runBossById[r.run_id] !== undefined && runBossById[r.run_id] !== r.boss).map(r => r.id)
  );
  let wrongLinksCleared = 0;
  const wrongLinkIdsArr = [...wrongLinkIds];
  for (let i = 0; i < wrongLinkIdsArr.length; i += CHUNK) {
    const chunk = wrongLinkIdsArr.slice(i, i + CHUNK);
    const { error } = await supabase.from('attendance').update({ run_id: '', late_linked: false }).in('id', chunk);
    if (error) throw error;
    wrongLinksCleared += chunk.length;
  }

  // 4) Rebuild run_participants from scratch for every run so it exactly
  //    mirrors the corrected attendance.run_id values (same approach as
  //    repairRunLinks above).
  const rebuiltParticipants: Record<string, Set<string>> = {};
  attRows.forEach(r => {
    const finalRunId = wrongLinkIds.has(r.id) ? '' : (r.run_id || '');
    if (finalRunId) (rebuiltParticipants[finalRunId] ||= new Set()).add(r.char_id);
  });
  let participantRowsWritten = 0;
  for (const run of runs) {
    await supabase.from('run_participants').delete().eq('run_id', run.run_id);
    const charIds = [...(rebuiltParticipants[run.run_id] || [])];
    if (charIds.length) {
      await supabase.from('run_participants').upsert(
        charIds.map(charId => ({ run_id: run.run_id, char_id: charId })),
        { onConflict: 'run_id,char_id', ignoreDuplicates: true }
      );
      participantRowsWritten += charIds.length;
    }
  }

  return {
    success: true,
    contaminatedEventIds: contaminatedEventIds.size,
    attendanceRowsFixed,
    runsFixed,
    wrongLinksCleared,
    participantRowsWritten,
  };
}

// ============================================================
//  ATTENDANCE — admin cleanup of mistake submissions
// ============================================================
async function getAttendanceForChar(supabase: ReturnType<typeof db>, email: string, charId: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!charId) return { error: 'charId required' };

  const { data, error } = await supabase
    .from('attendance')
    .select('id, ts, boss, points, run_id, late_linked')
    .eq('char_id', charId)
    .order('ts', { ascending: false });
  if (error) throw error;
  return (data || []).map(r => ({ id: r.id, timestamp: r.ts || '', boss: r.boss, points: r.points, runId: r.run_id, lateLinked: !!r.late_linked }));
}

// Fully deletes an attendance row (not just excludes it from a run) and
// claws back the points that were credited to the character at
// submission time, so the leaderboard stays accurate.
//
// If the row is linked to a confirmed run — whether it was part of the
// original confirm or auto-linked later via a late-but-in-window
// submission — this is a financial correction (it changes who splits
// that run's gold), so it stays locked behind super admin, and it also
// pulls the character out of run_participants so future, not-yet-sold
// items from that run split correctly without them.
//
// One limitation: payouts are computed at sell time, not confirm time.
// If an item from this run already sold before the mistake is caught,
// that specific payout already happened and isn't retroactively
// re-split — we just flag it so the caller knows to check manually.
async function deleteAttendance(supabase: ReturnType<typeof db>, email: string, id: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!id) return { error: 'Attendance id required' };

  const { data: row, error: fe } = await supabase.from('attendance').select('*').eq('id', id).maybeSingle();
  if (fe) throw fe;
  if (!row) return { error: 'Attendance entry not found — it may have already been deleted.' };

  if (row.run_id && !(await isSuperAdmin(supabase, email))) {
    return { error: 'This entry is part of a confirmed run. A super admin needs to remove it.' };
  }

  const { error: de } = await supabase.from('attendance').delete().eq('id', id);
  if (de) throw de;

  const { data: char } = await supabase.from('characters').select('points').eq('char_id', row.char_id).maybeSingle();
  if (char) {
    const newPoints = Math.max(0, (Number(char.points) || 0) - (Number(row.points) || 0));
    await supabase.from('characters').update({ points: newPoints }).eq('char_id', row.char_id);
  }

  let alreadySold = false;
  if (row.run_id) {
    await supabase.from('run_participants').delete().eq('run_id', row.run_id).eq('char_id', row.char_id);
    const { data: sold } = await supabase.from('sales').select('sale_id').eq('run_id', row.run_id).limit(1);
    alreadySold = !!(sold && sold.length);
  }

  return { success: true, id, pointsRemoved: row.points, alreadySold };
}

// Admin review list: attendance rows that were auto-linked into an
// already-confirmed run after the fact (see linkLateSubmissions). Purely
// informational — these already count toward the gold split — this is
// just visibility so an admin can catch and undo a genuine mistake.
async function getLateLinkedAttendance(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  const { data: rows, error } = await supabase
    .from('attendance')
    .select('id, ts, boss, char_id, ign, points, run_id')
    .eq('late_linked', true)
    .order('ts', { ascending: false });
  if (error) throw error;
  if (!rows || !rows.length) return [];

  const runIds = [...new Set(rows.map(r => r.run_id).filter(Boolean))];
  const { data: runs } = runIds.length
    ? await supabase.from('runs').select('run_id, confirmed_at, confirmed_by').in('run_id', runIds)
    : { data: [] as Array<{ run_id: string; confirmed_at: string; confirmed_by: string }> };
  const runMap: Record<string, { confirmedAt: string; confirmedBy: string }> = {};
  (runs || []).forEach(r => { runMap[r.run_id] = { confirmedAt: r.confirmed_at, confirmedBy: r.confirmed_by }; });

  return rows.map(r => ({
    id: r.id, timestamp: r.ts, boss: r.boss, charId: r.char_id, ign: r.ign, points: r.points,
    runId: r.run_id, confirmedAt: runMap[r.run_id]?.confirmedAt || '', confirmedBy: runMap[r.run_id]?.confirmedBy || '',
  }));
}

// Admin manually adds a character to a boss run — the counterpart to the
// hard duplicate-block in submitAttendance. When a legit second kill or a
// missed submission gets blocked/forgotten, an admin verifies it (Kakao +
// screenshot) and adds them here instead. Works on both pending and
// already-Confirmed runs, and is intentionally NOT gated behind the
// isEdit/superadmin lock in confirmRun — that lock is about re-opening
// loot decisions on a confirmed run, this is just correcting who showed up.
//
// Always creates a real attendance row (so points + the leaderboard stay
// correct) marked manually_added for audit. If the run is already
// Confirmed, also upserts run_participants directly since that run won't
// be re-derived from attendance the way a pending run is.
// Replicates the exact rolling-gap grouping getGroupedRuns/buildRun uses
// (a run only ends once GROUP_WINDOW_MS has elapsed since its last
// recorded kill) and returns the rows belonging to whichever run starts
// exactly at windowStartMs. `rows` must be pre-sorted ascending by ts and
// must start no later than windowStartMs (so the group's true first
// entry is present) — callers query with `gte('ts', windowStart)`.
// Shared by addRunParticipant and linkAttendanceToRun so both stay
// consistent with the real grouping algorithm instead of each
// re-deriving their own (previously fixed-anchor) approximation.
function _rollingGroupStartingAt<T extends { ts: string }>(rows: T[], windowStartMs: number): T[] {
  let groupStartMs: number | null = null;
  let lastTs: number | null = null;
  let current: T[] = [];
  for (const r of rows) {
    const ts = new Date(r.ts).getTime();
    if (groupStartMs === null) { groupStartMs = ts; lastTs = ts; current = [r]; }
    else if (ts - lastTs! <= GROUP_WINDOW_MS) { current.push(r); lastTs = ts; }
    else {
      if (groupStartMs === windowStartMs) return current;
      groupStartMs = ts; lastTs = ts; current = [r];
    }
  }
  return groupStartMs === windowStartMs ? current : [];
}

function _charInRollingWindow(rows: Array<{ ts: string; char_id: string }>, windowStartMs: number, charId: string): boolean {
  return _rollingGroupStartingAt(rows, windowStartMs).some(r => r.char_id === charId);
}

async function addRunParticipant(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!(await isDropsHandler(supabase, email))) return { error: 'Only a Drops Handler or Super Admin can register attendance into a run.' };

  const boss        = data.boss as string;
  const windowStart = data.windowStart as string;
  const eventId      = (data.eventId as string) || '';
  const runId        = (data.runId as string) || '';
  const charId       = data.charId as string;
  if (!boss || !windowStart || !charId) return { error: 'boss, windowStart, and charId are required.' };

  const { data: char, error: ce } = await supabase.from('characters').select('ign, email, points').eq('char_id', charId).maybeSingle();
  if (ce) throw ce;
  if (!char) return { error: 'Character not found.' };

  // Already a participant (via attendance) for this run? Don't double-
  // credit points if an admin clicks add twice. Event-anchored runs check
  // exactly (this char + this event_id); legacy/no-event runs (Kooby Dic,
  // pre-migration history) fall back to the rolling-gap chain check.
  const windowStartMs = new Date(windowStart).getTime();
  let alreadyIn: boolean;
  if (eventId) {
    // DEFENSE-IN-DEPTH (2026-09-22): also filter by boss — see the same
    // note in linkAttendanceToRun. Without it, a char who'd attended a
    // DIFFERENT boss that happened to share this event_id (the
    // post-maintenance collision bug) would look "already in" this run
    // and silently block a legitimate manual add.
    const { data: existingRows } = await supabase
      .from('attendance')
      .select('id')
      .eq('char_id', charId)
      .eq('event_id', eventId)
      .eq('boss', boss)
      .limit(1);
    alreadyIn = !!(existingRows && existingRows.length);
  } else {
    const { data: existingRows } = await supabase
      .from('attendance')
      .select('id, ts, char_id')
      .eq('boss', boss)
      .eq('event_id', '')
      .gte('ts', windowStart)
      .order('ts', { ascending: true });
    const existingRowsTyped: Array<{ id: string; ts: string; char_id: string }> = existingRows || [];
    alreadyIn = _charInRollingWindow(existingRowsTyped, windowStartMs, charId);
  }
  if (alreadyIn) return { error: `${char.ign} is already recorded for this run.` };

  const points = BOSS_POINTS[boss] || 0;
  // Anchor 1s after windowStart so it lands in the same grouping cluster
  // as the rest of this run rather than "now" (which could be hours/days
  // later and spill into a brand-new window).
  const ts = new Date(windowStartMs + 1000).toISOString();

  const { data: inserted, error: ie } = await supabase.from('attendance').insert({
    ts, email: char.email, char_id: charId, ign: char.ign, boss, points,
    run_id: runId, event_id: eventId, manually_added: true, added_by: email,
  }).select('id').single();
  if (ie) throw ie;

  const { data: charForLifetime2 } = await supabase.from('characters').select('lifetime_points').eq('char_id', charId).maybeSingle();
  await supabase.from('characters').update({
    points: (Number(char.points) || 0) + points,
    lifetime_points: (Number(charForLifetime2?.lifetime_points) || 0) + points,
  }).eq('char_id', charId);

  if (runId) {
    const { error: rpErr } = await supabase.from('run_participants').upsert(
      { run_id: runId, char_id: charId },
      { onConflict: 'run_id,char_id', ignoreDuplicates: true }
    );
    if (rpErr) throw rpErr;
  }

  return { success: true, attendanceId: inserted?.id, ign: char.ign, pointsAdded: points };
}

async function confirmRun(supabase: ReturnType<typeof db>, email: string, runData: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!(await isDropsHandler(supabase, email))) return { error: 'Only a Drops Handler or Super Admin can confirm a run.' };

  const runId    = runData.existingRunId as string | undefined;
  const isEdit   = !!runId;
  const boss     = runData.boss as string;
  const drops    = runData.drops as Array<{ itemName: string; qty: number }>;
  const participants = runData.participants as Array<{ charId: string }>;
  const windowStart  = runData.windowStart as string;
  const eventId  = (runData.eventId as string) || '';
  const notes    = (runData.notes as string) || '';

  // Editing drops on an already-confirmed run used to require super admin.
  // Now any Drops Handler (or Super Admin) can — the isDropsHandler check
  // at the top of this function already gates the whole endpoint, so no
  // extra check is needed here.

  const participantStr = participants.map(p => p.charId).join(',');
  const dropsStr = JSON.stringify(drops);
  const now = new Date().toISOString();
  const windowEnd = new Date(new Date(windowStart).getTime() + GROUP_WINDOW_MS).toISOString();

  let finalRunId = runId;

  if (isEdit) {
    const { error } = await supabase.from('runs').update({
      participant_ids: participantStr, drops: dropsStr,
      status: 'Confirmed', notes, confirmed_at: now, confirmed_by: email,
    }).eq('run_id', runId);
    if (error) throw error;
  } else {
    finalRunId = 'RUN_' + crypto.randomUUID();
    const { error } = await supabase.from('runs').insert({
      run_id: finalRunId, boss, window_start: windowStart, window_end: windowEnd,
      event_id: eventId || null, participant_ids: participantStr, drops: dropsStr, status: 'Confirmed',
      notes, confirmed_at: now, confirmed_by: email,
    });
    if (error) {
      // 23505 = Postgres unique_violation. Means another admin's confirm_run
      // for this exact boss + window (or, for an event-anchored run, the
      // same event_id) already landed a moment earlier — the DB-level
      // constraint (see migration) is what actually stops the race, this
      // just turns it into a clean error instead of a duplicate run +
      // duplicate inventory rows.
      if (error.code === '23505') {
        return { error: 'This run was just confirmed by another admin. Refresh to see it.' };
      }
      throw error;
    }
  }

  // The inventory write and the attendance-linking pass touch different
  // tables and don't depend on each other's results, so they used to run
  // one after the other for no reason — each one waiting on a full round
  // trip before the next even started. Running them together roughly
  // halves this part of confirmRun's wall time, which matters because the
  // whole chain of awaits here is what occasionally added up to a timeout.
  const [, linkedCharIds] = await Promise.all([
    isEdit ? diffInventory(supabase, runId!, boss, drops, now) : writeToInventory(supabase, finalRunId!, boss, drops, now),
    linkAttendanceToRun(supabase, finalRunId!, boss, windowStart, eventId, participants.map(p => p.charId)),
  ]);

  // run_participants is the payout source of truth (see sellItem).
  // Upsert whoever is currently checked; on an edit, also remove anyone
  // who got unchecked — "uncheck to exclude" needs to actually pull them
  // out of the split, not just skip re-adding them.
  //
  // currentCharIds is a UNION of the frontend's checked list with
  // linkedCharIds — anyone linkAttendanceToRun just discovered (i.e. they
  // submitted attendance after the confirm modal's snapshot was taken but
  // before Confirm was clicked) needs to land in the split too, or they'd
  // be linked on attendance.run_id but still silently excluded from loot.
  // This doesn't break "uncheck to exclude" on edits: someone already
  // linked from a prior confirm has run_id already set, so they never
  // reappear via the eq('run_id','') filter in linkAttendanceToRun —
  // only genuinely new stragglers get auto-included.
  const currentCharIds = [...new Set([...participants.map(p => p.charId), ...linkedCharIds])];
  if (currentCharIds.length) {
    const { error: rpUpsertErr } = await supabase.from('run_participants').upsert(
      currentCharIds.map(charId => ({ run_id: finalRunId!, char_id: charId })),
      { onConflict: 'run_id,char_id', ignoreDuplicates: true }
    );
    if (rpUpsertErr) throw rpUpsertErr;
  }
  // Only remove anyone on an edit where we actually have a non-empty
  // checked list to diff against. If currentCharIds ever comes back
  // empty here, that's almost certainly a rendering hiccup (stale modal,
  // nothing got checked) rather than an admin deliberately clearing
  // every participant — and blindly deleting with no char_id filter at
  // all would wipe the whole run's participants unconditionally. Bulk
  // uncheck-to-remove still works normally whenever at least one person
  // stays checked; removing the very last participant just needs the
  // explicit per-person trash-icon action (removeRunParticipant) instead
  // of falling out of an empty bulk save.
  if (isEdit && currentCharIds.length) {
    const { error: rpDeleteErr } = await supabase.from('run_participants').delete()
      .eq('run_id', finalRunId!)
      .not('char_id', 'in', `(${currentCharIds.join(',')})`);
    if (rpDeleteErr) throw rpDeleteErr;
  }

  return { success: true, runId: finalRunId };
}

async function linkAttendanceToRun(supabase: ReturnType<typeof db>, runId: string, boss: string, windowStart: string, eventId: string, charIds: string[]) {
  // Intentionally NOT filtered by charIds. charIds is just the frontend's
  // snapshot of who was checked when the confirm modal was opened — if
  // anyone submits attendance for this boss/window between that snapshot
  // and the admin clicking Confirm, they'd otherwise never get linked
  // (run_id stuck at '' forever, invisible to run_participants/payouts
  // even though Attendance History still shows them, since that view is
  // unfiltered by run_id). Linking is purely time-window based; charIds
  // is only used by the caller (confirmRun) to seed run_participants —
  // this function tells it who it actually linked so late arrivals get
  // folded in too.
  let rows: Array<{ id: string; char_id: string; run_id: string }>;

  if (eventId) {
    // Authoritative path: every unlinked row tied to this exact event
    // belongs to this run — exact match, no gap heuristics, no risk of
    // crossing into a different real kill's window.
    //
    // DEFENSE-IN-DEPTH (2026-09-22): also filter by boss. event_id is
    // supposed to be boss-unique, but the post-maintenance eligibility
    // fallback used to hand the SAME event_id to every boss killed
    // shortly after a Maintenance (see checkAttendanceEligibility) — so
    // confirming ONE of those bosses swept every OTHER boss's unlinked
    // attendance sharing that id into this run too, with no boss filter
    // to stop it. Keeping this filter means a future event_id collision
    // can never again pull an unrelated boss's submissions into this run.
    const { data } = await supabase
      .from('attendance')
      .select('id, char_id, run_id')
      .eq('event_id', eventId)
      .eq('boss', boss);
    rows = data || [];
  } else {
    // Legacy fallback (NO_COOLDOWN_BOSSES / pre-migration rows with no
    // event_id) — same rolling-gap grouping as getGroupedRuns/
    // linkLateSubmissions use for the same case. Fetch the FULL chain
    // (linked + unlinked) so the walk sees real chronological continuity —
    // filtering to run_id='' up front would silently drop the window's
    // own anchor row on a re-confirm/edit (its rows already got linked on
    // the first confirm), making the chain start from the wrong row. Only
    // the still-unlinked rows within the correctly-identified group
    // actually get updated below.
    const windowStartMs = new Date(windowStart).getTime();
    const { data: linkRows } = await supabase
      .from('attendance')
      .select('id, ts, char_id, run_id')
      .eq('boss', boss)
      .eq('event_id', '')
      .gte('ts', windowStart)
      .order('ts', { ascending: true });
    rows = _rollingGroupStartingAt((linkRows || []) as Array<{ id: string; ts: string; char_id: string; run_id: string }>, windowStartMs);
  }

  const toLink = rows.filter(r => !r.run_id);

  if (toLink.length > 0) {
    const { error: linkErr } = await supabase.from('attendance').update({ run_id: runId }).in('id', toLink.map(r => r.id));
    if (linkErr) throw linkErr;
  }
  return [...new Set(toLink.map(r => r.char_id))];
}

async function writeToInventory(supabase: ReturnType<typeof db>, runId: string, boss: string, drops: Array<{ itemName: string; qty: number }>, droppedAt: string) {
  if (!drops || !drops.length) return;
  const rows = drops.map(d => ({
    inv_id: 'INV_' + crypto.randomUUID(), run_id: runId, boss,
    item_name: d.itemName, qty: Number(d.qty) || 1, dropped_at: droppedAt, status: 'Available',
  }));
  const { error } = await supabase.from('inventory').insert(rows);
  if (error) throw error;
}

async function diffInventory(supabase: ReturnType<typeof db>, runId: string, boss: string, newDrops: Array<{ itemName: string; qty: number }>, droppedAt: string) {
  const { data: existing } = await supabase.from('inventory').select('*').eq('run_id', runId).eq('status', 'Available');
  const existingMap: Record<string, { invId: string; qty: number }> = {};
  (existing || []).forEach(r => { existingMap[r.item_name] = { invId: r.inv_id, qty: r.qty }; });

  const incoming: Record<string, number> = {};
  (newDrops || []).forEach(d => { incoming[d.itemName] = Number(d.qty) || 1; });

  // Previously this ran one awaited query per changed item, sequentially —
  // a run with 5-6 drop items meant 5-6 round trips back-to-back just here,
  // on top of everything else confirmRun already does, which is what made
  // confirming slow enough to occasionally time out. Same net effect, but
  // batched: one insert for every genuinely new item, one delete for every
  // removed item, and only the per-row qty updates (which can't be merged
  // into a single query since each targets a different row/value) still go
  // out individually — but now in parallel via Promise.all instead of
  // waiting on each one before starting the next.
  const toInsert: Array<{ inv_id: string; run_id: string; boss: string; item_name: string; qty: number; dropped_at: string; status: string }> = [];
  const updatePromises: Array<Promise<{ error: unknown }>> = [];

  for (const [itemName, qty] of Object.entries(incoming)) {
    if (existingMap[itemName]) {
      if (existingMap[itemName].qty !== qty) {
        updatePromises.push(supabase.from('inventory').update({ qty }).eq('inv_id', existingMap[itemName].invId));
      }
    } else {
      toInsert.push({
        inv_id: 'INV_' + crypto.randomUUID(), run_id: runId, boss,
        item_name: itemName, qty, dropped_at: droppedAt, status: 'Available',
      });
    }
  }

  const toDeleteIds = Object.entries(existingMap)
    .filter(([itemName]) => !incoming[itemName])
    .map(([, { invId }]) => invId);

  const [insertRes, deleteRes, ...updateResults] = await Promise.all([
    toInsert.length ? supabase.from('inventory').insert(toInsert) : Promise.resolve({ error: null }),
    toDeleteIds.length ? supabase.from('inventory').delete().in('inv_id', toDeleteIds) : Promise.resolve({ error: null }),
    ...updatePromises,
  ]);

  if (insertRes.error) throw insertRes.error;
  if (deleteRes.error) throw deleteRes.error;
  const updateErr = updateResults.find(r => r.error);
  if (updateErr) throw updateErr.error;
}

// ============================================================
//  INVENTORY
// ============================================================
async function getInventory(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  // Run notes (what a Drops Handler typed when confirming the run, e.g. "5/3/7") are shown beside each
  // drop in the inventory item modal. Only runs that actually have notes are fetched.
  const [{ data: rows, error: ie }, { data: noteRows }] = await Promise.all([
    supabase.from('inventory').select('inv_id, run_id, boss, item_name, qty, dropped_at, status'),
    supabase.from('runs').select('run_id, notes').not('notes', 'is', null).neq('notes', ''),
  ]);
  if (ie) throw ie;
  const notesByRun: Record<string, string> = {};
  (noteRows || []).forEach((r: { run_id: string; notes: string }) => { notesByRun[r.run_id] = r.notes; });
  const countsByRun = await getParticipantCountsByRun(supabase);
  const runMap: Record<string, { participantCount: number }> = {};
  Object.entries(countsByRun).forEach(([runId, n]) => { runMap[runId] = { participantCount: n }; });

  const bossItems: Record<string, Record<string, { totalQty: number; available: number; history: unknown[] }>> = {};
  (rows || []).forEach(r => {
    if (!bossItems[r.boss]) bossItems[r.boss] = {};
    if (!bossItems[r.boss][r.item_name]) bossItems[r.boss][r.item_name] = { totalQty: 0, available: 0, history: [] };
    const entry = bossItems[r.boss][r.item_name];
    entry.totalQty += Number(r.qty) || 1;
    if (r.status === 'Available') entry.available += Number(r.qty) || 1;
    entry.history.push({
      invId: r.inv_id, runId: r.run_id, boss: r.boss,
      qty: Number(r.qty) || 1, droppedAt: r.dropped_at || '',
      status: r.status,
      participantCount: runMap[r.run_id]?.participantCount || 0,
      notes: notesByRun[r.run_id] || '',
    });
  });

  Object.values(bossItems).forEach(items =>
    Object.values(items).forEach(item => {
      item.history.sort((a: { droppedAt: string }, b: { droppedAt: string }) => new Date(b.droppedAt).getTime() - new Date(a.droppedAt).getTime());
    })
  );
  return bossItems;
}

// ============================================================
//  SALES
// ============================================================
async function markItemsSold(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  const invIds       = data.invIds as string[];
  const goldPerItem  = Number(data.goldPerItem) || 0;
  const winner       = (data.winner as string) || '';
  // New: optional character link for the winner (drives the point
  // deduction + shows up correctly in that character's profile), and an
  // optional points-deducted amount that applies once to this whole
  // "Mark Selected Sold" action (not per stack sold).
  const winnerCharId  = (data.winnerCharId as string) || '';
  const deductPointsRaw = data.deductPoints;
  const deductPoints  = winnerCharId && deductPointsRaw !== undefined && deductPointsRaw !== null && deductPointsRaw !== ''
    ? Math.max(0, Math.round(Number(deductPointsRaw) || 0))
    : 0;

  const { data: invRows } = await supabase.from('inventory').select('*').in('inv_id', invIds).eq('status', 'Available');
  if (!invRows || invRows.length === 0) return { error: 'No available items found' };

  const now   = new Date();
  const month = monthStr(now);
  let salesCount = 0, payoutsCount = 0;

  // Every inv row selected in one "Mark Selected Sold" click is always the
  // same item (the sell modal is opened per-item) — different stacks of it
  // dropped across different runs. Group them under one batchId so the
  // Drop History page can show this as a single bulk-sell row (e.g. "30
  // Caligo Scales sold") instead of one row per underlying run's stack.
  const batchId = 'BATCH_' + crypto.randomUUID();
  let winnerIgnForLog = winner;

  for (const inv of invRows) {
    const totalGold = goldPerItem * (Number(inv.qty) || 1);
    const saleId = 'SALE_' + crypto.randomUUID();

    // Insert sale
    const { error: se } = await supabase.from('sales').insert({
      sale_id: saleId, inv_id: inv.inv_id, run_id: inv.run_id, boss: inv.boss,
      item_name: inv.item_name, qty: inv.qty, gold_per: goldPerItem,
      total_gold: totalGold, winner, winner_char_id: winnerCharId || null,
      batch_id: batchId, sold_at: now.toISOString(),
    });
    if (se) throw se;
    salesCount++;

    // Mark inventory sold
    await supabase.from('inventory').update({ status: 'Sold' }).eq('inv_id', inv.inv_id);

    // Compute payouts — reads run_participants, not the frozen CSV
    // column, so anyone late-linked into this run after confirmation
    // (see submitAttendance / linkLateSubmissions) is included in the
    // split for any item that hadn't sold yet at the time they joined.
    const { data: rpRows } = await supabase.from('run_participants').select('char_id').eq('run_id', inv.run_id);
    const charIds = (rpRows || []).map(r => r.char_id);
    {
      if (charIds.length > 0) {
        const share = Math.floor(totalGold / charIds.length);
        const { data: chars } = await supabase.from('characters').select('char_id, email, ign').in('char_id', charIds);
        const payRows = (chars || []).map(c => ({
          payout_id: 'PAY_' + crypto.randomUUID(), sale_id: saleId,
          email: c.email, char_id: c.char_id, ign: c.ign,
          gold_share: share, month, created_at: now.toISOString(),
        }));
        if (payRows.length > 0) {
          const { error: pe } = await supabase.from('payouts').insert(payRows);
          if (pe) throw pe;
          payoutsCount += payRows.length;
        }
      }
    }
  }

  // Point deduction — one entry for the whole batch, logged onto the
  // winning character's profile (and Drop History) and subtracted from
  // their current points. Never below 0, and lifetime_points is
  // deliberately untouched — it only ever tracks points earned.
  if (winnerCharId && deductPoints > 0) {
    const { data: winChar } = await supabase.from('characters').select('char_id, ign, points').eq('char_id', winnerCharId).maybeSingle();
    if (winChar) {
      winnerIgnForLog = winChar.ign;
      const newPoints = Math.max(0, (Number(winChar.points) || 0) - deductPoints);
      await supabase.from('characters').update({ points: newPoints }).eq('char_id', winnerCharId);

      const itemName = invRows[0]?.item_name || '';
      const { error: pde } = await supabase.from('point_deductions').insert({
        deduction_id: 'PD_' + crypto.randomUUID(), char_id: winnerCharId,
        amount: deductPoints, item_name: itemName, sale_batch_id: batchId,
        created_at: now.toISOString(), created_by: email,
      });
      if (pde) throw pde;
    }
  }

  return { success: true, salesCount, payoutsCount, batchId, winner: winnerIgnForLog };
}

// ============================================================
//  EDIT SOLD PRICE (super-admin only)
//  Changes the gold-per-item on one or more existing sales and re-splits
//  every affected sale's payouts. The participant set is NOT recomputed:
//  each sale keeps exactly the payout rows it was created with (so nobody
//  is added or dropped retroactively), and every one of those rows gets
//  floor(newTotal / rowCount) — the same equal-split rule markItemsSold uses.
//  Payout `month` is left alone, so a sale never hops between months.
// ============================================================
async function updateSalePrice(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Unauthorized' };

  const rawIds = Array.isArray(data.saleIds) ? data.saleIds : [];
  const saleIds = [...new Set(rawIds.filter((x): x is string => typeof x === 'string' && x.length > 0))];
  if (saleIds.length === 0) return { error: 'No sale selected.' };
  if (saleIds.length > 500) return { error: 'Too many sales selected at once.' };

  const goldPerItem = Number(data.goldPerItem);
  if (!Number.isFinite(goldPerItem) || !Number.isInteger(goldPerItem) || goldPerItem <= 0) {
    return { error: 'Enter a whole number of gold greater than 0.' };
  }
  if (goldPerItem > 1_000_000_000_000) return { error: 'That amount is too large.' };

  // Load the sales (chunked so the IN() list never makes the URL huge).
  const sales: Array<{ sale_id: string; qty: number; total_gold: number }> = [];
  for (let i = 0; i < saleIds.length; i += 50) {
    const { data: rows, error } = await supabase
      .from('sales').select('sale_id, qty, total_gold').in('sale_id', saleIds.slice(i, i + 50));
    if (error) throw error;
    sales.push(...((rows || []) as typeof sales));
  }
  if (sales.length !== saleIds.length) return { error: 'One or more sales no longer exist. Refresh and try again.' };

  let oldTotal = 0, newTotal = 0, payoutsUpdated = 0, salesWithoutPayouts = 0;
  const touchedMonths = new Set<string>();
  const touchedChars = new Set<string>();

  for (const s of sales) {
    const qty = Number(s.qty) || 1;
    const saleTotal = goldPerItem * qty;
    oldTotal += Number(s.total_gold) || 0;
    newTotal += saleTotal;

    const { error: ue } = await supabase.from('sales')
      .update({ gold_per: goldPerItem, total_gold: saleTotal }).eq('sale_id', s.sale_id);
    if (ue) throw ue;

    const { data: pays, error: pe } = await supabase.from('payouts')
      .select('payout_id, char_id, month').eq('sale_id', s.sale_id);
    if (pe) throw pe;
    if (!pays || pays.length === 0) { salesWithoutPayouts++; continue; }

    const share = Math.floor(saleTotal / pays.length);
    const { error: pue } = await supabase.from('payouts').update({ gold_share: share }).eq('sale_id', s.sale_id);
    if (pue) throw pue;
    payoutsUpdated += pays.length;
    pays.forEach(p => { if (p.month) touchedMonths.add(p.month); if (p.char_id) touchedChars.add(p.char_id); });
  }

  // Warn (don't block) if any affected character is already marked Paid for
  // an affected month — their total just changed after being settled.
  let paidAffected = 0;
  if (touchedMonths.size > 0 && touchedChars.size > 0) {
    const { data: paidRows } = await supabase.from('paid')
      .select('char_id, month, action, paid_at').in('month', [...touchedMonths]).order('paid_at', { ascending: true });
    const last: Record<string, string> = {};
    (paidRows || []).forEach(r => { last[`${r.char_id}|${r.month}`] = r.action; }); // last action wins
    paidAffected = Object.entries(last).filter(([k, a]) => a === 'Paid' && touchedChars.has(k.split('|')[0])).length;
  }

  return { success: true, salesUpdated: sales.length, payoutsUpdated, salesWithoutPayouts, oldTotal, newTotal, paidAffected };
}

// ============================================================
//  DROP HISTORY (super-admin only) — one row per bulk "Mark Selected
//  Sold" action (grouped by batch_id), not one row per underlying
//  inventory stack, since a single sell action is how these actually
//  get sold in practice (e.g. "30 Caligo Scales" sold together).
// ============================================================
async function getDropHistory(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Unauthorized' };

  const { data: rows, error } = await supabase
    .from('sales')
    .select('sale_id, batch_id, boss, item_name, qty, gold_per, total_gold, winner, winner_char_id, sold_at')
    .order('sold_at', { ascending: false });
  if (error) throw error;

  const { data: deductions } = await supabase
    .from('point_deductions')
    .select('sale_batch_id, amount, char_id');
  const deductionByBatch: Record<string, number> = {};
  (deductions || []).forEach(d => { deductionByBatch[d.sale_batch_id] = (deductionByBatch[d.sale_batch_id] || 0) + (Number(d.amount) || 0); });

  const winnerCharIds = [...new Set((rows || []).map(r => r.winner_char_id).filter(Boolean))];
  const { data: winnerChars } = winnerCharIds.length
    ? await supabase.from('characters').select('char_id, ign').in('char_id', winnerCharIds)
    : { data: [] as Array<{ char_id: string; ign: string }> };
  const ignByCharId: Record<string, string> = {};
  (winnerChars || []).forEach(c => { ignByCharId[c.char_id] = c.ign; });

  const batches: Record<string, {
    batchId: string; boss: string; itemName: string; qty: number; totalGold: number;
    winner: string; soldAt: string; pointsDeducted: number;
    saleIds: string[]; goldPerItem: number; mixedPrice: boolean;
  }> = {};

  (rows || []).forEach(r => {
    // Older sales rows (sold before this feature existed) have no
    // batch_id — fall back to treating each as its own single-row batch
    // using its sale_id, so historical sales still show up.
    const key = r.batch_id || `legacy:${r.sale_id}`;
    if (!batches[key]) {
      batches[key] = {
        batchId: key, boss: r.boss, itemName: r.item_name, qty: 0, totalGold: 0,
        winner: (r.winner_char_id && ignByCharId[r.winner_char_id]) || r.winner || '',
        soldAt: r.sold_at, pointsDeducted: r.batch_id ? (deductionByBatch[r.batch_id] || 0) : 0,
        saleIds: [], goldPerItem: Number(r.gold_per) || 0, mixedPrice: false,
      };
    }
    batches[key].saleIds.push(r.sale_id);
    if ((Number(r.gold_per) || 0) !== batches[key].goldPerItem) batches[key].mixedPrice = true;
    batches[key].qty += Number(r.qty) || 0;
    batches[key].totalGold += Number(r.total_gold) || 0;
    if (new Date(r.sold_at).getTime() > new Date(batches[key].soldAt).getTime()) batches[key].soldAt = r.sold_at;
  });

  return Object.values(batches).sort((a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime());
}

// ============================================================
//  PAYOUTS
// ============================================================
async function getMyPayouts(supabase: ReturnType<typeof db>, email: string, charId: string) {
  if (!(await isLinkedToChar(supabase, email, charId))) return { error: 'Not linked to this character.' };
  const { data, error } = await supabase
    .from('payouts')
    .select('payout_id, sale_id, gold_share, month, created_at')
    .eq('char_id', charId)
    .order('created_at', { ascending: false });
  if (error) throw error;

  // Fetch item names for each sale in one query
  const saleIds = [...new Set((data || []).map(r => r.sale_id).filter(Boolean))];
  let saleMap: Record<string, string> = {};
  if (saleIds.length > 0) {
    const { data: salesData } = await supabase.from('sales').select('sale_id, item_name').in('sale_id', saleIds);
    (salesData || []).forEach(s => { saleMap[s.sale_id] = s.item_name; });
  }

  // Fetch paid status for this character — last action per month wins
  const { data: paidRows } = await supabase.from('paid').select('month, action').eq('char_id', charId).order('paid_at', { ascending: true });
  const paidByMonth: Record<string, string> = {};
  (paidRows || []).forEach(r => { paidByMonth[r.month] = r.action; }); // last write wins

  return {
    payouts: (data || []).map(r => ({
      payoutId:  r.payout_id,
      saleId:    r.sale_id,
      itemName:  saleMap[r.sale_id] || '—',
      goldShare: r.gold_share,
      month:     r.month,
      createdAt: r.created_at || '',
    })),
    paidByMonth,
  };
}

async function getAvailableMonths(supabase: ReturnType<typeof db>, email: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const { data } = await supabase.from('payouts').select('month');
  const months = [...new Set((data || []).map(r => r.month).filter(Boolean))].sort().reverse();
  return months;
}

async function getPayoutsPage(supabase: ReturnType<typeof db>, email: string, month: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };

  const { data: payRows }  = await supabase.from('payouts').select('*').eq('month', month);
  const { data: paidRows } = await supabase.from('paid').select('char_id, action').eq('month', month);
  // Sales used to be `select('*')` over the entire sales table with the month
  // filtered in JS below — every payouts load re-downloaded all sales ever
  // (and silently lost rows past PostgREST's 1000-row cap). Bound the query
  // to the month, with a day of slack on each side so server timezone or
  // timestamp-format quirks can never drop a row; the exact monthStr() test
  // below remains the authoritative filter.
  let saleRows: Array<Record<string, unknown>> = [];
  if (/^\d{4}-\d{2}$/.test(month)) {
    const [yy, mo] = month.split('-').map(Number);
    const DAY = 24 * 60 * 60 * 1000;
    const salesFrom = new Date(Date.UTC(yy, mo - 1, 1) - DAY).toISOString();
    const salesTo   = new Date(Date.UTC(yy, mo, 1) + DAY).toISOString();
    saleRows = await fetchAllPages<Record<string, unknown>>((from, to) =>
      supabase.from('sales')
        .select('sale_id, inv_id, run_id, boss, item_name, qty, gold_per, total_gold, winner, sold_at')
        .gte('sold_at', salesFrom).lt('sold_at', salesTo)
        .order('sold_at', { ascending: true }).order('sale_id', { ascending: true })
        .range(from, to));
  }

  // Filter sales by month
  const monthSales = (saleRows || [])
    .filter(r => monthStr(new Date(r.sold_at as string)) === month)
    .map(r => ({
      saleId: r.sale_id, invId: r.inv_id, runId: r.run_id,
      boss: r.boss, itemName: r.item_name, qty: r.qty,
      goldPerItem: r.gold_per, totalGold: r.total_gold,
      winner: r.winner, soldAt: r.sold_at || '',
    }));

  const totalRevenue = monthSales.reduce((s, r) => s + (Number(r.totalGold) || 0), 0);

  // Aggregate payouts per character
  const charMap: Record<string, { email: string; charId: string; ign: string; totalGold: number }> = {};
  (payRows || []).forEach(r => {
    if (!charMap[r.char_id]) charMap[r.char_id] = { email: r.email, charId: r.char_id, ign: r.ign, totalGold: 0 };
    charMap[r.char_id].totalGold += Number(r.gold_share) || 0;
  });

  const totalDistributed = Object.values(charMap).reduce((s, c) => s + c.totalGold, 0);

  // Determine paid status from audit log (last action wins)
  const paidMap: Record<string, string> = {};
  (paidRows || []).forEach(r => { paidMap[r.char_id] = r.action; });

  // Never send the raw email to the frontend — resolve to nickname/IGN instead.
  const displayByEmail = await resolveDisplayNames(supabase, Object.values(charMap).map(c => c.email));

  return {
    month, totalRevenue, totalDistributed, monthSales,
    characterPayouts: Object.values(charMap)
      .sort((a, b) => b.totalGold - a.totalGold)
      .map(({ email: charEmail, ...c }) => ({ ...c, nickname: displayByEmail[charEmail]?.nickname || '', paid: paidMap[c.charId] === 'Paid' })),
  };
}

async function markCharPaid(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const { charId, month, paid } = data as { charId: string; month: string; paid: boolean };

  const { data: char } = await supabase.from('characters').select('email').eq('char_id', charId).maybeSingle();
  const charEmail = char?.email || '';

  if (!paid) {
    // Remove last Paid entry and log Unpaid
    const { data: existing } = await supabase.from('paid').select('id').eq('char_id', charId).eq('month', month).eq('action', 'Paid').order('paid_at', { ascending: false }).limit(1);
    if (existing && existing.length > 0) {
      await supabase.from('paid').delete().eq('id', existing[0].id);
    }
    await supabase.from('paid').insert({ email: charEmail, char_id: charId, month, marked_by: email, action: 'Unpaid' });
  } else {
    await supabase.from('paid').insert({ email: charEmail, char_id: charId, month, marked_by: email, action: 'Paid' });
  }
  return { success: true };
}
// ============================================================
//  ANNOUNCEMENTS
//  Readable by everyone signed in; writable by super admins only.
//  Read-state is per-user, drives the unread badge on the home bell.
// ============================================================
async function getAnnouncements(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email provided' };

  const { data: rows, error } = await supabase
    .from('announcements')
    .select('announcement_id, title, body, created_by, created_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;

  const { data: reads } = await supabase
    .from('announcement_reads')
    .select('announcement_id')
    .eq('email', email);
  const readSet = new Set((reads || []).map(r => r.announcement_id));

  // Resolve each poster's email to "Nickname (IGN)" — the frontend
  // never sees the raw email, only this display string. 'system' is a
  // reserved sentinel (never a real email) used by _postSystemAnnouncement
  // for automated posts — those always display as "System" and are never
  // looked up against roster/characters.
  const posterEmails = [...new Set((rows || []).map(r => r.created_by).filter((e: string) => e !== 'system'))] as string[];
  const displayByEmail = await resolveDisplayNames(supabase, posterEmails);

  // Safety net: strip any raw email address that ended up baked into a
  // stored title/body — e.g. older announcements saved before the
  // "resolve display name before insert" fix. Going forward nothing new
  // should embed an email, but this scrubs any that already exist in the
  // DB without needing a manual data-fix migration.
  const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const scrub = (s: string) => (s || '').replace(EMAIL_RE, '[redacted]');

  return (rows || []).map(r => ({
    id: r.announcement_id, title: scrub(r.title), body: scrub(r.body),
    createdByIgn: r.created_by === 'system' ? 'System' : (displayByEmail[r.created_by]?.display || 'Alliance Admin'),
    createdAt: r.created_at,
    read: readSet.has(r.announcement_id),
  }));
}

async function createAnnouncement(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Only an admin can post announcements.' };
  const title = (data.title as string || '').trim();
  const body  = (data.body as string  || '').trim();
  if (!title || !body) return { error: 'Title and body are required.' };

  const id = 'ANN_' + crypto.randomUUID();
  const { error } = await supabase.from('announcements').insert({
    announcement_id: id, title, body, created_by: email,
  });
  if (error) throw error;
  await _pushAnnouncement(supabase, title, body);
  return { success: true, id };
}

// Internal system post — bypasses the isAdmin check above since it's
// triggered by an automated action (e.g. a scheduled window reset, a
// KOS list edit), not a manually-authored announcement. Always
// attributed to the 'system' sentinel (never a raw email) so it always
// displays as "System" in getAnnouncements — if the caller wants to
// name the admin who triggered it, they should resolve that admin's
// display name themselves and fold it into the body text, never the
// raw email (emails are never shown to non-super-admins anywhere).
async function _postSystemAnnouncement(supabase: ReturnType<typeof db>, title: string, body: string) {
  const id = 'ANN_' + crypto.randomUUID();
  const { error } = await supabase.from('announcements').insert({
    announcement_id: id, title, body, created_by: 'system',
  });
  if (error) throw error;
  await _pushAnnouncement(supabase, title, body);
  return { success: true, id };
}

async function deleteAnnouncement(supabase: ReturnType<typeof db>, email: string, announcementId: string) {
  if (!(await isSuperAdmin(supabase, email))) return { error: 'Only a super admin can delete announcements.' };
  if (!announcementId) return { error: 'announcementId required' };
  const { error } = await supabase.from('announcements').delete().eq('announcement_id', announcementId);
  if (error) throw error;
  return { success: true };
}

async function markAnnouncementsRead(supabase: ReturnType<typeof db>, email: string, announcementIds: string[]) {
  if (!email) return { error: 'No email provided' };
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!announcementIds || !announcementIds.length) return { success: true };

  const rows = announcementIds.map(id => ({ email, announcement_id: id }));
  const { error } = await supabase.from('announcement_reads').upsert(rows, { onConflict: 'email,announcement_id', ignoreDuplicates: true });
  if (error) throw error;
  return { success: true };
}

// ============================================================
//  PUSH NOTIFICATIONS
//  Two tables: push_subscriptions (one row per browser/device the member
//  has opted in on) and notification_prefs (per-email toggle state).
//  Announcements push immediately on create; event "starts in 10 min"
//  pushes are driven by notify_tick, called every minute by a pg_cron
//  job (see migration/setup notes) since this is a stateless Edge
//  Function with no background timer of its own.
// ============================================================
async function savePushSubscription(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!email) return { error: 'No email provided' };
  const sub = data.subscription as { endpoint: string; keys: { p256dh: string; auth: string } } | undefined;
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return { error: 'Invalid subscription payload.' };

  const { error } = await supabase.from('push_subscriptions').upsert({
    endpoint: sub.endpoint, email, p256dh: sub.keys.p256dh, auth: sub.keys.auth,
    created_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' });
  if (error) throw error;
  return { success: true };
}

async function removePushSubscription(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!email) return { error: 'No email provided' };
  const endpoint = data.endpoint as string;
  if (!endpoint) return { error: 'endpoint required' };
  await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint).eq('email', email);
  return { success: true };
}

const DEFAULT_NOTIF_PREFS = { announcements: true, bossPrefs: {} as Record<string, boolean>, miniPrefs: {} as Record<string, boolean> };

async function getNotificationPrefs(supabase: ReturnType<typeof db>, email: string) {
  if (!email) return { error: 'No email provided' };
  const { data: row } = await supabase.from('notification_prefs').select('*').eq('email', email).maybeSingle();
  if (!row) return { ...DEFAULT_NOTIF_PREFS };
  return {
    announcements: row.announcements !== false,
    bossPrefs: row.boss_prefs || {},
    miniPrefs: row.mini_prefs || {},
  };
}

async function updateNotificationPrefs(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!email) return { error: 'No email provided' };
  const update: Record<string, unknown> = { email };
  if (data.announcements !== undefined) update.announcements = !!data.announcements;
  if (data.bossPrefs !== undefined) update.boss_prefs = data.bossPrefs;
  if (data.miniPrefs !== undefined) update.mini_prefs = data.miniPrefs;
  const { error } = await supabase.from('notification_prefs').upsert(update, { onConflict: 'email' });
  if (error) throw error;
  return { success: true };
}

// ── Native Web Push (RFC 8291 encryption + RFC 8292 VAPID), built with
// only Deno's built-in Web Crypto — no npm/third-party package at all.
// This exists specifically to avoid the earlier outage where a
// top-level `import ... from 'npm:web-push'` crashed the ENTIRE
// function's boot (every action, not just push) because that package
// doesn't run cleanly in this Deno runtime. There is no npm dependency
// left anywhere in this file.
function _b64urlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(b64url.length + (4 - b64url.length % 4) % 4, '=');
  const bin = atob(b64);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
function _bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function _concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  parts.forEach(p => { out.set(p, offset); offset += p.length; });
  return out;
}
// TS's DOM lib in this checker environment types Uint8Array as generic
// over its buffer, which BufferSource-typed WebCrypto/fetch params don't
// accept without a cast — purely a type-level mismatch (Deno's own
// runtime types this fine); this keeps every call site unambiguous.
function _bs(u: Uint8Array): BufferSource { return u as unknown as BufferSource; }

async function _vapidPrivateKey(): Promise<CryptoKey> {
  // web-push's "generate-vapid-keys" (and every VAPID generator following
  // the same convention) outputs the private key as a raw 32-byte EC
  // scalar, base64url-encoded — not PKCS8/JWK. WebCrypto can't import a
  // raw private scalar directly, so we rebuild a JWK from it: x/y come
  // from the public key's uncompressed point, d is the private scalar.
  const pub = _b64urlToBytes(VAPID_PUBLIC_KEY); // 65 bytes: 0x04 || X(32) || Y(32)
  const x = pub.slice(1, 33), y = pub.slice(33, 65);
  const jwk: JsonWebKey = {
    kty: 'EC', crv: 'P-256', ext: true,
    x: _bytesToB64url(x), y: _bytesToB64url(y), d: VAPID_PRIVATE_KEY,
  };
  return await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

async function _vapidAuthHeader(endpoint: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = { aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT };
  const signingInput = `${_bytesToB64url(new TextEncoder().encode(JSON.stringify(header)))}.${_bytesToB64url(new TextEncoder().encode(JSON.stringify(payload)))}`;
  const key = await _vapidPrivateKey();
  // WebCrypto's ECDSA sign() returns the raw (r||s) format JWS requires
  // directly — no DER conversion needed.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(signingInput)));
  return `vapid t=${signingInput}.${_bytesToB64url(sig)}, k=${VAPID_PUBLIC_KEY}`;
}

// Encrypts `payload` per RFC 8291 (aes128gcm content-coding) for one
// subscription, and POSTs it to the push service. Throws a
// { statusCode } object on a non-2xx response so the caller can prune
// dead subscriptions (404/410) without treating every failure as dead.
async function _sendWebPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: unknown) {
  const uaPublicRaw = _b64urlToBytes(sub.p256dh);   // 65 bytes
  const authSecret  = _b64urlToBytes(sub.auth);      // 16 bytes

  const serverKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey('raw', _bs(uaPublicRaw), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, serverKeyPair.privateKey, 256));

  const keyInfo = _concatBytes(new TextEncoder().encode('WebPush: info\0'), uaPublicRaw, asPublicRaw);
  const ikmKey = await crypto.subtle.importKey('raw', _bs(ecdhSecret), 'HKDF', false, ['deriveBits']);
  const ikm = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: _bs(authSecret), info: _bs(keyInfo) }, ikmKey, 256));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cekKey = await crypto.subtle.importKey('raw', _bs(ikm), 'HKDF', false, ['deriveBits']);
  const cek   = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: _bs(salt), info: _bs(new TextEncoder().encode('Content-Encoding: aes128gcm\0')) }, cekKey, 128));
  const nonce = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: _bs(salt), info: _bs(new TextEncoder().encode('Content-Encoding: nonce\0')) }, cekKey, 96));

  const plaintext = _concatBytes(new TextEncoder().encode(JSON.stringify(payload)), new Uint8Array([2])); // delimiter byte for a single/last record
  const cekCryptoKey = await crypto.subtle.importKey('raw', _bs(cek), 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: _bs(nonce), tagLength: 128 }, cekCryptoKey, _bs(plaintext)));

  const recordSizeBytes = new Uint8Array(4);
  new DataView(recordSizeBytes.buffer).setUint32(0, 4096, false);
  const header = _concatBytes(salt, recordSizeBytes, new Uint8Array([asPublicRaw.length]), asPublicRaw);
  const body = _concatBytes(header, ciphertext);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '86400',
      'Authorization': await _vapidAuthHeader(sub.endpoint),
    },
    body: _bs(body) as BodyInit,
  });
  if (!res.ok) {
    const err: { statusCode?: number } = { statusCode: res.status };
    throw err;
  }
}

// Sends one push payload to every subscription belonging to `emails`,
// pruning subscriptions the push service reports as dead/expired (410
// Gone / 404) so the table doesn't accumulate stale entries forever.
async function _sendPushToEmails(supabase: ReturnType<typeof db>, emails: string[], payload: { title: string; body: string; tag?: string }) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return; // push not configured yet — no-op
  const uniq = [...new Set(emails.filter(Boolean))];
  if (!uniq.length) return;

  const { data: subs } = await supabase.from('push_subscriptions').select('*').in('email', uniq);

  await Promise.all((subs || []).map(async (s) => {
    try {
      await _sendWebPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload);
    } catch (e: unknown) {
      const statusCode = (e as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      }
      // Other errors (network blip, etc.) are swallowed — a failed push
      // to one device should never fail the announcement/event action
      // that triggered it.
    }
  }));
}

// Pushes an announcement to every member who has announcements enabled
// (default on). Called right after a successful createAnnouncement —
// system-posted announcements (KOS diffs, scheduled-reset notices) push
// too, same as an admin-authored one.
async function _pushAnnouncement(supabase: ReturnType<typeof db>, title: string, body: string) {
  const { data: prefRows } = await supabase.from('notification_prefs').select('email, announcements');
  const { data: allRoster } = await supabase.from('roster').select('email').eq('status', 'active');
  const optedOut = new Set((prefRows || []).filter(r => r.announcements === false).map(r => r.email));
  const targetEmails = (allRoster || []).map(r => r.email).filter(e => !optedOut.has(e));
  await _sendPushToEmails(supabase, targetEmails, { title: '📢 ' + title, body, tag: 'announcement' });
}

// ── PERMANENT RECURRING EVENTS (Library Boss / Siege) ──────────────────
// Mirrors RECURRING_EVENTS in app.js exactly — these two bosses run on a
// fixed UTC schedule and are synthesized client-side for the calendar
// (never written to the `events` table, so they never showed up in the
// notifyTick query above). Keep this list in sync with app.js's copy.
const RECURRING_EVENTS: { boss: string; hourUTC: number; minuteUTC: number; durationMinutes: number; daysOfWeekUTC: number[] | null }[] = [
  { boss: 'Library Boss', hourUTC: 2,  minuteUTC: 0,  durationMinutes: 5,  daysOfWeekUTC: null }, // every day
  { boss: 'Library Boss', hourUTC: 14, minuteUTC: 0,  durationMinutes: 5,  daysOfWeekUTC: null }, // every day
  { boss: 'Siege',        hourUTC: 5,  minuteUTC: 30, durationMinutes: 30, daysOfWeekUTC: [0] },  // Sunday
  { boss: 'Siege',        hourUTC: 5,  minuteUTC: 30, durationMinutes: 30, daysOfWeekUTC: [3] },  // Wednesday
];

// Recurring occurrences whose scheduled time falls within
// [windowStartMs, windowEndMs]. Each occurrence gets a deterministic id
// (same scheme app.js uses for its client-side calendar entries) so it
// can be deduped against `recurring_notifications` across ticks.
function _recurringOccurrencesInWindow(windowStartMs: number, windowEndMs: number) {
  const DAY = 24 * 60 * 60 * 1000;
  const out: { id: string; boss: string; occMs: number; durationMinutes: number }[] = [];
  const startDayMs = Math.floor(windowStartMs / DAY) * DAY - DAY;
  const endDayMs   = Math.ceil(windowEndMs / DAY) * DAY + DAY;
  for (let dayMs = startDayMs; dayMs <= endDayMs; dayMs += DAY) {
    const d = new Date(dayMs);
    const dowUTC = d.getUTCDay();
    RECURRING_EVENTS.forEach(r => {
      if (r.daysOfWeekUTC && !r.daysOfWeekUTC.includes(dowUTC)) return;
      const occMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), r.hourUTC, r.minuteUTC, 0);
      if (occMs < windowStartMs || occMs > windowEndMs) return;
      out.push({ id: `RECUR_${r.boss.replace(/\s+/g, '')}_${occMs}`, boss: r.boss, occMs, durationMinutes: r.durationMinutes });
    });
  }
  return out;
}

// Called every ~1 minute by a pg_cron job hitting this function with
// action=notify_tick and the shared secret header — see migration notes.
// Finds events starting in ~10 minutes that haven't been notified yet,
// and pushes to whoever has that specific boss/mini enabled. Also checks
// the fixed Library Boss/Siege schedule (see RECURRING_EVENTS above) —
// those have no `events` row to flag notified_10min on, so they're
// deduped against the `recurring_notifications` table instead (requires
// migration: create table recurring_notifications (occurrence_id text
// primary key, created_at timestamptz not null default now())).
async function notifyTick(supabase: ReturnType<typeof db>) {
  const now = Date.now();
  const windowStart = new Date(now + 9 * 60 * 1000).toISOString();
  const windowEnd   = new Date(now + 11 * 60 * 1000).toISOString();

  const { data: events } = await supabase
    .from('events')
    .select('event_id, boss, scheduled_at, notified_10min')
    .gte('scheduled_at', windowStart)
    .lte('scheduled_at', windowEnd)
    .eq('notified_10min', false);

  const recurring = _recurringOccurrencesInWindow(now + 9 * 60 * 1000, now + 11 * 60 * 1000);

  if ((!events || !events.length) && !recurring.length) return { checked: 0, notified: 0 };

  const { data: prefRows } = await supabase.from('notification_prefs').select('email, boss_prefs, mini_prefs');
  const { data: allRoster } = await supabase.from('roster').select('email').eq('status', 'active');
  const rosterEmails = (allRoster || []).map(r => r.email);
  const prefByEmail: Record<string, { boss_prefs?: Record<string, boolean>; mini_prefs?: Record<string, boolean> }> = {};
  (prefRows || []).forEach(r => { prefByEmail[r.email] = r; });

  const targetsFor = (boss: string) => {
    const group = notifGroupForBoss(boss);
    return rosterEmails.filter(email => {
      const prefs = prefByEmail[email];
      const groupMap = group === 'mini' ? prefs?.mini_prefs : prefs?.boss_prefs;
      // Unset = default ON, same convention as announcements.
      return groupMap?.[boss] !== false;
    });
  };

  let notified = 0;
  for (const evt of events || []) {
    await _sendPushToEmails(supabase, targetsFor(evt.boss), {
      title: `⚔ ${evt.boss} starting soon`,
      body: `${evt.boss} starts in about 10 minutes.`,
      tag: 'event-' + evt.event_id,
    });
    await supabase.from('events').update({ notified_10min: true }).eq('event_id', evt.event_id);
    notified++;
  }

  if (recurring.length) {
    const { data: already } = await supabase
      .from('recurring_notifications')
      .select('occurrence_id')
      .in('occurrence_id', recurring.map(r => r.id));
    const alreadySet = new Set((already || []).map(r => r.occurrence_id));

    for (const occ of recurring) {
      if (alreadySet.has(occ.id)) continue;
      await _sendPushToEmails(supabase, targetsFor(occ.boss), {
        title: `⚔ ${occ.boss} starting soon`,
        body: `${occ.boss} starts in about 10 minutes.`,
        tag: 'event-' + occ.id,
      });
      await supabase.from('recurring_notifications').insert({ occurrence_id: occ.id });
      notified++;
    }

    // Housekeeping — forget occurrences from more than a couple days ago
    // so this table doesn't grow forever. Best-effort; a failure here
    // doesn't affect notification delivery.
    await supabase.from('recurring_notifications')
      .delete()
      .lt('created_at', new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString());
  }

  return { checked: (events ? events.length : 0) + recurring.length, notified };
}

// ============================================================
//  SCHEDULE / CALENDAR
//  Readable by everyone; writable by any admin (not super-admin-gated).
//  `source` is reserved for the planned Discord-bot automation — bot-
//  created events will set source:'discord_bot' instead of 'manual',
//  everything else about them is identical.
// ============================================================
// ── Events: small, windowed reads ───────────────────────────────
// History: one unbounded select used to return EVERY event (heavy egress/log ingestion, and
// PostgREST silently caps a select at 1000 rows, which hid the newest events). Now every read
// is bounded by a date window and paged until a short page comes back.
const EVENT_FULL_COLS = 'event_id, boss, scheduled_at, duration_minutes, notes, source, created_by, created_at';

function _eventIso(v: unknown): string | null {
  return typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
}

async function _fetchEventRows(supabase: ReturnType<typeof db>, cols: string, fromIso: string, toIso: string) {
  const PAGE_SIZE = 1000;
  const rows: Array<Record<string, any>> = [];
  for (let start = 0; start < 20000; start += PAGE_SIZE) {
    const { data: page, error } = await supabase.from('events').select(cols)
      .gte('scheduled_at', fromIso).lt('scheduled_at', toIso)
      .order('scheduled_at', { ascending: true }).order('event_id', { ascending: true })
      .range(start, start + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(page || []));
    if (!page || page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function _shapeEvents(supabase: ReturnType<typeof db>, rows: Array<Record<string, any>>) {
  const displayByEmail = await resolveDisplayNames(supabase, rows.map(r => r.created_by));
  return rows.map(r => ({
    id: r.event_id, boss: r.boss, scheduledAt: r.scheduled_at, summoned: isSummonEventId(r.event_id),
    durationMinutes: r.duration_minutes, notes: r.notes || '',
    source: r.source, createdBy: displayByEmail[r.created_by]?.display || 'Unknown Member', createdAt: r.created_at,
  }));
}

// Full events for a date window ({from, to}, at most 45 days). With no window: what Home needs
// (anything live or starting in the next 48 hours).
async function getEvents(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown> = {}) {
  if (!email) return { error: 'No email provided' };
  let from = _eventIso(data.from), to = _eventIso(data.to);
  if (!from || !to) {
    from = new Date(Date.now() - 12 * 3600000).toISOString();
    to = new Date(Date.now() + 48 * 3600000).toISOString();
  } else if (Date.parse(to) - Date.parse(from) > 45 * 86400000 || Date.parse(to) <= Date.parse(from)) {
    return { error: 'Invalid date range' };
  }
  return await _shapeEvents(supabase, await _fetchEventRows(supabase, EVENT_FULL_COLS, from, to));
}

// Everything the Schedule page needs in ONE request:
//   heads  = compact [scheduledAt, boss] pairs for the visible month (the calendar dots / boss heads)
//   detail = full events for an optional short window (default use: yesterday .. 14 days ahead)
// Heads inside the detail window are left out because the detail rows already cover them.
async function getSchedule(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown> = {}) {
  if (!email) return { error: 'No email provided' };
  const from = _eventIso(data.from), to = _eventIso(data.to);
  if (!from || !to || Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 62 * 86400000) {
    return { error: 'Invalid date range' };
  }
  const dFrom = _eventIso(data.detailFrom), dTo = _eventIso(data.detailTo);
  const wantDetail = !!(dFrom && dTo);
  if (wantDetail && (Date.parse(dTo!) <= Date.parse(dFrom!) || Date.parse(dTo!) - Date.parse(dFrom!) > 21 * 86400000)) {
    return { error: 'Invalid detail range' };
  }
  const headRows = await _fetchEventRows(supabase, 'scheduled_at, boss', from, to);
  const heads = headRows
    .filter(r => { const ms = Date.parse(r.scheduled_at); return !(wantDetail && ms >= Date.parse(dFrom!) && ms < Date.parse(dTo!)); })
    .map(r => [new Date(r.scheduled_at).toISOString(), r.boss]);
  const detail = wantDetail ? await _shapeEvents(supabase, await _fetchEventRows(supabase, EVENT_FULL_COLS, dFrom!, dTo!)) : [];
  return { heads, detail };
}

async function createEvent(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  // Opened up to every signed-in member (was isAdmin-only) — editing/deleting
  // an event is still admin-only, see updateEvent/deleteEvent below.
  // Maintenance is the exception: its end time now acts as the global
  // eligibility cutoff for every boss (see checkAttendanceEligibility), so
  // letting any member create one would let anyone reset the whole
  // alliance's submission windows. Gated to admin-or-above.
  if (!email) return { error: 'No email provided' };
  const boss = (data.boss as string || '').trim();
  if (boss === 'Maintenance' && !(await isAdmin(supabase, email))) {
    return { error: 'Only an Admin, Drops Handler, or Super Admin can create a Maintenance event.' };
  }
  const scheduledAt = data.scheduledAt as string;
  const durationMinutes = resolveEventDuration(boss, data.durationMinutes);
  const notes = (data.notes as string) || '';
  if (!boss || !scheduledAt) return { error: 'boss and scheduledAt are required.' };
  if (isNaN(new Date(scheduledAt).getTime())) return { error: 'Invalid scheduledAt.' };

  // Summoned boss: only the SUMMONABLE_BOSSES, only while a Super Admin has
  // the Summon toggle on, never scheduled in the future, and a second summon
  // of the same boss within a few minutes needs an explicit "yes, separate
  // summon" (confirmSeparate) so two members logging the SAME summon don't
  // create duplicate events.
  const summoned = data.summoned === true;
  if (summoned) {
    if (!SUMMONABLE_BOSSES.has(boss)) return { error: `${boss} can't be summoned.` };
    if (!(await getEventBossVisibility(supabase)).summonEnabled) return { error: 'Summoned events are currently turned off.' };
    const startMs = new Date(scheduledAt).getTime();
    if (startMs > Date.now() + 10 * 60000) return { error: "A summon can't be scheduled in the future — set the time it was summoned." };
    if (data.confirmSeparate !== true) {
      const { data: near } = await supabase.from('events').select('event_id, scheduled_at')
        .eq('boss', boss).like('event_id', SUMMON_ID_PREFIX + '%')
        .gte('scheduled_at', new Date(startMs - SUMMON_DUPLICATE_GUARD_MS).toISOString())
        .lte('scheduled_at', new Date(startMs + SUMMON_DUPLICATE_GUARD_MS).toISOString())
        .limit(1);
      if (near && near.length) {
        return { error: `A summoned ${boss} was already created within 5 minutes of this time.`, needsConfirm: true, existingAt: near[0].scheduled_at };
      }
    }
  }

  const id = (summoned ? SUMMON_ID_PREFIX : 'EVT_') + crypto.randomUUID();
  const { error } = await supabase.from('events').insert({
    event_id: id, boss, scheduled_at: scheduledAt, duration_minutes: durationMinutes,
    notes, source: 'manual', created_by: email,
  });
  if (error) throw error;
  return { success: true, id };
}

async function updateEvent(supabase: ReturnType<typeof db>, email: string, data: Record<string, unknown>) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  const eventId = data.eventId as string;
  if (!eventId) return { error: 'eventId required' };

  if (isSummonEventId(eventId) && data.boss !== undefined && !SUMMONABLE_BOSSES.has((data.boss as string).trim())) {
    return { error: 'A summoned event can only be one of the summonable bosses. Delete it and create a normal event instead.' };
  }

  const fields: Record<string, unknown> = {};
  if (data.boss !== undefined) fields.boss = (data.boss as string).trim();
  if (data.scheduledAt !== undefined) fields.scheduled_at = data.scheduledAt;
  // Duration tracks the (possibly-updated) boss, never a raw client
  // number — except for MANUAL_DURATION_BOSSES (Maintenance), where the
  // admin's start/end time IS the source of truth — see resolveEventDuration().
  if (data.boss !== undefined) fields.duration_minutes = resolveEventDuration(fields.boss as string, data.durationMinutes);
  if (data.notes !== undefined) fields.notes = data.notes;

  const { error } = await supabase.from('events').update(fields).eq('event_id', eventId);
  if (error) throw error;
  return { success: true };
}

async function deleteEvent(supabase: ReturnType<typeof db>, email: string, eventId: string) {
  if (!(await isAdmin(supabase, email))) return { error: 'Unauthorized' };
  if (!eventId) return { error: 'eventId required' };
  const { error } = await supabase.from('events').delete().eq('event_id', eventId);
  if (error) throw error;
  return { success: true };
}

// ============================================================
//  KOS LIST  (merged with the war-points enemy list)
//
//  One row per enemy ACCOUNT in the war project's `war_enemies` table; a sub
//  account is simply another row with its own points (optionally pointing at
//  its main through main_key, which only feeds the Info popup). Guilds live in
//  `war_guilds`; a row with guild_id = null is "Unassigned".
//
//  Readable by every signed-in member. Writable by a PK Officer or admin-or-
//  above, always with a verified session. The editor works on a draft in the
//  browser and sends the WHOLE draft (guilds + enemies) in one save; the server
//  diffs it against the database, writes only what changed, and posts ONE
//  announcement describing the change (same behaviour the old KOS list had).
//  A `version` string guards against two people overwriting each other.
// ============================================================
const KOS_CLASSES = ['warrior', 'ranger', 'magician', 'breaker'];

function kosVersion(guilds: any[], enemies: any[]): string {
  const maxTs = (rows: any[]) => rows.reduce((m, r) => (r.updated_at && String(r.updated_at) > m ? String(r.updated_at) : m), '');
  return `${enemies.length}:${maxTs(enemies)}|${guilds.length}:${maxTs(guilds)}`;
}

function kosSlug(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  return base || 'x';
}

async function kosGet(supabase: ReturnType<typeof db>) {
  const w = warDb();
  const [g, e] = await Promise.all([
    w.from('war_guilds').select('id, name, icon, sort_order, updated_at').order('sort_order').order('name').range(0, 199),
    w.from('war_enemies').select('enemy_key, display, class, level, points, guild_id, main_key, updated_at, updated_by')
      .eq('active', true).order('display').range(0, 999),
  ]);
  if (g.error) throw g.error;
  if (e.error) throw e.error;
  const guilds = g.data || [], enemies = e.data || [];
  let latest: any = null;
  for (const r of enemies) if (r.updated_at && (!latest || String(r.updated_at) > String(latest.updated_at))) latest = r;
  let updatedByIgn: string | null = null;
  const by = latest?.updated_by ? String(latest.updated_by).replace(/^hub:/, '') : '';
  if (by && by.includes('@')) updatedByIgn = (await resolveDisplayNames(supabase, [by]))[by]?.display || 'Alliance Admin';
  return {
    guilds: guilds.map((x: any) => ({ id: x.id, name: x.name, icon: x.icon || '', sort: x.sort_order })),
    enemies: enemies.map((x: any) => ({
      key: x.enemy_key, name: x.display, cls: x.class || '', level: x.level ?? null,
      points: x.points, guildId: x.guild_id ?? null, mainKey: x.main_key || '',
    })),
    version: kosVersion(guilds, enemies),
    updatedAt: latest?.updated_at || null,
    updatedByIgn,
  };
}

const KOS_ICON_RE = /^[A-Za-z0-9_\-]{1,40}\.(png|webp|jpg|jpeg)$/;

async function kosSave(supabase: ReturnType<typeof db>, actor: string, data: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const toInt = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v
    : (typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? parseInt(v, 10) : NaN));
  const rawG: any[] = Array.isArray(data.guilds) ? data.guilds : [];
  const rawE: any[] = Array.isArray(data.enemies) ? data.enemies : [];
  if (rawG.length > 60) return { error: 'Too many guilds (max 60).' };
  if (rawE.length > 600) return { error: 'Too many rows (max 600).' };

  const w = warDb();
  const [gq, eq, iq] = await Promise.all([
    w.from('war_guilds').select('*'),
    w.from('war_enemies').select('*').eq('active', true),
    w.from('war_enemies').select('enemy_key, display, active'),
  ]);
  for (const r of [gq, eq, iq]) if (r.error) throw r.error;
  const curG: any[] = gq.data || [], curE: any[] = eq.data || [], allE: any[] = iq.data || [];
  if (str(data.version) !== kosVersion(curG, curE)) {
    return { error: 'The KOS list was changed by someone else while you were editing. Reload the page and redo your changes.' };
  }

  // ── validate guilds ──
  const curGById = new Map(curG.map((g: any) => [Number(g.id), g]));
  const gNames = new Set<string>();
  const guilds: { ref: string; id: number | null; name: string; icon: string; sort: number }[] = [];
  const seenGRefs = new Set<string>();
  for (let i = 0; i < rawG.length; i++) {
    const g = rawG[i] || {};
    const ref = str(g.ref), name = str(g.name), icon = str(g.icon);
    if (!ref || seenGRefs.has(ref)) return { error: 'Invalid guild list.' };
    seenGRefs.add(ref);
    if (!name || name.length > 30) return { error: 'Guild names must be 1-30 characters.' };
    if (gNames.has(name.toLowerCase())) return { error: `Guild "${name}" appears twice.` };
    gNames.add(name.toLowerCase());
    if (icon && !KOS_ICON_RE.test(icon)) return { error: `Guild icon "${icon}" must be a file name like puff_symbol.png.` };
    const id = g.id === null || g.id === undefined || g.id === '' ? null : toInt(g.id);
    if (id !== null && !curGById.has(id)) return { error: `Guild "${name}" no longer exists. Reload the page.` };
    guilds.push({ ref, id, name, icon, sort: i });
  }

  // ── validate rows ──
  const curEByKey = new Map(curE.map((e: any) => [String(e.enemy_key), e]));
  const inactiveByName = new Map(allE.filter((e: any) => !e.active).map((e: any) => [String(e.display).toLowerCase(), String(e.enemy_key)]));
  const usedKeys = new Set(allE.map((e: any) => String(e.enemy_key)));
  const guildRefs = new Set(guilds.map(g => g.ref));
  type Row = { ref: string; key: string | null; name: string; cls: string | null; level: number | null; points: number; gref: string; mainRef: string };
  const rows: Row[] = [];
  const seenRefs = new Set<string>(), seenNames = new Set<string>();
  for (const r of rawE) {
    const ref = str(r?.ref), name = str(r?.name);
    if (!ref || seenRefs.has(ref)) return { error: 'Invalid row list.' };
    seenRefs.add(ref);
    if (!name || name.length > 30) return { error: 'Names must be 1-30 characters.' };
    if (seenNames.has(name.toLowerCase())) return { error: `"${name}" is listed twice. Every account needs a unique name.` };
    seenNames.add(name.toLowerCase());
    const cls = str(r.cls).toLowerCase();
    if (cls && !KOS_CLASSES.includes(cls)) return { error: `${name}: unknown class "${cls}".` };
    let level: number | null = null;
    if (r.level !== null && r.level !== undefined && r.level !== '') {
      level = toInt(r.level);
      if (!Number.isInteger(level) || level < 1 || level > 999) return { error: `${name}: level must be a whole number from 1 to 999.` };
    }
    const points = r.points === '' || r.points === null || r.points === undefined ? 0 : toInt(r.points);
    if (!Number.isInteger(points) || points < 0 || points > 1000) return { error: `${name}: war points must be a whole number from 0 to 1000.` };
    const gref = str(r.gref);
    if (gref && !guildRefs.has(gref)) return { error: `${name}: its guild no longer exists.` };
    const key = r.key ? str(r.key) : null;
    if (key && !curEByKey.has(key)) return { error: `"${name}" was removed by someone else. Reload the page.` };
    rows.push({ ref, key, name, cls: cls || null, level, points, gref, mainRef: str(r.mainRef) });
  }
  const byRef = new Map(rows.map(r => [r.ref, r]));
  for (const r of rows) {
    if (!r.mainRef) continue;
    const m = byRef.get(r.mainRef);
    if (!m) return { error: `${r.name}: its main account was removed. Clear the main account or keep that row.` };
    if (m === r) return { error: `${r.name} cannot be its own main account.` };
    if (m.mainRef) return { error: `${r.name}: ${m.name} is itself a sub account. A sub account's main must be a main account.` };
  }

  // ── keys for new rows (re-using the key of a removed row with the same name) ──
  for (const r of rows) {
    if (r.key) continue;
    const reuse = inactiveByName.get(r.name.toLowerCase());
    if (reuse && !rows.some(x => x.key === reuse)) { r.key = reuse; continue; }
    const base = kosSlug(r.name);
    let k = base, n = 1;
    while (usedKeys.has(k)) { n++; k = `${base}_${n}`; }
    usedKeys.add(k);
    r.key = k;
  }
  const keyOfRef = new Map(rows.map(r => [r.ref, r.key as string]));

  // ── guild writes (delete first so a rename can reuse a freed name) ──
  const lines: string[] = [];
  const keepIds = new Set(guilds.filter(g => g.id !== null).map(g => g.id as number));
  for (const g of curG) {
    if (!keepIds.has(Number(g.id))) {
      const { error } = await w.from('war_guilds').delete().eq('id', g.id);
      if (error) throw error;
      lines.push(`− Removed guild: ${g.name}`);
    }
  }
  const now = new Date().toISOString();
  const guildIdByRef = new Map<string, number>();
  // A swap (A→B while B→A) would trip the unique-name index halfway through, so every guild whose name
  // changes is first parked on a temporary name; the loop below then writes the real names.
  const renamedGuilds = guilds.filter(g => g.id !== null && (curGById.get(g.id as number) as any).name !== g.name);
  for (const g of renamedGuilds) {
    const { error } = await w.from('war_guilds').update({ name: `~${g.id}` }).eq('id', g.id);
    if (error) throw error;
  }
  for (const g of guilds) {
    if (g.id !== null) {
      guildIdByRef.set(g.ref, g.id);
      const cur: any = curGById.get(g.id);
      const changed = cur.name !== g.name || (cur.icon || '') !== g.icon || Number(cur.sort_order) !== g.sort;
      if (changed) {
        const { error } = await w.from('war_guilds').update({ name: g.name, icon: g.icon || null, sort_order: g.sort, updated_at: now }).eq('id', g.id);
        if (error) {
          for (const rg of renamedGuilds) await w.from('war_guilds').update({ name: (curGById.get(rg.id as number) as any).name }).eq('id', rg.id); // put the old names back
          throw error;
        }
        if (cur.name !== g.name) lines.push(`~ Renamed guild ${cur.name} → ${g.name}`);
        else if ((cur.icon || '') !== g.icon) lines.push(`~ Changed the icon of guild ${g.name}`);
      }
    }
  }
  for (const g of guilds) {
    if (g.id === null) {
      const { data: ins, error } = await w.from('war_guilds').insert({ name: g.name, icon: g.icon || null, sort_order: g.sort, updated_at: now }).select('id').single();
      if (error) throw error;
      guildIdByRef.set(g.ref, (ins as any).id);
      lines.push(`+ Added guild: ${g.name}`);
    }
  }
  const guildName = (id: number | null) => (id === null ? 'Unassigned' : (guilds.find(g => guildIdByRef.get(g.ref) === id)?.name || 'Unassigned'));
  const clsLabel = (c: string | null) => (c ? c[0].toUpperCase() + c.slice(1) : '—');

  // ── row writes ──
  const upserts: Record<string, unknown>[] = [];
  const keepKeys = new Set(rows.map(r => r.key as string));
  for (const r of rows) {
    const gid = r.gref ? (guildIdByRef.get(r.gref) ?? null) : null;
    const mainKey = r.mainRef ? keyOfRef.get(r.mainRef) || null : null;
    const cur: any = r.key ? curEByKey.get(r.key) : null;
    const rec = { enemy_key: r.key, display: r.name, class: r.cls, level: r.level, points: r.points, guild_id: gid, main_key: mainKey,
                  aliases: [] as string[], active: true, updated_at: now, updated_by: 'hub:' + actor };
    if (!cur) {
      upserts.push(rec);
      lines.push(`+ Added ${guildName(gid)}: ${r.name} (${clsLabel(r.cls)}${r.level ? ' Lv' + r.level : ''}, ${r.points} pts${mainKey ? `, sub of ${rows.find(x => x.key === mainKey)?.name}` : ''})`);
      continue;
    }
    const diffs: string[] = [];
    if (cur.display !== r.name) diffs.push(`renamed from ${cur.display}`);
    if ((cur.class || null) !== r.cls) diffs.push(`class ${clsLabel(cur.class || null)} → ${clsLabel(r.cls)}`);
    if ((cur.level ?? null) !== r.level) diffs.push(`level ${cur.level ?? '—'} → ${r.level ?? '—'}`);
    if (Number(cur.points) !== r.points) diffs.push(`war points ${cur.points} → ${r.points}`);
    if ((cur.guild_id ?? null) !== gid) diffs.push(`guild ${guildName(cur.guild_id ?? null)} → ${guildName(gid)}`);
    if ((cur.main_key || null) !== mainKey) diffs.push(mainKey ? `now a sub of ${rows.find(x => x.key === mainKey)?.name}` : 'no longer a sub account');
    if (diffs.length) { upserts.push(rec); lines.push(`~ ${r.name}: ${diffs.join(', ')}`); }
  }
  // Rows missing from the draft are removed. A row that old submissions still point at cannot be hard-deleted
  // (foreign key), so it is hidden instead; adding the same name later brings it back.
  const removed: any[] = curE.filter((e: any) => !keepKeys.has(String(e.enemy_key)));
  if (!upserts.length && !removed.length && !lines.length) return { error: 'No changes detected.' };

  // Rows are removed before upserting so a name freed by a removal can be reused in the same save.
  for (const e of removed) {
    const { error } = await w.from('war_enemies').delete().eq('enemy_key', e.enemy_key);
    if (error) {
      if ((error as any).code === '23503') {
        const r2 = await w.from('war_enemies').update({ active: false, main_key: null, updated_at: now, updated_by: 'hub:' + actor }).eq('enemy_key', e.enemy_key);
        if (r2.error) throw r2.error;
      } else throw error;
    }
    lines.push(`− Removed ${guildName(e.guild_id ?? null)}: ${e.display}`);
  }
  // Same swap problem for names (Fuego → Etna while Etna → Fuego): park every row whose name changes on a
  // temporary name first, then write the real values. If the real write fails, the old names are restored.
  const renamedRows = upserts.filter(u => curEByKey.has(String(u.enemy_key)) && (curEByKey.get(String(u.enemy_key)) as any).display !== u.display);
  for (const u of renamedRows) {
    const { error } = await w.from('war_enemies').update({ display: `~${u.enemy_key}` }).eq('enemy_key', u.enemy_key);
    if (error) throw error;
  }
  for (let i = 0; i < upserts.length; i += 100) {
    const { error } = await w.from('war_enemies').upsert(upserts.slice(i, i + 100), { onConflict: 'enemy_key' });
    if (error) {
      for (const u of renamedRows) await w.from('war_enemies').update({ display: (curEByKey.get(String(u.enemy_key)) as any).display }).eq('enemy_key', u.enemy_key);
      throw error;
    }
  }

  await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'kos_save', p_target_type: 'kos', p_target_id: 'list',
    p_details: { changes: lines.length, rows_written: upserts.length, rows_removed: removed.length } });

  const initiatorDisplay = (await resolveDisplayNames(supabase, [actor]))[actor]?.display || 'an admin';
  const shown = lines.length > 30 ? [...lines.slice(0, 30), `…and ${lines.length - 30} more changes`] : lines;
  await _postSystemAnnouncement(supabase, '⚔️ KOS List Updated', `${shown.join('\n')}\n\nUpdated by ${initiatorDisplay}.`);
  return { success: true, changeCount: lines.length };
}

// One-time, safe to re-run: copies the OLD kos_data (main project) into the new KOS table.
// KOS guild names become guilds; every individual and every old sub account becomes its own
// row in "Unassigned" with 0 points (sub accounts point at their main). Names that already
// exist are skipped, so re-running adds nothing twice. Off-KOS entries are NOT imported.
async function kosMigrateLegacy(supabase: ReturnType<typeof db>, actor: string) {
  const { data: k, error } = await supabase.from('kos_data').select('guilds, individuals').eq('id', 1).maybeSingle();
  if (error) throw error;
  if (!k) return { error: 'No old KOS list found (kos_data is empty or already removed).' };
  const clean = (v: unknown) => String(v ?? '').trim().slice(0, 30);
  const w = warDb();
  const [gq, eq] = await Promise.all([w.from('war_guilds').select('id, name, sort_order'), w.from('war_enemies').select('enemy_key, display')]);
  if (gq.error) throw gq.error;
  if (eq.error) throw eq.error;
  const guildNames = new Set((gq.data || []).map((g: any) => String(g.name).toLowerCase()));
  const usedKeys = new Set((eq.data || []).map((e: any) => String(e.enemy_key)));
  const keyByName = new Map<string, string>((eq.data || []).map((e: any) => [String(e.display).toLowerCase(), String(e.enemy_key)] as [string, string]));
  let nextSort = (gq.data || []).reduce((m: number, g: any) => Math.max(m, Number(g.sort_order) || 0), -1) + 1;
  const now = new Date().toISOString();
  let guildsAdded = 0, rowsAdded = 0, skipped = 0;

  for (const raw of Array.isArray(k.guilds) ? k.guilds : []) {
    const name = clean(raw);
    if (!name || guildNames.has(name.toLowerCase())) continue;
    const { error: ge } = await w.from('war_guilds').insert({ name, sort_order: nextSort++, updated_at: now });
    if (ge) throw ge;
    guildNames.add(name.toLowerCase());
    guildsAdded++;
  }
  const newKey = (name: string) => { const base = kosSlug(name); let key = base, n = 1; while (usedKeys.has(key)) { n++; key = `${base}_${n}`; } usedKeys.add(key); return key; };
  const add = async (name: string, mainKey: string | null): Promise<string> => {
    const ex = keyByName.get(name.toLowerCase());
    if (ex) { skipped++; return ex; }
    const key = newKey(name);
    const { error: ie } = await w.from('war_enemies').insert({ enemy_key: key, display: name, points: 0, main_key: mainKey, aliases: [], active: true, updated_at: now, updated_by: 'hub:' + actor });
    if (ie) throw ie;
    keyByName.set(name.toLowerCase(), key);
    rowsAdded++;
    return key;
  };
  for (const ind of Array.isArray(k.individuals) ? k.individuals : []) {
    const name = clean((ind as any)?.name);
    if (!name) continue;
    const mainKey = await add(name, null);
    for (const s of Array.isArray((ind as any)?.subAccounts) ? (ind as any).subAccounts : []) {
      const sn = clean(s);
      if (sn) await add(sn, mainKey);
    }
  }
  await warRpc('war_log_audit', { p_actor: 'hub:' + actor, p_action: 'kos_migrate_legacy', p_target_type: 'kos', p_target_id: 'list',
    p_details: { guildsAdded, rowsAdded, skipped } });
  return { success: true, guildsAdded, rowsAdded, skipped };
}