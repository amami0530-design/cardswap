window.__critterStarted = true;   // the page shell checks for this, to warn if app.js didn't load
// Autumn Tales album: 15 sets x 9 cards = 135. Every card also has a foil version.
// Star level depends on the card NUMBER, same as the New Journey album on the wiki (the Autumn Tales
// page still shows placeholders). One digit per card, 1-135, nine per set:
const STARS = '111111112' + '111111122' + '111111222' + '111112223' + '111122233' + '111222233' + '112223334' + '112223334'
            + '122233344' + '222333445' + '223334445' + '233334455' + '234444555' + '334444555' + '344445555';
// Card names are still placeholders on the wiki. Names, stars or rarity can be overridden in the sheet's
// "Cards" tab (number | name | stars | rarity); a blank cell keeps the default.
const SETS = ['Solpear','Sparkrow','Droppit','Taptail','Voltkit','Ringtail','Maskfry','Tindercub','Punchimp','Manteeny','Flameow','Kittazap','Cheerling','Momopo','Sparkit'];
const {TOTAL, GOLD, sortCodes, parseList, formatList, sheetIdFrom, parseGrid, findMatches, findWanted, parseServers, formatServers} = CritterLogic;   // pure logic lives in logic.js
const LISTS = ['forTrade', 'lookingFor'];
const LIST_NAME = {forTrade: 'For trade', lookingFor: 'Looking for'};
const UNIVERSE = {sets: SETS, rar: ['normal', 'gold'], stars: [1, 2, 3, 4, 5, 0]};   // stars 0 = unknown

const $ = s => document.querySelector(s);
const baseCards = () => Array.from({length: TOTAL}, (_, i) => ({n: i + 1, set: SETS[Math.floor(i / 9)], name: '', stars: Number(STARS[i]) || 0, rarity: GOLD.has(i + 1) ? 'gold' : 'normal'}));

// ---------- state ----------
let sheetId = '';
let cards = baseCards();
let users = [];
let scriptUrl = '';
let goldOpen = false;
let mode = 'lookingFor';
let dirty = false;
let loadedKey = '';                                  // which name|PUID the lists were last loaded for
const me = {name: '', playerId: '', servers: [], forTrade: [], lookingFor: [], qty: {}};   // servers: Discord servers I trade on   // qty: copies per For trade card (missing = 1)
const bad = {forTrade: [], lookingFor: []};          // unrecognised tokens typed in each box
// card filters (multi-select). Default: every set, both rarities, and 4 and 5 stars (plus unknown stars).
const filt = {sets: new Set(SETS), rar: new Set(['normal', 'gold']), stars: new Set([4, 5, 0])};

// ---------- helpers ----------
const set = a => new Set(a);
const num = c => parseInt(c);
const isFoil = c => String(c).endsWith('F');
const cardOf = c => cards[num(c) - 1];
const isGold = c => { const k = cardOf(c); return !!k && k.rarity === 'gold'; };
const label = c => '#' + num(c) + (isFoil(c) ? ' foil' : '');
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const toast = t => { const m = $('#msg'); m.textContent = t; m.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => m.style.display = 'none', Math.max(2600, t.length * 70)); };
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Cookie (with a localStorage backup for browsers or file:// pages that block cookies)
const store = {
  get(k) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)'));
    if (m) return decodeURIComponent(m[1]);
    try { return localStorage.getItem(k) || ''; } catch (e) { return ''; }
  },
  set(k, v) {
    document.cookie = `${k}=${encodeURIComponent(v)}; max-age=${365 * 86400}; path=/; SameSite=Lax` + (location.protocol === 'https:' ? '; Secure' : '');
    try { localStorage.setItem(k, v); } catch (e) {}
  },
  del(k) {
    document.cookie = `${k}=; max-age=0; path=/`;
    try { localStorage.removeItem(k); } catch (e) {}
  }
};

// parseList, sheetIdFrom, parseGrid and findMatches come from logic.js
const ALBUM_TAB = 'Latest-Album';
// ---------- reading the public sheet ----------
async function readTab(id, tab, expect) {
  const url = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(tab)}&_=${Date.now()}`;
  const text = await (await fetch(url, {cache: 'no-store'})).text();
  const m = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
  if (!m) throw new Error('not readable');
  const j = JSON.parse(m[1]);
  if (j.status === 'error') return null;                         // readable sheet, but no such tab
  let labels = j.table.cols.map(c => String(c.label || '').trim());
  let rows = j.table.rows.map(r => (r.c || []).map(c => (c && c.v != null) ? c.v : ''));
  if (labels.every(l => !l) && rows.length) labels = rows.shift().map(v => String(v).trim());
  if (!expect.every(k => labels.includes(k))) return null;      // tab missing or has other columns
  return rows.map(r => Object.fromEntries(labels.map((l, i) => [l, r[i] === undefined ? '' : r[i]])));
}

// The album grid, as raw rows (no header detection). Returns null if the tab isn't there.
async function readGrid(id) {
  const url = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:json&headers=0&sheet=${encodeURIComponent(ALBUM_TAB)}&_=${Date.now()}`;
  const text = await (await fetch(url, {cache: 'no-store'})).text();
  const m = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
  if (!m) throw new Error('not readable');
  const j = JSON.parse(m[1]);
  if (j.status === 'error') return null;
  const rows = j.table.rows.map(r => (r.c || []).map(c => (c && c.v != null) ? c.v : ''));
  // Google blanks cells whose type doesn't match their column's majority type, and column A mixes numbers
  // (1-135) with text (1F, USERNAME, PUID). So A1 may come back empty: only reject a cell that says something else.
  const first = String((rows[0] && rows[0][0]) ?? '').trim().toUpperCase();
  return (!rows.length || (first && !['USERNAME', 'PUID', 'SERVER', 'SERVERS'].includes(first))) ? null : rows;   // a wrong tab name can silently return another tab
}

