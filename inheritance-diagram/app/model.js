// 人物・親族関係のデータモデル。画面にも出力にも依存しない。
// 相続人・順位・持分・相続放棄の効力は扱わない。図に出すのは、職員が入力した事実と注記だけ。
import { looksInvalid, parseDate } from './dates.js';

export const FORMAT = 'poc-lab/inheritance-diagram';
export const VERSION = 1;

// 入力の状態。「未入力」「未確認」「不明」を区別する。none は死亡だけで使う
export const STATES = { blank: '未入力', known: '入力あり', unconfirmed: '未確認', unknown: '不明', none: '死亡の記載なし' };
export const FIELDS = [
  { key: 'birth', label: '出生', states: ['blank', 'known', 'unconfirmed', 'unknown'], max: 40, date: true },
  { key: 'death', label: '死亡', states: ['blank', 'known', 'none', 'unconfirmed', 'unknown'], max: 40, date: true },
  { key: 'address', label: '住所', states: ['blank', 'known', 'unconfirmed', 'unknown'], max: 120 },
  { key: 'domicile', label: '本籍', states: ['blank', 'known', 'unconfirmed', 'unknown'], max: 120 },
];
export const COUPLE_STATUS = { married: '婚姻', divorced: '離婚', partner: '婚姻以外', unconfirmed: '関係未確認' };
export const PARENT_KIND = { birth: '実親子', adoptive: '養親子', unconfirmed: '親子関係未確認' };
export const LIMITS = { name: 60, role: 30, note: 200, legal: 100, relNote: 40, title: 40, docNote: 400, author: 40, date: 30, persons: 200 };
export const SHOW_ITEMS = {
  role: '続柄', birth: '出生', death: '死亡', address: '住所', domicile: '本籍', legal: '職員の確認事項', note: '注記',
  category: '区分の色分け', blank: '未入力の項目も示す',
};

export const clone = (v) => JSON.parse(JSON.stringify(v));

// XMLに入れられない制御文字を除く（SVG・PPTXが壊れるのを防ぐ）
export function cleanText(v, max, multiline = false) {
  let s = typeof v === 'string' ? v : '';
  s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, '');
  s = s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  if (!multiline) s = s.replace(/[\n\t]+/g, ' ');
  return Array.from(s).slice(0, max).join('');
}

export function newDoc() {
  return {
    format: FORMAT, version: VERSION, nextId: 1,
    title: '相続関係説明図', note: '', author: '', date: '',
    rootId: null, persons: [], couples: [], parentLinks: [], siblingLinks: [],
    show: { role: true, birth: true, death: true, address: false, domicile: false, legal: true, note: true, category: true, blank: false },
    layout: { dir: 'LR', boxWidth: 180, manual: false, pos: {} },
    page: { paper: 'A4', orientation: 'auto', scale: 'auto', minPt: 7 },
  };
}

const newId = (doc, prefix) => `${prefix}${doc.nextId++}`;

export function newPerson(doc, init = {}) {
  const p = { id: newId(doc, 'p'), name: '', nameState: init.name ? 'known' : 'blank', role: '', note: '', legal: '', hidden: [] };
  for (const f of FIELDS) p[f.key] = { state: 'blank', text: '' };
  for (const [k, v] of Object.entries(init)) {
    p[k] = FIELDS.some((f) => f.key === k) && typeof v === 'string' ? { state: 'known', text: v } : v;
  }
  doc.persons.push(p);
  if (!doc.rootId) doc.rootId = p.id;
  return p;
}

export const person = (doc, id) => doc.persons.find((p) => p.id === id);
export function nameOf(p) {
  if (!p) return '（未登録）';
  if (p.name) return { unconfirmed: `${p.name}（未確認）`, unknown: `氏名不明（${p.name}）` }[p.nameState] ?? p.name;
  return { unknown: '氏名不明', unconfirmed: '氏名未確認' }[p.nameState] ?? '（氏名未入力）';
}

export const parentsOf = (doc, id) => doc.parentLinks.filter((l) => l.child === id);
export const childrenOf = (doc, id) => doc.parentLinks.filter((l) => l.parent === id);
export const couplesOf = (doc, id) => doc.couples.filter((c) => c.a === id || c.b === id);
export const partnerIn = (couple, id) => (couple.a === id ? couple.b : couple.a);
export const findCouple = (doc, a, b) => doc.couples.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));

// from の子孫（親子の線をたどれる人）に to がいるか
function isDescendant(doc, from, to) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop();
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const l of childrenOf(doc, id)) stack.push(l.child);
  }
  return false;
}

