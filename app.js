// ============================================================
//  CONFIG
// ============================================================
const SUPABASE_FUNCTION_URL = 'https://yhwzlqgwamzvktzdkpbs.supabase.co/functions/v1/alliance';

// ── Web Push (event/announcement notifications) ────────────────
// PASTE THE PUBLIC KEY HERE after generating a VAPID keypair
// (see setup notes) — this must be the public half of the same pair
// whose private half is set as VAPID_PRIVATE_KEY in the Edge Function's
// secrets. Subscribing is a no-op (with a toast) until this is filled in.
const VAPID_PUBLIC_KEY = 'BO6glj3vHRFybkFNzKKmXNsjhefgmnxo70gZL6IblXJqSOqj_rd_64DYouwqUnm6Jk09u8EqYJiJwRMKWftvWUg';

function _urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

// ── Block iOS Safari's native pinch-zoom gesture ─────────────
// Backs up the viewport meta tag + touch-action CSS so the app
// can't be pinch-zoomed on any mobile browser.
document.addEventListener('gesturestart', e => e.preventDefault());

// ============================================================
//  THEME (light / dark) — persisted in localStorage
//  The <html data-theme="..."> attribute is also set as early as
//  possible in index.html (before app.js loads) to avoid a flash
//  of the wrong theme on page load. This copy is what the Settings
//  page toggle calls at runtime.
// ============================================================
function getTheme() {
  return localStorage.getItem('alliance_theme') || 'dark';
}
function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('alliance_theme', t);

  // The data-theme attribute alone updates all var(--bg-deep) etc. CSS
  // instantly — except on some mobile browsers (iOS Safari in particular)
  // the top-of-screen rubber-band overscroll strip and the PWA status-bar
  // tint are painted from the page's actual background-color / the
  // theme-color meta tag, and those don't reliably repaint on a CSS
  // variable change alone until the next full reload. Set them directly
  // so the switch is instant instead of requiring a refresh.
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim();
  document.documentElement.style.backgroundColor = bg;
  document.body.style.backgroundColor = bg;
  document.getElementById('safe-top-fill')?.style.setProperty('background-color', bg);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);

  // Discard the pull-to-refresh banner rather than trying to repaint it —
  // see the note by window._resetPtrIndicatorForTheme for why.
  window._resetPtrIndicatorForTheme?.();
}
function setTheme(theme) {
  applyTheme(theme);
  // Re-render the settings page (if open) so the active toggle state updates
  if (document.getElementById('view-settings')?.classList.contains('active')) renderSettings();
}

// ── Roster dropdown options (Register Member / Add Character) ─
const CLASS_OPTIONS   = ['Warrior', 'Ranger', 'Magician', 'Breaker'];
const GUILD_OPTIONS   = ['Exalt', 'Fatale', 'Rasta', 'Lumiere', 'Cosmic', 'Luminarias'];
const FACTION_OPTIONS = ['Lanos', 'Siras'];
// Guild symbol images — file naming assumption: <guild-lowercased>_symbol.png
// e.g. Exalt -> exalt_symbol.png, Fatale -> fatale_symbol.png, placed under
// /icons/guilds/. Adjust GUILD_ICON_PATH below if the actual upload path differs.
const GUILD_ICON_PATH = '/icons/guilds/';
function _guildIconHtml(guild) {
  if (!guild) return '';
  const src = `${GUILD_ICON_PATH}${guild.toLowerCase()}_symbol.png`;
  return `<img src="${src}" alt="${escHtml(guild)}" style="width:16px;height:16px;object-fit:contain;flex-shrink:0" onerror="this.style.display='none'">`;
}
function _selectOptions(list, selected='') {
  return `<option value="">— Select —</option>` +
    list.map(v => `<option value="${v}" ${v===selected?'selected':''}>${v}</option>`).join('');
}

// ============================================================
//  STATE
// ============================================================
const BOSS_SPRITES = {
  'BIGMAMA':      '/sprites/boss sprites/bigmama.png',
  'Ukpana':       '/sprites/boss sprites/ukpana.png',
  'Barslaf':      '/sprites/boss sprites/barslaf.png',
  'Illust':       '/sprites/boss sprites/illust.png',
  'Sephia':       '/sprites/boss sprites/sephia.png',
  'Aiyo':         "/sprites/boss sprites/aiyo's protector.png",
  'Darlene':      '/sprites/boss sprites/darlene the witch.png',
  'Caligo':       '/sprites/boss sprites/caligo.png',
  'Platanista':   '/sprites/boss sprites/platanista.png',
  'Siege':        '/sprites/boss sprites/siege.webp',
  'Devilang':     '/sprites/boss sprites/devilang.png',
  'Actaemon':     '/sprites/boss sprites/actaemon.png',
  'Billiard':     '/sprites/boss sprites/billiard.png',
  'Faith':        '/sprites/boss sprites/faith.png',
  'Soul Lich':    '/sprites/boss sprites/soul lich.png',
  'Library Boss': '/sprites/boss sprites/primal knowledge.png'
};

// Small "headshot" icons — a separate, purpose-made icon set (distinct
// from the full BOSS_SPRITES art above) used for compact UI: the boss
// dropdown in the event-creation modals, and the 3 calendar-dot
// overrides below. Bosses not listed here (Siege, Library Boss, Summer
// Sephia, Kooby Dic) fall back to their config emoji wherever these are
// used. Files live in /sprites/boss_sprites/.
const BOSS_HEADSHOTS = {
  'BIGMAMA':     '/sprites/boss sprites/bigmama_headshot.png',
  'Ukpana':      '/sprites/boss sprites/ukpana_headshot.png',
  'Barslaf':     '/sprites/boss sprites/barslaf_headshot.png',
  'Illust':      '/sprites/boss sprites/illust_headshot.png',
  'Aiyo':        '/sprites/boss sprites/aiyo_headshot.png',
  'Sephia':      '/sprites/boss sprites/sephia_headshot.png',
  'Darlene':     '/sprites/boss sprites/darlene_headshot.png',
  'Caligo':      '/sprites/boss sprites/caligo_headshot.png',
  'Platanista':  '/sprites/boss sprites/platanista_headshot.png',
  'Faith':       '/sprites/boss sprites/faith_headshot.png',
  'Billiard':    '/sprites/boss sprites/billiard_headshot.png',
  'Actaemon':    '/sprites/boss sprites/actaemon_headshot.png',
  'Soul Lich':   '/sprites/boss sprites/soul lich_headshot.png',
  'Devilang':    '/sprites/boss sprites/devilang_headshot.png',
};

// Calendar days that spawn one of these bosses get their blue event-dot
// replaced with that boss's headshot instead (see _renderCalendarGrid).
const CALENDAR_DOT_BOSS_OVERRIDES = {
  'Ukpana': BOSS_HEADSHOTS['Ukpana'],
  'Illust': BOSS_HEADSHOTS['Illust'],
  'Caligo': BOSS_HEADSHOTS['Caligo'],
};

// Bosses that can be player-summoned (event create/edit "Summon?" checkbox).
// Must match SUMMONABLE_BOSSES in index.ts — the backend re-checks it.
const SUMMONABLE_BOSSES = ['Illust', 'Barslaf', 'BIGMAMA', 'Ukpana', 'Darlene', 'Sephia', 'Faith', 'Billiard', 'Devilang'];
function _summonBadge(on) {
  return on ? ' <span style="font-size:.62rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#e6a842;border:1px solid #e6a842;border-radius:99px;padding:.05rem .4rem;vertical-align:middle;white-space:nowrap">Summoned</span>' : '';
}

// Respawn timer (ms) for bosses whose Create/Edit Event modal shows the
// "Enter Death Time" helper field (see _evtBossChanged/_applyDeathTime).
// Bosses with no entry here (Siege, Library Boss, Summer Sephia, Kooby
// Dic, Maintenance) don't get the field — no fixed respawn to compute.
const RESPAWN_MS = {
  'BIGMAMA':    2 * 24 * 60 * 60 * 1000,
  'Ukpana':     2 * 24 * 60 * 60 * 1000,
  'Barslaf':    2 * 24 * 60 * 60 * 1000,
  'Illust':     3 * 24 * 60 * 60 * 1000,
  'Sephia':     3 * 24 * 60 * 60 * 1000,
  'Aiyo':       3 * 24 * 60 * 60 * 1000,
  'Darlene':    3 * 24 * 60 * 60 * 1000,
  'Caligo':     7 * 24 * 60 * 60 * 1000,
  'Platanista': 7 * 24 * 60 * 60 * 1000,
  'Actaemon':   6 * 60 * 60 * 1000,
  'Faith':      (5 * 60 + 53) * 60 * 1000,
  'Billiard':   (7 * 60 + 55) * 60 * 1000,
  'Devilang':   (5 * 60 + 33) * 60 * 1000,
  'Soul Lich':  (24 * 60 + 15) * 60 * 1000,
};

// Item sprites live in /sprites/item sprites/ — same folder convention as
// BOSS_SPRITES above. Several items intentionally share one icon (e.g. all
// three raid treasures, the four class runes reused across two boss tiers).
const ITEM_SPRITES = {
  'Weap S':              '/sprites/item sprites/weapon_enchant_scroll.webp',
  'Arm S':               '/sprites/item sprites/armor_enchant_scroll.webp',
  'Mother Nature':       '/sprites/item sprites/mother_nature.webp',
  'Passionate cloak':    '/sprites/item sprites/passionate_cloak.webp',
  'harden body 2':       '/sprites/item sprites/warrior_skillbook.webp',
  'Chainstrike 4':       '/sprites/item sprites/breaker_skillbook.webp',
  'Swamp Treasure':      '/sprites/item sprites/raid_treasure.webp',
  'Snowfield Treasure':  '/sprites/item sprites/raid_treasure.webp',
  'Broken Necklace':     '/sprites/item sprites/broken-necklace.webp',
  'Breath':              '/sprites/item sprites/breath.webp',
  'Mercy rune':          '/sprites/item sprites/warrior_rune.webp',
  'Penitence rune':      '/sprites/item sprites/ranger_rune.webp',
  'Resurrection rune':   '/sprites/item sprites/mage_rune.webp',
  'Atonement rune':      '/sprites/item sprites/breaker_rune.webp',
  '5 color leather':     '/sprites/item sprites/five-colored-leather.webp',
  'Execution rune':      '/sprites/item sprites/warrior_rune.webp',
  'Torture rune':        '/sprites/item sprites/ranger_rune.webp',
  'Bio Magic rune':      '/sprites/item sprites/mage_rune.webp',
  'Corruption rune':     '/sprites/item sprites/breaker_rune.webp',
  'Aiyo Orb':            '/sprites/item sprites/Pure-Magic-Orb.webp',
  'Aiyo Glove':          '/sprites/item sprites/aiyo_glove.webp',
  'Faded Ring':          '/sprites/item sprites/Faded-Ring.webp',
  'Maze Treasure':       '/sprites/item sprites/raid_treasure.webp',
  'Caligo hand':         '/sprites/item sprites/caligo_hand.webp',
  'Caligo scales':       '/sprites/item sprites/Caligo_Scales.webp',
  'Caligo Glove':        '/sprites/item sprites/Caligo-Gloves.webp',
  'Caligo Boots':        '/sprites/item sprites/Caligo-Boots.webp',
  'Otherworld Belt':     '/sprites/item sprites/Otherworld-Belt.webp',
  'Surge Cycle':         '/sprites/item sprites/Surge-Cycle.webp',
  'Giant rune':          '/sprites/item sprites/warrior_rune.webp',
  'Depredation rune':    '/sprites/item sprites/ranger_rune.webp',
  'Judgement rune':      '/sprites/item sprites/mage_rune.webp',
  'Supremacy rune':      '/sprites/item sprites/breaker_rune.webp',
  'Wingwing Boots':      '/sprites/item sprites/Wingwing-Boots.webp',
  'Relic of Infinity':   '/sprites/item sprites/Relic-of-Infinity.webp',
  'Actaemon Horn':       '/sprites/item sprites/Actaemons-horn.webp',
  'Spartan Shield':      '/sprites/item sprites/Spartan-Shield.webp',
  'Tree Armor':          '/sprites/item sprites/tree_armor.webp',
  'Legacy of the Steel Wind': '/sprites/item sprites/Legacy-of-the-Steel-Wind.webp',
  'Broken Oath':         '/sprites/item sprites/Broken-Oath.webp',
  'Rune Piece':          '/sprites/item sprites/Rune-Piece.webp',
  'Pure Knowledge':      '/sprites/item sprites/Pure-Knowledge.webp'
};

// Exact-match first; falls back to a case/whitespace-insensitive match so
// small casing differences between this map and config item names don't
// silently break icons.
function getItemSprite(itemName) {
  if (ITEM_SPRITES[itemName]) return ITEM_SPRITES[itemName];
  const norm = String(itemName).trim().toLowerCase();
  const key = Object.keys(ITEM_SPRITES).find(k => k.trim().toLowerCase() === norm);
  return key ? ITEM_SPRITES[key] : null;
}

const App = {
  user:         null,
  config:       null,
  activeCharId: null,
  email:        null,
};

// ============================================================
//  CACHE  — in-memory, TTL-based, per action key
//  Mutation actions (submit, confirm, sell…) call cache.bust()
//  on the relevant keys so next read is always fresh.
// ============================================================
const Cache = {
  _store: {},
  TTL: {
    // How long (ms) cached data is considered fresh per action
    get_leaderboard:      24 * 60 * 60 * 1000, // 24 h — login seeds it fresh; pull-to-refresh and every points-changing action bust it
    get_my_attendance:    2  * 60 * 1000,   // 2 min
    get_all_attendance:   60 * 1000,        // 1 min — admin full-alliance log
    get_my_payouts:       2  * 60 * 1000,
    get_grouped_runs:     90 * 1000,        // 90 sec (changes when attendance submitted)
    get_char_attendance:  30 * 1000,
    get_late_linked_attendance: 60 * 1000,
    get_inventory:        2  * 60 * 1000,
    get_payouts_page:     2  * 60 * 1000,
    get_available_months: 5  * 60 * 1000,
    get_roster:           5  * 60 * 1000,
    get_announcements:    2  * 60 * 1000,
    get_events:           60 * 1000,          // small windowed reads; creator's own writes bust it instantly
    get_schedule:         60 * 1000,
    get_active_summons:   30 * 1000,        // open summon windows are 1h; creating/editing an event busts it
    war_kos_get:          5  * 60 * 1000,   // KOS list; saving it busts this key
    war_get_queues:       60 * 1000,        // war data lives in a separate project
    war_get_summaries:    60 * 1000,
    DEFAULT:              3  * 60 * 1000,
  },

  key(action, params = {}) {
    // Create a stable string key from action + relevant params
    return action + ':' + JSON.stringify(params);
  },

  get(action, params) {
    const k     = this.key(action, params);
    const entry = this._store[k];
    if (!entry) return null;
    const ttl = this.TTL[action] || this.TTL.DEFAULT;
    if (Date.now() - entry.ts > ttl) { delete this._store[k]; return null; }
    return entry.data;
  },

  set(action, params, data) {
    this._store[this.key(action, params)] = { data, ts: Date.now() };
  },

  // Bust one or more action keys (all param variants)
  bust(...actions) {
    actions.forEach(action => {
      Object.keys(this._store).forEach(k => {
        if (k.startsWith(action + ':')) delete this._store[k];
      });
    });
  },

  // Seed the cache from a batch payload (called on login)
  seed(payload) {
    const now = Date.now();
    const put = (action, params, data) => {
      this._store[this.key(action, params)] = { data, ts: now };
    };

    if (payload.config)      put('get_config',      {}, payload.config);
    if (payload.leaderboard) put('get_leaderboard',  {}, payload.leaderboard);
    if (payload.roster)      put('get_roster',       {}, payload.roster);
    if (payload.groupedRuns) put('get_grouped_runs', {}, payload.groupedRuns);
    if (payload.inventory)   put('get_inventory',    {}, payload.inventory);
    if (payload.months)      put('get_available_months', {}, payload.months);

    if (payload.myAttendance) {
      Object.entries(payload.myAttendance).forEach(([charId, data]) => {
        put('get_my_attendance', { charId }, data);
      });
    }
    if (payload.myPayouts) {
      Object.entries(payload.myPayouts).forEach(([charId, data]) => {
        // data may be the old array shape or new {payouts, paidByMonth} shape
        put('get_my_payouts', { charId }, data);
      });
    }
    if (payload.payoutsPage && payload.months?.[0]) {
      put('get_payouts_page', { month: payload.months[0] }, payload.payoutsPage);
    }
  },
};

// ============================================================
//  API  — cache-first fetch wrapper
// ============================================================
const API = {
  // Cacheable read — returns cached data instantly if fresh,
  // otherwise fetches and caches the result.
  async read(action, params = {}) {
    const cached = Cache.get(action, params);
    if (cached !== null) return cached;

    const data = await this._fetch(action, params);
    Cache.set(action, params, data);
    return data;
  },

  // Write — never cached, always live. Busts relevant caches after.
  async write(action, params = {}, bustKeys = []) {
    const data = await this._fetch(action, params);
    if (bustKeys.length) Cache.bust(...bustKeys);
    return data;
  },

  async _fetch(action, params = {}) {
    // `session` is the server-signed token from auth_login (see index.html).
    // Writes to the war-points system require it; the server ignores the
    // plain `email` whenever a valid session is attached.
    const session = localStorage.getItem('alliance_session');
    const body = { action, email: App.email, ...(session ? { session } : {}), ...params };
    const res  = await fetch(SUPABASE_FUNCTION_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });
    const json = await res.json();
    if (json && json.error === 'needs_login') API._onNeedsLogin();
    return json;
  },

  // The server says our session is missing/expired. Signing out and back in
  // mints a fresh one. Guarded so a burst of failing calls only triggers once.
  _onNeedsLogin() {
    if (this._needsLoginFired) return;
    this._needsLoginFired = true;
    try { toast('Your session expired. Please sign in again.', 'error'); } catch (_) {}
    setTimeout(() => { if (window.signOut) window.signOut(); }, 1800);
  },
};

// ============================================================
//  SKELETON SCREEN HELPERS
// ============================================================
const Skeleton = {
  // Generic spinner + title (used while waiting for network)
  spinner(title = '') {
    return `
      ${title ? `<div class="section-title">${title}</div>` : ''}
      <div style="display:flex;justify-content:center;align-items:center;padding:3rem 0;">
        <div class="loader"></div>
      </div>`;
  },

  // Table skeleton — grey shimmer rows
  table(title, cols, rows = 5) {
    const colWidths = cols.map(w => `<td style="padding:.75rem .85rem"><div class="skel" style="height:14px;width:${w}%;border-radius:4px"></div></td>`).join('');
    const bodyRows  = Array(rows).fill(`<tr>${colWidths}</tr>`).join('');
    return `
      ${title ? `<div class="section-title">${title}</div>` : ''}
      <div class="table-scroll">
        <table class="data-table">
          <tbody>${bodyRows}</tbody>
        </table>
      </div>`;
  },

  // Card grid skeleton
  cards(title, count = 3) {
    const cards = Array(count).fill(`
      <div class="stat-chip">
        <div class="skel" style="height:11px;width:60%;border-radius:3px;margin-bottom:.4rem"></div>
        <div class="skel" style="height:26px;width:40%;border-radius:4px"></div>
      </div>`).join('');
    return `
      ${title ? `<div class="section-title">${title}</div>` : ''}
      <div class="stats-row">${cards}</div>`;
  },

  // Inventory tile grid skeleton
  inventory(title) {
    const tiles = Array(8).fill(`
      <div class="inv-tile" style="cursor:default">
        <div class="skel inv-tile-img" style="font-size:0"></div>
        <div class="skel" style="height:12px;width:80%;border-radius:3px"></div>
        <div class="skel" style="height:22px;width:40%;border-radius:4px"></div>
        <div class="skel" style="height:10px;width:55%;border-radius:3px"></div>
      </div>`).join('');
    return `
      ${title ? `<div class="section-title">${title}</div>` : ''}
      <div class="inv-grid">${tiles}</div>`;
  },

  // Leaderboard skeleton
  leaderboard(count = 8) {
    return Array(count).fill(`
      <div class="leaderboard-row">
        <div class="skel" style="width:28px;height:18px;border-radius:4px;flex-shrink:0"></div>
        <div style="flex:1;min-width:0">
          <div class="skel" style="height:14px;width:45%;border-radius:4px;margin-bottom:5px"></div>
          <div class="skel" style="height:11px;width:28%;border-radius:3px"></div>
        </div>
        <div class="skel" style="width:60px;height:16px;border-radius:4px"></div>
      </div>`).join('');
  },
};