// Preferred read: ask the Apps Script web app, which reads the live sheet directly
// (exact text values, never cached). Falls back to the sheet's public read endpoint if that isn't available.
async function readViaScript() {
  const r = await fetch(scriptUrl + (scriptUrl.includes('?') ? '&' : '?') + 'action=grid&_=' + Date.now(), {cache: 'no-store'});
  const j = await r.json();
  if (!j || !j.ok || !Array.isArray(j.rows)) throw new Error('script has no grid');
  return j;     // {rows, gold?}: gold = the live Gold-trading switch, when the script is new enough to send it
}

let lastLoad = {source: '', at: ''};
async function loadSheet(id) {
  const [c, s] = await Promise.all([
    readTab(id, 'Cards', ['number']).catch(() => null),
    readTab(id, 'Settings', ['key', 'value']).catch(() => null)
  ]);
  const settings = {};
  (s || []).forEach(r => { if (r.key) settings[String(r.key)] = String(r.value).trim(); });
  scriptUrl = /^https:\/\/script\.google\.com\//.test(settings.scriptUrl || '') ? settings.scriptUrl : '';
  goldOpen = (settings.goldTrading || '').toLowerCase() === 'on';

  let grid = null, source = 'sheet';
  if (scriptUrl) {
    try {
      const j = await readViaScript(); grid = j.rows; source = 'script';
      if (typeof j.gold === 'boolean') goldOpen = j.gold;      // live value, not Google's cached public copy
    } catch (e) { grid = null; }
  }
  if (!grid) { grid = await readGrid(id); source = 'sheet'; }   // throws when Google refuses (sheet not shared)
  lastLoad = {source, at: new Date().toLocaleTimeString()};

  users = grid ? parseGrid(grid) : [];
  cards = baseCards();
  (c || []).forEach(o => {
    const k = cards[Number(o.number) - 1]; if (!k) return;
    if (o.name) k.name = String(o.name);
    const st = Math.round(Number(o.stars)); if (st >= 1 && st <= 5) k.stars = st;
    const r = String(o.rarity || '').trim().toLowerCase(); if (r) k.rarity = r.indexOf('gold') === 0 ? 'gold' : 'normal';
  });
  return {hasAlbumTab: !!grid};
}

// ---------- connecting ----------
// The trading sheet is fixed by the admin in config.js. Visitors never choose it. This screen only appears when
// that sheet can't be loaded ("locked" mode), or when no sheet is configured at all (setup mode, for the admin).
function showConnect(err, prefill) {
  $('#app').hidden = true; $('#nav').hidden = true; $('#connect').hidden = false;
  const locked = !!defaultSheet();
  $('#connectLocked').hidden = !locked; $('#connectSetup').hidden = locked;
  $('#lockedErr').textContent = locked ? (err || '') : '';
  $('#connectErr').textContent = locked ? '' : (err || '');
  if (prefill && !locked) $('#sheetUrl').value = prefill;
}

const BUILD = '2026-12-02h';   // shown in the top bar, so you can tell which version of this page is actually being served
function setInfo() { $('#sheetInfo').textContent = 'Sheet …' + sheetId.slice(-6) + ' · ' + users.length + ' player' + (users.length === 1 ? '' : 's') + ' · loaded ' + lastLoad.at + ' via ' + lastLoad.source + ' · build ' + BUILD; }

// The site's default sheet from config.js (empty if none). Accepts a full link or a bare sheet ID.
function defaultSheet() {
  const id = sheetIdFrom((window.CRITTER_CONFIG && window.CRITTER_CONFIG.sheet) || '');
  return id === 'PUBLISHED' ? '' : id;
}
async function connect(id, fromSubmit) {
  $('#sheetGo').disabled = true;
  try {
    const info = await loadSheet(id);
    sheetId = id;
    if (id === defaultSheet()) store.del('cs_sheet'); else store.set('cs_sheet', id);   // the default isn't saved, so changing it in config.js reaches everyone
    $('#connect').hidden = true; $('#app').hidden = false; $('#nav').hidden = false;
    setInfo(); banner(); renderFilters();
    // preselect: pull this player's saved lists from the sheet (unless they have unsaved edits)
    if (me.name && me.playerId && !dirty) findMe(true);
    else if (!me.name || !me.playerId) { $('#who').className = 'mute'; $('#who').textContent = 'Enter your user name and player ID, then press Load my lists.'; }
    renderLists(); render(); renderMatches(); updateSaveState();
    if (!info.hasAlbumTab) toast('No "' + ALBUM_TAB + '" tab found in this sheet (A1 should say USERNAME, A2 PUID)');
    else if (fromSubmit) toast('Sheet connected');
  } catch (e) {
    showConnect(defaultSheet() ? 'Could not read the trading sheet.' : 'Could not read that sheet. Check the link and make sure sharing is set to "Anyone with the link can view".', 'https://docs.google.com/spreadsheets/d/' + id);
  } finally {
    $('#sheetGo').disabled = false;
  }
}

