/**
 * Critter Swap backend (saving only). The web page reads the sheet directly; this script writes to it.
 *
 * Setup (once):
 *   1. Open your trade sheet > Extensions > Apps Script, and paste this file in.
 *   2. Deploy > New deployment > Web app > Execute as: Me, Access: Anyone.
 *   3. Open the web app URL (ends with /exec) once in your browser.
 *      That writes the URL into a Settings tab, so players only ever need the sheet link.
 *   4. Share the sheet as "Anyone with the link: Viewer" so the page can read it.
 *
 * The album tab ("Latest-Album") is a grid, one column per player:
 *   USERNAME | name | name | ...
 *   PUID     | id   | id   | ...
 *   SERVER   | "Server A, Server B" | ...   (the Discord servers the player trades on, comma separated)
 *   then 135 rows for cards 1..135, followed by 135 rows for foil cards 1F..135F
 *   A player's cell is "FT" (for trade), "LF" (looking for) or blank. "FT3" = 3 copies for trade.
 * The three header rows are found by their label in column A, so their order doesn't matter, but the
 * card rows must come right after them. If the SERVER row is missing, the script adds it below PUID.
 * Keep the PUID row formatted as Plain text. Don't reorder or delete the card rows.
 * Other tabs (created automatically):
 *   Settings: key | value                     (goldTrading = on / off, scriptUrl = filled in for you)
 *   Cards:    number | name | stars | rarity  (optional; blank cell = keep the site's default)
 */
const ALBUM_TAB = 'Latest-Album';
const TOTAL = 135;                 // cards per version; the foil block follows the normal block
const HEADER_KEYS = { USERNAME: 'username', PUID: 'puid', SERVER: 'server', SERVERS: 'server' };

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function ensureSheet_(name, head, seed) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(head);
    (seed || []).forEach(r => sh.appendRow(r));
  }
  return sh;
}

// Creates the album tab (if it doesn't exist) with the card rows in the right order.
function ensureAlbum_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(ALBUM_TAB);
  if (sh) return sh;
  sh = ss.insertSheet(ALBUM_TAB);
  const col = [['USERNAME'], ['PUID'], ['SERVER']];
  for (let n = 1; n <= TOTAL; n++) col.push([String(n)]);
  for (let n = 1; n <= TOTAL; n++) col.push([n + 'F']);
  sh.getRange(1, 1, col.length, 1).setNumberFormat('@').setValues(col);
  sh.setFrozenRows(3); sh.setFrozenColumns(1);
  return sh;
}

// Where things are, found by the labels in column A (1-based rows): {username, puid, server, first, last}.
// first = row of card 1 (the row after the last header row), last = row of card 135F.
// A missing SERVER row is added below the USERNAME / PUID rows.
function layout_(sh) {
  const n = Math.max(1, Math.min(12, sh.getLastRow()));
  const a = sh.getRange(1, 1, n, 1).getValues().map(r => String(r[0]).trim().toUpperCase());
  const L = { username: 0, puid: 0, server: 0 };
  a.forEach((lab, i) => {
    if (lab === 'USERNAME' && !L.username) L.username = i + 1;
    else if (lab === 'PUID' && !L.puid) L.puid = i + 1;
    else if (/^SERVERS?\b/.test(lab) && !L.server) L.server = i + 1;
  });
  if (!L.username) L.username = 1;
  if (!L.puid) L.puid = 2;
  const headEnd = Math.max(L.username, L.puid);
  // card 1 is the first row below the user name / PUID rows whose label is "1"
  let first = 0;
  for (let i = headEnd; i < n; i++) if (a[i] === '1') { first = i + 1; break; }
  if (!first) first = Math.max(L.username, L.puid, L.server) + 1;   // labels unreadable: assume the cards follow the headers
  if (!L.server) {
    // a header row between the known headers and card 1 that has a different label is the server row
    for (let r = 1; r < first; r++) if (r !== L.username && r !== L.puid) { L.server = r; break; }
  }
  if (!L.server) {                      // really no server row: add one below USERNAME / PUID
    sh.insertRowAfter(headEnd);
    sh.getRange(headEnd + 1, 1).setNumberFormat('@').setValue('SERVER');
    L.server = headEnd + 1;
    first++;
  }
  L.first = first;
  L.last = L.first + TOTAL * 2 - 1;
  return L;
}