// ============================================================
//  ENTRY POINT
// ============================================================
window.initAllianceTracker = async function(email) {
  App.email = email;
  const loadingScreen = document.getElementById('loading-screen');
  const appEl         = document.getElementById('app');
  const chromeEl       = document.getElementById('app-chrome');

  function showError(msg) {
    if (loadingScreen) loadingScreen.style.display = 'none';
    appEl.style.display = 'flex';
    appEl.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100dvh;padding:2rem;text-align:center;gap:1rem;background:var(--bg-deep);">
        <div style="font-size:3rem">⚠️</div>
        <div style="font-family:'Inter',sans-serif;color:var(--gold);font-size:1.1rem;letter-spacing:.1em">Connection Failed</div>
        <div style="color:var(--text-secondary);font-size:.9rem;max-width:320px">${msg}</div>
        <button onclick="location.reload()" style="margin-top:.5rem;padding:.6rem 1.5rem;background:var(--gold);color:#000;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Retry</button>
      </div>`;
  }

  try {
    // Single batch call — fetches user, config, leaderboard,
    // attendance, payouts, and admin data all at once.
    const allData = await API._fetch('get_all_data', {});
    if (allData?.error) {
      const errMsg = typeof allData.error === 'string'
        ? allData.error
        : (allData.error.message || allData.error.hint || JSON.stringify(allData.error));
      throw new Error(errMsg);
    }
    if (!allData?.config?.bossCategories) throw new Error('Config missing — check your Supabase Edge Function deployment');

    // Hydrate app state
    App.user   = allData.user;
    App.config = allData.config;
    if (App.user.characters?.length) App.activeCharId = App.user.characters[0].charId;

    // Seed the cache with everything we just received
    Cache.seed(allData);

    _buildShell();
    _initNav();

    if (loadingScreen) loadingScreen.style.display = 'none';
    appEl.style.display = 'flex';

    // Nav chrome (desktop sidebar, mobile bottom nav, drawer) only ever
    // shows for approved members. Unregistered/pending users never see
    // it rendered in the first place — showView() below is a second,
    // independent gate so this isn't the only thing stopping them.
    if (chromeEl) chromeEl.style.display = _isApproved() ? 'block' : 'none';

    if (App.user.status === 'unregistered') { API._fetch('request_access'); _showPending(); return; }
    if (App.user.status === 'pending')      { _showPending(); return; }
    showView('home');
    _autoPromptPushOnce();

  } catch(err) {
    showError(err.message || 'Could not reach the server. Check your Supabase Edge Function.');
  }
};

// ============================================================
//  SHELL BUILDER
// ============================================================
function _buildShell() {
  const app    = document.getElementById('app');
  const chrome = document.getElementById('app-chrome');
  const dsbCollapsed = localStorage.getItem('dsb_collapsed') === '1';
  document.body.classList.toggle('dsb-collapsed', dsbCollapsed);

  // Only the header + scrollable content live inside #app — this is the
  // element pull-to-refresh slides down, so it must contain nothing that
  // needs to stay pinned to the real viewport during that gesture.
  app.innerHTML = `
    <header id="main-header">
      <div class="header-right">
        <span id="header-username" class="header-user"></span>
        <span id="header-role" class="role-badge ${_roleInfo().cls}">${_roleInfo().label}</span>
      </div>
    </header>

    <main id="main-content">
      <div id="view-home"        class="view active"></div>
      <div id="view-attendance"  class="view"></div>
      <div id="view-my-splits"   class="view"></div>
      <div id="view-my-attendance" class="view"></div>
      <div id="view-leaderboard" class="view"></div>
      <div id="view-rules"       class="view"></div>
      <div id="view-guide"       class="view"></div>
      <div id="view-announcements" class="view"></div>
      <div id="view-schedule"    class="view"></div>
      <div id="view-kos"         class="view"></div>
      <div id="view-war"         class="view"></div>
      <div id="view-drops"       class="view"></div>
      <div id="view-inventory"   class="view"></div>
      <div id="view-drop-history" class="view"></div>
      <div id="view-payouts"     class="view"></div>
      <div id="view-roster"      class="view"></div>
      <div id="view-settings"    class="view"></div>
      <div id="view-confirm"     class="view"></div>
    </main>`;

  // Persistent chrome — desktop sidebar, mobile bottom nav, mobile drawer.
  // Lives in #app-chrome, a sibling of #app, so pull-to-refresh's
  // transform on #app never touches these position:fixed elements.
  chrome.innerHTML = `
    <aside id="desktop-sidebar" class="desktop-sidebar${dsbCollapsed ? ' collapsed' : ''}">
      <div class="dsb-top">
        <button class="dsb-brand" id="dsb-home-btn" data-view="home" title="Home">
          <img src="/icons/Kanos Alliance Symbol.png" class="dsb-logo" alt="Kanos Alliance">
          <span class="dsb-brand-text">Kanos Alliance</span>
        </button>
        <button class="dsb-collapse-btn" id="dsb-collapse-btn" title="${dsbCollapsed ? 'Expand' : 'Collapse'}">${dsbCollapsed ? '»' : '«'}</button>
      </div>
      <nav class="dsb-nav">
        <button class="dsb-link active" data-view="home" title="Home"><span class="dsb-icon">🏠</span><span class="dsb-label">Home</span></button>
        <button class="dsb-link" data-view="attendance" title="Attendance"><span class="dsb-icon">🗡</span><span class="dsb-label">Attendance</span></button>
        <button class="dsb-link" data-view="my-splits" title="My Splits"><span class="dsb-icon">💰</span><span class="dsb-label">My Splits</span></button>
        <button class="dsb-link" data-view="my-attendance" title="Attendance History"><span class="dsb-icon">📋</span><span class="dsb-label">Attendance History</span></button>
        <button class="dsb-link" data-view="leaderboard" title="Leaderboard"><span class="dsb-icon">🏆</span><span class="dsb-label">Leaderboard</span></button>
        <button class="dsb-link" data-view="rules" title="Rules"><span class="dsb-icon">📜</span><span class="dsb-label">Rules</span></button>
        <button class="dsb-link" data-view="guide" title="Guide"><span class="dsb-icon">📖</span><span class="dsb-label">Guide</span></button>
        <button class="dsb-link" data-view="announcements" title="Announcements"><span class="dsb-icon">📢</span><span class="dsb-label">Announcements</span></button>
        <button class="dsb-link" data-view="schedule" title="Schedule"><span class="dsb-icon">📅</span><span class="dsb-label">Schedule</span></button>
        <button class="dsb-link" data-view="kos" title="KOS List"><span class="dsb-icon">☠️</span><span class="dsb-label">KOS List</span></button>
        ${_warVisible() ? `<button class="dsb-link" data-view="war" title="War Points"><span class="dsb-icon">⚔️</span><span class="dsb-label">War Points</span></button>` : ''}
        ${App.user.isAdmin ? `
        <div class="dsb-section-label"><span>Admin Pages</span></div>
        <button class="dsb-link" data-view="drops" title="Drops"><span class="dsb-icon">💎</span><span class="dsb-label">Drops</span></button>
        ${App.user.isSuperAdmin ? `
        <button class="dsb-link" data-view="inventory" title="Inventory"><span class="dsb-icon">🎒</span><span class="dsb-label">Inventory</span></button>
        <button class="dsb-link" data-view="drop-history" title="Drop History"><span class="dsb-icon">📜</span><span class="dsb-label">Drop History</span></button>
        <button class="dsb-link" data-view="payouts" title="Payouts"><span class="dsb-icon">📊</span><span class="dsb-label">Payouts</span></button>
        <button class="dsb-link" data-view="roster" title="Roster"><span class="dsb-icon">👥</span><span class="dsb-label">Roster</span></button>` : ''}` : ''}
        <button class="dsb-link" data-view="settings" title="Settings"><span class="dsb-icon">⚙️</span><span class="dsb-label">Settings</span></button>
      </nav>
    </aside>

    <nav id="mobile-nav">
      <div class="nav-indicator" id="nav-indicator"></div>
      <button class="mob-nav-btn active" data-view="home">
        <span class="mob-nav-icon">🏠</span><span class="mob-nav-label">Home</span>
      </button>
      <button class="mob-nav-btn" data-view="attendance">
        <span class="mob-nav-icon">🗡</span><span class="mob-nav-label">Attendance</span>
      </button>
      <button class="mob-nav-btn" data-view="schedule">
        <span class="mob-nav-icon">📅</span><span class="mob-nav-label">Schedule</span>
      </button>
      <button class="mob-nav-btn" id="more-btn">
        <span class="mob-nav-icon">☰</span><span class="mob-nav-label">More</span>
      </button>
    </nav>

    <div id="sidebar-overlay" class="sidebar-overlay hidden"></div>
    <aside id="sidebar" class="sidebar hidden">
      <div class="sidebar-header">
        <span class="sidebar-title">Menu</span>
        <button class="sidebar-close" id="sidebar-close">✕</button>
      </div>
      <div class="sidebar-user">
        <div id="sidebar-username" class="sidebar-uname"></div>
        <div id="sidebar-role" class="role-badge ${_roleInfo().cls}" style="margin-top:4px">${_roleInfo().label}</div>
      </div>
      <div class="sidebar-links">
        <button class="sidebar-link" data-view="my-splits">💰 My Splits</button>
        <button class="sidebar-link" data-view="my-attendance">📋 Attendance History</button>
        <button class="sidebar-link" data-view="leaderboard">🏆 Leaderboard</button>
        <button class="sidebar-link" data-view="rules">📜 Rules</button>
        <button class="sidebar-link" data-view="guide">📖 App & Alliance Guide</button>
        <button class="sidebar-link" data-view="announcements">📢 Announcements</button>
        <button class="sidebar-link" data-view="schedule">📅 Schedule</button>
        <button class="sidebar-link" data-view="kos">☠️ KOS List</button>
        ${_warVisible() ? `<button class="sidebar-link" data-view="war">⚔️ War Points</button>` : ''}
        ${App.user.isAdmin ? `
        <div class="sidebar-group-header" id="sidebar-admin-group-header">
          <span>⚙ Admin Pages</span><span class="sidebar-group-arrow">▼</span>
        </div>
        <div class="sidebar-group-body" id="sidebar-admin-group-body">
          <button class="sidebar-link" data-view="drops">💎 Drops</button>
          ${App.user.isSuperAdmin ? `
          <button class="sidebar-link" data-view="inventory">🎒 Inventory</button>
          <button class="sidebar-link" data-view="drop-history">📜 Drop History</button>
          <button class="sidebar-link" data-view="payouts">📊 Payouts</button>
          <button class="sidebar-link" data-view="roster">👥 Roster</button>` : ''}
        </div>` : ''}
        <button class="sidebar-link" data-view="settings">⚙️ Settings</button>
      </div>
    </aside>`;

  const char = getActiveChar();
  const displayName = char?.ign || App.user.nickname || 'Member';
  document.getElementById('header-username').textContent  = displayName;
  document.getElementById('sidebar-username').textContent = displayName;
}

// ============================================================
//  NAV WIRING
// ============================================================
function _moveNavIndicator(view) {
  const indicator = document.getElementById('nav-indicator');
  if (!indicator) return;
  // Map view name to tab index (0-3)
  const tabMap = { home: 0, attendance: 1, schedule: 2 };
  const idx = tabMap[view] ?? null;
  if (idx === null) return; // sidebar views don't move the indicator
  indicator.style.left = (idx * 25) + '%';
}

function _initNav() {
  // Desktop vertical sidebar nav (replaces the old horizontal header nav).
  document.querySelectorAll('.dsb-link[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.dsb-link').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      showView(btn.dataset.view);
    });
  });
  document.getElementById('dsb-home-btn')?.addEventListener('click', () => {
    document.querySelectorAll('.dsb-link').forEach(b => b.classList.remove('active'));
    document.querySelector('.dsb-link[data-view="home"]')?.classList.add('active');
    showView('home');
  });
  document.getElementById('dsb-collapse-btn')?.addEventListener('click', _toggleDesktopSidebar);

  document.querySelectorAll('#mobile-nav .mob-nav-btn[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mob-nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      _moveNavIndicator(btn.dataset.view);
      showView(btn.dataset.view);
    });
  });
  document.getElementById('more-btn')?.addEventListener('click', _openSidebar);
  document.getElementById('sidebar-close')?.addEventListener('click', _closeSidebar);
  document.getElementById('sidebar-overlay')?.addEventListener('click', _closeSidebar);
  document.querySelectorAll('.sidebar-link[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      _closeSidebar();
      document.querySelectorAll('.mob-nav-btn').forEach(b => b.classList.remove('active'));
      showView(btn.dataset.view);
    });
  });

  // ── ADMIN PAGES — sidebar collapsible group ───────────────
  const sidebarGroupHeader = document.getElementById('sidebar-admin-group-header');
  const sidebarGroupBody   = document.getElementById('sidebar-admin-group-body');
  if (sidebarGroupHeader && sidebarGroupBody) {
    sidebarGroupHeader.addEventListener('click', () => {
      sidebarGroupHeader.classList.toggle('open');
      sidebarGroupBody.classList.toggle('open');
    });
  }

  document.getElementById('modal-overlay')?.addEventListener('click', e => {
    if (e.target.id === 'modal-overlay' && e.target.dataset.forceAck !== '1') closeModal();
  });

  // ── PULL-TO-REFRESH ───────────────────────────────────────
  // The whole page (#app) slides down with the finger, revealing a
  // fixed banner sitting behind it — rather than just a thin bar
  // growing on top of the content. #app now contains ONLY the header
  // and main-content (see _buildShell) — the persistent nav chrome
  // lives in the sibling #app-chrome — so this transform can no longer
  // drag the bottom navbar or the mobile drawer along with it.
  let _ptrStartY = 0, _ptrDelta = 0, _ptrActive = false, _ptrIndicator = null;
  // Raised threshold + added resistance (see RESISTANCE below) so a fast
  // scroll-up flick at the top of a long list needs a lot more sustained
  // finger travel to accidentally cross into "release to refresh" territory.
  const PTR_THRESHOLD = 110;  // px of (resisted) pull before release triggers a refresh
  const PTR_REVEAL_MAX = 140; // px the page is allowed to slide down
  const PTR_RESISTANCE = 0.4; // lower = more resistance = more raw finger travel needed
  const PTR_SNAP_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)'; // springy overshoot on snap-back

  function _getPtrIndicator() {
    if (!_ptrIndicator) {
      _ptrIndicator = document.createElement('div');
      _ptrIndicator.id = 'ptr-indicator';
      _ptrIndicator.style.cssText = `
        position:fixed;top:0;left:0;right:0;z-index:1;
        display:flex;align-items:center;justify-content:center;
        height:0;overflow:hidden;
        background:var(--bg-deep, #050505);
        pointer-events:none;
      `;
      _ptrIndicator.innerHTML = `<div style="display:flex;align-items:center;gap:8px;color:#5b9cf6;font-family:'Rajdhani',sans-serif;font-size:13px;font-weight:600;letter-spacing:.1em;opacity:0;transition:opacity .2s" id="ptr-inner">
        <div id="ptr-spinner" style="width:18px;height:18px;border:2px solid #1a3a6a;border-top-color:#5b9cf6;border-radius:50%;transition:transform .1s linear"></div>
        <span id="ptr-label">Pull to refresh</span>
      </div>`;
      document.body.appendChild(_ptrIndicator);
    }
    return _ptrIndicator;
  }

  // Exposed so applyTheme() (defined outside this closure) can drop the
  // indicator entirely on a theme switch. Rather than trying to force a
  // repaint of the existing fixed element — which iOS Safari can leave on
  // a stale compositor layer no matter what style/transform tricks you
  // throw at it — this just discards it, so the next pull-to-refresh
  // creates a brand-new node with the correct var(--bg-deep) baked in
  // from the start, guaranteed correct.
  window._resetPtrIndicatorForTheme = function() {
    if (_ptrIndicator) {
      _ptrIndicator.remove();
      _ptrIndicator = null;
    }
  };

  function _setPageSlide(px, animate) {
    const app = document.getElementById('app');
    if (!app) return;
    app.style.transition = animate ? `transform .35s ${PTR_SNAP_EASE}` : 'none';
    app.style.transform = px > 0 ? `translateY(${px}px)` : '';
  }

  document.addEventListener('touchstart', e => {
    const modalOpen = !document.getElementById('modal-overlay')?.classList.contains('hidden');
    if (modalOpen) return;
    // Also bail while the mobile drawer (or its overlay) is open — scrolling
    // the admin-pages dropdown inside it shouldn't be interpreted as a page
    // pull, even as a fallback if some other gesture starts it.
    const sidebarOpen = !document.getElementById('sidebar')?.classList.contains('hidden');
    if (sidebarOpen) return;
    const content = document.getElementById('main-content');
    if (!content) return;
    const atTop = content.scrollTop === 0 || window.scrollY === 0;
    if (!atTop) return;
    _ptrStartY = e.touches[0].clientY;
    _ptrActive = true;
    _ptrDelta = 0;
    _setPageSlide(0, false);
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!_ptrActive) return;
    _ptrDelta = Math.max(0, e.touches[0].clientY - _ptrStartY);
    if (_ptrDelta < 8) return;
    const ind = _getPtrIndicator();
    const h = Math.min(_ptrDelta * PTR_RESISTANCE, PTR_REVEAL_MAX);
    ind.style.height = h + 'px';
    _setPageSlide(h, false);
    const inner = document.getElementById('ptr-inner');
    const spinner = document.getElementById('ptr-spinner');
    const label = document.getElementById('ptr-label');
    if (inner) inner.style.opacity = Math.min(1, (_ptrDelta - 8) / 40);
    if (spinner) spinner.style.transform = `rotate(${_ptrDelta * 3}deg)`;
    const ready = h >= PTR_THRESHOLD;
    if (label) label.textContent = ready ? 'Release to refresh' : 'Pull to refresh';
    if (spinner) spinner.style.borderTopColor = ready ? '#7ab4ff' : '#5b9cf6';
  }, { passive: true });

  document.addEventListener('touchend', () => {
    if (!_ptrActive) return;
    _ptrActive = false;
    const ind = _getPtrIndicator();
    const shown = Math.min(_ptrDelta * PTR_RESISTANCE, PTR_REVEAL_MAX);
    if (shown >= PTR_THRESHOLD) {
      // Settle at a fixed "refreshing" position while the spinner spins.
      const settleH = 60;
      ind.style.height = settleH + 'px';
      _setPageSlide(settleH, true);
      const label = document.getElementById('ptr-label');
      const spinner = document.getElementById('ptr-spinner');
      if (label) label.textContent = 'Refreshing…';
      if (spinner) spinner.style.animation = 'spinner-spin 0.6s linear infinite';
      // Bust caches and re-render current view
      const active = document.querySelector('.view.active');
      const viewName = active?.id?.replace('view-', '');
      if (viewName) {
        Cache.bust(
          'get_leaderboard','get_my_attendance','get_my_payouts',
          'get_grouped_runs','get_inventory','get_payouts_page',
          'get_available_months','get_roster'
        );
        setTimeout(() => {
          showView(viewName);
          ind.style.height = '0';
          _setPageSlide(0, true);
          const inner = document.getElementById('ptr-inner');
          if (inner) inner.style.opacity = '0';
          if (spinner) spinner.style.animation = '';
        }, 600);
      } else {
        ind.style.height = '0';
        _setPageSlide(0, true);
      }
    } else {
      ind.style.height = '0';
      _setPageSlide(0, true);
      const inner = document.getElementById('ptr-inner');
      if (inner) inner.style.opacity = '0';
    }
    _ptrDelta = 0;
  }, { passive: true });
}

// ============================================================
//  CHAR SWITCHER
// ============================================================
function _renderCharSwitcher(id) {
  const el = document.getElementById(id); if (!el) return;
  const chars = App.user.characters || [];
  el.innerHTML = chars.length <= 1 ? '' :
    `<select class="char-select" onchange="switchChar(this.value)">
      ${chars.map(c => `<option value="${c.charId}"${c.charId === App.activeCharId ? ' selected' : ''}>${c.ign}</option>`).join('')}
    </select>`;
}

function getActiveChar() {
  if (!App.user?.characters?.length) return null;
  return App.user.characters.find(c => c.charId === App.activeCharId) || App.user.characters[0];
}

function switchChar(charId) {
  App.activeCharId = charId;
  _renderCharSwitcher('attendance-char-switcher');
  _renderCharSwitcher('splits-char-switcher');
  _renderCharSwitcher('att-history-char-switcher');
  const char = getActiveChar();
  const displayName = char?.ign || App.user.nickname || 'Member';
  document.getElementById('header-username').textContent  = displayName;
  document.getElementById('sidebar-username').textContent = displayName;
  const active = document.querySelector('.view.active');
  if (active) showView(active.id.replace('view-', ''));
}

// Native <select> elements size their box to the WIDEST option in the list,
// not the currently selected one — so with a longer-named alt character in
// the list, the dropdown arrow (positioned relative to the select's own box)
// ends up floating far past the shorter selected name. This measures the
// selected option's actual rendered text width and pins the select's width
// to just that, so the arrow always sits right next to the visible text.
function _sizeSelectToContent(selectEl) {
  if (!selectEl) return;
  const selectedText = selectEl.options[selectEl.selectedIndex]?.text || '';
  const cs = getComputedStyle(selectEl);
  const probe = document.createElement('span');
  probe.style.cssText = `position:absolute;left:-9999px;top:-9999px;white-space:nowrap;visibility:hidden;font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};letter-spacing:${cs.letterSpacing};`;
  probe.textContent = selectedText;
  document.body.appendChild(probe);
  const textWidth = probe.getBoundingClientRect().width;
  probe.remove();
  selectEl.style.width = Math.ceil(textWidth) + 24 + 'px'; // +24px reserves room for the arrow
}

// ============================================================
//  VIEW ROUTER
// ============================================================
// True only for approved ('active') members. Unregistered/pending
// accounts must never reach a real view, regardless of how showView()
// gets called (nav click, deep link, stale handler, console, etc).
function _isApproved() {
  return App.user?.status === 'active';
}

// ============================================================
//  ANDROID BACK BUTTON / HISTORY INTEGRATION
// ============================================================
// Installed as a standalone PWA, Android's system/gesture back button
// closes the app entirely the moment there's no browser history left to
// pop — and since this SPA never called pushState, that was true on
// literally every screen. Fix: treat view changes, an open modal, and
// the open mobile drawer as history "layers". Back pops the top layer
// (close modal → close drawer → previous view) instead of exiting.
// Back on the Home view with nothing else open still exits the app —
// that's normal Android behavior, same as any native app's root screen.
let _histView = 'home';

function _pushViewHistory(name) {
  history.pushState({ layer: 'view', view: name }, '');
}

window.addEventListener('popstate', (e) => {
  const state = e.state;

  // A forceAck modal (e.g. the duplicate-attendance block) must only be
  // dismissed via its own explicit button — swallow the back press and
  // restore the entry instead of letting it close the modal.
  const overlay = document.getElementById('modal-overlay');
  if (overlay && !overlay.classList.contains('hidden')) {
    if (overlay.dataset.forceAck === '1') {
      history.pushState(state, '');
      return;
    }
    closeModal();
    return;
  }
  if (!document.getElementById('sidebar')?.classList.contains('hidden')) {
    _closeSidebar();
    return;
  }

  const targetView = state?.view || 'home';
  showView(targetView, /* fromPopState */ true);
});

function showView(name, fromPopState) {
  if (!_isApproved()) { _showPending(); return; }
  // The app never touches the URL, so by default there's nothing on the
  // browser history stack for Android's back button to pop — the very
  // first back press exits the installed PWA outright, from anywhere.
  // Push one history entry per real view change (skip same-view calls
  // and calls we're already handling as a result of a back press) so
  // back steps to the previous view instead of leaving the app.
  if (!fromPopState && name !== _histView) _pushViewHistory(name);
  _histView = name;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-' + name)?.classList.add('active');
  document.querySelectorAll('.dsb-link').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  _moveNavIndicator(name);
  const map = {
    home:              renderHome,
    attendance:        renderAttendance,
    'my-splits':       renderMySplits,
    'my-attendance':   renderMyAttendanceHistory,
    leaderboard:       renderLeaderboard,
    rules:             renderRules,
    guide:             renderGuide,
    announcements:     renderAnnouncements,
    schedule:          renderSchedule,
    kos:               renderKos,
    war:               renderWar,
    drops:             renderDrops,
    inventory:         renderInventory,
    'drop-history':    renderDropHistory,
    payouts:           renderPayouts,
    roster:            renderRoster,
    settings:          renderSettings,
  };
  map[name]?.();
}

// ============================================================
//  PENDING
// ============================================================
function _showPending() {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-home').classList.add('active');
  document.getElementById('view-home').innerHTML = `
    <div style="position:fixed;top:calc(var(--safe-top, 0px) + .75rem);right:.9rem;z-index:50">
      <button class="btn btn-secondary btn-sm" onclick="window.signOut()">Sign out</button>
    </div>
    <div class="pending-screen">
      <div class="pending-icon">⏳</div>
      <div class="pending-title">Awaiting Approval</div>
      <p class="pending-text">
        Signed in as <strong style="color:var(--gold)">${App.email}</strong><br><br>
        Contact an Alliance Admin to get approved. Refresh once approved.
      </p>
    </div>`;
}

// ============================================================
//  HOME
// ============================================================
function renderHome() {
  const el   = document.getElementById('view-home');
  const char = getActiveChar();

  // Render immediately with skeleton stats
  el.innerHTML = _homeShell(char, null, [], []);
  _sizeSelectToContent(document.getElementById('home-char-select'));
  _refreshBellBadge();

  Promise.all([
    API.read('get_leaderboard'),
    API.read('get_my_attendance', { charId: char?.charId }),
    API.read('get_my_payouts',    { charId: char?.charId }),
    API.read('get_events'),
  ]).then(([lb, att, paysRes, events]) => {
    const rank       = lb?.findIndex(p => p.charId === char?.charId);
    const rankNum    = rank != null && rank >= 0 ? rank + 1 : null;
    const topPct     = rankNum && lb?.length ? ((rankNum / lb.length) * 100).toFixed(1) : null;
    const bossCount  = (att || []).length;
    const pays       = paysRes?.payouts || [];
    const totalGold  = pays.reduce((s, p) => s + (Number(p.goldShare)||0), 0);
    const charPoints = char?.points || 0;
    events = _setEvents(events, Date.now() - 12 * 3600000, Date.now() + 48 * 3600000).filter(e => !e.isStub);
    el.innerHTML = _homeShell(char, { rankNum, topPct, bossCount, totalGold, charPoints }, att || [], events);
    _sizeSelectToContent(document.getElementById('home-char-select'));
    _startHomeCountdownTicker();
  });
}

// Events happening in the next 24 hours (rolling window from now, not
// capped at local midnight) — scheduledAt is stored as UTC ISO and
// `new Date()` already converts it to local time for comparison/display,
// so no extra tz math is needed.
function _upcomingBossesToday(events) {
  const now = Date.now();
  const next24h = now + 24 * 60 * 60 * 1000;
  return (events || [])
    .filter(ev => {
      const t = new Date(ev.scheduledAt).getTime();
      return t >= now && t <= next24h;
    })
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))
    .slice(0, 6);
}

function _fmtCountdown(ms) {
  if (ms <= 0) return 'Spawning…';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// Ticks every second while the home view is showing, updating any
// [data-countdown] elements in place (no full re-render, so scroll
// position and everything else stays put). Self-clears once none of
// those elements remain (e.g. user navigated away from Home).
let _homeCountdownTimer = null;
function _startHomeCountdownTicker() {
  clearInterval(_homeCountdownTimer);
  _homeCountdownTimer = setInterval(() => {
    const nodes = document.querySelectorAll('[data-countdown]');
    if (!nodes.length) { clearInterval(_homeCountdownTimer); return; }
    const now = Date.now();
    nodes.forEach(node => {
      const target = Number(node.dataset.countdown);
      node.textContent = _fmtCountdown(target - now);
    });
  }, 1000);
}

function _homeShell(char, stats, att, events) {
  const rankNum     = stats?.rankNum;
  const topPct      = stats?.topPct;
  const bossCount   = stats?.bossCount ?? '—';
  const totalGold   = stats ? fmtGold(stats.totalGold) : '—';
  const charPoints  = stats?.charPoints ?? '—';
  const recent      = (att || []).slice(0, 10);
  const upcoming    = _upcomingBossesToday(events);

  const safeTop = `env(safe-area-inset-top, 0px)`;

  return `
  <div style="background:var(--bg-deep);min-height:100%;font-family:'Inter',sans-serif;padding-bottom:1rem;">

    <!-- HERO -->
    <div style="padding:calc(${safeTop} + 14px) 12px 0;">
      <div style="font-size:11px;font-weight:600;color:var(--gold-dim);letter-spacing:.16em;text-transform:uppercase;margin-bottom:6px;">WELCOME BACK</div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <div style="font-size:32px;font-weight:800;color:var(--text-primary);letter-spacing:-.5px;display:flex;align-items:center;gap:8px;flex:1">
          ${App.user.characters && App.user.characters.length > 1
            ? `<select id="home-char-select" onchange="switchChar(this.value)" style="background:transparent;border:none;outline:none;font-size:32px;font-weight:800;color:var(--text-primary);font-family:'Inter',sans-serif;cursor:pointer;padding:0;margin:0;-webkit-appearance:none;appearance:none;background-image:url('data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%226%22><path fill=%22%234a7ad4%22 d=%22M0 0l5 6 5-6z%22/></svg>');background-repeat:no-repeat;background-position:right 4px center;padding-right:20px;">${App.user.characters.map(c=>`<option value="${c.charId}" ${c.charId===App.activeCharId?'selected':''} style="background:var(--bg-deep);font-size:16px">${c.ign}</option>`).join('')}</select>`
            : `<span>${char?.ign || 'Adventurer'}</span>`}
        </div>
        <div id="home-bell" style="width:36px;height:36px;border-radius:10px;background:var(--bg-raised);border:1px solid var(--border-mid);display:flex;align-items:center;justify-content:center;flex-shrink:0;position:relative;cursor:pointer;" onclick="document.querySelectorAll('.mob-nav-btn,.sidebar-link').forEach(b=>b.classList.remove('active'));showView('announcements');">
          <span style="font-size:18px;">🔔</span>
          <span id="bell-badge" style="display:none;position:absolute;top:-4px;right:-4px;min-width:16px;height:16px;padding:0 3px;border-radius:99px;background:var(--danger,#EF4444);color:#fff;font-size:10px;font-weight:700;align-items:center;justify-content:center;line-height:16px;text-align:center;"></span>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;font-size:13px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--border);">
        <span style="color:var(--gold-dim);font-weight:700;">Lv.${char?.level||'—'}</span>
        <span style="color:var(--text-muted);">|</span>
        <span style="color:var(--text-secondary);">${char?.charClass ? `${_classEmoji(char.charClass)} ${char.charClass}` : '—'}</span>
        <span style="color:var(--text-muted);">|</span>
        <span style="display:flex;align-items:center;gap:4px;color:var(--text-secondary);">${char?.guild ? _guildIconHtml(char.guild) : '🛡'} ${char?.guild||char?.faction||'—'}</span>
      </div>
    </div>

    <!-- SUBMIT ATTENDANCE CTA -->
    <div style="margin:10px 12px 0;background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;padding:12px;display:flex;align-items:center;gap:12px;cursor:pointer;" onclick="showView('attendance');document.querySelectorAll('.mob-nav-btn').forEach(b=>{b.classList.toggle('active',b.dataset.view==='attendance')});_moveNavIndicator('attendance');">
      <div style="width:44px;height:44px;border-radius:10px;background:var(--bg-hover);border:1px solid var(--border-mid);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:22px;">📋</div>
      <div style="flex:1;">
        <div style="font-size:16px;font-weight:700;color:var(--text-primary);margin-bottom:2px;">Submit Attendance</div>
        <div style="font-size:12px;color:var(--text-muted);">Earn points for your alliance!</div>
      </div>
      <div style="width:28px;height:28px;border-radius:50%;background:var(--gold-glow);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
        <span style="color:var(--gold);font-size:15px;font-weight:700;">›</span>
      </div>
    </div>

    <!-- YOUR OVERVIEW -->
    <div style="padding:12px 12px 0;">
      <div style="font-size:15px;font-weight:700;color:var(--text-primary);margin-bottom:8px;">Your Overview</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:10px;padding:10px 8px;cursor:pointer;" onclick="showView('leaderboard')">
          <div style="font-size:16px;margin-bottom:5px;">⭐</div>
          <div style="font-size:8px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;line-height:1.2;">Total Points</div>
          <div style="font-size:15px;font-weight:800;color:var(--text-primary);line-height:1;word-break:break-all;">${charPoints === '—' ? '—' : fmtGold(charPoints)}</div>
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:10px;padding:10px 8px;cursor:pointer;" onclick="showView('my-splits')">
          <div style="font-size:16px;margin-bottom:5px;">💰</div>
          <div style="font-size:8px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;line-height:1.2;">Lifetime Gold</div>
          <div style="font-size:15px;font-weight:800;color:var(--text-primary);line-height:1;">${totalGold}</div>
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:10px;padding:10px 8px;cursor:pointer;" onclick="showView('leaderboard')">
          <div style="font-size:16px;margin-bottom:5px;">🏆</div>
          <div style="font-size:8px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;line-height:1.2;">Your Rank</div>
          <div style="font-size:15px;font-weight:800;color:var(--text-primary);line-height:1;">${rankNum ? '#'+rankNum : '—'}</div>
          ${topPct ? `<div style="font-size:9px;color:var(--gold-dim);margin-top:2px;">Top ${topPct}%</div>` : ''}
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:10px;padding:10px 8px;cursor:pointer;" onclick="showView('my-attendance')">
          <div style="font-size:16px;margin-bottom:5px;">📋</div>
          <div style="font-size:8px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:3px;line-height:1.2;">Attendance History</div>
          <div style="font-size:15px;font-weight:800;color:var(--text-primary);line-height:1;">${bossCount}</div>
        </div>
      </div>
    </div>

    <!-- UPCOMING BOSSES (later today, local time) -->
    <div style="padding:12px 12px 0;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="font-size:16px;font-weight:700;color:var(--text-primary);">Upcoming Bosses</div>
        <button onclick="showView('schedule')" style="background:none;border:none;color:var(--gold-dim);font-size:13px;font-weight:600;cursor:pointer;padding:0;">View All</button>
      </div>
      <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;overflow:hidden;">
        ${!upcoming.length
          ? `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">No more bosses spawning today.</div>`
          : upcoming.map((ev, i) => {
              const sprite = BOSS_SPRITES[ev.boss];
              const thumb = sprite
                ? `<img src="${sprite}" alt="${ev.boss}" style="width:100%;height:100%;object-fit:contain;border-radius:8px;" onerror="this.style.display='none'">`
                : `<span style="font-size:16px;">⚔️</span>`;
              const spawnMs = new Date(ev.scheduledAt).getTime();
              return `<div style="display:flex;align-items:center;gap:12px;padding:12px 14px;${i < upcoming.length-1 ? 'border-bottom:1px solid var(--border);' : ''}cursor:pointer;" onclick="openEventDetails('${ev.id}')">
                <div style="width:38px;height:38px;padding:5px;box-sizing:border-box;border-radius:10px;background:var(--bg-hover);border:1px solid var(--border-mid);flex-shrink:0;overflow:hidden;display:flex;align-items:center;justify-content:center;">${thumb}</div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:14px;font-weight:600;color:var(--text-primary);">${escHtml(ev.boss)}${_summonBadge(ev.summoned)}</div>
                  <div style="font-size:11px;color:var(--text-muted);">Spawns ${fmtTime(ev.scheduledAt)}</div>
                </div>
                <div style="font-size:13px;font-weight:700;color:var(--gold);flex-shrink:0;" data-countdown="${spawnMs}">${_fmtCountdown(spawnMs - Date.now())}</div>
              </div>`;
            }).join('')}
      </div>
    </div>

    <!-- QUICK ACTIONS -->
    <div style="padding:12px 12px 0;">
      <div style="font-size:16px;font-weight:700;color:var(--text-primary);margin-bottom:14px;">Quick Actions</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;">
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;padding:14px 8px;text-align:center;cursor:pointer;" onclick="showView('my-splits');document.querySelectorAll('.mob-nav-btn').forEach(b=>{b.classList.toggle('active',b.dataset.view==='my-splits')});_moveNavIndicator('my-splits');">
          <div style="font-size:24px;margin-bottom:8px;">💰</div>
          <div style="font-size:11px;font-weight:600;color:var(--text-secondary);line-height:1.3;">My Splits</div>
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;padding:14px 8px;text-align:center;cursor:pointer;" onclick="showView('leaderboard')">
          <div style="font-size:24px;margin-bottom:8px;">🏆</div>
          <div style="font-size:11px;font-weight:600;color:var(--text-secondary);line-height:1.3;">Leaderboard</div>
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;padding:14px 8px;text-align:center;cursor:pointer;" onclick="showView('kos')">
          <div style="font-size:24px;margin-bottom:8px;">☠️</div>
          <div style="font-size:11px;font-weight:600;color:var(--text-secondary);line-height:1.3;">KOS List</div>
        </div>
        <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;padding:14px 8px;text-align:center;cursor:pointer;" onclick="showView('guide')">
          <div style="font-size:24px;margin-bottom:8px;">📖</div>
          <div style="font-size:11px;font-weight:600;color:var(--text-secondary);line-height:1.3;">Guide</div>
        </div>
      </div>
    </div>

    <!-- RECENT ACTIVITY -->
    <div style="padding:12px 12px 0;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="font-size:16px;font-weight:700;color:var(--text-primary);">Recent Activity</div>
        <button onclick="showView('my-attendance')" style="background:none;border:none;color:var(--gold-dim);font-size:13px;font-weight:600;cursor:pointer;padding:0;">View All</button>
      </div>
      <div style="background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:14px;overflow:hidden;">
        ${!recent.length
          ? `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">No activity yet.</div>`
          : recent.map((a, i) => {
              const sprite = BOSS_SPRITES[a.boss];
              const thumb = sprite
                ? `<img src="${sprite}" alt="${a.boss}" style="width:100%;height:100%;object-fit:contain;border-radius:8px;" onerror="this.style.display='none'">`
                : `<span style="font-size:16px;">⚔️</span>`;
              const ago = _timeAgo(a.timestamp);
              return `<div style="display:flex;align-items:center;gap:12px;padding:12px 14px;${i < recent.length-1 ? 'border-bottom:1px solid var(--border);' : ''}">
                <div style="width:38px;height:38px;padding:5px;box-sizing:border-box;border-radius:10px;background:var(--bg-hover);border:1px solid var(--border-mid);flex-shrink:0;overflow:hidden;display:flex;align-items:center;justify-content:center;">${thumb}</div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:14px;font-weight:600;color:var(--text-primary);">${a.boss}</div>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);flex-shrink:0;">${ago}</div>
              </div>`;
            }).join('')}
      </div>
    </div>

  </div>`;
}

function _timeAgo(raw) {
  if (!raw) return '';
  const diff = Date.now() - new Date(raw).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.floor(h / 24) + 'd ago';
}

// ============================================================
//  ATTENDANCE  (no async loading — config is already in memory)
// ============================================================
function renderAttendance() {
  const el   = document.getElementById('view-attendance');
  const char = getActiveChar();
  const chars = App.user.characters || [];
  if (!char) {
    el.innerHTML = `<div class="pending-screen"><div class="pending-icon">⚠️</div><div class="pending-title">No Character</div><p class="pending-text">Ask an admin to set up your character.</p></div>`;
    return;
  }
  if (App.user.isRestricted) {
    el.innerHTML = `<div class="pending-screen"><div class="pending-icon">🚫</div><div class="pending-title">Attendance Restricted</div><p class="pending-text">Your account is currently restricted from submitting attendance.<br>Contact an admin if you believe this is a mistake.</p></div>`;
    return;
  }
  // Config is pre-loaded — this renders instantly, zero network calls
  el.innerHTML = `
    <div class="section-title">🗡 Log Attendance</div>
    <div class="card">
      <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:1.2rem;flex-wrap:wrap">
        <span style="color:var(--text-secondary);font-size:.9rem">Playing as</span>
        <div id="attendance-char-switcher"></div>
      </div>
      <div id="summon-section"></div>
      ${App.config.bossCategories.map(cat => {
        // For Raid Bosses, split into defined sub-rows
        if (cat.category === 'Raid Bosses') {
          const rows = [
            ['BIGMAMA', 'Ukpana', 'Barslaf'],
            ['Illust', 'Sephia', 'Aiyo', 'Darlene'],
            ['Caligo', 'Platanista'],
            ['Siege'],
          ];
          const bossMap = {};
          cat.bosses.forEach(b => { bossMap[b.name] = b; });
          return `
            <div class="boss-category-header">${cat.emoji} ${cat.category}</div>
            ${rows.map((row, rowIdx) => `
              <div class="boss-grid" style="margin-bottom:${rowIdx < rows.length - 1 ? '2rem' : '.5rem'}">${row.map(name => {
                const b = bossMap[name]; if (!b) return '';
                return `<label class="boss-check">
                  <input type="checkbox" value="${b.name}">
                  <span class="boss-check-icon">✓</span>
                  ${BOSS_SPRITES[b.name]
                    ? `<img src="${BOSS_SPRITES[b.name]}" class="boss-check-sprite" alt="${b.name}" onerror="this.style.display='none'">`
                    : `<span class="boss-check-emoji">${b.emoji}</span>`}
                  <span class="boss-check-info">
                    <span class="boss-check-name">${b.name}</span>
                    <span class="boss-check-pts">${b.points} pts</span>
                  </span>
                </label>`;
              }).join('')}</div>`).join('')}`;
        }
        // All other categories render normally
        return `
          <div class="boss-category-header">${cat.emoji} ${cat.category}</div>
          <div class="boss-grid">${cat.bosses.map(b => `
            <label class="boss-check">
              <input type="checkbox" value="${b.name}">
              <span class="boss-check-icon">✓</span>
              ${BOSS_SPRITES[b.name]
                ? `<img src="${BOSS_SPRITES[b.name]}" class="boss-check-sprite" alt="${b.name}" onerror="this.style.display='none'">`
                : `<span class="boss-check-emoji">${b.emoji}</span>`}
              <span class="boss-check-info">
                <span class="boss-check-name">${b.name}</span>
                <span class="boss-check-pts">${b.points} pts</span>
              </span>
            </label>`).join('')}
          </div>`;
      }).join('')}
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-top:.5rem">
        <div>
          <span id="sel-count" style="color:var(--text-secondary);font-size:.88rem">0 selected</span>
          <span id="sel-pts"   style="color:var(--gold);font-size:.88rem;margin-left:.75rem"></span>
        </div>
        <button class="btn btn-primary" id="submit-att-btn" onclick="openAttendanceConfirm()">⚔ Submit Attendance</button>
      </div>
    </div>`;

  // Render char switcher in attendance header
  _renderCharSwitcher('attendance-char-switcher');
  if (chars.length <= 1) {
    document.getElementById('attendance-char-switcher').innerHTML =
      `<strong style="color:var(--gold)">${char.ign}</strong>`;
  }

  document.querySelectorAll('.boss-check').forEach(label => {
    const cb = label.querySelector('input');
    cb.addEventListener('change', () => { label.classList.toggle('selected', cb.checked); _updateAttSummary(); });
  });
  _loadActiveSummons();
}

// Splits the ticked boxes into normal bosses (by name) and summoned events
// (by event id) — a summon is always picked explicitly, never matched by boss
// name, so a real spawn and a summon of the same boss can't be confused.
function _selectedAttendance() {
  const bosses = [], summons = [];
  document.querySelectorAll('.boss-check input:checked').forEach(cb => {
    if (cb.closest('.summon-check')) summons.push({ id: cb.value, boss: cb.dataset.boss, pts: Number(cb.dataset.pts) || 0 });
    else bosses.push(cb.value);
  });
  return { bosses, summons };
}

// Shows a "Summoned Bosses" block at the top of Attendance only while at
// least one summon's 1-hour window is open. Each summon is its own tickable
// card labelled with the time it was summoned, so two quick summons of the
// same boss are two clearly separate choices.
function _loadActiveSummons() {
  if (!document.getElementById('summon-section')) return;
  API.read('get_active_summons').then(list => {
    const sec = document.getElementById('summon-section');
    if (!sec || !Array.isArray(list) || !list.length) return;
    const now = Date.now();
    sec.innerHTML = `
      <div class="boss-category-header">✨ Summoned Bosses</div>
      <p style="font-size:.78rem;color:var(--text-muted);margin:-.25rem 0 .75rem;line-height:1.5">Attendance for a summon is open for 1 hour. Tick the exact summon you were at — if the same boss was summoned more than once, tick every one you took part in.</p>
      <div class="boss-grid" style="margin-bottom:1.75rem">${list.map(sm => {
        const minsLeft = Math.max(0, Math.ceil((new Date(sm.expiresAt).getTime() - now) / 60000));
        return `<label class="boss-check summon-check">
          <input type="checkbox" value="${escHtml(sm.id)}" data-boss="${escHtml(sm.boss)}" data-pts="${Number(sm.points) || 0}">
          <span class="boss-check-icon">✓</span>
          ${BOSS_SPRITES[sm.boss]
            ? `<img src="${BOSS_SPRITES[sm.boss]}" class="boss-check-sprite" alt="${escHtml(sm.boss)}" onerror="this.style.display='none'">`
            : `<span class="boss-check-emoji">${_bossEmoji(sm.boss)}</span>`}
          <span class="boss-check-info">
            <span class="boss-check-name">${escHtml(sm.boss)}</span>
            <span class="boss-check-pts">Summoned ${fmtTime(sm.scheduledAt)} · ${minsLeft}m left · ${Number(sm.points) ? '+' + Number(sm.points) + ' pts' : 'loot split only'}</span>
          </span>
        </label>`;
      }).join('')}</div>`;
    sec.querySelectorAll('.boss-check').forEach(label => {
      const cb = label.querySelector('input');
      cb.addEventListener('change', () => { label.classList.toggle('selected', cb.checked); _updateAttSummary(); });
    });
  }).catch(() => {});
}

function _updateAttSummary() {
  const _s = _selectedAttendance();
  const checked = [..._s.bosses, ..._s.summons];
  const bossMap = {}; App.config.bossCategories.forEach(c => c.bosses.forEach(b => { bossMap[b.name] = b.points; }));
  const pts = _s.bosses.reduce((s, b) => s + (bossMap[b]||0), 0) + _s.summons.reduce((s, x) => s + x.pts, 0);
  document.getElementById('sel-count').textContent = `${checked.length} selected`;
  document.getElementById('sel-pts').textContent   = checked.length > 0 ? `· +${pts} pts` : '';
}

function openAttendanceConfirm() {
  const _sel = _selectedAttendance();
  const selected = [..._sel.bosses, ..._sel.summons.map(x => `${x.boss} (Summoned)`)];
  if (!selected.length) { toast('Select at least one boss.', 'error'); return; }
  const char = getActiveChar();
  const bossMap = {}; App.config.bossCategories.forEach(c => c.bosses.forEach(b => { bossMap[b.name] = b.points; }));
  const totalPts = _sel.bosses.reduce((s, b) => s + (bossMap[b]||0), 0) + _sel.summons.reduce((s, x) => s + x.pts, 0);

  showModal(`
    <div class="modal-title">⚔ Confirm Attendance</div>
    <div style="background:var(--bg-raised);border:1px solid var(--border);border-radius:var(--radius);padding:.85rem 1rem;margin-bottom:1rem">
      <div style="font-size:.75rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-secondary);margin-bottom:.3rem">Submitting as</div>
      <div style="font-family:var(--font-display);color:var(--gold);font-size:1.1rem">${char.ign}</div>
    </div>
    <div style="margin-bottom:1rem">
      <div style="font-size:.75rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-secondary);margin-bottom:.5rem">Bosses Selected (${selected.length})</div>
      <div style="display:flex;flex-wrap:wrap;gap:.4rem">
        ${selected.map(b => `<span style="background:var(--gold-glow);border:1px solid var(--border-mid);color:var(--gold);border-radius:99px;padding:.25rem .75rem;font-size:.83rem">${b}</span>`).join('')}
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1.25rem">
      <span style="color:var(--text-secondary);font-size:.88rem">Points to earn</span>
      <span style="font-family:var(--font-display);color:var(--gold);font-size:1.2rem">+${totalPts}</span>
    </div>
    <p style="font-size:.75rem;color:var(--text-muted);text-align:center;margin-bottom:1rem;line-height:1.5">
      By confirming, you acknowledge that submitting false attendance is a violation of Alliance rules and you will be held responsible.
    </p>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" id="confirm-att-btn" onclick="submitAttendance()">✓ Confirm & Submit</button>
    </div>`);
}

function submitAttendance() {
  const _sel = _selectedAttendance();
  const selected = [..._sel.bosses, ..._sel.summons.map(x => `${x.boss} (Summoned)`)];
  if (!selected.length) { toast('Select at least one boss.', 'error'); return; }
  const char = getActiveChar();
  const btn  = document.getElementById('confirm-att-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Submitting…'; }

  API.write('submit_attendance', { charId: char.charId, bosses: _sel.bosses, summonedEventIds: _sel.summons.map(x => x.id) },
    ['get_my_attendance', 'get_leaderboard', 'get_grouped_runs', 'get_late_linked_attendance']
  ).then(res => {
    if (res.success) {
      closeModal();
      const c = App.user.characters.find(c => c.charId === char.charId);
      if (c) c.points = (c.points||0) + res.pointsEarned;
      _showConfirmation(selected, res.pointsEarned, res.ign, res.skippedMessage);
    } else {
      closeModal();
      _showBlockedModal(res.message || 'Error');
    }
  }).catch(() => { closeModal(); toast('Network error', 'error'); });
}

// Forced-read replacement for a toast when attendance submission is
// blocked (e.g. the same-boss-twice-in-one-window duplicate check) —
// centered, and can only be dismissed via the button below so the
// member actually reads why it didn't count.
function _showBlockedModal(message) {
  showModal(`
    <div class="modal-title">⚠️ Attendance Not Recorded</div>
    <p style="color:var(--text-secondary);font-size:.9rem;line-height:1.6;margin:.5rem 0 1.25rem">${escHtml(message)}</p>
    <div class="modal-actions">
      <button class="btn btn-primary" style="width:100%" onclick="closeModal()">OK, Got It</button>
    </div>`, { forceAck: true });
}

// ============================================================
//  CONFIRMATION
// ============================================================
function _showConfirmation(bosses, pts, ign, skippedMessage) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const el = document.getElementById('view-confirm'); el.classList.add('active');
  el.innerHTML = `
    <div class="confirm-screen">
      <div class="confirm-icon">✅</div>
      <div class="confirm-title">Attendance Logged!</div>
      <div class="confirm-subtitle">Great job, <strong style="color:var(--gold)">${ign}</strong>!</div>
      <div class="confirm-bosses">${bosses.map(b => `<span class="confirm-boss-tag">${b}</span>`).join('')}</div>
      <div class="confirm-points">+${pts}</div>
      <div class="confirm-points-label">Points Earned</div>
      ${skippedMessage ? `<p style="font-size:.8rem;color:#e6a842;text-align:center;max-width:340px;margin:0 auto 1rem;line-height:1.5">⚠ ${escHtml(skippedMessage)}</p>` : ''}
      <button class="btn btn-primary" style="margin-bottom:.75rem" onclick="_goToAttendance()">⚔ Log More Bosses</button>
      <button class="btn btn-secondary" onclick="showView('home')">🏠 Go to Home</button>
    </div>`;
  document.querySelectorAll('.mob-nav-btn,.dsb-link').forEach(b => b.classList.remove('active'));
}

function _goToAttendance() {
  document.querySelectorAll('.mob-nav-btn').forEach(b => { if(b.dataset.view==='attendance') b.classList.add('active'); else b.classList.remove('active'); });
  showView('attendance');
}

// ============================================================
//  MY SPLITS  (monthly, with dropdown)
// ============================================================
let _mySplitsMonth = null;

function renderMySplits() {
  const el    = document.getElementById('view-my-splits');
  const char  = getActiveChar();
  const chars = App.user.characters || [];
  if (!char) { el.innerHTML = `<div class="empty-state"><span class="empty-state-icon">💰</span>No character found.</div>`; return; }

  el.innerHTML = `
    <div class="section-title">💰 My Splits</div>
    <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:1rem;flex-wrap:wrap">
      <span style="color:var(--text-secondary);font-size:.85rem">Showing splits for</span>
      <div id="splits-char-switcher"></div>
    </div>
    ${Skeleton.spinner()}`;

  _renderCharSwitcher('splits-char-switcher');
  if (chars.length <= 1) {
    document.getElementById('splits-char-switcher').innerHTML =
      `<strong style="color:var(--gold)">${char.ign}</strong>`;
  }

  API.read('get_my_payouts', { charId: char.charId }).then(res => {
    const pays = res?.payouts || [];
    const paidByMonth = res?.paidByMonth || {};

    // Build list of months from payout data
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
    const monthSet = new Set(pays.map(p => p.month).filter(Boolean));
    monthSet.add(currentMonth);
    const months = [...monthSet].sort().reverse();

    if (!_mySplitsMonth || !months.includes(_mySplitsMonth)) _mySplitsMonth = months[0];

    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1rem">
        <div class="section-title" style="margin-bottom:0">💰 My Splits</div>
        <select class="month-select" id="my-splits-month-select" onchange="switchMySplitsMonth(this.value)">
          ${months.map(m => `<option value="${m}"${m===_mySplitsMonth?' selected':''}>${fmtMonth(m)}${m===currentMonth?' (Ongoing)':''}</option>`).join('')}
        </select>
      </div>
      <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:1rem;flex-wrap:wrap">
        <span style="color:var(--text-secondary);font-size:.85rem">Showing splits for</span>
        <div id="splits-char-switcher"></div>
      </div>
      <div id="my-splits-content">${Skeleton.cards('', 3)}</div>`;

    _renderCharSwitcher('splits-char-switcher');
    if (chars.length <= 1) {
      document.getElementById('splits-char-switcher').innerHTML =
        `<strong style="color:var(--gold)">${char.ign}</strong>`;
    }

    _loadMySplitsMonth(pays, paidByMonth, _mySplitsMonth);
  });
}

function switchMySplitsMonth(month) {
  _mySplitsMonth = month;
  const char = getActiveChar();
  if (!char) return;
  API.read('get_my_payouts', { charId: char.charId }).then(res => {
    _loadMySplitsMonth(res?.payouts || [], res?.paidByMonth || {}, month);
  });
}

function _loadMySplitsMonth(allPays, paidByMonth, month) {
  const el = document.getElementById('my-splits-content');
  if (!el) return;

  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  const isOngoing = month === currentMonth;

  const pays = allPays.filter(p => p.month === month);
  const totalGold = pays.reduce((s, p) => s + (Number(p.goldShare)||0), 0);
  const itemsSold = pays.length;

  let statusLabel, statusColor;
  if (isOngoing) {
    statusLabel = 'Ongoing'; statusColor = '#e0b400';
  } else if (paidByMonth[month] === 'Paid') {
    statusLabel = 'Claimed'; statusColor = 'var(--success, #4caf50)';
  } else {
    statusLabel = 'Unclaimed'; statusColor = 'var(--danger)';
  }

  el.innerHTML = `
    <div class="stats-row">
      <div class="stat-chip">
        <div class="stat-chip-label">Total Gold</div>
        <div class="stat-chip-value">${fmtGold(totalGold)}</div>
      </div>
      <div class="stat-chip">
        <div class="stat-chip-label">Items Sold</div>
        <div class="stat-chip-value">${itemsSold}</div>
      </div>
      <div class="stat-chip">
        <div class="stat-chip-label">Status</div>
        <div class="stat-chip-value" style="font-size:1rem;color:${statusColor}">${statusLabel}</div>
      </div>
    </div>
    <div class="section-title" style="font-size:.95rem">Gold Payout Table</div>
    <div class="table-scroll">
      ${!pays.length
        ? `<div class="empty-state"><span class="empty-state-icon">💰</span>No splits for ${fmtMonth(month)}.</div>`
        : `<table class="data-table">
            <thead><tr><th>Item Name</th><th>Split</th><th>Date Sold</th><th style="font-size:.75rem;color:var(--text-muted)">Sale ID</th></tr></thead>
            <tbody>${pays.map(p=>`<tr>
              <td>${p.itemName||'—'}</td>
              <td><span class="gold-amount">${fmtGold(p.goldShare)}</span></td>
              <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(p.createdAt)}</td>
              <td style="font-size:.72rem;color:var(--text-muted)">${p.saleId||p.payoutId}</td>
            </tr>`).join('')}</tbody>
          </table>`}
    </div>`;
}

// ============================================================
//  MY ATTENDANCE HISTORY  (separate page)
//  Admins additionally get an "All Members" option in the
//  "Showing history for" dropdown, which pulls the full alliance
//  attendance log via get_all_attendance instead of just their
//  own character(s).
// ============================================================
// Page-local selection state — kept separate from App.activeCharId so
// picking "All" here never affects which character is active elsewhere
// in the app (e.g. the Attendance submission page).
window._attHistorySelection = null; // null = default to active char; 'all' = alliance-wide

function _attHistorySelectOptions() {
  const chars = App.user.characters || [];
  const current = window._attHistorySelection || getActiveChar()?.charId || '';
  const charOptions = chars.map(c =>
    `<option value="${c.charId}" ${c.charId === current ? 'selected' : ''}>${escHtml(c.ign)}</option>`).join('');
  const allOption = App.user.isAdmin
    ? `<option value="all" ${current === 'all' ? 'selected' : ''}>— All Members (Alliance) —</option>`
    : '';
  return `<select class="char-select" id="att-history-select" onchange="_onAttHistorySelectChange(this.value)">${charOptions}${allOption}</select>`;
}

function _onAttHistorySelectChange(value) {
  window._attHistorySelection = value;
  if (value === 'all') {
    // "All Members" is page-local — doesn't touch the app-wide active character
    renderMyAttendanceHistory();
  } else {
    // A real character was picked — keep this in sync with the rest of the
    // app's shared "active character" concept (header, other pages, etc.)
    switchChar(value);
  }
}

// Sorts attendance rows by `key` ('ign' or 'boss'), direction `dir`
// (1 = A→Z, -1 = Z→A). When key is null (default view), or as a
// tiebreaker whenever two rows share the same key, rows fall back to
// timestamp — always latest → oldest, regardless of `dir`.
function _sortAttendanceRows(rows, key, dir) {
  return [...rows].sort((a, b) => {
    if (key) {
      const av = String(a[key] || '').toLowerCase();
      const bv = String(b[key] || '').toLowerCase();
      if (av < bv) return -1 * dir;
      if (av > bv) return  1 * dir;
    }
    return new Date(b.timestamp) - new Date(a.timestamp);
  });
}

