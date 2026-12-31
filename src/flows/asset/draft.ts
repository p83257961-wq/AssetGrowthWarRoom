import type { Asset, Currency } from '../../data/types';
import { CASH, EMERGENCY } from '../../data/types';
import { defaultCurrency, toTwd } from '../../data/alloc';
import { dcaStart } from '../../data/auto';
import { isCashLike } from '../../data/close';
import type { Form } from '../../data/edit';
import { TOO_SOON } from '../../data/entry';
import { parseAmount, parsePrice, costText, today } from '../../data/format';
import type { Net } from '../../data/money';
import { FIRST, parseShares, type OddPrice } from '../../data/quotes';
import { isAuto, roundValue } from '../../data/qty';
import type { Quote } from '../../data/source';
import { guessTicker, isFund, marketOf, tidyName, unitOf } from '../../data/ticker';

/* 「新增／修改資產」表單上的字，和怎麼把它讀成一筆改動。畫面只管顯示 */

export const NEW = '＋ 新類別';
export const STOCKS = ['美股ETF', '美股', '台股', '虛擬貨幣'];
/** 價格突然跳很多：split＝拆股了，real＝價格是真的，wait＝先不用這個價格 */
export type Verdict = 'split' | 'real' | 'wait';

export interface Draft {
  cat: string;
  /** 選了「新類別」時自己取的名字 */
  custom: string;
  name: string;
  cur: Currency;
  value: string;
  shares: string;
  /** 股數是自己打的，不是用市值推算的 */
  typed: boolean;
  target: string;
  cap: string;
  limit: string;
  noBuy: boolean;
  hold: boolean;
  auto: boolean;
  /** 空的就從名稱認 */
  code: string;
  /** 來源連不上時，自己填的一股多少錢 */
  each: string;
  /** 平均成本，選填 */
  avg: string;
  /** 新買的一檔，實際花了多少、哪一天買的 */
  paid: string;
  day: string;
  verdict: Verdict;
  dca: boolean;
  dcaDay: string;
  dcaRaw: string;
  dcaFrom: string;
}
/** 拆股的話先幫忙把股數乘好 */
export const countFor = (old: Asset | undefined, doubt: OddPrice | undefined, v: Verdict) =>
  old && isAuto(old)
    ? String(
        v === 'split' && doubt?.split ? Math.round((old.liveQty as number) * doubt.split * 1e6) / 1e6 : old.liveQty
      )
    : '';
/** 表單上的平均成本。拆股的話跟著股數一起換算，不然「買進至今」會拿舊的成本去比新的價格 */
export const avgFor = (old: Asset | undefined, doubt: OddPrice | undefined, v: Verdict): string => {
  const k = v === 'split' ? (doubt?.split ?? 1) : 1;
  return old?.liveAvg ? costText(old.liveAvg / k).replace(/,/g, '') : '';
};
export function startDraft(old: Asset | undefined, category: string, doubt: OddPrice | undefined): Draft {
  const verdict: Verdict = doubt?.split ? 'split' : 'wait';
  const cat = old?.category ?? category;
  const text = (v: number | undefined) => (v === undefined ? '' : String(v));
  return {
    cat,
    custom: '',
    name: old?.name ?? '',
    cur: old?.currency ?? defaultCurrency(cat),
    value: old && !isAuto(old) ? String(old.value) : '',
    shares: countFor(old, doubt, verdict),
    typed: false,
    target: old && !old.noTarget ? String(old.targetPercent) : '',
    cap: text(old?.cap),
    limit: text(old?.sellLimit),
    noBuy: !!old?.noBuy,
    hold: !!old?.hold,
    auto: old ? isAuto(old) : true,
    code: old?.liveCode && old.liveCode !== guessTicker(old) ? old.liveCode : '',
    each: '',
    avg: avgFor(old, doubt, verdict),
    paid: '',
    day: today(),
    verdict,
    dca: !!old?.liveDca,
    dcaDay: String(old?.liveDca?.day ?? 6),
    dcaRaw: text(old?.liveDca?.amount),
    dcaFrom: old?.liveDca?.from ?? '',
  };
}

