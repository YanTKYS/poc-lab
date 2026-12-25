// 左側の入力欄。選択中の要素に応じた項目を作り、変更を change() に渡す。
import {
  addChild, addChildOf, addHousehold, addLink, addOrg, addParents, addPartner, addPerson, addSibling, addUnion, ARROWS, byId, CHILD_TYPES, childSource,
  GENDERS, LINK_TYPES, MARKS, moveChild, nodeName, ORG_KINDS, parentIds, personName, remove, setMember, UNION_STATUS, UNION_TYPES,
} from './model.js';

let seq = 0;
function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = v; else if (k.startsWith('data-') || k === 'for' || k === 'list') e.setAttribute(k, v); else e[k] = v;
  e.append(...children.flat(4).filter((c) => c !== null && c !== undefined && c !== false));
  return e;
}
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
const field = (label, control) => { control.id = `f${(seq += 1)}`; return [h('label', { for: control.id }, label), control]; };
const options = (map, value) => Object.entries(map).map(([v, t]) => { const o = new Option(t, v); o.selected = v === value; return o; });

export function renderPanel(root, ctx) {
  const { doc, selected, change, select } = ctx;
  const top = root.dataset.of === String(selected) ? root.scrollTop : 0;

  // 文字の欄は、入力のたびに図へ反映する（続けた入力は1回分の「元に戻す」にまとまる）
  const text = (label, id, key, more = {}) => {
    const input = h(more.rows ? 'textarea' : 'input', { value: (id ? byAny(doc, id) : doc)[key], autocomplete: 'off', maxLength: 500, ...more });
    input.addEventListener('input', () => {
      change((d) => { (id ? byAny(d, id) : d)[key] = input.value; }, { key: `${id}.${key}` });
      if (id === selected && (key === 'name' || key === 'label')) root.querySelector('h2').textContent = nodeName(ctx.current(), id);
    });
    return field(label, input);
  };
  const choice = (label, id, key, map) => {
    const s = h('select', {}, options(map, byAny(doc, id)[key]));
    s.addEventListener('change', () => change((d) => { byAny(d, id)[key] = s.value; }, { panel: true }));
    return field(label, s);
  };
  const check = (label, checked, fn, opt = { panel: true }) => {
    const c = h('input', { type: 'checkbox', checked });
    c.addEventListener('change', () => change((d) => fn(d, c.checked), opt));
    return h('label', { class: 'check' }, c, label);
  };
  /** 追加して、追加したものを選ぶ。 */
  const add = (fn) => { const made = change(fn, { structure: true }); if (made) select(made.id, true); };
  const removeButton = (id, label = '削除') => button(label, () => change((d) => remove(d, id), { structure: true }), 'danger');
  const goto = (id, note = '') => h('li', {}, h('button', { type: 'button', onclick: () => select(id) }, nodeName(doc, id), note ? h('small', {}, note) : null));
  const list = (items) => h('ul', { class: 'list' }, items);

  const unionCard = (u, me) => h('div', { class: `card${selected === u.id ? ' active' : ''}` },
    h('p', {}, me ? nodeName(doc, u.a === me ? u.b : u.a) : `${nodeName(doc, u.a)} ＝ ${nodeName(doc, u.b)}`),
    h('div', { class: 'pair' }, h('div', {}, choice('関係', u.id, 'type', UNION_TYPES)), h('div', {}, choice('状況', u.id, 'status', UNION_STATUS))),
    text('補足（例：H30離婚）', u.id, 'note'),
    doc.parentage.filter((c) => c.parent === u.a || c.parent === u.b).map((c) => h('div', { class: 'buttons' }, button(`${personName(doc, c.child)}を、この2人の子にする`, () => change((d) => moveChild(d, c.id, { union: u.id }), { structure: true })))),
    h('div', { class: 'buttons' }, button('2人の子を追加', () => add((d) => { const p = addPerson(d); addChild(d, p.id, { union: u.id }); return p; })), removeButton(u.id, 'この関係を削除')));

  const childCard = (c) => {
    // 親は、登録済みの2人組か、1人だけを選べる
    const sources = Object.fromEntries([
      ...doc.unions.filter((u) => u.a !== c.child && u.b !== c.child).map((u) => [u.id, `${nodeName(doc, u.a)} と ${nodeName(doc, u.b)}`]),
      ...doc.people.filter((p) => p.id !== c.child).map((p) => [p.id, `${nodeName(doc, p.id)} のみ`]),
    ]);
    const s = h('select', {}, options(sources, c.union || c.parent));
    s.addEventListener('change', () => change((d) => moveChild(d, c.id, s.value[0] === 'u' ? { union: s.value } : { parent: s.value }), { structure: true }));
    return h('div', { class: `card${selected === c.id ? ' active' : ''}` },
      h('p', {}, `${nodeName(doc, c.child)}の親`), field('親', s), choice('続柄の種類', c.id, 'type', CHILD_TYPES),
      h('div', { class: 'buttons' }, removeButton(c.id, 'この親子関係を削除')));
  };

  const linkCard = (l, me) => {
    const arrows = me === l.to ? { ...ARROWS, to: '← 相手から', from: '→ 相手へ' } : me ? ARROWS : { ...ARROWS, to: `→ ${nodeName(doc, l.to)}へ`, from: `← ${nodeName(doc, l.from)}へ` };
    return h('div', { class: `card${selected === l.id ? ' active' : ''}` },
      h('p', {}, me ? nodeName(doc, l.from === me ? l.to : l.from) : `${nodeName(doc, l.from)} － ${nodeName(doc, l.to)}`),
      choice('線の種類', l.id, 'type', LINK_TYPES), choice('働きかけの方向', l.id, 'arrow', arrows), text('線に添える文字', l.id, 'label'),
      h('div', { class: 'buttons' }, removeButton(l.id, 'この線を削除')));
  };
  const nodes = (except) => Object.fromEntries([...doc.households.filter((v) => v.members.length), ...doc.people, ...doc.orgs].filter((v) => v.id !== except).map((v) => [v.id, nodeName(doc, v.id)]));
  const linkSection = (id) => {
    const empty = id[0] === 'h' && !byAny(doc, id).members.length;
    const others = nodes(id);
    const s = h('select', {}, options(others));
    return [
      h('h3', {}, '支援関係（エコマップの線）'),
      doc.links.filter((l) => l.from === id || l.to === id).map((l) => linkCard(l, id)),
      empty ? h('p', { class: 'hint' }, '支援関係の線は、構成員を加えるとつなげます。') : null,
      Object.keys(others).length && !empty ? [field('つなぐ相手', s), h('div', { class: 'buttons' }, button('線を追加', () => change((d) => { addLink(d, id, s.value); }, { structure: true })))] : null,
      id[0] === 'o' || empty ? null : h('div', { class: 'buttons' }, button('関係機関・関係者を追加してつなぐ', () => add((d) => { const o = addOrg(d); addLink(d, o.id, id); return o; }))),
    ];
  };

  const personPanel = (p) => {
    const id = p.id;
    const relation = h('select', {}, options({ partner: '配偶者・パートナー', child: '子', parent: '親' }));
    const other = h('select', {}, options(Object.fromEntries(doc.people.filter((v) => v.id !== id).map((v) => [v.id, nodeName(doc, v.id)]))));
    const connect = () => change((d) => {
      const v = other.value;
      if (relation.value === 'partner') addUnion(d, id, v);
      else if (relation.value === 'child') addChild(d, v, childSource(d, id));
      else addChild(d, id, childSource(d, v));
    }, { structure: true });
    const unions = doc.unions.filter((u) => u.a === id || u.b === id);
    const parents = doc.parentage.filter((c) => c.child === id);
    const children = doc.parentage.filter((c) => parentIds(doc, c).includes(id));
    return [
      h('h2', {}, personName(doc, id)),
      text('氏名または識別名（任意）', id, 'name', { placeholder: '例：母、長男、Aさん' }),
      choice('性別等の記号', id, 'gender', GENDERS),
      h('div', { class: 'pair' }, h('div', {}, text('年齢（任意）', id, 'age', { maxLength: 10 })), h('div', {}, text('生年月日（任意）', id, 'birth', { maxLength: 30, placeholder: 'H27.4.1' }))),
      h('p', { class: 'hint' }, '年齢が空欄なら、生年月日と作成日から計算して表示します。'),
      check('対象者（本人）として二重の記号で示す', p.focus, (d, v) => { byAny(d, id).focus = v; }),
      check('死亡', p.deceased, (d, v) => { byAny(d, id).deceased = v; }),
      p.deceased ? text('死亡の補足（例：R3死亡）', id, 'death') : null,
      text('注記（任意）', id, 'note', { rows: 2 }),
      h('h3', {}, '家族を追加'),
      h('div', { class: 'buttons' }, button('配偶者・パートナー', () => add((d) => addPartner(d, id))), button('子', () => add((d) => addChildOf(d, id))), button('父母', () => add((d) => addParents(d, id))), button('きょうだい', () => add((d) => addSibling(d, id)))),
      doc.people.length > 1 ? h('details', {}, h('summary', {}, '登録済みの人物とつなぐ'),
        h('div', { class: 'pair' }, h('div', {}, field('相手は', relation)), h('div', {}, field('人物', other))), h('div', { class: 'buttons' }, button('つなぐ', connect))) : null,
      unions.length || parents.length || children.length ? h('h3', {}, '家族関係') : null,
      unions.map((u) => unionCard(u, id)), parents.map((c) => childCard(c)),
      children.length ? [h('p', { class: 'hint' }, '子'), list(children.map((c) => goto(c.child, CHILD_TYPES[c.type])))] : null,
      h('h3', {}, '同居世帯'),
      doc.households.map((v) => check(nodeName(doc, v.id), v.members.includes(id), (d, on) => setMember(d, v.id, id, on), { structure: true })),
      h('div', { class: 'buttons' }, button('この人の世帯を新しく作る', () => add((d) => { delete d.pos.ecomap[id]; return addHousehold(d, [id]); }))),
      linkSection(id),
      h('h3', {}, 'この人物の削除'), h('div', { class: 'buttons' }, button('人物を削除', ctx.remove, 'danger')),
    ];
  };
  const orgPanel = (o) => [
    h('h2', {}, nodeName(doc, o.id)), text('名称', o.id, 'name', { placeholder: '例：○○小学校' }), choice('種別', o.id, 'kind', ORG_KINDS), text('担当者・補足（任意）', o.id, 'contact'),
    linkSection(o.id), h('h3', {}, 'この関係機関・関係者の削除'), h('div', { class: 'buttons' }, button('関係機関・関係者を削除', ctx.remove, 'danger')),
  ];
  const homePanel = (v) => [
    h('h2', {}, nodeName(doc, v.id)), text('世帯の名前（任意）', v.id, 'label'),
    h('h3', {}, '同居している人'), doc.people.map((p) => check(nodeName(doc, p.id), v.members.includes(p.id), (d, on) => setMember(d, v.id, p.id, on), { structure: true })),
    linkSection(v.id), h('h3', {}, 'この世帯の囲みの削除'), h('p', { class: 'hint' }, '人物は残ります。'), h('div', { class: 'buttons' }, button('世帯の囲みを削除', ctx.remove, 'danger')),
  ];

  const overview = () => {
    const mark = (label, key) => { const s = h('select', {}, options(MARKS[key], doc.marks[key])); s.addEventListener('change', () => change((d) => { d.marks[key] = s.value; })); return field(label, s); };
    const show = (label, key) => check(label, doc.show[key], (d, v) => { d.show[key] = v; }, {});
    return [
      h('h2', {}, '追加する'),
      h('div', { class: 'buttons' },
        button('人物を追加', () => add((d) => addPerson(d, { focus: !d.people.length })), doc.people.length ? '' : 'primary'),
        button('関係機関・関係者を追加', () => add((d) => addOrg(d))),
        doc.people.length ? button('同居世帯を追加', () => add((d) => addHousehold(d))) : null),
      doc.people.length ? [h('h3', {}, `人物（${doc.people.length}）`), list(doc.people.map((p) => goto(p.id, [p.focus && '対象者', p.deceased && '死亡'].filter(Boolean).join('・'))))] : null,
      doc.households.length ? [h('h3', {}, `同居世帯（${doc.households.length}）`), list(doc.households.map((v) => goto(v.id, `${v.members.length}人`)))] : null,
      doc.orgs.length ? [h('h3', {}, `関係機関・関係者（${doc.orgs.length}）`), list(doc.orgs.map((o) => goto(o.id, ORG_KINDS[o.kind])))] : null,
      h('h3', {}, '図の情報'), text('表題', '', 'title'), text('作成日', '', 'date', { maxLength: 30 }), text('備考（図の下に印刷）', '', 'memo', { rows: 2, maxLength: 1000 }),
      h('h3', {}, '図に出す文字'), show('氏名・識別名', 'name'), show('年齢', 'age'), show('生年月日', 'birth'), show('注記', 'note'),
      h('h3', {}, '記号の描き方'), h('p', { class: 'hint' }, '分野や機関の様式に合わせて選べます。'), mark('死亡', 'deceased'), mark('性別不明・未記入', 'unknown'), mark('ストレス・葛藤のある関係', 'conflict'),
    ];
  };

  const item = selected && byAny(doc, selected);
  const body = !item ? overview() : { p: personPanel, o: orgPanel, h: homePanel, u: (u) => [h('h2', {}, '婚姻・パートナー関係'), unionCard(u)], c: (c) => [h('h2', {}, '親子関係'), childCard(c)], l: (l) => [h('h2', {}, '支援関係の線'), linkCard(l)] }[selected[0]](item);
  root.replaceChildren(...[item ? button('← 一覧へ戻る', () => select(null), 'back') : null, ...body].flat(4).filter(Boolean));
  root.dataset.of = String(selected);
  root.scrollTop = top;
}

const KEYS = { p: 'people', u: 'unions', c: 'parentage', h: 'households', o: 'orgs', l: 'links' };
const byAny = (doc, id) => byId(doc[KEYS[id[0]]], id);