function _attHistorySortArrow(col) {
  const s = window._attHistorySort || { key: null, dir: 1 };
  if (s.key !== col) return '';
  return ` <span style="font-size:.7em">${s.dir === 1 ? '▲' : '▼'}</span>`;
}

function _onAttHistorySortClick(col) {
  const s = window._attHistorySort || { key: null, dir: 1 };
  window._attHistorySort = (s.key === col) ? { key: col, dir: -s.dir } : { key: col, dir: 1 };
  _renderAttHistoryTable();
}

// Rebuilds just the table (thead+tbody) from the already-fetched rows
// using the current sort state — no re-fetch needed on header click.
function _renderAttHistoryTable() {
  const wrap = document.getElementById('att-history-table-wrap');
  if (!wrap) return;
  const att = window._attHistoryRows || [];
  const showingAll = window._attHistoryShowingAll;
  const s = window._attHistorySort || { key: null, dir: 1 };
  const sorted = _sortAttendanceRows(att, s.key, s.dir);

  wrap.innerHTML = !att.length
    ? `<div class="empty-state"><span class="empty-state-icon">🗡</span>No attendance recorded yet.</div>`
    : showingAll
    ? `<table class="data-table">
        <thead><tr>
          <th class="sortable-th" onclick="_onAttHistorySortClick('ign')">Member${_attHistorySortArrow('ign')}</th>
          <th class="sortable-th" onclick="_onAttHistorySortClick('boss')">Boss${_attHistorySortArrow('boss')}</th>
          <th>Points</th><th>Timestamp</th><th>Run</th>
          ${(App.user.isAdmin && App.user.isDropsHandler) ? '<th></th>' : ''}
        </tr></thead>
        <tbody>${sorted.map(a=>`<tr>
          <td>${escHtml(a.ign || '—')}</td>
          <td>${escHtml(a.boss)}${_summonBadge(a.summoned)}</td>
          <td style="color:var(--gold)">+${a.points}</td>
          <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(a.timestamp)} ${fmtTime(a.timestamp)}</td>
          <td style="font-size:.78rem;color:${a.runId ? 'var(--text-secondary)' : 'var(--danger)'}">${a.runId ? 'Linked' : 'Unconfirmed'}</td>
          ${(App.user.isAdmin && App.user.isDropsHandler) ? `<td><button class="btn btn-sm btn-danger" style="padding:.15rem .5rem" title="Delete this submission (also removes the points it earned)" onclick="deleteAttHistoryRow('${a.id}')">🗑</button></td>` : ''}
        </tr>`).join('')}</tbody>
      </table>`
    : `<table class="data-table">
        <thead><tr>
          <th class="sortable-th" onclick="_onAttHistorySortClick('boss')">Boss${_attHistorySortArrow('boss')}</th>
          <th>Points</th><th>Timestamp</th>
        </tr></thead>
        <tbody>${sorted.map(a=>`<tr>
          <td>${escHtml(a.boss)}${_summonBadge(a.summoned)}</td>
          <td style="color:var(--gold)">+${a.points}</td>
          <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(a.timestamp)} ${fmtTime(a.timestamp)}</td>
        </tr>`).join('')}</tbody>
      </table>`;
}

function renderMyAttendanceHistory() {
  const el    = document.getElementById('view-my-attendance');
  const char  = getActiveChar();
  const chars = App.user.characters || [];
  if (!char && !App.user.isAdmin) { el.innerHTML = `<div class="empty-state"><span class="empty-state-icon">📋</span>No character found.</div>`; return; }

  const selection = window._attHistorySelection || char?.charId || (App.user.isAdmin ? 'all' : '');
  const showingAll = selection === 'all';

  const headerBlock = `
    <div class="section-title">📋 ${showingAll ? 'Alliance Attendance History' : 'My Attendance History'}</div>
    <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:1rem;flex-wrap:wrap">
      <span style="color:var(--text-secondary);font-size:.85rem">Showing history for</span>
      <div id="att-history-char-switcher">${(chars.length > 1 || App.user.isAdmin) ? _attHistorySelectOptions() : ''}</div>
      ${(chars.length <= 1 && !App.user.isAdmin) ? `<strong style="color:var(--gold)">${escHtml(char.ign)}</strong>` : ''}
    </div>`;

  el.innerHTML = `${headerBlock}${Skeleton.table('', showingAll ? [22, 28, 15, 35] : [40, 15, 30], 6)}`;

  const fetchPromise = showingAll
    ? API.read('get_all_attendance')
    : API.read('get_my_attendance', { charId: selection });

  fetchPromise.then(att => {
    att = att || [];
    window._attHistoryRows       = att;
    window._attHistoryShowingAll = showingAll;
    window._attHistorySort       = { key: null, dir: 1 }; // reset sort on every fresh fetch
    const totalPoints = att.reduce((s, a) => s + (Number(a.points) || 0), 0).toLocaleString();

    el.innerHTML = `
      ${headerBlock}
      <div class="stats-row" style="margin-bottom:1rem">
        <div class="stat-chip"><div class="stat-chip-label">${showingAll ? 'Total Submissions' : 'Total Bosses'}</div><div class="stat-chip-value">${att.length}</div></div>
        <div class="stat-chip"><div class="stat-chip-label">Total Points</div><div class="stat-chip-value">${totalPoints}</div></div>
      </div>
      <div class="table-scroll" id="att-history-table-wrap"></div>`;
    _renderAttHistoryTable();
  });
}

// ============================================================
//  DELETE ATTENDANCE SUBMISSION  (Attendance History — admin)
// ============================================================
// Attendance History used to also have a "Fix" tool here (boss
// correction + manual run assignment). With event-anchored grouping,
// mis-grouping shouldn't really happen anymore, so this page is now
// delete-only — reassigning a submission to a different run lives on
// the Drops page instead (see openReassignSubmission), closer to where
// an admin would actually notice something needs fixing.
function deleteAttHistoryRow(attId) {
  if (!confirm('Permanently delete this attendance entry? This also removes the points it earned, and — if part of a confirmed run — removes them from that run\'s gold split.')) return;
  API.write('delete_attendance', { id: attId },
    ['get_roster', 'get_grouped_runs', 'get_leaderboard', 'get_my_attendance', 'get_char_attendance', 'get_all_attendance', 'get_inventory']
  ).then(res => {
    if (res.success) {
      toast(
        res.alreadySold
          ? 'Deleted. Note: an item from this run already sold — that payout wasn\'t automatically re-split.'
          : 'Attendance entry deleted.',
        res.alreadySold ? 'warn' : 'success'
      );
      renderMyAttendanceHistory();
    } else {
      toast(res.error || 'Error', 'error');
    }
  }).catch(() => toast('Network error', 'error'));
}

// ============================================================
//  ROLES
// ============================================================
// Maps App.user's role flags to a display label + badge CSS class,
// used anywhere a role badge is shown (header, sidebar, announcements).
function _roleInfo(user) {
  user = user || App.user || {};
  if (user.isSuperAdmin)   return { label: 'Super Admin',   cls: 'super-admin' };
  if (user.isDropsHandler) return { label: 'Drops Handler', cls: 'drops-handler' };
  if (user.isAdmin)        return { label: 'Admin',         cls: 'admin' };
  if (user.isPkOfficer)    return { label: 'PK Officer',    cls: 'pk-officer' };
  if (user.isRestricted)   return { label: 'Restricted',    cls: 'restricted' };
  return { label: 'Member', cls: '' };
}

const ROLE_LABELS = {
  super_admin:   'Super Admin',
  drops_handler: 'Drops Handler',
  admin:         'Admin',
  pk_officer:    'PK Officer',
  restricted:    'Restricted',
};

// ============================================================
//  LEADERBOARD  (standalone page)
// ============================================================
// Sword=Warrior, Bow=Ranger, Staff=Magician, Boxing glove=Breaker.
function _classEmoji(cls) {
  const map = { Warrior: '🗡️', Ranger: '🏹', Magician: '🪄', Breaker: '🥊' };
  return map[cls] || '';
}

let _lbFilter = 'all'; // 'all' or one of CLASS_OPTIONS

function renderLeaderboard() {
  const el = document.getElementById('view-leaderboard');
  el.innerHTML = `<div class="section-title">🏆 Leaderboard</div><div class="card" style="padding:0;overflow:hidden">${Skeleton.leaderboard()}</div>`;
  _lbFilter = 'all';

  API.read('get_leaderboard').then(lb => {
    window._lbFull = lb || [];
    _renderLeaderboardView();
  });
}

// Re-ranks within whatever the current filter is (1st Warrior, 1st Ranger,
// etc. instead of just their overall rank), then redraws — cached data,
// no refetch on filter change.
function _renderLeaderboardView() {
  const el = document.getElementById('view-leaderboard');
  if (!el) return;
  const lb = window._lbFull || [];
  const filtered = _lbFilter === 'all' ? lb : lb.filter(p => (p.charClass||'').toLowerCase() === _lbFilter.toLowerCase());
  const ranked = [...filtered].sort((a,b) => b.points - a.points).map((p,i) => ({ ...p, rank: i+1 }));

  el.innerHTML = `
    <div class="section-title" style="display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap">
      <span>🏆 Leaderboard</span>
      ${App.user.isAdmin ? `<button class="btn btn-secondary" style="font-size:.78rem;padding:.4rem .7rem" onclick="openPointsSearcher()">🔍 Points Searcher</button>` : ''}
    </div>
    <div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.75rem">
      <button type="button" class="btn btn-sm ${_lbFilter==='all'?'btn-primary':'btn-secondary'}" onclick="_lbSetFilter('all')">All</button>
      ${CLASS_OPTIONS.map(cls => `<button type="button" class="btn btn-sm ${_lbFilter===cls?'btn-primary':'btn-secondary'}" onclick="_lbSetFilter('${cls}')">${_classEmoji(cls)} ${cls}</button>`).join('')}
    </div>
    <div class="card" style="padding:0;overflow:hidden">
      ${!ranked.length
        ? `<div class="empty-state"><span class="empty-state-icon">🏆</span>No points yet.</div>`
        : ranked.map(p => `<div class="leaderboard-row" style="cursor:pointer" onclick="openCharProfile('${p.charId}')">
            <span class="lb-rank ${p.rank===1?'top1':p.rank===2?'top2':p.rank===3?'top3':''}">${p.rank===1?'🥇':p.rank===2?'🥈':p.rank===3?'🥉':p.rank}</span>
            <div style="flex:1;min-width:0"><div class="lb-name">${p.ign}</div><div class="lb-class">${_classEmoji(p.charClass)} ${p.charClass||''}</div></div>
            <div class="lb-points">${p.points.toLocaleString()} <span style="font-size:.7em;color:var(--gold-dim)">PTS</span></div>
          </div>`).join('')}
    </div>`;
}

function _lbSetFilter(cls) {
  _lbFilter = cls;
  _renderLeaderboardView();
}

// ============================================================
//  CHARACTER PROFILE POPUP (leaderboard — click any character)
// ============================================================
function openCharProfile(charId) {
  showModal(`
    <div class="modal-title">🪪 Character Profile</div>
    <div id="char-profile-body">${Skeleton.spinner()}</div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`);

  API.read('get_char_profile', { charId }).then(p => {
    const box = document.getElementById('char-profile-body');
    if (!box) return; // modal closed before response landed
    if (p.error) { box.innerHTML = `<div class="empty-state"><span class="empty-state-icon">⚠️</span>${escHtml(p.error)}</div>`; return; }

    box.innerHTML = `
      <div style="display:flex;align-items:center;gap:.75rem;margin-bottom:1rem">
        <span style="font-size:1.8rem">${_classEmoji(p.charClass)}</span>
        <div>
          <div style="font-family:var(--font-display);font-size:1.2rem;color:var(--gold)">${escHtml(p.ign)}</div>
          <div style="font-size:.82rem;color:var(--text-secondary)">${escHtml(p.charClass||'—')} · ${escHtml(p.guild||'—')} · Lvl ${escHtml(String(p.level||'—'))}</div>
        </div>
      </div>
      <div style="display:flex;gap:.75rem;flex-wrap:wrap;margin-bottom:1.25rem">
        <div class="stat-chip" style="flex:1;min-width:120px">
          <div class="stat-chip-label">Current Points</div>
          <div class="stat-chip-value">${p.points.toLocaleString()}</div>
        </div>
        <div class="stat-chip" style="flex:1;min-width:120px">
          <div class="stat-chip-label">Lifetime Points</div>
          <div class="stat-chip-value">${p.lifetimePoints.toLocaleString()}</div>
        </div>
      </div>
      <div id="char-profile-war"></div>
      <div style="font-size:.8rem;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--text-secondary);margin-bottom:.5rem">Point Deductions</div>
      ${!p.deductions.length
        ? `<div class="empty-state" style="padding:1rem"><span class="empty-state-icon">✅</span>No deductions on record.</div>`
        : `<div class="table-scroll" style="max-height:220px;overflow-y:auto">
            <table class="data-table">
              <thead><tr><th>Item</th><th>Points</th><th>Date</th></tr></thead>
              <tbody>${p.deductions.map(d => `
                <tr>
                  <td>${escHtml(d.itemName||'—')}</td>
                  <td style="color:var(--danger)">−${d.amount}</td>
                  <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(d.createdAt)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>`}`;
    _warAppendProfile(charId);
  }).catch(() => {
    const box = document.getElementById('char-profile-body');
    if (box) box.innerHTML = `<div class="empty-state"><span class="empty-state-icon">⚠️</span>Network error.</div>`;
  });
}

// ============================================================
//  POINTS SEARCHER (admin-only) — leaderboard page
//  Lets an admin look up the point totals for an arbitrary set of
//  IGNs directly, without scrolling/filtering the public leaderboard.
//  Data source is get_roster (already admin-gated, already returns
//  every character with its points) flattened into one ign list.
// ============================================================
let _psChars = [];      // flat [{ign, points, charClass, level}] from get_roster
let _psRows = 0;        // number of input rows rendered so far (ids)
let _psSelected = {};   // rowId -> { ign, points, charClass } chosen for that row

function openPointsSearcher() {
  _psRows = 0;
  _psSelected = {};
  showModal(`
    <div class="modal-title" style="display:flex;align-items:center;justify-content:space-between;gap:.5rem">
      <span>🔍 Points Searcher</span>
      <button class="modal-x-close" onclick="closeModal()" title="Close" aria-label="Close">✕</button>
    </div>
    <div id="ps-input-section">
      <div id="ps-rows"></div>
      <button class="btn btn-secondary" style="font-size:.8rem;margin-top:.4rem" onclick="_psAddRow()">+ Add IGN</button>
    </div>
    <div class="modal-actions" style="margin-top:.75rem">
      <button class="btn btn-secondary" onclick="closeModal()">Close</button>
      <button class="btn btn-primary" onclick="_psRunSearch()">🔍 Search</button>
    </div>
    <div style="margin-top:1rem">
      <div class="form-label" style="margin-bottom:.4rem">Result</div>
      <div id="ps-result"><div class="empty-state" style="padding:1rem"><span class="empty-state-icon">🔍</span>Add IGNs above and hit Search.</div></div>
    </div>`);

  _psAddRow();
  API.read('get_roster').then(roster => {
    _psChars = [];
    (roster || []).forEach(member => (member.characters || []).forEach(c => {
      if (c.ign) _psChars.push({ ign: c.ign, points: Number(c.points) || 0, charClass: c.charClass || '', level: c.level || '' });
    }));
  }).catch(() => toast('Could not load character list', 'error'));
}

function _psAddRow() {
  const id = 'ps-row-' + (_psRows++);
  const wrap = document.getElementById('ps-rows');
  const row = document.createElement('div');
  row.id = id;
  row.style.cssText = 'position:relative;display:flex;gap:.4rem;align-items:center;margin-bottom:.5rem';
  row.innerHTML = `
    <input type="text" class="form-input" placeholder="Type an IGN…" autocomplete="off"
      oninput="_psOnType('${id}', this.value)" style="flex:1">
    <button class="btn btn-secondary" style="padding:.4rem .6rem" onclick="_psRemoveRow('${id}')" title="Remove">✕</button>
    <div id="${id}-suggest" class="ps-suggest hidden"></div>`;
  wrap.appendChild(row);
}

function _psRemoveRow(id) {
  delete _psSelected[id];
  document.getElementById(id)?.remove();
}

function _psOnType(id, val) {
  delete _psSelected[id]; // typing invalidates a previous selection for this row
  const box = document.getElementById(`${id}-suggest`);
  if (!box) return;
  const q = val.trim().toLowerCase();
  if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const matches = _rankIgnMatches(_psChars, q, 8);
  if (!matches.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.innerHTML = matches.map(c =>
    `<div class="ps-suggest-item" onclick='_psSelect("${id}", ${JSON.stringify(c).replace(/'/g, "&#39;")})'>${escHtml(c.ign)} <span style="color:var(--text-muted);font-size:.78em">${c.level ? 'Lv' + escHtml(String(c.level)) + ' · ' : ''}${_classEmoji(c.charClass)} ${escHtml(c.charClass||'')}</span></div>`
  ).join('');
  box.classList.remove('hidden');
}

function _psSelect(id, char) {
  _psSelected[id] = char;
  const row = document.getElementById(id);
  if (row) row.querySelector('input').value = char.ign;
  const box = document.getElementById(`${id}-suggest`);
  if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
}

function _psRunSearch() {
  const results = Object.values(_psSelected);
  const box = document.getElementById('ps-result');
  if (!results.length) {
    box.innerHTML = `<div class="empty-state" style="padding:1rem"><span class="empty-state-icon">🔍</span>Select at least one IGN from the suggestions first.</div>`;
    return;
  }
  const sorted = [...results].sort((a, b) => b.points - a.points);
  box.innerHTML = `<div class="card" style="padding:0;overflow:hidden">
    ${sorted.map((c, i) => `<div class="leaderboard-row">
      <span class="lb-rank">${i + 1}</span>
      <div style="flex:1;min-width:0"><div class="lb-name">${escHtml(c.ign)}</div><div class="lb-class">${c.level ? 'Lv' + escHtml(String(c.level)) + ' · ' : ''}${_classEmoji(c.charClass)} ${escHtml(c.charClass||'')}</div></div>
      <div class="lb-points">${c.points.toLocaleString()} <span style="font-size:.7em;color:var(--gold-dim)">PTS</span></div>
    </div>`).join('')}
  </div>`;
}

// ============================================================
//  RULES  (blank for now — fill in later)
// ============================================================
function renderRules() {
  const el = document.getElementById('view-rules');
  el.innerHTML = `
    <div class="section-title">📜 Alliance Rules</div>
    <div class="card">
      <div class="empty-state">
        <span class="empty-state-icon">📜</span>
        Rules coming soon.
      </div>
    </div>`;
}

function renderGuide() {
  const el = document.getElementById('view-guide');
  el.innerHTML = `
    <div class="section-title">📖 App & Alliance Guide</div>

    <div class="card">
      <div class="card-title" style="margin-bottom:.6rem">Attendance & Splits</div>
      <p style="font-size:.9rem;line-height:1.65;color:var(--text-secondary);margin-bottom:.9rem">
        The Kanos Alliance app is now the main hub for attendance and splits. As you attend raid bosses in game,
        when the boss run or mini is dead/over, open the app and submit attendance for the bosses/minis you
        attended under the character you attended with. To the person who loots the mini/boss — make sure to
        still post loot in boss chat.
      </p>
      <p style="font-size:.9rem;line-height:1.65;color:var(--text-secondary)">
        Splits will be calculated instantly upon sale of an item. When the item is sold, your split from that
        item will be logged into your <strong style="color:var(--text-primary)">My Splits</strong> page. These
        splits will become claimable when the month ends, when the status changes from
        <span class="status status-pending" style="display:inline-block">ongoing</span> to
        <span class="status status-confirmed" style="display:inline-block">unclaimed</span>.
      </p>
      <ul style="font-size:.85rem;color:var(--text-secondary);line-height:1.7;margin:.75rem 0 0 1.1rem">
        <li><strong style="color:var(--text-primary)">Ongoing</strong> — month still pending</li>
        <li><strong style="color:var(--text-primary)">Unclaimed</strong> — claimable</li>
      </ul>
    </div>

    <div class="card">
      <div class="card-title" style="margin-bottom:.6rem">What's Next</div>
      <p style="font-size:.9rem;line-height:1.65;color:var(--text-secondary)">
        There are additional functions with announcements and schedules and more to come. These are in
        development and may be used in the future.
      </p>
    </div>

    <div class="card" style="border-color:var(--danger)">
      <div class="card-title" style="margin-bottom:.6rem;color:var(--danger)">⏱ Attendance Rules</div>
      <p style="font-size:.9rem;line-height:1.65;color:var(--text-secondary);margin-bottom:.75rem">
        When a boss dies, you will have up to <strong style="color:var(--text-primary)">exactly 4 hours</strong>
        from the second it is dead to submit attendance for that boss. After the 4 hour window, late submissions
        will be registered as late, will not count, and late submissions will not be tolerated. Too many late
        submissions will lead to temporary removal from attendance.
      </p>
      <p style="font-size:.9rem;line-height:1.65;color:var(--text-secondary)">
        After the 4 hour window has passed, that boss is closed and attendance cannot be added — even by admins.
        Make sure to submit your attendance on time.
      </p>
    </div>`;
}

// ============================================================
//  PUSH NOTIFICATIONS
//  Browser permission + subscription are requested lazily, the first
//  time a member turns any notification category on — not on every
//  app load — so we're not nagging everyone with a permission prompt
//  before they've opted into anything.
// ============================================================
async function _ensurePushSubscribed(silent = false) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (!silent) toast('Push notifications aren\'t supported in this browser.', 'error');
    return false;
  }
  if (VAPID_PUBLIC_KEY === 'REPLACE_WITH_YOUR_VAPID_PUBLIC_KEY') {
    if (!silent) toast('Push notifications aren\'t set up yet — ask an admin to finish setup.', 'error');
    return false;
  }
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    if (!silent) toast('Notifications are blocked for this site in your browser settings.', 'error');
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: _urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    await API.write('save_push_subscription', { subscription: sub.toJSON() });
    return true;
  } catch (e) {
    if (!silent) toast('Could not enable push notifications.', 'error');
    return false;
  }
}

// Every notification preference defaults to ON (opt-out), but Web Push
// can never be silently acquired — it always needs one real permission
// prompt + subscribe call. Without this, prefs said "on" while
// push_subscriptions stayed empty for everyone, so notify_tick had no
// endpoints to push to no matter what the toggles showed. This runs
// once per device, right after a member's first successful load, to
// make the default-on prefs actually true. Guarded by a localStorage
// flag so it never nags twice — if permission ends up denied/dismissed,
// we don't ask again; the member can still enable manually via Settings
// later (that path already re-requests permission on click).
function _autoPromptPushOnce() {
  const FLAG = 'alliance_push_auto_prompted';
  if (localStorage.getItem(FLAG)) return;
  localStorage.setItem(FLAG, '1');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  if (VAPID_PUBLIC_KEY === 'REPLACE_WITH_YOUR_VAPID_PUBLIC_KEY') return;
  // Fire and forget — must never block app boot, and must never
  // interrupt login with an error toast if it fails or is dismissed.
  _ensurePushSubscribed(true /*silent*/).catch(() => {});
}

let _notifPrefs = { announcements: true, bossPrefs: {}, miniPrefs: {} };

function _loadNotifPrefs() {
  return API.read('get_notification_prefs').then(p => {
    _notifPrefs = p && !p.error ? p : { announcements: true, bossPrefs: {}, miniPrefs: {} };
    return _notifPrefs;
  });
}

function toggleAnnouncementNotif(checked) {
  const cb = document.getElementById('notif-announcements-checkbox');
  if (checked) {
    _ensurePushSubscribed().then(ok => {
      if (!ok) { if (cb) cb.checked = false; return; }
      _notifPrefs.announcements = true;
      API.write('update_notification_prefs', { announcements: true });
    });
  } else {
    _notifPrefs.announcements = false;
    API.write('update_notification_prefs', { announcements: false });
  }
}

// Super-admin-only toggle for the temporary Event Bosses section (see
// Settings render above). App.config is set once at bootstrap and read
// directly by renderAttendance, so on success we refetch get_config
// (busted below) and reassign App.config in place — otherwise the
// Attendance page wouldn't see the change until a full reload.
function _toggleEventBossVisibility(key, checked) {
  API.write('set_event_boss_visibility', { [key]: checked }, ['get_config']).then(res => {
    if (!res.success) {
      toast(res.error || 'Error', 'error');
      const el = document.getElementById({ summerSephia: 'event-boss-summer-sephia', koobyDic: 'event-boss-kooby-dic', summonEnabled: 'event-summon-enabled' }[key]);
      if (el) el.checked = !checked;
      return;
    }
    API.read('get_config').then(cfg => { if (cfg) App.config = cfg; });
  }).catch(() => toast('Network error', 'error'));
}

// group is 'boss' or 'mini'. Opens a fullscreen (mobile) list of every
// boss in that group with its own toggle, defaulting to on.
function openBossNotifPage(group) {
  const title = group === 'mini' ? '🗡️ Mini Notifications' : '⚔️ Boss Notifications';
  const category = group === 'mini' ? 'Mini Bosses' : null;
  const bosses = [];
  App.config.bossCategories.forEach(cat => {
    const isMini = cat.category === 'Mini Bosses';
    if (group === 'mini' ? isMini : !isMini) cat.bosses.forEach(b => bosses.push(b.name));
  });
  const prefMap = group === 'mini' ? (_notifPrefs.miniPrefs || {}) : (_notifPrefs.bossPrefs || {});

  showModal(`
    <div class="boss-notif-page">
    <div class="modal-title" style="display:flex;align-items:center;justify-content:space-between;gap:.5rem">
      <span>${title}</span>
      <button class="modal-x-close" onclick="closeModal()" title="Close" aria-label="Close">✕</button>
    </div>
    <p style="font-size:.8rem;color:var(--text-secondary);margin-bottom:1rem">You'll get a notification 10 minutes before a scheduled event for any boss/mini toggled on below.</p>
    <div style="display:flex;flex-direction:column;gap:.5rem">
      ${bosses.map(name => {
        const on = prefMap[name] !== false;
        return `
        <div class="settings-row" style="padding:.6rem .8rem">
          <div class="settings-row-label" style="margin:0">${name}</div>
          <label class="plain-switch">
            <input type="checkbox" ${on ? 'checked' : ''} onchange="_setBossNotifPref('${group}','${name.replace(/'/g, "\\'")}', this.checked)">
            <span class="plain-switch-track"></span>
          </label>
        </div>`;
      }).join('')}
    </div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>
    </div>`,
    { fullscreenMobile: true }
  );
}

function _setBossNotifPref(group, bossName, checked) {
  const apply = () => {
    const key = group === 'mini' ? 'miniPrefs' : 'bossPrefs';
    _notifPrefs[key] = { ..._notifPrefs[key], [bossName]: checked };
    API.write('update_notification_prefs', { [key]: _notifPrefs[key] });
  };
  if (checked) {
    _ensurePushSubscribed().then(ok => { if (ok) apply(); else _renderNotifModalCheckboxUnchecked(); });
  } else {
    apply();
  }
}
// Best-effort revert of a checkbox the user just flipped on if push setup
// failed — re-opening the relevant page is simplest since it re-reads state.
function _renderNotifModalCheckboxUnchecked() { /* no-op: next open reflects true saved state */ }

// ============================================================
//  SETTINGS
// ============================================================
function renderSettings() {
  const el    = document.getElementById('view-settings');
  const char  = getActiveChar();
  const theme = getTheme();

  el.innerHTML = `
    <div class="section-title">⚙️ Settings</div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Appearance</div>
          <div class="card-meta">Choose how Alliance Tracker looks on this device.</div>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Theme</div>
          <div class="settings-row-desc">Switch between dark and light mode. The blue accent stays the same either way.</div>
        </div>
        <label class="theme-switch">
          <input type="checkbox" id="theme-toggle-checkbox" ${theme === 'light' ? 'checked' : ''} onchange="setTheme(this.checked ? 'light' : 'dark')">
          <span class="theme-switch-track"></span>
        </label>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Notifications</div>
          <div class="card-meta">Get a push notification 10 minutes before an event starts, or the moment an announcement is posted.</div>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Announcement Notifications</div>
          <div class="settings-row-desc">Notify me the moment a new announcement is posted.</div>
        </div>
        <label class="notif-switch">
          <input type="checkbox" id="notif-announcements-checkbox" onchange="toggleAnnouncementNotif(this.checked)">
          <span class="notif-switch-track"></span>
        </label>
      </div>
      <div class="settings-row" style="cursor:pointer" onclick="openBossNotifPage('boss')">
        <div>
          <div class="settings-row-label">Boss Notifications</div>
          <div class="settings-row-desc">Choose which raid/library bosses notify you.</div>
        </div>
        <span style="color:var(--text-secondary);font-size:1.1rem">›</span>
      </div>
      <div class="settings-row" style="cursor:pointer" onclick="openBossNotifPage('mini')">
        <div>
          <div class="settings-row-label">Mini Notifications</div>
          <div class="settings-row-desc">Choose which mini bosses notify you.</div>
        </div>
        <span style="color:var(--text-secondary);font-size:1.1rem">›</span>
      </div>
    </div>

    ${App.user.isSuperAdmin ? `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Event Bosses</div>
          <div class="card-meta">Super Admin only. Controls whether these temporary event bosses appear in the Attendance page's Event Bosses section. If both are off, the whole section is hidden.</div>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Summer Sephia</div>
          <div class="settings-row-desc">Show Summer Sephia as a submittable boss.</div>
        </div>
        <label class="notif-switch">
          <input type="checkbox" id="event-boss-summer-sephia" ${App.config.eventBossVisibility?.summerSephia ? 'checked' : ''} onchange="_toggleEventBossVisibility('summerSephia', this.checked)">
          <span class="notif-switch-track"></span>
        </label>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Kooby Dic</div>
          <div class="settings-row-desc">Show Kooby Dic as a submittable boss.</div>
        </div>
        <label class="notif-switch">
          <input type="checkbox" id="event-boss-kooby-dic" ${App.config.eventBossVisibility?.koobyDic ? 'checked' : ''} onchange="_toggleEventBossVisibility('koobyDic', this.checked)">
          <span class="notif-switch-track"></span>
        </label>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Summon checkbox</div>
          <div class="settings-row-desc">Shows "Summon?" when creating an event for a summonable boss. Turn off when the summoning event ends — summons already created keep their 1-hour attendance window.</div>
        </div>
        <label class="notif-switch">
          <input type="checkbox" id="event-summon-enabled" ${App.config.summonEnabled ? 'checked' : ''} onchange="_toggleEventBossVisibility('summonEnabled', this.checked)">
          <span class="notif-switch-track"></span>
        </label>
      </div>
    </div>` : ''}

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Account</div>
        </div>
      </div>
      <div class="settings-row">
        <div style="flex:1">
          <div class="settings-row-label">Nickname</div>
          <div class="settings-row-desc">Shown instead of your email, next to your first IGN — e.g. "Kris (Sky)". Max 10 characters.</div>
          <div style="display:flex;gap:.5rem;margin-top:.6rem;max-width:260px">
            <input type="text" class="form-input" id="nickname-input" maxlength="10" placeholder="Nickname" value="${escHtml(App.user.nickname || '')}">
            <button class="btn btn-primary" style="flex-shrink:0" onclick="submitNickname()">Save</button>
          </div>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Signed in as</div>
          <div class="settings-row-desc">${escHtml(App.user.email)}${char ? ` · Playing as ${escHtml(char.ign)}` : ''}</div>
        </div>
        <span class="role-badge ${_roleInfo().cls}">${_roleInfo().label}</span>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-row-label">Sign out</div>
          <div class="settings-row-desc">You'll need to sign in with Google again to come back.</div>
        </div>
        <button class="btn btn-secondary" onclick="window.signOut()">Sign Out</button>
      </div>
    </div>`;

  _loadNotifPrefs().then(prefs => {
    const cb = document.getElementById('notif-announcements-checkbox');
    if (cb) cb.checked = prefs.announcements !== false;
  });
}

function submitNickname() {
  const input = document.getElementById('nickname-input');
  const nickname = input.value.trim();
  if (nickname.length > 10) { toast('Nickname must be 10 characters or fewer.', 'error'); return; }
  API.write('update_nickname', { nickname }, ['get_current_user']).then(res => {
    if (res.success) {
      App.user.nickname = res.nickname;
      toast('Nickname saved.', 'success');
    } else { toast(res.error || 'Error', 'error'); }
  }).catch(() => toast('Network error', 'error'));
}

// ============================================================
//  BELL BADGE (unread announcement count)
// ============================================================
function _refreshBellBadge() {
  API.read('get_announcements').then(rows => {
    const badge = document.getElementById('bell-badge');
    if (!badge) return;
    const unread = (rows || []).filter(r => !r.read).length;
    if (unread > 0) { badge.textContent = unread > 9 ? '9+' : String(unread); badge.style.display = 'flex'; }
    else { badge.style.display = 'none'; }
  }).catch(() => {});
}

// ============================================================
//  ANNOUNCEMENTS — readable by every signed-in member, writable by
//  any admin (super admin or plain admin). Enforced both here
//  (nav/render) and server-side in getAnnouncements/createAnnouncement.
// ============================================================
function _goHomeFromAnnouncements() {
  document.querySelectorAll('.mob-nav-btn,.sidebar-link').forEach(b => b.classList.remove('active'));
  document.querySelector('.mob-nav-btn[data-view="home"]')?.classList.add('active');
  showView('home'); // also syncs .dsb-link active state and the mobile nav indicator
}

function renderAnnouncements() {
  const el = document.getElementById('view-announcements');

  const backBtn = `<button class="back-arrow-btn" onclick="_goHomeFromAnnouncements()" title="Back to Home" aria-label="Back to Home">←</button>`;

  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:.6rem">
        ${backBtn}
        <div class="section-title" style="margin-bottom:0">📢 Announcements</div>
      </div>
      ${App.user.isAdmin ? `<button class="btn btn-primary" style="font-size:.8rem;padding:.4rem .8rem" onclick="openCreateAnnouncementModal()">+ New Announcement</button>` : ''}
    </div>
    ${Skeleton.spinner()}`;

  API.read('get_announcements').then(rows => {
    rows = rows || [];
    window._announcements = rows;

    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap;margin-bottom:1rem">
        <div style="display:flex;align-items:center;gap:.6rem">
          ${backBtn}
          <div class="section-title" style="margin-bottom:0">📢 Announcements</div>
        </div>
        ${App.user.isAdmin ? `<button class="btn btn-primary" style="font-size:.8rem;padding:.4rem .8rem" onclick="openCreateAnnouncementModal()">+ New Announcement</button>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:.75rem">
        ${!rows.length
          ? `<div class="card"><div class="empty-state"><span class="empty-state-icon">📢</span>No announcements yet.</div></div>`
          : rows.map(r => `
            <div class="card" style="border:1px solid ${r.read ? 'var(--border)' : 'var(--border-mid)'};position:relative">
              ${!r.read ? `<span style="position:absolute;top:.9rem;right:.9rem;width:8px;height:8px;border-radius:99px;background:var(--gold)"></span>` : ''}
              <div style="font-family:var(--font-display);font-size:1.05rem;color:var(--text-primary);margin-bottom:.35rem;padding-right:1.2rem">${escHtml(r.title)}</div>
              <div style="font-size:.85rem;color:var(--text-secondary);white-space:pre-wrap;line-height:1.5;margin-bottom:.6rem">${escHtml(r.body)}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;font-size:.75rem;color:var(--text-muted)">
                <span>${escHtml(r.createdByIgn)} · ${fmtDate(r.createdAt)} ${fmtTime(r.createdAt)}</span>
                ${App.user.isSuperAdmin ? `<button class="btn btn-sm btn-danger" onclick="deleteAnnouncement('${r.id}')" title="Delete">🗑</button>` : ''}
              </div>
            </div>`).join('')}
      </div>`;

    // Mark any unread ones as read now that they've actually been shown.
    const unreadIds = rows.filter(r => !r.read).map(r => r.id);
    if (unreadIds.length) {
      API.write('mark_announcements_read', { announcementIds: unreadIds }, ['get_announcements']).then(() => _refreshBellBadge());
    }
  });
}

function openCreateAnnouncementModal() {
  showModal(`
    <div class="modal-title">📢 New Announcement</div>
    <div class="form-group">
      <label class="form-label">Title</label>
      <input type="text" class="form-input" id="ann-title" placeholder="e.g. Siege time change this week" maxlength="120">
    </div>
    <div class="form-group">
      <label class="form-label">Body</label>
      <textarea class="form-textarea" id="ann-body" placeholder="Details for the alliance…" style="min-height:140px"></textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" id="ann-submit-btn" onclick="submitAnnouncement()">📢 Post</button>
    </div>`);
}

function submitAnnouncement() {
  const title = document.getElementById('ann-title').value.trim();
  const body  = document.getElementById('ann-body').value.trim();
  if (!title || !body) { toast('Title and body are required.', 'error'); return; }
  const btn = document.getElementById('ann-submit-btn');
  btn.disabled = true; btn.textContent = 'Posting…';

  API.write('create_announcement', { title, body }, ['get_announcements']).then(res => {
    if (res.success) { toast('Announcement posted.', 'success'); closeModal(); renderAnnouncements(); _refreshBellBadge(); }
    else { toast(res.error || 'Error', 'error'); btn.disabled = false; btn.textContent = '📢 Post'; }
  }).catch(() => { toast('Network error', 'error'); btn.disabled = false; btn.textContent = '📢 Post'; });
}

function deleteAnnouncement(id) {
  if (!confirm('Delete this announcement for everyone?')) return;
  API.write('delete_announcement', { announcementId: id }, ['get_announcements']).then(res => {
    if (res.success) { toast('Deleted.', 'success'); renderAnnouncements(); }
    else toast(res.error || 'Error', 'error');
  }).catch(() => toast('Network error', 'error'));
}

// ============================================================
//  SCHEDULE / CALENDAR — readable by everyone, writable by any admin
// ============================================================
let _scheduleMonth = null; // Date, always normalized to the 1st of the month
let _dayViewDate   = null; // 'YYYY-MM-DD' of the day-view currently open in the modal, or null

function renderSchedule() {
  const el = document.getElementById('view-schedule');
  if (!_scheduleMonth) { const n = new Date(); _scheduleMonth = new Date(n.getFullYear(), n.getMonth(), 1); }

  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap;margin-bottom:1rem">
      <div class="section-title" style="margin-bottom:0">📅 Schedule</div>
      <button class="btn btn-primary" style="font-size:.8rem;padding:.4rem .8rem" onclick="openCreateEventModal()">+ New Event</button>
    </div>
    <div id="schedule-calendar">${Skeleton.spinner()}</div>`;

  _loadSchedule(true).then(() => _renderCalendarGrid());
}