/** 從表單上的字看得出來的：類別、代號、是不是自動更新 */
export function kindOf(d: Draft, old: Asset | undefined) {
  const category = d.cat === NEW ? d.custom.trim() : d.cat;
  const safe = category === EMERGENCY;
  const cashy = category === CASH || safe;
  const byName = guessTicker({ category, currency: d.cur, name: d.name });
  const ticker = (d.code.trim() || byName).toUpperCase();
  const id = { category, currency: d.cur, liveCode: ticker };
  const market = marketOf(id);
  const fund = isFund({ category }) || d.code.startsWith('F:');
  const fits = !cashy && (market !== null || (!!old && d.auto) || fund || STOCKS.includes(category));
  const wasAuto = !!old && isAuto(old);
  return {
    category,
    safe,
    cashy,
    byName,
    ticker,
    market,
    fund,
    unit: unitOf(id),
    /** 這一類可以自動更新 */
    fits,
    using: d.auto && fits,
    /** 本來就在自動更新、代號和幣別都沒換：價格由每天的抓價負責，這裡只改股數 */
    same: wasAuto && old.liveCode === ticker && old.currency === d.cur,
    /** 幣別跟著代號、基金走，不能自己選。虛擬貨幣兩種都查得到價格 */
    fixed: d.auto && fits && market !== null && market !== 'coin',
  };
}
export type Kind = ReturnType<typeof kindOf>;

interface Facts {
  old?: Asset;
  doubt?: OddPrice;
  /** 現在能用的價格 */
  px: Quote | null;
  fx: number;
  /** 來源連不上，要請他自己填一股多少錢 */
  down?: boolean;
  /** 新的一檔，用帳裡的錢買的 */
  buying?: boolean;
}
const optional = (s: string) => (s.trim() === '' ? undefined : Number(s));
export const badPct = (x?: number) => x !== undefined && (!Number.isFinite(x) || x < 0 || x > 100);
const ZERO: Net = { cash: 0, trade: 0, other: 0 };

/** 檢查每一格，算出市值和「錢動了多少」 */
export function review(d: Draft, k: Kind, f: Facts) {
  const { old, px, fx } = f;
  const typedCount = d.shares.trim() === '' ? null : parseShares(d.shares, old?.liveQty ?? 0);
  const count = typedCount ?? 0;
  const typedValue = d.value.trim() === '' ? null : parseAmount(d.value, old?.value ?? 0);
  /** 原幣市值。null＝還算不出來 */
  const worth = k.using ? (px && typedCount !== null ? roundValue(count * px.px, d.cur) : null) : typedValue;
  const target = optional(d.target);
  const cap = optional(d.cap);
  const limit = d.limit.trim() === '' ? undefined : parseAmount(d.limit);
  const avg = d.avg.trim() === '' ? undefined : parsePrice(d.avg);
  const amount = parseAmount(d.dcaRaw);
  /** 實際花了多少原幣：自己填的，不然有填平均成本就用它算 */
  const typedPaid = d.paid.trim() === '' ? undefined : parseAmount(d.paid);
  const badPaid = !!f.buying && k.using && typedPaid !== undefined && !(typedPaid && typedPaid > 0);
  const paid =
    f.buying && k.using && count > 0 ? (typedPaid ?? (avg ? avg * count : undefined)) || undefined : undefined;
  const day = Number(d.dcaDay);
  const okDay = Number.isInteger(day) && day >= 1 && day <= 31;
  const noPrice = k.using && (!k.market || !px);
  const noCount = k.using && !noPrice && (typedCount === null || count < 0 || (count === 0 && !(old && isAuto(old))));
  const what = k.cashy ? '餘額' : '市值';
  const errors = [
    !d.name.trim() && `${old || k.cashy || k.fund ? '名稱' : '代號或名稱'}還沒填`,
    !k.category && '新類別的名稱還沒填',
    noPrice &&
      !!d.name.trim() &&
      (k.fund
        ? '還沒選對應的基金，或關掉「自動更新市值」自己填'
        : f.down
          ? `現在抓不到價格，先填「一${k.unit}大概多少」`
          : '抓不到價格，檢查代號，或關掉「自動更新市值」自己填'),
    noCount &&
      (d.shares.trim() === ''
        ? `${k.unit}數還沒填`
        : count < 0
          ? `${k.unit}數不夠扣`
          : `${k.unit}數看不懂，寫法像 10、3.5、+10`),
    !k.using && d.value.trim() === '' && `${what}還沒填`,
    !k.using && d.value.trim() !== '' && worth === null && `${what}看不懂，寫法像 6 萬、60000`,
    !k.using && worth !== null && worth < 0 && `${k.cashy ? '餘額不夠扣' : '市值不能是負數'}`,
    badPct(target) && '目標占比要在 0 到 100 之間',
    badPct(cap) && '占比上限要在 0 到 100 之間',
    limit === null && '「調整時最多可賣」看不懂，寫法像 1000',
    k.using && avg === null && '平均成本看不懂，寫法像 240、35.6',
    badPaid && '實際花了多少看不懂，寫法像 3500、6 萬',
    f.buying && k.using && d.day > today() && TOO_SOON,
    k.using && d.dca && !okDay && '每月幾號要填 1 到 31',
    k.using &&
      d.dca &&
      !(amount && amount > 0) &&
      (d.dcaRaw.trim() ? '每次扣款的金額看不懂，寫法像 5000' : '每次扣款的金額還沒填'),
  ].filter(Boolean) as string[];

  const rate = d.cur === 'USD' ? fx : 1;
  const was = old ? toTwd(old, fx) : 0;
  /** 換成自動更新、或換了級別：用同一天的價格比，和原本的市值差太多，多半是數量不對 */
  const then = px ? count * (px.then ?? px.px) * rate : 0;
  const off = k.using && !!old && !!worth && was > 0 && !(k.same && old.livePx) && Math.abs(then / was - 1) > FIRST;
  /** 打的是 +10 這種加減 */
  const relative = /^[+\-−＋－]/.test((k.using ? d.shares : d.value).trim());
  /** 股數本來是推算的，改成確切的數字只是更正 */
  const fixing = k.using && k.same && !!old?.liveEst && !relative;
  const net = (): Net => {
    if (worth === null || errors.length) return ZERO;
    if (!old) return k.cashy ? { ...ZERO, cash: worth * rate } : { ...ZERO, trade: (paid ?? worth) * rate };
    // 自動更新的看股數變了多少，價格漲跌不算
    if (k.using && k.same && px && d.verdict !== 'split')
      return fixing ? ZERO : { ...ZERO, trade: (count - (old.liveQty as number)) * px.px * rate };
    return k.cashy ? { ...ZERO, cash: worth * rate - was } : ZERO;
  };
  return {
    errors,
    count,
    worth,
    target,
    cap,
    limit,
    avg,
    paid,
    badPaid,
    dca: { day, okDay, amount: amount ?? 0 },
    noCount,
    noWorth: worth === null,
    rate,
    was,
    off,
    relative,
    fixing,
    net: net(),
  };
}
export type Review = ReturnType<typeof review>;

