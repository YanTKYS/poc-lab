// 図のデータ（人物・婚姻等・親子・同居世帯・関係機関・支援関係）と、その追加・変更・削除、読込時の検査。
// 描画や画面には依存しない。

export const FORMAT = 'family-support-diagram';
export const VERSION = 1;

export const GENDERS = { male: '男性', female: '女性', unknown: '不明・未記入', unborn: '妊娠中（胎児）' };
export const UNION_TYPES = { married: '婚姻', partner: '内縁・同棲' };
export const UNION_STATUS = { current: '継続中', separated: '別居', divorced: '離婚・解消' };
export const CHILD_TYPES = { birth: '実子', adopted: '養子', foster: '里子' };
export const LINK_TYPES = { strong: '強い関係', normal: '普通の関係', weak: '希薄な関係', conflict: 'ストレス・葛藤のある関係' };
export const ARROWS = { none: '矢印なし', to: '→ 相手へ', from: '← 相手から', both: '⇄ 双方向' };
export const ORG_KINDS = {
  relative: '親族・知人', school: '学校・保育', medical: '医療機関', welfare: '福祉サービス',
  government: '行政機関', community: '地域', other: 'その他',
};
export const VIEWS = { genogram: 'ジェノグラム', ecomap: 'エコマップ', combined: '組合せ' };
export const PAPERS = { a4l: 'A4 横', a4p: 'A4 縦', a3l: 'A3 横' };
export const MARKS = {
  deceased: { cross: '×印', fill: '塗りつぶし' },
  unknown: { triangle: '△', round: '角の丸い四角' },
  conflict: { ticks: '線に短い横線', zigzag: 'ギザギザ線' },
};

/** 利用者の操作で直せる誤り。画面にそのまま表示する。 */
export class UserError extends Error {}

export function emptyDoc() {
  return {
    format: FORMAT, version: VERSION, title: '', date: '', memo: '', view: 'genogram', paper: 'a4l',
    people: [], unions: [], parentage: [], households: [], orgs: [], links: [],
    show: { name: true, age: true, birth: false, note: true },
    marks: { deceased: 'cross', unknown: 'triangle', conflict: 'ticks' },
    // 位置。family はジェノグラムと組合せの人物、ecomap はエコマップの全要素、combined は組合せの関係機関
    pos: { family: {}, ecomap: {}, combined: {} },
    // 文字の移動量（図ごと）
    labels: { genogram: {}, ecomap: {}, combined: {} },
    // true の間は、人物や関係を追加するたびに全体を自動配置する。手で動かすと false になる
    auto: { family: true, ecomap: true, combined: true },
  };
}

const LISTS = ['people', 'unions', 'parentage', 'households', 'orgs', 'links'];
export const byId = (list, id) => list.find((v) => v.id === id);
export const find = (doc, id) => { for (const k of LISTS) { const v = byId(doc[k], id); if (v) return v; } return undefined; };

function newId(doc, prefix) {
  let max = 0;
  for (const k of LISTS) for (const v of doc[k]) max = Math.max(max, Number(v.id.slice(1)));
  return `${prefix}${max + 1}`;
}

export function personName(doc, id) {
  const i = doc.people.findIndex((p) => p.id === id);
  return i < 0 ? '' : doc.people[i].name.trim().replace(/\s+/g, ' ') || `人物${i + 1}（名前なし）`;
}
export function nodeName(doc, id) {
  if (id[0] === 'p') return personName(doc, id);
  const h = byId(doc.households, id);
  if (h) return h.label.trim() || `世帯（${h.members.map((m) => personName(doc, m)).join('・') || '構成員なし'}）`;
  const o = byId(doc.orgs, id);
  return o ? o.name.trim().replace(/\s+/g, ' ') || `関係機関（名前なし）` : '';
}

export const parentIds = (doc, c) => {
  if (c.parent) return [c.parent];
  const u = byId(doc.unions, c.union);
  return [u.a, u.b];
};
const sourceKey = (c) => c.union || c.parent;

// ---- 追加 ----
export function addPerson(doc, values = {}) {
  const p = { id: newId(doc, 'p'), name: '', gender: 'unknown', age: '', birth: '', deceased: false, death: '', focus: false, note: '', ...values };
  doc.people.push(p);
  return p;
}

export function addUnion(doc, a, b, values = {}) {
  if (a === b) throw new UserError('同じ人物どうしは、つなげません。');
  if (doc.unions.some((u) => (u.a === a && u.b === b) || (u.a === b && u.b === a))) {
    throw new UserError('この2人の婚姻・パートナー関係は登録済みです。復縁などの経過は、補足欄に書いてください。');
  }
  const u = { id: newId(doc, 'u'), a, b, type: 'married', status: 'current', note: '', ...values };
  doc.unions.push(u);
  return u;
}

