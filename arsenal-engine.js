/*
 * In 2 Chess — motor del modo Arsenal
 * ------------------------------------
 * Ajedrez de un movimiento por turno; las cartas se acumulan en la mano.
 * Cada turno tiene dos partes: primero, si quieres, una carta; después, el movimiento.
 * Reutiliza la generación de movimientos de engine.js y las cartas de arsenal.js.
 *
 * Acciones que acepta apply(state, action, player):
 *   { type: 'move', from, to, promo }        mover una pieza
 *   { type: 'play', card, target }           usar una carta (target depende de la carta)
 *   { type: 'discardCard', index }           descartar voluntariamente (gasta la carta del turno)
 *   { type: 'ascend', r, c, to }             ascender una pieza con 5 puntos
 *   { type: 'duplicate', choice }            carta repetida: 'discard' | 'combine'
 *   { type: 'discard', index }               mano llena: descartar una carta
 *   { type: 'ruletaSpin', wheel }           Ruleta: rueda elegida ('equilibrada' | 'arriesgada'); la hace girar
 *   { type: 'ruletaPick', squares }          piezas eliminadas por la Ruleta
 *   { type: 'roboPick', index }              Robo: carta del rival elegida (boca abajo)
 */
(function (root) {
  'use strict';

  const Engine = root.Engine || (typeof require !== 'undefined' ? require('./engine.js') : null);
  const Def = root.Arsenal || (typeof require !== 'undefined' ? require('./arsenal.js').Arsenal : null);
  const BotLib = function () { return root.Bot || (typeof require !== 'undefined' ? require('./bot.js') : null); };

  const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0, x: 0 };
  const PIECE_NAMES = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey', x: 'pedrolo' };
  const COLOR_NAMES = { w: 'blancas', b: 'negras' };
  // Mismo orden que el dibujo de la ruleta (cards/arsenal/ruleta.svg), en el sentido de las agujas del reloj
  // Dos ruedas (las dos con valor esperado +0,5). La arriesgada es (−3, +9, −3, −1) repetida dos veces: la media es (−3 + 9 − 3 − 1) / 4
  const RULETAS = {
    equilibrada: [-5, 1, -3, 3, -3, 5, -1, 7],
    arriesgada: [-3, 9, -3, -1, -3, 9, -3, -1],
  };
  const RULETA = RULETAS.equilibrada;
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];

  const CARD = {};
  for (const c of Def.CARDS) CARD[c.id] = c;
  const RARITY_ORDER = ['comun', 'rara', 'epica'];
  const HAND_LIMIT = Def.RULES.handLimit;
  const ASC_POINTS = Def.RULES.ascensionPoints;

  // ---------- Utilidades ----------
  function other(p) { return p === 1 ? 2 : 1; }
  function colorOf(state, p) { return state.playerColor[p]; }
  function playerOfColor(state, color) { return state.playerColor[1] === color ? 1 : 2; }
  function inside(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
  function sq(r, c) { return Engine.squareName(r, c); }
  function name(state, p) { return Engine.playerName(state, p); }
  function log(state, text) { state.log.push(text); }
  function points(cardId) { return Def.RARITIES[CARD[cardId].rarity].points; }

  // Turno (propio) a partir del cual se puede usar una carta, según su rareza
  function unlockTurn(cardId) { return (Def.RULES.unlockTurn || {})[CARD[cardId].rarity] || 2; }

  // ---------- Masón: piezas ocultas ----------
  // Una pieza con `mason` es invisible para el rival. `mason` = { unseen, forgot }: memoria del bot rival.
  // ¿La pieza está oculta para el jugador al que le toca?
  function hiddenFromCurrent(state, q) {
    return !!(q && q.mason && q.color !== colorOf(state, state.current));
  }
  // Casilla libre a ojos del jugador al que le toca (una pieza rival oculta cuenta como libre)
  function looksFree(state, r, c) {
    const q = state.board[r][c];
    return !q || hiddenFromCurrent(state, q);
  }
  function pieceLabel(q) { return q.mason ? 'Masón' : PIECE_NAMES[q.type]; }
  // Revela la pieza oculta de (r, c) y la aparta a una casilla libre cercana al azar
  function displaceHidden(state, r, c) {
    const b = state.board;
    const q = b[r][c];
    delete q.mason;
    b[r][c] = null;
    let cands = [];
    for (let d = 1; d < 8 && !cands.length; d++) {
      for (let rr = r - d; rr <= r + d; rr++) for (let cc = c - d; cc <= c + d; cc++) {
        if (Math.max(Math.abs(rr - r), Math.abs(cc - c)) !== d || !inside(rr, cc) || b[rr][cc]) continue;
        if (q.type === 'p' && (rr === 0 || rr === 7)) continue;
        cands.push([rr, cc]);
      }
    }
    const to = cands[Math.floor(Math.random() * cands.length)];
    b[to[0]][to[1]] = q;
    state.revealCount = (state.revealCount || 0) + 1;
    state.lastReveal = { r: to[0], c: to[1], n: state.revealCount };
    log(state, '👁️ Había un Masón en ' + sq(r, c) + ': se revela (' + PIECE_NAMES[q.type] + ' de ' + COLOR_NAMES[q.color] + ') y se aparta a ' + sq(to[0], to[1]) + '.');
    checkTrap(state, to[0], to[1]);
  }
  // Casillas que atraviesa un movimiento en línea recta (sin contar origen ni destino)
  function pathSquares(m) {
    const dr = m.to[0] - m.from[0], dc = m.to[1] - m.from[1];
    if (!(dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc))) return []; // salto de caballo: no atraviesa
    const sr = Math.sign(dr), sc = Math.sign(dc), n = Math.max(Math.abs(dr), Math.abs(dc));
    const out = [];
    for (let i = 1; i < n; i++) out.push([m.from[0] + sr * i, m.from[1] + sc * i]);
    return out;
  }
  // ¿Choca el movimiento con una pieza oculta? Devuelve { at, stop } o null
  function findCollision(state, m, p) {
    const b = state.board;
    const hid = function (q) { return hiddenFromCurrent(state, q); };
    const castle = m.castle !== undefined;
    let sqs;
    if (castle) {
      sqs = [];
      const lo = Math.min(m.from[1], m.castle), hi = Math.max(m.from[1], m.castle);
      for (let c = lo + 1; c < hi; c++) sqs.push([m.from[0], c]);
    } else sqs = pathSquares(m);
    let prev = m.from;
    for (const s of sqs) {
      const q = b[s[0]][s[1]];
      if (hid(q) && !(state.buff === 'fantasma' && q.type === 'p')) return { at: s, stop: castle ? m.from : prev };
      prev = s;
    }
    const t = b[m.to[0]][m.to[1]];
    if (hid(t)) {
      const pawnForward = p.type === 'p' && m.from[1] === m.to[1];
      if (pawnForward || castle || isShielded(state, t)) return { at: m.to, stop: castle ? m.from : prev };
    }
    return null;
  }
  function collide(state, m, p, col) {
    const b = state.board;
    const fr = m.from[0], fc = m.from[1];
    const q = b[col.at[0]][col.at[1]];
    const who = p.mason ? 'el Masón' : 'el ' + PIECE_NAMES[p.type];
    delete q.mason;
    const moved = col.stop[0] !== fr || col.stop[1] !== fc;
    if (moved) {
      b[col.stop[0]][col.stop[1]] = p;
      b[fr][fc] = null;
      p.moved = true;
    }
    if (p.mason) p.mason = { unseen: 0, forgot: false };
    if (state.ep && state.ep.player !== state.current) state.ep = null;
    state.revealCount = (state.revealCount || 0) + 1;
    state.lastReveal = { r: col.at[0], c: col.at[1], n: state.revealCount };
    log(state, '💥 ' + name(state, state.current) + ': ' + who + ' de ' + sq(fr, fc) + ' choca con un Masón en ' + sq(col.at[0], col.at[1]) +
      (moved ? ' y se queda en ' + sq(col.stop[0], col.stop[1]) : ' y no se mueve') + '. Se revela: ' + PIECE_NAMES[q.type] + ' de ' + COLOR_NAMES[q.color] + '.');
    state.lastMove = { from: [fr, fc], to: col.stop.slice() };
    state.lastConverted = [];
    if (moved) checkTrap(state, col.stop[0], col.stop[1]);
    state.movesThisTurn++;
    state.movesLeft--;
    if (state.movesLeft > 0 && legalMoves(state).length > 0) return true;
    endTurn(state);
    return true;
  }
  // Piezas propias que se pueden ocultar con Masón
  function masonPieces(state) {
    const color = colorOf(state, state.current);
    const out = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.color === color && !p.mason) out.push([r, c]);
    }
    return out;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function buildDeck() {
    const deck = [];
    for (const c of Def.CARDS) for (let i = 0; i < c.copies; i++) deck.push(c.id);
    return shuffle(deck);
  }
  let uid = 1000;
  function maxId(board) {
    for (const row of board) for (const p of row) if (p && p.id > uid) uid = p.id;
  }

  // ---------- Partida nueva ----------
  function newGame() {
    const base = Engine.newGame(null, 'actual'); // tablero inicial y sorteo de colores
    const state = {
      game: 'arsenal',
      rules: 'arsenal',
      gameId: base.gameId,
      names: base.names,
      board: base.board,
      captured: { w: [], b: [] },
      playerColor: base.playerColor,
      current: base.current,
      deck: buildDeck(),
      discardPile: [],
      hands: { 1: [], 2: [] },
      escudo: { 1: true, 2: true },     // cada jugador empieza con un Escudo fuera del mazo
      points: { 1: 0, 2: 0 },
      turnCount: { 1: 0, 2: 0 },
      pending: { 1: 0, 2: 0 },          // cartas por piezas perdidas, se roban al empezar el turno
      queue: [],                        // cartas por recibir este turno ('draw' o un id)
      incoming: null,                   // carta repetida pendiente de decisión
      phase: 'turn',                    // turn | duplicate | discard | ruletaElegir | ruleta | robo | over
      cardUsed: false,
      buff: null,                       // potenciadora activa: salto | fantasma | doblepaso
      movesLeft: 1,
      movesThisTurn: 0,
      endAfter: false,
      shields: [],                      // { id, owner }: piezas protegidas durante el turno rival
      locked: null,                     // { ids, player }: piezas enrocadas, no se mueven en el turno de `player`
      frozen: null,                     // { ids, player, squares }: piezas congeladas en el turno de `player`
      possessed: null,                  // { id, player }: pieza rival que `player` controla este turno (Posesión)
      traps: [],                        // { r, c, owner }: ocultas para todos
      sprung: [],                       // { r, c, owner }: trampas que ya han saltado (se enseñan al acabar la partida)
      trapCount: 0,                     // cuántas veces ha saltado una trampa (para la animación)
      lastTrap: null,                   // { r, c, type, color, owner }: última pieza atrapada
      bloodlust: null,                  // jugador obligado a capturar en su turno
      ruletaElegir: null,               // { player }: elige qué rueda girar
      ruleta: null,                     // { value, idx, player, wheel }
      ruletaCount: 0,
      lastPlayed: null,
      playCount: 0,
      ep: null,
      lastMove: null,
      lastConverted: [],
      result: null,
      log: [],
    };
    maxId(state.board);
    for (const p of [1, 2]) {
      for (let i = 0; i < Def.RULES.startingHand; i++) {
        // reparto inicial sin cartas repetidas
        let card = state.deck.pop();
        let guard = 0;
        while (state.hands[p].indexOf(card) >= 0 && guard++ < 20) { state.deck.unshift(card); card = state.deck.pop(); }
        state.hands[p].push(card);
      }
    }
    log(state, '🃏 Cada jugador empieza con 2 cartas y un Escudo.');
    startTurn(state);
    return state;
  }

  // ---------- Movimientos ----------
  function isFrozen(state, p, piece) {
    return !!((state.frozen && state.frozen.player === p && state.frozen.ids.indexOf(piece.id) >= 0) ||
      (state.locked && state.locked.player === p && state.locked.ids.indexOf(piece.id) >= 0));
  }
  function isShielded(state, piece) {
    return state.shields.some(function (s) { return s.id === piece.id; });
  }

  // Posesión: la pieza rival poseída se mueve como si fuera tuya durante este turno.
  // Puede capturar piezas de su propio bando (nunca al rey ni a piezas con Escudo) y no a las tuyas.
  // Los peones conservan su sentido de avance. Sin enroque ni captura al paso.
  function possessedPos(state) {
    const ps = state.possessed;
    if (!ps || ps.player !== state.current) return null;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.id === ps.id) return [r, c];
    }
    return null;
  }
  function possessedMoves(state, r, c) {
    const b = state.board;
    const p = b[r][c];
    const real = p.color;
    const ok = function (t) { return t && t.color === real && t.type !== 'k' && !isShielded(state, t); };
    const out = [];
    if (p.type === 'p') {
      const dir = real === 'w' ? -1 : 1;
      const start = real === 'w' ? 6 : 1;
      if (inside(r + dir, c) && !b[r + dir][c]) {
        out.push({ from: [r, c], to: [r + dir, c] });
        if (r === start && !b[r + 2 * dir][c]) out.push({ from: [r, c], to: [r + 2 * dir, c] });
      }
      for (const dc of [-1, 1]) {
        const tr = r + dir, tc = c + dc;
        if (inside(tr, tc) && ok(b[tr][tc])) out.push({ from: [r, c], to: [tr, tc], capture: true });
      }
    } else {
      p.color = colorOf(state, state.current);
      const ms = Engine.pieceMoves(state, r, c);
      p.color = real;
      ms.forEach(function (m) {
        if (m.ep || m.castle !== undefined) return;
        const t = b[m.to[0]][m.to[1]];
        if (!t) out.push({ from: m.from, to: m.to });
        else if (ok(t)) out.push({ from: m.from, to: m.to, capture: true });
      });
    }
    out.forEach(function (m) { m.possessed = true; });
    return out;
  }

  // Movimientos de una pieza con las potenciadoras activas
  function rawMoves(state, r, c, buff) {
    const b = state.board;
    const p = b[r][c];
    if (!p) return [];
    let moves;
    if (buff === 'fantasma' && (p.type === 'b' || p.type === 'r' || p.type === 'q')) {
      // Fantasma: los peones (de cualquier color) no bloquean
      moves = [];
      const dirs = [];
      if (p.type !== 'b') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
      if (p.type !== 'r') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
      for (const d of dirs) {
        let tr = r + d[0], tc = c + d[1];
        while (inside(tr, tc)) {
          const t = b[tr][tc];
          if (!t) moves.push({ from: [r, c], to: [tr, tc] });
          else if (t.type === 'p') {
            if (t.color !== p.color) moves.push({ from: [r, c], to: [tr, tc], capture: true });
            // se atraviesa el peón y se sigue
          } else {
            if (t.color !== p.color) moves.push({ from: [r, c], to: [tr, tc], capture: true });
            break;
          }
          tr += d[0]; tc += d[1];
        }
      }
    } else {
      moves = Engine.pieceMoves(state, r, c);
      if (buff === 'fantasma' && p.type === 'p' && !p.moved) {
        // el peón puede avanzar dos casillas saltando por encima de otro peón
        const dir = p.color === 'w' ? -1 : 1;
        const start = p.color === 'w' ? 6 : 1;
        const r1 = r + dir, r2 = r + 2 * dir;
        if (r === start && b[r1][c] && b[r1][c].type === 'p' && !b[r2][c]) moves.push({ from: [r, c], to: [r2, c] });
      }
    }
    if (buff === 'salto' && p.type !== 'k') {
      for (const o of KNIGHT) {
        const tr = r + o[0], tc = c + o[1];
        if (!inside(tr, tc)) continue;
        if (moves.some(function (m) { return m.to[0] === tr && m.to[1] === tc; })) continue;
        const t = b[tr][tc];
        if (!t) moves.push({ from: [r, c], to: [tr, tc] });
        else if (t.color !== p.color) moves.push({ from: [r, c], to: [tr, tc], capture: true });
      }
    }
    return moves;
  }

  function targetOf(state, m) {
    if (m.ep && state.ep) return state.board[state.ep.pawnPos[0]][state.ep.pawnPos[1]];
    return state.board[m.to[0]][m.to[1]];
  }

  // Todos los movimientos legales del jugador al que le toca, en fase de mover
  function legalMoves(state, opts) {
    opts = opts || {};
    if (state.phase !== 'turn' && !opts.ignorePhase) return [];
    const P = state.current;
    const color = colorOf(state, P);
    const second = state.buff === 'doblepaso' && state.movesThisTurn > 0;
    const buff = opts.buff !== undefined ? opts.buff : state.buff;
    // Las piezas rivales ocultas (Masón) no se ven: se calculan los movimientos como si no estuvieran
    const hidden = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const q = state.board[r][c];
      if (q && q.mason && q.color !== color) { hidden.push([r, c, q]); state.board[r][c] = null; }
    }
    let list;
    try {
      list = movesFor(state, P, color, second, buff);
    } finally {
      hidden.forEach(function (h) { state.board[h[0]][h[1]] = h[2]; });
    }
    // Excepción: un peón que tiene un Masón en diagonal sí ve que puede capturarlo
    if (hidden.length) {
      const dir = color === 'w' ? -1 : 1;
      const extra = [];
      hidden.forEach(function (h) {
        const t = h[2];
        if (isShielded(state, t) || (second && t.type === 'k')) return;
        for (const dc of [-1, 1]) {
          const fr = h[0] - dir, fc = h[1] + dc;
          if (!inside(fr, fc)) continue;
          const p = state.board[fr][fc];
          if (p && p.type === 'p' && p.color === color && !isFrozen(state, P, p)) extra.push({ from: [fr, fc], to: [h[0], h[1]], capture: true });
        }
      });
      if (extra.length) {
        list = list.concat(extra);
        if (state.bloodlust === P) list = list.filter(function (m) { return m.capture; });
      }
    }
    return list;
  }

  function movesFor(state, P, color, second, buff) {
    let list = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = state.board[r][c];
        if (!p || p.color !== color || isFrozen(state, P, p)) continue;
        for (const m of rawMoves(state, r, c, buff)) {
          const t = targetOf(state, m);
          if (t && t.type === 'x') {
            // Pedrolo: nadie lo atraviesa; solo una pieza (ni peón ni rey) puede inmolarse contra él
            if (p.type !== 'p' && p.type !== 'k') list.push({ from: m.from, to: m.to, sacrifice: true });
            continue;
          }
          if (t && m.capture) {
            if (isShielded(state, t)) continue;          // Escudo: no se puede capturar
            if (second && t.type === 'k') continue;      // Doble paso: el segundo no captura al rey
          }
          list.push(m);
        }
      }
    }
    const pp = possessedPos(state);
    if (pp) list = list.concat(possessedMoves(state, pp[0], pp[1]));
    if (state.bloodlust === P) {
      const caps = list.filter(function (m) { return m.capture; });
      if (caps.length) list = caps;                       // Sed de sangre: obligado a capturar
    }
    return list;
  }

  function legalMovesFrom(state, r, c) {
    return legalMoves(state).filter(function (m) { return m.from[0] === r && m.from[1] === c; });
  }

  function needsPromotion(state, m) {
    const p = state.board[m.from[0]][m.from[1]];
    if (p && p.color !== colorOf(state, state.current)) return false; // peón poseído: corona a dama
    return !!p && p.type === 'p' && m.to[0] === (p.color === 'w' ? 0 : 7);
  }

  // Elimina una pieza del tablero y la apunta como capturada
  function removePiece(state, r, c) {
    const p = state.board[r][c];
    if (!p) return null;
    state.board[r][c] = null;
    state.captured[p.color].push(p.type);
    return p;
  }

  // ¿La pieza que acaba de llegar a (r, c) pisa una trampa?
  function checkTrap(state, r, c) {
    const i = state.traps.findIndex(function (t) { return t.r === r && t.c === c; });
    if (i < 0) return;
    const p = state.board[r][c];
    if (!p || p.type === 'k') return; // el rey es inmune (la trampa sigue ahí)
    const trap = state.traps[i];
    state.traps.splice(i, 1);
    removePiece(state, r, c);
    state.sprung = (state.sprung || []).concat([{ r: r, c: c, owner: trap.owner }]);
    state.trapCount = (state.trapCount || 0) + 1;
    state.lastTrap = { r: r, c: c, type: p.type, color: p.color, owner: trap.owner };
    log(state, '💥 ¡Trampa en ' + sq(r, c) + '! El ' + PIECE_NAMES[p.type] + ' de ' + COLOR_NAMES[p.color] + ' queda eliminado.');
  }

  // Si se pierde una pieza que no es peón a manos del rival, su dueño robará al empezar su turno
  function lossDraw(state, captured) {
    if (!captured || captured.type === 'p' || captured.type === 'k') return;
    const owner = playerOfColor(state, captured.color);
    if (owner === state.current) return;
    state.pending[owner]++;
  }

  function finish(state, result) {
    state.result = result;
    state.phase = 'over';
    if (result.type === 'win') log(state, '🏆 ' + result.reason + '. Gana ' + name(state, result.player) + '.');
    else log(state, '🤝 ' + result.reason + '. Tablas.');
    // Al acabar se destapan las trampas que seguían escondidas
    if (state.traps && state.traps.length) {
      log(state, '🪤 Trampas sin saltar: ' + state.traps.map(function (t) {
        return sq(t.r, t.c) + ' (de ' + name(state, t.owner) + ')';
      }).join(', ') + '.');
    }
  }

  function doMove(state, move, promo) {
    const valid = legalMoves(state).find(function (m) {
      return m.from[0] === move.from[0] && m.from[1] === move.from[1] && m.to[0] === move.to[0] && m.to[1] === move.to[1];
    });
    if (!valid) return false;
    const b = state.board;
    const fr = valid.from[0], fc = valid.from[1], tr = valid.to[0], tc = valid.to[1];
    const p = b[fr][fc];
    const col = findCollision(state, valid, p);
    if (col) return collide(state, valid, p, col);
    if (valid.sacrifice) {
      // Se inmola contra un Pedrolo: desaparecen los dos, y no se roba carta por la pérdida
      b[tr][tc] = null;
      b[fr][fc] = null;
      state.captured[p.color].push(p.type);
      if (state.ep && state.ep.player !== state.current) state.ep = null;
      log(state, '🪨 ' + name(state, state.current) + ': el ' + PIECE_NAMES[p.type] + ' de ' + sq(fr, fc) + ' se inmola contra el pedrolo de ' + sq(tr, tc) + ': desaparecen los dos.');
      state.lastMove = { from: [fr, fc], to: [tr, tc] };
      state.lastConverted = [];
      state.movesThisTurn++;
      state.movesLeft--;
      if (state.movesLeft > 0 && legalMoves(state).length > 0) return true;
      endTurn(state);
      return true;
    }
    let captured = null;
    const hiddenCapture = !!(b[tr][tc] && b[tr][tc].mason);
    if (valid.ep) {
      captured = removePiece(state, state.ep.pawnPos[0], state.ep.pawnPos[1]);
    } else if (b[tr][tc]) {
      captured = removePiece(state, tr, tc);
    }
    b[tr][tc] = p;
    b[fr][fc] = null;
    p.moved = true;
    let text = pieceLabel(p) + ' ' + sq(fr, fc) + '→' + sq(tr, tc);
    if (p.mason) p.mason = { unseen: 0, forgot: false }; // el rival ve las casillas: vuelve a saber dónde está
    if (valid.castle !== undefined) {
      const rook = b[fr][valid.castle];
      const rookTo = valid.castle === 7 ? 5 : 3;
      b[fr][rookTo] = rook;
      b[fr][valid.castle] = null;
      rook.moved = true;
      text = valid.castle === 7 ? 'enroque corto' : 'enroque largo';
    }
    if (state.ep && state.ep.player !== state.current) state.ep = null;
    if (valid.possessed) text = PIECE_NAMES[p.type] + ' poseído ' + sq(fr, fc) + '→' + sq(tr, tc);
    if (valid.possessed) promo = 'q';
    if (valid.double && !valid.possessed && !p.mason) state.ep = { player: state.current, pawnId: p.id, pawnPos: [tr, tc], target: [(fr + tr) / 2, fc] };
    if (p.type === 'p' && tr === (p.color === 'w' ? 0 : 7)) {
      p.type = ['q', 'r', 'b', 'n'].indexOf(promo) >= 0 ? promo : 'q';
      if (!p.mason) text += ' (corona: ' + PIECE_NAMES[p.type] + ')';
    }
    if (captured) text += ' — captura ' + (hiddenCapture ? 'un Masón: ' : '') + PIECE_NAMES[captured.type];
    log(state, '♟ ' + name(state, state.current) + ': ' + text + '.');
    state.lastMove = { from: [fr, fc], to: [tr, tc] };
    state.lastConverted = [];
    if (captured && captured.type === 'k') {
      finish(state, { type: 'win', player: state.current, reason: 'Rey capturado' });
      return true;
    }
    lossDraw(state, captured);
    checkTrap(state, tr, tc);
    state.movesThisTurn++;
    state.movesLeft--;
    if (state.movesLeft > 0 && legalMoves(state).length > 0) return true;
    endTurn(state);
    return true;
  }

  // ---------- Turnos ----------
  function startTurn(state) {
    const P = state.current;
    state.turnCount[P]++;
    // Memoria del rival: a partir del 2.º turno sin ver moverse una pieza oculta, puede olvidarla
    // (15 %, 30 %, 45 %... hasta 75 %). Solo lo usa el bot.
    const mineColor = colorOf(state, P);
    for (const row of state.board) for (const q of row) {
      if (!q || !q.mason || q.color === mineColor) continue;
      q.mason.unseen = (q.mason.unseen || 0) + 1;
      if (!q.mason.forgot && q.mason.unseen >= 2 && Math.random() < Math.min(0.15 * (q.mason.unseen - 1), 0.75)) q.mason.forgot = true;
    }
    state.cardUsed = false;
    state.buff = null;
    state.movesLeft = 1;
    state.movesThisTurn = 0;
    state.phase = 'turn';
    const draws = state.pending[P] + (state.turnCount[P] % Def.RULES.drawEveryTurns === 0 ? 1 : 0);
    state.pending[P] = 0;
    for (let i = 0; i < draws; i++) state.queue.push('draw');
    if (draws) log(state, '🃏 ' + name(state, P) + ' roba ' + (draws === 1 ? '1 carta.' : draws + ' cartas.'));
    processQueue(state);
  }

  function endTurn(state) {
    if (state.phase === 'over') return;
    const P = state.current;
    if (state.bloodlust === P) state.bloodlust = null;
    if (state.frozen && state.frozen.player === P) state.frozen = null;
    if (state.locked && state.locked.player === P) state.locked = null;
    if (state.possessed && state.possessed.player === P) state.possessed = null;
    state.shields = state.shields.filter(function (s) { return s.owner === P; });
    if (state.ep && state.ep.player !== P) state.ep = null;
    state.buff = null;
    state.current = other(P);
    startTurn(state);
  }

  function drawFromDeck(state) {
    if (!state.deck.length) {
      if (!state.discardPile.length) return null;
      state.deck = shuffle(state.discardPile);
      state.discardPile = [];
      log(state, '🔀 Se baraja el descarte para formar un mazo nuevo.');
    }
    return state.deck.pop();
  }

  // Mete una carta en la mano; devuelve false si hay que decidir algo antes de seguir
  function acquire(state, card) {
    const hand = state.hands[state.current];
    if (hand.indexOf(card) >= 0) {
      state.phase = 'duplicate';
      state.incoming = card;
      return false;
    }
    hand.push(card);
    if (hand.length > HAND_LIMIT) {
      state.phase = 'discard';
      return false;
    }
    return true;
  }

  function processQueue(state) {
    while (state.phase === 'turn' && state.queue.length) {
      const tok = state.queue.shift();
      const card = tok === 'draw' ? drawFromDeck(state) : tok;
      if (!card) continue;
      if (!acquire(state, card)) return;
    }
    if (state.phase !== 'turn') return;
    if (state.endAfter) {
      state.endAfter = false;
      endTurn(state);
      return;
    }
    checkStuck(state);
  }

  // Si no hay ningún movimiento posible
  function checkStuck(state) {
    if (state.phase !== 'turn') return;
    if (legalMoves(state).length) return;
    if (state.movesThisTurn > 0) { endTurn(state); return; } // Doble paso: ya ha movido una vez
    // Antes de usar carta, una carta de acción podría darle movimientos (Posesión, Enroque...)
    const canAct = playableCards(state).some(function (id) { return CARD[id].type === 'accion' && id !== 'apuesta'; });
    if (!canAct) finish(state, { type: 'draw', reason: 'Ahogado: ' + name(state, state.current) + ' no puede mover' });
  }

  function discardToPile(state, card, why) {
    const P = state.current;
    const pts = points(card);
    state.points[P] += pts;
    state.discardPile.push(card);
    log(state, '🗑️ ' + name(state, P) + ' descarta ' + CARD[card].name + why + ' (+' + pts + (pts === 1 ? ' punto' : ' puntos') + ').');
  }

  // ---------- Cartas ----------
  function hasCaptureAvailable(state) {
    return legalMoves(state).some(function (m) { return m.capture; });
  }

  function canUseCards(state) {
    const P = state.current;
    return state.phase === 'turn' && !state.cardUsed && state.movesThisTurn === 0 && state.turnCount[P] > 1;
  }

  // Cartas que el jugador puede usar ahora mismo ('escudo' incluido si lo tiene)
  function playableCards(state) {
    const P = state.current;
    if (!canUseCards(state)) return [];
    const ids = state.hands[P].slice();
    if (state.escudo[P]) ids.push('escudo');
    return ids.filter(function (id) { return cardAllowed(state, id).ok; });
  }

  function cardAllowed(state, id) {
    const P = state.current;
    if (!canUseCards(state)) {
      if (state.turnCount[P] <= 1) return { ok: false, why: 'No se pueden usar cartas en tu primer turno.' };
      if (state.cardUsed) return { ok: false, why: 'Ya has usado una carta este turno.' };
      return { ok: false, why: 'Las cartas se usan antes de mover.' };
    }
    if (id === 'escudo' ? !state.escudo[P] : state.hands[P].indexOf(id) < 0) return { ok: false, why: 'No tienes esa carta.' };
    const card = CARD[id];
    const need = unlockTurn(id);
    if (state.turnCount[P] < need) {
      const what = id === 'escudo' ? 'El Escudo se puede usar' : 'Las cartas ' + { comun: 'comunes', rara: 'raras', epica: 'épicas' }[card.rarity] + ' se pueden usar';
      return { ok: false, why: what + ' a partir de tu turno ' + need + '.' };
    }
    if (card.type === 'accion' && state.bloodlust === P && hasCaptureAvailable(state)) {
      return { ok: false, why: 'Sed de sangre: este turno estás obligado a capturar.' };
    }
    if (id === 'robo' && !state.hands[other(P)].length) return { ok: false, why: 'Tu rival no tiene cartas.' };
    if (id === 'posesion' && !possessionPieces(state).length) return { ok: false, why: 'No hay ninguna pieza rival que se pueda poseer.' };
    if (id === 'mason' && !masonPieces(state).length) return { ok: false, why: 'No tienes ninguna pieza que ocultar.' };
    if (id === 'enroque' && ownPieces(state).length < 2) return { ok: false, why: 'Necesitas dos piezas.' };
    if (id === 'resurreccion') {
      if (!revivableTypes(state).length) return { ok: false, why: 'No tienes ningún caballo, alfil o torre capturado.' };
      if (!freeBackSquares(state).length) return { ok: false, why: 'Tu primera fila está llena.' };
    }
    return { ok: true };
  }

  // Resurrección: tipos de pieza propia capturada que pueden volver (ni peón, ni dama, ni rey)
  function revivableTypes(state) {
    const out = [];
    state.captured[colorOf(state, state.current)].forEach(function (t) {
      if ((t === 'n' || t === 'b' || t === 'r') && out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }
  // Casillas libres de tu primera fila
  function freeBackSquares(state) {
    const row = colorOf(state, state.current) === 'w' ? 7 : 0;
    const out = [];
    for (let c = 0; c < 8; c++) if (looksFree(state, row, c)) out.push([row, c]);
    return out;
  }
  function newPieceId(state) {
    state.nextPieceId = (state.nextPieceId || 1000) + 1;
    return state.nextPieceId;
  }

  function ownPieces(state) {
    const color = colorOf(state, state.current);
    const out = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.color === color) out.push([r, c]);
    }
    return out;
  }

  // Posesión: piezas rivales que se pueden poseer (ni el rey ni las que tienen Escudo)
  function possessionPieces(state) {
    const mine = colorOf(state, state.current);
    const out = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.color !== mine && p.type !== 'k' && !p.mason && !isShielded(state, p)) out.push([r, c]);
    }
    return out;
  }

  // Piezas que la Ruleta puede eliminar
  function ruletaEligible(state) {
    const R = state.ruleta;
    if (!R) return [];
    const side = R.value > 0 ? colorOf(state, other(state.current)) : colorOf(state, state.current);
    const out = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.color === side && p.type !== 'k' && !hiddenFromCurrent(state, p)) out.push([r, c]);
    }
    return out;
  }

  // ¿Es válida esta selección? Suma como máximo el número y no cabe ninguna pieza más
  function ruletaCheck(state, squares) {
    const R = state.ruleta;
    const limit = Math.abs(R.value);
    const eligible = ruletaEligible(state);
    const key = function (s) { return s[0] + ',' + s[1]; };
    const elig = {};
    eligible.forEach(function (s) { elig[key(s)] = true; });
    const seen = {};
    let sum = 0;
    for (const s of squares) {
      if (!elig[key(s)] || seen[key(s)]) return { ok: false, sum: sum, why: 'Esa pieza no se puede elegir.' };
      seen[key(s)] = true;
      sum += VALUES[state.board[s[0]][s[1]].type];
    }
    if (sum > limit) return { ok: false, sum: sum, why: 'Te pasas de ' + limit + ' puntos.' };
    const left = limit - sum;
    const fits = eligible.some(function (s) { return !seen[key(s)] && VALUES[state.board[s[0]][s[1]].type] <= left; });
    if (fits) return { ok: false, sum: sum, why: 'Todavía cabe alguna pieza más.' };
    return { ok: true, sum: sum };
  }

  function playCard(state, id, target) {
    const P = state.current;
    const allowed = cardAllowed(state, id);
    if (!allowed.ok) return false;
    const card = CARD[id];
    const t = target || {};
    const b = state.board;
    const mine = colorOf(state, P);

    // Validación del objetivo antes de gastar la carta
    switch (id) {
      case 'escudo':
      case 'trampa':
      case 'congelar':
      case 'posesion':
        if (!t.sq || !inside(t.sq[0], t.sq[1])) return false;
        if (id === 'posesion' && !possessionPieces(state).some(function (q) { return q[0] === t.sq[0] && q[1] === t.sq[1]; })) return false;
        if (id === 'escudo' && !(b[t.sq[0]][t.sq[1]] && b[t.sq[0]][t.sq[1]].color === mine)) return false;
        if (id === 'trampa' && (!looksFree(state, t.sq[0], t.sq[1]) || state.traps.some(function (x) { return x.r === t.sq[0] && x.c === t.sq[1]; }))) return false;
        break;
      case 'pedrolo':
        if (!t.sq || !inside(t.sq[0], t.sq[1]) || !looksFree(state, t.sq[0], t.sq[1])) return false;
        break;
      case 'mason':
        if (!t.sq || !inside(t.sq[0], t.sq[1]) || !masonPieces(state).some(function (q) { return q[0] === t.sq[0] && q[1] === t.sq[1]; })) return false;
        break;
      case 'resurreccion':
        if (!t.sq || !inside(t.sq[0], t.sq[1]) || revivableTypes(state).indexOf(t.type) < 0) return false;
        if (!freeBackSquares(state).some(function (q) { return q[0] === t.sq[0] && q[1] === t.sq[1]; })) return false;
        break;
      case 'enroque': {
        if (!t.a || !t.b || (t.a[0] === t.b[0] && t.a[1] === t.b[1])) return false;
        const pa = b[t.a[0]] && b[t.a[0]][t.a[1]], pb = b[t.b[0]] && b[t.b[0]][t.b[1]];
        if (!pa || !pb || pa.color !== mine || pb.color !== mine) return false;
        if ((pa.type === 'p' && (t.b[0] === 0 || t.b[0] === 7)) || (pb.type === 'p' && (t.a[0] === 0 || t.a[0] === 7))) return false;
        break;
      }
    }

    // Gastar la carta
    state.cardUsed = true;
    if (id === 'escudo') state.escudo[P] = false;
    else {
      state.hands[P].splice(state.hands[P].indexOf(id), 1);
      state.discardPile.push(id);
    }
    state.lastPlayed = { card: id, player: P };
    state.playCount++;
    log(state, '✨ ' + name(state, P) + ' usa ' + card.name + '.');

    switch (id) {
      case 'salto':
      case 'fantasma':
        state.buff = id;
        checkStuck(state);
        return true;
      case 'doblepaso':
        state.buff = id;
        state.movesLeft = 2;
        checkStuck(state);
        return true;
      case 'sed':
        state.bloodlust = other(P);
        log(state, '🩸 En su próximo turno, ' + name(state, other(P)) + ' estará obligado a capturar si puede.');
        checkStuck(state);
        return true;
      case 'escudo': {
        const p = b[t.sq[0]][t.sq[1]];
        state.shields.push({ id: p.id, owner: P });
        if (p.mason) log(state, '🛡️ Una pieza queda protegida hasta el final del próximo turno rival.');
        else log(state, '🛡️ El ' + PIECE_NAMES[p.type] + ' de ' + sq(t.sq[0], t.sq[1]) + ' queda protegido hasta el final del próximo turno rival.');
        checkStuck(state);              // después de la carta, el jugador mueve
        return true;
      }
      case 'enroque': {
        const pa = b[t.a[0]][t.a[1]], pb = b[t.b[0]][t.b[1]];
        b[t.a[0]][t.a[1]] = pb;
        b[t.b[0]][t.b[1]] = pa;
        pa.moved = true; pb.moved = true;
        state.locked = { ids: [pa.id, pb.id], player: P };   // las dos piezas enrocadas no se mueven este turno
        state.lastMove = { from: t.a, to: t.b };
        if (pa.mason || pb.mason) log(state, '🔁 Intercambian su sitio las piezas de ' + sq(t.a[0], t.a[1]) + ' y ' + sq(t.b[0], t.b[1]) + ' (no podrán moverse este turno).');
        else log(state, '🔁 Intercambian su sitio el ' + PIECE_NAMES[pa.type] + ' de ' + sq(t.a[0], t.a[1]) + ' y el ' + PIECE_NAMES[pb.type] + ' de ' + sq(t.b[0], t.b[1]) + ' (no podrán moverse este turno).');
        checkStuck(state);              // después de la carta, el jugador mueve
        return true;
      }
      case 'apuesta':
        state.queue.push('draw', 'draw');
        state.endAfter = true;
        log(state, '🎲 ' + name(state, P) + ' roba 2 cartas y pierde su movimiento.');
        processQueue(state);
        return true;
      case 'robo':
        // El jugador elige una de las cartas del rival, boca abajo
        state.robo = { player: P };
        state.phase = 'robo';
        return true;
      case 'ruleta':
        // El jugador elige qué rueda gira (equilibrada o arriesgada) y la hace girar con 'ruletaSpin'
        state.ruletaElegir = { player: P };
        state.phase = 'ruletaElegir';
        log(state, '🎡 ' + name(state, P) + ' usa la Ruleta y elige qué rueda girar.');
        return true;
      case 'pedrolo': {
        // Si había una trampa en esa casilla, queda enterrada
        state.traps = state.traps.filter(function (x) { return !(x.r === t.sq[0] && x.c === t.sq[1]); });
        if (b[t.sq[0]][t.sq[1]]) displaceHidden(state, t.sq[0], t.sq[1]); // había una pieza rival oculta
        b[t.sq[0]][t.sq[1]] = { id: newPieceId(state), type: 'x', color: 'x', moved: true };
        log(state, '🪨 ' + name(state, P) + ' coloca un pedrolo en ' + sq(t.sq[0], t.sq[1]) + '.');
        checkStuck(state);              // después de la carta, el jugador mueve
        return true;
      }
      case 'resurreccion': {
        const list = state.captured[mine];
        list.splice(list.indexOf(t.type), 1);
        if (b[t.sq[0]][t.sq[1]]) displaceHidden(state, t.sq[0], t.sq[1]); // había una pieza rival oculta
        b[t.sq[0]][t.sq[1]] = { id: newPieceId(state), type: t.type, color: mine, moved: true };
        log(state, '✨ ' + name(state, P) + ' resucita un ' + PIECE_NAMES[t.type] + ' en ' + sq(t.sq[0], t.sq[1]) + '.');
        checkTrap(state, t.sq[0], t.sq[1]);
        checkStuck(state);
        return true;
      }
      case 'trampa':
        state.traps.push({ r: t.sq[0], c: t.sq[1], owner: P });
        log(state, '🪤 ' + name(state, P) + ' coloca una trampa oculta en algún lugar del tablero.');
        checkStuck(state);              // después de la carta, el jugador mueve
        return true;
      case 'congelar': {
        const ids = [], squares = [];
        for (let r = t.sq[0] - 1; r <= t.sq[0] + 1; r++) {
          for (let c = t.sq[1] - 1; c <= t.sq[1] + 1; c++) {
            if (!inside(r, c)) continue;
            squares.push([r, c]);
            const p = b[r][c];
            if (p && p.type !== 'k' && p.type !== 'x' && !isShielded(state, p)) ids.push(p.id);
          }
        }
        state.frozen = { ids: ids, player: other(P), squares: squares };
        // en el aviso no se cuentan las piezas rivales ocultas (delataría que están ahí)
        const seen = squares.filter(function (s) { const q = b[s[0]][s[1]]; return q && ids.indexOf(q.id) >= 0 && !hiddenFromCurrent(state, q); }).length;
        log(state, '❄️ Zona congelada alrededor de ' + sq(t.sq[0], t.sq[1]) + ': ' + seen + (seen === 1 ? ' pieza no podrá' : ' piezas no podrán') + ' moverse en el próximo turno.');
        checkStuck(state);              // después de la carta, el jugador mueve
        return true;
      }
      case 'mason': {
        const p = b[t.sq[0]][t.sq[1]];
        p.mason = { unseen: 0, forgot: false };
        log(state, '🎭 ' + name(state, P) + ' oculta una de sus piezas: su rival ya no la ve.');
        checkStuck(state);
        return true;
      }
      case 'posesion': {
        const p = b[t.sq[0]][t.sq[1]];
        state.possessed = { id: p.id, player: P };
        log(state, '😈 Posesión: ' + name(state, P) + ' controla este turno el ' + PIECE_NAMES[p.type] + ' rival de ' + sq(t.sq[0], t.sq[1]) + '.');
        checkStuck(state);
        return true;
      }
    }
    return false;
  }

  // ---------- Acciones ----------
  function apply(state, action, player) {
    if (!action || state.phase === 'over' || player !== state.current) return false;
    const P = state.current;
    switch (action.type) {
      case 'move':
        if (state.phase !== 'turn') return false;
        return doMove(state, action, action.promo);

      case 'play':
        if (state.phase !== 'turn') return false;
        return playCard(state, action.card, action.target);

      case 'discardCard': {
        if (!canUseCards(state)) return false;
        const hand = state.hands[P];
        if (!(action.index >= 0 && action.index < hand.length)) return false;
        const card = hand.splice(action.index, 1)[0];
        state.cardUsed = true;
        discardToPile(state, card, '');
        return true;
      }

      case 'ascend': {
        if (state.phase !== 'turn' || state.movesThisTurn > 0 || state.points[P] < ASC_POINTS) return false;
        const p = state.board[action.r] && state.board[action.r][action.c];
        if (!p || p.color !== colorOf(state, P)) return false;
        const next = { p: ['n', 'b'], n: ['r'], b: ['r'], r: ['q'] }[p.type];
        if (!next || next.indexOf(action.to) < 0) return false;
        const from = p.type;
        p.type = action.to;
        state.points[P] -= ASC_POINTS;
        if (p.mason) {
          state.lastConverted = [];
          log(state, '⬆️ ' + name(state, P) + ' asciende un Masón.');
          return true;
        }
        state.lastConverted = [[action.r, action.c]];
        log(state, '⬆️ Ascenso: el ' + PIECE_NAMES[from] + ' de ' + sq(action.r, action.c) + ' pasa a ser ' + PIECE_NAMES[action.to] + '.');
        return true;
      }

      case 'duplicate': {
        if (state.phase !== 'duplicate') return false;
        const card = state.incoming;
        state.incoming = null;
        state.phase = 'turn';
        if (action.choice === 'combine' && CARD[card].rarity !== 'epica') {
          const hand = state.hands[P];
          hand.splice(hand.indexOf(card), 1);
          const nextRarity = RARITY_ORDER[RARITY_ORDER.indexOf(CARD[card].rarity) + 1];
          const pool = Def.CARDS.filter(function (c) { return c.rarity === nextRarity; });
          const made = pool[Math.floor(Math.random() * pool.length)].id;
          log(state, '🔀 ' + name(state, P) + ' combina dos cartas iguales en una ' + Def.RARITIES[nextRarity].name.toLowerCase() + '.');
          state.queue.unshift(made);
        } else {
          discardToPile(state, card, ' (repetida)');
        }
        processQueue(state);
        return true;
      }

      case 'discard': {
        if (state.phase !== 'discard') return false;
        const hand = state.hands[P];
        if (!(action.index >= 0 && action.index < hand.length)) return false;
        const card = hand.splice(action.index, 1)[0];
        state.phase = 'turn';
        discardToPile(state, card, ' (mano llena)');
        processQueue(state);
        return true;
      }

      case 'roboPick': {
        if (state.phase !== 'robo') return false;
        const rh = state.hands[other(P)];
        if (!(action.index >= 0 && action.index < rh.length)) return false;
        const stolen = rh.splice(action.index, 1)[0];
        state.roboCount = (state.roboCount || 0) + 1;
        state.lastRobo = { player: P, card: stolen, index: action.index, n: state.roboCount };
        state.robo = null;
        state.phase = 'turn';
        log(state, '🦝 ' + name(state, P) + ' le roba una carta a ' + name(state, other(P)) + '.');
        state.queue.push(stolen);
        processQueue(state);
        return true;
      }

      case 'ruletaSpin': {
        if (state.phase !== 'ruletaElegir') return false;
        const wheel = Object.prototype.hasOwnProperty.call(RULETAS, action.wheel) ? action.wheel : null;
        if (!wheel) return false;
        const W = RULETAS[wheel];
        const idx = Math.floor(Math.random() * W.length);
        const v = W[idx];
        state.ruletaElegir = null;
        state.ruleta = { value: v, idx: idx, player: P, wheel: wheel };
        state.lastRuleta = { value: v, idx: idx, player: P, wheel: wheel };
        state.ruletaCount++;
        log(state, '🎡 Ruleta ' + (wheel === 'arriesgada' ? 'arriesgada' : 'equilibrada') + ': sale ' + (v > 0 ? '+' + v : v) + '. ' +
          (v > 0 ? name(state, P) + ' elimina piezas rivales.' : name(state, P) + ' tiene que eliminar piezas propias.'));
        if (ruletaCheck(state, []).ok) { // no cabe ninguna pieza
          state.ruleta = null;
          state.phase = 'turn';
          log(state, 'No hay ninguna pieza que quepa en ese número.');
          checkStuck(state);
        } else {
          state.phase = 'ruleta';
        }
        return true;
      }

      case 'ruletaPick': {
        if (state.phase !== 'ruleta') return false;
        const squares = action.squares || [];
        if (!ruletaCheck(state, squares).ok) return false;
        const names = [];
        for (const s of squares) {
          const p = removePiece(state, s[0], s[1]);
          names.push(p.mason ? 'Masón' : PIECE_NAMES[p.type] + ' (' + sq(s[0], s[1]) + ')');
        }
        log(state, '🎡 Eliminadas por la Ruleta: ' + (names.length ? names.join(', ') : 'ninguna') + '.');
        state.ruleta = null;
        state.phase = 'turn';
        checkStuck(state);
        return true;
      }
    }
    return false;
  }

  // ---------- Bot básico ----------
  function clone(s) {
    const logArr = s.log;
    s.log = [];
    const c = JSON.parse(JSON.stringify(s));
    s.log = logArr;
    return c;
  }

  function score(s, P) {
    const Bot = BotLib();
    return Bot.evaluate(s, P, colorOf(s, P));
  }

  // Mejor movimiento (o pareja de movimientos con Doble paso) desde el estado dado
  function moveKey(m) { return m.from[0] + ',' + m.from[1] + '>' + m.to[0] + ',' + m.to[1]; }
  // `allowed`: movimientos que de verdad se pueden hacer (el bot piensa sobre lo que cree que hay)
  function bestMove(state, P, level, depth, allowed) {
    let best = null;
    for (const m of legalMoves(state)) {
      if (allowed && !allowed[moveKey(m)]) continue;
      const s = clone(state);
      doMove(s, m, 'q');
      let sc;
      if (depth > 1 && s.phase === 'turn' && s.current === P) sc = bestMove(s, P, level, depth - 1).score;
      else sc = score(s, P);
      if (level === 'facil') sc += (Math.random() - 0.5) * 6;
      if (!best || sc > best.score) best = { move: m, score: sc };
    }
    return best || { move: null, score: -Infinity };
  }

  // Lo que sabe el bot: no ve las trampas del rival
  function botView(state, P) {
    const v = clone(state);
    v.traps = v.traps.filter(function (t) { return t.owner === P; });
    // Piezas ocultas del rival: si las recuerda, las ve; si las ha olvidado, para él no están
    const mine = colorOf(state, P);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const q = v.board[r][c];
      if (!q || !q.mason || q.color === mine) continue;
      if (q.mason.forgot) v.board[r][c] = null;
      else delete q.mason;
    }
    return v;
  }

  function materialDiff(state, P) {
    const mine = colorOf(state, P);
    let d = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.type !== 'k') d += p.color === mine ? VALUES[p.type] : -VALUES[p.type];
    }
    return d;
  }

  // Movimientos que tendría el rival si le tocara ahora
  function rivalMoves(state, P) {
    const c = clone(state);
    c.current = other(P);
    c.phase = 'turn';
    c.buff = null;
    c.movesLeft = 1;
    c.movesThisTurn = 0;
    return legalMoves(c);
  }

  // Ruleta: elige la selección válida que deja mejor la posición
  function ruletaChoice(state, P) {
    const elig = ruletaEligible(state);
    const val = function (q) { return VALUES[state.board[q[0]][q[1]].type]; };
    const orders = [
      elig.slice().sort(function (a, b) { return val(b) - val(a); }),
      elig.slice().sort(function (a, b) { return val(a) - val(b); }),
    ];
    for (let i = 0; i < 24; i++) orders.push(shuffle(elig.slice()));
    let best = null;
    for (const order of orders) {
      let left = Math.abs(state.ruleta.value);
      const pick = [];
      for (const q of order) { const v = val(q); if (v <= left) { pick.push(q); left -= v; } }
      if (!ruletaCheck(state, pick).ok) continue;
      const c = clone(state);
      apply(c, { type: 'ruletaPick', squares: pick }, P);
      const sc = score(c, P);
      if (!best || sc > best.score) best = { squares: pick, score: sc };
    }
    return best;
  }

  // Puntuación tras la carta, contando el movimiento que viene después
  function afterCard(c, P, level) {
    if (c.phase === 'turn' && c.current === P) {
      const r = bestMove(c, P, level, 1);
      if (r.move) return r.score;
    }
    return score(c, P);
  }

  // Valor esperado de girar la Ruleta (media de las 8 casillas), con el movimiento posterior
  function ruletaExpected(view, P, level) {
    let total = 0;
    for (let i = 0; i < RULETA.length; i++) {
      const c = clone(view);
      c.cardUsed = true;
      c.ruleta = { value: RULETA[i], idx: i, player: P };
      if (!ruletaCheck(c, []).ok) {
        c.phase = 'ruleta';
        const ch = ruletaChoice(c, P);
        if (ch) apply(c, { type: 'ruletaPick', squares: ch.squares }, P);
      }
      c.ruleta = null;
      c.phase = 'turn';
      total += afterCard(c, P, level);
    }
    return total / RULETA.length;
  }

  // Candidatos con cartas de acción: { action, score } (score comparable con el de mover)
  function actionCandidates(state, view, P, base, level) {
    const out = [];
    const cards = playableCards(state);
    const has = function (id) { return cards.indexOf(id) >= 0; };
    const pass = score(view, P);                 // sin mover: el tablero se queda igual
    // Prueba varios objetivos: primero un filtro rápido y luego, en los mejores, con el movimiento posterior
    const best = function (id, targets, extra) {
      const quick = [];
      for (const t of targets) {
        const c = clone(view);
        if (!playCard(c, id, t)) continue;
        quick.push({ t: t, c: c, s: score(c, P) + (extra ? extra(t) : 0) });
      }
      quick.sort(function (x, y) { return y.s - x.s; });
      quick.slice(0, 6).forEach(function (q) {
        out.push({ action: { type: 'play', card: id, target: q.t }, score: afterCard(q.c, P, level) + (extra ? extra(q.t) : 0) });
      });
    };

    // Posesión: la pieza rival con la que mejor jugada se puede hacer
    if (has('posesion')) {
      possessionPieces(view).forEach(function (q) {
        const c = clone(view);
        if (!playCard(c, 'posesion', { sq: q })) return;
        const r = bestMove(c, P, level, 1);
        if (r.move && r.move.possessed) out.push({ action: { type: 'play', card: 'posesion', target: { sq: q } }, score: r.score });
      });
    }
    // Escudo: proteger la pieza propia que esté en peligro
    if (has('escudo')) best('escudo', ownPieces(view).map(function (q) { return { sq: q }; }));
    // Congelar: la zona que más amenazas o material rival bloquea
    if (has('congelar')) {
      const rivalColor = colorOf(view, other(P));
      const material = function (t) {
        let m = 0;
        for (let rr = t.sq[0] - 1; rr <= t.sq[0] + 1; rr++) for (let cc = t.sq[1] - 1; cc <= t.sq[1] + 1; cc++) {
          const p = inside(rr, cc) && view.board[rr][cc];
          if (p && p.color === rivalColor && p.type !== 'k') m += VALUES[p.type];
        }
        return m;
      };
      const ts = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (material({ sq: [r, c] })) ts.push({ sq: [r, c] });
      best('congelar', ts, function (t) { return 0.05 * material(t); });
    }
    // Enroque: el intercambio de dos piezas propias que mejor quede
    if (has('enroque')) {
      const own = ownPieces(view), ts = [];
      for (let i = 0; i < own.length; i++) for (let j = i + 1; j < own.length; j++) ts.push({ a: own[i], b: own[j] });
      best('enroque', ts);
    }
    // Trampa: en una casilla vacía a la que puedan llegar piezas rivales valiosas
    if (has('trampa')) {
      const reach = {};
      for (const m of rivalMoves(view, P)) {
        if (m.capture) continue;
        const p = view.board[m.from[0]][m.from[1]];
        if (p.type === 'k') continue;
        const k = m.to[0] + ',' + m.to[1];
        reach[k] = (reach[k] || 0) + VALUES[p.type];
      }
      let bestSq = null, bestW = 0;
      Object.keys(reach).forEach(function (k) {
        const q = k.split(',').map(Number);
        if (state.board[q[0]][q[1]] || state.traps.some(function (t) { return t.r === q[0] && t.c === q[1]; })) return;
        if (reach[k] > bestW) { bestW = reach[k]; bestSq = q; }
      });
      if (bestSq) out.push({ action: { type: 'play', card: 'trampa', target: { sq: bestSq } }, score: base.score + Math.min(bestW, 9) * 0.12 });
    }
    // Resurrección: la pieza más valiosa que pueda volver, en la casilla que mejor quede
    if (has('resurreccion')) {
      const ts = [];
      revivableTypes(view).forEach(function (ty) {
        freeBackSquares(view).forEach(function (q) { ts.push({ sq: q, type: ty }); });
      });
      best('resurreccion', ts);
    }
    // Pedrolo: la casilla vacía donde más estorba al rival (según la evaluación del tablero)
    if (has('pedrolo')) {
      const ts = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (!view.board[r][c]) ts.push({ sq: [r, c] });
      best('pedrolo', ts);
    }
    // Ruleta: si va perdiendo, o si en promedio sale a cuenta
    if (has('ruleta')) {
      const ev = ruletaExpected(view, P, level);
      const losing = materialDiff(view, P) <= -3;
      out.push({ action: { type: 'play', card: 'ruleta' }, score: losing ? ev + 1 : ev });
    }
    // Apuesta (te quita el movimiento): con la mano casi vacía y si mover no corre prisa
    if (has('apuesta') && state.hands[P].length <= 2) {
      out.push({ action: { type: 'play', card: 'apuesta' }, score: pass + (state.hands[P].length === 1 ? 0.8 : 0.3) });
    }
    // Masón: oculta su pieza más valiosa (sin contar el rey)
    if (has('mason')) {
      let bestQ = null;
      masonPieces(view).forEach(function (q) {
        const p = view.board[q[0]][q[1]];
        if (p.type !== 'k' && (!bestQ || VALUES[p.type] > VALUES[view.board[bestQ[0]][bestQ[1]].type])) bestQ = q;
      });
      if (bestQ) out.push({ action: { type: 'play', card: 'mason', target: { sq: bestQ } }, score: base.score + 0.15 * VALUES[view.board[bestQ[0]][bestQ[1]].type] });
    }
    // Robo: si el rival acumula cartas (después mueve igual)
    if (has('robo')) {
      const n = state.hands[other(P)].length;
      out.push({ action: { type: 'play', card: 'robo' }, score: base.score + (n >= 3 ? 0.9 : n === 2 ? 0.5 : 0.1) });
    }
    return out;
  }

  function botAction(state, level) {
    const P = state.current;
    switch (state.phase) {
      case 'duplicate':
        return { type: 'duplicate', choice: CARD[state.incoming].rarity === 'epica' ? 'discard' : 'combine' };
      case 'discard': {
        const hand = state.hands[P];
        let idx = 0;
        hand.forEach(function (id, i) { if (points(id) < points(hand[idx])) idx = i; });
        return { type: 'discard', index: idx };
      }
      case 'robo':
        return { type: 'roboPick', index: Math.floor(Math.random() * state.hands[other(P)].length) };
      case 'ruletaElegir':
        // Si va perdiendo material, arriesga; si no, la rueda equilibrada (misma media, menos varianza)
        return { type: 'ruletaSpin', wheel: materialDiff(state, P) <= -3 ? 'arriesgada' : 'equilibrada' };
      case 'ruleta': {
        const ch = ruletaChoice(state, P);
        return { type: 'ruletaPick', squares: ch ? ch.squares : [] };
      }
      case 'turn': {
        const view = botView(state, P);
        // Ascenso si hay puntos
        if (state.movesThisTurn === 0 && state.points[P] >= ASC_POINTS) {
          let best = null;
          for (const s of ownPieces(view)) {
            const p = view.board[s[0]][s[1]];
            const opts = { p: ['n', 'b'], n: ['r'], b: ['r'], r: ['q'] }[p.type] || [];
            for (const to of opts) {
              const c = clone(view);
              apply(c, { type: 'ascend', r: s[0], c: s[1], to: to }, P);
              const sc = score(c, P);
              if (!best || sc > best.score) best = { action: { type: 'ascend', r: s[0], c: s[1], to: to }, score: sc };
            }
          }
          if (best) return best.action;
        }
        const allowed = {};
        legalMoves(state).forEach(function (m) { allowed[moveKey(m)] = true; });
        const base = bestMove(view, P, level, 1, allowed);
        if (canUseCards(state)) {
          let choice = null;
          // Potenciadoras: se usan si mejoran claramente la jugada
          for (const id of ['doblepaso', 'fantasma', 'salto']) {
            if (state.hands[P].indexOf(id) < 0 || !cardAllowed(state, id).ok) continue;
            const c = clone(view);
            playCard(c, id, null);
            const r = bestMove(c, P, level, id === 'doblepaso' ? 2 : 1);
            if (r.move && r.score > base.score + 1 && (!choice || r.score > choice.score)) choice = { action: { type: 'play', card: id }, score: r.score };
          }
          // Cartas de acción (en fácil, solo a veces)
          if (level !== 'facil' || Math.random() < 0.5) {
            for (const cand of actionCandidates(state, view, P, base, level)) {
              const margin = base.move ? 0.4 : -Infinity;
              if (cand.score > base.score + margin && (!choice || cand.score > choice.score)) choice = cand;
            }
          }
          if (choice) return choice.action;
          if (!base.move) {
            const act = playableCards(state).find(function (id) { return id === 'apuesta' || id === 'robo'; });
            if (act) return { type: 'play', card: act };
          }
        }
        if (base.move) return { type: 'move', from: base.move.from, to: base.move.to, promo: 'q' };
        return null;
      }
    }
    return null;
  }

  function restore(obj) {
    const s = JSON.parse(JSON.stringify(obj));
    maxId(s.board);
    return s;
  }

  const ArsenalEngine = {
    VALUES: VALUES,
    revivableTypes: revivableTypes,
    freeBackSquares: freeBackSquares,
    RULETA: RULETA,
    RULETAS: RULETAS,
    CARD: CARD,
    HAND_LIMIT: HAND_LIMIT,
    ASC_POINTS: ASC_POINTS,
    newGame: newGame,
    restore: restore,
    apply: apply,
    legalMoves: legalMoves,
    legalMovesFrom: legalMovesFrom,
    needsPromotion: needsPromotion,
    canUseCards: canUseCards,
    cardAllowed: cardAllowed,
    playableCards: playableCards,
    ownPieces: ownPieces,
    possessedPos: possessedPos,
    possessionPieces: possessionPieces,
    ruletaEligible: ruletaEligible,
    ruletaCheck: ruletaCheck,
    isShielded: isShielded,
    isFrozen: isFrozen,
    unlockTurn: unlockTurn,
    masonPieces: masonPieces,
    looksFree: looksFree,
    botAction: botAction,
    points: points,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = ArsenalEngine;
  else root.ArsenalEngine = ArsenalEngine;
})(this);
