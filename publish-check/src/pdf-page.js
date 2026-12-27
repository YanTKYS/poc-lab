// PDFの1ページの描画命令（PDF.js が解析したもの）を順にたどり、文字と、後から重なった図形・画像との関係を調べる。
// 画面に描かずに位置だけで判断する。見つけた文字は数だけを返す。
import { LIMITS, Stop } from './limits.js';

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (points) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of points) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } return b; };
const cross = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inBox = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
const rectOf = (m, x0, y0, x1, y1) => [at(m, x0, y0), at(m, x1, y0), at(m, x1, y1), at(m, x0, y1)];
const isBox = (p) => (p.length === 4 || (p.length === 5 && p[0][0] === p[4][0] && p[0][1] === p[4][1])) && [0, 1, 2, 3].every((i) => { const q = p[(i + 1) % 4]; return Math.abs(p[i][0] - q[0]) < 0.01 || Math.abs(p[i][1] - q[1]) < 0.01; });
function inside(polys, evenOdd, x, y) {
  let wind = 0;
  for (const p of polys) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, ay] = p[j];
      const [bx, by] = p[i];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) wind += evenOdd ? 1 : by > ay ? 1 : -1;
    }
  }
  return evenOdd ? wind % 2 === 1 : wind !== 0;
}
const shoelace = (p) => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return Math.abs(s / 2); };

const CELL = 24;
class Grid {
  constructor(box) { this.box = box; this.w = Math.min(400, Math.ceil((box[2] - box[0]) / CELL) || 1); this.h = Math.min(400, Math.ceil((box[3] - box[1]) / CELL) || 1); this.cells = new Map(); }
  x(v) { return Math.max(0, Math.min(this.w - 1, Math.floor((v - this.box[0]) / CELL))); }
  y(v) { return Math.max(0, Math.min(this.h - 1, Math.floor((v - this.box[1]) / CELL))); }
  add(k, v) { const c = this.cells.get(k); if (c) c.push(v); else this.cells.set(k, [v]); }
  key(x, y) { return this.y(y) * this.w + this.x(x); }
  * keys(b) { for (let y = this.y(b[1]); y <= this.y(b[3]); y++) for (let x = this.x(b[0]); x <= this.x(b[2]); x++) yield y * this.w + x; }
}

const START = () => ({ ctm: [1, 0, 0, 1, 0, 0], clip: null, clips: [], fill: [0, 0, 0], stroke: [0, 0, 0], ca: 1, CA: 1, outer: 1, blend: 'source-over', smask: false, lw: 1, font: null, size: 0, dir: 1, tc: 0, tw: 0, th: 1, rise: 0, lead: 0, mode: 0, tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0 });
export const colorName = (c) => (!c ? '画像' : Math.max(...c) < 90 ? '黒っぽい図形' : Math.min(...c) > 225 ? '白い図形' : '色付きの図形');

/**
 * @param list getOperatorList の結果  @param tools {OPS, font(id), image(id), visible(props)}
 * @param view 表示範囲 [x0, y0, x1, y1]
 */