function isAncestor(doc, ancestor, id, seen = new Set()) {
  if (ancestor === id) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  return doc.parentage.some((c) => c.child === id && parentIds(doc, c).some((p) => isAncestor(doc, ancestor, p, seen)));
}

/** 子を、二人（union）または一人の親（parent）につなぐ。 */
export function addChild(doc, child, source, type = 'birth') {
  const c = { id: newId(doc, 'c'), child, union: source.union || '', parent: source.parent || '', type };
  checkChild(doc, c);
  doc.parentage.push(c);
  return c;
}
function checkChild(doc, c) {
  const parents = parentIds(doc, c);
  if (parents.some((p) => isAncestor(doc, c.child, p))) throw new UserError('本人や子孫を、親にすることはできません。');
  if (doc.parentage.some((x) => x.id !== c.id && x.child === c.child && sourceKey(x) === sourceKey(c))) {
    throw new UserError('この親子関係は登録済みです。');
  }
}
/** 親子関係の親を付け替える。 */
export function moveChild(doc, id, source) {
  const c = byId(doc.parentage, id);
  const next = { ...c, union: source.union || '', parent: source.parent || '' };
  checkChild(doc, next);
  Object.assign(c, next);
}

export function addHousehold(doc, members = [], label = '') {
  const h = { id: newId(doc, 'h'), label, members: [...members] };
  doc.households.push(h);
  return h;
}
/** 支援関係の線がある世帯を、構成員なしにしない（線を描く場所がなくなり、図から消えるため）。 */
function keepMember(doc, h, person) {
  if (h.members.length !== 1 || h.members[0] !== person || !linksOf(doc, h.id).length) return;
  throw new UserError(`「${nodeName(doc, h.id)}」には支援関係の線があるため、最後の構成員は外せません。先に、別の構成員を加えるか、その線を削除してください。`);
}
export function setMember(doc, household, person, on) {
  const h = byId(doc.households, household);
  if (!on) keepMember(doc, h, person);
  h.members = h.members.filter((m) => m !== person);
  if (on) h.members.push(person);
  delete doc.pos.ecomap[person]; // 円の内外が変わるので、エコマップではこの人だけ置き直す
}

export function addOrg(doc, values = {}) {
  const o = { id: newId(doc, 'o'), name: '', kind: 'other', contact: '', ...values };
  doc.orgs.push(o);
  return o;
}
export const linksOf = (doc, id) => doc.links.filter((l) => l.from === id || l.to === id);
export function addLink(doc, from, to, values = {}) {
  if (from === to) throw new UserError('同じ相手どうしは、つなげません。');
  if (doc.households.some((h) => (h.id === from || h.id === to) && !h.members.length)) throw new UserError('構成員のいない世帯には、支援関係の線をつなげません。先に構成員を加えてください。');
  const l = { id: newId(doc, 'l'), from, to, type: 'normal', arrow: 'none', label: '', ...values };
  doc.links.push(l);
  return l;
}

// ---- 家族の追加（選択中の人物を起点にする） ----
const opposite = { male: 'female', female: 'male' };
export function addPartner(doc, id) {
  const p = addPerson(doc, { gender: opposite[byId(doc.people, id).gender] || 'unknown' });
  // 男性を先（左）にそろえる
  if (p.gender === 'male') addUnion(doc, p.id, id); else addUnion(doc, id, p.id);
  return p;
}
export function childSource(doc, id) {
  const unions = doc.unions.filter((u) => u.a === id || u.b === id);
  const u = unions.filter((v) => v.status !== 'divorced').pop() || unions.pop();
  return u ? { union: u.id } : { parent: id };
}
export function addChildOf(doc, id) {
  const p = addPerson(doc);
  addChild(doc, p.id, childSource(doc, id));
  return p;
}
export function addParents(doc, id) {
  const father = addPerson(doc, { gender: 'male' });
  const mother = addPerson(doc, { gender: 'female' });
  const u = addUnion(doc, father.id, mother.id);
  addChild(doc, id, { union: u.id });
  return father;
}
export function addSibling(doc, id) {
  let c = doc.parentage.find((x) => x.child === id);
  if (!c) { addParents(doc, id); c = doc.parentage.find((x) => x.child === id); }
  const p = addPerson(doc);
  addChild(doc, p.id, { union: c.union, parent: c.parent });
  return p;
}

// ---- 削除 ----
const drop = (doc, key, test) => { doc[key] = doc[key].filter((v) => !test(v)); };
const addChildOnce = (doc, child, parent, type) => {
  if (!doc.parentage.some((c) => c.child === child && c.parent === parent)) addChild(doc, child, { parent }, type);
};

