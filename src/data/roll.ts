import {
  STAMPS,
  type AllocDoc,
  type Asset,
  type Closing,
  type Flow,
  type GrowthDoc,
  type RecordRow,
  type RefData,
} from './types';
import { buildSnapshot, upsertSnapshot } from './alloc';
import { inOf, normalizeRecords, outOf, recordDay } from './calc';
import { closePrefill, mergeRow, recordRow } from './close';
import { addMonths, dayOf, monthEnd, monthOf } from './format';
import { addFlowTo, lastTouch, withGone } from './fuse';
import { healFlows, type Books } from './pair';
import { isAuto, qtyOf } from './qty';
import { laterCost } from './quotes';

/* 換月和月結：月初把上個月底手上有什麼記下來，等價格到齊再算；存一筆、刪一筆月結時，存提款跟著歸位 */

/* ── 新的一個月 ── */
type Stamp = (typeof STAMPS)[number];
export const endOf = (day: string) => new Date(`${day}T23:59:59`).getTime();
/** 最多往回補幾個月 */
const BACK = 6;
/** 新的一個月第一次打開（或第一次動手改）：留一張快照，並把這時的持倉記下來，等月底價到齊再算準。
    好幾個月沒打開的話，中間每個月底都記一份 */
export function rollMonth(s: AllocDoc, now: Date): Partial<AllocDoc> {
  const month = monthOf(now);
  const last = addMonths(month, -1);
  const done = s.refData.autoMonth ?? '';
  if (done >= month || !s.assets.length) return {};
  const { closings: left = [], ...ref } = pastOnly(s.refData, now.getTime() + 864e5);
  const has = s.snapshots.some((x) => x.monthKey === month);
  const more: Closing[] = [];
  if (s.assets.some(isAuto))
    for (
      let m = done ? (done > addMonths(last, -BACK) ? done : addMonths(last, -BACK)) : last;
      m <= last;
      m = addMonths(m, 1)
    ) {
      const day = dayOf(monthEnd(m));
      // 月底之後有人改過持倉，現在的數字就不是月底的樣子，不能拿來月結
      if (lastTouch(ref) > endOf(day) || left.some((c) => c.day === day)) continue;
      more.push({ day, assets: withGone(s), at: now.getTime() });
    }
  const closings = [...left, ...more].sort((x, y) => x.day.localeCompare(y.day)).slice(-BACK);
  return {
    refData: { ...ref, autoMonth: month, ...(closings.length ? { closings } : {}) },
    ...(has ? {} : { snapshots: upsertSnapshot(s.snapshots, buildSnapshot(s.assets, s.refData, now)) }),
  };
}
/** 世界各地的日期最多差一天多 */
const ZONES = 27 * 36e5;
/** 時鐘快的那台動過手，「什麼時候改的」就在未來：在那之前都不會自動月結、匯率也不更新。未來的不算 */
function pastOnly(r: RefData, now: number): RefData {
  const bad = STAMPS.filter((k) => (r[k] ?? 0) > now);
  return bad.length ? (Object.fromEntries(Object.entries(r).filter(([k]) => !bad.includes(k as Stamp))) as RefData) : r;
}
/** 有一台的時鐘快了好幾個月，把月份記到未來去了：之後每一台都會以為這個月已經做過，不再月結。
    確定這台的時間是準的，就把未來的拿掉，重新從上個月做起。
    月底那一天，別台可能在比較早換日的地方，已經是下個月了：那是對的，不要動 */
export function backToNow(all: Books, now: Date): Books {
  const month = monthOf(now);
  const refData = pastOnly(all.a.refData, now.getTime() + 3e5);
  const d = refData === all.a.refData ? all : { ...all, a: { ...all.a, refData } };
  if ((d.a.refData.autoMonth ?? '') <= monthOf(new Date(now.getTime() + ZONES))) return d;
  const { closings = [], ...ref } = d.a.refData;
  const left = closings.filter((c) => c.day < month);
  return {
    g: { ...d.g, records: d.g.records.filter((r) => r.month <= month || !r.fill) },
    a: {
      ...d.a,
      refData: { ...ref, autoMonth: addMonths(month, -1), ...(left.length ? { closings: left } : {}) },
      snapshots: d.a.snapshots.filter((s) => s.monthKey <= month),
    },
  };
}
/** 月底那份還在等月結，又補記、改、刪了上個月的買賣（或更正股數）：這個月從月底算起，起點也要跟著變，
    不然那一筆會被當成這個月買的，冒出假的賺賠。起點＝月底那份的股數 × 月底價，再加上之後的買賣 */
export function rebase(a: AllocDoc): AllocDoc {
  const list = a.refData.closings?.filter((c) => !c.rough) ?? [];
  if (!list.length) return a;
  const { fxBase, usdToTwd } = a.refData;
  let moved = false;
  const assets = a.assets.map((x) => {
    const b = x.liveBase;
    const held = b && list.find((c) => c.day.startsWith(b.month))?.assets.find((y) => y.id === x.id);
    if (!b || !held || isAuto(held) !== isAuto(x) || held.currency !== x.currency) return x;
    const more = laterCost(held, x);
    if (!more) return x;
    const rate = x.currency !== 'USD' ? 1 : fxBase?.month === b.month ? fxBase.rate : usdToTwd;
    const qty = qtyOf(held);
    const [cost, twd] = [qty * b.px + more.cost, qty * b.px * rate + more.twd];
    if (Math.abs(qty - b.qty) < 1e-6 && Math.abs(cost - b.cost) < 0.01 && Math.abs(twd - b.twd) < 1) return x;
    moved = true;
    return { ...x, liveBase: { ...b, qty, cost, twd } };
  });
  return moved ? { ...a, assets } : a;
}
/** 等著月結的那幾份持倉。已經先用暫估價結過的不算 */
export const waiting = (a: AllocDoc, pick: (c: Closing) => boolean) =>
  (a.refData.closings ?? []).filter((c) => !c.rough && pick(c)).map((c) => c.assets);
