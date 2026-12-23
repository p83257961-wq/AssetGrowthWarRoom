import { KEYS, ls } from '../config';
import { monthDiff } from './format';
import { reachMonth, simulate, type SimInput } from './simulate';
import type { PlanEvent } from './types';

/** 未來試算的假設，存在這台裝置。總覽的達標時間和「未來」頁用同一組，兩邊才不會講不一樣 */
export interface Assume {
  r: number;
  vol: number;
  /** 每月投入；null＝依近一年的例行投入 */
  add: number | null;
  grow: number;
  years: number;
  real: boolean;
}
export const START: Assume = { r: 7, vol: 16, add: null, grow: 0, years: 10, real: false };
export const readAssume = (): Assume => ({ ...START, ...(ls.json<Partial<Assume>>(KEYS.assume) ?? {}) });
export const autoAdd = (inflow: number) => Math.round(inflow / 5000) * 5000;
export const futureEvents = (list: PlanEvent[], cur: string) => list.map((e) => ({ month: monthDiff(cur, e.at), amount: e.amount, label: e.label })).filter((e) => e.month >= 1);

export type SimBase = Omit<SimInput, 'months'>;
export const simBase = (x: Assume, total: number, inflow: number, events: SimBase['events']): SimBase => ({ start: total, annualReturn: x.r, annualVol: x.vol, monthlyIn: x.add ?? autoAdd(inflow), inGrowth: x.grow, events });

/** 最可能（中位數）幾個月後達到目標；30 年內到不了回傳 null */
export function goalMonth(base: SimBase, goal: number): number | null {
  // 多半十年內就有答案，先算短的
  for (const months of [120, 360]) {
    const i = reachMonth(simulate({ ...base, months }).p50, () => goal);
    if (i !== null) return i;
  }
  return null;
}
