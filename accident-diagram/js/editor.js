// 図の編集面：選択・移動・回転・拡大縮小・線の点の調整・取り消し・ズーム
import { cloneDoc, frameRect, isGround, isPath, makeArrow, makeDim, makeLine, makeRoad, nextId, pageSize, sameScaleBase } from './model.js';
import { PARTS } from './parts.js';
import { bounds, dimText, renderBackground, renderObjects, renderPage } from './render.js';
import { dist, el } from './svg.js';

const UNDO_MAX = 100;
const rad = (d) => (d * Math.PI) / 180;
const turn = ([x, y], deg) => [x * Math.cos(rad(deg)) - y * Math.sin(rad(deg)), x * Math.sin(rad(deg)) + y * Math.cos(rad(deg))];
const TOOLS = { road: makeRoad, line: makeLine, arrow: makeArrow, dim: makeDim };
const PX_PER_UNIT = 96 / 254; // 100%表示で実寸

export function moveObject(o, dx, dy, all) {
  if (isPath(o)) o.points = o.points.map(([x, y]) => [x + dx, y + dy]);
  else {
    o.x += dx;
    o.y += dy;
    // 注記だけを動かすときは、引出線の先を動かさない
    if (all && o.leader) o.leader = [o.leader[0] + dx, o.leader[1] + dy];
  }
}

