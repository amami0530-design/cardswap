/**
 * Critter Swap logic: pure functions only (no DOM, no network), so they can be reused and tested anywhere.
 * Loaded by index.html with <script src="logic.js"></script>; Node can require() it too.
 *
 * Card codes: "12" = normal card 12, "12F" = foil card 12.
 * A "user" looks like {playerId, username, forTrade: [codes], lookingFor: [codes]}.
 */
(function (root) {
  const TOTAL = 135;                                   // cards per version (15 sets x 9)
  const GOLD = new Set([63, 72, 80, 90, 96, 98, 106, 108, 113, 114, 117, 121, 123, 125, 131, 134, 135]);

  const num = c => parseInt(c, 10);
  const isFoil = c => String(c).endsWith('F');
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const sortCodes = a => [...new Set(a)].sort((x, y) => num(x) - num(y) || (isFoil(x) - isFoil(y)));

  const MAX_QTY = 99;
  // "3, 12F, 7x3, [40]" -> {ok: ['3','12F','7','40'], qty: {'7': 3}, bad: [...]}
  // "7x3" means 3 copies (also 7*3 or 7×3). qty only lists codes with more than one copy; a missing code means 1.
  // Only the For trade list uses copies; callers ignore qty for Looking for.
  function parseList(text) {
    const toks = String(text || '').replace(/[\[\]"']/g, ' ').split(/[\s,;]+/).filter(Boolean);
    const ok = [], bad = [], qty = {};
    toks.forEach(t => {
      const m = /^#?(\d{1,3})(f)?(?:[x×*](\d{1,2}))?$/i.exec(t);
      const n = m && +m[1];
      const k = m && m[3] !== undefined ? +m[3] : 1;
      if (m && n >= 1 && n <= TOTAL && k >= 1) {
        const code = n + (m[2] ? 'F' : '');
        ok.push(code);
        qty[code] = Math.min(MAX_QTY, Math.max(qty[code] || 1, k));
      } else bad.push(t);
    });
    Object.keys(qty).forEach(c => { if (qty[c] <= 1) delete qty[c]; });
    return {ok: sortCodes(ok), qty, bad};
  }

  // ['7','22'] + {'7': 2} -> "7x2, 22"   (the text shown in the list boxes and sent when saving)
  function formatList(codes, qty) {
    return codes.map(c => (qty && qty[c] > 1) ? c + 'x' + qty[c] : c).join(', ');
  }

  function sheetIdFrom(text) {
    const t = String(text || '').trim();
    if (/\/spreadsheets\/d\/e\//.test(t)) return 'PUBLISHED';   // "publish to web" link: different ID, can't be read live
    const m = t.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (m) return m[1];
    return /^[a-zA-Z0-9_-]{20,}$/.test(t) ? t : '';
  }

  // A cell is "FT" / "LF", or "FT3" = 3 copies for trade (also "FT x3"). -> {tag, n} or null
  function markOf(v) {
    const m = /^(FT|LF)\s*(?:[X×*]?\s*(\d{1,2}))?$/.exec(String(v ?? '').trim().toUpperCase());
    return m ? {tag: m[1], n: m[1] === 'FT' && m[2] ? Math.max(1, +m[2]) : 1} : null;
  }

  // ---- servers (Discord servers a player trades on) ----
  // "Server A, Server B" or ["Server A","Server B"] -> ['SERVER A','SERVER B']
  // Always UPPER CASE (trimmed, no repeats, max 10 of 40 characters), so the same server can't end up spelled two ways.
  function parseServers(text) {
    let list;
    if (Array.isArray(text)) list = text;
    else {
      const t = String(text == null ? '' : text).trim();
      try { const j = t.startsWith('[') ? JSON.parse(t) : null; list = Array.isArray(j) ? j : t.split(/[,;\n]+/); }
      catch (e) { list = t.replace(/[\[\]"]/g, ' ').split(/[,;\n]+/); }
    }
    const out = [], seen = new Set();
    list.forEach(x => {
      const v = String(x).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).toUpperCase();
      if (v && !seen.has(v)) { seen.add(v); out.push(v); }
    });
    return out.slice(0, 10);
  }
  const formatServers = arr => (arr || []).join(', ');
  // Servers two players have in common, as the other player wrote them. If I haven't set any server, nothing is filtered.
  function sharedServers(mine, theirs) {
    const m = new Set((mine || []).map(x => x.toLowerCase()));
    return (theirs || []).filter(x => m.has(x.toLowerCase()));
  }
  const serverOk = (mine, theirs) => !(mine && mine.length) || sharedServers(mine, theirs).length > 0;

  // Where the header rows and the first card row are. Rows are found by the label in column A
  // (USERNAME, PUID, SERVER), in any order, so adding or moving a header row never breaks reading.
  // {username, puid, server, first} are 0-based row indexes (server = -1 when the sheet has no SERVER row).
  function layoutOf(rows) {
    const L = {username: -1, puid: -1, server: -1, first: 0};
    for (let i = 0; i < Math.min(8, rows.length); i++) {
      const lab = String((rows[i] && rows[i][0]) ?? '').trim().toUpperCase();
      if (lab === 'USERNAME' && L.username < 0) L.username = i;
      else if (lab === 'PUID' && L.puid < 0) L.puid = i;
      else if ((lab === 'SERVER' || lab === 'SERVERS') && L.server < 0) L.server = i;
    }
    if (L.username < 0 || L.puid < 0) {
      // Google's public read can blank the text labels in column A; then count from the bottom: header rows + 270 card rows
      const hdr = Math.min(4, Math.max(2, rows.length - TOTAL * 2));
      L.username = 0; L.puid = 1; L.server = hdr >= 3 ? 2 : -1; L.first = hdr;
      return L;
    }
    // card 1 = the first row below USERNAME / PUID labelled "1"; a different-looking header row above it is the server row
    const headEnd = Math.max(L.username, L.puid);
    let first = -1;
    for (let i = headEnd + 1; i < Math.min(12, rows.length); i++) {
      if (String((rows[i] && rows[i][0]) ?? '').trim() === '1') { first = i; break; }
    }
    if (first < 0) { L.first = Math.max(L.username, L.puid, L.server) + 1; return L; }
    L.first = first;
    if (L.server < 0) for (let r = 0; r < first; r++) if (r !== L.username && r !== L.puid) { L.server = r; break; }
    return L;
  }

  // The album tab is a grid: column A = labels, then one column per player.
  //   header rows: USERNAME, PUID (player ID), SERVER (their Discord servers); then rows for cards 1-135 and 1F-135F.
  //   A player's cell holds FT (for trade) or LF (looking for), or stays blank.
  function parseGrid(rows) {
    const out = [];
    const L = layoutOf(rows);
    const width = Math.max(0, ...rows.map(r => r.length));
    const cell = (r, c) => String((rows[r] && rows[r][c]) ?? '').trim();
    for (let c = 1; c < width; c++) {
      const name = cell(L.username, c), pid = cell(L.puid, c);
      if (!name && !pid) continue;
      const forTrade = [], lookingFor = [], qty = {};
      for (let i = 0; i < TOTAL * 2; i++) {
        const m = markOf(rows[L.first + i] && rows[L.first + i][c]);
        if (!m) continue;
        const code = i < TOTAL ? String(i + 1) : (i - TOTAL + 1) + 'F';
        if (m.tag === 'FT') { forTrade.push(code); if (m.n > 1) qty[code] = m.n; } else lookingFor.push(code);
      }
      out.push({playerId: pid, username: name, servers: L.server >= 0 ? parseServers(cell(L.server, c)) : [], forTrade, lookingFor, qty});
    }
    return out;
  }

  /**
   * Matches for one player. A trade is 1 card for 1 card, so for each other player P:
   *   get  = my Looking for  ∩ P's For trade   (cards I can receive)
   *   give = my For trade    ∩ P's Looking for (cards P wants from me)
   * mutual: P has at least one card I want AND wants at least one card I have -> an even swap is possible.
   * oneWay: P has a card I want but wants nothing I have.
   * Both are grouped by the card I'd receive: [{code, providers: [{user, give: [codes], shared: [servers]}]}].
   * Server rule: when I have set servers, only players sharing at least one of them count (names compared ignoring case);
   * players who would otherwise match but don't share a server are counted in `hidden`. With no servers set, nobody is filtered.
   * While gold trading is closed, gold cards are left out of `give` (a gold card I'd receive stays visible, flagged by the page).
   */
  function findMatches(me, users, opts) {
    const goldOpen = !!(opts && opts.goldOpen);
    const tradeable = c => goldOpen || !GOLD.has(num(c));
    const myId = String(me.playerId || '').trim();
    const everyone = users.filter(u => !(myId && u.playerId && same(u.playerId, myId)));
    const others = everyone.filter(u => serverOk(me.servers, u.servers));
    const mutual = new Map(), oneWay = new Map();
    const add = (map, code, user, give) => {
      if (!map.has(code)) map.set(code, {code, providers: []});
      map.get(code).providers.push({user, give, shared: sharedServers(me.servers, user.servers)});
    };
    others.forEach(u => {
      const give = sortCodes(me.forTrade.filter(c => u.lookingFor.includes(c) && tradeable(c)));
      me.lookingFor.filter(c => u.forTrade.includes(c)).forEach(code => add(give.length ? mutual : oneWay, code, u, give));
    });
    const list = m => sortCodes([...m.keys()]).map(k => m.get(k));
    // players who have something to offer (or want something) but are left out because they share no server with me
    const hidden = everyone.filter(u => !others.includes(u) && me.lookingFor.some(c => u.forTrade.includes(c))).length;
    return {mutual: list(mutual), oneWay: list(oneWay), hidden};
  }

  /**
   * Who wants my spare cards. For each card in my For trade, every other player who has it in their Looking for:
   *   {rows: [{code, copies, wanters: [{user, theyHave: [codes], shared: [servers]}]}], hidden}
   * theyHave = cards that player has for trade that I'm looking for. When it isn't empty, an even swap with them is possible
   * (it also shows under "Even swaps"). Cards nobody wants are left out.
   */
  function findWanted(me, users) {
    const myId = String(me.playerId || '').trim();
    const everyone = users.filter(u => !(myId && u.playerId && same(u.playerId, myId)));
    const others = everyone.filter(u => serverOk(me.servers, u.servers));
    const rows = [];
    sortCodes(me.forTrade).forEach(code => {
      const wanters = others.filter(u => u.lookingFor.includes(code))
        .map(u => ({user: u, theyHave: sortCodes(me.lookingFor.filter(c => u.forTrade.includes(c))), shared: sharedServers(me.servers, u.servers)}));
      if (wanters.length) rows.push({code, copies: (me.qty && me.qty[code]) || 1, wanters});
    });
    const hidden = everyone.filter(u => !others.includes(u) && me.forTrade.some(c => u.lookingFor.includes(c))).length;
    return {rows, hidden};
  }

  const api = {TOTAL, GOLD, sortCodes, parseList, formatList, markOf, sheetIdFrom, parseGrid, findMatches, findWanted, parseServers, formatServers, sharedServers, layoutOf};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CritterLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