$('#sheetGo').onclick = () => {
  const id = sheetIdFrom($('#sheetUrl').value);
  if (id === 'PUBLISHED') return ($('#connectErr').textContent = 'That is a "publish to web" link. In Google Sheets use Share > "Anyone with the link" > Viewer, then paste that Share link (it looks like docs.google.com/spreadsheets/d/…/edit).');
  if (!id) return ($('#connectErr').textContent = 'That doesn\'t look like a Google Sheets link.');
  $('#connectErr').textContent = '';
  connect(id, true);
};
$('#sheetUrl').onkeydown = e => { if (e.key === 'Enter') $('#sheetGo').click(); };
// Reload = a real, cache-free reload of the whole page (index.html, logic.js, config.js and the sheet data).
// Opening the same address with a new "?r=" value makes browsers (including Discord's built-in one) fetch everything fresh.
$('#reload').onclick = () => {
  if (dirty && !confirm('You have unsaved changes. Reloading will discard them. Reload anyway?')) return;
  location.replace(location.pathname + '?r=' + Date.now());
};
$('#retry').onclick = () => location.replace(location.pathname + '?r=' + Date.now());

// ---------- my lists ----------
// "My profile" is a collapsible section: closed once a user name and player ID are filled in, so it doesn't take up space.
// Tapping it opens it again. The summary line shows who you are. Only closes automatically on start and after Load.
// The servers you entered, shown as one chip each under the box (the box itself is just text)
function renderServers() {
  $('#chips-servers').innerHTML = me.servers.length
    ? '<span class="mute" style="margin-right:4px">Your servers:</span>' + me.servers.map(x => `<span class="chip">${esc(x)}</span>`).join('')
    : '<span class="mute">No server set yet.</span>';
}
// "Failed to fetch" only means the browser got no usable answer from the save script. Say what that usually means.
// "https://script.google.com/macros/s/AKfycb…xyz/exec" -> the start and end only, enough to compare with the Settings tab
const shortLink = u => { u = String(u || '(none)'); return u.length > 70 ? u.slice(0, 48) + '…' + u.slice(-14) : u; };
function netError(e) {
  const m = String((e && e.message) || e);
  if (e && (e.name === 'TypeError' || /failed to fetch|networkerror|load failed/i.test(m))) {
    return 'could not reach the save script. This usually means the script link stored in the sheet is out of date, or the script is not shared with "Anyone". The sheet admin should redeploy it (see the README), then press Reload. Link used: ' + shortLink(scriptUrl) + '.';
  }
  return m;
}

// ----- the profile button -----
// One button, three jobs, depending on whether this player is already in the sheet:
//   not in the sheet yet        -> "Set up my profile"  (first time: creates the column with name, ID, servers)
//   in the sheet, same servers  -> "Load my lists"      (refresh lists from the sheet)
//   in the sheet, servers changed -> "Update profile"   (saves the new servers; saved lists stay as they are)
const sameServers = (a, b) => { const x = new Set(a), y = new Set(b); return x.size === y.size && [...x].every(v => y.has(v)); };
function profileState() {
  if (!me.name || !me.playerId) return {mode: 'incomplete'};
  const u = users.find(x => x.playerId && same(x.playerId, me.playerId) && same(x.username, me.name));
  if (!u) return {mode: 'setup'};
  return {mode: sameServers(me.servers, u.servers || []) ? 'load' : 'update', u};
}
function renderProfileButton() {
  const st = profileState();
  const label = {incomplete: 'Load my lists', setup: 'Set up my profile', load: 'Load my lists', update: 'Update profile'}[st.mode];
  const help = {
    incomplete: 'Enter your user name, player ID and Discord server(s). The first time you use this site, this sets up your profile.',
    setup: 'First time here? Your profile is not in the sheet yet. Fill in your user name, player ID and Discord server(s) (separate several with commas), then press Set up my profile. After that, add your cards below and press Save to sheet.',
    load: 'Your profile is in the sheet. Press Load my lists to refresh your lists. If you change your servers, this button turns into Update profile. You only see players who share a server with you.',
    update: 'You changed your servers. Press Update profile to save them. Your saved card lists stay as they are.'
  }[st.mode];
  const b = $('#loadMe'); if (b.textContent !== label) b.textContent = label;
  $('#profileHelp').textContent = help;
}
// Set up my profile / Update profile: writes the name, ID and servers to the sheet.
// Update keeps the lists exactly as saved in the sheet (unsaved list edits are not pushed); a first-time setup saves the lists too.
async function saveProfile(st) {
  if (!scriptUrl) return toast('This sheet has no save script yet. The sheet owner needs to open the Apps Script web app URL once.');
  if (!me.name || !/^[A-Za-z0-9_-]{1,30}$/.test(me.playerId)) return toast('Enter a user name and a player ID (letters, numbers, - or _)');
  const first = st.mode === 'setup';
  const body = first
    ? {forTrade: listText('forTrade'), lookingFor: me.lookingFor.join(',')}
    : {forTrade: formatList(sortCodes(st.u.forTrade), st.u.qty), lookingFor: st.u.lookingFor.join(',')};
  const btn = $('#loadMe'); btn.disabled = true;
  try {
    const r = await (await fetch(scriptUrl, {method: 'POST', headers: {'Content-Type': 'text/plain'},
      body: JSON.stringify({playerId: me.playerId, username: me.name, servers: formatServers(me.servers), ...body, website: $('#website').value})})).json();
    if (!r.ok) throw new Error(r.error || 'Could not save the profile');
    store.set('cs_name', me.name); store.set('cs_pid', me.playerId); store.set('cs_servers', formatServers(me.servers));
    if (first) dirty = false;                       // the lists were saved along with the profile
    toast(first ? 'Profile created' : 'Profile updated');
    await loadSheet(sheetId); banner(); setInfo(); renderFilters(); render(); renderMatches();
    syncProfile(true); updateSaveState();
  } catch (e) { toast('Failed: ' + netError(e)); }
  btn.disabled = false; renderProfileButton();
}

