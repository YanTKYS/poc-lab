// 架空の問題で、正しさ・時間・品質を測る。使い方（npm ci のあと）：
//   node shift-assign/tools/measure.mjs brute|sizes|tight|seeds|infeasible|dense [組 1〜4]
// dense は120問ずつの4組。1組で約1分かかる
import loadHighs from 'highs';
import { check } from '../src/check.js';
import { setMark } from '../src/problem.js';
import { SAMPLES, election, makeStaff, month, range, scatter } from '../src/samples.js';
import { solve } from '../src/solve.js';
import { greedy } from './greedy.mjs';
import { bruteForce, dense, tiny } from './problems.mjs';

const highs = await loadHighs();
const fixed = (n, d = 2) => n.toFixed(d);

const only = process.argv[2];
const part = (name) => only === name;
if (part('brute')) {
const N = 300;
const seen = { optimal: 0, infeasible: 0, wrong: 0 };
for (let i = 1; i <= N; i++) {
  const p = tiny(i);
  const best = bruteForce(p);
  const got = solve(highs, p);
  const v = got.score && (p.priority === 'wish' ? [got.score.wishes, got.score.squares] : [got.score.squares, got.score.wishes]);
  if (best ? got.status === 'optimal' && v[0] === best[0] && v[1] === best[1] : got.status === 'infeasible') seen[got.status] += 1; else { seen.wrong += 1; console.log('不一致', i, best, got); }
}
console.log(`総当たりとの照合 ${N}問：最適が一致 ${seen.optimal}、解なしが一致 ${seen.infeasible}、不一致 ${seen.wrong}\n`);
}

const head = () => console.log('| 問題 | 変数・制約 | 結果 | 秒 | 違反 | 希望に反する数 | 回数の差 | 単純な方法 1回（空き・希望・差） | 同 200回（大きい問題は3〜10回） |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
const line = (name, p, limit = 10, tries = 200) => {
  const r = solve(highs, p, limit);
  const c = r.assign && check(p, r.assign);
  const g = [1, tries].map((n) => { const s = greedy(p, n); return `${s.missing}・${s.wishes}・${s.spread}`; });
  console.log(`| ${name} | ${r.size.cols}・${r.size.rows} | ${r.status}${r.status === 'feasible' ? `（目的 ${r.objective}、下限 ${fixed(r.bound, 1)}）` : ''} | ${fixed(r.seconds)} | ${c ? c.violations.length : '—'} | ${c ? c.wishes.length : '—'} | ${c ? c.spread : '—'} | ${g[0]} | ${g[1]} |`);
  return r;
};
if (part('sizes')) {
head();
for (const s of Object.values(SAMPLES)) line(s.title, s.make());
line('日直・宿直（均等を優先）', { ...month(), priority: 'even' });
line('100人×2日 投票所', election());
const big = (() => { const dates = range('2027-07-01', 31); const frames = ['A', 'B', 'C']; const staff = makeStaff(100, (i) => ({ exp: i % 4 === 0, max: 12 })); scatter(staff, dates, frames, 51, 0.15, 0.3); return { gap: 1, priority: 'wish', staff, slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need: 7, exp: 2 }))) }; })();
line('100人×31日×3枠、希望3割・1日あける', big, 60, 10);
const huge = (() => { const dates = range('2027-07-01', 31); const frames = ['A', 'B', 'C', 'D']; const staff = makeStaff(300, (i) => ({ exp: i % 4 === 0, max: 12 })); scatter(staff, dates, frames, 52, 0.15, 0.3); return { gap: 1, priority: 'wish', staff, slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need: 15, exp: 3 }))) }; })();
line('300人×31日×4枠（画面の上限に近い）', huge, 60, 3);

}

/** 30人×31日×3枠（延べ186人、うち経験者93人）。経験者10人は上限いっぱい近くまで入らないと足りない */
const tight = (seed, { x, w, gap, exp = 10, other = 5 }) => {
  const dates = range('2027-07-01', 31); const frames = ['日勤', '準夜', '深夜'];
  const staff = makeStaff(30, (i) => ({ exp: i % 3 === 0, max: i % 3 === 0 ? exp : other }));
  scatter(staff, dates, frames, seed, x, w);
  return { gap, priority: 'wish', staff, slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need: 2, exp: 1 }))) };
};
if (part('tight')) {
head();
line('30人×31日×3枠、ひっ迫', tight(41, { x: 0.1, w: 0.1, gap: 0 }));
line('同、希望3割・1日あける', tight(42, { x: 0.1, w: 0.3, gap: 1 }));
line('同、希望3割・2日あける', tight(43, { x: 0.05, w: 0.3, gap: 2 }));
line('同、希望5割・2日あける', tight(44, { x: 0.05, w: 0.5, gap: 2 }));
line('同、均等を優先', { ...tight(44, { x: 0.05, w: 0.5, gap: 2 }), priority: 'even' });
line('同、対応不可2割・希望4割・1日あける', tight(45, { x: 0.2, w: 0.4, gap: 1, exp: 11, other: 6 }));
}

