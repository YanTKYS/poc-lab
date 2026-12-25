// 配置図の編集画面。部品の選択・移動・大きさ変更・履歴を扱う。
import { anchorBox, axesOf, overlaps, parseRange, rangeToRef, round } from '../src/grid.js';
import { FONT, backgroundSvg, docSize, objectSvg } from '../src/svg.js';
import { expandToMerges, partFromRange } from '../src/cells.js';
import { newId } from '../src/import.js';

const $ = (id) => document.getElementById(id);
const MM = 25.4 / 96;
const HISTORY = 200;

export const PALETTE = [
  ['机', { shape: 'rect', w: 100, h: 60, fill: '#fff2cc' }],
  ['椅子', { shape: 'ellipse', w: 30, h: 30, fill: '#a9d18e', text: '' }],
  ['PC', { shape: 'roundRect', w: 50, h: 20, fill: '#9dc3e6', size: 11 }],
  ['プリンタ', { shape: 'roundRect', w: 80, h: 60, fill: '#d9d9d9' }],
  ['棚', { shape: 'rect', w: 40, h: 120, fill: '#c6a678', vertical: true }],
  ['四角', { shape: 'rect', w: 80, h: 60, fill: '#ffffff', text: '' }],
  ['文字', { shape: 'rect', w: 120, h: 30, fill: null, stroke: null, size: 14 }],
];

