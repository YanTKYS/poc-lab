// 作業データの形と、データだけで決まる操作。画面・画像の実体には触れない。
// 図面の座標は mm（紙に印刷したときの大きさ）、角度は上を0°とした時計回りの度。

export const FORMAT = 'field-photo-report';
export const VERSION = 1;

/** 図面の描画範囲（A4の余白と見出しを除いた大きさ、mm） */
export const CANVAS = { landscape: { w: 265, h: 160 }, portrait: { w: 180, h: 235 } };
export const canvasOf = (sheet) => CANVAS[sheet.orient];

export const SHAPE_TYPES = ['damage', 'line', 'rect', 'ellipse', 'text'];
export const COLORS = ['#c62828', '#1d4ed8', '#15803d', '#374151', '#b45309'];
export const LIMITS = { photos: 500, sheets: 20, shapes: 1000, text: 2000, short: 200 };

let seq = 0;
/** crypto.randomUUID は HTTP 配信では使えないため、時刻と連番と乱数で作る */
export function newId(prefix) {
  seq = (seq + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function newSheet(name, orient = 'landscape') {
  const { w } = CANVAS[orient];
  return {
    id: newId('s'), name, orient, background: null, shapes: [],
    north: { visible: false, x: w - 12, y: 14, angle: 0 },
    legend: { visible: true, x: 4, y: 4, extra: '' },
  };
}

export function newProject() {
  return {
    info: { title: '', site: '', date: '', author: '' },
    autoNumber: true, startNumber: 1, pinSize: 7,
    sheets: [newSheet('図面1')],
    pins: [],
    photos: [],
    output: { target: 'both', perPage: 3, quality: 'standard', diagram: 'shapes' },
  };
}

export function newPhoto(imageId, fileName, date = '') {
  return { id: newId('p'), imageId, fileName, no: '', date, place: '', desc: '', note: '', pinId: null, angle: 0, len: 18 };
}

export const clone = (v) => JSON.parse(JSON.stringify(v));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;
export const normAngle = (a) => r2(((a % 360) + 360) % 360);

export const findSheet = (p, id) => p.sheets.find((s) => s.id === id);
export const findPhoto = (p, id) => p.photos.find((s) => s.id === id);
export const findPin = (p, id) => p.pins.find((s) => s.id === id);
export const photosAt = (p, pinId) => p.photos.filter((f) => f.pinId === pinId);
export const unplaced = (p) => p.photos.filter((f) => !f.pinId);

/** 自動採番のときは、番号＝並び順。手動のときは、入力された文字のまま。 */
export function renumber(p) {
  if (p.autoNumber) p.photos.forEach((f, i) => { f.no = String(p.startNumber + i); });
}

/** 写真が1枚も残っていない撮影位置を消す */
function dropEmptyPins(p) {
  const used = new Set(p.photos.map((f) => f.pinId));
  p.pins = p.pins.filter((q) => used.has(q.id));
}

export function movePhoto(p, id, to) {
  const from = p.photos.findIndex((f) => f.id === id);
  if (from < 0) return;
  const [f] = p.photos.splice(from, 1);
  p.photos.splice(clamp(to, 0, p.photos.length), 0, f);
  renumber(p);
}

/** 番号の変更。自動採番なら、その番号の位置へ並べ替える。結果を文字列で返す（null は不正な入力）。 */
export function setNumber(p, id, text) {
  const v = text.normalize('NFKC').trim();
  if (!p.autoNumber) { findPhoto(p, id).no = v.slice(0, 20); return v; }
  if (!/^\d+$/.test(v)) return null;
  movePhoto(p, id, Number(v) - p.startNumber);
  return findPhoto(p, id).no;
}

/** 日付の古い順に並べ替える。日付のない写真は、元の順のまま後ろに置く。 */
export function sortByDate(p) {
  p.photos = p.photos.map((f, i) => [f, i])
    .sort(([a, i], [b, j]) => (a.date || '9999').localeCompare(b.date || '9999') || i - j).map(([f]) => f);
  renumber(p);
}

export function removePhoto(p, id) {
  p.photos = p.photos.filter((f) => f.id !== id);
  dropEmptyPins(p);
  renumber(p);
}

/** 写真の撮影位置を決める。pinId を渡すと、既にある撮影位置に加える。 */
export function placePhoto(p, id, { sheetId, x, y, pinId, angle, len }) {
  const f = findPhoto(p, id);
  if (pinId) f.pinId = pinId;
  else {
    const pin = { id: newId('q'), sheetId, x: 0, y: 0, label: null };
    p.pins.push(pin);
    movePin(p, pin.id, x, y);
    f.pinId = pin.id;
  }
  setDirection(f, angle ?? f.angle, len ?? f.len);
  dropEmptyPins(p);
}

export function unplacePhoto(p, id) {
  findPhoto(p, id).pinId = null;
  dropEmptyPins(p);
}

export function setDirection(f, angle, len) {
  if (Number.isFinite(angle)) f.angle = normAngle(angle);
  if (Number.isFinite(len)) f.len = r2(clamp(len, 8, 150));
}

export function movePin(p, id, x, y) {
  const pin = findPin(p, id);
  const c = canvasOf(findSheet(p, pin.sheetId));
  pin.x = r2(clamp(x, 1, c.w - 1));
  pin.y = r2(clamp(y, 1, c.h - 1));
}

export function removeSheet(p, id) {
  if (p.sheets.length < 2) return;
  const gone = new Set(p.pins.filter((q) => q.sheetId === id).map((q) => q.id));
  p.photos.forEach((f) => { if (gone.has(f.pinId)) f.pinId = null; });
  p.pins = p.pins.filter((q) => q.sheetId !== id);
  p.sheets = p.sheets.filter((s) => s.id !== id);
}

/** 用紙の向きを変える。置いたものは位置関係を保ったまま中央に寄せ、背景（なければ内容）が収まる大きさにする。 */
export function setOrient(p, sheet, orient) {
  if (sheet.orient === orient) return;
  const a = CANVAS[sheet.orient];
  const b = CANVAS[orient];
  const bg = sheet.background;
  const pins = p.pins.filter((q) => q.sheetId === sheet.id);
  let s = 1;
  if (bg) s = Math.min(b.w / bg.w, b.h / bg.h) / Math.min(a.w / bg.w, a.h / bg.h);
  else {
    // 中心からの広がりが、新しい用紙に収まらないときだけ縮める
    let hw = 1;
    let hh = 1;
    for (const o of [...sheet.shapes, ...pins]) {
      for (const [x, y] of [[o.x, o.y], [o.x + (o.w ?? 0), o.y + (o.h ?? 0)]]) {
        hw = Math.max(hw, Math.abs(x - a.w / 2));
        hh = Math.max(hh, Math.abs(y - a.h / 2));
      }
    }
    s = Math.min(1, (b.w / 2 - 2) / hw, (b.h / 2 - 2) / hh);
  }
  const at = (o) => { o.x = r2((o.x - a.w / 2) * s + b.w / 2); o.y = r2((o.y - a.h / 2) * s + b.h / 2); };
  for (const o of [bg, ...sheet.shapes].filter(Boolean)) {
    at(o);
    o.w = r2(o.w * s);
    o.h = r2(o.h * s);
    if (o.nx != null) { o.nx = r2(o.nx * s); o.ny = r2(o.ny * s); }
  }
  sheet.orient = orient;
  pins.forEach(at); // 用紙の外に出ても端で止めない（止めると、図面上の場所が変わる）
  // 方位と凡例は、用紙の端からの距離を保つ
  for (const o of [sheet.north, sheet.legend]) {
    if (o.x > a.w / 2) o.x = r2(b.w - (a.w - o.x));
    if (o.y > a.h / 2) o.y = r2(b.h - (a.h - o.y));
  }
}

export function fitBackground(sheet, imageId, iw, ih) {
  const c = canvasOf(sheet);
  const s = Math.min(c.w / iw, c.h / ih);
  sheet.background = {
    imageId, x: r2((c.w - iw * s) / 2), y: r2((c.h - ih * s) / 2), w: r2(iw * s), h: r2(ih * s), opacity: 1, locked: true,
  };
}

/** 背景の倍率。図面いっぱいに置いたときを1とする。 */
export function backgroundRate(sheet, b = sheet.background) {
  const c = canvasOf(sheet);
  return 1 / Math.min(c.w / b.w, c.h / b.h);
}
/** 中心を保って rate 倍にしたときの、背景の位置と大きさ */
export function scaledBackground(sheet, rate, b = sheet.background) {
  const k = clamp(rate, 0.1, 10) / backgroundRate(sheet, b);
  return { x: b.x - (b.w * (k - 1)) / 2, y: b.y - (b.h * (k - 1)) / 2, w: b.w * k, h: b.h * k };
}

/** その図面に置いてある撮影位置と図形（背景を変えると、指す場所が変わるもの） */
export const sheetItems = (p, sheet) => ({ pins: p.pins.filter((q) => q.sheetId === sheet.id), shapes: sheet.shapes });

/**
 * 背景の位置・大きさを変える。withItems が真なら、撮影位置と図形も一緒に動かし、図面上の同じ場所を指し続けるようにする。
 * 用紙の外に出たものを端で止めると場所が変わってしまうため、止めない（出力前に layout.js の edgeNotes で知らせる）。
 */
export function placeBackground(p, sheet, next, withItems) {
  const b = sheet.background;
  const from = { ...b };
  for (const k of ['x', 'y', 'w', 'h']) b[k] = r2(next[k]);
  if (!withItems) return;
  // ドラッグ中に何度も呼ばれても誤差がたまらないよう、背景より細かい桁で持つ
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  const kx = b.w / from.w;
  const ky = b.h / from.h;
  const { pins, shapes } = sheetItems(p, sheet);
  for (const o of [...pins, ...shapes]) {
    o.x = r5(b.x + (o.x - from.x) * kx);
    o.y = r5(b.y + (o.y - from.y) * ky);
    if ('w' in o) { o.w = r5(o.w * kx); o.h = r5(o.h * ky); }
    if (o.nx != null) { o.nx = r5(o.nx * kx); o.ny = r5(o.ny * ky); }
  }
}

export function newShape(type, x, y, w, h) {
  const base = { id: newId('h'), type, x: r2(x), y: r2(y), w: r2(w), h: r2(h), color: '#374151', width: 0.5, dash: false, fill: false, text: '' };
  if (type === 'damage') return { ...base, color: '#c62828', width: 0.7, dash: true, text: '損傷箇所', nx: null, ny: null };
  if (type === 'line') return { ...base, arrow: false };
  if (type === 'text') return { ...base, w: 0, h: 0, text: '文字', size: 4 };
  return base;
}

export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : iso;
}

/** 存在する日付だけを YYYY-MM-DD で通す */
export function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  return d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1900 ? s : '';
}

