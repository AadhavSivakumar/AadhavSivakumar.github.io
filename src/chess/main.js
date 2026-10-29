// The chess openings trainer: a library of courses, and three ways through
// one. LEARN steps through a line with the reason for every move. DRILL has
// you play your side from memory while the board plays the other, with
// hints after a miss. PLAY is a game against the computer, which follows the
// opening book while it can and then thinks for itself (engine.js).
// Routes are hashes: #/, #/learn/<course>/<line>, #/drill/<course>[/<line>],
// #/play. Progress and settings stay in this browser (localStorage).
import { Chess } from 'chess.js';
import { Board } from './board';
import { COURSES, PRINCIPLES } from './openings';
import { START, bookMoves, identify, pickBook } from './book';
import './chess.css';

const $ = s => document.querySelector(s);
const panel = $('#panel');
const ctl = $('#ctl');

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

// ---- storage (a convenience: everything works without it) ---------------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const progress = store.get('chess-progress', {});
const settings = Object.assign({ side: 'w', level: 2, book: 'any', showBook: true, quiz: false }, store.get('chess-settings', {}));
const saveSettings = () => store.set('chess-settings', settings);
const MASTER = 3;   // clean runs in a row for a line to count as learned
const rec = (c, line) => progress[c.id]?.[line.name] || { runs: 0, clean: 0, streak: 0 };
const learned = (c, line) => rec(c, line).streak >= MASTER;

// ---- theme ----------------------------------------------------------------
const themeBtn = $('#theme');
const SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>';
function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeBtn.innerHTML = dark ? SUN : MOON;
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
themeBtn.onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* fine */ }
  paintTheme();
};
paintTheme();

// ---- engine -----------------------------------------------------------------
const worker = new Worker(new URL('./engine.js', import.meta.url), { type: 'module' });
const pending = new Map();
let reqId = 0;
worker.onmessage = e => { const r = pending.get(e.data.id); pending.delete(e.data.id); r?.(e.data); };
const think = msg => new Promise(res => { const id = ++reqId; pending.set(id, res); worker.postMessage({ ...msg, id }); });

