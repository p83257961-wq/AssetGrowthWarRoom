import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../ctx';
import { futureEvents, nextStop, priceAt, simBase } from '../../data/assume';
import { KEYS, ls } from '../../config';
import { same } from '../../data/merge';
import { chanceAt, firstReach, reachDates, shortOf, simulate, type SimResult } from '../../data/simulate';
import type { Assume } from '../../data/types';
import { toast } from '../../ui/kit';

/** 財務自由最遠看幾個月 */
const FAR = 600;
/** 目標最遠看幾個月 */
const REACH = 360;

/** 未來頁上可以拉的那一組 */
export interface Draft extends Assume {
  inflation: number;
}
const sameSet = (x: Draft, y: Draft) => same({ ...x, years: 0 }, { ...y, years: 0 });

/** 隨手試之前的那一組，留在這台裝置：換頁、重新整理之後還改得回去，直到他按「就用這組」 */
const kept = {
  read: (): Draft | null => {
    const x = ls.json<Draft>(KEYS.assumeWas);
    return x && ['r', 'vol', 'grow', 'inflation'].every((k) => Number.isFinite(x[k as keyof Draft])) ? x : null;
  },
  write: (d: Draft | null) => void (d ? ls.set(KEYS.assumeWas, JSON.stringify(d)) : ls.del(KEYS.assumeWas)),
};

/** 拉滑桿時先只動這一頁，停下來一會兒就存進帳本，和這一頁其他的格子一樣；總覽的達標時間也跟著變。
    不滿意就按「改回去」，回到開始試之前的樣子 */
export function useDraft() {
  const { g, setG } = useApp();
  const saved = useMemo((): Draft => ({ ...g.assume, inflation: g.inflationPct }), [g.assume, g.inflationPct]);
  const [d, setD] = useState<Draft>(saved);
  const [was, setWas] = useState(saved);
  /** 開始試之前的樣子 */
  const [first, setFirst] = useState(() => kept.read() ?? saved);
  // 別台裝置改了假設：手上沒有正在試的，就跟上
  if (was !== saved) {
    setWas(saved);
    if (same(d, was)) setD(saved);
    if (same(d, was) && same(first, was)) setFirst(saved);
  }
  const changed = !sameSet(d, first);
  useEffect(() => kept.write(changed ? first : null), [changed, first]);
  const put = useCallback(
    ({ inflation, years: _, ...x }: Draft) =>
      setG((s) => ({ assume: { ...x, years: s.assume.years }, inflationPct: inflation })),
    [setG]
  );
  /** 打開這一頁時的樣子：離開時有變才說一聲 */
  const [opened] = useState(saved);
  const now = useRef({ d, saved, put, opened });
  now.current = { d, saved, put, opened };
  useEffect(() => {
    if (sameSet(d, saved)) return;
    const t = setTimeout(() => put(d), 700);
    return () => clearTimeout(t);
  }, [d, saved, put]);
  // 關掉網頁、換到別頁之前，還沒存的先存；換頁的說一聲，還可以復原
  useEffect(() => {
    const flush = () => !sameSet(now.current.d, now.current.saved) && now.current.put(now.current.d);
    addEventListener('pagehide', flush);
    return () => {
      removeEventListener('pagehide', flush);
      flush();
      const { d: last, put: save, opened: old } = now.current;
      if (!sameSet(last, old)) toast('假設改好了，總覽的達標時間也照這組算', () => save(old));
    };
  }, []);
  const set = useCallback((p: Partial<Draft>) => setD((o) => ({ ...o, ...p })), []);
  return {
    d,
    set,
    /** 和開始試之前不一樣了 */
    changed,
    /** 看幾年只是畫面，不是假設，按了就記住 */
    setYears: (years: number) => {
      set({ years });
      setG((s) => ({ assume: { ...s.assume, years } }));
    },
    reset: () => setD({ ...first, years: d.years }),
    /** 就用這組，不用再記著原本的 */
    accept: () => setFirst(d),
  };
}

/** 照這組假設試算。先算畫面上這幾年，圖馬上就有；後面幾十年只拿來看哪年達標，畫完再算 */
export function useSim(d: Draft) {
  const { m, g } = useApp();
  const events = useMemo(() => futureEvents(g.scenarioEvents, m.cur), [g.scenarioEvents, m.cur]);
  const { r, vol, add, grow, years, real, inflation } = d;
  const base = useMemo(
    () => simBase({ r, vol, add, grow, years: 0, real: false }, m.total, m.inflow, events),
    [r, vol, add, grow, events, m.total, m.inflow]
  );
  const input = useDeferredValue(useMemo(() => ({ base, months: years * 12 }), [base, years]));
  const sim = useMemo(() => simulate({ ...input.base, months: input.months }), [input]);
  const needFar = g.fireExpense > 0;
  const debt = m.total - m.netWorth;
  const [far, setFar] = useState<{ all: SimResult; net: SimResult } | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const long = { ...input.base, bands: 0 };
      const all = simulate({ ...long, months: needFar ? FAR : REACH });
      // 財務自由看的是扣掉負債之後的淨值
      const net =
        needFar && debt ? simulate({ ...long, start: Math.max(0, input.base.start - debt), months: FAR }) : all;
      setFar({ all, net });
    }, 60);
    return () => clearTimeout(t);
  }, [input, needFar, debt]);

  const price = useMemo(() => priceAt(inflation), [inflation]);
  /** 「今天的購買力」打開時，錢要除以那時的物價；目標也當成今天的物價，會跟著通膨墊高 */
  const k = useCallback((i: number) => (real ? price(i) : 1), [real, price]);
  const view = useMemo(() => {
    const cut = (l: number[]) => l.map((v, i) => v / k(i));
    return { p10: cut(sim.p10), p25: cut(sim.p25), p50: cut(sim.p50), p75: cut(sim.p75), p90: cut(sim.p90) };
  }, [sim, k]);
  const short = useMemo(() => {
    const s = shortOf(sim, sim.months);
    return s && s.chance >= 1 ? { ...s, gap: s.gap / k(s.month) } : null;
  }, [sim, k]);
  const goal = g.goalValue;
  const near = goal > 0 ? nextStop(m.total, goal) : null;
  const reach = useMemo(() => {
    if (!(goal > 0) || !far) return null;
    const [soon, mid, late] = reachDates(far.all, (i) => goal * k(i), [0.1, 0.5, 0.9], REACH);
    /** 先碰到過一次，付了大筆支出又掉下來的：是哪個目標、哪個月 */
    const early = (v: number, at: number | null) => {
      const first = firstReach(far.all, (i) => v * k(i), REACH);
      return first !== null && (at === null || at - first >= 12) ? { at: first, goal: v } : null;
    };
    const next = near ? reachDates(far.all, (i) => near * k(i), [0.5], REACH)[0] : null;
    return { soon, mid, late, near: next, once: near ? (early(near, next) ?? early(goal, mid)) : early(goal, mid) };
  }, [far, goal, near, k]);
  const chance = goal > 0 ? chanceAt(sim, (i) => goal * k(i), sim.months) : 0;
  return { sim, months: input.months, view, short, goal, near, reach, chance, far, price, events };
}
export type Sim = ReturnType<typeof useSim>;