/** 出力前に知らせること（出力は止めない） */
export function reviewNotes(p) {
  const out = [];
  const nos = p.photos.map((f) => f.no);
  const dup = [...new Set(nos.filter((n, i) => n && nos.indexOf(n) !== i))];
  if (dup.length) out.push(`同じ番号の写真があります：${dup.join('、')}`);
  const blank = nos.filter((n) => !n).length;
  if (blank) out.push(`番号のない写真が ${blank} 枚あります`);
  const un = unplaced(p);
  if (un.length && p.output.target !== 'ledger') out.push(`撮影位置が未指定の写真が ${un.length} 枚あります（番号 ${un.map((f) => f.no || '―').join('、')}）`);
  return out;
}

// ---- 読み込んだデータの検査 --------------------------------------------
// 知っている項目だけを、型と範囲を確かめて新しいオブジェクトに写す。それ以外は捨てる。
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d, a = -10000, b = 10000) => (Number.isFinite(v) ? clamp(v, a, b) : d);
// XMLに書けない制御文字と、対になっていないサロゲートを除く
export const cleanText = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
const pick = (v, list, d) => (list.includes(v) ? v : d);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#374151');
const list = (v, max, what) => {
  if (!Array.isArray(v)) return [];
  if (v.length > max) throw new Error(`${what}が多すぎます（上限 ${max}）`);
  return v.filter(isObj);
};