// ---- chess helpers ------------------------------------------------------
const destCache = new Map();
function destsAt(fen, sq) {
  let m = destCache.get(fen);
  if (!m) {
    m = new Map();
    for (const mv of new Chess(fen).moves({ verbose: true })) {
      if (!m.has(mv.from)) m.set(mv.from, []);
      m.get(mv.from).push(mv.to);
    }
    if (destCache.size > 200) destCache.clear();
    destCache.set(fen, m);
  }
  return m.get(sq) || [];
}
const turnOf = fen => fen.split(' ')[1];
function kingSq(fen, color) {
  const rows = fen.split(' ')[0].split('/');
  const k = color === 'w' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) f += +ch;
      else { if (ch === k) return 'abcdefgh'[f] + (8 - r); f++; }
    }
  }
  return null;
}
function marksFor(fen, last, extra = {}) {
  const m = {};
  const add = (sq, c) => { (m[sq] ||= []).push(c); };
  if (last) { add(last.from, 'last'); add(last.to, 'last'); }
  if (new Chess(fen).inCheck()) add(kingSq(fen, turnOf(fen)), 'check');
  for (const [sq, cs] of Object.entries(extra)) for (const c of [].concat(cs)) add(sq, c);
  return m;
}
const label = (ply, san) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}${san}`;
const sameMove = (a, b) => a.from === b.from && a.to === b.to && (a.promotion || 'q') === (b.promotion || 'q');
const sideName = c => (c === 'w' ? 'White' : 'Black');

// fens and verbose moves for a list of SAN moves
function replay(sans, start = START) {
  const g = new Chess(start);
  const fens = [g.fen()], moves = [];
  for (const s of sans) { moves.push(g.move(s)); fens.push(g.fen()); }
  return { fens, moves, game: g };
}

// a numbered move list; `at` is how many plies are shown on the board
function moveList(sans, at, onPick) {
  const ol = h('ol', { class: 'moves' });
  for (let i = 0; i < sans.length; i += 2) {
    const li = h('li', null, h('span', { class: 'mn' }, i / 2 + 1 + '.'));
    for (const j of [i, i + 1]) {
      if (j >= sans.length) break;
      li.append(h('button', {
        type: 'button', class: 'mv' + (j === at - 1 ? ' on' : ''),
        onclick: onPick ? () => onPick(j + 1) : null, disabled: !onPick,
      }, sans[j]));
    }
    ol.append(li);
  }
  return ol;
}

// ---- the board ------------------------------------------------------------
let mode = {};
const board = new Board($('#board'), {
  onMove: m => (mode.onMove ? mode.onMove(m) : false),
  dests: sq => (mode.dests ? mode.dests(sq) : []),
  movable: c => (mode.movable ? mode.movable(c) : false),
});

const ICON = {
  first: '<path d="M6 5v14M18 6l-8 6 8 6z"/>',
  prev: '<path d="M16 6l-8 6 8 6z"/>',
  next: '<path d="M8 6l8 6-8 6z"/>',
  last: '<path d="M18 5v14M6 6l8 6-8 6z"/>',
  flip: '<path d="M7 4v13M4 14l3 3 3-3M17 20V7M14 10l3-3 3 3"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
function controls(nav) {
  ctl.innerHTML = '';
  if (nav) {
    for (const [n, d, t] of [['first', -Infinity, 'Start'], ['prev', -1, 'Back'], ['next', 1, 'Forward'], ['last', Infinity, 'End']]) {
      const b = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t, title: t + (n === 'prev' ? ' (←)' : n === 'next' ? ' (→)' : ''), onclick: () => mode.nav?.(d) });
      b.innerHTML = icon(n);
      ctl.append(b);
    }
  }
  const f = h('button', { type: 'button', class: 'icon-btn flip', 'aria-label': 'Flip board', title: 'Flip board (f)', onclick: () => board.setOrientation(board.orientation === 'w' ? 'b' : 'w') });
  f.innerHTML = icon('flip');
  ctl.append(f);
}

addEventListener('keydown', e => {
  if (e.target.closest?.('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const d = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
  if (d && mode.nav) { e.preventDefault(); mode.nav(d); }
  if (e.key === 'f') board.setOrientation(board.orientation === 'w' ? 'b' : 'w');
});

function tabs(name) {
  for (const a of document.querySelectorAll('.tabs a')) a.classList.toggle('on', a.dataset.tab === name);
}
function show(...kids) {
  panel.innerHTML = '';
  panel.append(...kids.flat());
  panel.scrollTop = 0;
}

// phones read the panel under the board: what the current move means goes
// first there (.lead, CSS), and the ideas start folded
const wide = () => matchMedia('(min-width: 921px)').matches;
const sideTag = c => h('span', { class: 'tag tag-' + c }, 'For ' + sideName(c));
function dots(c, line) {
  const r = rec(c, line);
  return h('span', { class: 'dots', title: `${Math.min(r.streak, MASTER)} of ${MASTER} clean runs in a row`, 'aria-label': `${Math.min(r.streak, MASTER)} of ${MASTER} clean runs` },
    Array.from({ length: MASTER }, (_, i) => h('i', { class: i < r.streak ? 'on' : '' })));
}

// ===========================================================================
// LIBRARY
// ===========================================================================
function library() {
  tabs('library');
  mode = {};
  controls(false);
  board.setOrientation('w');
  board.set(START, { animate: false });
  board.mark({});
  board.arrows([]);

  const card = c => {
    const n = c.lines.filter(l => learned(c, l)).length;
    return h('a', { class: 'course', href: `#/learn/${c.id}/0` },
      h('span', { class: 'course-head' }, h('strong', null, c.name), h('span', { class: 'course-count' }, `${n}/${c.lines.length}`)),
      h('span', { class: 'course-sum' }, c.summary),
      h('span', { class: 'course-lines' }, c.lines.map(l => h('span', { class: 'chip' + (learned(c, l) ? ' done' : '') }, l.name))));
  };
  show(
    h('h1', null, 'Learn the openings'),
    h('p', { class: 'lede' }, 'Pick an opening. ', h('b', null, 'Learn'), ' walks through each line with the reason for every move. ', h('b', null, 'Drill'), ' has you play your side from memory. ', h('b', null, 'Play'), ' takes it into a game against the computer, which follows opening theory while it can.'),
    h('h2', null, 'Openings for White'),
    h('div', { class: 'courses' }, COURSES.filter(c => c.side === 'w').map(card)),
    h('h2', null, 'Openings for Black'),
    h('div', { class: 'courses' }, COURSES.filter(c => c.side === 'b').map(card)),
    h('details', { class: 'principles' },
      h('summary', null, 'Opening principles'),
      h('ol', null, PRINCIPLES.map(p => h('li', null, p)))),
    h('a', { class: 'btn btn-ghost wide', href: '#/play' }, 'Play the computer'),
  );
}