function _renderCalendarGrid() {
  const wrap = document.getElementById('schedule-calendar');
  if (!wrap) return;
  const events = window._events || [];
  const year = _scheduleMonth.getFullYear(), month = _scheduleMonth.getMonth();
  const monthLabel = _scheduleMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const now = Date.now();

  // Group events by local Y-M-D so each cell only looks up its own day.
  const byDay = {};
  events.forEach(ev => {
    const d = new Date(ev.scheduledAt);
    const key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    (byDay[key] = byDay[key] || []).push(ev);
  });
  const firstOfMonth = new Date(year, month, 1);
  const startWeekday = firstOfMonth.getDay(); // 0=Sun
  const daysInMonth  = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const dowLabels = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const todayKey = (() => { const t = new Date(); return t.getFullYear()+'-'+t.getMonth()+'-'+t.getDate(); })();

  wrap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:.75rem">
      <button class="btn btn-secondary" style="padding:.35rem .7rem" onclick="_scheduleShiftMonth(-1)">‹</button>
      <div style="font-family:var(--font-display);color:var(--gold);font-size:1.05rem">${monthLabel}</div>
      <button class="btn btn-secondary" style="padding:.35rem .7rem" onclick="_scheduleShiftMonth(1)">›</button>
    </div>
    <div class="cal-grid cal-grid-head">
      ${dowLabels.map(l => `<div class="cal-dow">${l}</div>`).join('')}
    </div>
    <div class="cal-grid">
      ${cells.map(d => {
        if (d === null) return `<div class="cal-cell cal-cell-empty"></div>`;
        const key = year + '-' + month + '-' + d;
        const dateStr = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        const dayEvents = byDay[key] || [];
        const hasEvents = !!dayEvents.length;
        const isToday = key === todayKey;
        // If any of this day's events is one of the 3 overridden bosses,
        // show that boss's headshot instead of the plain dot (first match
        // wins if a day somehow has more than one — rare).
        const dotBoss = dayEvents.map(ev => ev.boss).find(b => CALENDAR_DOT_BOSS_OVERRIDES[b]);
        const dotHtml = !hasEvents ? '' : dotBoss
          ? `<img src="${CALENDAR_DOT_BOSS_OVERRIDES[dotBoss]}" class="cal-event-boss-icon" alt="${escHtml(dotBoss)}" onerror="this.outerHTML='<div class=&quot;cal-event-dot&quot;></div>'">`
          : `<div class="cal-event-dot"></div>`;
        return `
          <div class="cal-cell${isToday ? ' cal-cell-today' : ''}" onclick="openDayView('${dateStr}')">
            <div class="cal-daynum">${d}</div>
            ${dotHtml}
          </div>`;
      }).join('')}
    </div>
    <div style="margin-top:1.25rem">
      <div class="form-label" style="margin-bottom:.5rem">Upcoming</div>
      ${_renderUpcomingList(events, now)}
    </div>`;
  // Same ticker Home uses — it queries [data-countdown] globally and
  // self-clears when none remain, so it's safe to (re)start here too.
  _startHomeCountdownTicker();
}

function _renderUpcomingList(events, now) {
  const upcoming = events
    .filter(ev => !ev.isStub && new Date(ev.scheduledAt).getTime() + (Number(ev.durationMinutes)||240)*60000 >= now)
    .sort((a,b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))
    .slice(0, 6);
  if (!upcoming.length) return `<div class="card"><div class="empty-state"><span class="empty-state-icon">📅</span>Nothing scheduled.</div></div>`;
  return `<div style="display:flex;flex-direction:column;gap:.5rem">
    ${upcoming.map(ev => {
      const spawnMs = new Date(ev.scheduledAt).getTime();
      const live = now >= spawnMs && now <= spawnMs + (Number(ev.durationMinutes)||240)*60000;
      return `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;cursor:pointer" onclick="openEventDetails('${ev.id}')">
        <div>
          <div style="font-size:.92rem;color:var(--text-primary)">${live ? '🔴 LIVE — ' : ''}${escHtml(ev.boss)}${_summonBadge(ev.summoned)}</div>
          <div style="font-size:.78rem;color:var(--text-secondary)">${fmtDate(ev.scheduledAt)} · ${fmtTime(ev.scheduledAt)}</div>
        </div>
        ${live
          ? `<button class="btn btn-primary" style="font-size:.78rem;padding:.35rem .7rem" onclick="event.stopPropagation();showView('attendance');document.querySelectorAll('.mob-nav-btn,.sidebar-link').forEach(b=>b.classList.remove('active'));">Submit Attendance</button>`
          : `<div style="font-size:.85rem;font-weight:700;color:var(--gold);flex-shrink:0" data-countdown="${spawnMs}">${_fmtCountdown(spawnMs - now)}</div>`}
      </div>`;
    }).join('')}
  </div>`;
}

function _scheduleShiftMonth(delta) {
  _scheduleMonth = new Date(_scheduleMonth.getFullYear(), _scheduleMonth.getMonth() + delta, 1);
  _renderCalendarGrid();
  _loadSchedule(false).then(ok => { if (ok) _renderCalendarGrid(); });
}

// timezone select: converts a date+time input into a UTC ISO string.
// Event creation/editing is local-time-only now (see openCreateEventModal/
// openEventModal) — the "utc"/"eastern_fixed" branches are dead code kept
// only because _composeScheduledAtIso is a tiny pure helper and nothing
// is served by deleting them; nothing in the UI can select those anymore.
function _composeScheduledAtIso(dateStr, timeStr, tz) {
  if (!dateStr || !timeStr) return null;
  if (tz === 'utc')            return new Date(`${dateStr}T${timeStr}:00Z`).toISOString();
  if (tz === 'eastern_fixed')  return new Date(`${dateStr}T${timeStr}:00-05:00`).toISOString();
  return new Date(`${dateStr}T${timeStr}:00`).toISOString(); // local browser time
}

function _allBossNames() {
  const names = [];
  (App.config.bossCategories || []).forEach(c => c.bosses.forEach(b => names.push(b.name)));
  return names;
}

// Boss/Mini options for the event-creation UI specifically (NOT the same
// list as _allBossNames(), which still feeds the Attendance page, Drops
// page, etc.). Siege and Library Boss are now permanent recurring events
// (see RECURRING_EVENTS below) so they're no longer manually creatable —
// they'd just create confusing duplicate calendar entries. Maintenance is
// added here only — it's a pure calendar/downtime marker, never an
// attendance/points boss, so it's deliberately excluded from
// _allBossNames()/BOSS_CATEGORIES on the backend.
function _eventBossOptions() {
  return _allBossNames().filter(b => b !== 'Siege' && b !== 'Library Boss').concat(['Maintenance']);
}

// ── ICON SELECT ──────────────────────────────────────────────
// A small headshot/emoji icon per option, since a native <select> can't
// reliably show images across browsers. Used for the Boss/Mini dropdown
// on the Create/Edit Event modals (see openCreateEventModal/
// openEventModal). Renders a button + a custom dropdown list, backed by
// a real (hidden) <select> so every existing bit of code that reads
// `document.getElementById(id).value` or listens for its `onchange`
// keeps working unmodified.
function _iconOptionHtml(name) {
  if (name === 'Maintenance') return `<span class="icon-opt-emoji">⚠️</span>`;
  const src = BOSS_HEADSHOTS[name];
  if (src) return `<img src="${src}" class="icon-opt-img" alt="${escHtml(name)}" onerror="this.outerHTML='<span class=\\'icon-opt-emoji\\'>${_bossEmoji(name)}</span>'">`;
  return `<span class="icon-opt-emoji">${_bossEmoji(name)}</span>`;
}

// selectId: id to give the underlying hidden <select> (existing code
// keeps referencing this id). onchangeAttr: the onchange handler string
// to keep on that hidden select, e.g. "_evtBossChanged()".
function _renderIconSelect(selectId, options, selected, onchangeAttr) {
  const sel = selected && options.includes(selected) ? selected : (options[0] || '');
  return `
    <div class="icon-select" id="${selectId}-wrap">
      <button type="button" class="icon-select-btn" id="${selectId}-btn" onclick="_toggleIconSelect('${selectId}')">
        ${_iconOptionHtml(sel)}
        <span class="icon-select-btn-label">${escHtml(sel)}</span>
        <span class="icon-select-caret">▾</span>
      </button>
      <div class="icon-select-menu hidden" id="${selectId}-menu">
        ${options.map(o => `
          <div class="icon-select-option${o === sel ? ' selected' : ''}" onclick="_pickIconOption('${selectId}','${o.replace(/'/g, "\\'")}')">
            ${_iconOptionHtml(o)}<span>${escHtml(o)}</span>
          </div>`).join('')}
      </div>
      <select id="${selectId}" style="display:none" ${onchangeAttr ? `onchange="${onchangeAttr}"` : ''}>
        ${options.map(o => `<option value="${escHtml(o)}" ${o === sel ? 'selected' : ''}>${escHtml(o)}</option>`).join('')}
      </select>
    </div>`;
}

function _toggleIconSelect(id) {
  document.querySelectorAll('.icon-select-menu').forEach(m => { if (m.id !== `${id}-menu`) m.classList.add('hidden'); });
  document.getElementById(`${id}-menu`)?.classList.toggle('hidden');
}

function _pickIconOption(id, value) {
  const select = document.getElementById(id);
  const menu   = document.getElementById(`${id}-menu`);
  if (!select) return;
  select.value = value;
  select.dispatchEvent(new Event('change'));
  const btn = document.getElementById(`${id}-btn`);
  if (btn) btn.innerHTML = `${_iconOptionHtml(value)}<span class="icon-select-btn-label">${escHtml(value)}</span><span class="icon-select-caret">▾</span>`;
  menu?.querySelectorAll('.icon-select-option').forEach(el => el.classList.toggle('selected', el.textContent.trim() === value));
  menu?.classList.add('hidden');
}
document.addEventListener('click', e => {
  if (!e.target.closest('.icon-select')) {
    document.querySelectorAll('.icon-select-menu').forEach(m => m.classList.add('hidden'));
  }
});

// ── PERMANENT RECURRING EVENTS ──────────────────────────────────
// Library Boss and Siege happen on a fixed schedule that never changes,
// specified directly in UTC so they're never affected by daylight saving.
// Rather than requiring an admin to create/re-create real `events` rows
// for these forever, we synthesize them client-side (see _setEvents)
// and merge them into whatever the server returns. They're not real DB
// rows: they have no event_id on the server, can't be edited or deleted,
// and always display as created by "System" (see openEventDetails).
const RECURRING_EVENTS = [
  { boss: 'Library Boss', hourUTC: 2,  minuteUTC: 0,  durationMinutes: 5,  daysOfWeekUTC: null }, // every day
  { boss: 'Library Boss', hourUTC: 14, minuteUTC: 0,  durationMinutes: 5,  daysOfWeekUTC: null }, // every day
  { boss: 'Siege',        hourUTC: 5,  minuteUTC: 30, durationMinutes: 30, daysOfWeekUTC: [0] },  // Sunday
  { boss: 'Siege',        hourUTC: 5,  minuteUTC: 30, durationMinutes: 30, daysOfWeekUTC: [3] },  // Wednesday
];

// Generates every recurring occurrence whose spawn time falls within
// [rangeStartMs, rangeEndMs], padded a day on each side so nothing at the
// edge of the range gets clipped by timezone rounding.
function _generateRecurringEvents(rangeStartMs, rangeEndMs) {
  const DAY = 24 * 60 * 60 * 1000;
  const out = [];
  const startDayMs = Math.floor(rangeStartMs / DAY) * DAY - DAY;
  const endDayMs   = Math.ceil(rangeEndMs / DAY) * DAY + DAY;
  for (let dayMs = startDayMs; dayMs <= endDayMs; dayMs += DAY) {
    const d = new Date(dayMs);
    const dowUTC = d.getUTCDay(); // 0=Sun..6=Sat
    RECURRING_EVENTS.forEach(r => {
      if (r.daysOfWeekUTC && !r.daysOfWeekUTC.includes(dowUTC)) return;
      const occMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), r.hourUTC, r.minuteUTC, 0);
      if (occMs < rangeStartMs - DAY || occMs > rangeEndMs + DAY) return;
      out.push({
        id: `RECUR_${r.boss.replace(/\s+/g, '')}_${occMs}`,
        boss: r.boss,
        scheduledAt: new Date(occMs).toISOString(),
        durationMinutes: r.durationMinutes,
        notes: '',
        source: 'recurring',
        createdBy: 'System',
        createdAt: null,
        isRecurring: true,
      });
    });
  }
  return out;
}

// Single choke point for setting window._events — always merges in the
// permanent recurring occurrences (±365 days from now) alongside whatever
// real event rows the server returned. Returns the merged array too, so
// callers that pass `events` straight into a render function can just
// reassign it: `events = _setEvents(events);`
function _setEvents(rawEvents, fromMs, toMs) {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const store = _evStore();
  // A windowed fetch is authoritative for its own window: forget what we held there first, so
  // events deleted by someone else don't linger.
  if (fromMs != null) {
    for (const [id, ev] of store) { const t = Date.parse(ev.scheduledAt); if (t >= fromMs && t < toMs) store.delete(id); }
  }
  (Array.isArray(rawEvents) ? rawEvents : []).forEach(ev => store.set(ev.id, ev));
  window._events = [...store.values(), ..._generateRecurringEvents(now - 365 * DAY, now + 365 * DAY)];
  return window._events;
}

// ── Schedule data loading ─────────────────────────────────────
// The server never sends "all events". Schedule asks for (a) compact [time, boss] pairs for the
// visible month — enough to draw the dots / boss heads — and (b) full details only for roughly
// this week and next. Any other day is fetched when somebody taps it. Pairs are stored as "stub"
// events (isStub) so the calendar grid can treat everything the same way.
function _evStore() { if (!window._evMap) window._evMap = new Map(); return window._evMap; }
const _evLoadedDays = new Set();          // 'YYYY-MM-DD' days whose full details we hold
window._evDetail = null;                  // { from, to } ms — window we hold full details for
window._evHeads = null;                   // { from, to } ms — last month range loaded as pairs

function _localDayBounds(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return [new Date(y, m - 1, d).getTime(), new Date(y, m - 1, d + 1).getTime()];
}

function _loadSchedule(withDetail) {
  if (!_scheduleMonth) { const n = new Date(); _scheduleMonth = new Date(n.getFullYear(), n.getMonth(), 1); }
  const DAY = 24 * 60 * 60 * 1000, m = _scheduleMonth;
  const from = new Date(m.getFullYear(), m.getMonth(), 1).getTime() - DAY;     // ±1 day covers timezone edges
  const to   = new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime() + DAY;
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const dFrom = t0.getTime() - DAY, dTo = t0.getTime() + 15 * DAY;
  const params = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  if (withDetail) { params.detailFrom = new Date(dFrom).toISOString(); params.detailTo = new Date(dTo).toISOString(); }
  return API.read('get_schedule', params).then(res => {
    if (!res || res.error || !Array.isArray(res.heads)) return false;
    const store = _evStore(), inRange = (ev, a, b) => { const t = Date.parse(ev.scheduledAt); return t >= a && t < b; };
    for (const [id, ev] of store) if (ev.isStub && inRange(ev, from, to)) store.delete(id);          // old pairs for this month
    if (withDetail) {
      for (const [id, ev] of store) if (inRange(ev, dFrom, dTo)) store.delete(id);                   // refresh the detail window
      (res.detail || []).forEach(ev => store.set(ev.id, ev));
      window._evDetail = { from: dFrom, to: dTo };
    }
    res.heads.forEach(([iso, boss]) => {
      const ms = Date.parse(iso), dt = new Date(ms);
      const dayStr = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
      const d = window._evDetail;
      if ((d && ms >= d.from && ms < d.to) || _evLoadedDays.has(dayStr)) return;                    // real events already cover it
      const id = 'HEAD_' + iso + '_' + boss;
      store.set(id, { id, boss, scheduledAt: iso, durationMinutes: 0, notes: '', source: 'head', createdBy: '', createdAt: null, isStub: true });
    });
    window._evHeads = { from, to };
    _setEvents(null);
    return true;
  }).catch(() => false);
}

// Does tapping this day need a small fetch for the full events?
function _dayNeedsLoad(dateStr) {
  if (_evLoadedDays.has(dateStr)) return false;
  const [s, e] = _localDayBounds(dateStr), d = window._evDetail, h = window._evHeads;
  if (d && s >= d.from && e <= d.to) return false;
  const hasStub = (window._events || []).some(ev => ev.isStub && Date.parse(ev.scheduledAt) >= s && Date.parse(ev.scheduledAt) < e);
  return hasStub || !h || s < h.from || e > h.to;
}

function _loadDay(dateStr) {
  const [s, e] = _localDayBounds(dateStr);
  return API.read('get_events', { from: new Date(s).toISOString(), to: new Date(e).toISOString() }).then(rows => {
    if (!Array.isArray(rows)) return false;
    _setEvents(rows, s, e);
    _evLoadedDays.add(dateStr);
    return true;
  }).catch(() => false);
}

// After a create / edit / delete: drop everything we hold and reload this month + the detail window.
function _afterEventWrite() {
  _evStore().clear(); _evLoadedDays.clear(); window._evDetail = null; window._evHeads = null;
  return _loadSchedule(true);
}

// ── DAY VIEW — fullscreen single-day agenda list ──────────────
// Tapping a calendar cell opens this instead of jumping straight into
// event creation. Rows are plain list entries (no proportional time-block
// height) since this alliance runs many short back-to-back events.
// Tapping a row opens the Event Details screen (see below).

function _dayEventsFor(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return (window._events || [])
    .filter(ev => {
      if (ev.isStub) return false;
      const dt = new Date(ev.scheduledAt);
      return dt.getFullYear() === y && (dt.getMonth() + 1) === m && dt.getDate() === d;
    })
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
}

function _isEventLive(ev, now) {
  now = now || Date.now();
  const start = new Date(ev.scheduledAt).getTime();
  const end = start + (Number(ev.durationMinutes) || 240) * 60000;
  return now >= start && now <= end;
}

// Fullscreen on mobile only — on desktop this now shows as a normal
// centered card (see .modal-box-full-mobile in style.css).
function openDayView(dateStr) {
  _dayViewDate = dateStr;
  if (_dayNeedsLoad(dateStr)) {
    showModal(`<div style="padding:2rem 1rem">${Skeleton.spinner()}</div>`, { fullscreenMobile: true });
    _loadDay(dateStr).then(ok => {
      if (!ok) toast('Could not load that day. Try again.', 'error');
      if (_dayViewDate === dateStr) showModal(_dayViewHtml(dateStr), { fullscreenMobile: true });
    });
    return;
  }
  showModal(_dayViewHtml(dateStr), { fullscreenMobile: true });
}

function _dayViewHtml(dateStr) {
  const events = _dayEventsFor(dateStr);
  const now = Date.now();
  const dateObj = new Date(dateStr + 'T00:00:00');
  const weekdayLabel = dateObj.toLocaleDateString(undefined, { weekday: 'short' });
  const fullLabel = dateObj.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  const rows = events.map(ev => {
    const live = _isEventLive(ev, now);
    const end = new Date(ev.scheduledAt).getTime() + (Number(ev.durationMinutes) || 240) * 60000;
    return `
      <div class="day-agenda-row${live ? ' day-agenda-row-live' : ''}" onclick="openEventDetails('${ev.id}','${dateStr}')">
        <div class="day-agenda-rail">
          <div class="day-agenda-dot"></div>
          <div class="day-agenda-line"></div>
        </div>
        <div class="day-agenda-main">
          <div class="day-agenda-title">${live ? '🔴 ' : ''}${escHtml(ev.boss)}${_summonBadge(ev.summoned)}</div>
          <div class="day-agenda-time">${fmtTime(ev.scheduledAt)} – ${fmtTime(new Date(end).toISOString())}</div>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="day-view-header">
      <div>
        <div class="day-view-header-title">${weekdayLabel} ${dateObj.getDate()}</div>
        <div class="day-view-header-sub">${fullLabel}</div>
      </div>
      <button class="day-view-close" onclick="closeModal()">✕</button>
    </div>
    <div class="day-view-body">
      <button class="btn btn-primary" style="font-size:.8rem;padding:.5rem 1rem;margin-bottom:.75rem" onclick="openCreateEventModal('${dateStr}','${dateStr}')">+ New Event</button>
      ${rows || `<div class="empty-state"><span class="empty-state-icon">📅</span>No events scheduled this day.</div>`}
    </div>`;
}

// ── EVENT DETAILS — fullscreen screen shown after tapping an agenda row ──
// Shows who created the event and when, a countdown reminder, and the
// date/length of the event. Admins get a top-right "⋯" menu to edit or
// delete the event; everyone else just gets Back.
function _timeUntilLabel(scheduledAt, durationMinutes) {
  const now = Date.now();
  const start = new Date(scheduledAt).getTime();
  const end = start + (Number(durationMinutes) || 240) * 60000;
  if (now >= start && now <= end) return { text: 'Happening now', live: true };
  if (now > end) return { text: 'Already happened', live: false };
  const diffMs = start - now;
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return { text: `${mins} minute${mins === 1 ? '' : 's'}`, live: false };
  const hours = Math.round(mins / 60);
  if (hours < 48) return { text: `${hours} hour${hours === 1 ? '' : 's'}`, live: false };
  const days = Math.round(hours / 24);
  return { text: `${days} day${days === 1 ? '' : 's'}`, live: false };
}

function openEventDetails(eventId, dayViewDate) {
  const ev = (window._events || []).find(e => e.id === eventId);
  if (!ev) return;
  const back = dayViewDate ? `openDayView('${dayViewDate}')` : 'closeModal()';
  const end = new Date(ev.scheduledAt).getTime() + (Number(ev.durationMinutes) || 240) * 60000;
  const until = _timeUntilLabel(ev.scheduledAt, ev.durationMinutes);
  const initial = (ev.createdBy || '?').trim().charAt(0).toUpperCase();

  showModal(`
    <div class="evt-details-header">
      <button class="evt-details-back" onclick="${back}">‹</button>
      <div class="evt-details-header-title">Details</div>
      ${App.user.isAdmin && !ev.isRecurring ? `
        <div class="evt-details-menu-wrap">
          <button class="evt-details-menu-btn" onclick="_toggleEvtDetailsMenu(event)">⋯</button>
          <div class="evt-details-menu" id="evt-details-menu">
            <button class="evt-details-menu-item" onclick="openEventModal('${ev.id}','${dayViewDate||''}')">✏️ Edit</button>
            <button class="evt-details-menu-item danger" onclick="deleteEvent('${ev.id}','${dayViewDate||''}')">🗑 Delete</button>
          </div>
        </div>` : (ev.isRecurring ? `<span title="Permanent recurring event — can't be edited or deleted" style="font-size:1.1rem;width:40px;text-align:center">🔁</span>` : `<div style="width:40px"></div>`)}
    </div>
    <div class="evt-details-body">
      <div class="evt-details-creator">
        <div class="evt-details-avatar">${escHtml(initial)}</div>
        <div>
          <div class="evt-details-creator-name">${escHtml(ev.createdBy || 'Unknown')}${ev.source === 'discord_bot' ? ' · Discord bot' : ''}</div>
          <div class="evt-details-creator-meta">${ev.isRecurring ? 'Repeats automatically — permanent schedule' : `${fmtDate(ev.createdAt)} ${fmtTime(ev.createdAt)}`}</div>
        </div>
      </div>
      <div class="evt-details-reminder${until.live ? ' live' : ''}">
        🕐 ${until.live ? `<b>${until.text}</b>` : `Reminder: <b>${until.text}</b> until event`}
      </div>
      <div class="evt-details-card">
        <div class="evt-details-card-title">${escHtml(ev.boss)}${_summonBadge(ev.summoned)}</div>
        <div class="evt-details-card-when">${fmtDate(ev.scheduledAt)} (${new Date(ev.scheduledAt).toLocaleDateString(undefined,{weekday:'short'})}) ${fmtTime(ev.scheduledAt)} ~ ${fmtTime(new Date(end).toISOString())}</div>
      </div>
      ${ev.summoned ? `<div class="evt-details-notes">Summoned boss — attendance is open for 1 hour after it was summoned.</div>` : ''}
      ${ev.notes ? `<div class="evt-details-notes">${escHtml(ev.notes)}</div>` : ''}
      ${until.live && !App.user.isAdmin ? `<button class="btn btn-primary" style="margin-top:1rem;width:100%" onclick="closeModal();showView('attendance');document.querySelectorAll('.mob-nav-btn,.sidebar-link').forEach(b=>b.classList.remove('active'));">Submit Attendance</button>` : ''}
    </div>`, { fullscreenMobile: true });
}

function _toggleEvtDetailsMenu(evt) {
  evt.stopPropagation();
  document.getElementById('evt-details-menu')?.classList.toggle('open');
}
document.addEventListener('click', e => {
  const menu = document.getElementById('evt-details-menu');
  if (menu && menu.classList.contains('open') && !e.target.closest('.evt-details-menu-wrap')) {
    menu.classList.remove('open');
  }
});

// prefillDate: 'YYYY-MM-DD' to default the date field to.
// returnDate: if set, Cancel/Save return to that day's day-view instead
// of closing the modal outright (i.e. we were opened from inside it).
function openCreateEventModal(prefillDate, returnDate) {
  const bosses = _eventBossOptions();
  const d = prefillDate ? new Date(prefillDate + 'T00:00:00') : new Date();
  const dateVal = prefillDate || `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const back = returnDate ? `openDayView('${returnDate}')` : 'closeModal()';

  showModal(`
    <div class="modal-title">📅 New Event</div>
    <div class="form-group">
      <label class="form-label">Boss / Mini</label>
      ${_renderIconSelect('evt-boss', bosses, bosses[0], '_evtBossChanged()')}
    </div>
    <div class="form-group" id="evt-summon-group" style="display:none">
      <label style="display:flex;align-items:center;gap:.5rem;cursor:pointer;margin:0">
        <input type="checkbox" id="evt-summon" onchange="_summonToggled()" style="width:18px;height:18px;flex-shrink:0">
        <span class="form-label" style="margin:0">Summon?</span>
      </label>
      <p style="font-size:.75rem;color:var(--text-muted);margin:.35rem 0 0">A player-summoned spawn. Sets Date/Time to right now, and attendance is open for 1 hour instead of 3.</p>
    </div>
    <div class="form-group" id="evt-death-group" style="display:none">
      <label class="form-label">Enter Death Time</label>
      <input type="datetime-local" class="form-input" id="evt-death-time">
      <p style="font-size:.75rem;color:var(--text-muted);margin:.35rem 0 0">Sets Date/Time below to this boss's respawn time automatically. You can still edit Date/Time directly instead.</p>
    </div>
    <div class="form-group">
      <label class="form-label">Date</label>
      <input type="date" class="form-input" id="evt-date" value="${dateVal}">
    </div>
    <div style="display:flex;gap:.75rem">
      <div class="form-group" style="flex:1">
        <label class="form-label" id="evt-time-label">Time</label>
        <input type="time" class="form-input" id="evt-time" value="20:00">
      </div>
      <div class="form-group" id="evt-end-time-group" style="flex:1;display:none">
        <label class="form-label">End Time</label>
        <input type="time" class="form-input" id="evt-end-time" value="21:00">
      </div>
    </div>
    <p style="font-size:.75rem;color:var(--text-muted);margin:-.5rem 0 .75rem">Times use your device's local time zone.</p>
    <div class="form-group">
      <label class="form-label">Notes (optional)</label>
      <textarea class="form-textarea" id="evt-notes" placeholder="Anything admins/members should know…"></textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="${back}">Cancel</button>
      <button class="btn btn-primary" id="evt-submit-btn" onclick="submitCreateEvent(${returnDate ? `'${returnDate}'` : 'null'})">📅 Create</button>
    </div>`);
  document.getElementById('evt-death-time')?.addEventListener('input', () => _applyDeathTime('evt'));
  document.getElementById('evt-date')?.addEventListener('input', () => _applyScheduledTimeToDeath('evt'));
  document.getElementById('evt-time')?.addEventListener('input', () => _applyScheduledTimeToDeath('evt'));
  _evtBossChanged();
}

// Duration is admin-editable only for MANUAL_DURATION_BOSSES (currently
// just Maintenance — see submitCreateEvent/submitEditEvent). For every
// other boss it's derived from category: Raid Bosses = 5min, Mini
// Bosses = 2min, Library Bosses = 5min. The backend re-derives this
// independently too (see resolveEventDuration()/BOSS_DURATION_MINUTES
// in index.ts) and always wins for anything but Maintenance — this is
// just for frontend logic that reads it before the round-trip.
const MANUAL_DURATION_BOSSES = ['Maintenance'];
function _durationForBoss(boss) {
  const DEFAULT_BY_CATEGORY = { 'Raid Bosses': 5, 'Mini Bosses': 2, 'Library Bosses': 5 };
  for (const cat of (App.config?.bossCategories || [])) {
    if (cat.bosses.some(b => b.name === boss)) return DEFAULT_BY_CATEGORY[cat.category] || 5;
  }
  return 5;
}

// Toggles the End Time field on/off depending on whether Maintenance is
// selected — it's the only event type with an admin-set start AND end
// time instead of a fixed category duration. Also toggles the "Enter
// Death Time" field on/off depending on whether the selected boss has a
// known respawn timer (see RESPAWN_MS). Handles both the Create and
// Edit modals (whichever ids are present in the DOM right now).
function _evtBossChanged() {
  const isCreate  = !!document.getElementById('evt-boss');
  const prefix    = isCreate ? 'evt' : 'evt-edit';
  const bossSel   = document.getElementById(`${prefix}-boss`);
  const endGroup  = document.getElementById(`${prefix}-end-time-group`);
  // Summon? checkbox (create modal only): offered just for SUMMONABLE_BOSSES
  // and only while a Super Admin has the Settings toggle on. Summon mode (or
  // editing an already-summoned event) hides the respawn "Enter Death Time".
  const summonGroup = document.getElementById('evt-summon-group');
  const summonBox   = document.getElementById('evt-summon');
  if (isCreate && summonGroup && bossSel) {
    const can = !!App.config?.summonEnabled && SUMMONABLE_BOSSES.includes(bossSel.value);
    summonGroup.style.display = can ? '' : 'none';
    if (!can && summonBox) summonBox.checked = false;
  }
  const isSummonMode = isCreate ? !!summonBox?.checked : !!document.getElementById('evt-edit-summoned-flag');
  const timeLabel = document.getElementById(`${prefix}-time-label`);
  const deathGroup = document.getElementById(`${prefix}-death-group`);
  if (!bossSel) return;
  const isManual = MANUAL_DURATION_BOSSES.includes(bossSel.value);
  if (endGroup)  endGroup.style.display = isManual ? '' : 'none';
  if (timeLabel) timeLabel.textContent  = isManual ? 'Start Time' : 'Time';

  if (deathGroup) {
    const respawnMs = isSummonMode ? 0 : RESPAWN_MS[bossSel.value];
    if (respawnMs) {
      deathGroup.style.display = '';
      const deathInput = document.getElementById(`${prefix}-death-time`);
      if (deathInput) {
        if (isCreate) {
          // New event: default Death Time to now and immediately derive
          // the spawn Date/Time from it, for speed.
          deathInput.value = _fmtDatetimeLocal(new Date());
          _applyDeathTime(prefix);
        } else {
          // Editing an existing event: derive Death Time FROM the
          // event's already-set spawn Date/Time instead of resetting.
          _applyScheduledTimeToDeath(prefix);
        }
      }
    } else {
      deathGroup.style.display = 'none';
    }
  }
}

// Summon? checkbox changed (create modal). Checking it drops the respawn
// helper and sets Date/Time to right now (nothing is created until Create is
// pressed); unchecking restores the normal Death Time flow.
function _summonToggled() {
  if (document.getElementById('evt-summon')?.checked) {
    const now = new Date();
    const d = document.getElementById('evt-date'), t = document.getElementById('evt-time');
    if (d) d.value = _fmtDateOnly(now);
    if (t) t.value = _fmtTimeOnly(now);
  }
  _evtBossChanged();
}

