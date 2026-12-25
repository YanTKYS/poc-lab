// 図面の表示とマウス操作。図面の座標は mm。データの変更は edit（drag中）と commit（確定）を通す。
import { canvasOf, findPhoto, findPin, movePin, newShape, photosAt, placePhoto, scaleBackground, setDirection } from '../src/model.js';
import { damageNote, layoutSheet, layoutPins, legendBox, textBox, vec } from '../src/layout.js';
import { svgBody, FONT } from '../src/svg.js';

const DRAG_MIN = 4; // これより短いドラッグは、方向を指定していないとみなす（mm）
const deg = (x, y) => (Math.atan2(x, -y) * 180) / Math.PI;
const snap = (a, e) => (e.shiftKey ? Math.round(a / 15) * 15 : Math.round(a));

function distToLine(p, a) {
  const dx = a.x2 - a.x1;
  const dy = a.y2 - a.y1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x1) * dx + (p.y - a.y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x1 - t * dx, p.y - a.y1 - t * dy);
}

export function createEditor(svg, store, { begin, edit, commit, select, placed, setMode }) {
  let view = null; // 表示範囲 { x, y, w, h }
  let layout = { prims: [] };
  let drag = null;
  svg.setAttribute('font-family', FONT);

  const sheet = () => store.project.sheets.find((s) => s.id === store.sheetId);
  const mm = (px) => (px * view.w) / (svg.clientWidth || 1);

  function point(e) {
    const m = svg.getScreenCTM().inverse();
    return { x: e.clientX * m.a + m.e, y: e.clientY * m.d + m.f };
  }

  function fitView() {
    const c = canvasOf(sheet());
    const ratio = (svg.clientWidth || 4) / (svg.clientHeight || 3);
    const pad = 4;
    const w = Math.max(c.w + pad * 2, (c.h + pad * 2) * ratio);
    view = { x: c.w / 2 - w / 2, y: c.h / 2 - w / ratio / 2, w, h: w / ratio };
    render();
  }
  function zoom(k, at) {
    const c = canvasOf(sheet());
    const w = Math.min(c.w * 3, Math.max(c.w / 12, view.w / k));
    const r = w / view.w;
    const p = at ?? { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    view = { x: p.x - (p.x - view.x) * r, y: p.y - (p.y - view.y) * r, w, h: view.h * r };
    render();
  }
  function reveal(pin) {
    const m = view.w * 0.05;
    if (pin.x > view.x + m && pin.x < view.x + view.w - m && pin.y > view.y + m && pin.y < view.y + view.h - m) return;
    view.x = pin.x - view.w / 2;
    view.y = pin.y - view.h / 2;
    render();
  }

  // ---- つまみ ----
  function handles() {
    const s = sheet();
    const sel = store.sel;
    if (!sel || store.mode.type !== 'select') return [];
    if (sel.type === 'pin') {
      const pin = findPin(store.project, sel.id);
      if (!pin || pin.sheetId !== s.id) return [];
      const q = layoutPins(store.project, s).find((o) => o.pin === pin);
      return q.dirs.map((d) => {
        const v = vec(d.angle);
        const own = d.photos.filter((f) => f.id === sel.photoId);
        return { x: pin.x + v.x * d.len, y: pin.y + v.y * d.len, act: 'direction', ids: (own.length ? own : d.photos).map((f) => f.id), title: '撮影方向と矢印の長さ' };
      });
    }
    if (sel.type === 'shape') {
      const o = s.shapes.find((h) => h.id === sel.id);
      if (!o || o.type === 'text') return [];
      const c = [[0, 0], [1, 0], [1, 1], [0, 1]].filter(([a, b]) => o.type !== 'line' || a === b);
      return c.map(([a, b]) => ({ x: o.x + o.w * a, y: o.y + o.h * b, act: 'resize', a, b, title: '大きさ' }));
    }
    if (sel.type === 'north') {
      const v = vec(s.north.angle);
      return [{ x: s.north.x + v.x * 13.5, y: s.north.y + v.y * 13.5, act: 'north', title: '方位の向き' }];
    }
    if (sel.type === 'background' && s.background && !s.background.locked) {
      const b = s.background;
      return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, c]) => ({ x: b.x + b.w * a, y: b.y + b.h * c, act: 'scale', title: '背景の大きさ' }));
    }
    return [];
  }

  function selectionBox() {
    const s = sheet();
    const sel = store.sel;
    if (!sel) return null;
    if (sel.type === 'pin') return layoutPins(store.project, s).find((q) => q.pin.id === sel.id)?.box;
    if (sel.type === 'shape') {
      const o = s.shapes.find((h) => h.id === sel.id);
      if (!o) return null;
      if (o.type === 'text') return { x: o.x, y: o.y, ...textBox(o.text, o.size) };
      return { x: Math.min(o.x, o.x + o.w), y: Math.min(o.y, o.y + o.h), w: Math.abs(o.w), h: Math.abs(o.h) };
    }
    if (sel.type === 'legend' && s.legend.visible) return legendBox(store.project, s);
    if (sel.type === 'north' && s.north.visible) return { x: s.north.x - 8, y: s.north.y - 8, w: 16, h: 16 };
    if (sel.type === 'background') return s.background;
    return null;
  }

  function render() {
    if (!view) return;
    const s = sheet();
    layout = layoutSheet(store.project, s);
    const n = (v) => v.toFixed(3);
    svg.setAttribute('viewBox', `${n(view.x)} ${n(view.y)} ${n(view.w)} ${n(view.h)}`);
    const px = mm(1);
    let over = '';
    const b = selectionBox();
    if (b) over += `<rect class="sel" x="${n(b.x - px * 4)}" y="${n(b.y - px * 4)}" width="${n(b.w + px * 8)}" height="${n(b.h + px * 8)}" stroke-width="${n(px * 1.5)}" stroke-dasharray="${n(px * 5)} ${n(px * 3)}"/>`;
    for (const h of handles()) over += `<circle class="handle" cx="${n(h.x)}" cy="${n(h.y)}" r="${n(px * 7)}" stroke-width="${n(px * 2)}"><title>${h.title}</title></circle>`;
    // 文字は svg.js・layout.js の中ですべてエスケープ済み
    const bg = s.background && !s.background.locked ? '' : ' clip-path="url(#sheet-clip)"';
    svg.innerHTML = `<defs><clipPath id="sheet-clip"><rect width="${layout.w}" height="${layout.h}"/></clipPath></defs><rect width="${layout.w}" height="${layout.h}" fill="#fff"/><g${bg}>${svgBody(layout, (id) => store.images.get(id).url)}</g>${over}`;
    svg.dataset.mode = store.mode.type;
  }

  // ---- どこを押したか ----
  function hit(p) {
    const tol = mm(7);
    const s = sheet();
    for (const h of handles()) if (Math.hypot(h.x - p.x, h.y - p.y) < mm(11)) return { handle: h };
    const inside = (q, m = 0) => p.x > q.x - m && p.x < q.x + q.w + m && p.y > q.y - m && p.y < q.y + q.h + m;
    const cur = selectionBox();
    const list = [...layout.prims].reverse().filter((q) => q.ref && q.k !== 'image');
    // 番号札を線より優先してつかむ
    for (const q of [...list.filter((o) => o.k === 'badge' && o.ref.type === 'pin'), ...list]) {
      if (q.k === 'line') { if (distToLine(p, q) < tol) return { ref: q.ref }; continue; }
      if (!inside(q, q.k === 'badge' || q.ref.part === 'dot' ? mm(2) : tol / 2)) continue;
      if (q.fill || q.k === 'text') return { ref: q.ref };
      if (q.k === 'ellipse') {
        const r = Math.hypot((p.x - q.x - q.w / 2) / (q.w / 2 || 1), (p.y - q.y - q.h / 2) / (q.h / 2 || 1));
        if (Math.abs(r - 1) * Math.min(q.w, q.h) / 2 < tol) return { ref: q.ref };
      } else if (Math.min(p.x - q.x, q.x + q.w - p.x, p.y - q.y, q.y + q.h - p.y) < tol) return { ref: q.ref };
    }
    if (cur && store.sel.type === 'shape' && inside(cur)) return { ref: store.sel };
    if (s.background && !s.background.locked && inside(s.background)) return { ref: { type: 'background' } };
    return {};
  }

  // ---- 操作 ----
  function down(e) {
    if (e.button === 1 || (e.button === 0 && store.mode.type === 'pan')) return start(e, { act: 'pan' });
    if (e.button !== 0) return undefined;
    const p = point(e);
    const s = sheet();
    const m = store.mode;
    if (m.type === 'place') {
      const q = layoutPins(store.project, s).find((o) => o.photos.some((f) => f.id !== m.photoId)
        && ((p.x > o.box.x && p.x < o.box.x + o.box.w && p.y > o.box.y && p.y < o.box.y + o.box.h) || Math.hypot(p.x - o.pin.x, p.y - o.pin.y) < 2));
      begin();
      edit((pr) => placePhoto(pr, m.photoId, q ? { pinId: q.pin.id } : { sheetId: s.id, x: p.x, y: p.y }));
      return start(e, { act: 'direction', ids: [m.photoId], placing: true, p });
    }
    if (m.type === 'draw') {
      begin();
      const shape = newShape(m.shape, p.x, p.y, 0, 0);
      if (m.arrow) shape.arrow = true;
      edit(() => sheet().shapes.push(shape));
      return start(e, { act: 'resize', a: 1, b: 1, id: shape.id, drawing: true, p });
    }
    const h = hit(p);
    if (h.handle) {
      begin();
      return start(e, { ...h.handle, p, id: store.sel.id, bg: s.background && { ...s.background } });
    }
    if (!h.ref) return start(e, { act: 'pan', click: true });
    const sel = { type: h.ref.type, id: h.ref.id };
    if (sel.type === 'pin') {
      const keep = store.sel?.type === 'pin' && store.sel.id === sel.id ? store.sel.photoId : null;
      sel.photoId = h.ref.photoId ?? keep ?? photosAt(store.project, sel.id)[0].id;
    }
    select(sel, 'diagram');
    begin();
    const target = { pin: () => findPin(store.project, sel.id), shape: () => sheet().shapes.find((o) => o.id === sel.id), north: () => sheet().north, legend: () => sheet().legend, background: () => sheet().background }[sel.type];
    const o = target();
    const part = h.ref.part;
    const from = { x: o.x, y: o.y };
    if (part === 'label') {
      const q = layoutPins(store.project, s).find((r) => r.pin.id === sel.id);
      Object.assign(from, { dx: q.cx - o.x, dy: q.cy - o.y });
    }
    if (part === 'note') Object.assign(from, { nx: damageNote(o).x - Math.min(o.x, o.x + o.w), ny: damageNote(o).y - Math.min(o.y, o.y + o.h) });
    return start(e, { act: 'move', type: sel.type, part, target, from, p });
  }

  function start(e, d) {
    e.preventDefault();
    document.activeElement?.blur?.();
    svg.setPointerCapture(e.pointerId);
    drag = { ...d, sx: e.clientX, sy: e.clientY, view: { ...view }, moved: false };
    render();
  }

  function move(e) {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
    drag.moved = true;
    if (drag.act === 'pan') {
      const k = view.w / (svg.clientWidth || 1);
      view.x = drag.view.x - (e.clientX - drag.sx) * k;
      view.y = drag.view.y - (e.clientY - drag.sy) * k;
      render();
      return;
    }
    const p = point(e);
    const c = canvasOf(sheet());
    const dx = drag.p.x;
    const dy = drag.p.y;
    edit((pr) => {
      if (drag.act === 'direction') {
        const pin = findPin(pr, findPhoto(pr, drag.ids[0]).pinId);
        const vx = p.x - pin.x;
        const vy = p.y - pin.y;
        const len = Math.hypot(vx, vy);
        if (len >= DRAG_MIN) for (const id of drag.ids) setDirection(findPhoto(pr, id), snap(deg(vx, vy), e), len);
      } else if (drag.act === 'resize') {
        const o = sheet().shapes.find((h) => h.id === drag.id);
        const q = { x: Math.max(0, Math.min(c.w, p.x)), y: Math.max(0, Math.min(c.h, p.y)) };
        if (drag.a) o.w = q.x - o.x; else { o.w += o.x - q.x; o.x = q.x; }
        if (drag.b) o.h = q.y - o.y; else { o.h += o.y - q.y; o.y = q.y; }
        if (o.type === 'line' && e.shiftKey) { if (Math.abs(o.w) > Math.abs(o.h)) o.h = 0; else o.w = 0; }
        for (const k of ['x', 'y', 'w', 'h']) o[k] = Math.round(o[k] * 100) / 100;
      } else if (drag.act === 'north') {
        const n = sheet().north;
        n.angle = ((snap(deg(p.x - n.x, p.y - n.y), e) % 360) + 360) % 360;
      } else if (drag.act === 'scale') {
        const b = sheet().background;
        const cx = drag.bg.x + drag.bg.w / 2;
        const cy = drag.bg.y + drag.bg.h / 2;
        const k = Math.hypot(p.x - cx, p.y - cy) / (Math.hypot(drag.p.x - cx, drag.p.y - cy) || 1);
        Object.assign(b, drag.bg);
        const full = b.w / Math.min(c.w, (c.h * b.w) / b.h);
        scaleBackground(sheet(), full * k);
      } else {
        const o = drag.target();
        const mx = p.x - dx;
        const my = p.y - dy;
        const r = (v) => Math.round(v * 100) / 100;
        if (drag.part === 'label') o.label = { dx: r(drag.from.dx + mx), dy: r(drag.from.dy + my) };
        else if (drag.part === 'note') { o.nx = r(drag.from.nx + mx); o.ny = r(drag.from.ny + my); }
        else if (drag.type === 'pin') movePin(pr, o.id, drag.from.x + mx, drag.from.y + my);
        else if (drag.type === 'background') { o.x = r(drag.from.x + mx); o.y = r(drag.from.y + my); }
        else { o.x = r(Math.max(-5, Math.min(c.w - 2, drag.from.x + mx))); o.y = r(Math.max(-5, Math.min(c.h - 2, drag.from.y + my))); }
      }
    });
  }

  function up() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.act === 'pan') { if (d.click && !d.moved) select(null, 'diagram'); return; }
    if (d.drawing) {
      const o = sheet().shapes.find((h) => h.id === d.id);
      // 押しただけのときは、標準の大きさで置く
      if (o.type !== 'text' && Math.hypot(o.w, o.h) < 2) {
        if (o.type === 'line') o.w = 30;
        else { Object.assign(o, { x: o.x - 10, y: o.y - 6, w: 20, h: 12 }); }
      }
      if (o.type === 'text') { o.w = 0; o.h = 0; o.x = d.p.x; o.y = d.p.y; }
      commit('図形の追加');
      setMode({ type: 'select' });
      select({ type: 'shape', id: o.id }, 'new');
      return;
    }
    commit(d.placing ? '撮影位置の指定' : '図面の編集');
    if (d.placing) placed(d.ids[0]);
  }

  svg.addEventListener('pointerdown', down);
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); if (view) zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, point(e)); }, { passive: false });
  new ResizeObserver(() => { if (svg.clientWidth) { if (!view) fitView(); else { view.h = (view.w * svg.clientHeight) / svg.clientWidth; render(); } } }).observe(svg);

  return { render, fitView, zoom, reveal, dragging: () => drag !== null, view: () => view };
}