// ===========================================================================
// LEARN
// ===========================================================================
function learn(c, li, startPly = 0) {
  tabs('library');
  const line = c.lines[li];
  const { fens, moves } = replay(line.sans);
  let p = Math.max(0, Math.min(startPly, moves.length));
  let missed = false;

  board.setOrientation(c.side);
  controls(true);

  const card = h('div', { class: 'note-card lead', 'aria-live': 'polite' });
  const list = h('div');
  const counter = h('span', { class: 'muted' });
  const quiz = h('input', { type: 'checkbox', checked: settings.quiz, onchange: e => { settings.quiz = e.target.checked; saveSettings(); go(p, false); } });

  function go(n, animate = true) {
    n = Math.max(0, Math.min(n, moves.length));
    const step = Math.abs(n - p) === 1;
    p = n;
    missed = false;
    history.replaceState(null, '', `#/learn/${c.id}/${li}/${p}`);
    board.set(fens[p], { animate: animate && step });
    paint();
  }
  function paint() {
    const next = moves[p];
    board.mark(marksFor(fens[p], moves[p - 1], missed && next ? { [next.from]: 'hint' } : {}));
    board.arrows(next && (!settings.quiz || missed) ? [{ from: next.from, to: next.to, kind: 'book' }] : []);
    card.innerHTML = '';
    if (p === 0) {
      card.append(h('div', { class: 'note-title' }, 'Starting position'),
        h('p', null, settings.quiz ? 'Play the first move of the line on the board, or press → to see it.' : 'The arrow shows the first move. Play it on the board, or press →.'));
    } else {
      const mv = moves[p - 1];
      const mine = mv.color === c.side;
      card.append(
        h('div', { class: 'note-title' }, h('span', { class: 'san' }, label(p - 1, mv.san)), h('span', { class: 'who ' + (mine ? 'you' : 'them') }, mine ? 'Your move' : 'Their move')),
        h('p', null, line.moves[p - 1][1]));
    }
    if (missed) card.append(h('p', { class: 'warn' }, 'Not this line\'s move. The arrow shows the book move.'));
    else if (next && !settings.quiz) card.append(h('p', { class: 'muted small' }, 'Next ', h('span', { class: 'san' }, label(p, next.san)), '. Play it on the board or press →.'));
    else if (next) card.append(h('p', { class: 'muted small' }, `Quiz: play ${sideName(turnOf(fens[p]))}'s next move.`));
    else card.append(h('p', { class: 'done-line' }, 'End of the line. Now drill it from memory.'));
    counter.textContent = `Move ${p} of ${moves.length}`;
    list.innerHTML = '';
    list.append(moveList(line.sans, p, go));
  }

  mode = {
    nav: d => go(p + d),
    movable: col => p < moves.length && col === turnOf(fens[p]),
    dests: sq => destsAt(fens[p], sq),
    onMove: m => {
      if (sameMove(m, moves[p])) { go(p + 1); return true; }
      missed = true;
      board.flash(m.to, 'bad');
      paint();
      return false;
    },
  };

  show(
    h('a', { class: 'back', href: '#/' }, '← All openings'),
    h('div', { class: 'title-row' }, h('h1', null, c.name), sideTag(c.side)),
    h('p', { class: 'lede' }, c.summary),
    h('details', { class: 'ideas', open: wide() }, h('summary', null, 'Ideas to remember'), h('ul', null, c.ideas.map(i => h('li', null, i)))),
    c.lines.length > 1 && h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Lines' },
      c.lines.map((l, i) => h('a', { href: `#/learn/${c.id}/${i}`, role: 'tab', 'aria-selected': String(i === li), class: i === li ? 'on' : '' }, l.name, ' ', dots(c, l)))),
    card,
    h('div', { class: 'row between' }, counter, h('label', { class: 'check' }, quiz, ' Quiz me (hide the next move)')),
    list,
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: `#/drill/${c.id}/${li}` }, 'Drill this line'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => startPlay({ moves: line.sans.slice(0, p), side: c.side, course: c }) }, 'Play on from here')),
  );
  board.set(fens[p], { animate: false });
  paint();
}