/** 要素を消す。残る親子関係は失わないよう、残った親だけとの関係に置き換える。 */
export function remove(doc, id) {
  if (id[0] === 'p') {
    for (const h of doc.households) keepMember(doc, h, id);
    for (const u of doc.unions.filter((v) => v.a === id || v.b === id)) {
      const rest = u.a === id ? u.b : u.a;
      const kids = doc.parentage.filter((c) => c.union === u.id);
      drop(doc, 'parentage', (c) => c.union === u.id);
      for (const c of kids) if (c.child !== id) addChildOnce(doc, c.child, rest, c.type);
      drop(doc, 'unions', (v) => v.id === u.id);
    }
    drop(doc, 'parentage', (c) => c.child === id || c.parent === id);
    for (const h of doc.households) h.members = h.members.filter((m) => m !== id);
  }
  if (id[0] === 'u') {
    const u = byId(doc.unions, id);
    const kids = doc.parentage.filter((c) => c.union === id);
    drop(doc, 'parentage', (c) => c.union === id);
    for (const c of kids) for (const p of [u.a, u.b]) addChildOnce(doc, c.child, p, c.type);
  }
  for (const k of LISTS) drop(doc, k, (v) => v.id === id);
  drop(doc, 'links', (l) => l.from === id || l.to === id);
  for (const m of [...Object.values(doc.pos), ...Object.values(doc.labels)]) delete m[id];
}

