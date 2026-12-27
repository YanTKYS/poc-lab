// 条件を、HiGHS に渡す0-1整数計画の形にする。
//
// 変数  x[職員, 枠] … 担当すれば1。対応不可の組は変数を作らない
//       y[職員, j]  … 担当がj回目まであれば1。費用を 2j-1 にすると、合計が「回数の2乗」になり、偏るほど高くつく
// 厳守条件は制約の行に、希望と均等化は費用だけに入れる。厳守条件を費用で緩めることはしない。
import { dayNumber, markOf } from './problem.js';

/**
 * relax … 解なしの説明のときだけ使う。渡した条件を外した「仮の問題」を作る（割当案には使わない）。
 *   { shortage: true } 必要人数・経験者の不足を認め、その量を最小にする
 *   { exp | max | gap | unavailable: true } その条件を外す
 */
export function buildModel(problem, relax = {}) {
  const { staff, slots } = problem;
  const cost = []; const lower = []; const upper = []; const integer = [];
  const rows = []; const rowLower = []; const rowUpper = [];
  const col = (c, u, int = 1) => { cost.push(c); lower.push(0); upper.push(u); integer.push(int); return cost.length - 1; };
  const row = (entries, lo, hi) => { if (entries.length) { rows.push(entries); rowLower.push(lo); rowUpper.push(hi); } else if (lo > 0) { rows.push([[impossible(), 1]]); rowLower.push(lo); rowUpper.push(hi); } };
  // 候補が1人もいない枠。0に固定した変数を置き、解なしと判定させる
  let none = -1;
  const impossible = () => { if (none < 0) none = col(0, 0, 0); return none; };

  const total = slots.reduce((a, s) => a + s.need, 0);
  const x = []; // { person, slot, col }
  const shortage = [];
  const levels = [];
  const bySlot = slots.map(() => []);
  const byPerson = staff.map(() => []);
  let wishCount = 0;
  staff.forEach((p, i) => slots.forEach((s, k) => {
    const mark = markOf(p, s);
    if (mark === 'x' && !relax.unavailable) return;
    const v = { person: i, slot: k, wish: mark === 'w', col: col(0, 1) };
    if (v.wish) wishCount += 1;
    x.push(v); bySlot[k].push(v); byPerson[i].push(v);
  }));

  slots.forEach((s, k) => {
    const all = bySlot[k].map((v) => [v.col, 1]);
    const experienced = bySlot[k].filter((v) => staff[v.person].exp).map((v) => [v.col, 1]);
    if (relax.shortage) {
      s = { ...s, short: col(total + 1, s.need), shortExp: s.exp ? col(1, s.exp) : -1 };
      all.push([s.short, 1]);
      if (s.exp) experienced.push([s.shortExp, 1]);
      shortage.push(s);
    }
    row(all, s.need, s.need);
    if (s.exp && !relax.exp) row(experienced, s.exp, Infinity);
  });

  let most = 0;
  byPerson.forEach((list, i) => {
    const byDay = new Map();
    for (const v of list) { const d = dayNumber(slots[v.slot].date); byDay.set(d, [...(byDay.get(d) ?? []), v]); }
    const days = [...byDay.keys()].sort((a, b) => a - b);
    // 1日1枠と間隔は、「続く(あける日数+1)日のうち、担当は1回まで」という1つの形になる
    const span = relax.gap ? 0 : problem.gap;
    let last = -1;
    days.forEach((d, n) => {
      let end = n;
      while (end + 1 < days.length && days[end + 1] <= d + span) end += 1;
      if (end === last) return; // 前の行に含まれている
      last = end;
      const entries = days.slice(n, end + 1).flatMap((k) => byDay.get(k).map((v) => [v.col, 1]));
      if (entries.length > 1) row(entries, -Infinity, 1);
    });
    const max = relax.max || staff[i].max === null ? Infinity : staff[i].max;
    const top = Math.min(max, days.length);
    most = Math.max(most, top);
    levels.push({ list, top });
  });

  if (Object.keys(relax).length) {
    for (const { list, top } of levels) if (top < list.length) row(list.map((v) => [v.col, 1]), -Infinity, top);
  } else {
    // 2つの目的は、優先するほうの1の差が、もう一方の差の全部より重くなるように重みを付ける（どちらも整数）
    const wishWeight = problem.priority === 'wish' ? total * most + 1 : 1;
    const evenWeight = problem.priority === 'wish' ? 1 : Math.min(total, wishCount) + 1;
    for (const v of x) if (v.wish) cost[v.col] = wishWeight;
    for (const { list, top } of levels) if (list.length) row([...list.map((v) => [v.col, 1]), ...Array.from({ length: top }, (_, j) => [col((2 * j + 1) * evenWeight, 1, 0), -1])], 0, 0);
  }

  const starts = [0]; const indices = []; const values = [];
  for (const r of rows) { for (const [c, v] of r) { indices.push(c); values.push(v); } starts.push(indices.length); }
  return {
    x, shortage,
    data: {
      numCols: cost.length, numRows: rows.length, colCost: cost, colLower: lower, colUpper: upper, rowLower, rowUpper, integrality: integer,
      matrix: { format: 'csr', numRows: rows.length, numCols: cost.length, starts, indices, values },
    },
  };
}
