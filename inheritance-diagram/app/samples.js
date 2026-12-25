// 検証用の見本。氏名・住所・日付はすべて架空。
import { addCouple, addParent, addSibling, newDoc, newPerson } from './model.js';

function start(title) {
  const doc = newDoc();
  doc.title = title;
  doc.note = '架空の見本です。';
  const P = (name, role, birth, death, more = {}) => newPerson(doc, { name, role, ...(birth && { birth }), ...(death && { death }), ...more });
  const kids = (parents, list, kind = 'birth', note = '') => list.forEach((c) => parents.forEach((p) => addParent(doc, p.id, c.id, kind, note)));
  const pair = (a, b, status, note) => addCouple(doc, a.id, b.id, status, note);
  return { doc, P, kids, pair };
}

function basic() {
  const { doc, P, kids, pair } = start('相続関係説明図（見本1 配偶者と子）');
  const r = P('見本 太郎', '', '昭和12年3月5日', '令和7年10月2日', { address: '架空県見本市中央一丁目1番1号', domicile: '架空県見本市中央一丁目1番' });
  const w = P('見本 花子', '妻', '昭和15年8月20日', null, { address: '架空県見本市中央一丁目1番1号' });
  const a = P('見本 一郎', '長男', '昭和40年1月15日', null, { address: '架空県例示町南二丁目3番' });
  const b = P('試験 さくら', '長女', '昭和43年6月30日', null, { note: '婚姻により氏を変更' });
  const c = P('見本 二郎', '二男', '昭和46年11月3日', null);
  pair(r, w, 'married', '昭和38年4月1日 婚姻');
  kids([r, w], [a, b, c]);
  return doc;
}

function remarried() {
  const { doc, P, kids, pair } = start('相続関係説明図（見本2 再婚・養子）');
  const r = P('架空 健一', '', '昭和23年5月10日', '令和8年2月14日');
  const w1 = P('仮名 春子', '前妻', '昭和25年2月2日', null);
  const w2 = P('架空 夏江', '妻', '昭和30年9月9日', null);
  const a = P('仮名 大輔', '長男', '昭和50年7月7日', null);
  const b = P('架空 美咲', '長女', '平成2年12月1日', null);
  const s = P('架空 翔太', '養子', '昭和58年3月21日', null);
  const f = P('例示 正', '夏江の前夫', null, null, { birth: { state: 'unknown', text: '' }, death: { state: 'unconfirmed', text: '' } });
  pair(r, w1, 'divorced', '昭和56年6月30日');
  pair(r, w2, 'married', '昭和62年5月5日 婚姻');
  pair(w2, f, 'divorced', '昭和60年ごろ');
  kids([r, w1], [a]);
  kids([r, w2], [b]);
  kids([w2, f], [s]);
  addParent(doc, r.id, s.id, 'adoptive', '昭和62年5月5日 縁組');
  return doc;
}

function generations3() {
  const { doc, P, kids, pair } = start('相続関係説明図（見本3 死亡した子とその子）');
  const r = P('例示 ウメ', '', '大正14年4月18日', '令和6年8月30日');
  const h = P('例示 松蔵', '夫', '大正10年1月1日', '平成5年12月24日');
  const a = P('例示 勝', '長男', '昭和23年6月6日', '平成30年3月3日');
  const aw = P('例示 和子', '長男の妻', '昭和26年10月10日', null);
  const a1 = P('例示 誠', '孫', '昭和52年5月25日', null, { legal: '亡 勝の長男として戸籍で確認' });
  const a2 = P('仮称 直美', '孫', '昭和55年2月11日', null, { legal: '亡 勝の長女として戸籍で確認' });
  const b = P('試験 幸子', '長女', '昭和27年9月23日', null, { legal: '相続放棄 申述受理通知書の写しを確認' });
  const c = P('例示 稔', '二男', '昭和30年7月7日', '令和7年1月15日', { note: '被相続人より後に死亡' });
  const cw = P('例示 洋子', '二男の妻', '昭和33年3月3日', null);
  const c1 = P('例示 拓也', '孫', '昭和62年8月8日', null);
  const g1 = P('例示 ひなた', 'ひ孫', '平成22年4月4日', null);
  pair(r, h, 'married');
  pair(a, aw, 'married');
  pair(c, cw, 'married');
  kids([r, h], [a, b, c]);
  kids([a, aw], [a1, a2]);
  kids([c, cw], [c1]);
  kids([a1], [g1]);
  return doc;
}