// ── Death Time <-> Scheduled Time linking ───────────────────────
// Lets an admin type when a boss died and have the spawn Date/Time
// fields fill in automatically (Death Time + this boss's respawn
// timer), or type/adjust the spawn Date/Time directly and have Death
// Time update to match (Scheduled Time - respawn timer). Each side only
// writes the OTHER side's .value directly (no dispatched event), so the
// two can't loop into each other.
function _fmtDatetimeLocal(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function _fmtDateOnly(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
function _fmtTimeOnly(d) {
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
function _applyDeathTime(prefix) {
  const boss = document.getElementById(`${prefix}-boss`)?.value;
  const respawnMs = RESPAWN_MS[boss];
  if (!respawnMs) return;
  const deathInput = document.getElementById(`${prefix}-death-time`);
  if (!deathInput || !deathInput.value) return;
  const deathMs = new Date(deathInput.value).getTime();
  if (!Number.isFinite(deathMs)) return;
  const spawnDate = new Date(deathMs + respawnMs);
  const dateInput = document.getElementById(`${prefix}-date`);
  const timeInput = document.getElementById(`${prefix}-time`);
  if (dateInput) dateInput.value = _fmtDateOnly(spawnDate);
  if (timeInput) timeInput.value = _fmtTimeOnly(spawnDate);
}
function _applyScheduledTimeToDeath(prefix) {
  const boss = document.getElementById(`${prefix}-boss`)?.value;
  const respawnMs = RESPAWN_MS[boss];
  if (!respawnMs) return;
  const dateStr = document.getElementById(`${prefix}-date`)?.value;
  const timeStr = document.getElementById(`${prefix}-time`)?.value;
  if (!dateStr || !timeStr) return;
  const schedMs = new Date(`${dateStr}T${timeStr}:00`).getTime();
  if (!Number.isFinite(schedMs)) return;
  const deathInput = document.getElementById(`${prefix}-death-time`);
  if (deathInput) deathInput.value = _fmtDatetimeLocal(new Date(schedMs - respawnMs));
}

// For Maintenance (the only MANUAL_DURATION_BOSSES entry), duration is
// computed from Start/End time instead of the fixed per-category value.
// If End Time is earlier than Start Time, assumes it crosses midnight.
function _resolveDurationFromForm(boss, dateStr, startTimeStr, endTimeId) {
  if (!MANUAL_DURATION_BOSSES.includes(boss)) return { durationMinutes: _durationForBoss(boss) };
  const endTimeStr = document.getElementById(endTimeId).value;
  if (!endTimeStr) return { error: 'End time is required for Maintenance.' };
  const startAt = _composeScheduledAtIso(dateStr, startTimeStr, 'local');
  const endAt   = _composeScheduledAtIso(dateStr, endTimeStr, 'local');
  let diffMin = Math.round((new Date(endAt) - new Date(startAt)) / 60000);
  if (diffMin <= 0) diffMin += 24 * 60; // crossed midnight
  if (diffMin <= 0) return { error: 'End time must be after start time.' };
  return { durationMinutes: diffMin };
}

function submitCreateEvent(returnDate) {
  const boss = document.getElementById('evt-boss').value;
  const dateStr = document.getElementById('evt-date').value;
  const timeStr = document.getElementById('evt-time').value;
  const notes = document.getElementById('evt-notes').value.trim();
  const summoned = !!document.getElementById('evt-summon')?.checked;
  const scheduledAt = _composeScheduledAtIso(dateStr, timeStr, 'local');
  if (!scheduledAt) { toast('Date and time are required.', 'error'); return; }

  const dur = _resolveDurationFromForm(boss, dateStr, timeStr, 'evt-end-time');
  if (dur.error) { toast(dur.error, 'error'); return; }
  const durationMinutes = dur.durationMinutes;

  const btn = document.getElementById('evt-submit-btn');
  btn.disabled = true; btn.textContent = 'Creating…';

  // A second summon of the same boss within 5 minutes comes back as
  // needsConfirm — ask whether it's genuinely a separate summon (two players
  // summoning back to back) or just the same one being logged twice.
  const send = confirmSeparate => API.write('create_event', { boss, scheduledAt, durationMinutes, notes, summoned, confirmSeparate }, ['get_events', 'get_schedule', 'get_active_summons']).then(res => {
    if (res.needsConfirm) {
      if (confirm(`A summoned ${boss} was already created at ${fmtTime(res.existingAt)}.\n\nPress OK only if this is a SEPARATE second summon. Press Cancel if it's the same one — it's already on the schedule.`)) return send(true);
      btn.disabled = false; btn.textContent = '📅 Create';
      return;
    }
    if (res.success) {
      toast(summoned ? 'Summon created.' : 'Event created.', 'success');
      _afterEventWrite().then(() => {
        _renderCalendarGrid();
        if (returnDate) openDayView(returnDate); else closeModal();
      });
    } else { toast(res.error || 'Error', 'error'); btn.disabled = false; btn.textContent = '📅 Create'; }
  }).catch(() => { toast('Network error', 'error'); btn.disabled = false; btn.textContent = '📅 Create'; });
  send(false);
}

// dayViewDate: 'YYYY-MM-DD' of the day-view this was opened from, if any —
// used to return there after Save/Delete/Back instead of just closing.
// Reached only via the Event Details screen's "⋯ → Edit" menu item, so
// this is admin-only now (Details covers the read-only view for everyone,
// including the live "Submit Attendance" shortcut). Back returns to
// Details rather than the day view, since that's where Edit was opened from.
function openEventModal(eventId, dayViewDate) {
  const ev = (window._events || []).find(e => e.id === eventId);
  if (!ev) return;
  const back = `openEventDetails('${eventId}','${dayViewDate||''}')`;

  if (!App.user.isAdmin || ev.isRecurring) { openEventDetails(eventId, dayViewDate); return; }

  const bosses = ev.summoned ? SUMMONABLE_BOSSES.filter(b => _allBossNames().includes(b)) : _eventBossOptions();
  const start = new Date(ev.scheduledAt);
  const dateVal = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}-${String(start.getDate()).padStart(2,'0')}`;
  const timeVal = `${String(start.getHours()).padStart(2,'0')}:${String(start.getMinutes()).padStart(2,'0')}`;
  const end = new Date(start.getTime() + (Number(ev.durationMinutes) || 60) * 60000);
  const endTimeVal = `${String(end.getHours()).padStart(2,'0')}:${String(end.getMinutes()).padStart(2,'0')}`;

  showModal(`
    <div class="modal-title">✏️ Edit Event</div>
    <div class="form-group">
      <label class="form-label">Boss / Mini</label>
      ${_renderIconSelect('evt-edit-boss', bosses, ev.boss, '_evtBossChanged()')}
    </div>
    ${ev.summoned ? `<div id="evt-edit-summoned-flag" style="font-size:.78rem;color:#e6a842;margin:-.25rem 0 .75rem">✨ Summoned boss — attendance is open for 1 hour from the time below.</div>` : ''}
    <div class="form-group" id="evt-edit-death-group" style="display:none">
      <label class="form-label">Enter Death Time</label>
      <input type="datetime-local" class="form-input" id="evt-edit-death-time">
      <p style="font-size:.75rem;color:var(--text-muted);margin:.35rem 0 0">Sets Date/Time below to this boss's respawn time automatically. You can still edit Date/Time directly instead.</p>
    </div>
    <div class="form-group">
      <label class="form-label">Date</label>
      <input type="date" class="form-input" id="evt-edit-date" value="${dateVal}">
    </div>
    <div style="display:flex;gap:.75rem">
      <div class="form-group" style="flex:1">
        <label class="form-label" id="evt-edit-time-label">Time</label>
        <input type="time" class="form-input" id="evt-edit-time" value="${timeVal}">
      </div>
      <div class="form-group" id="evt-edit-end-time-group" style="flex:1;display:none">
        <label class="form-label">End Time</label>
        <input type="time" class="form-input" id="evt-edit-end-time" value="${endTimeVal}">
      </div>
    </div>
    <p style="font-size:.75rem;color:var(--text-muted);margin:-.5rem 0 .75rem">Times use your device's local time zone.</p>
    <div class="form-group">
      <label class="form-label">Notes (optional)</label>
      <textarea class="form-textarea" id="evt-edit-notes" placeholder="Anything admins/members should know…">${escHtml(ev.notes || '')}</textarea>
    </div>
    <div style="font-size:.72rem;color:var(--text-muted);margin-bottom:.5rem">Created by ${escHtml(ev.createdBy)}${ev.source === 'discord_bot' ? ' · via Discord bot' : ''}</div>
    <div class="modal-actions">
      <button class="btn btn-danger" onclick="deleteEvent('${ev.id}','${dayViewDate||''}')">🗑 Delete</button>
      <button class="btn btn-secondary" onclick="${back}">Back</button>
      <button class="btn btn-primary" id="evt-edit-submit-btn" onclick="submitEditEvent('${ev.id}','${dayViewDate||''}')">💾 Save</button>
    </div>`);
  document.getElementById('evt-edit-death-time')?.addEventListener('input', () => _applyDeathTime('evt-edit'));
  document.getElementById('evt-edit-date')?.addEventListener('input', () => _applyScheduledTimeToDeath('evt-edit'));
  document.getElementById('evt-edit-time')?.addEventListener('input', () => _applyScheduledTimeToDeath('evt-edit'));
  _evtBossChanged();
}

function submitEditEvent(eventId, dayViewDate) {
  const boss = document.getElementById('evt-edit-boss').value;
  const dateStr = document.getElementById('evt-edit-date').value;
  const timeStr = document.getElementById('evt-edit-time').value;
  const notes = document.getElementById('evt-edit-notes').value.trim();
  const scheduledAt = _composeScheduledAtIso(dateStr, timeStr, 'local');
  if (!scheduledAt) { toast('Date and time are required.', 'error'); return; }

  const dur = _resolveDurationFromForm(boss, dateStr, timeStr, 'evt-edit-end-time');
  if (dur.error) { toast(dur.error, 'error'); return; }
  const durationMinutes = dur.durationMinutes;

  const btn = document.getElementById('evt-edit-submit-btn');
  btn.disabled = true; btn.textContent = 'Saving…';

  API.write('update_event', { eventId, boss, scheduledAt, durationMinutes, notes }, ['get_events', 'get_schedule', 'get_active_summons']).then(res => {
    if (res.success) {
      toast('Event updated.', 'success');
      _afterEventWrite().then(() => {
        _renderCalendarGrid();
        if (dayViewDate) openDayView(dayViewDate); else closeModal();
      });
    } else { toast(res.error || 'Error', 'error'); btn.disabled = false; btn.textContent = '💾 Save'; }
  }).catch(() => { toast('Network error', 'error'); btn.disabled = false; btn.textContent = '💾 Save'; });
}

function deleteEvent(eventId, dayViewDate) {
  if (!confirm('Delete this event?')) return;
  API.write('delete_event', { eventId }, ['get_events', 'get_schedule', 'get_active_summons']).then(res => {
    if (res.success) {
      toast('Event deleted.', 'success');
      _afterEventWrite().then(() => {
        _renderCalendarGrid();
        if (dayViewDate) openDayView(dayViewDate); else closeModal();
      });
    } else toast(res.error || 'Error', 'error');
  }).catch(() => toast('Network error', 'error'));
}

// Renders a small boss thumbnail — the boss's sprite image if we have one
// in BOSS_SPRITES, falling back to its config-defined emoji so nothing
// ever renders blank for a boss we haven't added art for yet.
function _bossThumbHtml(bossName) {
  const sprite = BOSS_SPRITES[bossName];
  if (sprite) {
    return `<span class="boss-row-thumb"><img src="${sprite}" alt="${escHtml(bossName)}" onerror="this.parentElement.innerHTML='${_bossEmoji(bossName).replace(/'/g, "\\'")}'"></span>`;
  }
  return `<span class="boss-row-thumb"><span class="boss-row-emoji">${_bossEmoji(bossName)}</span></span>`;
}

function _bossEmoji(bossName) {
  for (const cat of (App.config?.bossCategories || [])) {
    const b = cat.bosses.find(x => x.name === bossName);
    if (b) return b.emoji;
  }
  return '⚔️';
}

// Formats the raw `drops` payload — usually a JSON string like
// '[{"itemName":"Actaemon Horn","qty":1}]' — into a readable "Item ×2, Item"
// string for the Drops table cell, instead of dumping raw JSON on screen.
function _fmtDropsCell(dropsRaw) {
  if (!dropsRaw) return '—';
  let items = dropsRaw;
  if (typeof dropsRaw === 'string') {
    try { items = JSON.parse(dropsRaw); } catch(e) { return escHtml(dropsRaw); }
  }
  if (!Array.isArray(items) || !items.length) return '—';
  return items.map(d => {
    const qty = Number(d.qty) || 1;
    return escHtml(d.itemName || '') + (qty > 1 ? ` ×${qty}` : '');
  }).join(', ');
}

function renderDrops() {
  const el = document.getElementById('view-drops');

  // Skeleton table — 5 shimmer rows
  el.innerHTML = `
    <div class="section-title">💎 Boss Runs</div>
    <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:1rem">Click any row to review, edit participants & confirm drops.</p>
    ${Skeleton.table('', [20, 18, 28, 15, 12], 6)}`;

  _loadGroupedRuns(5);
}

// Fetches and renders the boss-runs table for the last `days` days.
// Starts at 5 (see renderDrops) and grows 5 days at a time via the
// "Show more" button below the table — each depth is its own cache key
// (see Cache.key), so growing the window is a fresh, smaller-than-before
// backend query rather than re-fetching everything from scratch.
function _loadGroupedRuns(days) {
  const el = document.getElementById('view-drops');
  window._runsDaysLoaded = days;

  API.read('get_grouped_runs', { days }).then(runs => {
    window._runs = runs || [];
    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap">
        <div class="section-title" style="margin-bottom:0">💎 Boss Runs</div>
      </div>
      <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:1rem">Click any row to review, edit participants & confirm drops. Showing the last ${days} day${days===1?'':'s'}.</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Timestamp</th><th>Boss</th><th>Drops</th><th>Participants</th><th>Status</th></tr></thead>
          <tbody>
            ${!(runs||[]).length
              ? `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:2rem">No boss runs recorded in this period.</td></tr>`
              : runs.map((r,i) => `
                <tr onclick="openRunModal(${i})">
                  <td style="font-size:.8rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(r.windowStart)}<br><span style="font-size:.72rem">${fmtTime(r.windowStart)}</span></td>
                  <td><span class="boss-row-name">${_bossThumbHtml(r.boss)}<strong>${r.boss}</strong>${_summonBadge(r.summoned)}</span></td>
                  <td style="font-size:.82rem;color:var(--text-secondary);max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_fmtDropsCell(r.drops)}</td>
                  <td><span style="color:var(--gold)">${r.participantCount}</span> players</td>
                  <td><span class="status ${r.status==='Confirmed'?'status-confirmed':'status-pending'}">${r.status}</span></td>
                </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:center;margin-top:1rem">
        <button class="btn btn-secondary" id="drops-load-more-btn" onclick="_loadMoreRuns()">Show 5 more days</button>
      </div>`;
  });
}

function _loadMoreRuns() {
  const btn = document.getElementById('drops-load-more-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  _loadGroupedRuns((window._runsDaysLoaded || 5) + 5);
}

function toggleDropQty(cb) {
  const qtyInput = cb.closest('label').querySelector('.drop-qty');
  if (cb.checked) {
    qtyInput.disabled = false;
    qtyInput.style.opacity = '1';
    if (!qtyInput.value || qtyInput.value === '0') qtyInput.value = '1';
  } else {
    qtyInput.disabled = true;
    qtyInput.style.opacity = '.35';
    qtyInput.value = '0';
  }
}

function openRunModal(idx) {
  const run = window._runs[idx];
  const drops = App.config.bossDrops[run.boss] || [];
  let savedDrops = [];
  try { savedDrops = run.drops ? JSON.parse(run.drops) : []; } catch(e) {}

  showModal(`
    <div class="modal-title" style="display:flex;align-items:center">${_bossThumbHtml(run.boss)} ${run.boss}${_summonBadge(run.summoned)} — ${fmtDate(run.windowStart)} ${fmtTime(run.windowStart)}</div>
    <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:1rem">
      <span style="font-size:.82rem;color:var(--text-secondary)">Window: ${fmtTime(run.windowStart)} – ${fmtTime(run.windowEnd)}</span>
      <span class="status ${run.status==='Confirmed'?'status-confirmed':'status-pending'}">${run.status}</span>
    </div>
    <div style="margin-bottom:1rem">
      <div class="form-label" style="margin-bottom:.5rem">Submissions (uncheck a character to exclude them from the loot split)</div>
      <div id="modal-participants" style="display:flex;flex-direction:column;gap:.35rem;max-height:220px;overflow-y:auto;padding:.5rem;background:var(--bg-raised);border-radius:var(--radius);border:1px solid var(--border)">
        ${(run.submissions || run.participants).map(p => `
          <div style="display:flex;align-items:center;gap:.5rem;font-size:.9rem">
            <label style="display:flex;align-items:center;gap:.5rem;cursor:${App.user.isDropsHandler ? 'pointer' : 'default'};flex:1;min-width:0">
              <input type="checkbox" class="part-check" data-charid="${p.charId}" value="${p.charId}" data-ign="${p.ign}" data-email="${p.email}" checked ${App.user.isDropsHandler ? 'onchange="_syncPartCheckboxes(this)"' : 'disabled'} style="accent-color:var(--gold);flex-shrink:0">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(p.ign)}${p.manuallyAdded ? ' <span style="font-size:.7rem;color:var(--text-muted)">(added by admin)</span>' : ''}</span>
              ${p.ts ? `<span style="font-size:.75rem;color:var(--text-muted);flex-shrink:0;margin-left:auto">${fmtDate(p.ts)} ${fmtTime(p.ts)}</span>` : ''}
            </label>
            ${App.user.isDropsHandler ? `<button type="button" class="btn btn-sm btn-secondary" style="padding:.15rem .4rem;flex-shrink:0" title="Move this submission to a different run" onclick="openReassignSubmission(${idx}, '${p.attendanceId}', '${String(p.ign).replace(/'/g, "\\'")}')">↔</button>` : ''}
            ${App.user.isDropsHandler ? `<button type="button" class="btn btn-sm btn-danger" style="padding:.15rem .5rem;flex-shrink:0" title="Delete this submission (also removes the points it earned)" onclick="removeRunParticipant(${idx}, '${p.attendanceId}', '${String(p.ign).replace(/'/g, "\\'")}')">🗑</button>` : ''}
          </div>`).join('')}
      </div>
      ${App.user.isDropsHandler ? `
      <div style="margin-top:.5rem;position:relative">
        <input type="text" class="form-input" id="add-participant-search" placeholder="+ Add attendee (search character name)…" autocomplete="off" oninput="_filterAddParticipant(${idx})">
        <div id="add-participant-results" style="display:none;position:absolute;left:0;right:0;top:100%;margin-top:2px;background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:var(--radius);max-height:180px;overflow-y:auto;z-index:20"></div>
      </div>` : App.user.isAdmin ? `<p style="font-size:.75rem;color:var(--text-muted);margin-top:.5rem">Only a Drops Handler or Super Admin can edit attendees.</p>` : ''}
    </div>
    <div class="form-group">
      <div class="form-label">Items Dropped</div>
      <div style="display:flex;flex-direction:column;gap:.35rem">
        ${drops.map(item => {
          const saved = savedDrops.find(d => d.itemName === item);
          const locked = !App.user.isDropsHandler;
          return `<label style="display:flex;align-items:center;gap:.75rem;font-size:.9rem;cursor:${locked ? 'default' : 'pointer'}">
            <input type="checkbox" class="drop-check" value="${item}" ${saved?'checked':''} ${locked?'disabled':''} style="accent-color:var(--gold)" onchange="toggleDropQty(this)">
            <span style="flex:1">${item}</span>
            <input type="number" min="0" max="99" value="${saved?.qty||0}" class="form-input drop-qty" data-item="${item}" style="width:60px;padding:.3rem .5rem;font-size:.85rem;opacity:${(saved && !locked)?1:.35}" ${(saved && !locked)?'':'disabled'}>
          </label>`;
        }).join('')}
      </div>
    </div>
    <div class="form-group">
      <label class="form-label">Notes (internal only)</label>
      <textarea class="form-textarea" id="modal-notes" placeholder="Optional admin notes…" ${App.user.isDropsHandler?'':'disabled'}>${run.notes||''}</textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" id="confirm-run-cancel-btn" onclick="closeModal()">Cancel</button>
      ${!App.user.isDropsHandler
        ? `<button class="btn btn-secondary" disabled title="Only a Drops Handler or Super Admin can confirm runs" style="opacity:.45;cursor:not-allowed;">🔒 Drops Handler only</button>`
        : `<button class="btn btn-primary" id="confirm-run-btn" onclick="submitRunConfirm(${idx})">${run.runId ? '💾 Save Changes' : '✓ Confirm Run'}</button>`}
    </div>`);
}

// Flattens get_roster (members -> characters) into a single searchable
// list, cached on window so repeated keystrokes don't refetch.
// Rank IGN search results: exact match first, then names that start with the
// query, then names that merely contain it (shorter names first within a tier).
// Without this, a one-letter IGN like "L" is buried under every name containing
// "l" and falls off the end of the capped result list.
function _rankIgnMatches(list, q, limit) {
  const score = c => {
    const n = String(c.ign || '').toLowerCase();
    return n === q ? 0 : n.startsWith(q) ? 1 : 2;
  };
  return list
    .filter(c => String(c.ign || '').toLowerCase().includes(q))
    .sort((a, b) => score(a) - score(b) || String(a.ign).length - String(b.ign).length || String(a.ign).localeCompare(String(b.ign)))
    .slice(0, limit);
}

function _allCharactersFlat() {
  if (window._allCharsFlat) return Promise.resolve(window._allCharsFlat);
  return API.read('get_roster').then(roster => {
    const flat = [];
    (roster || []).forEach(m => (m.characters || []).forEach(c => flat.push({ charId: c.charId, ign: c.ign, email: m.email })));
    window._allCharsFlat = flat;
    return flat;
  });
}

function _filterAddParticipant(idx) {
  const input = document.getElementById('add-participant-search');
  const box   = document.getElementById('add-participant-results');
  const q     = input.value.trim().toLowerCase();
  if (!q) { box.style.display = 'none'; box.innerHTML = ''; return; }

  const run = window._runs[idx];
  const existingIds = new Set(run.participants.map(p => p.charId));

  _allCharactersFlat().then(flat => {
    const matches = _rankIgnMatches(flat.filter(c => !existingIds.has(c.charId)), q, 8);
    if (!matches.length) { box.innerHTML = `<div style="padding:.6rem .75rem;font-size:.85rem;color:var(--text-muted)">No match</div>`; box.style.display = 'block'; return; }
    box.innerHTML = matches.map(c => `
      <div class="add-participant-row" style="padding:.5rem .75rem;font-size:.88rem;cursor:pointer;border-bottom:1px solid var(--border)" onclick="addRunParticipant(${idx}, '${c.charId}', '${String(c.ign).replace(/'/g,"\\'")}')">${escHtml(c.ign)}</div>`).join('');
    box.style.display = 'block';
  });
}

function addRunParticipant(idx, charId, ign) {
  const run = window._runs[idx];
  const box = document.getElementById('add-participant-results');
  if (box) { box.style.display = 'none'; }

  API.write('add_run_participant', { boss: run.boss, windowStart: run.windowStart, eventId: run.eventId || '', runId: run.runId, charId },
    ['get_grouped_runs', 'get_leaderboard', 'get_roster', 'get_my_attendance']
  ).then(res => {
    if (res.success) {
      toast(`Added ${ign} (+${res.pointsAdded} pts)`, 'success');
      _reopenRunModal(run.boss, run.windowStart);
    } else {
      toast(res.error || 'Error', 'error');
    }
  }).catch(() => toast('Network error', 'error'));
}

// A character can have multiple submission rows in one run (e.g. Kooby
// Dic, which has no submission cooldown — see NO_COOLDOWN_BOSSES on the
// backend). The loot split is still per-character, not per-submission, so
// checking/unchecking any one of that character's rows should check/
// uncheck all of them together, rather than leaving the split state
// ambiguous.
function _syncPartCheckboxes(changedBox) {
  const charId = changedBox.dataset.charid;
  document.querySelectorAll(`.part-check[data-charid="${charId}"]`).forEach(cb => { cb.checked = changedBox.checked; });
}

// Moves one submission to a different existing run for the same boss —
// the Drops-page replacement for what used to be Attendance History's
// "Assign to run" tool. With event-anchored grouping this should rarely
// be needed (mis-grouping isn't really possible anymore), but it still
// matters for a wrong-boss correction or for Kooby Dic's legacy
// rolling-gap grouping. Reuses editAttendanceRow on the backend — same
// action the old tool called.
function openReassignSubmission(idx, attendanceId, ign) {
  const run = window._runs[idx];
  if (!attendanceId) { toast('Nothing to move — no attendance record found for this entry.', 'error'); return; }

  API.read('get_runs_for_boss', { boss: run.boss }).then(otherRuns => {
    const options = (otherRuns || []).filter(r => r.runId !== run.runId);
    showModal(`
      <div class="modal-title">Move ${escHtml(ign)}'s submission</div>
      <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:1rem">Move this ${escHtml(run.boss)} submission to a different confirmed run, or detach it entirely.</p>
      <div class="form-group">
        <label class="form-label">Target run</label>
        <select class="form-input" id="reassign-target">
          <option value="">— Detach (not confirmed / unlinked) —</option>
          ${options.map(r => `<option value="${r.runId}">${fmtDate(r.windowStart)} ${fmtTime(r.windowStart)}</option>`).join('')}
        </select>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" id="reassign-submit-btn" onclick="submitReassignSubmission(${idx}, '${attendanceId}')">Move</button>
      </div>`);
  });
}

function submitReassignSubmission(idx, attendanceId) {
  const run = window._runs[idx];
  const runId = document.getElementById('reassign-target').value;
  const btn = document.getElementById('reassign-submit-btn');
  btn.disabled = true; btn.textContent = 'Moving…';

  API.write('edit_attendance_row', { attendanceId, runId },
    ['get_grouped_runs', 'get_leaderboard', 'get_char_attendance', 'get_my_attendance', 'get_inventory']
  ).then(res => {
    if (res.success) { toast('Submission moved.', 'success'); _reopenRunModal(run.boss, run.windowStart); }
    else { toast(res.error || 'Error', 'error'); btn.disabled = false; btn.textContent = 'Move'; }
  }).catch(() => { toast('Network error', 'error'); btn.disabled = false; btn.textContent = 'Move'; });
}

function removeRunParticipant(idx, attendanceId, ign) {
  if (!attendanceId) { toast('Nothing to remove — no attendance record found for this entry.', 'error'); return; }
  if (!confirm(`Remove ${ign} from this run? This also removes the points they earned for it.`)) return;
  const run = window._runs[idx];

  API.write('delete_attendance', { id: attendanceId },
    ['get_grouped_runs', 'get_leaderboard', 'get_roster', 'get_my_attendance', 'get_char_attendance', 'get_inventory']
  ).then(res => {
    if (res.success) {
      toast(`Removed ${ign}.`, 'success');
      _reopenRunModal(run.boss, run.windowStart);
    } else {
      toast(res.error || 'Error', 'error');
    }
  }).catch(() => toast('Network error', 'error'));
}

// Re-fetches grouped runs after an add/remove and reopens the modal for
// the same run so the participant list reflects the change immediately.
function _reopenRunModal(boss, windowStart) {
  // Re-fetch at whatever depth is currently loaded (not the default 5
  // days) so a run further back than that doesn't vanish out from under
  // an open modal, and so window._runs indices stay in sync with what's
  // actually rendered behind it.
  const days = window._runsDaysLoaded || 5;
  API.read('get_grouped_runs', { days }).then(runs => {
    window._runs = runs || [];
    const newIdx = window._runs.findIndex(r => r.boss === boss && r.windowStart === windowStart);
    if (newIdx >= 0) openRunModal(newIdx); else closeModal();
    _loadGroupedRuns(days);
  });
}

function submitRunConfirm(idx) {
  const run  = window._runs[idx];
  const btn  = document.getElementById('confirm-run-btn');
  const cancelBtn = document.getElementById('confirm-run-cancel-btn');
  btn.disabled = true; btn.textContent = '⏳ Confirming…';
  if (cancelBtn) cancelBtn.disabled = true;
  // Block click-outside-to-close for the duration of the save too — same
  // forceAck flag the duplicate-attendance modal uses — so there's no way
  // to dismiss the modal mid-save from either the Cancel button or the
  // overlay while a confirm is actually in flight.
  const overlay = document.getElementById('modal-overlay');
  const prevForceAck = overlay.dataset.forceAck;
  overlay.dataset.forceAck = '1';

  const checkedIds   = new Set([...document.querySelectorAll('.part-check:checked')].map(cb => cb.value));
  const renderedIds  = new Set(run.participants.map(p => p.charId));
  const participants = [...document.querySelectorAll('.part-check:checked')].map(cb => ({ charId:cb.value, ign:cb.dataset.ign, email:cb.dataset.email }));
  const drops         = [...document.querySelectorAll('.drop-check:checked')].map(cb => ({ itemName:cb.value, qty:Number(document.querySelector(`.drop-qty[data-item="${cb.value}"]`)?.value)||1 }));
  const notes         = document.getElementById('modal-notes').value;

  // Re-fetch grouped runs right before submitting and fold in anyone who
  // submitted attendance for this boss/window after the modal's snapshot
  // was taken — but only if they were never rendered as a checkbox at all
  // (a genuinely new straggler), never someone the admin actively
  // unchecked to exclude them. The backend has its own backstop for this
  // same race (see linkAttendanceToRun/confirmRun), so this is just
  // belt-and-suspenders to shrink the window and keep the success toast
  // reflecting who actually got included.
  // Same depth the Drops page already has loaded (and cached) — the run being
  // confirmed is by definition inside it. The old no-argument call meant the
  // 30-day default, a ~4.6 MB fetch after every cache bust (i.e. every confirm).
  API.read('get_grouped_runs', { days: window._runsDaysLoaded || 5 }).then(freshRuns => {
    const fresh = (freshRuns || []).find(r => r.boss === run.boss && r.windowStart === run.windowStart);
    if (fresh) {
      fresh.participants.forEach(p => {
        if (!renderedIds.has(p.charId) && !checkedIds.has(p.charId)) {
          participants.push({ charId: p.charId, ign: p.ign, email: p.email });
        }
      });
    }
    return API.write('confirm_run',
      { runData: { boss:run.boss, windowStart:run.windowStart, eventId:run.eventId || '', participants, drops, notes, existingRunId:run.runId } },
      ['get_grouped_runs', 'get_inventory']
    );
  }).then(res => {
    if (res.success) { toast('Run confirmed & inventory updated!', 'success'); closeModal(); _loadGroupedRuns(window._runsDaysLoaded || 5); }
    else {
      toast(res.error||'Error', 'error');
      btn.disabled=false; btn.textContent='✓ Confirm Run';
      if (cancelBtn) cancelBtn.disabled = false;
      overlay.dataset.forceAck = prevForceAck;
    }
  }).catch(() => {
    toast('Network error', 'error');
    btn.disabled=false; btn.textContent='✓ Confirm Run';
    if (cancelBtn) cancelBtn.disabled = false;
    overlay.dataset.forceAck = prevForceAck;
  });
}

// ============================================================
//  KOS LIST  (merged with the war-point enemy list)
//  Everyone can read it. PK Officers and admin-or-above can edit it.
//  One table per guild; every row is one enemy account with its own war
//  points (a sub account is just another row). Editing works on a draft that
//  is saved in one go, which posts a single announcement.
// ============================================================
// Class text <-> weapon image. The database stores the text key; the table only
// shows the image. `order` is the sort order (Warrior, Ranger, Magician, Breaker).
const KOS_CLASSES = {
  warrior:  { label: 'Warrior',  order: 0, img: '/icons/classes/warrior.png'  },
  ranger:   { label: 'Ranger',   order: 1, img: '/icons/classes/ranger.png'   },
  magician: { label: 'Magician', order: 2, img: '/icons/classes/magician.png' },
  breaker:  { label: 'Breaker',  order: 3, img: '/icons/classes/breaker.png'  },
};

// Guild logo lookup. Icon files live at /icons/guilds/<file>. A guild can name its
// own file (set in the guild editor); otherwise the guild name is matched here
// (lowercase, letters only) so "Revolution" and "Revo" both resolve to revo_symbol.png.
const KOS_GUILD_ICONS = {
  champions:  'champions_symbol.png',
  faithless:  'faithless_symbol.png',
  fear:       'fear_symbol.png',
  mercy:      'mercy_symbol.png',
  revolution: 'revo_symbol.png',
  revo:       'revo_symbol.png',
};
function _kosGuildIconSrc(name, file) {
  if (file) return `/icons/guilds/${file}`;
  const key = (name || '').toLowerCase().replace(/[^a-z]/g, '');
  const f = KOS_GUILD_ICONS[key];
  return f ? `/icons/guilds/${f}` : null;
}

let _kosBase = null;      // last model loaded from the server (the read-only view)
let _kosDraft = null;     // working copy while editing
let _kosMeta = null;      // { version, updatedAt, updatedByIgn }
let _kosEditing = false;
let _kosSort = { key: 'name', dir: 1 };
let _kosSeq = 0;

// Server shape -> view/draft model. `ref` is a stable handle inside the editor:
// the real key/id for saved things, a temporary one for things added in this edit.
function _kosModel(srv) {
  return {
    guilds: (srv.guilds || []).map(g => ({ ref: String(g.id), id: g.id, name: g.name, icon: g.icon || '' })),
    rows: (srv.enemies || []).map(e => ({
      ref: e.key, key: e.key, name: e.name, cls: e.cls || '', level: e.level ?? null, points: Number(e.points) || 0,
      gref: e.guildId === null || e.guildId === undefined ? '' : String(e.guildId), mainRef: e.mainKey || '',
    })),
  };
}
const _kosCur = () => (_kosEditing ? _kosDraft : _kosBase);
const _kosRow = ref => _kosCur().rows.find(r => r.ref === ref);
const _kosGuild = gref => _kosCur().guilds.find(g => g.ref === gref);
const _kosCanEdit = () => !!(App.user && (App.user.canEditKos || App.user.isAdmin));

function renderKos() {
  const el = document.getElementById('view-kos');
  el.innerHTML = `<div class="section-title">☠️ KOS List</div>${Skeleton.cards('', 2)}`;
  API.read('war_kos_get').then(kos => {
    if (!kos || kos.error || !Array.isArray(kos.guilds)) {
      el.innerHTML = `<div class="section-title">☠️ KOS List</div>
        <div class="card"><div class="empty-state"><span class="empty-state-icon">⚠️</span>
          Could not load the KOS list${kos && kos.error ? `: ${escHtml(typeof kos.error === 'string' ? kos.error : JSON.stringify(kos.error))}` : ''}.
          <br><span style="font-size:.8rem;color:var(--text-muted)">If this is a fresh deploy, make sure the KOS migration SQL has been run in the war project.</span>
        </div></div>`;
      return;
    }
    _kosBase = _kosModel(kos);
    _kosMeta = { version: kos.version, updatedAt: kos.updatedAt || null, updatedByIgn: kos.updatedByIgn || null };
    _kosEditing = false; _kosDraft = null;
    _renderKosView();
  }).catch(() => {
    el.innerHTML = `<div class="section-title">☠️ KOS List</div><div class="card"><div class="empty-state"><span class="empty-state-icon">⚠️</span>Network error loading the KOS list.</div></div>`;
  });
}

function _kosClassImg(cls, size) {
  const c = KOS_CLASSES[cls];
  if (!c) return `<span class="kos-class-none" title="Class not set">—</span>`;
  // If the image file is missing, fall back to the class's first letter so the table still reads.
  return `<img class="kos-class-img" src="${c.img}" alt="${c.label}" title="${c.label}" style="width:${size || 26}px;height:${size || 26}px"
    onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'kos-class-fallback',title:'${c.label}',textContent:'${c.label[0]}'}))">`;
}
function _kosGuildIconHtml(g, size) {
  const src = g ? _kosGuildIconSrc(g.name, g.icon) : null;
  const s = size || 20;
  return src ? `<img src="${src}" alt="" class="kos-guild-icon" style="width:${s}px;height:${s}px" onerror="this.style.display='none'">` : '';
}

function _kosSortedRows(rows) {
  const { key, dir } = _kosSort;
  const val = r => key === 'name' ? r.name.toLowerCase()
    : key === 'level' ? r.level
    : key === 'points' ? r.points
    : (KOS_CLASSES[r.cls] ? KOS_CLASSES[r.cls].order : null);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  return rows.slice().sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return byName(a, b);
    if (x == null) return 1;            // blanks always sink to the bottom
    if (y == null) return -1;
    const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return c ? c * dir : byName(a, b);
  });
}
function kosSortBy(key) {
  _kosSort = { key, dir: _kosSort.key === key ? -_kosSort.dir : (key === 'points' || key === 'level' ? -1 : 1) };
  _renderKosView();
}

function _kosTableHtml(rows, guild, editing) {
  const arrow = k => _kosSort.key === k ? `<span class="kos-sort-arrow">${_kosSort.dir === 1 ? '▲' : '▼'}</span>` : '';
  const th = (k, label, cls) => `<th class="kos-sortable ${cls || ''}" onclick="kosSortBy('${k}')">${label}${arrow(k)}</th>`;
  if (!rows.length) return `<div class="kos-empty">No enemies in this guild yet.</div>`;
  const cur = _kosCur();
  const guildCell = `<div class="kos-guild-cell">${_kosGuildIconHtml(guild, 22)}<span>${escHtml(guild ? guild.name : 'Unassigned')}</span></div>`;
  return `<div class="table-scroll kos-scroll"><table class="data-table kos-table">
    <thead><tr>
      <th class="kos-c-guild">Guild</th>
      ${th('name', 'Name', 'kos-c-name')}${th('class', 'Class', 'kos-c-class')}${th('level', 'Lvl', 'kos-c-lvl')}
      <th class="kos-c-info">Info</th>${th('points', 'Pts', 'kos-c-pts')}${editing ? '<th class="kos-c-edit"></th>' : ''}
    </tr></thead>
    <tbody>${_kosSortedRows(rows).map(r => {
      const main = r.mainRef ? cur.rows.find(x => x.ref === r.mainRef) : null;
      return `<tr>
        <td class="kos-c-guild">${guildCell}</td>
        <td class="kos-c-name"><div class="kos-name">${escHtml(r.name)}</div>${main ? `<div class="kos-sub-tag">sub of ${escHtml(main.name)}</div>` : ''}</td>
        <td class="kos-c-class">${_kosClassImg(r.cls)}</td>
        <td class="kos-c-lvl">${r.level ?? '—'}</td>
        <td class="kos-c-info"><button class="kos-info-btn" title="Profile" onclick="kosInfoModal('${escHtml(r.ref)}')">i</button></td>
        <td class="kos-c-pts">${r.points}</td>
        ${editing ? `<td class="kos-c-edit"><button class="btn btn-sm btn-secondary" title="Edit" onclick="kosRowModal('${escHtml(r.ref)}')">✏️</button>
          <button class="btn btn-sm btn-danger" title="Remove" onclick="kosRemoveRow('${escHtml(r.ref)}')">🗑</button></td>` : ''}
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function _renderKosView() {
  const el = document.getElementById('view-kos');
  const m = _kosCur();
  const editing = _kosEditing;
  const canEdit = _kosCanEdit();
  const groups = m.guilds.map(g => ({ guild: g, gref: g.ref, rows: m.rows.filter(r => r.gref === g.ref) }));
  const loose = m.rows.filter(r => !r.gref || !m.guilds.some(g => g.ref === r.gref));
  if (loose.length) groups.push({ guild: null, gref: '', rows: loose });

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.6rem;margin-bottom:.4rem">
      <div class="section-title" style="margin-bottom:0">☠️ KOS List</div>
      ${canEdit ? (editing
        ? `<div style="display:flex;gap:.5rem;flex-wrap:wrap">
             <button class="btn btn-secondary" onclick="kosCancelEdit()">Cancel</button>
             <button class="btn btn-primary" onclick="kosConfirmSave()">💾 Save Changes</button>
           </div>`
        : `<button class="btn btn-secondary" onclick="kosStartEdit()">✏️ Edit</button>`) : ''}
    </div>
    ${_kosMeta && _kosMeta.updatedAt ? `<p style="color:var(--text-muted);font-size:.75rem;margin:.2rem 0 .8rem">Last updated ${fmtDate(_kosMeta.updatedAt)} ${fmtTime(_kosMeta.updatedAt)}${_kosMeta.updatedByIgn ? ` by ${escHtml(_kosMeta.updatedByIgn)}` : ''}</p>` : ''}
    ${editing ? `<div class="kos-edit-bar">
        <button class="btn btn-sm btn-secondary" onclick="kosGuildModal(null)">➕ Add guild</button>
        <button class="btn btn-sm btn-secondary" onclick="kosRowModal(null,'')">➕ Add enemy</button>
        <button class="btn btn-sm btn-secondary" onclick="kosBulkModal()">📋 Bulk import</button>
        ${App.user.isSuperAdmin ? `<button class="btn btn-sm btn-secondary" onclick="kosImportLegacy()" title="One-time copy of the old KOS list">📥 Import old KOS list</button>` : ''}
        <span style="font-size:.75rem;color:var(--text-muted)">Changes are only saved when you press Save Changes.</span>
      </div>` : ''}
    ${groups.length ? groups.map((gr, gi) => `
      <div class="kos-group">
        <div class="kos-group-head">
          <div class="kos-group-title">${_kosGuildIconHtml(gr.guild, 26)}<span>${escHtml(gr.guild ? gr.guild.name : 'Unassigned')}</span></div>
          <div style="display:flex;align-items:center;gap:.4rem">
            ${editing && gr.guild ? `
              <button class="btn btn-sm btn-secondary" title="Move up" ${gi === 0 ? 'disabled' : ''} onclick="kosMoveGuild('${escHtml(gr.gref)}',-1)">↑</button>
              <button class="btn btn-sm btn-secondary" title="Move down" onclick="kosMoveGuild('${escHtml(gr.gref)}',1)">↓</button>
              <button class="btn btn-sm btn-secondary" title="Rename / icon" onclick="kosGuildModal('${escHtml(gr.gref)}')">✏️</button>
              <button class="btn btn-sm btn-danger" title="Delete guild" onclick="kosRemoveGuild('${escHtml(gr.gref)}')">🗑</button>` : ''}
            ${editing ? `<button class="btn btn-sm btn-secondary" title="Add an enemy to this guild" onclick="kosRowModal(null,'${escHtml(gr.gref)}')">➕</button>` : ''}
            <span class="kos-count">${gr.rows.length}</span>
          </div>
        </div>
        ${_kosTableHtml(gr.rows, gr.guild, editing)}
      </div>`).join('')
      : `<div class="card"><div class="empty-state"><span class="empty-state-icon">☠️</span>The KOS list is empty.${canEdit ? ' Press Edit to add a guild.' : ''}</div></div>`}`;
}

// ── Info popup ──────────────────────────────────────────────
function kosInfoModal(ref) {
  const m = _kosCur();
  const r = _kosRow(ref);
  if (!r) return;
  const g = m.guilds.find(x => x.ref === r.gref) || null;
  const main = r.mainRef ? m.rows.find(x => x.ref === r.mainRef) : null;
  const subs = m.rows.filter(x => x.mainRef === r.ref);
  const line = x => `<div class="kos-info-line"><span>${_kosClassImg(x.cls, 20)}</span><strong>${escHtml(x.name)}</strong>
    <span style="color:var(--text-muted)">${x.level ? 'Lv ' + x.level : ''}</span><span style="margin-left:auto;color:var(--gold);font-weight:600">${x.points} pts</span></div>`;
  showModal(`
    <div class="modal-title" style="display:flex;align-items:center;gap:.5rem">${_kosGuildIconHtml(g, 26)}<span>${escHtml(r.name)}</span></div>
    <div class="kos-info-grid">
      <div><div class="kos-info-k">Guild</div><div>${escHtml(g ? g.name : 'Unassigned')}</div></div>
      <div><div class="kos-info-k">Class</div><div style="display:flex;align-items:center;gap:.4rem">${_kosClassImg(r.cls, 22)} ${KOS_CLASSES[r.cls] ? KOS_CLASSES[r.cls].label : '—'}</div></div>
      <div><div class="kos-info-k">Level</div><div>${r.level ?? '—'}</div></div>
      <div><div class="kos-info-k">War points</div><div style="color:var(--gold);font-weight:700">${r.points}</div></div>
    </div>
    ${_wq(main ? 'Main account' : 'Sub accounts')}
    ${main ? line(main) : (subs.length ? subs.map(line).join('') : `<div style="color:var(--text-muted);font-size:.85rem">No sub accounts listed.</div>`)}
    ${_wq('More')}
    <div class="kos-coming-soon">Coming soon</div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`);
}

// ── Editing ─────────────────────────────────────────────────
function kosStartEdit() {
  _kosDraft = JSON.parse(JSON.stringify(_kosBase));
  _kosEditing = true;
  _renderKosView();
}
function kosCancelEdit() {
  if (_kosChangeSummary().total && !confirm('Discard your unsaved KOS changes?')) return;
  _kosEditing = false; _kosDraft = null;
  _renderKosView();
}
function kosMoveGuild(gref, delta) {
  const a = _kosDraft.guilds, i = a.findIndex(g => g.ref === gref), j = i + delta;
  if (i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
  _renderKosView();
}
function kosRemoveGuild(gref) {
  const g = _kosGuild(gref);
  const n = _kosDraft.rows.filter(r => r.gref === gref).length;
  if (!g) return;
  if (!confirm(n ? `Delete the guild "${g.name}"? Its ${n} enemies will move to "Unassigned".` : `Delete the guild "${g.name}"?`)) return;
  _kosDraft.guilds = _kosDraft.guilds.filter(x => x.ref !== gref);
  _kosDraft.rows.forEach(r => { if (r.gref === gref) r.gref = ''; });
  _renderKosView();
}
function kosRemoveRow(ref) {
  const r = _kosRow(ref);
  if (!r) return;
  const subs = _kosDraft.rows.filter(x => x.mainRef === ref);
  if (!confirm(subs.length ? `Remove ${r.name}? Its ${subs.length} sub account(s) stay on the list as regular rows.` : `Remove ${r.name} from the KOS list?`)) return;
  _kosDraft.rows = _kosDraft.rows.filter(x => x.ref !== ref);
  _kosDraft.rows.forEach(x => { if (x.mainRef === ref) x.mainRef = ''; });
  _renderKosView();
}

function kosGuildModal(gref) {
  const g = gref ? _kosGuild(gref) : null;
  showModal(`
    <div class="modal-title">${g ? 'Edit' : 'Add'} guild</div>
    <div class="form-group"><label class="form-label">Guild name</label><input class="form-input" id="kg-name" maxlength="30" value="${escHtml(g ? g.name : '')}"></div>
    <div class="form-group"><label class="form-label">Icon file (optional, in /icons/guilds/)</label>
      <input class="form-input" id="kg-icon" maxlength="44" placeholder="e.g. puff_symbol.png" value="${escHtml(g ? g.icon : '')}"></div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="kosGuildSave('${g ? escHtml(g.ref) : ''}')">Save</button></div>`);
}
function kosGuildSave(gref) {
  const name = document.getElementById('kg-name').value.trim();
  const icon = document.getElementById('kg-icon').value.trim();
  if (!name) { toast('Enter a guild name.', 'error'); return; }
  if (icon && !/^[A-Za-z0-9_\-]{1,40}\.(png|webp|jpg|jpeg)$/.test(icon)) { toast('Icon must be a file name like puff_symbol.png', 'error'); return; }
  if (_kosDraft.guilds.some(g => g.ref !== gref && g.name.toLowerCase() === name.toLowerCase())) { toast('That guild already exists.', 'error'); return; }
  if (gref) { const g = _kosGuild(gref); g.name = name; g.icon = icon; }
  else _kosDraft.guilds.push({ ref: 'g:' + (++_kosSeq), id: null, name, icon });
  closeModal(); _renderKosView();
}

function kosRowModal(ref, presetGref) {
  const r = ref ? _kosRow(ref) : null;
  const d = _kosDraft;
  const hasSubs = r ? d.rows.some(x => x.mainRef === r.ref) : false;
  const gsel = r ? r.gref : (presetGref || '');
  showModal(`
    <div class="modal-title">${r ? 'Edit' : 'Add'} enemy</div>
    <div class="form-group"><label class="form-label">Name (in-game IGN)</label><input class="form-input" id="kr-name" maxlength="30" value="${escHtml(r ? r.name : '')}"></div>
    <div class="form-group"><label class="form-label">Guild</label>
      <select class="form-select" id="kr-guild"><option value="">Unassigned</option>
        ${d.guilds.map(g => `<option value="${escHtml(g.ref)}" ${g.ref === gsel ? 'selected' : ''}>${escHtml(g.name)}</option>`).join('')}</select></div>
    <div style="display:flex;gap:.6rem;flex-wrap:wrap">
      <div class="form-group" style="flex:1;min-width:130px"><label class="form-label">Class</label>
        <select class="form-select" id="kr-class"><option value="">—</option>
          ${Object.entries(KOS_CLASSES).map(([k, c]) => `<option value="${k}" ${r && r.cls === k ? 'selected' : ''}>${c.label}</option>`).join('')}</select></div>
      <div class="form-group" style="flex:1;min-width:90px"><label class="form-label">Level</label><input class="form-input" id="kr-level" type="number" min="1" max="999" step="1" value="${r && r.level != null ? r.level : ''}"></div>
      <div class="form-group" style="flex:1;min-width:110px"><label class="form-label">War points</label><input class="form-input" id="kr-pts" type="number" min="0" max="1000" step="1" value="${r ? r.points : ''}"></div>
    </div>
    <div style="font-size:.74rem;color:var(--text-muted);margin:-.3rem 0 .6rem">0 war points means "not valued yet": the Discord bot won't offer this enemy until it has points.</div>
    <div class="form-group"><label class="form-label">Main account (only if this is a sub account)</label>
      <select class="form-select" id="kr-main" ${hasSubs ? 'disabled' : ''}><option value="">— none, this is a main account —</option>
        ${d.rows.filter(x => !x.mainRef && (!r || x.ref !== r.ref)).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${escHtml(x.ref)}" ${r && r.mainRef === x.ref ? 'selected' : ''}>${escHtml(x.name)}</option>`).join('')}</select>
      ${hasSubs ? `<div style="font-size:.74rem;color:var(--text-muted);margin-top:.25rem">This account has sub accounts, so it can't be a sub itself.</div>` : ''}</div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="kosRowSave('${r ? escHtml(r.ref) : ''}')">Save</button></div>`);
}
function kosRowSave(ref) {
  const v = id => document.getElementById(id).value.trim();
  const name = v('kr-name');
  if (!name) { toast('Enter a name.', 'error'); return; }
  if (_kosDraft.rows.some(x => x.ref !== ref && x.name.toLowerCase() === name.toLowerCase())) { toast(`"${name}" is already on the list. Every account needs a unique name.`, 'error'); return; }
  const lvl = v('kr-level'), pts = v('kr-pts');
  if (lvl !== '' && !(/^\d+$/.test(lvl) && +lvl >= 1 && +lvl <= 999)) { toast('Level must be a whole number from 1 to 999.', 'error'); return; }
  if (pts !== '' && !(/^\d+$/.test(pts) && +pts <= 1000)) { toast('War points must be a whole number from 0 to 1000.', 'error'); return; }
  const data = { name, gref: v('kr-guild'), cls: v('kr-class'), level: lvl === '' ? null : +lvl, points: pts === '' ? 0 : +pts, mainRef: document.getElementById('kr-main').disabled ? '' : v('kr-main') };
  if (ref) Object.assign(_kosRow(ref), data);
  else _kosDraft.rows.push({ ref: 'r:' + (++_kosSeq), key: null, ...data });
  closeModal(); _renderKosView();
}

// ── Bulk import (paste rows, still needs Save Changes) ──────
function kosBulkModal() {
  showModal(`
    <div class="modal-title">Bulk import</div>
    <div style="font-size:.82rem;color:var(--text-secondary);margin-bottom:.5rem">One enemy per line: <code>name, guild, class, level, war points</code>. Tabs work too, so you can paste straight from a spreadsheet.
      Names already on the list are updated. Unknown guilds are created. Class is Warrior, Ranger, Magician or Breaker. Leave a column blank to leave it empty.</div>
    <textarea class="form-textarea" id="kb-text" style="min-height:160px" placeholder="Aim, Puff, Ranger, 53, 5&#10;Angela, Puff, Magician, 52, 4"></textarea>
    <div id="kb-err" style="color:var(--danger);font-size:.8rem;margin-top:.4rem;white-space:pre-line"></div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="kosBulkApply()">Add to draft</button></div>`);
}
function kosBulkApply() {
  const lines = document.getElementById('kb-text').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const errs = [], ops = [];
  lines.forEach((line, i) => {
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map(c => c.trim());
    if (i === 0 && /^name$/i.test(cells[0])) return;
    const [name, guild = '', cls = '', level = '', points = ''] = cells;
    const n = i + 1;
    if (!name || name.length > 30) { errs.push(`Line ${n}: name must be 1-30 characters.`); return; }
    const ck = cls ? Object.keys(KOS_CLASSES).find(k => k === cls.toLowerCase() || KOS_CLASSES[k].label.toLowerCase() === cls.toLowerCase()) : '';
    if (cls && !ck) { errs.push(`Line ${n} (${name}): unknown class "${cls}".`); return; }
    if (level && !(/^\d+$/.test(level) && +level >= 1 && +level <= 999)) { errs.push(`Line ${n} (${name}): level must be 1-999.`); return; }
    if (points && !(/^\d+$/.test(points) && +points <= 1000)) { errs.push(`Line ${n} (${name}): war points must be 0-1000.`); return; }
    ops.push({ name, guild: /^unassigned$/i.test(guild) ? '' : guild, cls: ck, level: level ? +level : null, points: points ? +points : 0 });
  });
  if (errs.length) { document.getElementById('kb-err').textContent = errs.slice(0, 12).join('\n') + (errs.length > 12 ? `\n…and ${errs.length - 12} more` : ''); return; }
  if (!ops.length) { document.getElementById('kb-err').textContent = 'Nothing to import.'; return; }
  let added = 0, updated = 0;
  ops.forEach(o => {
    let gref = '';
    if (o.guild) {
      let g = _kosDraft.guilds.find(x => x.name.toLowerCase() === o.guild.toLowerCase());
      if (!g) { g = { ref: 'g:' + (++_kosSeq), id: null, name: o.guild.slice(0, 30), icon: '' }; _kosDraft.guilds.push(g); }
      gref = g.ref;
    }
    const ex = _kosDraft.rows.find(x => x.name.toLowerCase() === o.name.toLowerCase());
    if (ex) { Object.assign(ex, { gref, cls: o.cls, level: o.level, points: o.points }); updated++; }
    else { _kosDraft.rows.push({ ref: 'r:' + (++_kosSeq), key: null, name: o.name, gref, cls: o.cls, level: o.level, points: o.points, mainRef: '' }); added++; }
  });
  closeModal(); _renderKosView();
  toast(`Draft updated: ${added} added, ${updated} updated. Press Save Changes to apply.`, 'success');
}

// ── One-time import of the old KOS list (super admin) ───────
async function kosImportLegacy() {
  if (!confirm('Copy the old KOS list into the new one? Individuals and their sub accounts become separate rows under "Unassigned" with 0 war points. Safe to run twice. Off-KOS entries are not copied.')) return;
  const res = await _warCall('war_kos_migrate_legacy');
  if (!res) return;
  Cache.bust('war_kos_get');
  toast(`Imported ${res.rowsAdded} rows and ${res.guildsAdded} guilds (${res.skipped} already existed).`, 'success');
  renderKos();
}

// ── Save ────────────────────────────────────────────────────
function _kosChangeSummary() {
  if (!_kosEditing || !_kosDraft) return { added: 0, changed: 0, removed: 0, guilds: 0, total: 0 };
  const b = _kosBase, d = _kosDraft;
  const bk = new Map(b.rows.map(r => [r.key, r]));
  let added = 0, changed = 0;
  d.rows.forEach(r => {
    const o = r.key ? bk.get(r.key) : null;
    if (!o) { added++; return; }
    if (['name', 'cls', 'level', 'points', 'gref', 'mainRef'].some(k => (o[k] ?? '') !== (r[k] ?? ''))) changed++;
  });
  const keep = new Set(d.rows.map(r => r.key).filter(Boolean));
  const removed = b.rows.filter(r => !keep.has(r.key)).length;
  const bg = b.guilds.map(g => `${g.id}|${g.name}|${g.icon}`).join(';'), dg = d.guilds.map(g => `${g.id}|${g.name}|${g.icon}`).join(';');
  const guilds = bg === dg ? 0 : 1;
  return { added, changed, removed, guilds, total: added + changed + removed + guilds };
}
function kosConfirmSave() {
  const s = _kosChangeSummary();
  if (!s.total) { toast('No changes to save.', 'error'); return; }
  showModal(`
    <div class="modal-title">Save KOS list changes?</div>
    <div style="font-size:.9rem;line-height:1.7">
      ${s.added ? `➕ ${s.added} enemy row(s) added<br>` : ''}${s.changed ? `✏️ ${s.changed} row(s) changed<br>` : ''}${s.removed ? `🗑 ${s.removed} row(s) removed<br>` : ''}${s.guilds ? `🏰 Guild list changed<br>` : ''}
    </div>
    <p style="color:var(--text-muted);font-size:.8rem;margin-top:.6rem">An announcement listing exactly what changed will be posted.</p>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Back</button>
      <button class="btn btn-primary" id="kos-save-btn" onclick="kosSubmitSave()">✓ Save & Post Announcement</button>
    </div>`);
}
function kosSubmitSave() {
  const btn = document.getElementById('kos-save-btn');
  btn.disabled = true; btn.textContent = '⏳ Saving…';
  const d = _kosDraft;
  const payload = {
    version: _kosMeta.version,
    guilds: d.guilds.map(g => ({ ref: g.ref, id: g.id, name: g.name, icon: g.icon })),
    enemies: d.rows.map(r => ({ ref: r.ref, key: r.key, name: r.name, cls: r.cls, level: r.level, points: r.points, gref: r.gref, mainRef: r.mainRef })),
  };
  const reset = () => { btn.disabled = false; btn.textContent = '✓ Save & Post Announcement'; };
  API.write('war_kos_save', payload, ['war_kos_get', 'get_announcements']).then(res => {
    if (res && res.success) {
      toast('KOS list updated — announcement posted.', 'success');
      closeModal();
      renderKos();
    } else { if (!res || res.error !== 'needs_login') toast((res && res.error) || 'Error', 'error'); reset(); }
  }).catch(() => { toast('Network error', 'error'); reset(); });
}

// ============================================================
//  INVENTORY
// ============================================================
function renderInventory() {
  const el = document.getElementById('view-inventory');
  // Super-admin-only page — nav entries are already hidden from plain
  // admins/members, but guard the render itself in case someone lands
  // here another way (stale bookmark, dev console, etc.).
  if (!App.user.isSuperAdmin) {
    el.innerHTML = `<div class="card"><div class="empty-state"><span class="empty-state-icon">🔒</span>Super admins only.</div></div>`;
    return;
  }

  // Show skeleton tiles immediately
  el.innerHTML = `<div class="section-title">🎒 Inventory</div>${Skeleton.inventory()}`;

  API.read('get_inventory').then(bossItems => {
    bossItems = bossItems || {};

    const allBossDrops = App.config.bossDrops || {};
    const merged = {};
    Object.keys(allBossDrops).forEach(boss => {
      if (!allBossDrops[boss].length) return;
      merged[boss] = {};
      allBossDrops[boss].forEach(itemName => {
        merged[boss][itemName] = (bossItems[boss]?.[itemName])
          ? bossItems[boss][itemName]
          : { totalQty: 0, available: 0, history: [], neverDropped: true };
      });
      if (bossItems[boss]) {
        Object.keys(bossItems[boss]).forEach(itemName => {
          if (!merged[boss][itemName]) merged[boss][itemName] = bossItems[boss][itemName];
        });
      }
    });

    const bossOrder = [];
    App.config.bossCategories.forEach(cat => cat.bosses.forEach(b => bossOrder.push(b.name)));
    const sortedBosses = Object.keys(merged).sort((a,b) => {
      const ai = bossOrder.indexOf(a), bi = bossOrder.indexOf(b);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });

    el.innerHTML = `<div class="section-title">🎒 Inventory</div>` +
      sortedBosses.map((boss, idx) => {
        const hasAvailable = Object.values(merged[boss]).some(d => !d.neverDropped && d.available > 0);
        const availCount   = Object.values(merged[boss]).reduce((s, d) => s + (d.available || 0), 0);
        return `
        <div class="inv-section">
          <div class="inv-section-title collapsible-header" onclick="toggleCollapsible(this)" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between">
            <span>${_bossThumbHtml(boss)}${boss}${availCount > 0 ? ` <span style="font-size:.75rem;color:var(--gold);margin-left:.5rem">${availCount} available</span>` : ''}</span>
            <span class="collapsible-arrow" style="font-size:.75rem;color:var(--text-secondary)">▼</span>
          </div>
          <div class="collapsible-body${idx === 0 ? '' : ' collapsed'}" style="max-height:${idx === 0 ? 'none' : '0'}">
            <div class="inv-grid" style="padding-top:.5rem">
              ${Object.entries(merged[boss]).map(([itemName, data]) => {
                const isNever   = data.neverDropped;
                const isSoldOut = !isNever && data.available === 0;
                const tileClass = isNever ? 'inv-tile never-dropped' : isSoldOut ? 'inv-tile sold-out' : 'inv-tile';
                const qtyLabel  = isNever ? 'Not Yet Dropped' : isSoldOut ? 'All Sold' : 'Available';
                const clickHandler = isNever ? '' : `onclick="openItemModal('${escHtml(boss)}','${escHtml(itemName)}')"`;
                const sprite = getItemSprite(itemName);
                const imgHtml = sprite
                  ? `<img src="${sprite}" alt="${escHtml(itemName)}" onerror="this.parentElement.textContent='🎁'">`
                  : '🎁';
                return `
                  <div class="${tileClass}" ${clickHandler} style="${isNever?'cursor:default;':''}">
                    <div class="inv-tile-img">${imgHtml}</div>
                    <div class="inv-tile-name">${itemName}</div>
                    <div class="inv-tile-qty">${isNever ? '—' : data.available}</div>
                    <div class="inv-tile-qty-label">${qtyLabel}</div>
                  </div>`;
              }).join('')}
            </div>
          </div>
        </div>`;
      }).join('');

    window._inventoryData = merged;
  });
}

function openItemModal(boss, itemName) {
  const data = window._inventoryData?.[boss]?.[itemName]; if (!data) return;
  _sellWinnerCharId = '';
  const modalSprite = getItemSprite(itemName);
  const modalIcon = modalSprite
    ? `<img src="${modalSprite}" alt="${escHtml(itemName)}" style="width:28px;height:28px;object-fit:contain;vertical-align:-6px;margin-right:.4rem" onerror="this.remove()">`
    : '🎁 ';
  showModal(`
    <div class="modal-title">${modalIcon}${itemName}</div>
    <div style="display:flex;gap:1.5rem;align-items:center;margin-bottom:1.5rem;flex-wrap:wrap">
      <div><div style="font-family:var(--font-display);font-size:3rem;color:var(--gold);line-height:1">${data.available}</div><div style="font-size:.78rem;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.1em">Available</div></div>
      <div><div style="font-family:var(--font-display);font-size:2rem;color:var(--text-secondary);line-height:1">${data.totalQty}</div><div style="font-size:.78rem;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.1em">Total Dropped</div></div>
    </div>
    <div style="display:flex;gap:.75rem;flex-wrap:wrap;align-items:flex-end;margin-bottom:1rem;padding:1rem;background:var(--bg-raised);border-radius:var(--radius);border:1px solid var(--border)">
      <div class="form-group" style="margin:0;flex:1;min-width:120px">
        <label class="form-label">Gold Per Item</label>
        <input class="form-input" id="item-gold-display" type="text" placeholder="e.g. 10,000" oninput="formatGoldInput(this)" inputmode="numeric">
        <input type="hidden" id="item-gold">
      </div>
      <div class="form-group" style="margin:0;flex:1;min-width:120px;position:relative">
        <label class="form-label">Winner (optional)</label>
        <input class="form-input" id="item-winner" placeholder="Search IGN…" autocomplete="off" oninput="_sellOnWinnerType(this.value)">
        <div id="item-winner-suggest" class="ps-suggest hidden"></div>
      </div>
    </div>
    <div id="sell-deduct-row" class="form-group hidden" style="margin-bottom:1rem">
      <label class="form-label">Points to Deduct from <span id="sell-deduct-ign" style="color:var(--gold)"></span></label>
      <input class="form-input" id="item-deduct-points" type="number" min="0" step="1" placeholder="e.g. 5" inputmode="numeric" style="max-width:160px">
      <div style="font-size:.75rem;color:var(--text-muted);margin-top:.3rem">Required since a character was selected — enter 0 if no points should be deducted for this win.</div>
    </div>
    <div style="font-size:.8rem;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--text-secondary);margin-bottom:.5rem">Drop History — select rows to sell</div>
    <div class="table-scroll" style="max-height:280px;overflow-y:auto">
      <table class="data-table">
        <thead><tr><th></th><th>Dropped At</th><th>Qty</th><th>Participants</th><th>Notes</th><th>Status</th></tr></thead>
        <tbody>${data.history.map(h=>`
          <tr data-inv-id="${h.invId}" data-status="${h.status}" onclick="toggleHistoryRow(this)">
            <td><input type="checkbox" class="hist-check" value="${h.invId}" ${h.status!=='Available'?'disabled':''} style="accent-color:var(--gold)"></td>
            <td style="font-size:.82rem;white-space:nowrap">${fmtDate(h.droppedAt)} ${fmtTime(h.droppedAt)}</td>
            <td style="color:var(--gold)">${h.qty}</td>
            <td>${h.participantCount} players</td>
            <td class="inv-note-cell">${h.notes ? escHtml(h.notes) : '<span style="color:var(--text-muted)">—</span>'}</td>
            <td><span class="status ${h.status==='Available'?'status-available':'status-sold'}">${h.status}</span></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Close</button>
      <button class="btn btn-success" id="sell-btn" onclick="sellSelectedItems()">💰 Mark Selected Sold</button>
    </div>`);
}

function formatGoldInput(input) {
  const raw = input.value.replace(/[^0-9]/g, '');
  const num = parseInt(raw, 10);
  input.value = isNaN(num) ? '' : num.toLocaleString();
  document.getElementById('item-gold').value = isNaN(num) ? '' : num;
}

// ── Winner IGN autocomplete (Inventory sell modal) — same pattern as
// the Leaderboard's Points Searcher. Typing invalidates a prior
// selection; selecting shows the "points to deduct" field, required
// once a character is actually chosen (per-item free-text winners with
// no linked character skip the deduction entirely, same as before).
let _sellWinnerCharId = '';

function _sellOnWinnerType(val) {
  _sellWinnerCharId = '';
  document.getElementById('sell-deduct-row').classList.add('hidden');
  const box = document.getElementById('item-winner-suggest');
  const q = val.trim().toLowerCase();
  if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  _allCharactersFlat().then(flat => {
    const matches = _rankIgnMatches(flat, q, 8);
    if (!matches.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.innerHTML = matches.map(c =>
      `<div class="ps-suggest-item" onclick='_sellSelectWinner(${JSON.stringify(c).replace(/'/g, "&#39;")})'>${escHtml(c.ign)}</div>`
    ).join('');
    box.classList.remove('hidden');
  });
}

function _sellSelectWinner(char) {
  _sellWinnerCharId = char.charId;
  document.getElementById('item-winner').value = char.ign;
  const box = document.getElementById('item-winner-suggest');
  box.classList.add('hidden'); box.innerHTML = '';
  document.getElementById('sell-deduct-ign').textContent = char.ign;
  document.getElementById('sell-deduct-row').classList.remove('hidden');
  document.getElementById('item-deduct-points').value = '';
}

function toggleHistoryRow(tr) {
  if (tr.dataset.status !== 'Available') return;
  const cb = tr.querySelector('.hist-check'); cb.checked = !cb.checked; tr.classList.toggle('selected', cb.checked);
}

function sellSelectedItems() {
  const invIds = [...document.querySelectorAll('.hist-check:checked')].map(cb => cb.value);
  if (!invIds.length) { toast('Select at least one drop row.', 'error'); return; }
  const gold = Number(document.getElementById('item-gold').value);
  if (!gold || gold <= 0) { toast('Enter a valid gold amount.', 'error'); return; }
  const winner = document.getElementById('item-winner').value.trim();

  let deductPoints;
  if (_sellWinnerCharId) {
    const raw = document.getElementById('item-deduct-points').value;
    if (raw === '' || isNaN(Number(raw)) || Number(raw) < 0) {
      toast('Enter the points to deduct (0 if none) for the selected character.', 'error');
      return;
    }
    deductPoints = Math.round(Number(raw));
  }

  const btn = document.getElementById('sell-btn'); btn.disabled=true; btn.textContent='Processing…';

  API.write('mark_items_sold', { invIds, goldPerItem: gold, winner, winnerCharId: _sellWinnerCharId, deductPoints },
    ['get_inventory', 'get_my_payouts', 'get_available_months', 'get_payouts_page', 'get_drop_history', 'get_char_profile']
  ).then(res => {
    if (res.success) {
      const msg = res.payoutsCount === 0
        ? 'Sale recorded but no payouts — confirm the run first.'
        : `Sold! ${res.salesCount} item(s), ${res.payoutsCount} payouts.`;
      toast(msg, res.payoutsCount === 0 ? 'error' : 'success');
      closeModal(); renderInventory();
    } else { toast(res.error||'Error', 'error'); btn.disabled=false; btn.textContent='💰 Mark Selected Sold'; }
  }).catch(() => { toast('Network error', 'error'); btn.disabled=false; btn.textContent='💰 Mark Selected Sold'; });
}

// ============================================================
//  DROP HISTORY  (Super-admin only) — one row per bulk "Mark Selected
//  Sold" action, however many stacks/units that action covered.
// ============================================================
function renderDropHistory() {
  const el = document.getElementById('view-drop-history');
  Object.keys(_saleEditCtx).forEach(k => { if (k[0] === 'd') delete _saleEditCtx[k]; });
  if (!App.user.isSuperAdmin) {
    el.innerHTML = `<div class="card"><div class="empty-state"><span class="empty-state-icon">🔒</span>Super admins only.</div></div>`;
    return;
  }
  el.innerHTML = `<div class="section-title">📜 Drop History</div>${Skeleton.table('', [22,14,10,14,16,14,10,8], 8)}`;

  API.read('get_drop_history').then(rows => {
    rows = rows || [];
    el.innerHTML = `<div class="section-title">📜 Drop History</div>` +
      (!rows.length
        ? `<div class="card"><div class="empty-state"><span class="empty-state-icon">📜</span>No sales recorded yet.</div></div>`
        : `<div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>Item</th><th>Boss</th><th>Qty Sold</th><th>Gold Total</th><th>Winner</th><th>Points Deducted</th><th>Sold At</th><th></th></tr></thead>
              <tbody>${rows.map((r, i) => {
                _saleEditCtx['d' + i] = { scope: 'history', saleIds: r.saleIds || [], itemName: r.itemName, qty: Number(r.qty) || 0,
                  goldPerItem: Number(r.goldPerItem) || 0, totalGold: Number(r.totalGold) || 0, stacks: (r.saleIds || []).length, mixedPrice: !!r.mixedPrice };
                return `
                <tr>
                  <td>${escHtml(r.itemName)}</td>
                  <td>${escHtml(r.boss)}</td>
                  <td style="color:var(--gold)">${r.qty}</td>
                  <td><span class="gold-amount">${Number(r.totalGold).toLocaleString()}</span></td>
                  <td style="color:var(--text-secondary)">${r.winner ? escHtml(r.winner) : '—'}</td>
                  <td style="color:${r.pointsDeducted ? 'var(--danger)' : 'var(--text-muted)'}">${r.pointsDeducted ? '−'+r.pointsDeducted : '—'}</td>
                  <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(r.soldAt)} ${fmtTime(r.soldAt)}</td>
                  <td>${(r.saleIds || []).length ? _saleEditBtn('d' + i) : ''}</td>
                </tr>`; }).join('')}
              </tbody>
            </table>
          </div>`);
  });
}

// ============================================================
//  EDIT SOLD PRICE  (Super-admin) — used by Payouts + Drop History.
//  Changes the gold-per-item of a sale; the server re-splits every
//  affected payout (equal share among the people already in that sale).
// ============================================================
const _saleEditCtx = {};   // key ('p0', 'd3', …) → { scope, saleIds, itemName, qty, goldPerItem, totalGold, stacks, mixedPrice }
let _saleEditKey = null;

function _saleEditBtn(key) {
  return `<button class="btn btn-sm btn-secondary" title="Edit sold price" onclick="event.stopPropagation();openEditSalePrice('${key}')">✏️ Edit</button>`;
}

function openEditSalePrice(key) {
  const c = _saleEditCtx[key];
  if (!c || !c.saleIds.length) { toast('Nothing to edit here.', 'error'); return; }
  _saleEditKey = key;
  showModal(`
    <div class="modal-title">✏️ Edit Sold Price</div>
    <div style="margin-bottom:1rem">
      <div style="font-weight:600">${escHtml(c.itemName)} <span style="color:var(--text-muted);font-size:.85rem">×${c.qty}</span></div>
      <div style="font-size:.8rem;color:var(--text-secondary);margin-top:.2rem">
        Currently <span class="gold-amount">${c.goldPerItem.toLocaleString()}</span> each ·
        <span class="gold-amount">${c.totalGold.toLocaleString()}</span> total${c.stacks > 1 ? ` · ${c.stacks} stacks` : ''}
      </div>
      ${c.mixedPrice ? `<div style="font-size:.78rem;color:var(--warn,#e6a842);margin-top:.35rem">⚠ These stacks were sold at different prices — saving sets them all to the new price.</div>` : ''}
    </div>
    <div class="form-group">
      <label class="form-label">New gold per item</label>
      <input class="form-input" id="sale-edit-price" type="text" inputmode="numeric" autocomplete="off"
        value="${c.goldPerItem ? c.goldPerItem.toLocaleString() : ''}" oninput="_saleEditInput()" onkeydown="if(event.key==='Enter')saveSalePrice()">
    </div>
    <div id="sale-edit-preview" style="font-size:.85rem;margin-bottom:.75rem"></div>
    <div style="font-size:.78rem;color:var(--text-muted);margin-bottom:.25rem">
      Everyone who was in ${c.stacks > 1 ? 'these sales' : 'this sale'} gets their split recalculated (equal shares, same as when it was sold). Their payout totals update right away.
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-success" id="sale-edit-save" onclick="saveSalePrice()">Save &amp; Recalculate</button>
    </div>`);
  _saleEditInput();
  setTimeout(() => { const i = document.getElementById('sale-edit-price'); if (i) { i.focus(); i.select(); } }, 50);
}

function _saleEditParse() {
  const input = document.getElementById('sale-edit-price');
  const digits = input ? input.value.replace(/[^0-9]/g, '') : '';
  return digits ? parseInt(digits, 10) : 0;
}

function _saleEditInput() {
  const c = _saleEditCtx[_saleEditKey]; if (!c) return;
  const input = document.getElementById('sale-edit-price');
  const price = _saleEditParse();
  input.value = price ? price.toLocaleString() : '';
  const prev = document.getElementById('sale-edit-preview');
  if (!price) { prev.innerHTML = ''; return; }
  const total = price * c.qty, diff = total - c.totalGold;
  const diffTxt = diff === 0 ? 'no change' : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString()}`;
  const color = diff === 0 ? 'var(--text-muted)' : diff > 0 ? 'var(--success,#4caf7d)' : 'var(--danger)';
  prev.innerHTML = `New total: <span class="gold-amount">${total.toLocaleString()}</span> <span style="color:${color};font-size:.8rem">(${diffTxt})</span>`;
}

function saveSalePrice() {
  const c = _saleEditCtx[_saleEditKey]; if (!c) return;
  const price = _saleEditParse();
  if (!price || price <= 0) { toast('Enter a valid gold amount.', 'error'); return; }
  if (price === c.goldPerItem && !c.mixedPrice) { toast('That is already the current price.', 'warn'); return; }

  const btn = document.getElementById('sale-edit-save'); btn.disabled = true; btn.textContent = 'Recalculating…';
  const resetBtn = () => { btn.disabled = false; btn.textContent = 'Save & Recalculate'; };

  API.write('update_sale_price', { saleIds: c.saleIds, goldPerItem: price },
    ['get_payouts_page', 'get_drop_history', 'get_my_payouts', 'get_char_profile']
  ).then(res => {
    if (!res || !res.success) { toast((res && res.error) || 'Error', 'error'); resetBtn(); return; }
    closeModal();
    let msg = `Price updated — ${res.payoutsUpdated} payout${res.payoutsUpdated === 1 ? '' : 's'} recalculated.`;
    let type = 'success';
    if (res.salesWithoutPayouts > 0) { msg += ` ${res.salesWithoutPayouts} sale(s) had no payouts to update (run wasn't confirmed when sold).`; type = 'warn'; }
    if (res.paidAffected > 0) { msg += ` Heads up: ${res.paidAffected} character-month(s) were already marked Paid and now have a different total.`; type = 'warn'; }
    toast(msg, type);
    if (c.scope === 'history') renderDropHistory(); else loadPayoutsMonth(_currentMonth);
  }).catch(() => { toast('Network error', 'error'); resetBtn(); });
}

// ============================================================
//  PAYOUTS  (Admin)
// ============================================================
let _currentMonth = null;

function renderPayouts() {
  const el = document.getElementById('view-payouts');
  if (!App.user.isSuperAdmin) {
    el.innerHTML = `<div class="card"><div class="empty-state"><span class="empty-state-icon">🔒</span>Super admins only.</div></div>`;
    return;
  }
  el.innerHTML = `<div class="section-title">📊 Payouts</div>${Skeleton.spinner()}`;

  API.read('get_available_months').then(months => {
    if (!(months||[]).length) {
      el.innerHTML = `<div class="section-title">📊 Payouts</div><div class="empty-state"><span class="empty-state-icon">📊</span>No payouts yet.</div>`;
      return;
    }
    if (!_currentMonth || !months.includes(_currentMonth)) _currentMonth = months[0];
    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1.5rem">
        <div class="section-title" style="margin-bottom:0">📊 Payouts</div>
        <select class="month-select" id="month-select" onchange="switchMonth(this.value)">
          ${months.map(m=>`<option value="${m}"${m===_currentMonth?' selected':''}>${fmtMonth(m)}</option>`).join('')}
        </select>
      </div>
      <div id="payouts-content">${Skeleton.cards('', 2)}${Skeleton.table('', [30,15,12], 5)}</div>`;
    loadPayoutsMonth(_currentMonth);
  });
}

function switchMonth(m) { _currentMonth = m; loadPayoutsMonth(m); }

function loadPayoutsMonth(month) {
  const el = document.getElementById('payouts-content');
  if (!el) return;
  const salesWasOpen = !!el.querySelector('.collapsible-header.open');
  Object.keys(_saleEditCtx).forEach(k => { if (k[0] === 'p') delete _saleEditCtx[k]; });
  el.innerHTML = Skeleton.cards('', 2) + Skeleton.table('', [30,15,12], 5);

  API.read('get_payouts_page', { month }).then(data => {
    el.innerHTML = `
      <div class="stats-row">
        <div class="stat-chip"><div class="stat-chip-label">Total Revenue</div><div class="stat-chip-value">${(data.totalRevenue||0).toLocaleString()}</div></div>
        <div class="stat-chip"><div class="stat-chip-label">Total Distributed</div><div class="stat-chip-value">${(data.totalDistributed||0).toLocaleString()}</div></div>
      </div>
      <div class="card" style="padding:.75rem 1rem;margin-bottom:1rem">
        <div class="collapsible-header" onclick="toggleCollapsible(this)">
          <span style="font-family:var(--font-display);font-size:.9rem;color:var(--gold);letter-spacing:.1em">Items Sold This Month (${(data.monthSales||[]).length})</span>
          <span class="collapsible-arrow">▼</span>
        </div>
        <div class="collapsible-body collapsed" style="max-height:0">
          <div class="table-scroll" style="margin-top:.75rem">
            ${!(data.monthSales||[]).length
              ? `<div class="empty-state" style="padding:1rem">No sales this month.</div>`
              : `<table class="data-table"><thead><tr><th>Item Sold</th><th>Date Sold</th><th>Sold Amount</th><th>Winner</th><th></th></tr></thead>
                  <tbody>${data.monthSales.map((s, i) => {
                    _saleEditCtx['p' + i] = { scope: 'payouts', saleIds: [s.saleId], itemName: s.itemName, qty: Number(s.qty) || 1,
                      goldPerItem: Number(s.goldPerItem) || 0, totalGold: Number(s.totalGold) || 0, stacks: 1, mixedPrice: false };
                    return `<tr>
                    <td>${s.itemName} <span style="color:var(--text-muted);font-size:.78rem">×${s.qty}</span></td>
                    <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(s.soldAt)}</td>
                    <td><span class="gold-amount">${Number(s.totalGold).toLocaleString()}</span></td>
                    <td style="color:var(--text-secondary)">${s.winner||'—'}</td>
                    <td>${_saleEditBtn('p' + i)}</td>
                  </tr>`; }).join('')}</tbody></table>`}
          </div>
        </div>
      </div>
      <div class="section-title" style="font-size:.95rem">Character Payouts — ${fmtMonth(month)}</div>
      <div class="table-scroll">
        ${!(data.characterPayouts||[]).length
          ? `<div class="empty-state"><span class="empty-state-icon">💰</span>No payouts this month.</div>`
          : `<table class="data-table"><thead><tr><th>Character</th><th>Total Splits</th><th>Paid</th></tr></thead>
              <tbody>${data.characterPayouts.map(c=>`<tr>
                <td><div style="font-weight:600">${c.ign}</div>${c.nickname ? `<div style="font-size:.75rem;color:var(--text-secondary)">${escHtml(c.nickname)}</div>` : ''}</td>
                <td><span class="gold-amount">${Number(c.totalGold).toLocaleString()}</span></td>
                <td><input type="checkbox" class="paid-check" data-char-id="${c.charId}" data-month="${month}" ${c.paid?'checked':''} onchange="togglePaid(this)"></td>
              </tr>`).join('')}</tbody></table>`}
      </div>`;
    if (salesWasOpen) { const h = el.querySelector('.collapsible-header'); if (h) toggleCollapsible(h); }
  });
}

function toggleCollapsible(header) {
  header.classList.toggle('open');
  const body = header.nextElementSibling;
  if (header.classList.contains('open')) { body.classList.remove('collapsed'); body.style.maxHeight = body.scrollHeight + 'px'; }
  else { body.style.maxHeight = '0'; setTimeout(() => body.classList.add('collapsed'), 300); }
}

function togglePaid(cb) {
  API.write('mark_char_paid',
    { charId: cb.dataset.charId, month: cb.dataset.month, paid: cb.checked },
    ['get_payouts_page']
  ).then(res => {
    if (res.success) toast(cb.checked ? 'Marked as paid' : 'Unmarked as paid (logged)', 'success');
    else { toast('Error', 'error'); cb.checked = !cb.checked; }
  });
}

// ============================================================
//  ROSTER  (Admin)
// ============================================================
function renderRoster() {
  const el = document.getElementById('view-roster');

  // Super-admin-only page — the nav entries are already hidden from
  // plain admins, but guard the render itself in case someone lands
  // here another way (stale bookmark, dev console, etc.).
  if (!App.user.isSuperAdmin) {
    el.innerHTML = `
      <div class="card"><div class="empty-state">
        <span class="empty-state-icon">🔒</span>Super admins only.
      </div></div>`;
    return;
  }

  // Skeleton cards
  el.innerHTML = `
    <div class="section-title">👥 Roster</div>
    ${Skeleton.cards('', 2)}
    <div style="height:40px;margin-bottom:1.2rem"><div class="skel" style="height:36px;width:160px;border-radius:6px"></div></div>
    ${[1,2,3,4].map(() => `<div class="card"><div class="skel" style="height:14px;width:55%;border-radius:4px;margin-bottom:.6rem"></div><div class="skel" style="height:11px;width:35%;border-radius:3px"></div></div>`).join('')}`;

  API.read('get_roster').then(roster => {
    roster = roster || [];
    window._rosterData = roster;
    _renderRosterList(window._rosterSearchQuery || '');
  });
}

// Renders the roster list filtered by `query` (name/nickname/IGN/email),
// searched against the already-fetched window._rosterData — no refetch
// per keystroke. Active/Pending counts in the stat chips always reflect
// the full roster, not the filtered view, so they don't jump around
// while someone's typing a search.
function _renderRosterList(query) {
  const el = document.getElementById('view-roster');
  const roster = window._rosterData || [];
  window._rosterSearchQuery = query;

  const q = (query || '').trim().toLowerCase();
  const matchesQuery = r => {
    if (!q) return true;
    const chars = r.characters || [];
    const haystack = [r.nickname || '', r.email || '', ...chars.map(c => c.ign || '')]
      .join(' ').toLowerCase();
    return haystack.includes(q);
  };

  const activeAll  = roster.filter(r => r.status === 'active');
  const pendingAll = roster.filter(r => r.status === 'pending');
  const active  = activeAll.filter(matchesQuery);
  const pending = pendingAll.filter(matchesQuery);

  el.innerHTML = `
    <div class="section-title">👥 Roster</div>
    <div class="stats-row">
      <div class="stat-chip"><div class="stat-chip-label">Active</div><div class="stat-chip-value">${activeAll.length}</div></div>
      <div class="stat-chip"><div class="stat-chip-label">Pending</div><div class="stat-chip-value">${pendingAll.length}</div></div>
    </div>
    <button class="btn btn-primary" style="margin-bottom:1.2rem" onclick="openRegisterMemberModal()">+ Register Member</button>
    <details style="margin-bottom:1.2rem">
      <summary style="cursor:pointer;font-size:.8rem;color:var(--text-secondary)">🛠 Data repair tools</summary>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.6rem">
        <button class="btn btn-sm btn-secondary" id="repair-maint-btn" onclick="runMaintenanceEventRepair()">Fix post-maintenance run mix-ups</button>
      </div>
      <p style="font-size:.72rem;color:var(--text-muted);margin-top:.4rem">One-time fix for boss runs that got merged together or auto-confirmed after a maintenance. Safe to click more than once — does nothing if there's nothing left to fix.</p>
    </details>
    <div class="form-group" style="position:relative;margin-bottom:1.2rem">
      <input type="text" class="form-input" id="roster-search" placeholder="🔎 Search by name, character, or email…" autocomplete="off" value="${escHtml(query || '')}" oninput="_onRosterSearchInput(this.value)">
    </div>
    ${pending.length ? `<div class="section-title" style="font-size:.95rem">Pending Approval</div>${pending.map(r=>rosterCard(r)).join('')}<div style="margin-top:1rem"></div>` : ''}
    <div class="section-title" style="font-size:.95rem">Active Members</div>
    ${!active.length
      ? `<div class="card"><div class="empty-state"><span class="empty-state-icon">👥</span>${q ? `No members match "${escHtml(query.trim())}".` : 'No active members yet.'}</div></div>`
      : active.map(r=>rosterCard(r)).join('')}`;
}

// Re-renders the filtered list on every keystroke, then restores focus
// and cursor position to the search input (its own innerHTML just got
// replaced along with the rest of the page, which would otherwise steal
// focus after each character typed).
function _onRosterSearchInput(value) {
  _renderRosterList(value);
  const input = document.getElementById('roster-search');
  if (input) {
    input.focus();
    const pos = value.length;
    input.setSelectionRange(pos, pos);
  }
}

function rosterCard(r) {
  const chars = r.characters || [];
  const pts   = chars.reduce((s,c) => s+(c.points||0), 0);
  const nameLabel = r.nickname ? `${r.nickname} (${chars[0]?.ign || '—'})` : (chars.length ? chars.map(c=>c.ign).join(', ') : 'Unnamed member');
  // Raw email only ever appears here (Roster, admin-only) — blurred for
  // plain admins, in the clear only for a super admin.
  const emailHtml = App.user.isSuperAdmin
    ? escHtml(r.email)
    : `<span class="email-blurred" title="Only super admins can view member emails">${escHtml(r.email)}</span>`;
  const roleLabel = r.role ? (ROLE_LABELS[r.role] || r.role) : null;
  const roleBadgeCls = { super_admin: 'super-admin', drops_handler: 'drops-handler', admin: 'admin', pk_officer: 'pk-officer', restricted: 'restricted' }[r.role] || '';
  return `<div class="card">
    <div class="card-header">
      <div><div class="card-title" style="cursor:pointer" onclick="openMemberCharsModal('${escHtml(r.email)}')" title="View / edit characters">${escHtml(nameLabel)}</div><div class="card-meta">${emailHtml}</div></div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
        <span class="status ${r.status==='active'?'status-confirmed':'status-pending'}">${r.status}</span>
        ${roleLabel ? `<span class="role-badge ${roleBadgeCls}" style="font-size:.7rem">${roleLabel}</span>` : ''}
        ${pts>0 ? `<span style="font-size:.8rem;color:var(--gold)">${pts} pts</span>` : ''}
      </div>
    </div>
    ${chars.length ? `<div style="display:flex;flex-wrap:wrap;gap:.4rem;margin-bottom:.75rem">${chars.map(c=>{
      const shared = c.linkedEmails && c.linkedEmails.length > 0;
      const title = shared ? `Also linked to ${c.linkedEmails.length} other member(s) — click for history` : 'View attendance history';
      return `<span onclick="openAttendanceHistoryModal('${c.charId}','${(c.ign||'').replace(/'/g,"\\'")}')" style="cursor:pointer;font-size:.78rem;background:var(--bg-raised);border:1px solid var(--border);padding:2px 8px;border-radius:99px;color:var(--text-secondary)" title="${title}">${_classEmoji(c.charClass)} ${c.ign} · Lv${c.level} ${c.charClass}${shared ? ' 🔗' : ''}</span>`;
    }).join('')}</div>` : ''}
    ${App.user.isSuperAdmin && r.role !== 'super_admin' ? `
    <div style="display:flex;align-items:center;gap:.5rem;margin-bottom:.75rem">
      <label class="form-label" style="margin-bottom:0;font-size:.78rem">Role</label>
      <select class="form-select" style="font-size:.8rem;padding:.3rem .5rem;width:auto" onchange="changeMemberRole('${escHtml(r.email)}', this.value)">
        <option value="" ${!r.role?'selected':''}>Member</option>
        <option value="restricted" ${r.role==='restricted'?'selected':''}>Restricted</option>
        <option value="pk_officer" ${r.role==='pk_officer'?'selected':''}>PK Officer</option>
        <option value="admin" ${r.role==='admin'?'selected':''}>Admin</option>
        <option value="drops_handler" ${r.role==='drops_handler'?'selected':''}>Drops Handler</option>
        <option value="super_admin" ${r.role==='super_admin'?'selected':''}>Super Admin</option>
      </select>
    </div>` : ''}
    <div style="display:flex;gap:.5rem;flex-wrap:wrap">
      ${r.status==='pending' ? `<button class="btn btn-sm btn-primary" onclick="openRegisterMemberModal('${r.email}')">✓ Approve & Set Up</button>
      <button class="btn btn-sm btn-danger" onclick="declineMemberRequest('${escHtml(r.email)}')">✕ Decline</button>` : ''}
      <button class="btn btn-sm btn-secondary" onclick="openAddCharModal('${r.email}')">+ Add Character</button>
      ${chars.length ? `<button class="btn btn-sm btn-danger" onclick="openRemoveCharModal('${r.email}')">− Remove Character</button>` : ''}
    </div>
  </div>`;
}