export function inspectPage(list, tools, view) {
  const { OPS } = tools;
  const grid = new Grid(view);
  const under = new Grid(view);
  const glyphs = [];
  const covers = [];
  const images = [];
  let shapes = []; // 画像の上に重ねた黒い図形
  let s = { ...START(), clip: view };
  const stack = [];
  let polys = [];
  let pen = [0, 0];
  let clipNext = null;
  const marks = [];
  const muted = [];
  let annot = false;
  let work = 0;
  let unread = false; // 読めないフォントの文字は、数えられない
  const spend = (n) => { work += n; if (work > LIMITS.pageOps) throw new Stop('limit', '図形や文字が多すぎるため、途中で止めました'); };
  const shown = () => !muted.length && marks.every((m) => m);

  const setClip = (p, evenOdd) => { s.clip = p.length ? cross(s.clip, boxOf(p.flat())) : [0, 0, -1, -1]; if (p.length !== 1 || !isBox(p[0])) s.clips = [...s.clips, { polys: p, evenOdd }]; };
  const save = () => stack.push({ ...s });
  const restore = () => { if (stack.length) s = stack.pop(); };
  const transform = (m) => { if (m) s.ctm = mul(s.ctm, m); };
  const finish = () => { if (clipNext !== null) setClip(polys, clipNext); clipNext = null; polys = []; };

  /** 不透明な図形・画像を1つ置く。先に描かれた文字のうち、隠れたものに印を付ける */
  function cover(p, { evenOdd = false, color = null, alpha, opaque = true, solid = null }) {
    if (!shown() || !p.length) return;
    const box = cross(boxOf(p.flat()), s.clip);
    if (box[2] - box[0] < 2 || box[3] - box[1] < 2) return;
    const a = alpha * s.outer;
    // 蛍光ペンなど、下が透けて見える重ね方は、隠したことにならない（黒の乗算は隠れる）
    const black = color && Math.max(...color) < 60;
    const c = { polys: p, evenOdd, box, clips: s.clips, color, solid, annot, opaque: opaque && a >= 0.95 && !s.smask && (s.blend === 'source-over' || (black && s.blend === 'multiply')) };
    const size = p.reduce((n, q) => n + q.length, 0);
    const hit = (x, y) => inBox(box, x, y) && inside(p, evenOdd, x, y) && c.clips.every((k) => inside(k.polys, k.evenOdd, x, y)) && (!solid || solid(x, y));
    c.hit = hit;
    if (c.opaque) {
      const id = covers.push(c) - 1;
      for (const k of grid.keys(box)) {
        const list = grid.cells.get(k);
        spend(1);
        if (!list) continue;
        for (const g of list) {
          if (g.covered !== undefined || !inBox(box, g.pts[0][0], g.pts[0][1])) continue;
          spend(size / 4);
          let n = 0;
          for (const [x, y] of g.pts) if (hit(x, y)) n += 1;
          if (n >= 4) g.covered = id;
        }
      }
      if (color && Math.max(...color) < 90 && box[2] - box[0] >= 6 && box[3] - box[1] >= 6 && p.reduce((n, q) => n + shoelace(q), 0) >= area(boxOf(p.flat())) * 0.85) {
        const img = images.findLast((i) => area(cross(i, box)) >= area(box) * 0.9 && area(box) <= area(i) * 0.8);
        if (img) shapes.push(c);
      }
    }
    for (const k of under.keys(box)) { spend(1); under.add(k, c); }
  }

  const fill = (evenOdd) => cover(polys, { evenOdd, color: s.fill === 'pattern' ? null : s.fill, alpha: s.ca, opaque: s.fill !== 'pattern' });
  function stroke() {
    const w = (s.lw * Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2]))) / 2;
    if (w < 2) return; // 太い線で塗りつぶしたものだけを対象にする
    for (const p of polys) {
      for (let i = 1; i < p.length; i++) {
        const [[ax, ay], [bx, by]] = [p[i - 1], p[i]];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.5) continue;
        const [nx, ny] = [(-(by - ay) / len) * w, ((bx - ax) / len) * w];
        cover([[[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]], { color: s.stroke === 'pattern' ? null : s.stroke, alpha: s.CA, opaque: s.stroke !== 'pattern' });
      }
    }
  }
  function path(ops, a) {
    let j = 0;
    const start = (x, y) => { polys.push([at(s.ctm, x, y)]); };
    const line = (x, y) => { if (!polys.length) start(...pen); polys[polys.length - 1].push(at(s.ctm, x, y)); };
    const curve = (x1, y1, x2, y2, x, y) => { const [x0, y0] = pen; for (let i = 1; i <= 6; i++) { const t = i / 6; const u = 1 - t; line(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y); } };
    spend(ops.length / 10);
    for (const op of ops) {
      if (op === OPS.rectangle) { const [x, y, w, h] = [a[j], a[j + 1], a[j + 2], a[j + 3]]; j += 4; polys.push([...rectOf(s.ctm, x, y, x + w, y + h), at(s.ctm, x, y)]); pen = [x, y]; } else if (op === OPS.moveTo) { pen = [a[j++], a[j++]]; start(...pen); } else if (op === OPS.lineTo) { const q = [a[j++], a[j++]]; line(...q); pen = q; } else if (op === OPS.curveTo) { curve(a[j], a[j + 1], a[j + 2], a[j + 3], a[j + 4], a[j + 5]); pen = [a[j + 4], a[j + 5]]; j += 6; } else if (op === OPS.curveTo2) { curve(pen[0], pen[1], a[j], a[j + 1], a[j + 2], a[j + 3]); pen = [a[j + 2], a[j + 3]]; j += 4; } else if (op === OPS.curveTo3) { curve(a[j], a[j + 1], a[j + 2], a[j + 3], a[j + 2], a[j + 3]); pen = [a[j + 2], a[j + 3]]; j += 4; } else if (op === OPS.closePath && polys.length) { const p = polys[polys.length - 1]; p.push(p[0]); }
    }
  }

  function text(items) {
    const { font, size, dir } = s;
    if (!font || typeof font === 'string') { unread = true; return; } // 読めないフォントは、PDF.js が説明の文字列で返す
    if (!size) return;
    const h = s.th * dir;
    const scale = size * (font.fontMatrix || [0.001])[0];
    const m = mul(s.ctm, mul(s.tm, [1, 0, 0, 1, s.x, s.y + s.rise]));
    let x = 0;
    for (const g of items) {
      if (typeof g === 'number') { x += ((font.vertical ? 1 : -1) * g * size) / 1000; continue; }
      if (!g) continue;
      const gap = ((g.isSpace ? s.tw : 0) + s.tc) * (font.vertical ? -1 : 1) * dir;
      let w = g.width * scale;
      let [ox, oy] = [x, 0];
      const gw = w;
      if (font.vertical) { const v = g.vmetric || font.defaultVMetrics; ox = -(g.vmetric ? v[1] : g.width * 0.5) * scale; oy = -(x + v[2] * scale); w = -v[0] * scale; }
      if (!/^[\s\u200b\ufeff\0]*$/.test(g.unicode ?? '')) {
        const up = font.isType3Font ? Math.abs(scale * 1000) : size;
        const p = (fx, fy) => at(m, (ox + gw * fx) * h, (oy + up * fy) * dir);
        paint({ ch: g.unicode, pts: [p(0.5, 0.35), p(0.2, 0.1), p(0.8, 0.1), p(0.2, 0.6), p(0.8, 0.6)] });
      }
      x += w + gap;
    }
    if (font.vertical) s.y -= x; else s.x += x * h;
  }
  function paint(g) {
    if (muted.length) return;
    const [x, y] = g.pts[0];
    glyphs.push(g);
    spend(1);
    if (!marks.every((v) => v)) { g.layer = true; return; }
    if (s.mode === 3 || s.mode === 7 || s.ca * s.outer < 0.02) { g.invisible = true; if (s.mode === 7) g.invisible = false; } else if (!inBox(s.clip, x, y) || !s.clips.every((k) => inside(k.polys, k.evenOdd, x, y))) g.outside = true;
    const k = grid.key(x, y);
    const near = grid.cells.get(k);
    // 同じ文字が同じ場所に描き直されていれば、下の文字は隠した内容ではない
    if (near) { spend(near.length / 8); for (const o of near) if (o.covered !== undefined && o.ch === g.ch && Math.abs(o.pts[0][0] - x) < 1.5 && Math.abs(o.pts[0][1] - y) < 1.5) o.covered = -1; }
    if (!g.invisible && !g.outside && s.mode !== 1 && s.mode !== 5 && s.mode !== 7 && s.fill !== 'pattern') {
      let back = [255, 255, 255];
      const list = under.cells.get(k);
      if (list) for (let i = list.length - 1; i >= 0; i--) { spend(0.5); if (list[i].hit(x, y)) { back = list[i].opaque ? list[i].color : null; break; } }
      if (back && back.every((v, i) => Math.abs(v - s.fill[i]) <= 8)) g.same = colorName(back);
      if (shapes.length) shapes = shapes.filter((c) => !c.hit(x, y)); // 上に文字があれば、見出しの帯などの飾りとみなす
    }
    if (!g.outside) grid.add(k, g);
  }

  const UNIT = () => [[...rectOf(s.ctm, 0, 0, 1, 1)]];
  function image(id, inline) {
    const img = inline ?? tools.image(id);
    let solid = null;
    if (img?.data && img.kind === 3) {
      // 透明な部分がある画像は、その場所が不透明なときだけ「隠した」とみなす
      const [a, b, c, d, e, f] = s.ctm;
      const det = a * d - b * c;
      const { data, width, height } = img;
      solid = (x, y) => { const u = (d * (x - e) - c * (y - f)) / det; const v = (a * (y - f) - b * (x - e)) / det; const px = Math.min(width - 1, Math.max(0, Math.floor(u * width))); const py = Math.min(height - 1, Math.max(0, Math.floor((1 - v) * height))); return data[(py * width + px) * 4 + 3] > 240; };
    }
    cover(UNIT(), { alpha: s.ca, solid });
    if (shown()) { const b = cross(boxOf(UNIT()[0]), s.clip); if (b[2] - b[0] > 20 && b[3] - b[1] > 20) { images.push(b); if (images.length > 200) images.shift(); } }
  }
  const see = () => cover(UNIT(), { alpha: s.ca, opaque: false }); // 1色の型抜き画像：下が見えるかは判断しない

  const RUN = {
    save, restore, transform: (...m) => transform(m),
    setLineWidth: (w) => { s.lw = w; },
    setGState: (states) => { for (const [k, v] of states) { if (k === 'ca') s.ca = v; else if (k === 'CA') s.CA = v; else if (k === 'BM') s.blend = v; else if (k === 'SMask') s.smask = !!v; else if (k === 'LW') s.lw = v; else if (k === 'Font') RUN.setFont(v[0], v[1]); } },
    setFillRGBColor: (...c) => { s.fill = c; }, setStrokeRGBColor: (...c) => { s.stroke = c; },
    setFillColorN: () => { s.fill = 'pattern'; }, setStrokeColorN: () => { s.stroke = 'pattern'; },
    setFillTransparent: () => { s.fill = 'pattern'; }, setStrokeTransparent: () => { s.stroke = 'pattern'; },
    constructPath: (ops, a) => path(ops, a),
    closePath: () => { const p = polys[polys.length - 1]; if (p) p.push(p[0]); },
    fill: () => { fill(false); finish(); }, eoFill: () => { fill(true); finish(); },
    stroke: () => { stroke(); finish(); }, closeStroke: () => { RUN.closePath(); stroke(); finish(); },
    fillStroke: () => { fill(false); stroke(); finish(); }, eoFillStroke: () => { fill(true); stroke(); finish(); },
    closeFillStroke: () => { RUN.closePath(); RUN.fillStroke(); }, closeEOFillStroke: () => { RUN.closePath(); RUN.eoFillStroke(); },
    endPath: finish, clip: () => { clipNext = false; }, eoClip: () => { clipNext = true; },
    shadingFill: () => { const b = s.clip; cover([[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]], { alpha: s.ca }); },
    beginText: () => { RUN.setTextMatrix(1, 0, 0, 1, 0, 0); },
    setCharSpacing: (v) => { s.tc = v; }, setWordSpacing: (v) => { s.tw = v; }, setHScale: (v) => { s.th = v / 100; }, setLeading: (v) => { s.lead = -v; }, setTextRise: (v) => { s.rise = v; }, setTextRenderingMode: (v) => { s.mode = v; },
    setFont: (id, size) => { s.font = tools.font(id); s.dir = size < 0 ? -1 : 1; s.size = Math.abs(size); },
    setTextMatrix: (...m) => { s.tm = m; s.x = s.lx = s.y = s.ly = 0; },
    moveText: (x, y) => { s.x = s.lx += x; s.y = s.ly += y; }, setLeadingMoveText: (x, y) => { s.lead = y; RUN.moveText(x, y); }, nextLine: () => RUN.moveText(0, s.lead),
    showText: text, showSpacedText: text, nextLineShowText: (t) => { RUN.nextLine(); text(t); }, nextLineSetSpacingShowText: (w, c, t) => { s.tw = w; s.tc = c; RUN.nextLine(); text(t); },
    paintFormXObjectBegin: (m, box) => { save(); transform(m); if (box) setClip([rectOf(s.ctm, ...box)], false); }, paintFormXObjectEnd: restore,
    beginGroup: (g) => { save(); if (g.smask || muted.length) muted.push(1); s.outer *= s.ca; if (s.smask || s.blend !== 'source-over') s.outer = Math.min(s.outer, 0.5); s.ca = s.CA = 1; s.blend = 'source-over'; s.smask = false; transform(g.matrix); if (g.bbox) setClip([rectOf(s.ctm, ...g.bbox)], false); },
    endGroup: () => { restore(); muted.pop(); },
    beginMarkedContent: () => marks.push(true), beginMarkedContentProps: (tag, props) => marks.push(tag === 'OC' ? tools.visible(props) : true), endMarkedContent: () => marks.pop(),
    beginAnnotation: (id, rect, t, m) => { stack.length = 0; marks.length = 0; muted.length = 0; polys = []; annot = true; s = { ...START(), clip: view }; if (rect) setClip([rectOf(s.ctm, ...rect)], false); transform(t); transform(m); },
    endAnnotation: () => { annot = false; stack.length = 0; s = { ...START(), clip: view }; },
    paintImageXObject: (id) => image(id), paintInlineImageXObject: (img) => image(null, img),
    paintImageXObjectRepeat: (id, sx, sy, pos) => { for (let i = 0; i < pos.length; i += 2) { save(); transform([sx, 0, 0, sy, pos[i], pos[i + 1]]); image(id); restore(); } },
    paintInlineImageXObjectGroup: (img, map) => { for (const e of map) { save(); transform(e.transform); see(); restore(); } },
    paintImageMaskXObject: see,
    paintImageMaskXObjectGroup: (list) => { for (const e of list) { save(); transform(e.transform); see(); restore(); } },
    paintImageMaskXObjectRepeat: (img, sx, kx, ky, sy, pos) => { for (let i = 0; i < pos.length; i += 2) { save(); transform([sx, kx, ky, sy, pos[i], pos[i + 1]]); see(); restore(); } },
    paintSolidColorImageMask: () => cover(UNIT(), { color: s.fill === 'pattern' ? null : s.fill, alpha: s.ca, opaque: s.fill !== 'pattern' }),
  };
  const table = [];
  for (const [name, fn] of Object.entries(RUN)) if (OPS[name] !== undefined) table[OPS[name]] = fn;
  // 1つの群（beginGroup）が消音かどうかを、入れ子でも正しく戻すための印
  const groups = [];
  const { beginGroup, endGroup } = RUN;
  table[OPS.beginGroup] = (g) => { const n = muted.length; beginGroup(g); groups.push(muted.length > n); };
  table[OPS.endGroup] = () => { const quiet = groups.pop(); const n = muted.length; endGroup(); if (!quiet) muted.length = n; };

  for (let i = 0; i < list.fnArray.length; i++) table[list.fnArray[i]]?.(...(list.argsArray[i] ?? []));

  const pick = (f) => { const g = glyphs.filter(f); return g.length ? { count: g.length, box: boxOf(g.map((x) => x.pts[0])) } : null; };
  const covered = new Map();
  for (const g of glyphs) if (g.covered >= 0 && !g.invisible && !g.same) { const c = covered.get(g.covered) ?? []; c.push(g); covered.set(g.covered, c); }
  return {
    covered: [...covered].map(([id, g]) => ({ count: g.length, box: boxOf(g.map((x) => x.pts[0])), by: colorName(covers[id].color), annot: covers[id].annot })),
    same: [...new Set(glyphs.filter((g) => g.same).map((g) => g.same))].map((by) => ({ by, ...pick((g) => g.same === by) })),
    invisible: pick((g) => g.invisible), outside: pick((g) => g.outside), layer: pick((g) => g.layer),
    shapes: shapes.map((c) => ({ box: c.box, annot: c.annot })),
    unread,
  };
}