function collateral() {
  const { doc, P, kids, pair } = start('相続関係説明図（見本4 直系尊属・きょうだい）');
  const r = P('仮称 三郎', '', '昭和20年11月3日', '令和8年5月1日');
  const w = P('仮称 静', '妻', '昭和24年1月30日', null);
  const f = P('仮称 権蔵', '父', '明治44年2月11日', '昭和58年8月15日');
  const m = P('仮称 トメ', '母', '大正5年5月5日', '平成12年9月1日');
  const f2 = P('見本 フミ', '父の前妻', null, '昭和14年1月10日', { birth: { state: 'unconfirmed', text: '大正元年ごろ' } });
  const gf = P('仮称 与助', '祖父', null, null, { birth: { state: 'unknown', text: '' }, death: { state: 'unknown', text: '' } });
  const gm = P('仮称 ハル', '祖母', null, null, { birth: { state: 'unknown', text: '' }, death: { state: 'unknown', text: '' } });
  const b0 = P('仮称 一', '異母兄', '昭和10年3月3日', '平成20年6月6日');
  const b1 = P('試験 節子', '姉', '昭和17年7月17日', null);
  const b2 = P('仮称 五郎', '弟', '昭和25年12月12日', '令和2年2月2日');
  const n1 = P('仮称 亮', 'おい', '昭和40年4月14日', null);
  const n2 = P('仮称 恵', 'めい', '昭和54年10月1日', null);
  pair(r, w, 'married');
  pair(f, f2, 'married', '死別');
  pair(f, m, 'married');
  pair(gf, gm, 'married');
  kids([gf, gm], [f]);
  kids([f, f2], [b0]);
  kids([f, m], [b1, r, b2]);
  kids([b0], [n1]);
  kids([b2], [n2]);
  const q = P('例示 菊', '祖母の妹', null, null);
  addSibling(doc, gm.id, q.id);
  doc.persons = [b0, b1, r, w, ...doc.persons.filter((p) => ![b0, b1, r, w].includes(p))]; // 年長順に並べる
  return doc;
}

function large() {
  const { doc, P, kids, pair } = start('相続関係説明図（見本5 人数が多い・長い氏名と注記）');
  const r = P('見本 太郎左衛門', '', '明治40年1月1日', '昭和60年1月1日');
  const w = P('見本 キク', '妻', '明治45年2月2日', '平成3年3月3日');
  pair(r, w, 'married');
  const order = ['長', '二', '三', '四', '五', '六'];
  order.forEach((o, i) => {
    const son = i % 2 === 0;
    const c = P(i === 3 ? '東西南北架空見本長山田 ながいなまえのすけ' : `見本 ${'甲乙丙丁戊己'[i]}`, `${o}${son ? '男' : '女'}`, `昭和${5 + i * 3}年4月${i + 1}日`, i < 4 ? `平成${10 + i}年5月${i + 1}日` : null);
    const s = P(`見本 ${'子丑寅卯辰巳'[i]}`, `${o}${son ? '男の妻' : '女の夫'}`, null, null);
    pair(c, s, 'married');
    kids([r, w], [c]);
    for (let k = 0; k < 2 + (i % 2); k++) {
      const g = P(`見本 ${'甲乙丙丁戊己'[i]}${'一二三'[k]}`, '孫', `昭和${35 + i * 2 + k}年6月${k + 1}日`, null);
      if (i === 1 && k === 0) g.note = '長い注記の見本。戸籍の附票の写しで住所の異動を確認したが、転出先の市区町村からの回答を待っているため、現在の住所は未確認。';
      kids([c, s], [g]);
    }
  });
  return doc;
}

export const SAMPLES = [
  { name: '見本1 配偶者と子', make: basic },
  { name: '見本2 再婚・養子', make: remarried },
  { name: '見本3 死亡した子とその子（複数世代）', make: generations3 },
  { name: '見本4 直系尊属・きょうだい', make: collateral },
  { name: '見本5 人数が多い・長い文字', make: large },
];
