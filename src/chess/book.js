// The opening book: every position reached by a course line or a named
// opening, keyed by the first four FEN fields (so transpositions meet), with
// the book moves out of it and the opening's name.
import { Chess } from 'chess.js';
import { COURSES, NAMES } from './openings';

export const START = new Chess().fen();
export const key = fen => fen.split(' ').slice(0, 4).join(' ');

const nodes = new Map();   // key -> { name, depth, next: Map(san -> { key, count }) }
const node = k => {
  let n = nodes.get(k);
  if (!n) nodes.set(k, n = { name: null, depth: -1, next: new Map() });
  return n;
};

function walk(sans, onEach) {
  const g = new Chess();
  let k = key(g.fen());
  sans.forEach((san, i) => {
    const m = g.move(san);          // throws on a typo in openings.js
    const k2 = key(g.fen());
    onEach(k, m.san, k2, i);
    k = k2;
  });
  return k;
}

function addEdge(k, san, k2) {
  const e = node(k).next.get(san);
  if (e) e.count++;
  else node(k).next.set(san, { key: k2, count: 1 });
  node(k2);
}

for (const [moves, name] of NAMES) {
  const sans = moves.split(' ');
  const end = walk(sans, addEdge);
  const n = node(end);
  if (sans.length > n.depth) { n.name = name; n.depth = sans.length; }
}

// per course: position -> the course's moves from it
for (const c of COURSES) {
  c.book = new Map();
  for (const line of c.lines) {
    line.sans = line.moves.map(m => m[0]);
    walk(line.sans, (k, san, k2) => {
      addEdge(k, san, k2);
      const s = c.book.get(k) || new Set();
      s.add(san);
      c.book.set(k, s);
    });
  }
}

export const inBook = fen => nodes.has(key(fen));

// book moves out of a position, most travelled first
export function bookMoves(fen, course) {
  const n = nodes.get(key(fen));
  if (!n) return [];
  const only = course?.book.get(key(fen));
  return [...n.next.entries()]
    .filter(([san]) => !course || (only && only.has(san)))
    .map(([san, e]) => ({ san, count: e.count, name: nodes.get(e.key)?.name || null }))
    .sort((a, b) => b.count - a.count);
}

// the opening's name after a game's moves: the last named position on the
// way, and where the game left the book (null while it is still in it)
export function identify(sans, start = START) {
  const g = new Chess(start);
  let name = null, left = null;
  if (nodes.get(key(g.fen()))?.name) name = nodes.get(key(g.fen())).name;
  for (let i = 0; i < sans.length; i++) {
    g.move(sans[i]);
    const n = nodes.get(key(g.fen()));
    if (!n) { if (left === null) left = i; continue; }
    if (left === null && n.name) name = n.name;
  }
  return { name, left };
}

// a weighted random book move (for the computer)
export function pickBook(fen, course) {
  let list = bookMoves(fen, course);
  if (!list.length) return null;
  // offbeat sidelines (one sequence through them) only when nothing else is book
  if (list.some(m => m.count >= 3)) list = list.filter(m => m.count > 1);
  let r = Math.random() * list.reduce((a, m) => a + m.count, 0);
  for (const m of list) if ((r -= m.count) <= 0) return m.san;
  return list[0].san;
}
