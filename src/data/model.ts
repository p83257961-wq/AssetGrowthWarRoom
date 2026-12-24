import type { AllocDoc, GrowthDoc } from './types';
import { CASH } from './types';
import { buildSeries, netFlowSince, perfStats, recordDay, typicalInflow, yearOf, yearSummaries } from './calc';
import { deviationLevel, deviationOf, groupHoldings, missingMonths, monthBaseline, totalsOf, toTwd } from './alloc';
import { isCashLike } from './close';
import { ago, dayOf, monthDiff, monthEnd, monthName, monthOf, pct, wan } from './format';
import { closeText, dayMove, guessTicker, isAuto, isFund, priceText, type OddPrice } from './quotes';

export type TodoAction = 'plan' | 'close' | 'update' | 'backup' | 'emergency' | 'targets' | 'auto' | 'asset';
export interface Todo {
  key: string;
  level: 'act' | 'watch' | 'info';
  title: string;
  detail?: string;
  action: TodoAction;
  cta: string;
  month?: string;
  /** 要打開哪一檔 */
  id?: string;
  /** 建議性質的，可以按叉叉不再提醒 */
  skip?: boolean;
}

/** 由兩份文件推導出所有畫面要用的數字，只有這裡算，各頁不會打架 */
export function buildModel(g: GrowthDoc, a: AllocDoc, now: Date, extra: { lastBackup: number; odd?: OddPrice[]; hidden?: string[] }) {
  const fx = a.refData.usdToTwd;
  const cur = monthOf(now);
  const series = buildSeries(g.records);
  const years = yearSummaries(series);
  const stats = perfStats(series);
  const latest = series[series.length - 1] ?? null;
  const totals = totalsOf(a.assets, fx);
  const groups = groupHoldings(a.assets, fx, a.categoryOrder);
  const hasHoldings = a.assets.length > 0;
  /** 現在的總資產：有持倉就用持倉即時加總，否則用最近一筆月結 */
  const total = hasHoldings ? totals.total : latest?.totalAssets ?? 0;

  /* 本月：和最接近月初的已知數字比，中間的存提款依日期扣掉 */
  const base = hasHoldings || latest?.month === cur ? monthBaseline(now, g.records, a.snapshots) : null;
  const monthFlow = base ? netFlowSince(dayOf(base.date), g.records, g.flows) : 0;
  const month = base
    ? { base, change: total - base.value, flow: monthFlow, market: total - base.value - monthFlow, rate: base.value > 0 ? ((total - base.value - monthFlow) / base.value) * 100 : 0 }
    : null;

  /* 今年：直接用去年底的月結當起點，不必再手動設定「年初總資產」 */
  const y = String(now.getFullYear());
  const prior = [...g.records].reverse().find((r) => yearOf(r.month) < y) ?? null;
  // 沒有去年的紀錄才用舊版手動填的年初值；550 萬是舊版範例的預設值，不是真的
  const typed = a.refData.startYearValue === 5500000 ? 0 : a.refData.startYearValue;
  const yearStart = prior ? prior.totalAssets : typed;
  const yearFlow = netFlowSince(prior ? recordDay(prior) : `${Number(y) - 1}-12-31`, g.records, g.flows);
  const ytd = yearStart > 0 ? { change: total - yearStart, pct: ((total - yearStart) / yearStart) * 100, flow: yearFlow, market: total - yearStart - yearFlow, fromRecord: !!prior } : null;

  /* 高點：月結與現在一起看 */
  const peak = Math.max(total, stats?.peak ?? 0);
  const peakMonth = total >= (stats?.peak ?? 0) ? cur : (stats?.peakMonth as string);

  /* 現金 */
  const cashGroup = groups.find((x) => x.category === CASH);
  const cashTarget = cashGroup?.target ?? 0;
  const cashPct = totals.investable > 0 ? (totals.cash / totals.investable) * 100 : 0;
  const reserve = totals.cash + totals.emergency;
  const runway = g.monthlyExpense > 0 ? reserve / g.monthlyExpense : null;
  const cashLevel: 'low' | 'ok' | 'high' = cashTarget > 0 ? (cashPct < cashTarget * 0.6 ? 'low' : cashPct > cashTarget * 2 + 5 ? 'high' : 'ok') : cashPct < 5 ? 'low' : cashPct > 30 ? 'high' : 'ok';

  const deviation = deviationOf(groups);
  const missing = missingMonths(now, g.records);

  /* 自動股價 */
  const autos = a.assets.filter(isAuto);
  const canAuto = a.assets.filter((x) => !isAuto(x) && x.value > 0 && (guessTicker(x) || isFund(x)));
  const manual = a.assets.filter((x) => !isAuto(x) && x.value > 0);
  const closed = closeText(autos);
  const day = dayMove(a.assets, fx, total, now);

  /* 要處理的事 */
  const todos: Todo[] = [];
  // 使用者確認過（價格已經換成新的）就不用再提醒
  for (const x of (extra.odd ?? []).filter((o) => autos.some((y) => y.id === o.id && (y.livePx ?? 0) === o.from)))
    todos.push({ key: `odd-${x.id}`, level: 'act', title: x.from ? `${x.name} 股價從 ${priceText(x.from)} 變成 ${priceText(x.to)}` : `${x.name} 的數量和市值對不上`, detail: x.from ? '可能是股票分割。確認股數後才會套用新價格' : '確認數量後才會自動更新，市值先維持原樣', action: 'asset', id: x.id, cta: '確認' });
  const hasTargets = totals.targetSum > 0;
  if (hasHoldings && !hasTargets)
    todos.push({ key: 'targets', level: 'watch', title: '還沒設定目標占比', detail: '設好之後才能算偏離和調倉金額', action: 'targets', cta: '去設定' });
  const rows = groups.flatMap((x) => x.rows);
  for (const r of rows.filter((x) => x.overCap).sort((p, q) => q.pct - (q.asset.cap as number) - (p.pct - (p.asset.cap as number))))
    todos.push({ key: `cap-${r.asset.id}`, level: 'act', title: `${r.asset.name} 占 ${pct(r.pct)}，超過上限 ${pct(r.asset.cap as number, 0)}`, detail: `比目標多 ${wan(Math.max(0, r.gapTwd))}`, action: 'plan', cta: '試算調倉' });
  if (hasTargets) {
    const big = rows
      .filter((r) => !r.overCap && r.asset.cap === undefined && r.asset.targetPercent > 0 && r.gapPct >= 4 && r.pct >= r.asset.targetPercent * 1.3)
      .sort((p, q) => q.gapPct - p.gapPct)
      .slice(0, 2);
    for (const r of big)
      todos.push({ key: `over-${r.asset.id}`, level: r.pct >= r.asset.targetPercent * 2 ? 'act' : 'watch', title: `${r.asset.name} 占 ${pct(r.pct)}，目標是 ${pct(r.asset.targetPercent, 0)}`, detail: `多了 ${wan(r.gapTwd)}`, action: 'plan', cta: '試算調倉' });
    if (cashLevel === 'low' && cashTarget > 0)
      todos.push({ key: 'cash', level: 'watch', title: `現金剩 ${wan(totals.cash)}（${pct(cashPct)}）`, detail: `目標 ${pct(cashTarget, 0)}，還差 ${wan(Math.max(0, -(cashGroup?.gapTwd ?? 0)))}`, action: 'plan', cta: '試算調倉' });
  }
  if (missing.length)
    todos.push({
      key: 'close', level: 'watch', month: missing[0], action: 'close', cta: '月結',
      title: missing.length === 1 ? `${monthName(missing[0], now.getFullYear())}還沒月結` : `有 ${missing.length} 個月還沒月結`,
      detail: missing.length === 1 ? undefined : missing.map((m) => monthName(m, now.getFullYear())).join('、'),
    });
  else if (hasHoldings && now.getDate() >= monthEnd(cur).getDate() - 2 && !g.records.some((r) => r.month === cur))
    todos.push({ key: 'close-cur', level: 'info', month: cur, title: `${monthName(cur)}可以月結了`, action: 'close', cta: '月結' });
  // 開了自動股價後，只提醒還要自己填的那些
  const checkedAt = autos.length ? a.refData.manualAt ?? a.refData.valuesAt : a.refData.valuesAt;
  const vAge = checkedAt ? Math.floor((now.getTime() - checkedAt) / 864e5) : null;
  // 現金只有自己存提時才會變，占比很小就不拿它來煩人
  const small = autos.length > 0 && manual.every(isCashLike) && manual.reduce((s, x) => s + toTwd(x, fx), 0) < total * 0.05;
  if (manual.length && !small && vAge !== null && vAge >= 14)
    todos.push({ key: 'stale', level: 'info', title: `${autos.length ? [...new Set(manual.map((x) => x.category))].slice(0, 3).join('、') + '的' : ''}市值 ${ago(checkedAt as number, now.getTime())}更新的`, action: 'update', cta: '更新市值' });
  if (canAuto.length)
    todos.push({ key: 'auto', level: 'info', skip: true, title: `${autos.length ? '還有 ' : ''}${canAuto.length} 檔可以自動更新市值`, detail: '股票、ETF、基金、比特幣每天自動抓價格，不用再自己填', action: 'auto', cta: '開啟' });
  if (hasHoldings && totals.emergency === 0)
    todos.push({ key: 'emergency', level: 'info', skip: true, title: '緊急備用金還沒記進來', detail: '記進來才算得出現金撐幾個月，不會影響配置比例', action: 'emergency', cta: '補上' });
  const bAge = extra.lastBackup ? (now.getTime() - extra.lastBackup) / 864e5 : Infinity;
  if ((hasHoldings || g.records.length > 0) && bAge >= 90)
    todos.push({ key: 'backup', level: 'info', skip: true, title: extra.lastBackup ? `上次備份是 ${ago(extra.lastBackup, now.getTime())}` : '還沒下載過備份', detail: '資料平常就在雲端和這台裝置，手上再留一份更保險', action: 'backup', cta: '下載備份' });

  /* 目標 */
  const goal = g.goalValue > 0 ? { value: g.goalValue, pct: (total / g.goalValue) * 100, left: Math.max(0, g.goalValue - total) } : null;

  const hidden = new Set(extra.hidden ?? []);
  return {
    autos, canAuto, manual, closed, day,
    now, cur, fx, series, years, stats, latest, totals, groups, hasHoldings, hasTargets, total, month, monthFlow, ytd,
    peak, peakMonth, fromPeak: peak > 0 ? ((total - peak) / peak) * 100 : 0,
    cashPct, cashTarget, cashLevel, reserve, runway, deviation, devLevel: deviationLevel(deviation), missing, todos: todos.filter((t) => !(t.skip && hidden.has(t.key))), goal,
    netWorth: total - (latest?.liabilities ?? 0), liabilities: latest?.liabilities ?? 0,
    inflow: typicalInflow(series), staleDays: vAge,
    /** 走勢圖最後接上「現在」這個點 */
    livePoint: hasHoldings && (!latest || latest.month !== cur) && (!latest || monthDiff(latest.month, cur) > 0),
  };
}
export type Model = ReturnType<typeof buildModel>;
