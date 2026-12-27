// 解なしの原因のうち、数えるだけで「必ず足りない」と言えるものを探す。
// ここに出るものは確定した不足。何も出なくても、条件の組合せで解なしになることがある。
import { datesOf, dayNumber, markOf, shortDate, slotName } from './problem.js';

/** 間隔を守って担当できる最大の日数。早い日から順に取るのが最大になる */
function mostDays(days, gap) {
  let count = 0; let last = -Infinity;
  for (const d of days) if (d - last > gap) { count += 1; last = d; }
  return count;
}

export function countFacts(problem) {
  const { staff, slots, gap } = problem;
  const facts = [];
  const free = (p, s) => markOf(p, s) !== 'x';
  const sum = (list, f) => list.reduce((a, v) => a + f(v), 0);
  const kinds = [['人', 'need', staff], ['経験者', 'exp', staff.filter((p) => p.exp)]];
  const dates = datesOf(slots);
  const bad = new Set(); // 枠や日で足りないと分かった日。同じ不足を、広い範囲でもう一度言わない
  for (const [label, field, people] of kinds) {
    const unit = label === '人' ? '職員' : '経験者';
    for (const s of slots) {
      const n = people.filter((p) => (p.max !== 0) && free(p, s)).length;
      if (n < s[field]) { facts.push(`${slotName(s)}：${unit}が${s[field]}人必要ですが、入れるのは${n}人です。`); bad.add(field + s.date); }
    }
    for (const date of dates) {
      const list = slots.filter((s) => s.date === date);
      const need = sum(list, (s) => s[field]);
      const n = people.filter((p) => p.max !== 0 && list.some((s) => free(p, s))).length;
      if (n < need && !bad.has(field + date)) { facts.push(`${shortDate(date)}：全部の枠で${unit}が延べ${need}人必要ですが、その日に入れるのは${n}人です（1人1日1枠）。`); bad.add(field + date); }
    }
    if (gap) for (const date of dates) {
      const from = dayNumber(date);
      const list = slots.filter((s) => { const d = dayNumber(s.date); return d >= from && d <= from + gap; });
      if (new Set(list.map((s) => s.date)).size < 2 || list.some((s) => bad.has(field + s.date))) continue;
      const need = sum(list, (s) => s[field]);
      const n = people.filter((p) => p.max !== 0 && list.some((s) => free(p, s))).length;
      if (n < need) facts.push(`${shortDate(date)}から${gap + 1}日間：${unit}が延べ${need}人必要ですが、入れるのは${n}人です（${gap}日あけるため、この間は1人1回まで）。`);
    }
    const total = sum(slots, (s) => s[field]);
    const capacity = sum(people, (p) => Math.min(p.max ?? Infinity, mostDays(dates.filter((d) => slots.some((s) => s.date === d && free(p, s))).map(dayNumber), gap)));
    if (capacity < total) facts.push(`期間全体：${unit}が延べ${total}人必要ですが、上限${gap ? '・間隔' : ''}・対応不可を守ると、多くても延べ${capacity}人です。`);
  }
  return facts;
}
