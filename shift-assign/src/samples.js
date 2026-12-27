// 架空の例題。氏名・日程・人数は、すべて作り物。乱数の種を固定し、毎回同じ問題になる。
import { fromDayNumber, dayNumber, setMark, weekday } from './problem.js';

export function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const FAMILY = ['青葉', '赤松', '浅黄', '石積', '泉川', '稲穂', '梅枝', '江波', '大楠', '岡辺', '霞野', '木漏', '桐生田', '草笛', '小波', '笹舟', '潮見', '白樺', '杉並木', '瀬音', '空野', '高嶺', '竹藪', '月岡', '椿原', '外海', '苗代', '波戸', '野菊', '花森'];
const GIVEN = ['一', '二葉', '三月', '四季', '五樹', '六花', '七海', '八雲', '九重', '十和'];
/** 架空の氏名。実在の人に当たりにくいよう、自然の言葉と数字の組合せにする */
export const fictionalName = (i) => `${FAMILY[i % FAMILY.length]} ${GIVEN[Math.floor(i / FAMILY.length) % GIVEN.length]}`;
export const range = (from, days) => Array.from({ length: days }, (_, i) => fromDayNumber(dayNumber(from) + i));
export const makeStaff = (count, make) => Array.from({ length: count }, (_, i) => ({ id: `s${i + 1}`, name: fictionalName(i), exp: false, max: null, marks: {}, ...make(i) }));

/** 印をばらまく。x・w は、1人1日あたりの確率 */
export function scatter(staff, dates, frames, seed, x, w) {
  const r = random(seed);
  for (const p of staff) for (const d of dates) {
    const v = r();
    if (v < x + w) setMark(p, d, frames.length > 1 && r() < 0.4 ? frames[Math.floor(r() * frames.length)] : '*', v < x ? 'x' : 'w');
  }
}

export function counter() {
  const dates = range('2027-05-01', 31).filter((d) => !'日土'.includes(weekday(d)) && !['2027-05-03', '2027-05-04', '2027-05-05'].includes(d));
  const frames = ['午前', '午後'];
  const staff = makeStaff(12, (i) => ({ exp: i % 3 === 0, max: i === 4 ? 3 : 8 }));
  scatter(staff, dates, frames, 11, 0.1, 0.08);
  return { gap: 0, priority: 'wish', staff, slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need: 2, exp: frame === '午前' ? 1 : 0 }))) };
}
export function month(count = 30, seed = 21) {
  const dates = range('2027-07-01', 31);
  const frames = ['日直', '宿直'];
  const staff = makeStaff(count, (i) => ({ exp: i % 3 === 0, max: 6 }));
  scatter(staff, dates, frames, seed, 0.12, 0.08);
  return { gap: 2, priority: 'wish', staff, slots: dates.flatMap((date) => ['日', '土'].includes(weekday(date)) ? frames.map((frame) => ({ date, frame, need: 2, exp: 1 })) : [{ date, frame: '宿直', need: 2, exp: 1 }]) };
}
export function election(count = 100, seed = 31) {
  const [eve, day] = ['2027-10-09', '2027-10-10'];
  const frames = ['第1投票所', '第2投票所', '第3投票所', '第4投票所', '第5投票所', '開票'];
  const staff = makeStaff(count, (i) => ({ exp: i % 4 === 0, max: 2 }));
  scatter(staff, [eve, day], frames, seed, 0.12, 0.1);
  return {
    gap: 0, priority: 'wish', staff,
    slots: [...frames.slice(0, 5).map((frame) => ({ date: eve, frame, need: 4, exp: 1 })), ...frames.map((frame) => ({ date: day, frame, need: frame === '開票' ? 24 : 8, exp: frame === '開票' ? 5 : 2 }))],
  };
}
export function impossible() {
  const dates = range('2027-05-10', 5);
  const staff = makeStaff(6, (i) => ({ exp: i < 2, max: 3 }));
  for (const p of staff.slice(0, 2)) setMark(p, dates[2], '*', 'x');
  setMark(staff[3], dates[4], '*', 'x');
  return { gap: 0, priority: 'wish', staff, slots: dates.flatMap((date) => ['午前', '午後'].map((frame) => ({ date, frame, need: 2, exp: frame === '午前' ? 1 : 0 }))) };
}
export const SAMPLES = {
  counter: { title: '窓口当番（12人・平日18日・午前午後）', make: counter },
  month: { title: '日直・宿直（30人・31日・2日あける）', make: () => month() },
  election: { title: '選挙事務（100人・2日・6か所）', make: () => election() },
  impossible: { title: '割り当てられない例（6人・5日）', make: impossible },
};
