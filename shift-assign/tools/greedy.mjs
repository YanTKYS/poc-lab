// 比較用：数理最適化を使わない、単純な割当。人が表を埋めるときの「回数の少ない人から順に入れる」に近い。
import { dayNumber, markOf, slotKey } from '../src/problem.js';
import { check, score } from '../src/check.js';
import { random } from '../src/samples.js';

/** 1回割り当てる。守れる人がいない枠は、空けたままにする（条件は破らない） */
function once(problem, r) {
  const mine = new Map(problem.staff.map((p) => [p.id, []]));
  const assign = new Map(problem.slots.map((s) => [slotKey(s), []]));
  const free = (p, s) => markOf(p, s) !== 'x' && mine.get(p.id).length < (p.max ?? Infinity)
    && mine.get(p.id).every((d) => Math.abs(d - dayNumber(s.date)) > problem.gap);
  const order = problem.slots.map((s) => ({ s, n: problem.staff.filter((p) => markOf(p, s) !== 'x').length + r() * 6 })).sort((a, b) => a.n - b.n);
  for (const { s } of order) for (let i = 0; i < s.need; i++) {
    const ids = assign.get(slotKey(s));
    const list = problem.staff.filter((p) => !ids.includes(p.id) && free(p, s) && (i >= s.exp || p.exp));
    if (!list.length) continue;
    // 経験者を後の枠に残すため、必要でないところでは経験者を後回しにする
    const cost = (p) => (markOf(p, s) === 'w' ? 100 : 0) + mine.get(p.id).length * 2 + (i >= s.exp && p.exp ? 1 : 0) + r() * 0.5;
    const best = list.map((p) => [cost(p), p]).sort((a, b) => a[0] - b[0])[0][1];
    ids.push(best.id); mine.get(best.id).push(dayNumber(s.date));
  }
  return assign;
}
/** 並べ方を変えて繰り返し、いちばん良いものを返す */
export function greedy(problem, tries = 1, seed = 1) {
  const r = random(seed);
  let best = null;
  for (let i = 0; i < tries; i++) {
    const result = check(problem, once(problem, r));
    const s = { missing: result.violations.length, spread: result.spread, ...score(result) };
    const value = [s.missing, s.wishes, s.squares];
    if (!best || value.some((v, k) => v < best.value[k] && value.slice(0, k).every((u, j) => u === best.value[j]))) best = { ...s, value };
  }
  return best;
}