// "Server A, Server B" or ["Server A","Server B"] -> "SERVER A, SERVER B"
// Always UPPER CASE (trimmed, no repeats, max 10 of 40 characters), so the same server can't end up spelled two ways.
function cleanServers_(v) {
  let list;
  if (Array.isArray(v)) list = v;
  else {
    const t = String(v == null ? '' : v).trim();
    try { const j = t.charAt(0) === '[' ? JSON.parse(t) : null; list = Array.isArray(j) ? j : t.split(/[,;\n]+/); }
    catch (e) { list = t.replace(/[\[\]"]/g, ' ').split(/[,;\n]+/); }
  }
  const out = [];
  list.forEach(x => {
    const t = String(x).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).toUpperCase();
    if (t && out.indexOf(t) < 0) out.push(t);
  });
  return out.slice(0, 10).join(', ');
}

function setSetting_(key, value) {
  const sh = ensureSheet_('Settings', ['key', 'value'], [['goldTrading', 'off']]);
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

// Cards tab: one row per card (number | name | stars | rarity). Fill in names and stars here
// and the website shows them (stars 1-5, rarity "normal" or "gold"). Only seeded while the tab is empty.
const GOLD_CARDS = [63, 72, 80, 90, 96, 98, 106, 108, 113, 114, 117, 121, 123, 125, 131, 134, 135];
function seedCards_() {
  const sh = ensureSheet_('Cards', ['number', 'name', 'stars', 'rarity']);
  if (sh.getLastRow() > 1) return;
  const rows = [];
  for (let n = 1; n <= TOTAL; n++) rows.push([n, '', '', GOLD_CARDS.indexOf(n) >= 0 ? 'gold' : 'normal']);
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
}

// Safe to run many times.
function setup_() {
  ensureAlbum_();
  seedCards_();
  const url = ScriptApp.getService().getUrl();
  if (url) setSetting_('scriptUrl', url);
}

// ?action=grid  -> the album tab as rows of text, plus the Gold-trading switch (the page reads this: it's live and exact, unlike a cached public read)
// anything else -> finish setup. Open the /exec URL once in a browser to do that.
function doGet(e) {
  try { return doGet_(e); } catch (err) { return json_({ ok: false, error: 'Script error: ' + err.message }); }
}
function doGet_(e) {
  if (e && e.parameter && e.parameter.action === 'grid') {
    const sh = ensureAlbum_();
    layout_(sh);      // makes sure the SERVER row exists before the page reads the grid
    const rows = sh.getDataRange().getValues().map(r => r.map(v => v === '' || v == null ? '' : String(v)));
    // the live Gold-trading switch too, so the page doesn't depend on Google's cached public copy of the Settings tab
    const st = ensureSheet_('Settings', ['key', 'value'], [['goldTrading', 'off']]).getDataRange().getValues();
    const gold = st.some(r => String(r[0]) === 'goldTrading' && String(r[1]).trim().toLowerCase() === 'on');
    return json_({ ok: true, rows: rows, gold: gold });
  }
  setup_();
  return json_({ ok: true, message: 'Critter Swap is set up. You can close this tab.' });
}

// "12" -> normal card 12, "12F" -> foil card 12, as a row number (or 0 if invalid).
function rowFor_(code, L) {
  const m = /^(\d{1,3})(F?)$/.exec(code);
  const n = m && Number(m[1]);
  if (!m || n < 1 || n > TOTAL) return 0;
  return L.first + (m[2] ? TOTAL : 0) + n - 1;
}

// Write: save one player's lists into their column (found by player ID, created if new).
// Any error inside is returned as JSON ({ok:false, error}). Otherwise Google answers with an HTML error page, which the browser shows as just "Failed to fetch".
function doPost(e) {
  try { return doPost_(e); } catch (err) { return json_({ ok: false, error: 'Script error: ' + err.message }); }
}
function doPost_(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.website) return json_({ ok: false, error: 'spam' }); // honeypot
    if (d.action === 'complete') return complete_(d);
    const playerId = String(d.playerId || '').trim();
    const username = String(d.username || '').trim().slice(0, 30);
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(playerId) || !username) return json_({ ok: false, error: 'Missing or invalid name / player ID' });

    const sh = ensureAlbum_();
    const L = layout_(sh);
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const head = [sh.getRange(L.username, 1, 1, lastCol).getValues()[0], sh.getRange(L.puid, 1, 1, lastCol).getValues()[0]];   // [usernames, PUIDs]

    // existing player? The column must match BOTH the user name and the player ID.
    const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    let col = 0, isNew = false;
    for (let c = 1; c < lastCol; c++) {
      if (!same(head[1][c], playerId)) continue;
      if (same(head[0][c], username)) { col = c + 1; break; }
      // same player ID under another name: refuse, so one ID never ends up in two columns
      return json_({ ok: false, error: 'This player ID is already saved under the name "' + String(head[0][c]).trim() + '". Use that exact name, or change the name in the sheet.' });
    }
    if (!col) {   // new player: first column with an empty username and PUID
      isNew = true;
      col = lastCol + 1;
      for (let c = 1; c < lastCol; c++) {
        if (!String(head[0][c]).trim() && !String(head[1][c]).trim()) { col = c + 1; break; }
      }
      if (col > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), col - sh.getMaxColumns());
    }

    const values = [];
    for (let r = 1; r <= L.last; r++) values.push(['']);
    values[L.username - 1][0] = username;
    values[L.puid - 1][0] = playerId;
    // an older page that doesn't send servers leaves the saved ones alone
    values[L.server - 1][0] = d.servers === undefined ? (isNew ? '' : String(sh.getRange(L.server, col).getValue())) : cleanServers_(d.servers);
    // tokens look like "12", "12F" or "12x3" (3 copies; only meaningful for For trade)
    const mark = (list, tag) => String(list || '').split(',').forEach(tok => {
      const m = /^(\d{1,3}F?)(?:[X*](\d{1,2}))?$/.exec(tok.trim().toUpperCase());
      const row = m && rowFor_(m[1], L);
      if (!row) return;
      const n = tag === 'FT' && m[2] ? Math.max(1, Math.min(99, Number(m[2]))) : 1;
      values[row - 1][0] = tag + (n > 1 ? n : '');
    });
    mark(d.lookingFor, 'LF');
    mark(d.forTrade, 'FT');    // a card can only be in one list; FT wins if both were sent

    const range = sh.getRange(1, col, L.last, 1);
    range.setNumberFormat('@');      // plain text, so player IDs stay text and don't get read as numbers
    range.setValues(values);
    return json_({ ok: true, updated: !isNew });
  } finally {
    lock.releaseLock();
  }
}

