// HiGHS を動かし、結果を「最適・実行可能・時間切れ・解なし・エラー」に分ける。ワーカーと Node の両方から使う。
import { slotKey } from './problem.js';
import { check, score } from './check.js';
import { buildModel } from './model.js';
import { countFacts } from './diagnose.js';

/** 1回だけ解く。{ status, values, seconds } */
function run(highs, data, timeLimit, options = {}) {
  const S = highs.constants.modelStatus;
  const model = highs.createModel(data);
  try {
    // 目的の値は必ず整数なので、上下の差が1未満なら最適と言い切れる
    model.options.set({ output_flag: false, time_limit: timeLimit, mip_rel_gap: 0, mip_abs_gap: 0.99, ...options });
    const t = performance.now();
    const { modelStatus } = model.run();
    const seconds = (performance.now() - t) / 1000;
    const feasible = model.info.get('primal_solution_status') === 2;
    const status = modelStatus === S.optimal && feasible ? 'optimal'
      // すべての変数に上下限があるので、「解なし、または非有界」は解なしを意味する
      : modelStatus === S.infeasible || modelStatus === S.unboundedOrInfeasible ? 'infeasible'
        : modelStatus === S.timeLimit ? (feasible ? 'feasible' : 'timeout') : 'error';
    return { status, code: modelStatus, seconds, values: feasible ? model.getSolution().colValue : null, bound: feasible ? model.info.get('mip_dual_bound') : null, objective: feasible ? model.getObjectiveValue() : null };
  } finally { model.dispose(); }
}

/**
 * 割当案を作る。status:
 *   optimal    … 厳守条件をすべて守り、これより良い案がないことまで確かめた
 *   feasible   … 時間切れ。厳守条件は守っているが、もっと良い案があるかもしれない
 *   timeout    … 時間切れで、案が見つからなかった（案がないとは言えない）
 *   infeasible … 条件を全部守る割当は存在しない
 *   error      … 計算の異常、または検査で違反が見つかった
 */
export function solve(highs, problem, timeLimit = 10) {
  const built = buildModel(problem);
  const r = run(highs, built.data, timeLimit);
  const base = { status: r.status, seconds: r.seconds, size: { cols: built.data.numCols, rows: built.data.numRows } };
  if (r.status === 'infeasible') return { ...base, diagnosis: diagnose(highs, problem, timeLimit) };
  if (r.status === 'error') return { ...base, message: `計算が途中で止まりました（HiGHS の状態コード ${r.code}）` };
  if (r.status === 'timeout') return base;
  const assign = new Map(problem.slots.map((s) => [slotKey(s), []]));
  for (const v of built.x) if (r.values[v.col] > 0.5) assign.get(slotKey(problem.slots[v.slot])).push(problem.staff[v.person].id);
  const result = check(problem, assign);
  if (result.violations.length) return { ...base, status: 'error', message: `計算結果が条件に合わないため、使いません（${result.violations[0].text}）` };
  return { ...base, assign, score: score(result), objective: r.objective, bound: r.bound };
}

/** 解なしの説明。条件を外した仮の問題も解くが、その割当は返さない */
export function diagnose(highs, problem, timeLimit = 10) {
  const facts = countFacts(problem);
  const end = performance.now() + timeLimit * 1000;
  const left = () => Math.max(0.1, (end - performance.now()) / 1000);
  const built = buildModel(problem, { shortage: true });
  const r = run(highs, built.data, left());
  let shortage = null;
  if (r.status === 'optimal') {
    const n = (c) => (c < 0 ? 0 : Math.round(r.values[c]));
    const places = built.shortage.map((s) => ({ date: s.date, frame: s.frame, need: n(s.short), exp: n(s.shortExp) })).filter((s) => s.need || s.exp);
    shortage = { need: places.reduce((a, p) => a + p.need, 0), exp: places.reduce((a, p) => a + p.exp, 0), places };
  }
  const active = [
    ['max', problem.staff.some((p) => p.max !== null)], ['gap', problem.gap > 0], ['exp', problem.slots.some((s) => s.exp)],
    ['unavailable', problem.staff.some((p) => Object.values(p.marks).some((d) => Object.values(d).includes('x')))],
  ].filter(([, on]) => on).map(([rule]) => rule);
  // 目的を付けず、割り当てられるかどうかだけを見る
  const relaxed = active.map((rule) => ({ rule, status: run(highs, buildModel(problem, { [rule]: true }).data, left()).status }))
    .map(({ rule, status }) => ({ rule, solvable: status === 'optimal' || status === 'feasible' ? true : status === 'infeasible' ? false : null }));
  return { facts, shortage, relaxed };
}