// ===========================================================================
// DRILL
// ===========================================================================
function drill(c, fixed) {
  tabs('library');
  const user = c.side;
  const g = new Chess();
  let target = fixed ?? weakest(c);
  let misses = 0, mistakes = 0, done = false, busy = false;
  let lastNote = null;     // [label, note, mine]
  let token = {};

  board.setOrientation(user);
  controls(false);

  const status = h('div', { class: 'status lead', 'aria-live': 'polite' });
  const note = h('div', { class: 'note-card lead' });
  const lines = h('ul', { class: 'line-progress' });
  const actions = h('div', { class: 'row' });
  const pick = h('select', { 'aria-label': 'Line to drill', onchange: e => { location.hash = e.target.value === 'auto' ? `#/drill/${c.id}` : `#/drill/${c.id}/${e.target.value}`; } },
    h('option', { value: 'auto', selected: fixed == null }, 'Every line, weakest first'),
    c.lines.map((l, i) => h('option', { value: i, selected: fixed === i }, l.name)));

  const line = () => c.lines[target];
  const ply = () => g.history().length;
  // lines that agree with the game so far and continue past it
  const candidates = () => {
    const hist = g.history();
    return c.lines.map((l, i) => ({ l, i }))
      .filter(({ l, i }) => (fixed == null || i === fixed) && l.sans.length > hist.length && hist.every((s, j) => l.sans[j] === s));
  };
  const expected = () => replay(line().sans.slice(0, ply() + 1)).moves[ply()];

  function sync(animate = true) {
    const last = g.history({ verbose: true }).at(-1);
    board.set(g.fen(), { animate });
    const extra = {};
    let arrows = [];
    if (!done && g.turn() === user && misses >= 2) {
      const e = expected();
      extra[e.from] = 'hint';
      if (misses >= 3) arrows = [{ from: e.from, to: e.to, kind: 'hint' }];
    }
    board.mark(marksFor(g.fen(), last, extra));
    board.arrows(arrows);
    paint();
  }

  function paint() {
    status.className = 'status lead';
    status.innerHTML = '';
    if (done) {
      status.classList.add(mistakes ? 'meh' : 'good');
      const left = MASTER - Math.min(rec(c, line()).streak, MASTER);
      status.append(h('strong', null, mistakes ? 'Line complete' : 'Clean run'),
        h('span', null, mistakes ? ` with ${mistakes} slip${mistakes > 1 ? 's' : ''}. Run it again until it is clean.`
          : left ? `. ${left} more clean run${left > 1 ? 's' : ''} in a row to learn it.` : '. This line is learned.'));
    } else if (g.turn() !== user) {
      status.append(h('strong', null, 'Their move'), h('span', null, ' …'));
    } else if (misses === 0) {
      status.append(h('strong', null, 'Your move'), h('span', null, ` as ${sideName(user)}. `), h('span', { class: 'muted' }, line().name));
    } else {
      status.classList.add('bad');
      const e = expected();
      status.append(h('strong', null, 'Not the book move. '),
        h('span', null, misses === 1 ? 'Try again.' : misses === 2 ? 'Hint: the highlighted piece moves.' : `Play ${label(ply(), e.san)}. ${line().moves[ply()][1]}`));
    }
    note.innerHTML = '';
    if (lastNote) note.append(h('div', { class: 'note-title' }, h('span', { class: 'san' }, lastNote[0]), h('span', { class: 'who ' + (lastNote[2] ? 'you' : 'them') }, lastNote[2] ? 'Your move' : 'Their move')), h('p', null, lastNote[1]));
    else note.append(h('p', { class: 'muted' }, user === 'w' ? 'You have the first move.' : 'White moves first.'));

    lines.innerHTML = '';
    c.lines.forEach((l, i) => lines.append(h('li', { class: i === target ? 'on' : '' }, h('span', null, l.name), dots(c, l))));

    actions.innerHTML = '';
    if (done) {
      actions.append(
        h('button', { type: 'button', class: 'btn', onclick: () => restart(target) }, 'Again'),
        fixed == null && c.lines.length > 1 && h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => restart(weakest(c, target)) }, 'Next line'),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => startPlay({ moves: g.history(), side: user, course: c }) }, 'Play on vs computer'));
    } else {
      actions.append(
        h('button', { type: 'button', class: 'btn btn-ghost', disabled: g.turn() !== user, onclick: () => { misses = Math.max(misses + 1, 2); if (misses === 2) mistakes++; sync(false); } }, 'Hint'),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => restart(target) }, 'Restart'),
        h('a', { class: 'btn btn-ghost', href: `#/learn/${c.id}/${target}` }, 'Review the line'));
    }
  }

  function finish() {
    done = true;
    const p = progress[c.id] ||= {};
    const r = p[line().name] ||= { runs: 0, clean: 0, streak: 0 };
    r.runs++;
    if (mistakes) r.streak = 0; else { r.clean++; r.streak++; }
    r.last = Date.now();
    store.set('chess-progress', progress);
    sync(false);
  }

  function step() {
    if (ply() >= line().sans.length) return finish();
    if (g.turn() === user) return;
    busy = true;
    const t = token;
    setTimeout(() => {
      if (t !== token) return;
      const i = ply();
      const mv = g.move(line().sans[i]);
      lastNote = [label(i, mv.san), line().moves[i][1], false];
      busy = false;
      sync();
      if (ply() >= line().sans.length) finish();
    }, 480);
  }

  function restart(li) {
    token = {};
    target = li;
    g.reset();
    misses = mistakes = 0;
    done = busy = false;
    lastNote = null;
    sync(false);
    step();
  }

  mode = {
    movable: col => !done && !busy && col === user && g.turn() === user,
    dests: sq => destsAt(g.fen(), sq),
    onMove: m => {
      let san;
      try { san = new Chess(g.fen()).move(m).san; } catch { return false; }
      const ok = candidates().filter(x => x.l.sans[ply()] === san);
      if (!ok.length) {
        misses++;
        if (misses === 1) mistakes++;
        board.flash(m.to, 'bad');
        sync(false);
        return false;
      }
      if (!ok.some(x => x.i === target)) target = ok.sort((a, b) => rec(c, a.l).streak - rec(c, b.l).streak)[0].i;
      const i = ply();
      g.move(san);
      lastNote = [label(i, san), line().moves[i][1], true];
      misses = 0;
      sync();
      step();
      return true;
    },
  };

  show(
    h('a', { class: 'back', href: `#/learn/${c.id}/${target}` }, '← ' + c.name),
    h('div', { class: 'title-row' }, h('h1', null, 'Drill'), h('span', { class: 'tag tag-' + user }, 'You play ' + sideName(user))),
    h('p', { class: 'lede' }, `Play ${sideName(user)}'s moves of ${c.name} from memory. The board answers with the book. A line is learned after ${MASTER} clean runs in a row.`),
    h('label', { class: 'field' }, h('span', null, 'Line'), pick),
    status, note, actions,
    h('h2', null, 'Lines'), lines,
  );
  restart(target);
}