function changeMemberRole(memberEmail, role) {
  const label = role ? (ROLE_LABELS[role] || role) : 'Member';
  if (!confirm(`Set ${memberEmail}'s role to "${label}"?`)) { renderRoster(); return; }
  API.write('set_member_role', { memberEmail, role: role || null }, ['get_roster']).then(res => {
    if (res.success) { toast(`Role updated to ${label}.`, 'success'); renderRoster(); }
    else { toast(res.error || 'Error', 'error'); renderRoster(); }
  }).catch(() => { toast('Network error', 'error'); renderRoster(); });
}

// One-time (but safe to re-run) fix for the 2026-09-22 incident where
// bosses/minis killed shortly after a maintenance all got merged onto one
// shared identifier — see repairMaintenanceEventContamination on the
// backend for the full story. Busts get_grouped_runs so the Drops page
// reflects the correction immediately.
function runMaintenanceEventRepair() {
  const btn = document.getElementById('repair-maint-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Fixing…'; }
  API.write('repair_maintenance_event_contamination', {}, ['get_grouped_runs', 'get_char_attendance', 'get_late_linked_attendance'])
    .then(res => {
      if (!res.success) { toast(res.error || 'Error', 'error'); return; }
      if (!res.contaminatedEventIds) { toast('Nothing to fix — no mixed-up runs found.', 'success'); return; }
      toast(`Fixed ${res.contaminatedEventIds} mixed-up event(s): ${res.attendanceRowsFixed} attendance rows re-tagged, ${res.wrongLinksCleared} wrong run links cleared, ${res.runsFixed} confirmed run(s) reattached, ${res.participantRowsWritten} participant rows rebuilt.`, 'success');
    })
    .catch(() => toast('Network error', 'error'))
    .finally(() => { if (btn) { btn.disabled = false; btn.textContent = 'Fix post-maintenance run mix-ups'; } });
}