/** 表單 → 要存的內容。fix＝使用者說只是更正，不是買賣 */
export function formOf(d: Draft, k: Kind, r: Review, f: Facts, fix: boolean, now: Date): Form {
  const { old, doubt, px } = f;
  const sure = (): Pick<Form, 'sure' | 'due'> => {
    if (!doubt || !k.same) return {};
    if (!doubt.from) return { sure: 1 };
    if (d.verdict === 'wait') return {};
    // 這段時間除過息的，確認完一起放進提醒
    return { sure: d.verdict === 'split' && doubt.split ? doubt.split : 1, ...(doubt.due ? { due: doubt.due } : {}) };
  };
  return {
    category: k.category,
    name: k.using && !k.fund ? tidyName(d.name, k.ticker) : d.name.trim(),
    currency: d.cur,
    targetPercent: k.safe ? 0 : (r.target ?? 0),
    // 留空＝還沒決定，和「目標就是 0」不同。現金常有好幾個帳戶，空的就是 0
    noTarget: !k.cashy && r.target === undefined,
    cap: k.safe ? undefined : r.cap,
    sellLimit: k.safe ? undefined : (r.limit ?? undefined),
    noBuy: !k.safe && d.noBuy,
    hold: !k.safe && d.hold,
    qty: k.using ? r.count : (r.worth as number),
    ...(r.relative ? { delta: k.using ? r.count - (old?.liveQty ?? 0) : (r.worth as number) - (old?.value ?? 0) } : {}),
    fix: r.fixing || fix,
    // 動過才送出去：換了幣別的，成本要重新填
    ...(k.using && d.avg !== avgFor(old, doubt, d.verdict) ? { avg: r.avg || null } : {}),
    ...(k.using && px
      ? { live: { code: k.ticker, px: px.px, prev: px.prev, day: px.day, est: !!old && !k.same && !d.typed } }
      : {}),
    ...sure(),
    ...(r.paid ? { paid: r.paid } : {}),
    ...(f.buying && k.using ? { day: d.day } : {}),
    dca:
      k.using && d.dca && r.dca.amount > 0
        ? { day: r.dca.day, amount: r.dca.amount, start: dcaStart(r.dca.day, now), from: d.dcaFrom || undefined }
        : null,
  };
}
/** 可以扣款、可以放錢的帳戶 */
export const accountsOf = (assets: Asset[]) => assets.filter(isCashLike);
