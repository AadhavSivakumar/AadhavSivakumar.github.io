// The computer opponent, run in a Web Worker so the board never freezes while
// it thinks. A small classical engine: negamax with alpha-beta, iterative
// deepening under a time limit, a transposition table, quiescence search on
// captures, MVV-LVA and killer-move ordering, and material plus the
// "simplified evaluation function" piece-square tables. It is a sparring
// partner for the opening and early middlegame, not Stockfish.
//
// It drives chess.js through its internal move generator (`_moves`,
// `_makeMove`, `_undoMove`, `_hash`): the public `moves({ verbose })` builds
// two FEN strings per move, which is most of the cost of a search. That is
// why package.json pins chess.js to an exact version.
import { Chess } from 'chess.js';

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const CAPTURE = 2, EP = 8, PROMO = 16;
const MATE = 100000;

// Tables from White's side, index 0 = a8 (row by row), as in 0x88 order.
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  ke: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};

// strength by level: search depth, thinking time, and noise added to the
// root scores so the weak levels make human-looking mistakes
const LEVELS = {
  1: { depth: 1, ms: 300, noise: 140 },
  2: { depth: 2, ms: 500, noise: 45 },
  3: { depth: 4, ms: 900, noise: 0 },
  4: { depth: 10, ms: 2200, noise: 0 },
};

const g = new Chess();
let tt = new Map();
let killers = [];
let nodes = 0, deadline = 0;
let path = [];              // hashes from the game start to the current node
class Timeout extends Error {}

function evaluate() {
  const board = g._board;
  let mg = 0, npm = 0, kw = -1, kb = -1;
  for (let i = 0; i < 128; i++) {
    if (i & 0x88) { i += 7; continue; }
    const p = board[i];
    if (!p) continue;
    const idx = (p.color === 'w' ? (i >> 4) : 7 - (i >> 4)) * 8 + (i & 7);
    if (p.type === 'k') { if (p.color === 'w') kw = idx; else kb = idx; continue; }
    if (p.type !== 'p') npm += VAL[p.type];
    const v = VAL[p.type] + PST[p.type][idx];
    mg += p.color === 'w' ? v : -v;
  }
  const kt = npm <= 2600 ? PST.ke : PST.k;
  if (kw >= 0) mg += kt[kw];
  if (kb >= 0) mg -= kt[kb];
  // the right to castle is worth something: without it the table above
  // rewards a king walking to f1 or f8 (it played 5...Kf8 in testing)
  if (npm > 2600) {
    if (g._castling.w) mg += 25;
    if (g._castling.b) mg -= 25;
  }
  return g._turn === 'w' ? mg : -mg;
}

const isCap = m => m.flags & (CAPTURE | EP | PROMO);
const mkey = m => m.from * 128 + m.to + (m.promotion ? 0.5 : 0);

function order(moves, ttMove, ply) {
  const k = killers[ply];
  for (const m of moves) {
    let s = 0;
    if (ttMove !== undefined && mkey(m) === ttMove) s = 1e6;
    else if (m.flags & PROMO) s = 9e5 + VAL[m.promotion];
    else if (m.captured) s = 8e5 + VAL[m.captured] * 10 - VAL[m.piece];
    else if (k && (mkey(m) === k[0] || mkey(m) === k[1])) s = 7e5;
    m.s = s;
  }
  moves.sort((a, b) => b.s - a.s);
}

function repeated() {
  const h = g._hash;
  for (let i = path.length - 3; i >= 0; i -= 2) if (path[i] === h) return true;
  return false;
}

function quiesce(alpha, beta, ply) {
  if ((++nodes & 2047) === 0 && performance.now() > deadline) throw new Timeout();
  const stand = evaluate();
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (ply > 40) return stand;
  const moves = g._moves({ legal: true }).filter(isCap);
  order(moves, undefined, ply);
  for (const m of moves) {
    g._makeMove(m);
    const s = -quiesce(-beta, -alpha, ply + 1);
    g._undoMove();
    if (s >= beta) return s;
    if (s > alpha) alpha = s;
  }
  return alpha;
}

