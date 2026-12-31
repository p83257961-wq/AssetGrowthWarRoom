import { monthDiff } from './format';
import { reachDates, simulate, type SimInput } from './simulate';
import type { Assume, PlanEvent } from './types';

/** 未來試算的預設假設。總覽的達標時間和「未來」頁用同一組，兩邊才不會講不一樣 */
export const START: Assume = { r: 7, vol: 16, add: null, grow: 0, years: 10, real: false };
export const autoAdd = (inflow: number) => Math.round(inflow / 5000) * 5000;
export const futureEvents = (list: PlanEvent[], cur: string) =>
  list.map((e) => ({ month: monthDiff(cur, e.at), amount: e.amount, label: e.label })).filter((e) => e.month >= 1);

type SimBase = Omit<SimInput, 'months'>;
export const simBase = (x: Assume, total: number, inflow: number, events: SimBase['events']): SimBase => ({
  start: total,
  annualReturn: x.r,
  annualVol: x.vol,
  monthlyIn: x.add ?? autoAdd(inflow),
  inGrowth: x.grow,
  events,
});

/** 物價每年漲這麼多，第幾個月時要多少錢才買得到今天 1 元的東西 */
export const priceAt = (inflation: number) => (month: number) => Math.pow(1 + inflation / 100, month / 12);

/** 一半的機會，幾個月內會達到各個目標；30 年內不到一半是 null。rise＝目標要不要跟著物價墊高 */
export function goalMonths(
  base: SimBase,
  goals: number[],
  rise: (month: number) => number = () => 1
): (number | null)[] {
  let out: (number | null)[] = goals.map(() => null);
  // 多半十年內就有答案，先算短的；十年之後還有大筆支出的，要看到它之後
  for (const months of base.events.some((e) => e.month > 120) ? [360] : [120, 360]) {
    const sim = simulate({ ...base, months, bands: 0 });
    out = goals.map((g) => reachDates(sim, (m) => g * rise(m), [0.5])[0]);
    if (!out.includes(null)) break;
  }
  return out;
}

/** 目標還很遠時，中間先看下一個整數關卡 */
const STOPS = [1e6, 2e6, 3e6, 5e6, 1e7, 1.5e7, 2e7, 3e7, 5e7, 1e8, 1.5e8, 2e8, 3e8, 5e8, 1e9];
export const nextStop = (total: number, goal: number) => STOPS.find((s) => s > total && s <= goal * 0.8) ?? null;