export function createEditor({ onChange, onMessage, rangeProblem }) {
  const svg = $('canvas');
  const box = $('canvas-box');
  let doc = null;
  let axes = null;
  let selected = new Set();
  let past = [];
  let future = [];
  let backKey = null;
  let added = 0;
  const zoom = () => Number($('zoom').value);

  // ---- 履歴 ----
  const snapshot = () => ({ objects: doc.objects, taken: doc.taken });
  // tag が同じ変更を続けたとき（文字の入力や矢印キー）は、1回分にまとめる
  let lastTag = null;
  function commit(next, tag = null) {
    if (!tag || tag !== lastTag) past.push(snapshot());
    if (past.length > HISTORY) past.shift();
    lastTag = tag;
    future = [];
    doc = { ...doc, ...next };
    changed();
  }
  function changed() {
    const ids = new Set(doc.objects.map((o) => o.id));
    selected = new Set([...selected].filter((id) => ids.has(id)));
    render();
    onChange(doc);
  }
  function travel(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    lastTag = null;
    doc = { ...doc, ...from.pop() };
    changed();
  }
  const update = (ids, fn, tag) => commit({ objects: doc.objects.map((o) => (ids.has(o.id) ? { ...o, ...fn(o) } : o)) }, tag);

  // ---- 描画 ----
  function render() {
    const { w, h } = docSize(doc);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', w * zoom());
    svg.setAttribute('height', h * zoom());
    svg.setAttribute('font-family', FONT);
    const key = doc.taken.join();
    if (key !== backKey) { $('layer-back').innerHTML = backgroundSvg(doc); backKey = key; }
    $('layer-objects').innerHTML = doc.objects.map((o) => objectSvg(o, doc.images)).join('');
    for (const o of doc.objects) if (!free(o)) node(o.id)?.setAttribute('data-locked', '');
    renderSelection();
  }
  const node = (id) => $('layer-objects').querySelector(`[data-id="${CSS.escape(id)}"]`);
  const chosen = () => doc.objects.filter((o) => selected.has(o.id));
  const turn = (o) => (o.rot ? ` transform="rotate(${o.rot} ${o.x + o.w / 2} ${o.y + o.h / 2})"` : '');

  function renderSelection(extra = '') {
    const list = chosen();
    let out = list.map((o) => `<rect class="sel" x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}"${turn(o)}/>`).join('');
    if (list.length === 1) {
      const [o] = list;
      const s = 8 / zoom();
      const cursor = (hx, hy) => (hx && hy ? (hx === hy ? 'nwse' : 'nesw') : hx ? 'ew' : 'ns');
      const spots = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].filter(([hx, hy]) => (hx === 0 ? o.w * zoom() > 30 : true) && (hy === 0 ? o.h * zoom() > 30 : true));
      out += `<g${turn(o)}>${spots.map(([hx, hy]) => `<rect class="handle" data-handle="${hx},${hy}" style="cursor:${cursor(hx, hy)}-resize" x="${o.x + (o.w * (hx + 1)) / 2 - s / 2}" y="${o.y + (o.h * (hy + 1)) / 2 - s / 2}" width="${s}" height="${s}"/>`).join('')}</g>`;
    }
    $('layer-ui').innerHTML = out + extra;
    renderProps(list);
  }

  function renderProps(list) {
    const one = list.length === 1 ? list[0] : null;
    $('selection-note').textContent = !list.length ? '部品を押すと選べます。Shiftを押しながらで追加、何もない所からのドラッグで範囲選択です。'
      : one ? [one.title || one.text.split('\n')[0] || '名称なし', one.src?.type === 'cells' ? '（セルの部品）' : one.src ? '（Excelの図形）' : '', one.approx ? '四角で代用表示中' : ''].join('')
        : `${list.length}個を選んでいます`;
    $('props').hidden = !list.length;
    const set = (id, value, disabled) => {
      const el = $(id);
      el.disabled = disabled;
      if (document.activeElement !== el) el[el.type === 'checkbox' ? 'checked' : 'value'] = value;
    };
    const plain = (o) => o.shape !== 'image' && o.shape !== 'line';
    set('p-text', one?.text ?? '', !one || !plain(one));
    set('p-w', one ? round(one.w * MM).toFixed(1) : '', !one);
    set('p-h', one ? round(one.h * MM).toFixed(1) : '', !one);
    set('p-rot', one ? one.rot : '', !one);
    const styled = list.filter(plain);
    set('p-size', styled.length ? round((styled[0].size * 72) / 96) : '', !styled.length);
    set('p-fill', styled[0]?.fill ?? '#ffffff', !styled.length);
    set('p-nofill', styled.length > 0 && !styled[0].fill, !styled.length);
    for (const id of ['duplicate', 'remove', 'front', 'back', 'turn', 'fix']) $(id).disabled = !list.length;
    const fixed = doc.objects.filter((o) => o.fixed).length;
    $('unfix').disabled = !fixed;
    $('unfix').textContent = fixed ? `固定を解除（${fixed}）` : '固定を解除';
    $('group').disabled = list.length < 2;
    $('ungroup').disabled = !list.some((o) => o.group);
    $('undo').disabled = !past.length;
    $('redo').disabled = !future.length;
  }

  // ---- 位置 ----
  const point = (e) => {
    const r = svg.getBoundingClientRect();
    return { x: (e.clientX - r.left) / zoom(), y: (e.clientY - r.top) / zoom() };
  };
  const snapTo = (v, axis) => {
    const mode = $('snap').value;
    if (mode === 'cell') return axes[axis].start(axes[axis].nearest(v));
    return Number(mode) ? Math.round(v / Number(mode)) * Number(mode) : v;
  };
  // シートの左・上にはみ出すと、Excelに書けない
  const limit = (list, dx, dy) => {
    const boxes = list.map(anchorBox);
    return { dx: Math.max(dx, -Math.min(...boxes.map((b) => b.x))), dy: Math.max(dy, -Math.min(...boxes.map((b) => b.y))) };
  };
  const shift = (o, d) => ({ x: round(o.x + d.dx), y: round(o.y + d.dy) });

  // 動かしたセルの部品は、ほかのセルの部品より前に出す（Excelでも、図形に変わったものはセルより前に表示される）
  const isCell = (o) => o.src?.type === 'cells';
  function moveParts(ids, d, tag) {
    const objects = doc.objects.map((o) => (ids.has(o.id) ? { ...o, ...shift(o, d) } : o));
    const lift = objects.filter((o) => ids.has(o.id) && isCell(o));
    const rest = objects.filter((o) => !lift.includes(o));
    if (lift.length) rest.splice(rest.findLastIndex(isCell) + 1, 0, ...lift);
    commit({ objects: rest }, tag);
  }

  // locked：扱えない要素、pinned：扱えない要素を含むグループの中身、fixed：利用者が固定した部品（部屋の外枠など）
  const free = (o) => !o.locked && !o.pinned && !o.fixed;
  const withGroup = (o) => (o.group ? doc.objects.filter((p) => p.group === o.group && free(p)) : [o]).map((p) => p.id);

  // ---- マウス・ペン操作 ----
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    box.focus({ preventScroll: true });
    const p = point(e);
    const handle = e.target.closest('[data-handle]')?.dataset.handle;
    const hit = doc.objects.find((o) => o.id === e.target.closest('[data-id]')?.dataset.id && free(o));
    if (handle) {
      drag = { type: 'resize', start: p, o: chosen()[0], handle: handle.split(',').map(Number) };
    } else if (hit && !$('range-mode').ariaPressed?.includes('true')) {
      const ids = withGroup(hit);
      if (e.shiftKey || e.ctrlKey) {
        const on = !selected.has(hit.id);
        ids.forEach((id) => (on ? selected.add(id) : selected.delete(id)));
      } else if (!selected.has(hit.id)) selected = new Set(ids);
      renderSelection();
      if (selected.has(hit.id)) drag = { type: 'move', start: p, o: hit, list: chosen() };
    } else {
      drag = { type: $('range-mode').ariaPressed === 'true' ? 'range' : 'select', start: p, keep: e.shiftKey ? new Set(selected) : new Set() };
    }
    svg.setPointerCapture(e.pointerId);
  });

  const cellRange = (a, b) => {
    const [x1, x2, y1, y2] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return expandToMerges(doc.sheet, { r1: axes.y.at(y1).index, r2: axes.y.at(y2).index, c1: axes.x.at(x1).index, c2: axes.x.at(x2).index });
  };
  const marquee = (x, y, w, h) => `<rect class="marquee" x="${x}" y="${y}" width="${w}" height="${h}"/>`;

  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = point(e);
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * zoom() < 4) return;
    drag.moved = true;
    if (drag.type === 'move') {
      const { o } = drag;
      drag.d = limit(drag.list, snapTo(o.x + p.x - drag.start.x, 'x') - o.x, snapTo(o.y + p.y - drag.start.y, 'y') - o.y);
      for (const q of drag.list) node(q.id)?.setAttribute('transform', `translate(${drag.d.dx} ${drag.d.dy})${q.rot ? ` rotate(${q.rot} ${q.x + q.w / 2} ${q.y + q.h / 2})` : ''}`);
      $('layer-ui').setAttribute('transform', `translate(${drag.d.dx} ${drag.d.dy})`);
    } else if (drag.type === 'resize') {
      drag.next = resized(drag.o, drag.handle, p, drag.start);
      node(drag.o.id).outerHTML = objectSvg(drag.next, doc.images);
      $('layer-ui').innerHTML = `<rect class="sel" x="${drag.next.x}" y="${drag.next.y}" width="${drag.next.w}" height="${drag.next.h}"${turn(drag.next)}/>`;
    } else if (drag.type === 'select') {
      renderSelection(marquee(Math.min(p.x, drag.start.x), Math.min(p.y, drag.start.y), Math.abs(p.x - drag.start.x), Math.abs(p.y - drag.start.y)));
    } else {
      const g = cellRange(drag.start, p);
      renderSelection(marquee(axes.x.start(g.c1), axes.y.start(g.r1), axes.x.start(g.c2 + 1) - axes.x.start(g.c1), axes.y.start(g.r2 + 1) - axes.y.start(g.r1)));
    }
  });

  // 回転した部品でも、つかんだ角の反対側を動かさずに大きさを変える
  function resized(o, [hx, hy], p, start) {
    const t = (o.rot * Math.PI) / 180;
    const [dx, dy] = [p.x - start.x, p.y - start.y];
    let [w, h] = [o.w + hx * (dx * Math.cos(t) + dy * Math.sin(t)), o.h + hy * (-dx * Math.sin(t) + dy * Math.cos(t))];
    if (!o.rot) {
      if (hx) w = hx > 0 ? snapTo(o.x + w, 'x') - o.x : o.x + o.w - snapTo(o.x + o.w - w, 'x');
      if (hy) h = hy > 0 ? snapTo(o.y + h, 'y') - o.y : o.y + o.h - snapTo(o.y + o.h - h, 'y');
    }
    const min = o.shape === 'line' ? 0 : 5;
    w = Math.max(min, w);
    h = Math.max(min, h);
    const [mx, my] = [(hx * (w - o.w)) / 2, (hy * (h - o.h)) / 2];
    const next = {
      ...o, w: round(w), h: round(h),
      x: round(o.x + o.w / 2 + mx * Math.cos(t) - my * Math.sin(t) - w / 2), y: round(o.y + o.h / 2 + mx * Math.sin(t) + my * Math.cos(t) - h / 2),
    };
    const b = anchorBox(next);
    return b.x < 0 || b.y < 0 ? { ...next, x: next.x + Math.max(0, -b.x), y: next.y + Math.max(0, -b.y) } : next;
  }

  // 動かせないものを押したときは、理由を示す
  function explain(e) {
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.dataset.id;
    const o = doc.objects.find((p) => p.id === id);
    const why = !o ? null : o.pinned ? '扱えない要素や設定を含むグループのため、動かせません。元のブックに反映すると、そのまま残ります。'
      : o.locked ? '扱えない要素のため、動かせません。' : o.fixed ? '固定した部品です。動かすには「固定を解除」を押してください。' : null;
    if (why) $('selection-note').textContent = why;
  }

  function endDrag(e) {
    const d = drag;
    drag = null;
    $('layer-ui').removeAttribute('transform');
    if (!d) return;
    if (e.type === 'pointercancel') { render(); return; }
    const p = point(e);
    if (d.type === 'move' && d.moved && (d.d.dx || d.d.dy)) moveParts(new Set(d.list.map((o) => o.id)), d.d);
    else if (d.type === 'resize' && d.next) update(new Set([d.o.id]), () => d.next);
    else if (d.type === 'select') {
      const g = { x1: Math.min(p.x, d.start.x), y1: Math.min(p.y, d.start.y), x2: Math.max(p.x, d.start.x), y2: Math.max(p.y, d.start.y) };
      selected = d.keep;
      if (d.moved) {
        // 全体が入った部品だけを選ぶ（大きな壁などを巻き込まないため）
        for (const o of doc.objects) {
          const b = anchorBox(o);
          if (free(o) && b.x >= g.x1 && b.y >= g.y1 && b.x + b.w <= g.x2 && b.y + b.h <= g.y2) withGroup(o).forEach((id) => selected.add(id));
        }
      }
      renderSelection();
      if (!d.moved) explain(e);
    } else if (d.type === 'range') makePart(cellRange(d.start, p));
    // 変化がないときに図を作り直すと、ダブルクリックが成立しなくなる
    else if (d.moved) render();
    else renderSelection();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('dblclick', (e) => {
    // ポインターを捕まえている間のイベントは svg に届くため、位置から部品を探す
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.dataset.id;
    if (!doc.objects.some((o) => o.id === id && free(o))) return;
    selected = new Set([id]); // まとめた部品も、ダブルクリックで1つだけ選べる
    renderSelection();
    $('p-text').focus();
    $('p-text').select();
  });

  function makePart(g) {
    const problem = doc.taken.some((ref) => overlaps(parseRange(ref), g)) ? 'すでに部品になっているセルを含みます。' : rangeProblem(g);
    setRangeMode(false);
    if (problem) { onMessage(problem); renderSelection(); return; }
    const part = { id: newId(), ...partFromRange(doc.sheet, g) };
    selected = new Set([part.id]);
    commit({ objects: [part, ...doc.objects], taken: [...doc.taken, rangeToRef(g)] });
  }
  function setRangeMode(on) {
    $('range-mode').ariaPressed = String(on);
    svg.classList.toggle('range', on);
  }

  // ---- 操作 ----
  function duplicate() {
    const groups = new Map();
    const list = chosen();
    const d = $('snap').value === 'cell' ? { dx: axes.x.def, dy: axes.y.def } : { dx: 20, dy: 20 };
    const copies = list.map((o) => {
      if (o.group && !groups.has(o.group)) groups.set(o.group, newId());
      return { ...o, ...shift(o, d), id: newId(), group: groups.get(o.group), src: o.src && { ...o.src, copy: true } };
    });
    selected = new Set(copies.map((o) => o.id));
    commit({ objects: [...doc.objects, ...copies] });
  }
  const remove = () => { if (selected.size) commit({ objects: doc.objects.filter((o) => !selected.has(o.id)) }); };
  const order = (front) => {
    const [a, b] = [doc.objects.filter((o) => !selected.has(o.id)), chosen()];
    commit({ objects: front ? [...a, ...b] : [...b, ...a] });
  };
  function add([name, base]) {
    const view = { x: (box.scrollLeft + box.clientWidth / 2) / zoom(), y: (box.scrollTop + box.clientHeight / 2) / zoom() };
    const step = (added++ % 8) * 20;
    const o = {
      id: newId(), title: name, rot: 0, text: name, stroke: '#404040', sw: 1, size: 12, bold: false, color: '#000000',
      align: 'center', valign: 'middle', vertical: false, wrap: true, src: null, ...base,
    };
    o.x = round(Math.max(0, snapTo(view.x - o.w / 2 + step, 'x')));
    o.y = round(Math.max(0, snapTo(view.y - o.h / 2 + step, 'y')));
    selected = new Set([o.id]);
    commit({ objects: [...doc.objects, o] });
    box.focus({ preventScroll: true });
  }
  const nudge = (dx, dy) => {
    const list = chosen();
    if (!list.length) return;
    const mode = $('snap').value;
    const step = (axis, sign, o) => {
      if (!sign) return 0;
      if (mode !== 'cell') return sign * (Number(mode) || 1);
      const a = axes[axis];
      const { index, offset } = a.at(o[axis] + 0.01);
      return a.start(sign > 0 ? index + 1 : Math.max(0, offset > 0.5 ? index : index - 1)) - o[axis];
    };
    const d = limit(list, step('x', dx, list[0]), step('y', dy, list[0]));
    moveParts(new Set(selected), d, `nudge:${[...selected].join()}`);
  };
  const rotate = () => update(new Set(selected), (o) => ({ rot: (o.rot + 90) % 360 }));

  for (const item of PALETTE) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = item[0];
    b.addEventListener('click', () => add(item));
    $('palette').append(b);
  }
  const on = (id, fn) => $(id).addEventListener('click', fn);
  on('undo', () => travel(past, future));
  on('redo', () => travel(future, past));
  on('duplicate', duplicate);
  on('remove', remove);
  on('front', () => order(true));
  on('back', () => order(false));
  on('turn', rotate);
  on('group', () => { const g = newId(); update(new Set(selected), () => ({ group: g })); });
  on('ungroup', () => update(new Set(selected), () => ({ group: undefined })));
  on('fix', () => { const ids = selected; selected = new Set(); update(ids, () => ({ fixed: true })); });
  on('unfix', () => update(new Set(doc.objects.filter((o) => o.fixed).map((o) => o.id)), () => ({ fixed: undefined })));
  on('range-mode', () => setRangeMode($('range-mode').ariaPressed !== 'true'));
  $('zoom').addEventListener('change', render);

  const field = (id, fn) => $(id).addEventListener('input', (e) => {
    if (!e.target.validity.valid || (e.target.type === 'number' && e.target.value === '')) return;
    update(new Set(selected), (o) => fn(e.target, o), `${id}:${[...selected].join()}`);
  });
  const styled = (fn) => (el, o) => (o.shape === 'image' || o.shape === 'line' ? {} : fn(el, o));
  field('p-text', (el) => ({ text: el.value }));
  field('p-w', (el) => ({ w: round(Number(el.value) / MM) }));
  field('p-h', (el) => ({ h: round(Number(el.value) / MM) }));
  field('p-rot', (el) => ({ rot: Number(el.value) }));
  field('p-size', styled((el) => ({ size: (Number(el.value) * 96) / 72 })));
  field('p-fill', styled((el) => ({ fill: el.value })));
  field('p-nofill', styled((el) => ({ fill: el.checked ? null : $('p-fill').value })));
  $('props').addEventListener('focusout', () => { lastTag = null; if (doc) renderProps(chosen()); });

  document.addEventListener('keydown', (e) => {
    if ($('editor').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    let act = null;
    if (ctrl && key === 'z') act = () => (e.shiftKey ? travel(future, past) : travel(past, future));
    else if (ctrl && key === 'y') act = () => travel(future, past);
    else if (ctrl && key === 'a') act = () => { selected = new Set(doc.objects.filter(free).map((o) => o.id)); renderSelection(); };
    else if (ctrl && key === 'd' && selected.size) act = duplicate;
    else if ((key === 'delete' || key === 'backspace') && selected.size) act = remove;
    else if (key === 'escape') act = () => { setRangeMode(false); selected.clear(); renderSelection(); };
    else if (arrows[key] && selected.size && e.target.closest('#canvas-box')) act = () => nudge(...arrows[key]);
    if (act) { e.preventDefault(); act(); }
  });

  return {
    get doc() { return doc; },
    open(next) {
      doc = next;
      axes = axesOf(doc.sheet);
      selected = new Set();
      past = [];
      future = [];
      backKey = null;
      lastTag = null;
      setRangeMode(false);
      $('snap').value = doc.objects.some((o) => o.src?.type === 'cells') || !doc.source ? 'cell' : '10';
      $('zoom').value = '1';
      render();
      box.scrollTo(0, 0);
    },
    select(ids) { selected = new Set(ids); renderSelection(); },
  };
}