export class Editor extends EventTarget {
  constructor(host, doc) {
    super();
    this.host = host;
    this.sel = new Set();
    this.zoom = 1;
    this.snap = 25;
    this.lockRoads = true;
    this.mono = false;
    this.tool = null;
    this.monoSrc = null;
    this.svg = el('svg', { tabindex: 0, role: 'application', 'aria-label': '図の編集面' });
    this.layers = Object.fromEntries(['paper', 'bg', 'objects', 'page', 'grid', 'overlay'].map((k) => [k, el('g')]));
    this.layers.grid.setAttribute('pointer-events', 'none');
    this.layers.page.setAttribute('pointer-events', 'none');
    this.svg.append(...Object.values(this.layers));
    host.append(this.svg);
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('pointermove', (e) => this.drag?.move(e));
    for (const t of ['pointerup', 'pointercancel']) this.svg.addEventListener(t, (e) => this.up(e));
    // ドラッグ用にポインターを捕まえているので、e.target ではなく座標から部品を探す
    this.svg.addEventListener('dblclick', (e) => { if (this.pick({ target: document.elementFromPoint(e.clientX, e.clientY) })) this.emit('editlabel'); });
    this.svg.addEventListener('keydown', (e) => this.key(e));
    host.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e);
    }, { passive: false });
    this.load(doc);
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  load(doc) {
    this.drag = null;
    this.doc = doc;
    this.undoStack = [];
    this.redoStack = [];
    this.lastKey = null;
    this.dirty = false;
    this.lockRoads = true;
    this.monoSrc = null;
    this.sel.clear();
    this.setTool(null);
    this.draw();
    this.fit();
    this.emit('lock');
    this.emit('change');
    this.emit('select');
  }

  // ---- 変更と取り消し ----

  // 同じ key の連続した変更（文字入力など）は、まとめて1回で取り消せる
  change(fn, key = null) {
    if (!key || key !== this.lastKey) this.push(cloneDoc(this.doc));
    this.lastKey = key;
    const { scale, background } = this.doc;
    const before = background && { ...background };
    fn(this.doc);
    if (!sameScaleBase(before, this.doc.background)) this.doc.scale = null;
    this.dirty = true;
    this.draw();
    this.emit('change');
    if (scale && !this.doc.scale && !sameScaleBase(before, this.doc.background)) this.emit('scale', 'dropped');
  }
  push(snapshot) {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() { this.step(this.undoStack, this.redoStack); }
  redo() { this.step(this.redoStack, this.undoStack); }
  step(from, to) {
    if (!from.length || this.drag) return;
    const { scale } = this.doc;
    to.push(this.doc);
    this.doc = from.pop();
    this.lastKey = null;
    this.dirty = true;
    for (const id of this.sel) if (!this.get(id)) this.sel.delete(id);
    this.draw();
    this.emit('change');
    this.emit('select');
    if (scale !== this.doc.scale) this.emit('scale', this.doc.scale ? 'restored' : 'none');
  }

  // ---- 選択 ----

  get(id) { return this.doc.objects.find((o) => o.id === id); }
  selected() { return this.doc.objects.filter((o) => this.sel.has(o.id)); }
  selectable(o) { return !(this.lockRoads && isGround(o)); }
  select(ids) {
    this.sel = new Set(ids);
    this.lastKey = null;
    this.drawOverlay();
    this.emit('select');
  }
  selectAll() { this.select(this.doc.objects.filter((o) => this.selectable(o)).map((o) => o.id)); }

  add(objects) {
    if (this.lockRoads && objects.some(isGround)) {
      this.lockRoads = false;
      this.emit('lock');
    }
    let id = nextId(this.doc);
    const list = objects.map((o) => ({ ...o, id: id++ }));
    this.change((d) => d.objects.push(...list));
    this.select(list.map((o) => o.id));
    return list;
  }
  remove() {
    if (!this.sel.size) return;
    this.change((d) => { d.objects = d.objects.filter((o) => !this.sel.has(o.id)); });
    this.select([]);
  }
  duplicate() {
    const copies = this.selected().map((o) => {
      const c = JSON.parse(JSON.stringify(o));
      moveObject(c, 50, 50, true);
      return c;
    });
    if (copies.length) this.add(copies);
  }
  order(front) {
    const s = this.selected();
    if (!s.length) return;
    this.change((d) => {
      const rest = d.objects.filter((o) => !this.sel.has(o.id));
      d.objects = front ? [...rest, ...s] : [...s, ...rest];
    });
  }

  // ---- 表示 ----

  setZoom(z, around) {
    z = Math.min(6, Math.max(0.15, z));
    const box = this.host.getBoundingClientRect();
    const [cx, cy] = around ? [around.clientX, around.clientY] : [box.left + box.width / 2, box.top + box.height / 2];
    const p = this.point({ clientX: cx, clientY: cy });
    this.zoom = z;
    this.size();
    const q = this.svg.getBoundingClientRect();
    this.host.scrollLeft += q.left + p[0] * z * PX_PER_UNIT - cx;
    this.host.scrollTop += q.top + p[1] * z * PX_PER_UNIT - cy;
    this.drawOverlay();
    this.emit('zoom');
  }
  fit() {
    const [w, h] = pageSize(this.doc);
    this.setZoom(Math.min((this.host.clientWidth - 40) / w, (this.host.clientHeight - 40) / h) / PX_PER_UNIT);
  }
  size() {
    const [w, h] = pageSize(this.doc);
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.setAttribute('width', w * this.zoom * PX_PER_UNIT);
    this.svg.setAttribute('height', h * this.zoom * PX_PER_UNIT);
  }
  draw() {
    const [w, h] = pageSize(this.doc);
    this.size();
    this.layers.paper.replaceChildren(el('rect', { width: w, height: h, fill: '#ffffff' }));
    // 背景画像は大きいので、画像が変わったときだけ要素を作り直す
    const b = this.doc.background;
    const src = b && (this.mono && this.monoSrc ? this.monoSrc : b.src);
    if (!b) this.layers.bg.replaceChildren();
    else if (this.bgSrc !== src || !this.layers.bg.firstChild) this.layers.bg.replaceChildren(renderBackground(b, src));
    else {
      const next = renderBackground(b, '');
      const img = this.layers.bg.firstChild;
      for (const a of ['x', 'y', 'width', 'height', 'opacity', 'transform']) {
        if (next.hasAttribute(a)) img.setAttribute(a, next.getAttribute(a));
        else img.removeAttribute(a);
      }
    }
    this.bgSrc = src;
    this.layers.objects.replaceChildren(...renderObjects(this.doc, { ids: true, mono: this.mono }));
    this.layers.page.replaceChildren(...renderPage(this.doc, 0.85));
    this.drawGrid();
    this.drawOverlay();
  }
  drawGrid() {
    const f = frameRect(this.doc);
    let d = '';
    if (this.snap) {
      const step = this.snap < 50 ? 50 : this.snap;
      for (let x = Math.ceil(f.x / step) * step; x < f.x + f.w; x += step) d += `M${x} ${f.y}v${f.h}`;
      for (let y = Math.ceil(f.y / step) * step; y < f.y + f.h; y += step) d += `M${f.x} ${y}h${f.w}`;
    }
    this.layers.grid.replaceChildren(el('path', { d, stroke: '#5b7db1', 'stroke-width': 1, opacity: 0.22, fill: 'none' }));
  }

  bgActive() { return !!this.doc.background && !this.doc.background.locked; }
  drawOverlay() {
    const px = 1 / (this.zoom * PX_PER_UNIT);
    const out = [];
    const line = { fill: 'none', stroke: '#0b57d0', 'stroke-width': 1.5 * px, 'pointer-events': 'none' };
    const knob = (x, y, h, opt = {}) => {
      const attrs = { 'data-h': h, fill: '#ffffff', stroke: '#0b57d0', 'stroke-width': 2 * px, class: 'handle', ...opt };
      out.push(el('circle', { cx: x, cy: y, r: 6 * px, ...attrs }));
    };
    const boxHandles = (o, stretch) => {
      const at = (x, y) => { const [a, b] = turn([x, y], o.rot); return [o.x + a, o.y + b]; };
      const [w, h] = [o.w / 2, o.h / 2];
      out.push(el('path', { d: `M${[[-w, -h], [w, -h], [w, h], [-w, h]].map((p) => at(...p).join(' ')).join('L')}Z`, ...line }));
      const top = at(0, -h);
      const knobAt = at(0, -h - 28 * px);
      out.push(el('path', { d: `M${top.join(' ')}L${knobAt.join(' ')}`, ...line }));
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1], ...(stretch ? [[0, -1], [1, 0], [0, 1], [-1, 0]] : [])]) knob(...at(x * w, y * h), `size:${x}:${y}`);
      knob(...knobAt, 'rot', { fill: '#0b57d0' });
    };
    const sel = this.selected();
    if (sel.length === 1) {
      const [o] = sel;
      if (o.type === 'part') boxHandles(o, PARTS[o.kind].stretch);
      else if (isPath(o)) {
        out.push(el('path', { d: `M${o.points.map((p) => p.join(' ')).join('L')}`, ...line, 'stroke-dasharray': `${4 * px} ${4 * px}` }));
        // 線の途中の小さな丸を引くと、曲がり角が増える
        if (o.type !== 'dim') o.points.slice(1).forEach((p, i) => knob((p[0] + o.points[i][0]) / 2, (p[1] + o.points[i][1]) / 2, `mid:${i}`, { r: 4 * px, opacity: 0.8 }));
        o.points.forEach((p, i) => knob(...p, `pt:${i}`));
      } else {
        const b = bounds(this.doc, o);
        out.push(el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, ...line }));
        if (o.leader) knob(...o.leader, 'leader');
      }
    } else for (const o of sel) {
      const b = bounds(this.doc, o);
      out.push(el('rect', { x: b.x - 6, y: b.y - 6, width: b.w + 12, height: b.h + 12, ...line }));
    }
    if (!sel.length && this.bgActive()) boxHandles(this.doc.background, false);
    if (this.marquee) out.push(el('rect', { ...this.marquee, fill: '#0b57d0', 'fill-opacity': 0.08, stroke: '#0b57d0', 'stroke-width': px }));
    this.layers.overlay.replaceChildren(...out);
  }

  // ---- マウス操作 ----

  point(e) {
    const r = this.svg.getBoundingClientRect();
    const k = this.zoom * PX_PER_UNIT;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
  }
  visibleCenter() {
    const r = this.host.getBoundingClientRect();
    const f = frameRect(this.doc);
    const [x, y] = this.point({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
    return [Math.min(f.x + f.w, Math.max(f.x, x)), Math.min(f.y + f.h, Math.max(f.y, y))].map((v) => this.grid(v));
  }
  grid(v, e) { return this.snap && !e?.altKey ? Math.round(v / this.snap) * this.snap : Math.round(v); }
  pick(e) {
    const id = e.target.closest?.('[data-id]')?.dataset.id;
    const o = id && this.get(Number(id));
    return o && this.selectable(o) ? o : null;
  }

  setTool(tool) {
    this.tool = tool;
    this.svg.classList.toggle('drawing', !!tool);
    this.emit('tool');
  }

  down(e) {
    if (e.button !== 0 || this.drag) return;
    this.svg.focus({ preventScroll: true });
    const start = this.point(e);
    const handle = e.target.dataset?.h;
    if (this.tool) this.startDraw(start, e);
    else if (handle) this.startHandle(handle, start);
    else {
      const o = this.pick(e);
      if (o) {
        if (e.shiftKey || e.ctrlKey) {
          const next = new Set(this.sel);
          if (!next.delete(o.id)) next.add(o.id);
          this.select(next);
        } else if (!this.sel.has(o.id)) this.select([o.id]);
        if (this.sel.has(o.id)) this.startMove(o, start);
      } else if (this.bgActive() && !e.shiftKey && e.target.closest('image, [data-id]')) {
        if (this.sel.size) this.select([]);
        this.startBackground(start);
      } else this.startMarquee(start, e);
    }
    if (this.drag) this.svg.setPointerCapture(e.pointerId);
  }
  up(e) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.marquee = null;
    drag.end?.(e);
    this.drawOverlay();
  }
  // ドラッグ全体を1回の変更として記録する
  edit(move, end) {
    const before = cloneDoc(this.doc);
    let moved = false;
    this.drag = {
      move: (e) => {
        moved = true;
        move(this.point(e), e);
        this.doc.scale = sameScaleBase(before.background, this.doc.background) ? before.scale : null;
        this.draw();
      },
      end: () => {
        if (moved) {
          this.push(before);
          this.lastKey = null;
          this.dirty = true;
          this.emit('change');
          this.emit('select');
          if (before.scale && !this.doc.scale) this.emit('scale', 'dropped');
        }
        end?.(moved);
      },
    };
  }

  startMove(o, start) {
    const list = this.selected().map((x) => [x, JSON.parse(JSON.stringify(x))]);
    const anchor = isPath(o) ? [...o.points[0]] : [o.x, o.y];
    this.edit((p, e) => {
      const dx = this.grid(anchor[0] + p[0] - start[0], e) - anchor[0];
      const dy = this.grid(anchor[1] + p[1] - start[1], e) - anchor[1];
      for (const [x, orig] of list) {
        Object.assign(x, JSON.parse(JSON.stringify(orig)));
        moveObject(x, dx, dy, list.length > 1);
      }
    });
  }
  startBackground(start) {
    const b = this.doc.background;
    const { x, y } = b;
    this.edit((p) => { b.x = x + p[0] - start[0]; b.y = y + p[1] - start[1]; });
  }
  startHandle(handle, start) {
    const [kind, a, b] = handle.split(':');
    const o = this.selected()[0] ?? this.doc.background;
    if (kind === 'rot') {
      this.edit((p, e) => {
        const deg = (Math.atan2(p[1] - o.y, p[0] - o.x) * 180) / Math.PI + 90;
        const step = this.snap && !e.altKey ? 5 : 1;
        o.rot = (Math.round(deg / step) * step + 360) % 360;
      });
    } else if (kind === 'size') {
      const [hx, hy] = [Number(a), Number(b)];
      const o0 = { x: o.x, y: o.y, w: o.w, h: o.h };
      const free = o.type === 'part' && PARTS[o.kind].stretch;
      this.edit((p, e) => {
        const [lx, ly] = turn([p[0] - o0.x, p[1] - o0.y], -o.rot);
        let w = hx ? Math.max(20, hx * lx + o0.w / 2) : o0.w;
        let h = hy ? Math.max(20, hy * ly + o0.h / 2) : o0.h;
        if (!free) {
          const k = Math.max(w / o0.w, h / o0.h, 30 / Math.min(o0.w, o0.h));
          [w, h] = [o0.w * k, o0.h * k];
        } else [w, h] = [hx ? Math.max(20, this.grid(w, e)) : w, hy ? Math.max(20, this.grid(h, e)) : h];
        // 反対側の角や辺を動かさない
        const [cx, cy] = turn([(hx * (w - o0.w)) / 2, (hy * (h - o0.h)) / 2], o.rot);
        Object.assign(o, { w, h, x: o0.x + cx, y: o0.y + cy });
      });
    } else if (kind === 'leader') this.edit((p, e) => { o.leader = p.map((v) => this.grid(v, e)); });
    else {
      let i = Number(a);
      let inserted = kind !== 'mid';
      this.edit((p, e) => {
        if (!inserted) { o.points.splice(++i, 0, start); inserted = true; }
        o.points[i] = p.map((v) => this.grid(v, e));
      });
    }
  }
  startMarquee(start, down) {
    const base = down.shiftKey ? [...this.sel] : [];
    if (!base.length && this.sel.size) this.select([]);
    const onRoad = !!down.target.closest('[data-id]');
    this.drag = {
      move: (e) => {
        const p = this.point(e);
        this.marquee = { x: Math.min(p[0], start[0]), y: Math.min(p[1], start[1]), width: Math.abs(p[0] - start[0]), height: Math.abs(p[1] - start[1]) };
        this.drawOverlay();
      },
      end: (e) => {
        const p = this.point(e);
        if (dist(p, start) * this.zoom * PX_PER_UNIT < 4) {
          if (onRoad) this.emit('hint', '道路は固定されています。直すときは、上の「道路を固定」を外してください。');
          return;
        }
        const [x0, y0, x1, y1] = [Math.min(p[0], start[0]), Math.min(p[1], start[1]), Math.max(p[0], start[0]), Math.max(p[1], start[1])];
        const hit = this.doc.objects.filter((o) => {
          const b = bounds(this.doc, o);
          return this.selectable(o) && b.x >= x0 && b.y >= y0 && b.x + b.w <= x1 && b.y + b.h <= y1;
        });
        this.select([...base, ...hit.map((o) => o.id)]);
      },
    };
  }
  // 線・矢印・道路：始点から終点までドラッグ。クリックだけなら既定の長さで置く
  startDraw(start, e0) {
    const make = TOOLS[this.tool];
    const a = start.map((v) => this.grid(v, e0));
    const before = cloneDoc(this.doc);
    if (this.lockRoads && isGround(make([a, a]))) { this.lockRoads = false; this.emit('lock'); }
    const o = { ...make([a, [...a]]), id: nextId(this.doc) };
    this.doc.objects.push(o);
    this.sel = new Set([o.id]);
    this.drag = {
      move: (e) => {
        let p = this.point(e);
        // Shiftで水平・垂直にそろえる
        if (e.shiftKey) p = Math.abs(p[0] - a[0]) > Math.abs(p[1] - a[1]) ? [p[0], a[1]] : [a[0], p[1]];
        o.points[1] = p.map((v) => this.grid(v, e));
        this.draw();
      },
      end: () => {
        if (dist(...o.points) < 20) o.points[1] = [a[0] + 300, a[1]];
        this.push(before);
        this.lastKey = null;
        this.dirty = true;
        this.setTool(null);
        this.draw();
        this.emit('change');
        this.emit('select');
        if (o.type === 'dim' && !dimText(this.doc, o)) this.emit('hint', '右の欄に、確認した距離を入れてください（縮尺を設定するまで、距離は計算しません）。');
      },
    };
  }

  // ---- キー操作（編集面にフォーカスがあるとき） ----

  key(e) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step && this.sel.size && !this.drag) {
      const d = e.shiftKey ? 50 : 10;
      this.change(() => { for (const o of this.selected()) moveObject(o, step[0] * d, step[1] * d, this.sel.size > 1); }, 'nudge');
    } else if (e.key === 'Delete' || e.key === 'Backspace') this.remove();
    else if (e.key === 'Escape') { if (this.tool) this.setTool(null); else this.select([]); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') this.duplicate();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') this.selectAll();
    else return;
    e.preventDefault();
  }
}