export class InputError extends Error {}

export function addCouple(doc, a, b, status = 'married', note = '') {
  if (a === b) throw new InputError('同じ人物どうしはつなげません。');
  if (findCouple(doc, a, b)) throw new InputError('この2人の配偶者等の関係は、すでに登録されています。');
  const c = { id: newId(doc, 'c'), a, b, status, note };
  doc.couples.push(c);
  return c;
}

export function addParent(doc, parent, child, kind = 'birth', note = '') {
  if (parent === child) throw new InputError('同じ人物どうしはつなげません。');
  if (doc.parentLinks.some((l) => l.parent === parent && l.child === child)) throw new InputError('この2人の親子関係は、すでに登録されています。');
  if (isDescendant(doc, child, parent)) throw new InputError('子孫にあたる人を親にはできません。親と子が逆になっていないか確認してください。');
  const l = { id: newId(doc, 'l'), parent, child, kind, note };
  doc.parentLinks.push(l);
  return l;
}

export function addSibling(doc, a, b, note = '') {
  if (a === b) throw new InputError('同じ人物どうしはつなげません。');
  if (doc.siblingLinks.some((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a))) throw new InputError('この2人のきょうだい関係は、すでに登録されています。');
  if (sharedParents(doc, a, b).length) throw new InputError('共通の親が登録されているため、きょうだいの線は不要です。');
  const s = { id: newId(doc, 's'), a, b, note };
  doc.siblingLinks.push(s);
  return s;
}

// 共通の親。未確認の親子関係は、きょうだいの線を省く根拠にしない
export function sharedParents(doc, a, b) {
  const sure = (id) => parentsOf(doc, id).filter((l) => l.kind !== 'unconfirmed').map((l) => l.parent);
  const pa = new Set(sure(a));
  return sure(b).filter((id) => pa.has(id));
}

export function removeRelation(doc, id) {
  for (const k of ['couples', 'parentLinks', 'siblingLinks']) doc[k] = doc[k].filter((r) => r.id !== id);
}

export function relationText(doc, r) {
  const n = (id) => nameOf(person(doc, id));
  if ('status' in r) return `${COUPLE_STATUS[r.status]}：${n(r.a)} ― ${n(r.b)}`;
  if ('kind' in r) return `${PARENT_KIND[r.kind]}：${n(r.parent)} → ${n(r.child)}`;
  return `きょうだい：${n(r.a)} ― ${n(r.b)}`;
}

export function relationsOf(doc, id) {
  return [
    ...couplesOf(doc, id),
    ...doc.parentLinks.filter((l) => l.parent === id || l.child === id),
    ...doc.siblingLinks.filter((s) => s.a === id || s.b === id),
  ];
}

export function connectedTo(doc, start) {
  const near = new Map(doc.persons.map((p) => [p.id, []]));
  const link = (a, b) => { near.get(a)?.push(b); near.get(b)?.push(a); };
  doc.couples.forEach((c) => link(c.a, c.b));
  doc.parentLinks.forEach((l) => link(l.parent, l.child));
  doc.siblingLinks.forEach((s) => link(s.a, s.b));
  const seen = new Set(near.has(start) ? [start] : []);
  for (const id of seen) for (const n of near.get(id)) seen.add(n);
  return seen;
}

// 削除すると何が失われるかを、削除の前に示すための一覧
export function deletionImpact(doc, id) {
  const after = clone(doc);
  removePerson(after, id);
  const before = connectedTo(doc, doc.rootId);
  const still = connectedTo(after, after.rootId);
  return {
    isRoot: doc.rootId === id,
    relations: relationsOf(doc, id).map((r) => relationText(doc, r)),
    isolated: doc.rootId === id ? [] : after.persons.filter((p) => before.has(p.id) && !still.has(p.id)).map(nameOf),
  };
}

export function removePerson(doc, id) {
  for (const r of relationsOf(doc, id)) removeRelation(doc, r.id);
  doc.persons = doc.persons.filter((p) => p.id !== id);
  delete doc.layout.pos[id];
  if (doc.rootId === id) doc.rootId = null;
}

