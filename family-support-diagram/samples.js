// 完全に架空のサンプル。実在の人物・団体・事例とは関係ない。
import { addChild, addHousehold, addLink, addOrg, addPerson, addUnion, emptyDoc } from './model.js';
import { arrange } from './layout.js';

const build = (title, view, fn) => () => {
  const doc = emptyDoc();
  Object.assign(doc, { title, view, date: '2026-04-01' });
  const person = (name, gender, age, more = {}) => addPerson(doc, { name, gender, age: String(age), ...more }).id;
  const union = (a, b, more) => addUnion(doc, a, b, more).id;
  const child = (source, ...ids) => ids.forEach((id) => addChild(doc, id, source[0] === 'u' ? { union: source } : { parent: source }));
  fn({ doc, person, union, child });
  arrange(doc);
  return doc;
};

export const SAMPLES = {
  basic: { label: '通常の世帯（3世代）', make: build('【架空】家族関係図 A世帯', 'genogram', ({ doc, person, union, child }) => {
    const gf = person('父方祖父', 'male', 74);
    const gm = person('父方祖母', 'female', 71);
    const mf = person('母方祖父', 'male', 73, { deceased: true, death: 'R3死亡' });
    const mm = person('母方祖母', 'female', 70, { note: '隣町で一人暮らし' });
    const f = person('父', 'male', 43, { note: '会社員' });
    const m = person('母', 'female', 41, { note: 'パート勤務' });
    const uncle = person('叔父', 'male', 38);
    const k1 = person('長女', 'female', 14);
    const k2 = person('長男', 'male', 10, { focus: true, note: '小学4年' });
    const k3 = person('次男', 'male', 6);
    child(union(gf, gm), f, uncle);
    child(union(mf, mm), m);
    child(union(f, m), k1, k2, k3);
    addHousehold(doc, [f, m, k1, k2, k3], 'A世帯');
  }) },
  blended: { label: '再婚・別居・養子を含む4世代', make: build('【架空】家族関係図 B世帯', 'genogram', ({ doc, person, union, child }) => {
    const ggm = person('曽祖母', 'female', 92, { note: '施設入所中' });
    const gf = person('祖父', 'male', 70, { deceased: true, death: 'H30死亡' });
    const gm = person('祖母', 'female', 68, { note: '主に家事を担う' });
    const m = person('母', 'female', 39);
    const aunt = person('叔母', 'female', 35, { note: '県外在住' });
    const ex = person('前夫', 'male', 42);
    const h = person('継父', 'male', 45, { note: '単身赴任中' });
    const exw = person('前妻', 'female', 44);
    const k1 = person('長男', 'male', 16, { note: '高校1年' });
    const k2 = person('長女', 'female', 12, { focus: true, note: '中学1年' });
    const k3 = person('次女', 'female', 3);
    const s1 = person('継父の長女', 'female', 18, { note: '前妻と同居' });
    const ad = person('養子', 'male', 8);
    person('', 'unborn', '', { note: '10月予定' });
    const baby = doc.people.at(-1).id;
    child(ggm, gm);
    child(union(gf, gm), m, aunt);
    child(union(ex, m, { status: 'divorced', note: 'H30離婚' }), k1, k2);
    child(union(exw, h, { status: 'divorced', note: 'H29離婚' }), s1);
    const now = union(h, m, { status: 'separated', note: 'R4再婚' });
    child(now, k3, baby);
    addChild(doc, ad, { union: now }, 'adopted');
    addHousehold(doc, [gm, m, k1, k2, k3, ad], 'B世帯（同居）');
    addHousehold(doc, [exw, s1], '');
  }) },
  support: { label: '複数の支援機関（エコマップ・組合せ）', make: build('【架空】支援関係図 C世帯', 'ecomap', ({ doc, person, union, child }) => {
    const gm = person('母方祖母', 'female', 66, { note: '市内別居' });
    const m = person('母', 'female', 37, { note: '療養中' });
    const f = person('父', 'male', 40);
    const k1 = person('長男', 'male', 13, { focus: true });
    const k2 = person('長女', 'female', 5);
    child(gm, m);
    child(union(f, m, { status: 'divorced', note: 'R5離婚' }), k1, k2);
    const home = addHousehold(doc, [m, k1, k2], 'C世帯').id;
    const org = (name, kind, contact = '') => addOrg(doc, { name, kind, contact }).id;
    const school = org('架空第一中学校', 'school', '担任・養護教諭');
    const nursery = org('あおぞら保育園', 'school');
    const clinic = org('まちなかクリニック', 'medical', '主治医');
    const office = org('こども家庭センター', 'government', '担当者X');
    const welfare = org('生活保護担当', 'government', 'ケースワーカー');
    const helper = org('訪問支援事業所', 'welfare');
    const cafe = org('こども食堂', 'community');
    org('民生委員・児童委員', 'community', '今後連携を予定');
    const link = (a, b, type, arrow, label = '') => addLink(doc, a, b, { type, arrow, label });
    link(school, k1, 'normal', 'to', '週1回の家庭訪問');
    link(nursery, k2, 'strong', 'both');
    link(clinic, m, 'weak', 'to', '通院が途絶えがち');
    link(office, home, 'strong', 'to', '月2回面談');
    link(welfare, home, 'normal', 'to');
    link(helper, m, 'conflict', 'none', '訪問を断ることがある');
    link(cafe, k1, 'normal', 'from', '自分から通う');
    link(gm, m, 'conflict', 'none');
    link(gm, k2, 'normal', 'to', '送迎');
    link(f, k1, 'weak', 'none', '年1回の面会');
  }) },
};