const same_ = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Column (1-based) whose username (row 1) AND player ID (row 2) both match. 0 = no such player.
function findCol_(head, lastCol, playerId, username) {
  for (let c = 1; c < lastCol; c++) {
    if (same_(head[1][c], playerId) && same_(head[0][c], username)) return c + 1;
  }
  return 0;
}

// "FT" -> {tag:'FT', n:1}, "FT3" -> {tag:'FT', n:3}, "LF" -> {tag:'LF', n:1}, anything else -> null
function markOf_(v) {
  const m = /^(FT|LF)\s*(?:[X*]?\s*(\d{1,2}))?$/.exec(String(v).trim().toUpperCase());
  return m ? { tag: m[1], n: m[1] === 'FT' && m[2] ? Math.max(1, Number(m[2])) : 1 } : null;
}

// Takes one copy off a cell: FT3 -> FT2, FT2 -> FT, FT or LF -> empty.
function takeOne_(cell, m) {
  if (m.tag === 'FT' && m.n > 1) cell.setValue('FT' + (m.n - 1 > 1 ? m.n - 1 : ''));
  else cell.clearContent();
}

// "Trade completed" (1 card for 1 card): I get card X (my LF, their FT) and give card Y (my FT, their LF).
// All four cells are checked first, so a stale page can't wipe something that has changed in the meantime.
// Then my LF on X is cleared, one copy comes off their FT on X, their LF on Y is cleared, and one copy comes off my FT on Y
// (a player with FT3 keeps FT2 and can trade again).
function complete_(d) {
  const sh = ensureAlbum_();
  const L = layout_(sh);
  const rowX = rowFor_(String(d.card || '').trim().toUpperCase(), L);
  const rowY = rowFor_(String(d.giveCard || '').trim().toUpperCase(), L);
  if (!rowX) return json_({ ok: false, error: 'Invalid card' });
  if (!rowY) return json_({ ok: false, error: 'Pick the card you give. Trades are 1 card for 1 card.' });
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const head = [sh.getRange(L.username, 1, 1, lastCol).getValues()[0], sh.getRange(L.puid, 1, 1, lastCol).getValues()[0]];
  const mine = findCol_(head, lastCol, d.playerId, d.username);
  const theirs = findCol_(head, lastCol, d.targetPlayerId, d.targetUsername);
  if (!mine || !theirs) return json_({ ok: false, error: 'Could not find both players in the sheet. Reload and try again.' });
  if (mine === theirs) return json_({ ok: false, error: 'You can\'t trade with yourself.' });
  const cells = [
    [sh.getRange(rowX, mine), 'LF'], [sh.getRange(rowX, theirs), 'FT'],
    [sh.getRange(rowY, mine), 'FT'], [sh.getRange(rowY, theirs), 'LF']
  ].map(c => ({ cell: c[0], want: c[1], m: markOf_(c[0].getValue()) }));
  if (cells.some(c => !c.m || c.m.tag !== c.want)) {
    return json_({ ok: false, error: 'The sheet has changed: one of the two cards is no longer on both lists. Press Reload and check.' });
  }
  cells.forEach(c => takeOne_(c.cell, c.m));
  return json_({ ok: true });
}