// 図の上での区分。登録された線をたどっただけのもので、相続人かどうかの判定ではない
export const CATEGORIES = {
  root: '被相続人', spouse: '配偶者', former: '離婚した相手', partner: '配偶者以外の相手方', ascendant: '直系尊属', descendant: '直系卑属', sibling: 'きょうだい', other: 'その他の親族等', unconfirmed: '関係未確認',
};
export function categories(doc) {
  if (!person(doc, doc.rootId)) return classify(doc);
  // 確認済みの線だけで区分を決める。未確認の線をたどらないと被相続人に届かない人は「関係未確認」にする
  const sure = { ...doc, couples: doc.couples.filter((c) => c.status !== 'unconfirmed'), parentLinks: doc.parentLinks.filter((l) => l.kind !== 'unconfirmed') };
  const cat = classify(sure);
  const all = classify(doc);
  const linked = connectedTo(sure, doc.rootId);
  for (const id of Object.keys(cat)) if (cat[id] === 'other' && (all[id] !== 'other' || !linked.has(id))) cat[id] = 'unconfirmed';
  return cat;
}

function classify(doc) {
  const cat = Object.fromEntries(doc.persons.map((p) => [p.id, 'other']));
  const root = doc.rootId;
  if (!person(doc, root)) return cat;
  for (const s of doc.siblingLinks) if (s.a === root || s.b === root) cat[partnerIn(s, root)] = 'sibling';
  for (const l of parentsOf(doc, root)) for (const c of childrenOf(doc, l.parent)) cat[c.child] = 'sibling';
  for (const c of couplesOf(doc, root)) cat[partnerIn(c, root)] = { married: 'spouse', divorced: 'former' }[c.status] ?? 'partner';
  const walk = (id, next, name) => {
    for (const n of next(id)) if (cat[n] !== name) { cat[n] = name; walk(n, next, name); }
  };
  walk(root, (id) => parentsOf(doc, id).map((l) => l.parent), 'ascendant');
  walk(root, (id) => childrenOf(doc, id).map((l) => l.child), 'descendant');
  cat[root] = 'root';
  return cat;
}

// 入力の抜け・食い違いだけを知らせる。戸籍の確認や法的な判断の代わりにはならない
export function check(doc) {
  const out = [];
  const add = (level, text, id = null) => out.push({ level, text, id });
  if (!doc.persons.length) return out;
  if (!person(doc, doc.rootId)) add('error', '被相続人が指定されていません。');
  const linked = connectedTo(doc, doc.rootId);
  const same = new Map();
  for (const p of doc.persons) {
    const n = nameOf(p);
    if (doc.rootId && !linked.has(p.id)) add('error', `${n}：被相続人とつながっていません。`, p.id);
    if (!p.name && p.nameState === 'blank') add('warn', '氏名が未入力の人物があります。', p.id);
    if (p.name) same.set(p.name.replace(/\s/g, ''), [...(same.get(p.name.replace(/\s/g, '')) ?? []), p]);
    for (const f of FIELDS) {
      const v = p[f.key];
      if (v.state === 'known' && !v.text) add('warn', `${n}：${f.label}が「入力あり」ですが、空欄です。`, p.id);
      if (f.date && v.text && looksInvalid(v.text)) add('warn', `${n}：${f.label}「${v.text}」は、存在しない日付です。`, p.id);
    }
    const b = parseDate(p.birth.text);
    const d = parseDate(p.death.text);
    if (b && d && d < b) add('warn', `${n}：死亡日が出生日より前です。`, p.id);
    const births = parentsOf(doc, p.id).filter((l) => l.kind === 'birth');
    if (births.length > 2) add('warn', `${n}：実親が${births.length}人登録されています。`, p.id);
    if (births.length === 2 && !findCouple(doc, births[0].parent, births[1].parent)) {
      add('info', `${n}：実親2人の間の関係（婚姻・離婚など）が未登録です。線は親ごとに分けて引きます。`, p.id);
    }
    for (const l of births) {
      const pb = parseDate(person(doc, l.parent)?.birth.text);
      if (pb && b && b <= pb) add('warn', `${n}：実親の${nameOf(person(doc, l.parent))}より先か同じ日に生まれています。`, p.id);
    }
  }
  for (const list of same.values()) {
    if (list.length > 1) add('warn', `${nameOf(list[0])}：同じ氏名の人物が${list.length}人います。二重に登録していないか確認してください。`, list[1].id);
  }
  for (const s of doc.siblingLinks) {
    if (sharedParents(doc, s.a, s.b).length) add('info', `${relationText(doc, s)}：共通の親からの線で表すため、きょうだいの線は省いています。`, s.b);
  }
  return out;
}

// ---- 保存ファイルの読込 -------------------------------------------------
// 知っている項目だけを型を確かめて写し取る。余計な項目は捨てる

const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const isId = (v) => typeof v === 'string' && /^[a-z]\d{1,9}$/.test(v);

export function serialize(doc) {
  return JSON.stringify(doc, null, 2);
}