// the least practised line (optionally not `except`)
function weakest(c, except) {
  const order = c.lines.map((l, i) => ({ i, s: rec(c, l).streak + Math.random() * 0.5 }))
    .filter(x => c.lines.length === 1 || x.i !== except)
    .sort((a, b) => a.s - b.s);
  return order[0].i;
}

// ===========================================================================
// PLAY
// ===========================================================================
let playOpts = null;     // handed over by startPlay, read by the #/play route
function startPlay(opts) { playOpts = opts; location.hash = '#/play'; }

const LEVELS = [[1, 'Beginner'], [2, 'Casual'], [3, 'Club'], [4, 'Strong']];

function play(opts) {
  tabs('play');
  if (!opts) {
    // a reload carries on with the game that was on the board
    const saved = store.get('chess-game', null);
    try { if (saved) { replay(saved.sans); opts = { moves: saved.sans, side: saved.side }; } } catch { opts = null; }
  }
  let user = opts?.side || settings.side;
  let course = opts?.course || COURSES.find(c => c.id === settings.book) || null;
  let g = new Chess();
  for (const s of opts?.moves || []) g.move(s);
  let view = null;      // ply being reviewed, or null for the live position
  let thinking = false;
  let token = {};
  let hint = null;      // { from, to, san, why }

  board.setOrientation(user);
  controls(true);

  const status = h('div', { class: 'status lead', 'aria-live': 'polite' });
  const opening = h('div', { class: 'opening' });
  const bookBox = h('div', { class: 'book' });
  const list = h('div');
  const actions = h('div', { class: 'row' });

  const levelSel = h('select', { 'aria-label': 'Computer strength', onchange: e => { settings.level = +e.target.value; saveSettings(); } },
    LEVELS.map(([v, n]) => h('option', { value: v, selected: settings.level === v }, n)));
  const bookSel = h('select', { 'aria-label': 'Opening the computer plays', onchange: e => { course = COURSES.find(c => c.id === e.target.value) || null; settings.book = course ? course.id : 'any'; saveSettings(); paint(); maybeComputer(); } },
    h('option', { value: 'any' }, 'Any opening'),
    COURSES.map(c => h('option', { value: c.id, selected: course === c }, c.name)));
  const showBook = h('input', { type: 'checkbox', checked: settings.showBook, onchange: e => { settings.showBook = e.target.checked; saveSettings(); paint(); } });
  const sideSeg = h('div', { class: 'seg small', role: 'group', 'aria-label': 'Your side' },
    ['w', 'b'].map(c => h('button', { type: 'button', class: user === c ? 'on' : '', 'aria-pressed': String(user === c), onclick: () => newGame(c) }, sideName(c))));

  function fensNow() { return replay(g.history()).fens; }

  function sync(animate = true) {
    const sans = g.history();
    const { fens, moves } = replay(sans);
    const at = view ?? sans.length;
    store.set('chess-game', { sans, side: user });
    board.set(fens[at], { animate });
    const extra = {};
    const arrows = [];
    if (hint && view === null) { extra[hint.from] = 'hint'; arrows.push({ from: hint.from, to: hint.to, kind: 'hint' }); }
    board.mark(marksFor(fens[at], moves[at - 1], extra));
    board.arrows(arrows);
    paint();
  }

  function result() {
    if (g.isCheckmate()) return g.turn() === user ? 'Checkmate. The computer wins.' : 'Checkmate. You win.';
    if (g.isStalemate()) return 'Stalemate. A draw.';
    if (g.isThreefoldRepetition()) return 'Draw by repetition.';
    if (g.isInsufficientMaterial()) return 'Draw. Not enough material to mate.';
    if (g.isDraw()) return 'Draw by the fifty-move rule.';
    return null;
  }

  function paint() {
    const sans = g.history();
    const over = result();
    status.className = 'status lead';
    status.innerHTML = '';
    if (over) { status.classList.add('meh'); status.append(h('strong', null, over)); }
    else if (view !== null) status.append(h('strong', null, 'Reviewing. '), h('span', null, 'Press → or End to return to the game.'));
    else if (thinking) status.append(h('strong', null, 'Computer is thinking'), h('span', { class: 'dots-anim' }, '…'));
    else if (g.turn() === user) status.append(h('strong', null, 'Your move'), g.inCheck() ? h('span', null, '. You are in check.') : '');
    else status.append(h('strong', null, 'Their move'));

    // the opening on the board, and where it left the book
    const id = identify(sans);
    opening.innerHTML = '';
    opening.append(h('div', { class: 'opening-name' }, id.name || (sans.length ? 'Unnamed opening' : 'Starting position')));
    if (id.left === null && sans.length) opening.append(h('span', { class: 'tag tag-book' }, 'In book'));
    if (id.left !== null) {
      const who = (id.left % 2 === 0 ? 'w' : 'b') === user ? 'You' : 'The computer';
      const alts = bookMoves(fensNow()[id.left]);
      opening.append(h('p', { class: 'small' }, `${who} left the book with ${label(id.left, sans[id.left])}.`,
        alts.length ? [' Book moves there: ', alts.slice(0, 4).map((a, i) => [i ? ', ' : '', h('span', { class: 'san' }, a.san)]), '.'] : ''));
    }

    // book moves for the reader
    bookBox.innerHTML = '';
    if (!over && view === null && g.turn() === user && !thinking) {
      // the chosen opening's own moves first, then the rest of the book
      const mine = course ? bookMoves(g.fen(), course) : [];
      const bm = [...mine.map(m => ({ ...m, ours: true })), ...bookMoves(g.fen()).filter(m => !mine.some(x => x.san === m.san))];
      if (bm.length && settings.showBook) {
        bookBox.append(h('div', { class: 'book-head' }, 'Book moves'),
          h('div', { class: 'book-moves' }, bm.slice(0, 8).map(b => h('button', {
            type: 'button', class: 'book-move' + (b.ours ? ' ours' : ''), onclick: () => userMove(b.san),
            title: b.ours ? `${course.name} line` : null,
            onmouseenter: () => { const mv = new Chess(g.fen()).move(b.san); board.arrows([{ from: mv.from, to: mv.to, kind: 'book' }]); },
            onmouseleave: () => board.arrows(hint ? [{ from: hint.from, to: hint.to, kind: 'hint' }] : []),
          }, h('span', { class: 'san' }, b.san), b.name && h('span', { class: 'bm-name' }, b.name)))));
      } else if (bm.length) {
        bookBox.append(h('p', { class: 'muted small' }, `${bm.length} book move${bm.length > 1 ? 's' : ''} here.`));
      }
    }
    if (hint && view === null) bookBox.append(h('p', { class: 'small' }, h('strong', null, 'Hint '), h('span', { class: 'san' }, hint.san), hint.why ? ` (${hint.why})` : ''));

    list.innerHTML = '';
    list.append(moveList(sans, view ?? sans.length, i => { view = i >= sans.length ? null : i; sync(false); }));

    actions.innerHTML = '';
    actions.append(
      h('button', { type: 'button', class: 'btn', onclick: () => newGame(user) }, 'New game'),
      h('button', { type: 'button', class: 'btn btn-ghost', disabled: !sans.length, onclick: takeback }, 'Take back'),
      h('button', { type: 'button', class: 'btn btn-ghost', disabled: !!over || g.turn() !== user || thinking || view !== null, onclick: getHint }, 'Hint'));
    for (const b of sideSeg.children) { const on = b.textContent === sideName(user); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  }

  function newGame(side) {
    token = {};
    user = side;
    settings.side = side; saveSettings();
    g = new Chess();
    view = null; thinking = false; hint = null;
    board.setOrientation(user);
    sync(false);
    maybeComputer();
  }

  function takeback() {
    token = {};
    thinking = false;
    hint = null;
    view = null;
    g.undo();
    while (g.history().length && g.turn() !== user) g.undo();
    sync(false);
    maybeComputer();
  }

  async function getHint() {
    const own = course ? bookMoves(g.fen(), course) : [];
    const bm = own.length ? own : bookMoves(g.fen());
    const t = token;
    if (bm.length) {
      const mv = new Chess(g.fen()).move(bm[0].san);
      hint = { from: mv.from, to: mv.to, san: mv.san, why: 'book' };
      return sync(false);
    }
    thinking = true; paint();
    const r = await think({ start: START, moves: g.history(), level: 3, ms: 1000 });
    if (t !== token) return;
    thinking = false;
    if (r.move) {
      const mv = new Chess(g.fen()).move(r.move);
      hint = { from: mv.from, to: mv.to, san: mv.san, why: 'engine' };
    }
    sync(false);
  }

  function userMove(m) {
    let mv;
    try { mv = g.move(m); } catch { return false; }
    hint = null;
    sync(true);
    maybeComputer();
    return !!mv;
  }

  async function maybeComputer() {
    if (result() || g.turn() === user) return;
    const t = token;
    thinking = true;
    paint();
    const fen = g.fen();
    const book = pickBook(fen, course);
    const wait = new Promise(r => setTimeout(r, book ? 450 : 200));
    let move = book;
    if (!book) {
      const r = await think({ start: START, moves: g.history(), level: settings.level });
      move = r.move;
    }
    await wait;
    if (t !== token || !move) return;
    thinking = false;
    g.move(move);
    if (view !== null) view = null;
    sync(true);
  }

  mode = {
    nav: d => {
      const n = g.history().length;
      const v = Math.max(0, Math.min((view ?? n) + d, n));
      view = v >= n ? null : v;
      sync(Math.abs(d) === 1);
    },
    movable: col => view === null && !thinking && !result() && col === user && g.turn() === user,
    dests: sq => destsAt(g.fen(), sq),
    onMove: m => userMove(m),
  };

  show(
    h('h1', null, 'Play the computer'),
    h('div', { class: 'setup' },
      h('div', { class: 'field' }, h('span', null, 'You play'), sideSeg),
      h('label', { class: 'field' }, h('span', null, 'Strength'), levelSel),
      h('label', { class: 'field' }, h('span', null, 'Its opening'), bookSel)),
    status, opening, bookBox,
    h('label', { class: 'check' }, showBook, ' Show book moves'),
    list, actions,
    h('p', { class: 'muted small' }, 'The computer plays book moves while the position is in the book, from the opening you chose or from any opening. Out of book it searches for itself. The strongest level thinks for about two seconds.'),
  );
  sync(false);
  maybeComputer();
}

// ===========================================================================
// ROUTES
// ===========================================================================
function route() {
  const [, what, id, a, b] = (location.hash || '#/').split('/');
  const c = COURSES.find(x => x.id === id);
  if (what === 'learn' && c) {
    const li = Math.min(+a || 0, c.lines.length - 1);
    return learn(c, li, +b || 0);
  }
  if (what === 'drill' && c) {
    const li = a === undefined || a === '' ? null : Math.min(+a || 0, c.lines.length - 1);
    return drill(c, li);
  }
  if (what === 'play') { const o = playOpts; playOpts = null; return play(o); }
  return library();
}
addEventListener('hashchange', () => { route(); panel.focus({ preventScroll: true }); });
route();