function syncProfile(collapse) {
  const set = !!(me.name && me.playerId);
  // collapsed line: who you are, one chip per server, and a hint. (Hidden while the section is open.)
  $('#profileSum').innerHTML = set
    ? `${esc(me.name)} (${esc(me.playerId)}) · ` + (me.servers.length
        ? (me.servers.length > 1 ? 'Servers: ' : 'Server: ') + me.servers.map(x => `<span class="chip">${esc(x)}</span>`).join(' ')
        : 'no server set') + ' · tap to edit'
    : '';
  renderServers(); renderProfileButton();
  if (!set) $('#profile').open = true;
  else if (collapse) $('#profile').open = false;
}
function findMe(quiet) {
  const name = $('#uname').value.trim(), pid = $('#pid').value.trim();
  if (!name || !pid) { if (!quiet) toast('Enter a user name and player ID'); return; }
  me.name = name; me.playerId = pid;
  store.set('cs_name', name); store.set('cs_pid', pid);
  loadedKey = (name + '|' + pid).toLowerCase();
  // a player is the column whose user name AND player ID both match
  const u = users.find(x => x.playerId && same(x.playerId, pid) && same(x.username, name));
  const who = $('#who');
  if (u) {
    LISTS.forEach(k => { me[k] = sortCodes(u[k]); bad[k] = []; });
    me.qty = {...(u.qty || {})};
    me.servers = u.servers || []; $('#servers').value = formatServers(me.servers); store.set('cs_servers', formatServers(me.servers));
    syncProfile(true);
    dirty = false;
    who.className = 'ok';
    who.textContent = `Loaded your lists from the sheet: ${me.forTrade.length} for trade (${totalCopies()} copies), ${me.lookingFor.length} looking for.`;
  } else {
    const byPid = users.find(x => x.playerId && same(x.playerId, pid));
    const byName = users.filter(x => same(x.username, name));
    who.className = 'mute';
    if (byPid) who.textContent = `This player ID is saved under the name "${byPid.username}". Enter that exact name to load it.`;
    else if (byName.some(x => !x.playerId)) who.textContent = `Found a column named "${name}" but its PUID cell reads as empty. In the sheet, format row 2 as Plain text and retype the PUID.`;
    else who.textContent = 'This user name and player ID are not in the sheet yet. Press Set up my profile to create your profile.';
  }
  renderLists(); render(); renderMatches(); updateSaveState();
}
// Load = refresh from the sheet first, so you always get the latest marks, then fill both boxes
async function loadMine() {
  const name = $('#uname').value.trim(), pid = $('#pid').value.trim();
  if (!name || !pid) return toast('Enter a user name and player ID');
  $('#loadMe').disabled = true;
  try { await loadSheet(sheetId); banner(); setInfo(); renderFilters(); }
  catch (e) { toast('Could not refresh the sheet, using what was loaded earlier'); }
  $('#loadMe').disabled = false;
  findMe(false);
}
$('#loadMe').onclick = () => { const st = profileState(); if (st.mode === 'setup' || st.mode === 'update') saveProfile(st); else loadMine(); };
['uname', 'pid', 'servers'].forEach(id => $('#' + id).onkeydown = e => { if (e.key === 'Enter') $('#loadMe').click(); });

// when the Cards or Matches tab opens, make sure this player's saved lists are already preselected
function autoLoad() {
  const key = (me.name + '|' + me.playerId).toLowerCase();
  if (me.name && me.playerId && !dirty && key !== loadedKey) findMe(true);
}

const listText = k => formatList(me[k], k === 'forTrade' ? me.qty : null);
const totalCopies = () => me.forTrade.reduce((n, c) => n + copies(c), 0);
const copies = c => me.qty[c] || 1;
function overlap() {
  const s = set(me.lookingFor);
  return me.forTrade.filter(c => s.has(c));
}

function errFor(k) {
  const dup = set(overlap());
  const msgs = [];
  if (bad[k].length) msgs.push('Not a card (1-' + TOTAL + ', optional F): ' + bad[k].join(', '));
  const here = me[k].filter(c => dup.has(c));
  if (here.length) msgs.push('Also in your ' + LIST_NAME[k === 'forTrade' ? 'lookingFor' : 'forTrade'] + ' list: ' + here.map(label).join(', ') + '. A card can\'t be both.');
  return msgs.join(' ');
}

// skipEl = the input being typed in right now, so its text isn't rewritten under the cursor
function renderLists(skipEl) {
  LISTS.forEach(k => {
    const inp = $('#in-' + k);
    if (inp !== skipEl) inp.value = listText(k);
    $('#chips-' + k).innerHTML = chips(me[k], k === 'forTrade' ? me.qty : null);
    $('#err-' + k).textContent = errFor(k);
  });
  // the Cards tab editor shows whichever list is being picked
  const ci = $('#in-cards');
  if (ci !== skipEl) ci.value = listText(mode);
  ci.placeholder = mode === 'forTrade' ? 'e.g. 7, 22x2, 90F (x2 = two copies)' : 'e.g. 3, 12F, 40';
  $('#ceLabel').textContent = LIST_NAME[mode];
  $('#ceWho').textContent = (me.name && me.playerId) ? `Editing as ${me.name} (${me.playerId})` + (me.servers.length ? ` · ${formatServers(me.servers)}` : '') : 'Enter your user name and player ID on the My Lists tab to load and save.';
  $('#err-cards').textContent = errFor(mode);
  renderExport();
}

