import { useCallback, useEffect, useRef, useState } from 'react';
import { alloc, growth } from './books';
import { DEMO, KEYS, ls } from './config';
import { runAuto, type Report } from './data/auto';
import { checkClock, clock } from './data/clock';
import { firebasePort } from './data/cloud';
import { gap, monthName, monthOf } from './data/format';
import { saveDaily, saveMonthly } from './data/history';
import { oddRate, type OddPrice } from './data/quotes';
import { getQuotes, getRate, getRateNow } from './data/source';
import type { SheetState } from './ctx';
import { toast } from './ui/kit';

/* 不用他動手的事：抓匯率、抓股價、定期定額、月結、每天和每月留一份 */

/** 股價多久檢查一次：來源每天更新兩次，常開網頁也不用一直抓 */
const QUOTE_EVERY = 2 * 36e5;
const FX_EVERY = 12 * 36e5;
const quoteDue = () => Date.now() - (Number(ls.get(KEYS.quoteAt)) || 0) > QUOTE_EVERY;
const IDLE: Report = { ok: true, failed: [], odd: [], bought: [], short: [], closed: null };

export function useAutomation(hydrated: boolean, now: Date, open: (s: SheetState) => void) {
  const [quoting, setQuoting] = useState(false);
  const [odd, setOdd] = useState<OddPrice[]>(() => ls.json<OddPrice[]>(KEYS.odd) ?? []);
  const [oddFx, setOddFx] = useState<number | null>(null);
  /** 這次打開沒抓到匯率 */
  const [fxDown, setFxDown] = useState(false);
  /** 這台裝置的日期不對 */
  const [clockOff, setClockOff] = useState(false);

  const setFx = useCallback((v: number, auto = false) => {
    alloc.set((s) => ({ refData: { ...s.refData, usdToTwd: v, fxAt: Date.now() } }), auto);
    setOddFx(null);
  }, []);
  /** 抓現在的匯率。force＝他自己按的（或手動匯率想改回自動）。和手上的差太多就先不套用，等他確認 */
  const refreshFx = useCallback(
    async (force = false): Promise<number | null> => {
      const v = await getRateNow(force).catch(() => null);
      setFxDown(!v);
      if (!v) return null;
      const ref = alloc.get().refData;
      if (!force && ref.fxAuto === false) return v;
      if (ref.fxAt && oddRate(ref.usdToTwd, v)) setOddFx(v);
      else setFx(v, !force);
      return v;
    },
    [setFx]
  );

  /** 抓最新價格，順便把到期的定期定額、月底快照、上個月月結一起做完。同時只跑一個 */
  const running = useRef<Promise<Report> | null>(null);
  const pullQuotes = useCallback((): Promise<Report> => {
    if (DEMO) return Promise.resolve(IDLE);
    running.current ??= (async () => {
      setQuoting(true);
      try {
        const r = await runAuto({ growth, alloc, quotes: getQuotes, rate: getRate, now: () => new Date(), clock });
        if (!r.ok) return r;
        ls.set(KEYS.quoteAt, String(Date.now()));
        setOdd(r.odd);
        ls.set(KEYS.odd, JSON.stringify(r.odd));
        tell(r, open);
        return r;
      } finally {
        running.current = null;
        setQuoting(false);
      }
    })();
    return running.current;
  }, [open]);

  /* 雲端資料到齊後，每天做一次的事 */
  const daily = useRef('');
  useEffect(() => {
    if (!hydrated || DEMO) return;
    const key = now.toDateString();
    if (daily.current === key) return;
    daily.current = key;
    void checkClock().then(() => {
      setClockOff(clock.off);
      // 日期是錯的，備份和月結都會記到別的月份去
      if (clock.off) return;
      const { refData } = alloc.get();
      saveDaily(growth.get(), alloc.get());
      void firebasePort().then((p) => saveMonthly(p, growth.get(), alloc.get()));
      if (now.getTime() - (refData.fxAt ?? 0) > FX_EVERY) void refreshFx();
      if (quoteDue() || refData.autoMonth !== monthOf(now)) void pullQuotes();
    });
  }, [hydrated, now, refreshFx, pullQuotes]);
  useEffect(() => {
    // 從背景切回來、恢復連線、或網頁一直開著：隔夠久就再抓一次。上次斷線沒做成的也在這裡補
    const again = () => !document.hidden && growth.hydrated && alloc.hydrated && quoteDue() && void pullQuotes();
    const id = setInterval(again, 10 * 6e4);
    document.addEventListener('visibilitychange', again);
    addEventListener('online', again);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', again);
      removeEventListener('online', again);
    };
  }, [pullQuotes]);

  const dropFx = useCallback(() => setOddFx(null), []);
  const dropOdd = useCallback(
    (id: string) =>
      setOdd((l) => {
        const next = l.filter((o) => o.id !== id);
        ls.set(KEYS.odd, JSON.stringify(next));
        return next;
      }),
    []
  );
  const refresh = useCallback(() => pullQuotes().then((r) => toast(resultText(r))), [pullQuotes]);
  const recheck = useCallback(() => void pullQuotes(), [pullQuotes]);
  return { quoting, odd, dropOdd, oddFx, fxDown, clockOff, dropFx, setFx, refreshFx, refresh, recheck };
}

/** 他自己按了「更新價格」，做完要有回應 */
const resultText = (r: Report) => {
  if (clock.off) return '這台裝置的日期不對，調好之後再試';
  if (!r.ok) return '現在連不上，等一下再試';
  if (!r.failed.length) return '價格已是最新';
  return `${gap(r.failed.slice(0, 2).join('、'))}${r.failed.length > 2 ? `等 ${r.failed.length} 項` : ''}抓不到，等一下再試`;
};

/** 自動做了什麼，跟他說一聲，並且帶他去看那一筆 */
function tell(r: Report, open: (s: SheetState) => void) {
  const names = `${gap(r.bought.slice(0, 3).join('、'))}${r.bought.length > 3 ? `等 ${r.bought.length} 項` : ''}`;
  const did = [
    r.bought.length > 0 && `已記入定期定額：${names.trim()}`,
    r.short.length > 0 && `「${r.short.join('」「')}」不夠扣，算外面存進來的`,
    r.closed && `${monthName(r.closed.month)}的月結完成了`,
  ].filter(Boolean);
  if (!did.length) return;
  const to: SheetState = r.closed ? { k: 'month', month: r.closed.month } : { k: 'flows', tab: 'trades' };
  toast(did.join('，'), () => open(to), '看一下');
}