// 種を変えた30人×31日
if (part('seeds')) {
const all = [];
for (let i = 0; i < 100; i++) { const p = month(30, 100 + i); const r = solve(highs, p); const c = r.assign && check(p, r.assign); const g = i < 20 ? greedy(p, 200, i) : null; all.push({ s: r.seconds, st: r.status, v: c?.violations.length ?? 0, w: c?.wishes.length, q: r.score?.squares, d: c?.spread, g }); }
const sorted = all.map((a) => a.s).sort((a, b) => a - b);
const count = (f) => all.filter(f).length;
console.log(`\n日直・宿直 30人×31日を100問：最適 ${count((a) => a.st === 'optimal')}、解なし ${count((a) => a.st === 'infeasible')}、時間の中央値 ${fixed(sorted[50])}秒・最大 ${fixed(sorted[99])}秒、違反のある案 ${count((a) => a.v)}、回数の差 ${[...new Set(all.map((a) => a.d))].sort().join('/')}`);
console.log(`単純な方法（200回のうち最良）、はじめの20問：全部埋まった ${count((a) => a.g && !a.g.missing)}、最適と同じ値 ${count((a) => a.g && !a.g.missing && a.g.wishes === a.w && a.g.squares === a.q)}`);

}
// 解なし
if (part('infeasible')) {
const cut = (name, p) => { const t = performance.now(); const r = solve(highs, p); console.log(`\n${name}：${r.status}（説明まで ${fixed((performance.now() - t) / 1000)}秒）`); const d = r.diagnosis; if (d) { d.facts.slice(0, 3).forEach((f) => console.log(`  確定：${f}`)); if (d.facts.length > 3) console.log(`  確定：ほか${d.facts.length - 3}件`); console.log(`  不足の最小 ${d.shortage?.need}人・経験者${d.shortage?.exp}人、外すと成り立つ条件：${d.relaxed.map((q) => `${q.rule}=${q.solvable}`).join(' ')}`); } };
const p1 = month(); p1.staff.forEach((p) => { p.max = 2; }); cut('上限を2回にした', p1);
const p2 = month(); p2.staff.filter((p) => p.exp).forEach((p) => setMark(p, '2027-07-10', '*', 'x')); cut('経験者が全員入れない日', p2);
cut('7日あける', { ...month(), gap: 7 });
const p4 = month(); p4.staff = p4.staff.slice(0, 13); p4.staff.forEach((p) => { p.max = 7; }); p4.gap = 3; cut('13人だけにした', p4);
const p5 = election(); p5.slots.at(-1).need = 60; cut('開票60人', p5);
// 数えるだけでは見つからない例。Aさん・Bさんしか入れない3つの枠
const p6 = { gap: 0, priority: 'wish', staff: makeStaff(5, () => ({ exp: false })), slots: ['A', 'B', 'C', 'D'].map((frame) => ({ date: '2027-07-01', frame, need: 1, exp: 0 })) };
p6.staff.slice(2).forEach((p) => ['A', 'B', 'C'].forEach((f) => setMark(p, '2027-07-01', f, 'x'))); cut('3つの枠に入れる人が2人だけ', p6);
console.log(`\nメモリー（Node 全体）：${Math.round(process.memoryUsage().rss / 1e6)}MB`);
}
if (only === 'dense') {
  const from = (Number(process.argv[3] ?? 1) - 1) * 120 + 1;
  const all = Array.from({ length: 120 }, (_, i) => { const p = dense(from + i); const r = solve(highs, p); return { seed: from + i, status: r.status, s: r.seconds, bad: r.assign ? check(p, r.assign).violations.length : 0 }; }).sort((a, b) => b.s - a.s);
  const n = (status) => all.filter((a) => a.status === status).length;
  console.log(`種 ${from}〜${from + 119}：最適 ${n('optimal')}、解なし ${n('infeasible')}、時間切れ（案あり） ${n('feasible')}、時間切れ（案なし） ${n('timeout')}、エラー ${n('error')}、違反 ${all.filter((a) => a.bad).length}、1秒以内 ${all.filter((a) => a.s <= 1).length}`);
  console.log(`  時間のかかった順：${all.slice(0, 4).map((a) => `種${a.seed} ${fixed(a.s)}秒（${a.status}）`).join('、')}`);
}