/** hasImage(id) が偽の画像を参照する写真があれば例外にする（黙って欠落させない） */
export function sanitizeProject(raw, hasImage) {
  if (!isObj(raw) || raw.format !== FORMAT) throw new Error('このツールの作業ファイルではありません');
  if (raw.version !== VERSION) throw new Error(`対応していない版の作業ファイルです（版 ${String(raw.version).slice(0, 10)}）`);
  const src = isObj(raw.project) ? raw.project : {};
  const p = newProject();
  const info = isObj(src.info) ? src.info : {};
  for (const k of ['title', 'site', 'author']) p.info[k] = cleanText(info[k], LIMITS.short);
  p.info.date = validDate(info.date);
  p.autoNumber = src.autoNumber !== false;
  p.startNumber = Math.round(num(src.startNumber, 1, 0, 9999));
  p.pinSize = num(src.pinSize, 7, 4, 12);
  const o = isObj(src.output) ? src.output : {};
  p.output = {
    target: pick(o.target, ['both', 'diagram', 'ledger'], 'both'), perPage: pick(o.perPage, [2, 3], 3),
    quality: pick(o.quality, ['light', 'standard', 'high'], 'standard'), diagram: pick(o.diagram, ['shapes', 'image'], 'shapes'),
  };

  // IDは読み込み時に振り直す。参照は対応表でつなぎ直す。
  const ids = new Map();
  const idOf = (kind, old, prefix) => {
    const key = `${kind}:${String(old)}`;
    if (ids.has(key)) throw new Error('作業ファイルの中でIDが重複しています');
    const id = newId(prefix);
    ids.set(key, id);
    return id;
  };
  const image = (id) => {
    if (typeof id !== 'string' || !hasImage(id)) throw new Error('作業ファイルに含まれていない画像が参照されています');
    return id;
  };

  const sheets = list(src.sheets, LIMITS.sheets, '図面');
  if (sheets.length) {
    p.sheets = sheets.map((s, i) => {
      const t = newSheet(cleanText(s.name, 60) || `図面${i + 1}`, pick(s.orient, ['landscape', 'portrait'], 'landscape'));
      t.id = idOf('s', s.id, 's');
      if (isObj(s.background)) {
        const b = s.background;
        t.background = {
          imageId: image(b.imageId), x: num(b.x, 0), y: num(b.y, 0), w: num(b.w, 100, 1), h: num(b.h, 100, 1),
          opacity: num(b.opacity, 1, 0.1, 1), locked: b.locked !== false,
        };
      }
      if (isObj(s.north)) t.north = { visible: s.north.visible === true, x: num(s.north.x, 10), y: num(s.north.y, 10), angle: normAngle(num(s.north.angle, 0)) };
      if (isObj(s.legend)) t.legend = { visible: s.legend.visible !== false, x: num(s.legend.x, 4), y: num(s.legend.y, 4), extra: cleanText(s.legend.extra, 500) };
      t.shapes = list(s.shapes, LIMITS.shapes, '図形').filter((h) => SHAPE_TYPES.includes(h.type)).map((h) => {
        const n = newShape(h.type, num(h.x, 0), num(h.y, 0), num(h.w, 0), num(h.h, 0));
        n.color = color(h.color);
        n.width = num(h.width, n.width, 0.1, 5);
        n.dash = h.dash === true;
        n.fill = h.fill === true;
        n.text = cleanText(h.text, 500);
        if (h.type === 'line') n.arrow = h.arrow === true;
        if (h.type === 'text') n.size = num(h.size, 4, 2, 20);
        if (h.type === 'damage') { n.nx = Number.isFinite(h.nx) ? num(h.nx, 0) : null; n.ny = Number.isFinite(h.ny) ? num(h.ny, 0) : null; }
        return n;
      });
      return t;
    });
  }
  p.pins = list(src.pins, LIMITS.photos, '撮影位置').filter((q) => ids.has(`s:${q.sheetId}`)).map((q) => ({
    id: idOf('q', q.id, 'q'), sheetId: ids.get(`s:${q.sheetId}`), x: num(q.x, 10), y: num(q.y, 10),
    label: isObj(q.label) ? { dx: num(q.label.dx, 0, -100, 100), dy: num(q.label.dy, 0, -100, 100) } : null,
  }));
  p.photos = list(src.photos, LIMITS.photos, '写真').map((f) => {
    const n = newPhoto(image(f.imageId), cleanText(f.fileName, LIMITS.short), validDate(f.date));
    n.id = idOf('p', f.id, 'p');
    n.no = cleanText(f.no, 20);
    n.place = cleanText(f.place, LIMITS.short);
    n.desc = cleanText(f.desc, LIMITS.text);
    n.note = cleanText(f.note, LIMITS.text);
    n.pinId = ids.get(`q:${f.pinId}`) ?? null;
    setDirection(n, num(f.angle, 0), num(f.len, 18));
    return n;
  });
  dropEmptyPins(p);
  renumber(p);
  return p;
}

export function usedImages(p) {
  return new Set([...p.photos.map((f) => f.imageId), ...p.sheets.filter((s) => s.background).map((s) => s.background.imageId)]);
}