// Declining a pending request removes their roster row entirely (not a
// permanent ban) — if they sign in again, the app treats them as brand
// new and automatically re-files a pending request, same as any
// first-time sign-in. See requestAccess/getCurrentUser on the backend.
function declineMemberRequest(memberEmail) {
  if (!confirm(`Decline ${memberEmail}'s request to join? They can request again by signing in.`)) return;
  API.write('decline_member', { memberEmail }, ['get_roster']).then(res => {
    if (res.success) { toast('Request declined.', 'success'); renderRoster(); }
    else { toast(res.error || 'Error', 'error'); renderRoster(); }
  }).catch(() => { toast('Network error', 'error'); renderRoster(); });
}

function openRemoveCharModal(memberEmail) {
  const roster = window._rosterData || [];
  const member = roster.find(r => r.email === memberEmail);
  const chars  = member?.characters || [];
  if (!chars.length) { toast('No characters to remove.', 'error'); return; }

  showModal(`
    <div class="modal-title">− Remove Character</div>
    <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:1rem">${escHtml(member?.nickname ? `${member.nickname} (${chars[0]?.ign||''})` : (chars[0]?.ign || 'this member'))}</p>
    <div class="form-group">
      <label class="form-label">Select Character to Remove</label>
      <select class="form-select" id="remove-char-select">
        ${chars.map(c => `<option value="${c.charId}">${c.ign} · Lv${c.level} ${c.charClass}</option>`).join('')}
      </select>
    </div>
    <p style="font-size:.78rem;color:var(--danger);margin-bottom:1rem">If this character is shared with another member, this only unlinks it from ${escHtml(member?.nickname || 'this member')} — it stays registered for whoever else has it. If this is the last member linked to it, the character is removed entirely (attendance/payout history stays in the database either way).</p>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-danger" onclick="submitRemoveChar('${memberEmail}')">− Remove Character</button>
    </div>`);
}

function submitRemoveChar(memberEmail) {
  const charId = document.getElementById('remove-char-select').value;
  if (!charId) { toast('Select a character.', 'error'); return; }
  API.write('remove_character', { charId, memberEmail }, ['get_roster', 'get_all_characters']).then(res => {
    if (res.success) { toast('Character removed.', 'success'); closeModal(); renderRoster(); }
    else { toast(res.error||'Error', 'error'); }
  });
}

// ── Shared "New Character" vs "Existing Character" toggle ────────────
// Used by both the approval modal (openRegisterMemberModal) and the
// already-active "+ Add Character" modal (openAddCharModal), since both
// need the same choice: register a brand new character, or attach a
// member to a character someone else already has registered.
function _charModeToggleHtml() {
  return `
    <div style="display:flex;gap:.5rem;margin-bottom:1rem">
      <button type="button" class="btn btn-sm btn-primary" id="char-mode-new" onclick="_setCharMode('new')">+ New Character</button>
      <button type="button" class="btn btn-sm btn-secondary" id="char-mode-existing" onclick="_setCharMode('existing')">🔗 Link Existing</button>
    </div>`;
}

function _setCharMode(mode) {
  document.getElementById('char-mode-new').className = 'btn btn-sm ' + (mode === 'new' ? 'btn-primary' : 'btn-secondary');
  document.getElementById('char-mode-existing').className = 'btn btn-sm ' + (mode === 'existing' ? 'btn-primary' : 'btn-secondary');
  document.getElementById('char-form-new').style.display = mode === 'new' ? '' : 'none';
  document.getElementById('char-form-existing').style.display = mode === 'existing' ? '' : 'none';
  if (mode === 'existing') {
    API.read('get_all_characters').then(list => {
      window._allCharsCache = Array.isArray(list) ? list : [];
      _renderCharPicker(document.getElementById('char-picker-search')?.value || '');
    });
  }
}

function _existingCharPickerHtml() {
  return `
    <div class="form-group"><label class="form-label">Search by In-Game Name</label><input class="form-input" id="char-picker-search" placeholder="Start typing an IGN…" oninput="_renderCharPicker(this.value)"></div>
    <div id="char-picker-results" style="max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:.4rem"></div>
    <input type="hidden" id="char-picker-selected">`;
}

function _renderCharPicker(query) {
  const results = document.getElementById('char-picker-results');
  if (!results) return;
  const list = window._allCharsCache || [];
  if (!list.length) { results.innerHTML = `<div style="font-size:.8rem;color:var(--text-secondary)">Loading…</div>`; return; }
  const q = (query || '').trim().toLowerCase();
  const matches = q ? _rankIgnMatches(list, q, 25) : list.slice(0, 25);
  const selected = document.getElementById('char-picker-selected')?.value;
  results.innerHTML = matches.length ? matches.map(c => `
    <div onclick="_selectPickedChar('${c.charId}')" style="cursor:pointer;padding:.5rem .7rem;border-radius:8px;border:1px solid ${selected===c.charId?'var(--gold)':'var(--border)'};background:${selected===c.charId?'var(--bg-raised)':'transparent'};font-size:.85rem">
      ${_classEmoji(c.charClass)} <strong>${escHtml(c.ign)}</strong> · Lv${c.level||'?'} ${escHtml(c.charClass||'')} ${c.guild?`· ${escHtml(c.guild)}`:''}
    </div>`).join('') : `<div style="font-size:.8rem;color:var(--text-secondary)">No characters match.</div>`;
}

function _selectPickedChar(charId) {
  document.getElementById('char-picker-selected').value = charId;
  _renderCharPicker(document.getElementById('char-picker-search').value);
}

function openRegisterMemberModal(pre='') {
  showModal(`
    <div class="modal-title">✓ Approve & Set Up</div>
    <div class="form-group"><label class="form-label">Email</label><input class="form-input" id="reg-email" value="${pre}" ${pre?'readonly style="opacity:.6"':''} placeholder="player@gmail.com"></div>
    ${_charModeToggleHtml()}
    <div id="char-form-new">
      <div class="form-group"><label class="form-label">In-Game Name</label><input class="form-input" id="reg-ign" placeholder="Character name"></div>
      <div class="form-group"><label class="form-label">Level</label><input class="form-input" id="reg-level" type="number" placeholder="e.g. 50"></div>
      <div class="form-group"><label class="form-label">Class</label><select class="form-select" id="reg-class">${_selectOptions(CLASS_OPTIONS)}</select></div>
      <div class="form-group"><label class="form-label">Guild</label><select class="form-select" id="reg-guild">${_selectOptions(GUILD_OPTIONS)}</select></div>
      <div class="form-group"><label class="form-label">Faction</label><select class="form-select" id="reg-faction">${_selectOptions(FACTION_OPTIONS)}</select></div>
    </div>
    <div id="char-form-existing" style="display:none">${_existingCharPickerHtml()}</div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitRegisterMember()">Register</button>
    </div>`);
}

function submitRegisterMember() {
  const memberEmail = document.getElementById('reg-email').value.trim();
  if (!memberEmail) { toast('Email required.', 'error'); return; }

  const usingExisting = document.getElementById('char-form-existing').style.display !== 'none';
  if (usingExisting) {
    const charId = document.getElementById('char-picker-selected').value;
    if (!charId) { toast('Select a character.', 'error'); return; }
    API.write('link_character', { memberEmail, charId }, ['get_roster', 'get_all_characters']).then(res => {
      if (res.success) { toast('Member approved and linked!', 'success'); closeModal(); renderRoster(); }
      else { toast(res.error||'Error', 'error'); }
    });
    return;
  }

  const ign = document.getElementById('reg-ign').value.trim();
  if (!ign) { toast('IGN required.', 'error'); return; }
  API.write('register_member', {
    memberEmail, ign,
    level:     document.getElementById('reg-level').value.trim(),
    charClass: document.getElementById('reg-class').value.trim(),
    guild:     document.getElementById('reg-guild').value.trim(),
    faction:   document.getElementById('reg-faction').value.trim(),
  }, ['get_roster', 'get_all_characters']).then(res => {
    if (res.success) { toast('Member registered!', 'success'); closeModal(); renderRoster(); }
    else { toast(res.error||'Error', 'error'); }
  });
}

function openAddCharModal(memberEmail) {
  const member = (window._rosterData || []).find(r => r.email === memberEmail);
  const label = member?.nickname
    ? `${member.nickname}${member.characters?.[0]?.ign ? ` (${member.characters[0].ign})` : ''}`
    : (member?.characters?.[0]?.ign || 'this member');
  showModal(`
    <div class="modal-title">+ Add Character</div>
    <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:1rem">Adding a character for ${escHtml(label)}</p>
    ${_charModeToggleHtml()}
    <div id="char-form-new">
      <div class="form-group"><label class="form-label">In-Game Name</label><input class="form-input" id="ac-ign" placeholder="Character name"></div>
      <div class="form-group"><label class="form-label">Level</label><input class="form-input" id="ac-level" type="number" placeholder="e.g. 50"></div>
      <div class="form-group"><label class="form-label">Class</label><select class="form-select" id="ac-class">${_selectOptions(CLASS_OPTIONS)}</select></div>
      <div class="form-group"><label class="form-label">Guild</label><select class="form-select" id="ac-guild">${_selectOptions(GUILD_OPTIONS)}</select></div>
      <div class="form-group"><label class="form-label">Faction</label><select class="form-select" id="ac-faction">${_selectOptions(FACTION_OPTIONS)}</select></div>
    </div>
    <div id="char-form-existing" style="display:none">${_existingCharPickerHtml()}</div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitAddChar('${memberEmail}')">Add</button>
    </div>`);
}

function submitAddChar(memberEmail) {
  const usingExisting = document.getElementById('char-form-existing').style.display !== 'none';
  if (usingExisting) {
    const charId = document.getElementById('char-picker-selected').value;
    if (!charId) { toast('Select a character.', 'error'); return; }
    API.write('link_character', { memberEmail, charId }, ['get_roster', 'get_all_characters']).then(res => {
      if (res.success) { toast('Character linked!', 'success'); closeModal(); renderRoster(); }
      else { toast(res.error||'Error', 'error'); }
    });
    return;
  }

  const ign = document.getElementById('ac-ign').value.trim();
  if (!ign) { toast('IGN required.', 'error'); return; }
  API.write('add_character', {
    memberEmail, ign,
    level:     document.getElementById('ac-level').value.trim(),
    charClass: document.getElementById('ac-class').value.trim(),
    guild:     document.getElementById('ac-guild').value.trim(),
    faction:   document.getElementById('ac-faction').value.trim(),
  }, ['get_roster', 'get_all_characters']).then(res => {
    if (res.success) { toast('Character added!', 'success'); closeModal(); renderRoster(); }
    else { toast(res.error||'Error', 'error'); }
  });
}

// ============================================================
//  MEMBER CHARACTERS (super admin — click a roster member to view/edit
//  their registered characters). If they have exactly one character,
//  skip straight to the edit popup — the picker step would be pointless.
// ============================================================
function openMemberCharsModal(memberEmail) {
  const roster = window._rosterData || [];
  const member = roster.find(r => r.email === memberEmail);
  const chars  = member?.characters || [];
  if (!chars.length) { toast('No characters registered.', 'error'); return; }

  if (chars.length === 1) { openEditCharacterModal(chars[0].charId); return; }

  const label = member?.nickname || chars[0]?.ign || 'Member';
  showModal(`
    <div class="modal-title" style="display:flex;align-items:center;justify-content:space-between;gap:.5rem">
      <span>👤 ${escHtml(label)}'s Characters</span>
      <button class="modal-x-close" onclick="closeModal()" title="Close" aria-label="Close">✕</button>
    </div>
    <div style="display:flex;flex-direction:column;gap:.5rem">
      ${chars.map(c => `
        <div class="card" style="cursor:pointer;padding:.85rem 1rem" onclick="openEditCharacterModal('${c.charId}')">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:.5rem">
            <div>
              <div style="font-weight:700;color:var(--text-primary)">${_classEmoji(c.charClass)} ${escHtml(c.ign)}</div>
              <div style="font-size:.78rem;color:var(--text-secondary)">Lv${c.level} · ${escHtml(c.guild||'—')}</div>
            </div>
            <span style="color:var(--text-muted)">›</span>
          </div>
        </div>`).join('')}
    </div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`);
}

function openEditCharacterModal(charId) {
  const roster = window._rosterData || [];
  let char = null;
  roster.forEach(m => (m.characters || []).forEach(c => { if (c.charId === charId) char = c; }));
  if (!char) { toast('Character not found.', 'error'); return; }

  showModal(`
    <div class="modal-title">✎ Edit Character</div>
    <div class="form-group"><label class="form-label">In-Game Name</label><input class="form-input" id="ec-ign" value="${escHtml(char.ign||'')}"></div>
    <div class="form-group"><label class="form-label">Level</label><input class="form-input" id="ec-level" type="number" value="${escHtml(String(char.level||''))}"></div>
    <div class="form-group"><label class="form-label">Guild</label><select class="form-select" id="ec-guild">${_selectOptions(GUILD_OPTIONS, char.guild||'')}</select></div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitEditCharacter('${charId}')">💾 Save</button>
    </div>`);
}

function submitEditCharacter(charId) {
  const ign   = document.getElementById('ec-ign').value.trim();
  const level = document.getElementById('ec-level').value.trim();
  const guild = document.getElementById('ec-guild').value.trim();
  if (!ign) { toast('IGN required.', 'error'); return; }
  API.write('update_character', { charId, fields: { ign, level, guild } },
    ['get_roster', 'get_leaderboard', 'get_grouped_runs']).then(res => {
    if (res.success) { toast('Character updated!', 'success'); closeModal(); renderRoster(); }
    else toast(res.error || 'Error', 'error');
  });
}

// ============================================================
//  ATTENDANCE HISTORY (admin — view & delete mistake submissions)
// ============================================================
function openAttendanceHistoryModal(charId, ign) {
  showModal(`
    <div class="modal-title">📋 ${ign} — Attendance History</div>
    <p style="color:var(--text-secondary);font-size:.8rem;margin-bottom:1rem">Deleting an entry removes it permanently and claws back its points. Entries part of a confirmed run also get pulled out of that run's gold split — super admin only, since it's a financial correction.</p>
    <div id="admin-att-list" style="max-height:360px;overflow-y:auto">${Skeleton.table('', [35, 15, 30, 20], 5)}</div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`);

  API.read('get_char_attendance', { charId }).then(rows => {
    const el = document.getElementById('admin-att-list');
    if (!el) return; // modal was closed before the response landed
    rows = rows || [];
    el.innerHTML = !rows.length
      ? `<div class="empty-state"><span class="empty-state-icon">📋</span>No attendance recorded.</div>`
      : `<table class="data-table">
          <thead><tr><th>Boss</th><th>Pts</th><th>Date</th><th></th></tr></thead>
          <tbody>${rows.map(r => {
            const lockedForYou = r.runId && !App.user.isSuperAdmin;
            const canDelete = !r.runId || App.user.isSuperAdmin;
            return `
            <tr>
              <td>${r.boss}${r.lateLinked ? ' <span title="Submitted after this run was already confirmed — auto-included in its gold split" style="font-size:.72rem;color:var(--gold)">⏱late</span>' : ''}</td>
              <td style="color:var(--gold)">+${r.points}</td>
              <td style="font-size:.78rem;color:var(--text-secondary);white-space:nowrap">${fmtDate(r.timestamp)}<br><span style="font-size:.72rem">${fmtTime(r.timestamp)}</span></td>
              <td>${canDelete
                ? `<button class="btn btn-sm btn-danger" onclick="deleteAttendanceEntry('${r.id}','${charId}','${ign.replace(/'/g,"\\'")}')" title="Delete this submission">🗑</button>`
                : lockedForYou
                  ? `<span title="Part of a confirmed run — only a super admin can remove this" style="opacity:.4;font-size:.85rem">🔒</span>`
                  : ''}</td>
            </tr>`;
          }).join('')}
          </tbody>
        </table>`;
  });
}

function deleteAttendanceEntry(id, charId, ign) {
  if (!confirm('Permanently delete this attendance entry? This also removes the points it earned, and — if part of a confirmed run — removes them from that run\'s gold split.')) return;
  _deleteAttendanceCore(id).then(res => {
    if (res.success) openAttendanceHistoryModal(charId, ign);
  });
}

function _deleteAttendanceCore(id) {
  return API.write('delete_attendance', { id }, ['get_roster', 'get_grouped_runs', 'get_leaderboard', 'get_my_attendance', 'get_char_attendance', 'get_late_linked_attendance', 'get_inventory'])
    .then(res => {
      if (res.success) {
        toast(
          res.alreadySold
            ? 'Deleted. Note: an item from this run already sold — that payout wasn\'t automatically re-split.'
            : 'Attendance entry deleted.',
          res.alreadySold ? 'warn' : 'success'
        );
      } else {
        toast(res.error || 'Error', 'error');
      }
      return res;
    }).catch(() => { toast('Network error', 'error'); return { success: false }; });
}

// ============================================================
//  SIDEBAR / MODAL / TOAST / UTILS
// ============================================================
function _openSidebar()  {
  document.getElementById('sidebar').classList.remove('hidden');
  document.getElementById('sidebar-overlay').classList.remove('hidden');
  document.getElementById('more-btn').classList.add('active');
  _sizeSidebarLinks();
  history.pushState({ layer: 'drawer', view: _histView }, '');
}
function _closeSidebar() {
  document.getElementById('sidebar').classList.add('hidden');
  document.getElementById('sidebar-overlay').classList.add('hidden');
  document.getElementById('more-btn').classList.remove('active');
  // Deliberately doesn't call history.back() here — this can be reached
  // from a click that immediately does something else (e.g. showView()),
  // and back() + pushState() in the same tick race unpredictably across
  // browsers. The popstate handler checks live DOM state, not the layer
  // an entry claims, so a leftover drawer-layer entry is harmless: by
  // the time it's popped the drawer's already closed and it just falls
  // through to re-showing the current view.
}

// The CSS grid (`grid-template-rows:auto auto 1fr` + `min-height:0` on
// .sidebar-links) SHOULD be enough on its own to force the link list into
// the remaining space and let it scroll — but in practice some mobile
// browsers still let .sidebar-links grow to its full content height
// instead of clamping to the 1fr row, which is exactly what produced the
// "pages overflow off-screen and can't be clicked" bug. Rather than keep
// guessing at CSS-only fixes, this measures the ACTUAL space left inside
// the drawer after the header/user blocks and sets an explicit inline
// max-height in px on .sidebar-links — that can't silently fail the way
// implicit grid/flex sizing can, so the overflow-y:auto underneath it is
// guaranteed to kick in whenever the links don't fit.
function _sizeSidebarLinks() {
  const sidebar = document.getElementById('sidebar');
  const header  = sidebar?.querySelector('.sidebar-header');
  const user    = sidebar?.querySelector('.sidebar-user');
  const links   = sidebar?.querySelector('.sidebar-links');
  if (!sidebar || !header || !user || !links) return;
  const used = header.offsetHeight + user.offsetHeight;
  links.style.maxHeight = `calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - ${used}px)`;
}
// Re-measure on resize/orientation change (e.g. keyboard show/hide,
// rotating the device, or the admin-pages dropdown opening/closing while
// the drawer is already open) so the cap stays accurate.
window.addEventListener('resize', () => {
  if (!document.getElementById('sidebar')?.classList.contains('hidden')) _sizeSidebarLinks();
});

// ── DESKTOP SIDEBAR — collapse to an icon rail, expanded by default ──
function _toggleDesktopSidebar() {
  const dsb = document.getElementById('desktop-sidebar');
  const btn = document.getElementById('dsb-collapse-btn');
  if (!dsb) return;
  const collapsed = dsb.classList.toggle('collapsed');
  // #desktop-sidebar (in #app-chrome) and #main-content (in #app) are no
  // longer DOM siblings, so CSS can't reach #main-content via a sibling
  // combinator off #desktop-sidebar — mirror the state onto <body> instead,
  // which both containers' CSS can key off regardless of where they live.
  document.body.classList.toggle('dsb-collapsed', collapsed);
  if (btn) { btn.textContent = collapsed ? '»' : '«'; btn.title = collapsed ? 'Expand' : 'Collapse'; }
  localStorage.setItem('dsb_collapsed', collapsed ? '1' : '0');
}

// ─── SWIPE TO CLOSE (mobile sidebar) ─────────────────────
// Sidebar slides in from the right, so a rightward swipe closes it.
// Implemented with raw touch events (no library) and a live drag
// follow so it feels responsive rather than a fixed-distance toggle.
(function initSidebarSwipe() {
  let startX = 0, startY = 0, currentX = 0, dragging = false, isHorizontal = null;

  function onTouchStart(e) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar || sidebar.classList.contains('hidden')) return;
    const t = e.touches[0];
    startX = currentX = t.clientX;
    startY = t.clientY;
    dragging = true;
    isHorizontal = null;
    sidebar.style.transition = 'none';
  }

  function onTouchMove(e) {
    if (!dragging) return;
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    // Decide gesture direction once, early, so vertical scrolls
    // inside the sidebar (e.g. a long links list) aren't hijacked.
    if (isHorizontal === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      isHorizontal = Math.abs(dx) > Math.abs(dy);
      if (!isHorizontal) { dragging = false; return; }
    }
    if (!isHorizontal) return;

    currentX = t.clientX;
    const delta = Math.max(0, dx); // only allow dragging right (closing direction)
    if (delta > 0) {
      e.preventDefault();
      sidebar.style.transform = `translateX(${delta}px)`;
      const overlay = document.getElementById('sidebar-overlay');
      if (overlay) overlay.style.opacity = String(Math.max(0, 1 - delta / 260));
    }
  }

  function onTouchEnd() {
    if (!dragging) return;
    dragging = false;
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    sidebar.style.transition = '';
    sidebar.style.transform = '';
    const overlay = document.getElementById('sidebar-overlay');
    if (overlay) overlay.style.opacity = '';

    const draggedDistance = currentX - startX;
    const sidebarWidth = sidebar.offsetWidth || 260;
    // Close if swiped past ~30% of the sidebar's width
    if (isHorizontal && draggedDistance > sidebarWidth * 0.3) {
      _closeSidebar();
    }
    isHorizontal = null;
  }

  document.addEventListener('touchstart', onTouchStart, { passive: true });
  document.addEventListener('touchmove',  onTouchMove,  { passive: false });
  document.addEventListener('touchend',   onTouchEnd,   { passive: true });
  document.addEventListener('touchcancel', onTouchEnd,  { passive: true });
})();

// ─── SWIPE TO CHANGE TAB (mobile bottom-nav pages) ───────────
// Starting a horizontal drag from the very edge of the screen slides
// to the adjacent tab, the way the bottom nav is ordered: Home ↔
// Attendance ↔ Schedule. Swiping in from the right edge moves
// forward (e.g. Home → Attendance); from the left edge moves back.
function _goToTab(name) {
  document.querySelectorAll('.mob-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  showView(name); // also repositions the nav indicator
}

(function initTabSwipe() {
  const TAB_ORDER = ['home', 'attendance', 'schedule'];
  const EDGE_ZONE = 24;      // px from screen edge that can start the gesture
  const MOBILE_BP = 700;     // matches the CSS breakpoint that shows #mobile-nav
  const SLIDE_MS = 280;

  let startX = 0, startY = 0, currentX = 0, dragging = false, isHorizontal = null, edge = null, curEl = null;

  function currentTabName() {
    const active = document.querySelector('.view.active');
    return active ? active.id.replace('view-', '') : null;
  }

  function onTouchStart(e) {
    if (window.innerWidth > MOBILE_BP) return;
    const modalOpen = !document.getElementById('modal-overlay')?.classList.contains('hidden');
    const sidebarOpen = !document.getElementById('sidebar')?.classList.contains('hidden');
    if (modalOpen || sidebarOpen) return;

    const tab = currentTabName();
    if (!TAB_ORDER.includes(tab)) return; // only swipe between the 3 main tabs

    const t = e.touches[0];
    if (t.clientX <= EDGE_ZONE) edge = 'left';
    else if (t.clientX >= window.innerWidth - EDGE_ZONE) edge = 'right';
    else { edge = null; return; }

    startX = currentX = t.clientX;
    startY = t.clientY;
    dragging = true;
    isHorizontal = null;
    curEl = document.getElementById('view-' + tab);
    if (curEl) curEl.style.transition = 'none';
  }

  function onTouchMove(e) {
    if (!dragging || !curEl) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (isHorizontal === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      isHorizontal = Math.abs(dx) > Math.abs(dy);
      if (!isHorizontal) { dragging = false; return; }
    }
    if (!isHorizontal) return;

    const tab = currentTabName();
    const idx = TAB_ORDER.indexOf(tab);
    // Only allow the drag in the direction that has an adjacent tab to go to.
    if (edge === 'right' && idx >= TAB_ORDER.length - 1) return;
    if (edge === 'left' && idx <= 0) return;

    currentX = t.clientX;
    let delta = edge === 'right' ? Math.min(0, dx) : Math.max(0, dx);
    if (delta !== 0) {
      e.preventDefault();
      curEl.style.transform = `translateX(${delta}px)`;
    }
  }

  function onTouchEnd() {
    if (!dragging) return;
    dragging = false;
    if (!curEl) return;
    curEl.style.transition = '';

    const tab = currentTabName();
    const idx = TAB_ORDER.indexOf(tab);
    const draggedDistance = currentX - startX;
    const threshold = Math.min(120, window.innerWidth * 0.22);
    const goingNext = edge === 'right' && draggedDistance <= -threshold && idx < TAB_ORDER.length - 1;
    const goingPrev = edge === 'left'  && draggedDistance >= threshold  && idx > 0;

    if (goingNext || goingPrev) {
      const nextTab = TAB_ORDER[idx + (goingNext ? 1 : -1)];
      const outDir = goingNext ? -1 : 1; // outgoing view exits this direction
      const outgoing = curEl;

      outgoing.style.transition = `transform ${SLIDE_MS}ms ease`;
      outgoing.style.transform = `translateX(${outDir * 100}%)`;

      setTimeout(() => {
        outgoing.classList.remove('active');
        outgoing.style.transition = '';
        outgoing.style.transform = '';

        const incoming = document.getElementById('view-' + nextTab);
        if (incoming) {
          incoming.style.transition = 'none';
          incoming.style.animation = 'none';
          incoming.style.transform = `translateX(${-outDir * 100}%)`;
        }
        _goToTab(nextTab);
        requestAnimationFrame(() => {
          if (!incoming) return;
          incoming.style.transition = `transform ${SLIDE_MS}ms ease`;
          requestAnimationFrame(() => { incoming.style.transform = 'translateX(0)'; });
        });
        setTimeout(() => {
          if (!incoming) return;
          incoming.style.transition = '';
          incoming.style.transform = '';
          incoming.style.animation = '';
        }, SLIDE_MS + 40);
      }, SLIDE_MS);
    } else {
      // Not past threshold — spring back to place.
      curEl.style.transition = `transform .22s ease`;
      curEl.style.transform = '';
      setTimeout(() => { if (curEl) curEl.style.transition = ''; }, 240);
    }
    isHorizontal = null;
    edge = null;
    curEl = null;
  }

  document.addEventListener('touchstart', onTouchStart, { passive: true });
  document.addEventListener('touchmove',  onTouchMove,  { passive: false });
  document.addEventListener('touchend',   onTouchEnd,   { passive: true });
  document.addEventListener('touchcancel', onTouchEnd,  { passive: true });
})();

// opts.fullscreen: renders the modal edge-to-edge (no card, no backdrop
// blur) on EVERY screen size, mobile and desktop alike. No modal should
// use this anymore — desktop users should always get a centered card so
// their focus stays in the middle of the screen — but the option is left
// in place in case a genuine full-page takeover is ever needed again.
// opts.fullscreenMobile: same edge-to-edge treatment, but only below the
// 700px mobile breakpoint (see style.css) — above it, renders as a normal
// centered card. The day-agenda list and event-details screen use this.
// opts.forceAck: disables click-outside-the-overlay-to-close, so the
// modal can only be dismissed via an explicit button in its own markup —
// use for anything the user MUST read before continuing (e.g. the
// duplicate-attendance block in submitAttendance()).
function showModal(html, opts) {
  const full     = !!(opts && opts.fullscreen);
  const fullM    = !!(opts && opts.fullscreenMobile);
  const forceAck = !!(opts && opts.forceAck);
  const wasHidden = document.getElementById('modal-overlay').classList.contains('hidden');
  document.getElementById('modal-box').innerHTML = html;
  document.getElementById('modal-box').classList.toggle('modal-box-full', full);
  document.getElementById('modal-overlay').classList.toggle('modal-overlay-full', full);
  document.getElementById('modal-box').classList.toggle('modal-box-full-mobile', fullM);
  document.getElementById('modal-overlay').classList.toggle('modal-overlay-full-mobile', fullM);
  document.getElementById('modal-overlay').dataset.forceAck = forceAck ? '1' : '';
  document.getElementById('modal-overlay').classList.remove('hidden');
  // Only push a history layer on the closed→open transition — swapping
  // one modal's content for another (picker-on-top-of-editor, etc.)
  // reuses the same overlay and shouldn't stack extra back-presses.
  if (wasHidden) history.pushState({ layer: 'modal', view: _histView }, '');
}
function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  document.getElementById('modal-overlay').classList.remove('modal-overlay-full');
  document.getElementById('modal-box').classList.remove('modal-box-full');
  document.getElementById('modal-overlay').classList.remove('modal-overlay-full-mobile');
  document.getElementById('modal-box').classList.remove('modal-box-full-mobile');
  document.getElementById('modal-overlay').dataset.forceAck = '';
  // Deliberately doesn't call history.back() here — see _closeSidebar's
  // comment. A leftover modal-layer entry is harmless for the same reason.
}

function toast(msg, type='') {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show ' + type;
  clearTimeout(t._timer); t._timer = setTimeout(() => t.className = '', type === 'warn' ? 5500 : 3200);
}

function fmtDate(raw)  { if(!raw) return '—'; const d = new Date(raw); return isNaN(d) ? String(raw) : d.toLocaleDateString(undefined, {month:'short',day:'numeric',year:'numeric'}); }
function fmtTime(raw)  { if(!raw) return '';  const d = new Date(raw); return isNaN(d) ? '' : d.toLocaleTimeString(undefined, {hour:'2-digit',minute:'2-digit'}); }
function fmtMonth(m)   { if(!m) return '—'; const [y,mo] = m.split('-'); return new Date(y, mo-1, 1).toLocaleDateString(undefined, {month:'long',year:'numeric'}); }
function fmtGold(n)    { n = Number(n)||0; if(n >= 1_000_000) return (n/1_000_000).toFixed(n%1_000_000===0?0:1).replace(/\.0$/,'')+'m'; if(n >= 1_000) return (n/1_000).toFixed(n%1_000===0?0:1).replace(/\.0$/,'')+'k'; return n.toLocaleString(); }
function escHtml(s)    { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

// ============================================================
//  SERVICE WORKER
// ============================================================
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(console.error);
}

// ============================================================
//  WAR POINTS  (page, profile popup, super-admin / moderator tools)
//  Data lives in a separate Supabase project; the server proxies it.
//  Permissions are enforced on the server — buttons here are only hints.
// ============================================================
// Testing phase: only super admins see War Points. To release it to everyone,
// set WAR_PUBLIC to true here AND set the WAR_PUBLIC secret to true on the server.
const WAR_PUBLIC = true;
function _warVisible() { return WAR_PUBLIC || !!(App.user && App.user.isSuperAdmin); }
const WAR_QUEUE_LABELS = { illust_weapon: 'Illust Weapon', passionate_cloak: 'Passionate Cloak', sephia_hat: 'Sephia Hat', barslaf_neck: 'Barslaf Neck' };
// Item art shown beside each queue's name. Drop the files in /sprites/item sprites/
// (same folder as ITEM_SPRITES); a missing file just hides the image.
const WAR_QUEUE_ICONS = {
  illust_weapon:   '/sprites/item sprites/Inquisition.webp',
  passionate_cloak:'/sprites/item sprites/Passionate-Cloak.webp',
  sephia_hat:      '/sprites/item sprites/Chasing-Helm.webp',
  barslaf_neck:    '/sprites/item sprites/Broken-Necklace.webp',
};
function _warQueueIcon(key, size) {
  const src = WAR_QUEUE_ICONS[key];
  if (!src) return '';
  return `<img src="${src}" alt="" class="war-queue-icon" style="width:${size || 28}px;height:${size || 28}px" onerror="this.style.display='none'">`;
}
const WAR_KIND_LABELS  = { award: 'Screenshot award', mass_award: 'Mass award', adjustment: 'Adjustment', reversal: 'Reversal', item_win: 'Item win' };
let _warQueues = [];
let _warCfg = null;
let _warMA = null; // mass-award draft

