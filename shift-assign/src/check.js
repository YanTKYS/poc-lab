// 割当表の検査。計算に使った式（model.js）を使わず、割当表と条件だけから数え直す。
// 計算の直後にも、手で直したあとにも、条件を変えたあとにも、同じ検査を行う。
import { dayNumber, markOf, shortDate, slotKey, slotName } from './problem.js';

export const RULES = {
  need: '必要人数', exp: '経験者', unavailable: '対応不可', day: '1日1枠', max: '担当上限', gap: '間隔',
};

/**
 * assign: Map(枠のキー → 職員IDの配列)
 * violations = 厳守条件の違反。wishes = 希望（できれば避けたい）に反する割当で、違反ではない。
 */
export function check(problem, assign) {
  const people = new Map(problem.staff.map((p) => [p.id, p]));
  const violations = [];
  const wishes = [];
  const days = new Map(problem.staff.map((p) => [p.id, []]));
  const add = (rule, text, where = {}) => violations.push({ rule, text, ...where });
  for (const slot of problem.slots) {
    const key = slotKey(slot);
    const ids = assign.get(key) ?? [];
    const at = slotName(slot);
    if (new Set(ids).size !== ids.length) add('day', `${at}：同じ職員が2回入っています`, { key });
    if (ids.length < slot.need) add('need', `${at}：${slot.need - ids.length}人足りません（必要${slot.need}人・いま${ids.length}人）`, { key });
    if (ids.length > slot.need) add('need', `${at}：${ids.length - slot.need}人多くなっています（必要${slot.need}人・いま${ids.length}人）`, { key });
    const exp = ids.filter((id) => people.get(id)?.exp).length;
    if (exp < slot.exp) add('exp', `${at}：経験者が${slot.exp - exp}人足りません（必要${slot.exp}人・いま${exp}人）`, { key });
    for (const id of ids) {
      const p = people.get(id);
      if (!p) { add('need', `${at}：一覧にない職員が入っています`, { key }); continue; }
      days.get(id).push(slot);
      const mark = markOf(p, slot);
      if (mark === 'x') add('unavailable', `${at}：${p.name}さんは対応不可です`, { key, id });
      if (mark === 'w') wishes.push({ key, id, text: `${at}：${p.name}さんは「できれば避けたい」` });
    }
  }
  for (const p of problem.staff) {
    const mine = days.get(p.id).sort((a, b) => dayNumber(a.date) - dayNumber(b.date));
    if (p.max !== null && mine.length > p.max) add('max', `${p.name}さん：担当上限${p.max}回に対し${mine.length}回です`, { id: p.id });
    for (let i = 1; i < mine.length; i++) {
      const [a, b] = [mine[i - 1], mine[i]];
      const apart = dayNumber(b.date) - dayNumber(a.date);
      if (apart === 0) add('day', `${p.name}さん：${shortDate(a.date)}に「${a.frame}」と「${b.frame}」の両方に入っています`, { id: p.id, keys: [slotKey(a), slotKey(b)] });
      else if (apart <= problem.gap) add('gap', `${p.name}さん：${shortDate(a.date)}と${shortDate(b.date)}の間が${apart - 1}日しかあいていません（${problem.gap}日必要）`, { id: p.id, keys: [slotKey(a), slotKey(b)] });
    }
  }
  const counts = new Map([...days].map(([id, list]) => [id, list.length]));
  const values = [...counts.values()];
  return { violations, wishes, counts, spread: values.length ? Math.max(...values) - Math.min(...values) : 0 };
}

/** 目的の値。小さいほどよい。希望に反する数と、回数の2乗の合計（合計回数が同じなら、均等なほど小さい） */
export function score(result) {
  return { wishes: result.wishes.length, squares: [...result.counts.values()].reduce((a, n) => a + n * n, 0) };
}

/** その職員をその枠に入れると、新しく生じる違反（空なら入れられる） */
export function reasonsAgainst(problem, assign, id, key, before = check(problem, assign)) {
  const next = new Map(assign).set(key, [...(assign.get(key) ?? []), id]);
  const known = new Set(before.violations.map((v) => v.text));
  return check(problem, next).violations.filter((v) => v.id === id && !known.has(v.text));
}