// ----- Share your trades: the lists as a message to paste elsewhere -----
//   LF: <cards you're looking for> //
//   FT: <cards you can trade>        (7x2 = two copies)
function tradeText() {
  return `LF: ${me.lookingFor.length ? me.lookingFor.join(', ') : 'none'} //\nFT: ${me.forTrade.length ? listText('forTrade') : 'none'}`;
}
function renderExport() { $('#tradeText').textContent = tradeText(); }
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* not available (older or in-app browsers): use the fallback below */ }
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  document.body.removeChild(t); return ok;
}
$('#copyTrade').onclick = async () => {
  const ok = await copyText(tradeText());
  $('#copyInfo').textContent = ok ? 'Copied! Paste it anywhere.' : 'Could not copy automatically. Select the text above and copy it.';
  if (ok) toast('Trade info copied');
  clearTimeout(copyTimer); copyTimer = setTimeout(() => $('#copyInfo').textContent = '', 4000);
};
let copyTimer;

function typed(k, inp) {
  const p = parseList(inp.value);
  me[k] = p.ok; bad[k] = p.bad; dirty = true;
  if (k === 'forTrade') me.qty = p.qty;                  // copies only apply to For trade
  renderLists(inp); render(); updateSaveState();
}
LISTS.forEach(k => {
  const inp = $('#in-' + k);
  inp.oninput = () => typed(k, inp);
  inp.onblur = () => { bad[k] = []; renderLists(); };   // tidy the text, dropping anything unrecognised
});
$('#in-cards').oninput = () => typed(mode, $('#in-cards'));
$('#in-cards').onblur = () => { bad[mode] = []; renderLists(); };
$('#servers').oninput = () => {
  me.servers = parseServers($('#servers').value);   // the profile button (Set up / Update profile) saves this
  store.set('cs_servers', formatServers(me.servers));
  syncProfile(false); renderLists(); updateSaveState(); renderMatches();
};
$('#servers').onblur = () => { $('#servers').value = formatServers(me.servers); };
['uname', 'pid'].forEach(id => $('#' + id).oninput = () => {
  me.name = $('#uname').value.trim(); me.playerId = $('#pid').value.trim();
  store.set('cs_name', me.name); store.set('cs_pid', me.playerId);   // remembered right away, not only after Load or Save
  syncProfile(false); renderLists($('#' + id)); updateSaveState();
});

function problems() {
  const p = [];
  if (!scriptUrl) p.push('This sheet has no save script yet. The sheet owner needs to open the Apps Script web app URL once.');
  if (!me.name || !/^[A-Za-z0-9_-]{1,30}$/.test(me.playerId)) p.push('Enter a user name and a player ID (letters, numbers, - or _) on the My Lists tab.');
  if (bad.forTrade.length || bad.lookingFor.length) p.push('Fix the unrecognised card entries.');
  if (overlap().length) p.push('Remove cards that are in both lists.');
  return p;
}
function updateSaveState() {
  const p = problems();
  const info = p.length ? p[0] : (dirty ? 'Unsaved changes' : '');
  ['save', 'save2'].forEach(id => $('#' + id).disabled = p.length > 0);
  $('#saveInfo').textContent = info; $('#saveInfo2').textContent = info;
  renderProfileButton();
}

async function doSave() {
  const p = problems(); if (p.length) return toast(p[0]);
  $('#save').disabled = true; $('#save2').disabled = true;
  try {
    const r = await (await fetch(scriptUrl, {method: 'POST', headers: {'Content-Type': 'text/plain'},
      body: JSON.stringify({playerId: me.playerId, username: me.name, servers: formatServers(me.servers), forTrade: listText('forTrade'), lookingFor: me.lookingFor.join(','), website: $('#website').value})})).json();
    if (!r.ok) throw new Error(r.error || 'Save failed');
    store.set('cs_name', me.name); store.set('cs_pid', me.playerId);
    dirty = false; toast('Saved to the sheet');
    await loadSheet(sheetId); renderMatches(); banner(); setInfo(); renderFilters(); render();
  } catch (e) { toast('Save failed: ' + netError(e)); }
  updateSaveState();
}
$('#save').onclick = doSave;
$('#save2').onclick = doSave;

// ---------- cards tab ----------
function banner() {
  const b = $('#goldbanner');
  b.className = 'banner' + (goldOpen ? ' open' : '');
  b.textContent = goldOpen
    ? 'Gold trading is OPEN right now. Gold cards can be traded or gifted today only.'
    : 'Gold trading is closed. Gold cards can only be traded or gifted in special windows (48h notice, then one day). Blue cards can be traded any day.';
}

// multi-select filter chips
function fchip(g, v, text, on) { return `<button class="fchip ${on ? 'on' : ''}" data-g="${g}" data-v="${esc(v)}">${esc(text)}</button>`; }
function allOn(g) { return UNIVERSE[g].every(x => filt[g].has(x)); }
function renderFilters() {
  const unknown = cards.some(c => !c.stars);
  $('#f-sets').innerHTML = fchip('sets', '*', 'All', allOn('sets')) + SETS.map(s => fchip('sets', s, s, filt.sets.has(s))).join('');
  $('#f-rar').innerHTML = fchip('rar', '*', 'All', allOn('rar')) + fchip('rar', 'normal', 'Normal', filt.rar.has('normal')) + fchip('rar', 'gold', 'Gold', filt.rar.has('gold'));
  $('#f-stars').innerHTML = fchip('stars', '*', 'All', allOn('stars')) + [1, 2, 3, 4, 5].map(v => fchip('stars', String(v), v + '★', filt.stars.has(v))).join('')
    + (unknown ? fchip('stars', '0', '? not set yet', filt.stars.has(0)) : '');
}
$('#filters').onclick = e => {
  const b = e.target.closest('.fchip'); if (!b) return;
  const g = b.dataset.g, v = b.dataset.v, s = filt[g];
  if (v === '*') { const all = allOn(g); s.clear(); if (!all) UNIVERSE[g].forEach(x => s.add(x)); }
  else { const key = g === 'stars' ? Number(v) : v; s.has(key) ? s.delete(key) : s.add(key); }
  renderFilters(); render();
};

