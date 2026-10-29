// The board: squares, pieces, highlights, arrows and input (drag or click).
// It knows nothing about the rules. The page tells it what is on each square
// (`set`), which squares a piece may go to (`dests`) and gets the move back
// through `onMove`, which says whether the move was accepted. Pieces are
// matched across positions so a moved piece slides rather than reappears.
import wK from './pieces/wK.svg';
import wQ from './pieces/wQ.svg';
import wR from './pieces/wR.svg';
import wB from './pieces/wB.svg';
import wN from './pieces/wN.svg';
import wP from './pieces/wP.svg';
import bK from './pieces/bK.svg';
import bQ from './pieces/bQ.svg';
import bR from './pieces/bR.svg';
import bB from './pieces/bB.svg';
import bN from './pieces/bN.svg';
import bP from './pieces/bP.svg';

const IMG = { wK, wQ, wR, wB, wN, wP, bK, bQ, bR, bB, bN, bP };
const FILES = 'abcdefgh';
const NAMES = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };

function parse(fen) {
  const pos = new Map();
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      pos.set(FILES[f] + (8 - r), color + ch.toUpperCase());
      f++;
    }
  });
  return pos;
}

export class Board {
  constructor(el, { onMove, dests, movable } = {}) {
    this.el = el;
    this.onMove = onMove || (() => false);
    this.dests = dests || (() => []);
    this.movable = movable || (() => false);   // (color) -> may the user move it
    this.orientation = 'w';
    this.pos = new Map();
    this.pieces = [];       // { el, sq, code }
    this.marks = {};        // square -> Set of classes from the page
    this.sel = null;
    this.drag = null;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

    el.classList.add('cb');
    el.innerHTML = '';
    this.sqLayer = div('cb-squares');
    this.pcLayer = div('cb-pieces');
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'cb-arrows');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.promo = div('cb-promo');
    el.append(this.sqLayer, this.pcLayer, this.svg, this.promo);
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const s = div('sq');
      this.sqLayer.append(s);
      this.squares[i] = s;
    }
    this.layout();
    el.addEventListener('pointerdown', e => this.down(e));
    el.addEventListener('pointermove', e => this.move(e));
    el.addEventListener('pointerup', e => this.up(e));
    el.addEventListener('pointercancel', () => this.cancelDrag());
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---- geometry ----------------------------------------------------------
  colRow(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1];
    return this.orientation === 'w' ? [f, 8 - r] : [7 - f, r - 1];
  }
  sqAt(col, row) {
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return this.orientation === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
  }
  sqFromEvent(e) {
    const b = this.el.getBoundingClientRect();
    return this.sqAt(Math.floor((e.clientX - b.left) / b.width * 8), Math.floor((e.clientY - b.top) / b.height * 8));
  }

  layout() {
    // squares are laid out in display order; give each its algebraic name
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const s = this.squares[row * 8 + col];
      const sq = this.sqAt(col, row);
      s.dataset.sq = sq;
      s.className = 'sq ' + ((FILES.indexOf(sq[0]) + +sq[1]) % 2 ? 'light' : 'dark');
      s.innerHTML = '';
      if (col === 0) s.append(span('co co-r', sq[1]));
      if (row === 7) s.append(span('co co-f', sq[0]));
      this.sqEl = this.sqEl || {};
      this.sqEl[sq] = s;
    }
    for (const p of this.pieces) this.place(p.el, p.sq);
    this.paint();
    this.drawArrows();
  }

  setOrientation(c) {
    if (c === this.orientation) return;
    this.orientation = c;
    this.layout();
  }

  place(el, sq) {
    const [c, r] = this.colRow(sq);
    el.style.transform = `translate(${c * 100}%, ${r * 100}%)`;
  }

  // ---- position ----------------------------------------------------------
  set(fen, { animate = true } = {}) {
    this.closePromo();
    this.cancelDrag();
    const next = parse(fen);
    const old = this.pieces;
    const used = new Set();
    const keep = [];
    const todo = [];
    for (const [sq, code] of next) {
      const p = old.find(o => !used.has(o) && o.sq === sq && o.code === code);
      if (p) { used.add(p); keep.push(p); } else todo.push([sq, code]);
    }
    const anim = animate && !this.reduce;
    for (const [sq, code] of todo) {
      // the nearest piece of the same kind that has left its square slides here
      let best = null, bd = 99;
      for (const o of old) {
        if (used.has(o) || o.code !== code || next.get(o.sq) === code) continue;
        const [c1, r1] = this.colRow(o.sq), [c2, r2] = this.colRow(sq);
        const d = Math.hypot(c1 - c2, r1 - r2);
        if (d < bd) { bd = d; best = o; }
      }
      if (best) {
        used.add(best);
        best.el.classList.toggle('anim', anim);
        best.el.style.zIndex = 2;
        best.sq = sq;
        this.place(best.el, sq);
        keep.push(best);
      } else {
        const el = document.createElement('img');
        el.className = 'pc';
        el.src = IMG[code];
        el.alt = '';
        el.draggable = false;
        this.place(el, sq);
        this.pcLayer.append(el);
        if (anim) { el.classList.add('fade-in'); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('fade-in'))); }
        keep.push({ el, sq, code });
      }
    }
    for (const o of old) if (!used.has(o)) {
      if (anim) { o.el.classList.add('gone'); setTimeout(() => o.el.remove(), 200); }
      else o.el.remove();
    }
    this.pieces = keep;
    setTimeout(() => keep.forEach(p => { p.el.style.zIndex = ''; }), 220);
    this.pos = next;
    this.select(null);
    this.label();
  }

  // a screen reader gets the position as text
  label() {
    const list = [...this.pos].map(([sq, c]) => `${c[0] === 'w' ? 'white' : 'black'} ${NAMES[c[1]]} ${sq}`);
    this.el.setAttribute('aria-label', 'Chess board. ' + list.join(', '));
  }

  // ---- highlights --------------------------------------------------------
  // marks: { e4: ['last'], g1: ['hint'] } replaces the page's marks
  mark(marks) { this.marks = marks || {}; this.paint(); }

  paint() {
    if (!this.sqEl) return;
    const dests = this.sel ? this.dests(this.sel) : [];
    for (const [sq, s] of Object.entries(this.sqEl)) {
      s.classList.remove('last', 'check', 'hint', 'good', 'bad', 'sel', 'dest', 'cap', 'from');
      for (const c of this.marks[sq] || []) s.classList.add(c);
    }
    if (this.sel) this.sqEl[this.sel].classList.add('sel');
    for (const d of dests) {
      const s = this.sqEl[d];
      if (!s) continue;
      s.classList.add('dest');
      if (this.pos.has(d)) s.classList.add('cap');
    }
  }

  flash(sq, cls = 'bad') {
    const s = this.sqEl[sq];
    if (!s) return;
    s.classList.remove('flash-' + cls);
    void s.offsetWidth;
    s.classList.add('flash-' + cls);
    setTimeout(() => s.classList.remove('flash-' + cls), 700);
  }

  // arrows: [{ from, to, kind }] where kind is a class (book, hint, best)
  arrows(list) { this.arrowList = list || []; this.drawArrows(); }

  drawArrows() {
    const list = this.arrowList || [];
    this.svg.innerHTML = `<defs>${['book', 'hint', 'best'].map(k =>
      `<marker id="ah-${k}" class="ah ah-${k}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>`).join('')}</defs>`;
    for (const a of list) {
      const [x1, y1] = this.colRow(a.from), [x2, y2] = this.colRow(a.to);
      const ax = x1 + 0.5, ay = y1 + 0.5, bx = x2 + 0.5, by = y2 + 0.5;
      const len = Math.hypot(bx - ax, by - ay);
      const ex = bx - (bx - ax) / len * 0.32, ey = by - (by - ay) / len * 0.32;
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      l.setAttribute('x1', ax); l.setAttribute('y1', ay);
      l.setAttribute('x2', ex); l.setAttribute('y2', ey);
      l.setAttribute('class', 'arrow arrow-' + (a.kind || 'book'));
      l.setAttribute('marker-end', `url(#ah-${a.kind || 'book'})`);
      this.svg.append(l);
    }
  }

  // ---- input -------------------------------------------------------------
  select(sq) { this.sel = sq; this.paint(); }

  pieceEl(sq) { return this.pieces.find(p => p.sq === sq)?.el; }

  down(e) {
    if (e.button !== 0) return;
    if (this.promoOpen) { this.closePromo(); return; }
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    const code = this.pos.get(sq);
    if (this.sel && this.sel !== sq && this.dests(this.sel).includes(sq)) {
      e.preventDefault();
      this.tryMove(this.sel, sq);
      return;
    }
    if (code && this.movable(code[0])) {
      e.preventDefault();
      const again = this.sel === sq;
      this.select(sq);
      const b = this.el.getBoundingClientRect();
      this.drag = { from: sq, x: e.clientX, y: e.clientY, b, el: this.pieceEl(sq), moved: false, again };
      this.el.setPointerCapture(e.pointerId);
      return;
    }
    this.select(null);
  }

  move(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const size = d.b.width / 8;
    d.el.classList.remove('anim');
    d.el.classList.add('dragging');
    d.el.style.transform = `translate(${e.clientX - d.b.left - size / 2}px, ${e.clientY - d.b.top - size / 2}px)`;
    const over = this.sqFromEvent(e);
    if (over !== d.over) {
      if (d.over) this.sqEl[d.over]?.classList.remove('over');
      if (over && this.dests(d.from).includes(over)) this.sqEl[over].classList.add('over');
      d.over = over;
    }
  }

  up(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.over) this.sqEl[d.over]?.classList.remove('over');
    d.el?.classList.remove('dragging');
    const to = this.sqFromEvent(e);
    if (d.moved) {
      if (to && to !== d.from && this.dests(d.from).includes(to)) {
        d.el.style.transform = `translate(${this.colRow(to)[0] * 100}%, ${this.colRow(to)[1] * 100}%)`;
        this.tryMove(d.from, to, true);
      } else {
        d.el.classList.add('anim');
        this.place(d.el, d.from);
        if (to !== d.from) this.select(null);
      }
    } else if (d.again) {
      this.select(null);     // a second click on the selected piece puts it down
    }
  }

  cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.el?.classList.remove('dragging');
    if (d.el) this.place(d.el, d.from);
  }

  async tryMove(from, to, dropped) {
    const code = this.pos.get(from);
    let promotion;
    if (code?.[1] === 'P' && (to[1] === '8' || to[1] === '1')) {
      promotion = await this.askPromotion(to, code[0]);
      if (!promotion) { this.snapBack(from); return; }
    }
    this.select(null);
    const ok = await this.onMove({ from, to, promotion });
    if (!ok) this.snapBack(from, dropped);
  }

  snapBack(from) {
    const el = this.pieceEl(from);
    if (!el) return;
    el.classList.toggle('anim', !this.reduce);
    this.place(el, from);
  }

  askPromotion(to, color) {
    return new Promise(resolve => {
      const [col, row] = this.colRow(to);
      const down = row === 0;
      this.promo.innerHTML = '';
      this.promo.style.left = `${col * 12.5}%`;
      this.promo.style.top = down ? '0' : 'auto';
      this.promo.style.bottom = down ? 'auto' : '0';
      for (const p of ['q', 'n', 'r', 'b']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('aria-label', 'Promote to ' + NAMES[p.toUpperCase()]);
        b.innerHTML = `<img src="${IMG[color + p.toUpperCase()]}" alt="">`;
        b.onclick = ev => { ev.stopPropagation(); this.closePromo(p); };
        b.onpointerdown = ev => ev.stopPropagation();
        this.promo.append(b);
      }
      this.promoOpen = resolve;
      this.promo.onkeydown = ev => { if (ev.key === 'Escape') this.closePromo(); };
      this.promo.classList.add('open');
      this.promo.querySelector('button').focus();
      this.el.classList.add('promoting');
    });
  }

  // closes the picker with the chosen piece, or null (cancelled)
  closePromo(choice = null) {
    if (!this.promoOpen) return;
    const r = this.promoOpen;
    this.promoOpen = null;
    this.promo.classList.remove('open');
    this.el.classList.remove('promoting');
    r(choice);
  }
}

function div(cls) { const d = document.createElement('div'); d.className = cls; return d; }
function span(cls, t) { const s = document.createElement('span'); s.className = cls; s.textContent = t; return s; }