const _wq = s => `<div style="font-size:.8rem;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--text-secondary);margin:1rem 0 .5rem">${s}</div>`;
const _wFmtDT = raw => { const d = new Date(raw); return isNaN(d) ? '—' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const _wSigned = n => (n > 0 ? '+' : '') + Number(n).toLocaleString();
const _wBust = () => Cache.bust('war_get_queues', 'war_get_summaries', 'war_get_history');

// Live call that shows server errors as a toast. Returns null on error.
async function _warCall(action, params = {}) {
  try {
    const res = await API._fetch(action, params);
    if (res && res.error) { if (res.error !== 'needs_login') toast(String(res.error), 'error'); return null; }
    return res;
  } catch (e) { toast('Network error. Try again.', 'error'); return null; }
}

function _warFind(charId) {
  for (const q of _warQueues) for (const r of q.rows) if (r.char_id === charId) return { row: r, queue: q };
  return null;
}

// ── Page ─────────────────────────────────────────────────────
function renderWar() {
  const el = document.getElementById('view-war');
  if (!el) return;
  if (!_warVisible()) { el.innerHTML = `<div class="empty-state"><span class="empty-state-icon">⚔️</span>War Points are not available yet.</div>`; return; }
  el.innerHTML = Skeleton.spinner('⚔️ War Points');
  API.read('war_get_queues').then(q => {
    if (!Array.isArray(q)) {
      el.innerHTML = `<div class="section-title">⚔️ War Points</div><div class="empty-state"><span class="empty-state-icon">⚠️</span>${escHtml((q && q.error) || 'War Points are not available yet.')}</div>`;
      return;
    }
    _warQueues = q;
    el.innerHTML = _warPageHtml(q);
  }).catch(() => { el.innerHTML = `<div class="empty-state"><span class="empty-state-icon">⚠️</span>Network error.</div>`; });
}

function _warPageHtml(queues) {
  const mine = new Set((App.user.characters || []).map(c => c.charId));
  const sup = !!App.user.isSuperAdmin, adm = !!App.user.isAdmin;
  const tiers = [...new Set(queues.map(q => q.tier))].sort((a, b) => b - a); // top tier first
  const card = q => `
    <div style="flex:1;min-width:260px;background:var(--bg-raised);border:1px solid var(--border-mid);border-radius:var(--radius);padding:.9rem">
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.5rem">
        <div class="war-queue-title" style="font-family:var(--font-display);color:var(--gold);font-size:1.05rem">${_warQueueIcon(q.key, 40)}<span>${escHtml(q.label)}</span></div>
        <div style="font-size:.78rem;color:var(--text-muted)">${q.rows.length} in queue</div>
      </div>
      ${!q.rows.length ? `<div style="padding:.8rem 0;color:var(--text-muted);font-size:.85rem">Nobody in this queue.</div>` : `
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>#</th><th>Character</th><th style="text-align:right">War Pts</th><th style="text-align:right">Lifetime</th>${sup ? '<th></th>' : ''}</tr></thead>
        <tbody>${q.rows.map(r => `
          <tr style="${mine.has(r.char_id) ? 'background:var(--gold-glow)' : ''}">
            <td>${r.rank}</td>
            <td><a href="#" style="color:var(--text-primary)" onclick="warHistoryModal('${escHtml(r.char_id)}', false);return false">${escHtml(r.ign)}</a></td>
            <td style="text-align:right;color:var(--gold);font-weight:600">${Number(r.balance).toLocaleString()}</td>
            <td style="text-align:right;color:var(--text-secondary)">${Number(r.lifetime).toLocaleString()}</td>
            ${sup ? `<td><button class="btn btn-sm btn-secondary" title="Manage" onclick="warManageChar('${escHtml(r.char_id)}')">⚙</button></td>` : ''}
          </tr>`).join('')}
        </tbody></table></div>`}
    </div>`;
  return `
    <div class="section-title">⚔️ War Points</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.9rem">Ranked by current war points; ties go to whoever reached the score first. Winning the item resets current points to 0 and moves a character up one tier. Lifetime points never go down.</div>
    ${adm ? `<div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:1rem">
      ${sup ? `<button class="btn btn-sm btn-primary" onclick="warEnrollModal()">➕ Enroll character</button>` : ''}
      <button class="btn btn-sm btn-secondary" onclick="warMassAwardModal()">🎁 Mass award</button>
      <button class="btn btn-sm btn-secondary" onclick="warLedgerModal()">📒 Recent activity</button>
      ${sup ? `<button class="btn btn-sm btn-secondary" onclick="warSettingsModal()">⚙️ Settings</button>` : ''}
    </div>` : ''}
    ${tiers.map((t, i) => `
      ${i ? `<div style="text-align:center;color:var(--text-muted);font-size:.8rem;margin:.4rem 0">▲ item win moves up one tier ▲</div>` : ''}
      <div style="display:flex;gap:.75rem;flex-wrap:wrap">${queues.filter(q => q.tier === t).map(card).join('')}</div>`).join('')}`;
}

// ── Profile popup (leaderboard) ──────────────────────────────
function _warAppendProfile(charId) {
  const box = document.getElementById('char-profile-war');
  if (!box || !_warVisible()) return;
  API.read('war_get_summaries', { charIds: [charId] }).then(res => {
    const s = Array.isArray(res) ? res.find(x => x.char_id === charId) : null;
    const target = document.getElementById('char-profile-war');
    if (!s || !target) return; // not enrolled / modal closed
    target.innerHTML = `
      <div style="display:flex;gap:.75rem;flex-wrap:wrap;margin-bottom:1.25rem">
        <div class="stat-chip" style="flex:1;min-width:120px"><div class="stat-chip-label">War Points</div><div class="stat-chip-value">${Number(s.balance).toLocaleString()}</div></div>
        <div class="stat-chip" style="flex:1;min-width:120px"><div class="stat-chip-label">Lifetime War Points</div><div class="stat-chip-value">${Number(s.lifetime).toLocaleString()}</div></div>
      </div>
      <div style="font-size:.8rem;color:var(--text-secondary);margin:-.75rem 0 1.25rem">${s.queue ? `<span class="war-queue-title">${_warQueueIcon(s.queue, 24) || '⚔️'}<span>${escHtml(WAR_QUEUE_LABELS[s.queue] || s.queue)} queue · rank #${s.rank}</span></span>` : '⚔️ Finished all war queues'}</div>`;
  }).catch(() => {});
}

// ── Enroll (super) ───────────────────────────────────────────
let _warEnrollPick = null;
function warEnrollModal() {
  _warEnrollPick = null;
  showModal(`
    <div class="modal-title">➕ Enroll character</div>
    <div class="form-group"><label class="form-label">Find character</label>
      <input class="form-input" id="we-search" placeholder="Type an IGN…" autocomplete="off" oninput="_warEnrollSearch()">
      <div id="we-results" style="max-height:160px;overflow-y:auto"></div>
      <div id="we-picked" style="margin-top:.4rem;font-size:.9rem;color:var(--gold)">No character selected.</div></div>
    <div class="form-group"><label class="form-label">Starting queue</label>
      <select class="form-input" id="we-queue">${_warQueues.map(q => `<option value="${escHtml(q.key)}">${escHtml(q.label)}</option>`).join('')}</select></div>
    <div class="form-group"><label class="form-label">Discord user IDs (optional, separate with spaces or commas)</label>
      <textarea class="form-textarea" id="we-discord" style="min-height:70px" placeholder="e.g. 123456789012345678"></textarea></div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" id="we-go" onclick="_warEnrollGo()">Enroll</button></div>`);
}
function _warEnrollSearch() {
  const q = document.getElementById('we-search').value.trim().toLowerCase();
  const box = document.getElementById('we-results');
  if (!q) { box.innerHTML = ''; return; }
  const enrolled = new Set(_warQueues.flatMap(x => x.rows.map(r => r.char_id)));
  _allCharactersFlat().then(flat => {
    const seen = new Set(); // a shared character appears once per member in the roster
    const eligible = flat.filter(c => {
      if (enrolled.has(c.charId) || seen.has(c.charId)) return false;
      seen.add(c.charId); return true;
    });
    const m = _rankIgnMatches(eligible, q, 8);
    box.innerHTML = m.length ? m.map((c, i) => `<div style="padding:.5rem .75rem;cursor:pointer;border-bottom:1px solid var(--border)" data-i="${i}">${escHtml(c.ign)}</div>`).join('')
      : `<div style="padding:.5rem .75rem;color:var(--text-muted)">No match (or already enrolled)</div>`;
    box.querySelectorAll('[data-i]').forEach(d => d.onclick = () => {
      _warEnrollPick = m[+d.dataset.i];
      document.getElementById('we-picked').textContent = 'Selected: ' + _warEnrollPick.ign;
      box.innerHTML = '';
    });
  });
}
const _warParseIds = t => String(t || '').split(/[\s,;]+/).filter(Boolean);
async function _warEnrollGo() {
  if (!_warEnrollPick) { toast('Pick a character first.', 'warn'); return; }
  const btn = document.getElementById('we-go'); btn.disabled = true;
  const res = await _warCall('war_enroll_character', { charId: _warEnrollPick.charId, queue: document.getElementById('we-queue').value, discordIds: _warParseIds(document.getElementById('we-discord').value) });
  btn.disabled = false;
  if (!res) return;
  _wBust(); closeModal(); toast(`${_warEnrollPick.ign} enrolled.`, 'success'); renderWar();
}

// ── Manage one character (super) ─────────────────────────────
function warManageChar(charId) {
  const f = _warFind(charId);
  if (!f) { toast('Character not found.', 'error'); return; }
  const id = escHtml(charId);
  showModal(`
    <div class="modal-title">⚙ ${escHtml(f.row.ign)}</div>
    <div style="font-size:.88rem;color:var(--text-secondary);margin-bottom:1rem">${escHtml(f.queue.label)} · rank #${f.row.rank} · ${Number(f.row.balance).toLocaleString()} current · ${Number(f.row.lifetime).toLocaleString()} lifetime</div>
    <div style="display:flex;flex-direction:column;gap:.5rem">
      <button class="btn btn-secondary" onclick="warAdjustModal('${id}')">➕➖ Adjust points</button>
      <button class="btn btn-primary" onclick="warItemModal('${id}')">🏆 Award item (move up a tier)</button>
      <button class="btn btn-secondary" onclick="warDiscordModal('${id}')">💬 Discord IDs</button>
      <button class="btn btn-secondary" onclick="warHistoryModal('${id}')">📒 History</button>
      <button class="btn btn-danger" onclick="warRemoveModal('${id}')">🗑 Remove from war points</button>
    </div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`);
}
const _warBackBtn = id => `<button class="btn btn-secondary" onclick="warManageChar('${id}')">Back</button>`;
const _warReasonField = (id = 'wr-reason') => `<div class="form-group"><label class="form-label">Reason (required)</label><textarea class="form-textarea" id="${id}" style="min-height:70px" maxlength="300"></textarea></div>`;
const _warReason = (id = 'wr-reason') => document.getElementById(id).value.trim();

function warAdjustModal(charId) {
  const f = _warFind(charId), id = escHtml(charId);
  showModal(`
    <div class="modal-title">➕➖ Adjust — ${escHtml(f.row.ign)}</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">Changes current AND lifetime points. Use a negative number to remove points.</div>
    <div class="form-group"><label class="form-label">Points</label><input class="form-input" id="wa-pts" type="number" step="1" placeholder="e.g. 5 or -3"></div>
    ${_warReasonField()}
    <div class="modal-actions">${_warBackBtn(id)}<button class="btn btn-primary" id="wa-go" onclick="_warAdjustGo('${id}')">Apply</button></div>`);
}
async function _warAdjustGo(charId) {
  const points = parseInt(document.getElementById('wa-pts').value, 10), reason = _warReason();
  if (!Number.isInteger(points) || points === 0) { toast('Enter a non-zero whole number.', 'warn'); return; }
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  const b = document.getElementById('wa-go'); b.disabled = true;
  const res = await _warCall('war_adjust', { charId, points, reason });
  b.disabled = false;
  if (!res) return;
  _wBust(); closeModal(); toast('Adjustment applied.', 'success'); renderWar();
}

function warItemModal(charId) {
  const f = _warFind(charId), id = escHtml(charId), tier = f.queue.tier, maxTier = Math.max(..._warQueues.map(q => q.tier));
  const next = _warQueues.filter(q => q.tier === tier + 1);
  showModal(`
    <div class="modal-title">🏆 Award item — ${escHtml(f.row.ign)}</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">Current points (${Number(f.row.balance).toLocaleString()}) reset to 0. Lifetime points stay. Currently in <b>${escHtml(f.queue.label)}</b>.</div>
    <div class="form-group"><label class="form-label">Moves to</label>
      <select class="form-input" id="wi-next">
        ${tier >= maxTier ? `<option value="">Finished — leaves all queues</option>` : next.map(q => `<option value="${escHtml(q.key)}">${escHtml(q.label)}</option>`).join('')}
      </select></div>
    <label style="display:flex;gap:.5rem;align-items:center;font-size:.85rem;margin-bottom:.75rem"><input type="checkbox" id="wi-force" onchange="_warItemForce()"> Correction mode: allow any destination</label>
    ${_warReasonField()}
    <div class="modal-actions">${_warBackBtn(id)}<button class="btn btn-primary" id="wi-go" onclick="_warItemGo('${id}')">Award item</button></div>`);
}
function _warItemForce() {
  const sel = document.getElementById('wi-next');
  if (document.getElementById('wi-force').checked) {
    sel.innerHTML = `<option value="">Finished — leaves all queues</option>` + _warQueues.map(q => `<option value="${escHtml(q.key)}">${escHtml(q.label)}</option>`).join('');
  }
}
async function _warItemGo(charId) {
  const reason = _warReason(), nextQueue = document.getElementById('wi-next').value, force = document.getElementById('wi-force').checked;
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  const f = _warFind(charId);
  if (!confirm(`Award the item to ${f.row.ign}? Their current points reset to 0.`)) return;
  const b = document.getElementById('wi-go'); b.disabled = true;
  const res = await _warCall('war_award_item', { charId, nextQueue, reason, force });
  b.disabled = false;
  if (!res) return;
  _wBust(); closeModal(); toast('Item awarded.', 'success'); renderWar();
}

async function warDiscordModal(charId) {
  const id = escHtml(charId);
  showModal(`<div class="modal-title">💬 Discord IDs</div><div id="wd-body">${Skeleton.spinner()}</div>`);
  const ids = await _warCall('war_get_discord_links', { charId });
  const body = document.getElementById('wd-body');
  if (!body) return;
  if (!ids) { body.innerHTML = `<div class="modal-actions">${_warBackBtn(id)}</div>`; return; }
  body.innerHTML = `
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.5rem">Discord users allowed to submit screenshots for this character. Numeric IDs only (Discord → Developer Mode → right-click user → Copy User ID).</div>
    <textarea class="form-textarea" id="wd-ids" style="min-height:90px">${escHtml(ids.join('\n'))}</textarea>
    <div class="modal-actions">${_warBackBtn(id)}<button class="btn btn-primary" id="wd-go" onclick="_warDiscordGo('${id}')">Save</button></div>`;
}
async function _warDiscordGo(charId) {
  const b = document.getElementById('wd-go'); b.disabled = true;
  const res = await _warCall('war_set_discord_links', { charId, discordIds: _warParseIds(document.getElementById('wd-ids').value) });
  b.disabled = false;
  if (res) { toast('Discord IDs saved.', 'success'); warManageChar(charId); }
}

function warRemoveModal(charId) {
  const f = _warFind(charId), id = escHtml(charId);
  showModal(`
    <div class="modal-title">🗑 Remove — ${escHtml(f.row.ign)}</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">Stops them earning war points and hides them from the queues. Their ledger history is kept, and enrolling them again later is possible.</div>
    ${_warReasonField()}
    <div class="modal-actions">${_warBackBtn(id)}<button class="btn btn-danger" id="wx-go" onclick="_warRemoveGo('${id}')">Remove</button></div>`);
}
async function _warRemoveGo(charId) {
  const reason = _warReason();
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  const b = document.getElementById('wx-go'); b.disabled = true;
  const res = await _warCall('war_deactivate_character', { charId, reason });
  b.disabled = false;
  if (!res) return;
  _wBust(); closeModal(); toast('Removed.', 'success'); renderWar();
}

// ── Ledger rows (history + recent activity) ──────────────────
function _warLedgerTable(rows, withChar, canReverse) {
  const reversed = new Set(rows.filter(r => r.reverses_id).map(r => r.reverses_id));
  return `<div class="table-scroll" style="max-height:55vh;overflow-y:auto"><table class="data-table">
    <thead><tr><th>When</th>${withChar ? '<th>Character</th>' : ''}<th>Type</th><th style="text-align:right">Current</th><th style="text-align:right">Lifetime</th><th>Reason / by</th>${canReverse ? '<th></th>' : ''}</tr></thead>
    <tbody>${rows.map(r => {
      const rev = reversed.has(r.id), can = canReverse && ['award', 'mass_award', 'adjustment'].includes(r.kind) && !rev;
      const ign = r.war_characters?.ign || r.char_id;
      return `<tr style="${rev ? 'opacity:.55' : ''}">
        <td style="white-space:nowrap;font-size:.78rem;color:var(--text-secondary)">${_wFmtDT(r.created_at)}</td>
        ${withChar ? `<td>${escHtml(ign)}</td>` : ''}
        <td>${escHtml(WAR_KIND_LABELS[r.kind] || r.kind)}${rev ? ' <span style="color:var(--text-muted)">(reversed)</span>' : ''}</td>
        <td style="text-align:right;color:${r.balance_delta < 0 ? 'var(--danger)' : 'inherit'}">${_wSigned(r.balance_delta)}</td>
        <td style="text-align:right;color:${r.lifetime_delta < 0 ? 'var(--danger)' : 'inherit'}">${_wSigned(r.lifetime_delta)}</td>
        <td style="font-size:.8rem">${escHtml(r.reason || '')}<div style="color:var(--text-muted)">${escHtml(String(r.actor || '').replace(/^hub:/, ''))}</div></td>
        ${canReverse ? `<td>${can ? `<button class="btn btn-sm btn-danger" onclick="warReverseModal(${Number(r.id)})">Reverse</button>` : ''}</td>` : ''}
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

async function warHistoryModal(charId, fromManage = true) {
  const id = escHtml(charId), f = _warFind(charId);
  const end = fromManage ? _warBackBtn(id) : `<button class="btn btn-secondary" onclick="closeModal()">Close</button>`;
  showModal(`<div class="modal-title">📒 ${escHtml(f ? f.row.ign : 'History')}</div>
    ${f ? `<div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">${escHtml(f.queue.label)} · rank #${f.row.rank} · ${Number(f.row.balance).toLocaleString()} current · ${Number(f.row.lifetime).toLocaleString()} lifetime</div>` : ''}
    <div id="wh-body">${Skeleton.spinner()}</div>`);
  const rows = await _warCall('war_get_history', { charId, limit: 100 });
  const body = document.getElementById('wh-body');
  if (!body) return;
  body.innerHTML = (rows && rows.length ? _warLedgerTable(rows, false, false) : `<div class="empty-state" style="padding:1rem">No entries yet.</div>`)
    + `<div class="modal-actions">${end}</div>`;
}

// ── Recent activity + reversals (moderators) ─────────────────
async function warLedgerModal() {
  showModal(`<div class="modal-title">📒 Recent activity</div><div id="wl-body">${Skeleton.spinner()}</div>`);
  const [rows, events] = await Promise.all([_warCall('war_get_recent_ledger', { limit: 100 }), _warCall('war_get_mass_events')]);
  const body = document.getElementById('wl-body');
  if (!body) return;
  if (!rows) { body.innerHTML = `<div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`; return; }
  const sup = !!App.user.isSuperAdmin;
  body.innerHTML = `
    ${_wq('Latest 100 entries')}
    ${rows.length ? _warLedgerTable(rows, true, true) : `<div class="empty-state" style="padding:1rem">Nothing yet.</div>`}
    ${_wq('Mass award events')}
    ${events && events.length ? `<div class="table-scroll" style="max-height:30vh;overflow-y:auto"><table class="data-table">
      <thead><tr><th>#</th><th>When</th><th>Reason</th><th>People</th><th>By</th><th></th></tr></thead>
      <tbody>${events.map(e => `<tr style="${e.reversed_at ? 'opacity:.55' : ''}">
        <td>${e.id}</td><td style="white-space:nowrap;font-size:.78rem">${_wFmtDT(e.created_at)}</td>
        <td style="font-size:.8rem">${escHtml(e.reason)}${e.reversed_at ? `<div style="color:var(--text-muted)">Reversed: ${escHtml(e.reverse_reason || '')}</div>` : ''}</td>
        <td>${e.recipient_count}</td><td style="font-size:.8rem">${escHtml(String(e.created_by).replace(/^hub:/, ''))}</td>
        <td>${sup && !e.reversed_at ? `<button class="btn btn-sm btn-danger" onclick="warReverseEventModal(${Number(e.id)})">Reverse all</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : `<div style="color:var(--text-muted);font-size:.85rem">No mass awards yet.</div>`}
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`;
}
function warReverseModal(ledgerId) {
  showModal(`
    <div class="modal-title">Reverse entry #${ledgerId}</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">The original entry stays on record; a reversal entry is added.</div>
    ${_warReasonField()}
    <div class="modal-actions"><button class="btn btn-secondary" onclick="warLedgerModal()">Back</button><button class="btn btn-danger" id="wv-go" onclick="_warReverseGo(${ledgerId})">Reverse</button></div>`);
}
async function _warReverseGo(ledgerId) {
  const reason = _warReason();
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  const b = document.getElementById('wv-go'); b.disabled = true;
  const res = await _warCall('war_reverse_entry', { ledgerId, reason });
  b.disabled = false;
  if (!res) return;
  _wBust(); toast(res.already ? 'Already reversed.' : 'Reversed.', 'success'); renderWar(); warLedgerModal();
}
function warReverseEventModal(eventId) {
  showModal(`
    <div class="modal-title">Reverse mass event #${eventId}</div>
    <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:.75rem">Reverses every entry in this event. It fails as a whole (nothing changes) if any character would go negative.</div>
    ${_warReasonField()}
    <div class="modal-actions"><button class="btn btn-secondary" onclick="warLedgerModal()">Back</button><button class="btn btn-danger" id="wv-go" onclick="_warReverseEventGo(${eventId})">Reverse all</button></div>`);
}
async function _warReverseEventGo(eventId) {
  const reason = _warReason();
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  const b = document.getElementById('wv-go'); b.disabled = true;
  const res = await _warCall('war_reverse_mass_event', { eventId, reason });
  b.disabled = false;
  if (!res) return;
  _wBust(); toast('Mass event reversed.', 'success'); renderWar(); warLedgerModal();
}

// ── Mass award (super admin, or moderators on the allowed list) ──
function warMassAwardModal() {
  _warMA = { sel: new Map(), reason: '', def: 1, filter: '' };
  _warMAStep1();
}
function _warMAStep1() {
  const s = _warMA;
  showModal(`
    <div class="modal-title">🎁 Mass award</div>
    <div class="form-group"><label class="form-label">Reason (required, shown in the ledger)</label>
      <input class="form-input" id="wm-reason" maxlength="200" value="${escHtml(s.reason)}" oninput="_warMA.reason=this.value"></div>
    <div style="display:flex;gap:.5rem;align-items:flex-end;margin-bottom:.5rem">
      <div style="flex:1"><label class="form-label">Find character</label><input class="form-input" id="wm-search" value="${escHtml(s.filter)}" placeholder="Filter by IGN…" oninput="_warMA.filter=this.value;_warMAList()"></div>
      <div style="width:90px"><label class="form-label">Default pts</label><input class="form-input" id="wm-def" type="number" min="1" step="1" value="${s.def}" oninput="_warMA.def=parseInt(this.value,10)||1"></div>
    </div>
    <div id="wm-list" style="max-height:38vh;overflow-y:auto;border:1px solid var(--border);border-radius:var(--radius)"></div>
    <div id="wm-count" style="font-size:.85rem;color:var(--text-secondary);margin-top:.4rem"></div>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="_warMAReview()">Review →</button></div>`);
  _warMAList();
}
function _warMAList() {
  const s = _warMA, q = s.filter.trim().toLowerCase();
  const all = _warQueues.flatMap(x => x.rows.map(r => ({ ...r, queue: x.label }))).sort((a, b) => a.ign.localeCompare(b.ign));
  const rows = all.filter(r => !q || r.ign.toLowerCase().includes(q));
  const box = document.getElementById('wm-list');
  if (!box) return;
  box.innerHTML = rows.length ? rows.map(r => {
    const on = s.sel.has(r.char_id);
    return `<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem .6rem;border-bottom:1px solid var(--border)">
      <input type="checkbox" ${on ? 'checked' : ''} onchange="_warMAToggle('${escHtml(r.char_id)}',this.checked,this)">
      <div style="flex:1;min-width:0"><div>${escHtml(r.ign)}</div><div style="font-size:.72rem;color:var(--text-muted)">${escHtml(r.queue)}</div></div>
      <input class="form-input" type="number" min="1" step="1" style="width:80px;${on ? '' : 'visibility:hidden'}" value="${on ? s.sel.get(r.char_id) : ''}" oninput="_warMASet('${escHtml(r.char_id)}',this.value)"></div>`;
  }).join('') : `<div style="padding:.8rem;color:var(--text-muted)">No enrolled characters match.</div>`;
  _warMACount();
}
function _warMAToggle(id, on, cb) {
  if (on) _warMA.sel.set(id, _warMA.def || 1); else _warMA.sel.delete(id);
  const inp = cb.parentNode.lastElementChild; // keeps the list's scroll position
  inp.style.visibility = on ? 'visible' : 'hidden';
  inp.value = on ? _warMA.sel.get(id) : '';
  _warMACount();
}
function _warMASet(id, v) { _warMA.sel.set(id, parseInt(v, 10) || 0); _warMACount(); }
function _warMACount() {
  const el = document.getElementById('wm-count');
  if (el) el.textContent = `${_warMA.sel.size} selected · ${[..._warMA.sel.values()].reduce((a, b) => a + b, 0)} points in total`;
}
function _warMAReview() {
  const s = _warMA, reason = s.reason.trim();
  if (!reason) { toast('A reason is required.', 'warn'); return; }
  if (!s.sel.size) { toast('Select at least one character.', 'warn'); return; }
  if ([...s.sel.values()].some(p => !Number.isInteger(p) || p <= 0)) { toast('Every selected character needs 1 or more points.', 'warn'); return; }
  const names = {};
  _warQueues.forEach(q => q.rows.forEach(r => { names[r.char_id] = r.ign; }));
  const items = [...s.sel.entries()];
  const total = items.reduce((a, [, p]) => a + p, 0);
  showModal(`
    <div class="modal-title">🎁 Review mass award</div>
    <div style="margin-bottom:.6rem"><b>Reason:</b> ${escHtml(reason)}</div>
    <div class="table-scroll" style="max-height:40vh;overflow-y:auto"><table class="data-table"><thead><tr><th>Character</th><th style="text-align:right">Points</th></tr></thead>
      <tbody>${items.map(([id, p]) => `<tr><td>${escHtml(names[id] || id)}</td><td style="text-align:right">+${p}</td></tr>`).join('')}</tbody></table></div>
    <div style="margin:.6rem 0;font-weight:600">${items.length} character${items.length === 1 ? '' : 's'} · ${total} points in total</div>
    <label style="display:flex;gap:.5rem;align-items:center;font-size:.85rem"><input type="checkbox" id="wm-ok" onchange="document.getElementById('wm-go').disabled=!this.checked"> I checked the list above and want to award these points.</label>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="_warMAStep1()">← Back</button><button class="btn btn-primary" id="wm-go" disabled onclick="_warMAGo()">Award points</button></div>`);
}
async function _warMAGo() {
  const s = _warMA, b = document.getElementById('wm-go');
  b.disabled = true;
  const res = await _warCall('war_mass_award', { reason: s.reason.trim(), items: [...s.sel.entries()].map(([charId, points]) => ({ charId, points })) });
  if (!res) { b.disabled = false; return; }
  _warMA = null; _wBust(); closeModal(); toast(`Mass award #${res.event_id} done (${res.recipients} characters).`, 'success'); renderWar();
}

// ── Settings (super admin): mass-award moderators, enemies, maps, config ──
async function warSettingsModal() {
  showModal(`<div class="modal-title">⚙️ War Points settings</div><div id="ws-body">${Skeleton.spinner()}</div>`);
  const cfg = await _warCall('war_get_config');
  const body = document.getElementById('ws-body');
  if (!body) return;
  if (!cfg) { body.innerHTML = `<div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`; return; }
  _warCfg = cfg;
  const drRow = cfg.config.find(c => c.key === 'diminishing_returns');
  _warDR = drRow && drRow.value && Array.isArray(drRow.value.tiers) && drRow.value.tiers.length
    ? { enabled: !!drRow.value.enabled, tiers: drRow.value.tiers.map(t => ({ upto: t.upto, pct: t.pct })) }
    : { enabled: false, tiers: [{ upto: 50, pct: 100 }, { upto: 100, pct: 60 }, { upto: 150, pct: 25 }, { upto: null, pct: 10 }] };
  const oaRow = cfg.config.find(c => c.key === 'ocr_auto');
  _warOA = { enabled: !!(oaRow && oaRow.value && oaRow.value.enabled), minConf: Number(oaRow && oaRow.value && oaRow.value.min_conf) || 0.9 };
  const val = k => { const r = cfg.config.find(c => c.key === k); return r && r.value !== null ? r.value : ''; };
  const list = (rows, keyCol, kind) => `<div class="table-scroll"><table class="data-table"><thead><tr><th>Name</th>${kind === 'enemy' ? '<th>Pts</th>' : ''}<th>Aliases</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr style="${r.active ? '' : 'opacity:.5'}"><td>${escHtml(r.display)} <span style="color:var(--text-muted);font-size:.75rem">(${escHtml(r[keyCol])})</span></td>${kind === 'enemy' ? `<td>${r.points}</td>` : ''}<td style="font-size:.8rem">${escHtml((r.aliases || []).join(', '))}</td>
      <td><button class="btn btn-sm btn-secondary" onclick="warEntityModal('${kind}','${escHtml(r[keyCol])}')">Edit</button></td></tr>`).join('')}</tbody></table></div>
    <button class="btn btn-sm btn-secondary" style="margin-top:.4rem" onclick="warEntityModal('${kind}',null)">➕ Add ${kind}</button>`;
  body.innerHTML = `
    ${_wq('Moderators allowed to run mass awards')}
    <div style="font-size:.82rem;color:var(--text-secondary);margin-bottom:.4rem">Super admins can always run them. One email per line.</div>
    <textarea class="form-textarea" id="ws-emails" style="min-height:70px">${escHtml(cfg.massAwardEmails.join('\n'))}</textarea>
    <button class="btn btn-sm btn-primary" style="margin-top:.4rem" onclick="_warSaveEmails()">Save list</button>
    <div style="font-size:.82rem;color:var(--text-secondary);margin-top:1rem">Enemies and their war point values are now managed on the <a href="#" style="color:var(--gold)" onclick="closeModal();showView('kos');return false">KOS List</a> page.</div>
    ${_wq('Maps')}${list(cfg.maps, 'map_key', 'map')}
    ${_wq('Bot rules')}
    <div style="display:flex;gap:.5rem;flex-wrap:wrap">
      <div><label class="form-label">Keep evidence (days)</label><input class="form-input" id="wc-ret" type="number" style="width:120px" value="${escHtml(String(val('evidence_retention_days')))}"></div>
      <div><label class="form-label">Daily cap / character (blank = none)</label><input class="form-input" id="wc-cap" type="number" style="width:160px" value="${escHtml(String(val('daily_cap_per_character')))}"></div>
    </div>
    <button class="btn btn-sm btn-primary" style="margin-top:.4rem" onclick="_warSaveCfg()">Save rules</button>
    ${_wq('Diminishing returns')}
    <div style="font-size:.82rem;color:var(--text-secondary);margin-bottom:.5rem">Counts the base points a character has earned from screenshots today (resets at 00:00 UTC). Points that fall inside a band are credited at that band's rate. Mass awards and adjustments are never reduced.</div>
    <label style="display:flex;gap:.5rem;align-items:center;font-size:.85rem;margin-bottom:.5rem"><input type="checkbox" id="dr-on" ${_warDR.enabled ? 'checked' : ''}> Enabled</label>
    <div id="dr-rows"></div>
    <div style="display:flex;gap:.5rem;margin-top:.4rem"><button class="btn btn-sm btn-secondary" onclick="_warDRAdd()">➕ Add tier</button><button class="btn btn-sm btn-primary" onclick="_warSaveDR()">Save diminishing returns</button></div>
    ${_wq('OCR auto-accept')}
    <div style="font-size:.82rem;color:var(--text-secondary);margin-bottom:.5rem">When on, the bot reads the enemy from the screenshot and skips the dropdown if it is at least this sure. Anything less sure (or flagged as a duplicate, crop or odd shape) still asks the player. Use <code>!ocrstats</code> in war mod to see accuracy by confidence before lowering this.</div>
    <label style="display:flex;gap:.5rem;align-items:center;font-size:.85rem;margin-bottom:.5rem"><input type="checkbox" id="oa-on" ${_warOA.enabled ? 'checked' : ''}> Enabled</label>
    <div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem"><span style="font-size:.85rem">Minimum confidence</span><input class="form-input" id="oa-conf" type="number" min="50" max="99" step="1" style="width:80px" value="${escHtml(String(Math.round(_warOA.minConf * 100)))}"><span style="font-size:.85rem">%</span></div>
    <button class="btn btn-sm btn-primary" onclick="_warSaveOA()">Save OCR auto-accept</button>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Close</button></div>`;
  _warDRRender();
}
// ── OCR auto-accept ──
let _warOA = { enabled: false, minConf: 0.9 };
async function _warSaveOA() {
  const pct = Number(document.getElementById('oa-conf').value);
  const res = await _warCall('war_set_ocr_auto', { enabled: document.getElementById('oa-on').checked, minConf: pct / 100 });
  if (res) toast('Saved. The bot picks it up within a few minutes.', 'success');
}
// ── Diminishing returns editor ──
let _warDR = { enabled: false, tiers: [] };
function _warDRRender() {
  const box = document.getElementById('dr-rows');
  if (!box) return;
  const t = _warDR.tiers;
  box.innerHTML = t.map((r, i) => {
    const last = i === t.length - 1;
    const from = i === 0 ? 0 : (Number(t[i - 1].upto) || 0) + 1;
    return `<div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:.35rem">
      <span style="min-width:150px;font-size:.85rem">${last ? `${from}+ points` : `${from} up to`}</span>
      ${last ? '' : `<input class="form-input" id="dr-up-${i}" type="number" min="1" step="1" style="width:90px" value="${escHtml(String(r.upto ?? ''))}" onchange="_warDRSync()">`}
      <span style="font-size:.85rem">earns</span>
      <input class="form-input" id="dr-pct-${i}" type="number" min="1" max="100" step="1" style="width:80px" value="${escHtml(String(r.pct))}"> <span style="font-size:.85rem">%</span>
      ${t.length > 1 ? `<button class="btn btn-sm btn-secondary" onclick="_warDRRemove(${i})">✕</button>` : ''}
    </div>`;
  }).join('');
}
function _warDRRead() {
  const on = document.getElementById('dr-on');
  if (on) _warDR.enabled = on.checked;
  _warDR.tiers = _warDR.tiers.map((r, i) => {
    const up = document.getElementById('dr-up-' + i), pc = document.getElementById('dr-pct-' + i);
    return { upto: i === _warDR.tiers.length - 1 ? null : (up ? up.value : r.upto), pct: pc ? pc.value : r.pct };
  });
}
function _warDRSync() { _warDRRead(); _warDRRender(); } // the "from" labels follow the previous tier's limit
function _warDRAdd() {
  _warDRRead();
  const t = _warDR.tiers, prev = t.length > 1 ? Number(t[t.length - 2].upto) || 0 : 0;
  t.splice(t.length - 1, 0, { upto: prev + 50, pct: t[t.length - 1].pct });
  _warDRRender();
}
function _warDRRemove(i) { _warDRRead(); _warDR.tiers.splice(i, 1); _warDRRender(); }
async function _warSaveDR() {
  _warDRRead();
  const tiers = _warDR.tiers.map(r => ({ upto: r.upto === null || r.upto === '' ? null : Number(r.upto), pct: Number(r.pct) }));
  const res = await _warCall('war_set_diminishing', { enabled: _warDR.enabled, tiers });
  if (res) toast('Saved. The bot picks it up within a few minutes.', 'success');
}
async function _warSaveEmails() {
  const emails = String(document.getElementById('ws-emails').value).split(/[\s,;]+/).filter(Boolean);
  const res = await _warCall('war_set_mass_award_emails', { emails });
  if (res) toast('Saved.', 'success');
}
async function _warSaveCfg() {
  const v = id => document.getElementById(id).value.trim();
  for (const [key, value] of [['evidence_retention_days', v('wc-ret')], ['daily_cap_per_character', v('wc-cap') || null]]) {
    if (!(await _warCall('war_set_config', { key, value }))) return;
  }
  toast('Saved.', 'success');
}
function warEntityModal(kind, key) {
  const isEnemy = kind === 'enemy';
  const r = key ? (isEnemy ? _warCfg.enemies : _warCfg.maps).find(x => x[isEnemy ? 'enemy_key' : 'map_key'] === key) : null;
  showModal(`
    <div class="modal-title">${r ? 'Edit' : 'Add'} ${kind}</div>
    <div class="form-group"><label class="form-label">Key (lowercase, no spaces${r ? ', fixed' : ''})</label><input class="form-input" id="we2-key" maxlength="24" value="${escHtml(key || '')}" ${r ? 'disabled' : ''}></div>
    <div class="form-group"><label class="form-label">Display name</label><input class="form-input" id="we2-disp" maxlength="40" value="${escHtml(r ? r.display : '')}"></div>
    ${isEnemy ? `<div class="form-group"><label class="form-label">Points per kill</label><input class="form-input" id="we2-pts" type="number" min="1" step="1" value="${r ? r.points : ''}"></div>` : ''}
    <div class="form-group"><label class="form-label">Aliases (single words, separated by spaces or commas)</label><input class="form-input" id="we2-alias" value="${escHtml(r ? (r.aliases || []).join(' ') : '')}"></div>
    <label style="display:flex;gap:.5rem;align-items:center;font-size:.85rem"><input type="checkbox" id="we2-act" ${!r || r.active ? 'checked' : ''}> Active</label>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="warSettingsModal()">Back</button><button class="btn btn-primary" id="we2-go" onclick="_warEntityGo('${kind}')">Save</button></div>`);
}
async function _warEntityGo(kind) {
  const b = document.getElementById('we2-go'); b.disabled = true;
  const params = { key: document.getElementById('we2-key').value.trim(), display: document.getElementById('we2-disp').value.trim(),
    aliases: _warParseIds(document.getElementById('we2-alias').value), active: document.getElementById('we2-act').checked };
  if (kind === 'enemy') params.points = document.getElementById('we2-pts').value;
  const res = await _warCall(kind === 'enemy' ? 'war_save_enemy' : 'war_save_map', params);
  b.disabled = false;
  if (res) { toast('Saved.', 'success'); warSettingsModal(); }
}