// copies shown on the card buttons (For trade only, when you hold more than one)
const qtyTag = c => (me.qty[c] > 1 && me.forTrade.includes(c)) ? ` ×${me.qty[c]}` : '';
// − / + under a selected card in the For trade picker. Going below 1 un-selects the card.
const stepper = (c, mine) => mine.has(c)
  ? `<div class="qty"><span>${isFoil(c) ? 'Foil' : 'Normal'}</span><button data-c="${c}" data-q="-1" aria-label="One less">−</button><b>${copies(c)}</b><button data-c="${c}" data-q="1" aria-label="One more">+</button></div>` : '';
function render() {
  const q = $('#q').value.trim();
  const list = cards.filter(c => (!q || String(c.n).startsWith(q)) && filt.sets.has(c.set) && filt.rar.has(c.rarity) && filt.stars.has(c.stars));
  const mine = set(me[mode]);
  $('#modehelp').textContent = mode === 'lookingFor'
    ? 'Cards you don\'t own yet. Only cards you don\'t own can be gifted or requested in a trade. Cards already in your sheet are preselected.'
    : 'Duplicates only. Picking a card here removes it from your "Looking for" list. Cards already in your sheet are preselected.';
  const shown = set(list.map(c => c.n));
  const hidden = me[mode].filter(c => !shown.has(num(c))).length;
  $('#count').textContent = `Showing ${list.length} of ${TOTAL} cards · ${me.lookingFor.length} looking for · ${me.forTrade.length} for trade (${totalCopies()} copies)`
    + (hidden ? ` · ${hidden} selected hidden by the filters` : '');
  let html = '', cur = '';
  list.forEach(c => {
    if (c.set !== cur) {
      if (cur) html += '</div></div>';
      cur = c.set;
      const first = SETS.indexOf(c.set) * 9 + 1;
      html += `<div class="setblock"><div class="sethead"><span>${esc(c.set)} set</span><span>${first}-${first + 8}</span></div><div class="grid">`;
    }
    const n = String(c.n), f = n + 'F';
    const sel = mine.has(n) || mine.has(f);
    html += `<div class="card ${c.rarity === 'gold' ? 'gold' : ''} ${sel ? 'sel' : ''}">
      <div class="st">${c.stars ? '★'.repeat(c.stars) : '<span class="unk">★?</span>'}${c.rarity === 'gold' ? '<span class="goldtag">GOLD</span>' : ''}</div>
      <div class="pic ${mine.has(f) ? 'foil' : ''}"><img src="cards/${n}.webp" alt="Card ${n}" loading="lazy" onerror="this.parentNode.classList.add('nofile')"></div>
      <b>${n}</b>
      <div class="nm">${esc(c.name)}</div>
      <div class="t"><button data-c="${n}" class="${mine.has(n) ? 'on' : ''}">Normal${qtyTag(n)}</button>
      <button data-c="${f}" class="f ${mine.has(f) ? 'on' : ''}">Foil${qtyTag(f)}</button></div>
      ${mode === 'forTrade' ? stepper(n, mine) + stepper(f, mine) : ''}</div>`;
  });
  if (cur) html += '</div></div>';
  $('#grid').innerHTML = html || '<p class="mute">No cards match these filters. Turn on more sets, rarities or stars.</p>';
}

$('#grid').onclick = e => {
  const c = e.target.dataset.c; if (!c) return;
  if (e.target.dataset.q) {                                   // − / + copies
    const next = copies(c) + Number(e.target.dataset.q);
    if (next < 1) { me.forTrade = me.forTrade.filter(x => x !== c); delete me.qty[c]; }
    else if (next <= 99) { if (next > 1) me.qty[c] = next; else delete me.qty[c]; }
    bad.forTrade = []; dirty = true;
    renderLists(); render(); updateSaveState();
    return;
  }
  const other = mode === 'lookingFor' ? 'forTrade' : 'lookingFor';
  const s = set(me[mode]); s.has(c) ? s.delete(c) : s.add(c);
  me[mode] = sortCodes([...s]);
  if (mode === 'forTrade' && !s.has(c)) delete me.qty[c];       // un-selected: forget its copies
  if (s.has(c)) { me[other] = me[other].filter(x => x !== c); if (other === 'forTrade') delete me.qty[c]; }   // can't be looking for and trading the same card   // can't be looking for and trading the same card
  bad.forTrade = []; bad.lookingFor = []; dirty = true;
  renderLists(); render(); updateSaveState();
};
$('#mode').onclick = e => { if (!e.target.dataset.m) return; mode = e.target.dataset.m;
  document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b === e.target)); renderLists(); render(); };
$('#q').oninput = render;

// ---------- matches tab ----------
function chips(arr, qty) {
  return arr.map(c => {
    const g = isGold(c);
    return `<span class="chip ${isFoil(c) ? 'f' : ''} ${g ? 'g' : ''} ${g && !goldOpen ? 'locked' : ''}">${label(c)}${qty && qty[c] > 1 ? ' ×' + qty[c] : ''}${g ? ' ★gold' : ''}</span>`;
  }).join('');
}