// ---- 年齢 ----
const ERAS = { 明治: 1867, 大正: 1911, 昭和: 1925, 平成: 1988, 令和: 2018, M: 1867, T: 1911, S: 1925, H: 1988, R: 2018 };
/** 「2015-04-01」「平成27年4月1日」「H27.4.1」などを読む。年だけ・年月だけも可。読めなければ null。 */
export function parseDate(text) {
  const s = String(text).normalize('NFKC').trim().replace(/元年/, '1年');
  const m = /^(明治|大正|昭和|平成|令和|[MTSHR])?\s*(\d{1,4})(?:\s*[年./-]\s*(?:(\d{1,2})(?:\s*[月./-]\s*(?:(\d{1,2})\s*日?)?)?)?)?$/i.exec(s);
  if (!m || (!m[1] && m[2].length !== 4)) return null;
  const y = Number(m[2]) + (m[1] ? ERAS[m[1].toUpperCase()] : 0);
  const mo = m[3] ? Number(m[3]) : 0;
  const d = m[4] ? Number(m[4]) : 0;
  if (mo > 12 || d > 31) return null;
  return { y, m: mo, d };
}
/** 表示する年齢。入力した年齢を優先し、なければ作成日時点の満年齢を生年月日から計算する（死亡した人は計算しない）。 */
export function ageOf(doc, p) {
  if (p.age.trim()) return p.age.trim();
  if (p.deceased) return '';
  const b = parseDate(p.birth);
  const t = parseDate(doc.date);
  if (!b || !t || !b.d || !t.d) return '';
  const n = t.y - b.y - (t.m < b.m || (t.m === b.m && t.d < b.d) ? 1 : 0);
  return n >= 0 && n < 150 ? String(n) : '';
}
/** きょうだいを年長順に並べる。全員分の年齢か生年が分からなければ、登録順のまま。 */
export function byBirth(doc, ids) {
  const people = ids.map((id) => byId(doc.people, id));
  const births = people.map((p) => parseDate(p.birth));
  const ages = people.map((p) => (p.gender === 'unborn' ? -1 : /^\d+/.test(p.age.normalize('NFKC')) ? parseInt(p.age.normalize('NFKC'), 10) : NaN));
  let key;
  if (births.every(Boolean)) key = births.map((b) => b.y * 10000 + b.m * 100 + b.d);
  else if (ages.every((a) => !Number.isNaN(a))) key = ages.map((a) => -a);
  else return ids;
  return ids.map((id, i) => [id, key[i], i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((v) => v[0]);
}

// ---- 保存・読込 ----
export const serialize = (doc) => `${JSON.stringify(doc, null, 2)}\n`;

/** 保存ファイルを検査し、既知の項目だけを取り出す。1つでも不正があれば、欠落させずに読込を中止する。 */
export function parse(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new UserError('JSONとして読めないファイルです。'); }
  if (!raw || raw.format !== FORMAT) throw new UserError('このツールで保存したファイルではありません。');
  if (raw.version !== VERSION) throw new UserError(`対応していない保存形式です（version ${String(raw.version).slice(0, 10)}）。`);
  const bad = (what) => new UserError(`ファイルの内容に誤りがあります（${what}）。読み込みを中止しました。`);
  const str = (v, what, max = 2000) => { if (typeof v !== 'string' || v.length > max) throw bad(what); return v; };
  const bool = (v, what) => { if (typeof v !== 'boolean') throw bad(what); return v; };
  const pick = (v, options, what) => { if (typeof v !== 'string' || !Object.hasOwn(options, v)) throw bad(what); return v; };
  const list = (v, what) => { if (!Array.isArray(v) || v.length > 500) throw bad(what); return v; };
  const obj = (v, what) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(what); return v; };

  const doc = emptyDoc();
  for (const k of ['title', 'date', 'memo']) doc[k] = str(raw[k], k);
  doc.view = pick(raw.view, VIEWS, 'view');
  doc.paper = pick(raw.paper, PAPERS, 'paper');
  const ids = new Set();
  const id = (v, prefix) => {
    if (typeof v !== 'string' || !new RegExp(`^${prefix}[1-9]\\d{0,8}$`).test(v) || ids.has(v)) throw bad(`ID ${String(v).slice(0, 20)}`);
    ids.add(v);
    return v;
  };
  const ref = (v, prefixes) => { if (typeof v !== 'string' || !prefixes.includes(v[0]) || !ids.has(v)) throw bad(`参照先 ${String(v).slice(0, 20)}`); return v; };

  doc.people = list(raw.people, '人物').map((p) => ({
    id: id(p?.id, 'p'), name: str(p.name, '人物'), gender: pick(p.gender, GENDERS, '性別等'), age: str(p.age, '年齢'), birth: str(p.birth, '生年月日'),
    deceased: bool(p.deceased, '死亡'), death: str(p.death, '死亡'), focus: bool(p.focus, '対象者'), note: str(p.note, '注記'),
  }));
  for (const u of list(raw.unions, '婚姻')) {
    const made = { id: id(u?.id, 'u'), type: pick(u.type, UNION_TYPES, '婚姻'), status: pick(u.status, UNION_STATUS, '婚姻'), note: str(u.note, '婚姻') };
    addUnion(doc, ref(u.a, 'p'), ref(u.b, 'p'), made);
  }
  for (const c of list(raw.parentage, '親子')) {
    const made = { id: id(c?.id, 'c'), child: ref(c.child, 'p'), union: c.union ? ref(c.union, 'u') : '', parent: c.parent ? ref(c.parent, 'p') : '', type: pick(c.type, CHILD_TYPES, '親子') };
    if (Boolean(made.union) === Boolean(made.parent)) throw bad('親子');
    checkChild(doc, made);
    doc.parentage.push(made);
  }
  doc.households = list(raw.households, '世帯').map((h) => {
    const members = list(h?.members, '世帯').map((m) => ref(m, 'p'));
    if (new Set(members).size !== members.length) throw bad('世帯');
    return { id: id(h.id, 'h'), label: str(h.label, '世帯'), members };
  });
  doc.orgs = list(raw.orgs, '関係機関').map((o) => ({ id: id(o?.id, 'o'), name: str(o.name, '関係機関'), kind: pick(o.kind, ORG_KINDS, '関係機関'), contact: str(o.contact, '関係機関') }));
  for (const l of list(raw.links, '支援関係')) {
    const made = { id: id(l?.id, 'l'), from: ref(l.from, 'pho'), to: ref(l.to, 'pho'), type: pick(l.type, LINK_TYPES, '支援関係'), arrow: pick(l.arrow, ARROWS, '支援関係'), label: str(l.label, '支援関係') };
    if (made.from === made.to) throw bad('支援関係');
    doc.links.push(made); // 構成員のいない世帯への線も捨てずに読み込み、描けないことを画面で知らせる
  }
  for (const k of Object.keys(doc.show)) doc.show[k] = bool(raw.show?.[k], '表示設定');
  for (const k of Object.keys(doc.marks)) doc.marks[k] = pick(raw.marks?.[k], MARKS[k], '記号設定');
  for (const k of Object.keys(doc.auto)) doc.auto[k] = bool(raw.auto?.[k], '配置設定');
  const points = (from, to) => {
    for (const [key, v] of Object.entries(obj(from, '位置'))) {
      ref(key, 'pouchl');
      if (![v?.x, v?.y].every((n) => Number.isFinite(n) && Math.abs(n) < 1e5)) throw bad('位置');
      to[key] = { x: v.x, y: v.y };
    }
  };
  for (const k of Object.keys(doc.pos)) points(raw.pos?.[k], doc.pos[k]);
  for (const k of Object.keys(doc.labels)) points(raw.labels?.[k], doc.labels[k]);
  return doc;
}