function search(depth, alpha, beta, ply) {
  if ((++nodes & 2047) === 0 && performance.now() > deadline) throw new Timeout();
  if (ply > 0 && (repeated() || g._halfMoves >= 100)) return 0;
  const inCheck = g._isKingAttacked(g._turn);
  if (inCheck) depth++;
  if (depth <= 0) return quiesce(alpha, beta, ply);

  const h = g._hash;
  const e = tt.get(h);
  if (e && e.depth >= depth && ply > 0) {
    if (e.flag === 0) return e.score;
    if (e.flag === 1 && e.score >= beta) return e.score;
    if (e.flag === 2 && e.score <= alpha) return e.score;
  }
  const moves = g._moves({ legal: true });
  if (!moves.length) return inCheck ? -MATE + ply : 0;
  order(moves, e?.move, ply);

  const a0 = alpha;
  let best = -Infinity, bestMove;
  for (const m of moves) {
    g._makeMove(m);
    path.push(g._hash);
    let s;
    try { s = -search(depth - 1, -beta, -alpha, ply + 1); }
    finally { path.pop(); g._undoMove(); }
    if (s > best) { best = s; bestMove = m; }
    if (s > alpha) alpha = s;
    if (alpha >= beta) {
      if (!m.captured) {
        const k = killers[ply] || (killers[ply] = [undefined, undefined]);
        if (k[0] !== mkey(m)) { k[1] = k[0]; k[0] = mkey(m); }
      }
      break;
    }
  }
  tt.set(h, { depth, score: best, flag: best <= a0 ? 2 : best >= beta ? 1 : 0, move: mkey(bestMove) });
  return best;
}

// The root: every move gets an exact score (a full window per move), so the
// weak levels can add noise and the strong ones can pick among equals.
function root(depth, moves, noise) {
  let alpha = -Infinity;
  const scored = [];
  for (const m of moves) {
    g._makeMove(m);
    path.push(g._hash);
    let s;
    try {
      s = noise ? -search(depth - 1, -Infinity, Infinity, 1)
        : -search(depth - 1, -Infinity, -alpha + 1e-9, 1);
    } finally { path.pop(); g._undoMove(); }
    scored.push({ m, s });
    if (s > alpha) alpha = s;
  }
  return scored;
}

function think({ moves: hist, start, level, ms }) {
  const L = LEVELS[level] || LEVELS[3];
  g.load(start);
  path = [g._hash];
  for (const san of hist) { g.move(san); path.push(g._hash); }
  tt = new Map(); killers = []; nodes = 0;
  deadline = performance.now() + (ms || L.ms);

  let moves = g._moves({ legal: true });
  if (!moves.length) return null;
  // a little shuffle so equal moves are not always the same one
  for (let i = moves.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [moves[i], moves[j]] = [moves[j], moves[i]];
  }
  let best = { m: moves[0], s: 0 }, depth = 0;
  for (let d = 1; d <= L.depth; d++) {
    try {
      const scored = root(d, moves, L.noise);
      for (const x of scored) x.r = x.s + (L.noise ? (Math.random() * 2 - 1) * L.noise : 0);
      scored.sort((a, b) => b.r - a.r);
      best = scored[0];
      depth = d;
      moves = scored.map(x => x.m);    // best first for the next iteration
      if (Math.abs(best.s) > MATE - 100) break;
    } catch (err) {
      if (err instanceof Timeout) break;
      throw err;
    }
  }
  const sq = i => 'abcdefgh'[i & 7] + (8 - (i >> 4));
  return { from: sq(best.m.from), to: sq(best.m.to), promotion: best.m.promotion, score: best.s, depth, nodes };
}

self.onmessage = e => {
  const { id } = e.data;
  try { self.postMessage({ id, move: think(e.data) }); }
  catch (err) { self.postMessage({ id, error: String(err) }); }
};