// Matches. A trade is 1 card for 1 card, so a provider only counts as an even swap when they have a card you want
// (their FT on your LF) AND want a card you have (their LF on your FT). See findMatches in logic.js.
// Providers that only satisfy the first half are listed separately, without a "Trade completed" button.
let mutualRows = [], oneWayRows = [];   // behind the buttons currently on screen
function matchCard(code, locked) {
  const n = num(code), c = cardOf(code), foil = isFoil(code), g = isGold(code);
  return `<div class="mcard">
    <div class="st">${c && c.stars ? '★'.repeat(c.stars) : ''}${g ? '<span class="goldtag">GOLD</span>' : ''}</div>
    <div class="pic ${foil ? 'foil' : ''}"><img src="cards/${n}.webp" alt="Card ${n}" loading="lazy" onerror="this.parentNode.classList.add('nofile')"></div>
    <b>#${n}</b><div class="mute">${foil ? 'Foil' : 'Normal'}</div>
  </div>`;
}
// " · Server: X" next to a player: the servers they share with me (or all of theirs when I haven't set any)
function serverTag(p) {
  const list = me.servers.length ? p.shared : (p.user.servers || []);
  return list.length ? ' · Server: ' + esc(list.join(', ')) : '';
}
// Explains the server filter: how many players are left out, or a tip when no server is set yet
function serverNote(hidden) {
  return hidden ? `<p class="mute">${hidden} other player${hidden === 1 ? ' is' : 's are'} hidden because they haven't listed a server you're on.</p>` : '';
}
// Top of the Matches tab: which servers the list is limited to (or a tip to set one)
function serverLine() {
  return me.servers.length
    ? `<p class="mute svline">Showing players on your server${me.servers.length > 1 ? 's' : ''}: ${me.servers.map(x => `<span class="chip">${esc(x)}</span>`).join(' ')} <span>(change them on My Lists)</span></p>`
    : '<p class="mute svline">You haven\'t set a server, so everyone is shown. Add your Discord server(s) on the My Lists tab to only see players on the same server.</p>';
}
function renderMatches() {
  $('#matches').innerHTML = serverLine() + '<h2 class="mh2">Cards you\'re looking for</h2>' + getSection()
    + '<h2 class="mh2">Who wants your spare cards</h2>' + wantedSection();
}

// Who wants the cards in my For trade list (the other direction). No button here: a trade is 1-for-1, so
// players who also have something you want are marked, and the rest are people you can offer a swap to.
function wantedSection() {
  if (!me.forTrade.length) return '<p class="mute">Add cards to your For trade list (My Lists or Cards tab) to see who wants them.</p>';
  const {rows, hidden} = findWanted(me, users);
  if (!rows.length) return '<p class="mute">Nobody' + (me.servers.length ? ' on your server' + (me.servers.length > 1 ? 's' : '') : '') + ' is looking for the cards on your For trade list right now. Press Reload to check for new updates.</p>' + serverNote(hidden);
  const unwanted = me.forTrade.length - rows.length;
  return '<p class="mute">Players who are looking for cards you have spare.</p>' + serverNote(hidden) + rows.map(r => {
    const locked = isGold(r.code) && !goldOpen;
    return `<div class="box mrow ${locked ? 'locked' : ''}">${matchCard(r.code)}
      <div class="mprov">
        <p class="mute" style="margin:0">${r.wanters.length} ${r.wanters.length === 1 ? 'player wants' : 'players want'} this${r.copies > 1 ? ' · you have ×' + r.copies : ''}</p>
        ${locked ? '<p class="mute" style="margin:0">Gold trading is closed right now, so this card can\'t be traded yet.</p>' : ''}
        ${r.wanters.map(w => `<div class="prov"><span><b>${esc(w.user.username || 'unnamed')}</b> <span class="mute">Player ID: ${esc(w.user.playerId || 'not listed')}${serverTag(w)}</span></span>
          ${w.theyHave.length ? `<span class="tag swap">Even swap: has ${w.theyHave.map(label).join(', ')}</span>` : ''}</div>`).join('')}
      </div></div>`;
  }).join('') + (unwanted ? `<p class="mute">${unwanted} card${unwanted === 1 ? '' : 's'} on your For trade list ${unwanted === 1 ? 'isn\'t' : 'aren\'t'} wanted by anyone yet.</p>` : '');
}