/** 等著月結的那幾份，整份一起改，end＝是哪個月底。已經先用暫估價結過的不動 */
export const eachHeld = (a: AllocDoc, go: (l: Asset[], end: string) => Asset[]): AllocDoc =>
  a.refData.closings
    ? {
        ...a,
        refData: {
          ...a.refData,
          closings: a.refData.closings.map((c) => (c.rough ? c : { ...c, assets: go(c.assets, c.day) })),
        },
      }
    : a;
/** 等著月結的那幾份也照著改。已經先用暫估價結過的，只有更正和拆股才能動 */
export const eachClosing = (
  a: AllocDoc,
  go: (x: Asset) => Asset,
  pick: (c: Closing) => boolean = () => true
): AllocDoc =>
  a.refData.closings?.some(pick)
    ? {
        ...a,
        refData: {
          ...a.refData,
          closings: a.refData.closings.map((c) => (pick(c) ? { ...c, assets: c.assets.map(go) } : c)),
        },
      }
    : a;

/* ── 月結 ── */
type History = Pick<GrowthDoc, 'records' | 'flows'>;
/** 存一筆月結。這段期間記過的存提款都算進這一筆了，做上記號，之後刪掉才知道要從哪裡扣。
    from＝本來是哪個月（改月份的時候）；counted＝已經知道是哪幾筆，沒給就看日期 */
export function saveRecord<T extends History>(g: T, row: RecordRow, from?: string, counted?: Set<string>): T {
  const records = normalizeRecords([...g.records.filter((r) => r.month !== row.month && r.month !== from), row]);
  const at = records.findIndex((r) => r.month === row.month);
  // 月份或金額看不懂的不會留下來：那就什麼都不動
  if (at < 0) return g;
  const next = records[at + 1] as RecordRow | undefined;
  const day = recordDay(row);
  // 還沒算進任何一筆的，錢都是最後一次月結之後才進來的；補以前的月份不能動到它們。
  // 補上中間漏掉的月份時，原本併在下一筆裡的要拆回來
  const mine = (f: Flow) => (counted ? counted.has(f.id) : f.in === next?.month && f.date <= day);
  let moved = 0;
  let out = 0;
  const flows = g.flows.map((f): Flow => {
    if (f.in === row.month || (from && f.in === from)) return { ...f, in: row.month };
    if (!mine(f)) return f;
    if (f.in) {
      moved += inOf(f);
      out += outOf(f);
    }
    return { ...f, in: row.month };
  });
  const cut = (r: RecordRow) =>
    r === next && (moved || out)
      ? { ...r, netIn: Math.max(0, r.netIn - moved), netOut: Math.max(0, r.netOut - out) }
      : r;
  return { ...g, flows, records: records.map(cut) };
}
/** 月結表單上先填好的數字。別台記的存提款只送到一半的，先照持倉補上 */
export const closeForm = (d: Books, month: string, now: Date) => closePrefill(month, healFlows(d).g, d.a, now);
/** 什麼都不改就按月結的話，會記下什麼 */
export function closeRow(d: Books, month: string, now: Date): RecordRow {
  const p = closeForm(d, month, now);
  const v = {
    total: Math.round(p.total),
    cash: Math.round(p.cash),
    other: Math.round(p.other),
    netIn: Math.round(p.netIn),
    netOut: Math.round(p.netOut),
    debt: p.debt,
    note: '',
  };
  return recordRow(month, v, { now, kept: true, from: { asOf: p.asOf, fill: p.fill } });
}
/** 存一筆月結。was＝打開表單時帶進來的，row＝他填好的。他沒動過的欄位用現在帳裡的：表單開著的時候，
    別台可能又送來新的存提款，或已經自動結好了。moved＝從哪個月搬過來的（整筆搬，不和那個月原本的合） */
export function closeMonth<T extends Books>(d: T, was: RecordRow, row: RecordRow, now: Date, moved?: string): T {
  const had = d.g.records.find((r) => r.month === row.month);
  const cur = moved ? undefined : (had ?? closeRow(d, row.month, now));
  return { ...d, g: saveRecord(healFlows(d).g, mergeRow(was, row, cur), moved) };
}
/** 刪掉一筆月結。中間抽掉一個月時，那個月記過的存提款要併到下一筆；刪的是最後一筆，就變回還沒月結 */
export function removeRecord(g: GrowthDoc, month: string): GrowthDoc {
  const i = g.records.findIndex((r) => r.month === month);
  if (i < 0) return g;
  const next = g.records[i + 1] as RecordRow | undefined;
  const mine = g.flows.filter((f) => f.in === month && !f.fix);
  const records = g.records
    .filter((r) => r.month !== month)
    .map((r) => (r === next ? mine.reduce((s, f) => addFlowTo(s, f.amount), r) : r));
  const flows = g.flows.map((f) => {
    if (f.in !== month) return f;
    const { in: _, ...rest } = f;
    return next ? { ...rest, in: next.month } : rest;
  });
  return { ...g, records, flows };
}
