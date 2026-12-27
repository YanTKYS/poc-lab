// 検証用の架空の問題と、総当たりの正解。測定（measure.mjs）と自動テストの両方で使う。
import { check, score } from '../src/check.js';
import { slotKey } from '../src/problem.js';
import { makeStaff, random, range, scatter } from '../src/samples.js';

/** 総当たり。全部の組合せを数え直し、最もよい目的の値を返す（割り当てられなければ null） */
export function bruteForce(problem) {
  const ids = problem.staff.map((p) => p.id);
  const choose = (n, from = 0) => (n === 0 ? [[]] : ids.slice(from).flatMap((id, i) => choose(n - 1, from + i + 1).map((rest) => [id, ...rest])));
  const options = problem.slots.map((s) => choose(s.need));
  const assign = new Map();
  let best = null;
  (function next(k) {
    if (k === problem.slots.length) {
      const result = check(problem, assign);
      if (result.violations.length) return;
      const s = score(result);
      const v = problem.priority === 'wish' ? [s.wishes, s.squares] : [s.squares, s.wishes];
      if (!best || v[0] < best[0] || (v[0] === best[0] && v[1] < best[1])) best = v;
      return;
    }
    for (const o of options[k]) { assign.set(slotKey(problem.slots[k]), o); next(k + 1); }
  }(0));
  return best;
}
export function tiny(seed) {
  const r = random(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const frames = ['午前', '午後'].slice(0, int(1, 2));
  const dates = range('2027-05-01', frames.length === 2 ? 2 : int(3, 4));
  const staff = makeStaff(int(4, 6), () => ({ exp: r() < 0.5, max: r() < 0.6 ? int(1, 3) : null }));
  scatter(staff, dates, frames, seed + 1000, 0.18, 0.25);
  return { gap: int(0, 2), priority: r() < 0.5 ? 'wish' : 'even', staff, slots: dates.flatMap((date) => frames.map((frame) => { const need = int(1, 2); return { date, frame, need, exp: int(0, 1) }; })) };
}
/** 間隔・人数・希望の組合せを変えた、ひっ迫しやすい31日分の問題 */
export function dense(seed) {
  const r = random(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const [n, gap, x, w, need, every, priority] = [pick([20, 30, 40, 60]), pick([1, 2, 3, 4]), pick([0.1, 0.2, 0.3, 0.4]), pick([0.3, 0.5, 0.6]), pick([1, 2, 3]), pick([2, 3, 4]), pick(['wish', 'even'])];
  const frames = ['A', 'B', 'C'].slice(0, pick([1, 2, 3]));
  const dates = range('2027-07-01', 31);
  const average = (31 * frames.length * need) / n;
  const staff = makeStaff(n, (i) => ({ exp: i % every === 0, max: Math.ceil(average * pick([1, 1.2, 1.5])) }));
  scatter(staff, dates, frames, seed + 5000, x, w);
  return { gap, priority, staff, slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need, exp: 1 }))) };
}