export function parse(text) {
  let raw;
  try { raw = JSON.parse(text.replace(/^\ufeff/, '')); } catch { throw new InputError('ファイルを読み取れません。このツールで保存したファイルか確認してください。'); }
  if (!raw || typeof raw !== 'object' || raw.format !== FORMAT) throw new InputError('相続関係説明図の保存ファイルではありません。');
  if (raw.version !== VERSION) throw new InputError(`このファイルの形式（版 ${cleanText(String(raw.version), 10)}）には対応していません。`);
  return normalize(raw);
}

export function normalize(raw) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const doc = newDoc();
  doc.title = cleanText(raw.title, LIMITS.title);
  doc.note = cleanText(raw.note, LIMITS.docNote, true);
  doc.author = cleanText(raw.author, LIMITS.author);
  doc.date = cleanText(raw.date, LIMITS.date);
  if (list(raw.persons).length > LIMITS.persons) throw new InputError(`人物が多すぎます（${LIMITS.persons}人まで）。`);
  const ids = new Set();
  const useId = (id) => {
    if (!isId(id) || ids.has(id)) throw new InputError('ファイルの内容が壊れています（識別番号の重複または不正）。');
    ids.add(id);
    return id;
  };
  for (const r of list(raw.persons)) {
    const p = {
      id: useId(r.id), name: cleanText(r.name, LIMITS.name), role: cleanText(r.role, LIMITS.role),
      nameState: oneOf(r.nameState, ['blank', 'known', 'unconfirmed', 'unknown'], 'blank'),
      note: cleanText(r.note, LIMITS.note, true), legal: cleanText(r.legal, LIMITS.legal, true),
      hidden: Array.isArray(r.hidden) ? Object.keys(SHOW_ITEMS).filter((k) => r.hidden.includes(k)) : [],
    };
    for (const f of FIELDS) p[f.key] = { state: oneOf(r[f.key]?.state, f.states, 'blank'), text: cleanText(r[f.key]?.text, f.max) };
    doc.persons.push(p);
  }
  const people = new Set(doc.persons.map((p) => p.id));
  const ref = (id) => { if (!people.has(id)) throw new InputError('ファイルの内容が壊れています（関係の相手がいません）。'); return id; };
  const keep = (key, make) => {
    for (const r of list(raw[key])) {
      const made = make(r);
      made.id = useId(r.id);
      doc[key][doc[key].length - 1] = made;
    }
  };
  // 追加時と同じ検査（自分自身・重複・循環）を通す
  keep('couples', (r) => addCouple(doc, ref(r.a), ref(r.b), oneOf(r.status, Object.keys(COUPLE_STATUS), 'unconfirmed'), cleanText(r.note, LIMITS.relNote)));
  keep('parentLinks', (r) => addParent(doc, ref(r.parent), ref(r.child), oneOf(r.kind, Object.keys(PARENT_KIND), 'unconfirmed'), cleanText(r.note, LIMITS.relNote)));
  for (const r of list(raw.siblingLinks)) {
    if (ref(r.a) !== ref(r.b)) doc.siblingLinks.push({ id: useId(r.id), a: r.a, b: r.b, note: cleanText(r.note, LIMITS.relNote) });
  }
  doc.rootId = people.has(raw.rootId) ? raw.rootId : null;
  for (const k of Object.keys(doc.show)) if (typeof raw.show?.[k] === 'boolean') doc.show[k] = raw.show[k];
  doc.layout.dir = oneOf(raw.layout?.dir, ['LR', 'TB'], 'LR');
  doc.layout.boxWidth = oneOf(raw.layout?.boxWidth, [150, 180, 240], 180);
  doc.layout.manual = raw.layout?.manual === true;
  for (const id of people) {
    const q = raw.layout?.pos?.[id];
    const ok = (n) => Number.isFinite(n) && Math.abs(n) <= 100000;
    if (q && ok(q.x) && ok(q.y)) doc.layout.pos[id] = { x: q.x, y: q.y };
  }
  doc.page.paper = oneOf(raw.page?.paper, ['A4', 'A3'], 'A4');
  doc.page.orientation = oneOf(raw.page?.orientation, ['auto', 'portrait', 'landscape'], 'auto');
  doc.page.scale = oneOf(raw.page?.scale, ['auto', 50, 60, 70, 80, 90, 100, 120], 'auto');
  doc.page.minPt = oneOf(raw.page?.minPt, [6, 7, 8, 9], 7);
  doc.nextId = Math.max(0, ...[...ids].map((id) => Number(id.slice(1)))) + 1;
  return doc;
}