// The "cards you're looking for" half of the Matches tab: who has them, and the even swaps. Returns HTML.
function getSection() {
  mutualRows = []; oneWayRows = [];
  if (!me.lookingFor.length) {
    return '<p class="mute">Add at least one card to your Looking for list (My Lists or Cards tab). Enter your user name and player ID on My Lists too, so you can mark trades as completed.</p>';
  }
  const res = findMatches(me, users, {goldOpen});
  mutualRows = res.mutual; oneWayRows = res.oneWay;
  const note = serverNote(res.hidden);
  if (!mutualRows.length && !oneWayRows.length) {
    return '<p class="mute">Nobody' + (me.servers.length ? ' on your server' + (me.servers.length > 1 ? 's' : '') : '') + ' has marked FT on a card you\'re looking for yet. Press Reload to check for new updates.</p>' + note;
  }
  let html = note;
  if (!me.forTrade.length) html += '<p class="mute">Your For trade list is empty. Trades are 1 card for 1 card, so add the cards you can give to see even swaps.</p>';
  html += '<h3 class="mh">Even swaps</h3>';
  html += mutualRows.length
    ? '<p class="mute">You get the card on the left. Pick which of your cards to give; each player on the right wants it.</p>' + mutualRows.map((r, i) => {
      const locked = isGold(r.code) && !goldOpen;
      return `<div class="box mrow ${locked ? 'locked' : ''}">${matchCard(r.code)}
        <div class="mprov">
          ${locked ? '<p class="mute" style="margin:0">Gold trading is closed right now, so this card can\'t be traded yet.</p>' : ''}
          ${r.providers.map((p, j) => `<div class="prov"><span><b>${esc(p.user.username || 'unnamed')}</b> <span class="mute">Player ID: ${esc(p.user.playerId || 'not listed')}${(p.user.qty && p.user.qty[r.code] > 1) ? ' · has ×' + p.user.qty[r.code] : ''}${serverTag(p)}</span></span>
            <span class="swap">you give <select class="give" data-i="${i}" data-j="${j}">${p.give.map(c => `<option value="${c}">${label(c)}${copies(c) > 1 ? ' (you have ×' + copies(c) + ')' : ''}</option>`).join('')}</select>
            <button class="btn done" data-i="${i}" data-j="${j}" ${locked ? 'disabled' : ''}>Trade completed</button></span></div>`).join('')}
        </div></div>`;
    }).join('')
    : '<p class="mute">No even swaps yet. Nobody who has a card you want also wants one of yours.</p>';
  if (oneWayRows.length) {
    html += '<h3 class="mh">They have it, but want nothing you have</h3><p class="mute">Not a 1-for-1 swap yet. You could still ask them, or add more cards to your For trade list.</p>';
    html += oneWayRows.map(r => `<div class="box mrow">${matchCard(r.code)}<div class="mprov">
      ${r.providers.map(p => `<div class="prov"><span><b>${esc(p.user.username || 'unnamed')}</b> <span class="mute">Player ID: ${esc(p.user.playerId || 'not listed')}${(p.user.qty && p.user.qty[r.code] > 1) ? ' · has ×' + p.user.qty[r.code] : ''}${serverTag(p)}</span></span></div>`).join('')}
    </div></div>`).join('');
  }
  const none = me.lookingFor.length - new Set([...mutualRows, ...oneWayRows].map(r => r.code)).size;
  if (none) html += `<p class="mute">${none} more card${none === 1 ? '' : 's'} on your Looking for list ${none === 1 ? 'is' : 'are'} not marked FT by anyone yet.</p>`;
  return html;
}

// "Trade completed": for the card you get (X) and the card you give (Y), clears your LF on X and their FT on X,
// and their LF on Y and your FT on Y.
$('#matches').onclick = e => {
  const b = e.target.closest('.done'); if (!b) return;
  const r = mutualRows[+b.dataset.i], p = r && r.providers[+b.dataset.j];
  const sel = b.parentNode.querySelector('select.give');
  if (p && sel && sel.value) completeTrade(r.code, p.user, sel.value, b);
};
async function completeTrade(code, u, give, btn) {
  if (!scriptUrl) return toast('This sheet has no save script yet.');
  if (!me.name || !me.playerId) return toast('Enter your user name and player ID on My Lists first');
  if (dirty) return toast('Save your lists first, then mark the trade completed');
  if (!confirm(`Mark this trade as completed?\n\nYou get ${label(code)} and give ${label(give)} to ${u.username} (${u.playerId}).\nThis removes ${label(code)} from your Looking for and takes one copy off their For trade, and removes ${label(give)} from their Looking for and takes one copy off your For trade.`)) return;
  btn.disabled = true;
  try {
    const r = await (await fetch(scriptUrl, {method: 'POST', headers: {'Content-Type': 'text/plain'},
      body: JSON.stringify({action: 'complete', playerId: me.playerId, username: me.name, targetPlayerId: u.playerId, targetUsername: u.username, card: code, giveCard: give, website: $('#website').value})})).json();
    if (!r.ok) throw new Error(r.error || 'Could not complete');
    toast('Trade recorded');
    await loadSheet(sheetId); setInfo(); banner(); renderFilters();
    findMe(true);                       // reload my lists from the sheet; this also redraws Matches and the Cards grid
  } catch (err) { toast('Failed: ' + netError(err)); renderMatches(); }
}

// ---------- tabs ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  ['me', 'cards', 'match'].forEach(t => $('#t-' + t).hidden = t !== b.dataset.t);
  if (b.dataset.t !== 'me') autoLoad();
  if (b.dataset.t === 'cards') { renderLists(); render(); }
  if (b.dataset.t === 'match') renderMatches();
});

// ---------- theme ----------
const THEMES = ['night', 'autumn', 'berry', 'ocean'];
function applyTheme(t) {
  if (!THEMES.includes(t)) t = 'night';
  if (t === 'night') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  $('#theme').value = t;
}
applyTheme(store.get('cs_theme'));
$('#theme').onchange = () => { store.set('cs_theme', $('#theme').value); applyTheme($('#theme').value); };

// ---------- start ----------
$('#uname').value = me.name = store.get('cs_name');
$('#pid').value = me.playerId = store.get('cs_pid');
$('#servers').value = store.get('cs_servers'); me.servers = parseServers($('#servers').value);
syncProfile(true);
// With a configured sheet, that sheet is always used (an older personal choice saved in the cookie is dropped)
const configuredSheet = defaultSheet();
if (configuredSheet) store.del('cs_sheet');
const savedSheet = configuredSheet || store.get('cs_sheet');
if (savedSheet) connect(savedSheet, false); else showConnect('', '');
