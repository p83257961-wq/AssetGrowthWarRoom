import type { AllocDoc, Asset, Closing, Flow, GrowthDoc, RecordRow } from './types';
import type { SyncedDoc } from './store';
import { buildSnapshot, totalsOf, toTwd, upsertSnapshot } from './alloc';
import { inOf, outOf, recordDay } from './calc';
import type { Clock } from './clock';
import { backToNow, endOf, logTrade, rebase, rollMonth, saveRecord } from './edit';
import { addMonths, dayOf, gap, monthEnd, monthOf, pad2 } from './format';
import { withGone } from './fuse';
import { dividendsIn, monthMoves, partsIn, shift } from './money';
import { isAt } from './ops';
import { causeOf, evenOut, healFlows, lostIn, missing, partOf } from './pair';
import { add, isAuto, qtyOf, roundQty, roundValue } from './qty';
import {
  applyQuotes,
  baseCash,
  dayText,
  laterCost,
  priceNext,
  priceThen,
  refix,
  type OddPrice,
  type Priced,
} from './quotes';
import { buyOn, closeOn, type getQuotes, type getRate, type Quote } from './source';
import { marketOf } from './ticker';

/* 自動記帳：抓價格、定期定額、月底快照、月結。
   三個原則：① 動手前先跟雲端要一次最新的內容 ② 價格還沒定案、或看起來不對，就先不記，等下次
             ③ 自動寫的永遠讓給人手寫的 */

/* ── 定期定額 ── */
/** 每月 31 號遇到小月，就是那個月的最後一天 */
export const buyDay = (month: string, day: number) => `${month}-${pad2(Math.min(day, monthEnd(month).getDate()))}`;
/** 剛設定時從哪個月開始算：這個月的扣款日已經到了，就當作已經買過 */
export const dcaStart = (day: number, now: Date) =>
  buyDay(monthOf(now), day) <= dayOf(now) ? monthOf(now) : addMonths(monthOf(now), -1);
/** 下一次扣款是哪一天 */
export const dcaNext = (d: { day: number; last: string }) => buyDay(addMonths(d.last, 1), d.day);

export interface Buy {
  /** 同一檔同一個月只有一個編號，兩台裝置都記了也只算一次 */
  key: string;
  id: string;
  name: string;
  month: string;
  /** 用哪一天的價格成交。扣款日遇到假日就是下一個交易日 */
  date: string;
  shares: number;
  /** 成交價（原幣） */
  px: number;
  /** 花了多少台幣 */
  cost: number;
  /** 那天的美元匯率 */
  fx: number;
  /** 從哪個帳戶扣；沒有就是外面的錢，要記一筆投入 */
  from?: string;
  /** 那天的淨值查不到了，用最接近的估 */
  est?: boolean;
}

/** 找出還沒記的定期定額並查好當天價格。扣款日隔天才記，那時當天的收盤價才出來；最多補 12 個月 */
export async function findBuys(
  assets: Asset[],
  fx: number,
  now: Date,
  quote: typeof getQuotes,
  rate: typeof getRate = async () => null
): Promise<Buy[]> {
  const today = dayOf(now);
  const due = new Map<string, { asset: Asset; month: string }[]>();
  for (const asset of assets) {
    if (!asset.liveDca || !isAuto(asset)) continue;
    let month = addMonths(asset.liveDca.last, 1);
    for (let n = 0; month <= monthOf(now) && n < 12; n++, month = addMonths(month, 1)) {
      const date = buyDay(month, asset.liveDca.day);
      if (date < today) due.set(date, [...(due.get(date) ?? []), { asset, month }]);
    }
  }
  const out: Buy[] = [];
  const stuck = new Set<string>();
  for (const [day, list] of [...due].sort(([x], [y]) => x.localeCompare(y))) {
    const got = await quote(
      list.map((d) => d.asset),
      buyOn(day)
    );
    const abroad = list.some((d) => d.asset.currency === 'USD');
    const usd = abroad ? ((await rate(day, fx).catch(() => null)) ?? fx) : fx;
    for (const { asset, month } of list) {
      const q = got.get(asset.id);
      const p = q && q !== 'err' && !stuck.has(asset.id) ? priceNext(asset, q, day) : null;
      const date = p?.day ?? day;
      // 價格還沒定案：這個月和之後的都先等，下次再試
      if (!p) {
        stuck.add(asset.id);
        continue;
      }
      const each = p.px * (asset.currency === 'USD' ? usd : 1);
      const tw = marketOf(asset) === 'tw';
      const plan = asset.liveDca as NonNullable<Asset['liveDca']>;
      // 台股零股只能買整股，剩下的零頭不算投入
      const shares = tw ? Math.floor(plan.amount / each) : roundQty(asset, plan.amount / each);
      out.push({
        key: `dca-${asset.id}-${month}`,
        id: asset.id,
        name: asset.name,
        month,
        date,
        shares,
        px: p.px,
        cost: shares > 0 ? (tw ? Math.round(shares * each) : plan.amount) : 0,
        fx: usd,
        ...(plan.from ? { from: plan.from } : {}),
        ...(p.near ? { est: true } : {}),
      });
    }
  }
  return out;
}

/** 還沒記過的 */
const fresh = (assets: Asset[], buys: Buy[]) =>
  buys
    .filter((b) => {
      const x = assets.find((y) => y.id === b.id);
      return !!x?.liveDca && b.month > x.liveDca.last && !x.ops?.some((o) => o.id === b.key);
    })
    .sort((p, q) => p.date.localeCompare(q.date));
/** 指定的帳戶還在、餘額也夠，才從那裡扣；不夠就當成外面的錢。照日期一筆一筆扣，兩檔同時扣也不會透支 */
export function whoPays(assets: Asset[], buys: Buy[], fx: number): Set<string> {
  const left = new Map(assets.map((x) => [x.id, toTwd(x, fx)]));
  const out = new Set<string>();
  for (const b of fresh(assets, buys)) {
    const have = b.from ? (left.get(b.from) ?? 0) : 0;
    if (!b.from || !(b.cost > 0) || have < b.cost) continue;
    left.set(b.from, have - b.cost);
    out.add(b.key);
  }
  return out;
}
/** 加股數，並從指定的帳戶扣錢。已經記過的月份會跳過，重複套用也不會多加；沒東西可加就原樣回傳 */
export function addBuys(assets: Asset[], buys: Buy[], fx: number, paid = whoPays(assets, buys, fx)): Asset[] {
  let list = assets;
  for (const b of fresh(assets, buys))
    list = list.map((x) => {
      if (x.id !== b.id) return paid.has(b.key) && x.id === b.from ? shift(x, -b.cost, fx, b.key) : x;
      const n = add(x, b.shares, b.fx, b.key, { px: b.px, day: b.date });
      // 比最近收盤日還早買的，那天的漲跌也有它的份
      const held =
        x.liveDay && b.date < x.liveDay ? { liveHeld: (x.liveHeld ?? (x.liveQty as number)) + b.shares } : {};
      const plan = { ...(x.liveDca as NonNullable<Asset['liveDca']>), last: b.month };
      // 股數是用收盤價算的，和券商實際買到的會差一點
      return { ...n, ...held, liveEst: true, liveDca: plan };
    });
  return list;
}
/** 留下買賣紀錄；用外面的錢買的，另外記成存進來 */
export function logBuys(
  g: GrowthDoc,
  buys: Buy[],
  paid: Set<string>,
  before: Asset[],
  after: Asset[],
  fx: number
): GrowthDoc {
  let out = g;
  const have = new Set(g.flows.map((f) => f.id));
  const more: Flow[] = [];
  for (const b of buys) {
    if (!(b.cost > 0)) continue;
    const [x, y] = [before, after].map((l) => l.find((z) => z.id === b.id));
    const acct = paid.has(b.key) ? b.from : undefined;
    if (x && y)
      out = logTrade(out, { ...y, liveQty: (y.liveQty as number) - b.shares }, y, fx, {
        id: b.key,
        twd: b.cost,
        date: b.date,
        acct,
        auto: true,
        px: b.px,
      });
    if (!acct && !have.has(b.key)) more.push({ id: b.key, date: b.date, amount: b.cost, note: `定期定額 ${b.name}` });
  }
  return more.length ? { ...out, flows: [...more, ...g.flows].sort((p, q) => q.date.localeCompare(p.date)) } : out;
}

/* ── 月結 ── */
interface Valued {
  assets: Asset[];
  /** 月底價還沒定案的那幾檔，先用 seen（那個月最後看到的價格） */
  rough: string[];
  /** 查不到那天的淨值，用別天的：「安聯台灣科技用 12/21 的淨值」 */
  near: string[];
  /** 還沒有月底價的是哪幾檔（編號） */
  loose: string[];
}
/** 月底那天的持倉市值。known＝已經定案的月底價 */
export function closingAssets(
  base: Asset[],
  got: Map<string, Quote>,
  day: string,
  known: Map<string, Priced> = new Map(),
  seen: (id: string) => number | undefined = () => undefined
): Valued {
  const rough: string[] = [];
  const near: string[] = [];
  const loose: string[] = [];
  const assets = base.map((a) => {
    if (!isAuto(a) || !((a.liveQty as number) > 0)) return a;
    const p = known.get(a.id) ?? priceThen(a, got.get(a.id), day);
    if (!p) {
      rough.push(a.name);
      loose.push(a.id);
    }
    if (p?.near && p.day) near.push(`${gap(a.name)}用 ${dayText(p.day)} 的淨值`);
    const px = p?.px ?? seen(a.id);
    return px ? { ...a, value: roundValue((a.liveQty as number) * px, a.currency) } : a;
  });
  return { assets, rough, near, loose };
}

const sums = (held: Asset[], fx: number) => {
  const t = totalsOf(held, fx);
  return {
    totalAssets: Math.round(t.total),
    cashAssets: Math.round(t.cash + t.emergency),
    otherAssets: Math.round(t.other),
  };
};
type Extra = Pick<RecordRow, 'rough' | 'parts'> & { note?: string; /** 現在的持倉 */ now?: Asset[] };

/** 這筆存提款的錢，在那份月底持倉裡了沒有。現在的帳戶有這一筆、月底那份卻沒有，才是之後才進來的；
    兩邊都沒有：餘額還沒送到的就先不算，其他的（以前的版本記的、整批匯入過、太久以前的）看日期 */
const inHeld = (f: Flow, held: Asset[], now: Asset[], day: string) => {
  const id = causeOf(f);
  const has = (l: Asset[]) => l.some((x) => x.ops?.some((o) => isAt(o.id, id) && partOf(o, f)));
  // 更正會連月底那份一起改，不看日期
  if (f.fix) return has(held);
  return f.date <= day && (has(held) || !(has(now) || missing(f, now)));
};
/** 用月底的持倉和匯率把那個月結掉。那個月的總資產是使用者自己填的，就不做；月底前先記過一次的，補到月底為止；
    後面的月份已經先結了，就把併在那一筆裡的存提款拆回來。沒有存提款紀錄就是 0，不自己猜 */
export function autoClose<T extends Pick<GrowthDoc, 'records' | 'flows'>>(
  g: T,
  held: Asset[],
  fx: number,
  day: string,
  { note, rough, parts, now: cur = held }: Extra = {}
): { g: T; row: RecordRow } | null {
  const month = day.slice(0, 7);
  const early = g.records.find((r) => r.month === month);
  const next = g.records.find((r) => r.month > month);
  // 已經結到月底、價格也齊了的，不要再重寫一次：別台可能在比較晚換日的地方，那裡的月底才剛到
  const done = early && early.fill !== 'now' && !early.rough?.length && recordDay(early) >= day;
  if (early && (next || done)) return null;
  const now = sums(held, fx);
  if (!(now.totalAssets > 0)) return null;
  const before = g.records.filter((r) => r.month < month);
  const mine = g.flows.filter((f) => (!f.in || f.in === next?.month) && inHeld(f, held, cur, day));
  // 第一筆月結之前放進來的錢，本來就包含在起始的總資產裡
  const net = before.length ? mine : [];
  const row: RecordRow = {
    month,
    asOf: day,
    ...(early && !early.auto ? {} : { auto: true }),
    fill: 'end',
    note: [early?.note, note].filter(Boolean).join('；'),
    ...now,
    netIn: Math.round((early?.netIn ?? 0) + net.reduce((s, f) => s + inOf(f), 0)),
    netOut: Math.round((early?.netOut ?? 0) + net.reduce((s, f) => s + outOf(f), 0)),
    liabilities: early?.liabilities ?? before[before.length - 1]?.liabilities ?? 0,
    ...(rough?.length ? { rough } : {}),
    ...(parts?.length ? { parts } : {}),
  };
  return { row, g: saveRecord(g, row, undefined, new Set(mine.map((f) => f.id))) };
}

/** 等了這麼久月底價還不齊，就用最後看到的先結，並寫明哪幾檔；價格到齊再補正 */
const WAIT = 5 * 864e5;
/** 過了一個多月還是查不到，就不再等了 */
const GIVE_UP = 40 * 864e5;
const settled = (m: Map<string, Quote | null | 'err'>) =>
  new Map([...m].filter((x): x is [string, Quote] => !!x[1] && x[1] !== 'err'));

interface Env {
  growth: SyncedDoc<GrowthDoc>;
  alloc: SyncedDoc<AllocDoc>;
  quotes: typeof getQuotes;
  rate: typeof getRate;
  now: () => Date;
  clock?: Clock;
}
export interface Report {
  /** 有跟雲端確認過、真的跑過一輪 */
  ok: boolean;
  /** 這次沒抓到價格的標的 */
  failed: string[];
  odd: OddPrice[];
  bought: string[];
  /** 定期定額那天不夠扣的帳戶：先算外面存進來的 */
  short: string[];
  closed: RecordRow | null;
}

export async function runAuto(e: Env): Promise<Report> {
  const report: Report = { ok: false, failed: [], odd: [], bought: [], short: [], closed: null };
  // 這台的日期是錯的，什麼都不要自動做
  if (e.clock?.off) return report;
  // 電腦可能睡了好幾天：先拿到最新的內容，拿不到就什麼都不做
  if (!(await Promise.all([e.growth.refresh(), e.alloc.refresh()])).every(Boolean)) return report;
  report.ok = true;

  const now = e.now();
  const last = addMonths(monthOf(now), -1);
  const end = dayOf(monthEnd(last));
  if (e.clock?.sure) {
    const back = backToNow({ g: e.growth.get(), a: e.alloc.get() }, now);
    e.growth.set(back.g, true);
    e.alloc.set(back.a, true);
  }
  e.alloc.set((s) => rollMonth(s, now), true);
  // 別台裝置重複記的先扣掉，只送到一半的先補上，才不會算到別的月份
  e.growth.set((g) => healFlows(evenOut({ g, a: e.alloc.get() })).g, true);
  if (await updatePrices(e, last, end, report)) {
    const { buys, paid } = await bookBuys(e, now);
    const real = buys.filter((b) => b.shares > 0 && b.name);
    report.bought = [...new Set(real.map((b) => b.name))];
    const poor = real.filter((b) => b.from && !paid.has(b.key)).map((b) => b.from);
    report.short = e.alloc
      .get()
      .assets.filter((x) => poor.includes(x.id))
      .map((x) => x.name);
  }
  // 從最早的開始結；前面那個月還在等價格，後面的就先不結，存提款才不會算到別的月份。
  // 日期比上個月底還晚的（別台時鐘不準）先不動
  // 舊網站剛把持倉蓋掉過：等記那幾筆的裝置打開、補齊了再結
  const lost = lostIn({ g: e.growth.get(), a: e.alloc.get() }).length > 0;
  if (lost && now.getTime() < (e.alloc.get().refData.oldSite?.to ?? 0) + WAIT) return report;
  if (!lost) e.alloc.set((s) => forgetOld(s, now), true);
  for (const { day } of e.alloc.get().refData.closings ?? []) {
    const c = e.alloc.get().refData.closings?.find((x) => x.day === day);
    if (!c || day > end) continue;
    const { row, wait } = await finish(e, c, now, now.getTime() > (c.at ?? endOf(day)) + WAIT);
    report.closed = row ?? report.closed;
    if (wait) break;
  }
  return report;
}

/** 舊網站蓋掉的都補齊了，過幾天就不用再記著 */
function forgetOld(s: AllocDoc, now: Date): Partial<AllocDoc> {
  const { oldSite, ...refData } = s.refData;
  return oldSite && now.getTime() > oldSite.to + WAIT ? { refData } : {};
}

/** 抓最近的收盤價套進持倉，順便把上個月底的價格和匯率記下來。回傳有沒有抓到東西 */
async function updatePrices(e: Env, last: string, end: string, report: Report): Promise<boolean> {
  const list = e.alloc.get().assets.filter(isAuto);
  const want = list.some((x) => marketOf(x) !== 'fund' && (x.liveBase?.month !== last || x.liveBase.est));
  const { refData: ref, assets: held } = e.alloc.get();
  const abroad = held.some((x) => x.currency === 'USD');
  const b = ref.fxBase;
  const [raw, rate] = await Promise.all([
    list.length ? e.quotes(list, want ? closeOn(end) : undefined) : new Map<string, Quote | null | 'err'>(),
    abroad && ref.fxAuto !== false && (b?.month !== last || b.est) ? e.rate(end, ref.usdToTwd).catch(() => null) : null,
  ]);
  const got = settled(raw);
  report.failed = list.filter((x) => !got.has(x.id)).map((x) => x.name);

  // 從這裡開始一次做完，抓價格的時候使用者改了什麼都還在
  const s = e.alloc.get();
  const fx = s.refData.usdToTwd;
  const was = s.refData.fxBase?.month === last ? s.refData.fxBase : undefined;
  const guess = { month: last, rate: fx, ...(s.refData.fxAuto === false ? {} : { est: true }) };
  const fxBase = !abroad || (was && !was.est) ? was : rate ? { month: last, rate } : (was ?? guess);
  const c = s.refData.closings?.find((x) => x.day === end);
  const o = { fx, last, fxEnd: fxBase?.rate ?? fx, held: c?.assets };
  const base = was && fxBase ? refix(s.assets, last, was.rate, fxBase.rate) : s.assets;
  const r = applyQuotes(base, got, o);
  const assets = baseCash(r.assets, o);
  report.odd = r.odd;
  if (assets !== s.assets || fxBase !== was) {
    const { fxBase: _, ...rest } = s.refData;
    e.alloc.set(
      {
        assets,
        refData: {
          ...rest,
          ...(fxBase ? { fxBase } : {}),
          ...(r.changed ? { valuesAt: Date.now() } : {}),
        },
      },
      true
    );
  }
  return got.size > 0;
}

/** 把到期的定期定額記進來。月底前扣的款，也算在等著月結的那幾份持倉裡 */
async function bookBuys(e: Env, now: Date): Promise<{ buys: Buy[]; paid: Set<string> }> {
  const first = e.alloc.get();
  const buys = await findBuys(first.assets, first.refData.usdToTwd, now, e.quotes, e.rate);
  const s = e.alloc.get();
  const fx = s.refData.usdToTwd;
  const mine = fresh(s.assets, buys);
  if (!mine.length) return { buys: [], paid: new Set() };
  const paid = whoPays(s.assets, mine, fx);
  const assets = addBuys(s.assets, mine, fx, paid);
  const closings = s.refData.closings?.map((c) => {
    const early = c.rough ? [] : mine.filter((x) => x.date <= c.day);
    return early.length ? { ...c, assets: addBuys(c.assets, early, fx, paid) } : c;
  });
  e.growth.set((g) => logBuys(g, mine, paid, s.assets, assets, fx), true);
  const refData = { ...s.refData, valuesAt: Date.now(), ...(closings ? { closings } : {}) };
  // 月底當天扣的，月初才記：這個月的起點也要含那幾股
  e.alloc.set({ assets: rebase({ ...s, assets, refData }).assets, refData }, true);
  return { buys: mine, paid };
}

/** 月底結算。價格和匯率都定案了才做；force＝不再等，還沒定案的用最後看到的，之後價格到齊再補正一次。
    wait＝還沒到齊，這次沒有結 */
async function finish(
  e: Env,
  c: Closing,
  now: Date,
  force: boolean
): Promise<{ row: RecordRow | null; wait?: boolean }> {
  const { refData: ref, assets: held } = e.alloc.get();
  const month = c.day.slice(0, 7);
  const known = ref.fxBase?.month === month ? ref.fxBase : undefined;
  const bases = held.filter((a) => isAuto(a) && a.liveBase?.month === month);
  const px = new Map(bases.map((a) => [a.id, a.liveBase!.px]));
  const sure = new Map(
    bases
      .filter((a) => !a.liveBase!.est)
      .map((a): [string, Priced] => {
        const { px, near } = a.liveBase!;
        return [a.id, near ? { px, near: true, day: near } : { px }];
      })
  );
  const ask = c.assets.filter((a) => isAuto(a) && (a.liveQty as number) > 0 && !sure.has(a.id));
  const abroad = c.assets.some((a) => a.currency === 'USD');
  const [then, rate] = await Promise.all([
    ask.length ? e.quotes(ask, closeOn(c.day)) : new Map<string, Quote | null | 'err'>(),
    ref.fxAuto === false || !abroad
      ? ref.usdToTwd
      : known && !known.est
        ? known.rate
        : e.rate(c.day, ref.usdToTwd).catch(() => null),
  ]);
  const v = closingAssets(c.assets, settled(then), c.day, sure, (id) => px.get(id));
  const rough = [...v.rough, ...(rate ? [] : ['美元匯率'])];
  // 還沒到齊，下次再試。已經先結過一次的，過了一個多月還是查不到就算了
  if (rough.length && (!force || (c.rough && now.getTime() < endOf(c.day) + GIVE_UP)))
    return { row: null, wait: !c.rough };
  const usd = rate ?? known?.rate ?? ref.usdToTwd;
  const moves = monthMoves(
    { assets: v.assets, refData: { ...ref, usdToTwd: usd, fxBase: undefined } },
    addMonths(month, -1),
    dividendsIn(e.growth.get().trades, month)
  );
  const parts = partsIn(moves);
  e.alloc.set((x) => afterClose(x, c, v, usd, rough.length > 0 && !c.rough), true);

  const g = e.growth.get();
  const near = v.near.join('、');
  if (c.rough) {
    // 先用暫估價結過一次了：總資產沒有被改過才補正，存提款不碰
    const old = g.records.find((r) => r.month === month);
    if (!old?.fill || recordDay(old) !== c.day) return { row: null };
    const { rough: _r, parts: was, ...rest } = old;
    const list = rough.length ? was : parts;
    // 等了一個多月還是沒有的，就維持暫估的數字，並留下一句話
    const why = rough.length ? `${gap(rough.slice(0, 3).join('、'))}查不到月底的數字，用最後看到的` : near;
    const note = [rest.note, rest.note.includes(why) ? '' : why].filter(Boolean).join('；');
    const fixed = { ...(rough.length ? {} : sums(v.assets, usd)), ...(list?.length ? { parts: list } : {}), note };
    e.growth.set((s) => ({ records: s.records.map((r) => (r.month === month ? { ...rest, ...fixed } : r)) }), true);
    return { row: null };
  }
  const done = autoClose(g, v.assets, usd, c.day, { rough, parts, note: near, now: withGone(e.alloc.get()) });
  if (done) e.growth.set(done.g, true);
  return { row: done?.row ?? null };
}

/** 結完之後：拿掉這一份（還有暫估的就留著，到齊再補正），更新那個月的快照，下個月的漲跌從這個月底算起 */
function afterClose(
  s: AllocDoc,
  c: Closing,
  { assets: held, loose }: Valued,
  usd: number,
  rough: boolean
): Partial<AllocDoc> {
  const month = c.day.slice(0, 7);
  const { closings = [], ...rest } = s.refData;
  const left = closings.flatMap((x) => {
    if (x.day === c.day) return rough ? [{ ...x, rough: true }] : [];
    return x.day > c.day && !x.rough ? [{ ...x, assets: baseOn(x.assets, held, month, usd, loose) }] : [x];
  });
  const key = addMonths(month, 1);
  const old = s.snapshots.find((y) => y.monthKey === key);
  // 快照被使用者刪掉了就不要再長回來；整個月都沒打開過的，才補一張
  const skipped = !!c.at && monthOf(new Date(c.at)) > key;
  const at = old ? new Date(old.date) : new Date(endOf(c.day) + 36e5);
  const ref = { ...rest, usdToTwd: usd, valuesAt: endOf(c.day) };
  return {
    refData: left.length ? { ...rest, closings: left } : rest,
    assets: baseOn(s.assets, held, month, usd, loose),
    ...(old || skipped ? { snapshots: upsertSnapshot(s.snapshots, buildSnapshot(held, ref, at, old?.id, month)) } : {}),
  };
}
/** 用月底的市值當下一個月的起點，之後的買賣加進成本。月初先用抓到的價格墊著的，結完也照結的數字重算一次：
    這個月每一檔的賺賠，加起來才會剛好是總資產的變化。更新的月份就不動。
    loose＝還沒有月底價、先用最後看到的那幾檔：要寫明是暫估，不然下次就當成定案，永遠不會補正 */
const baseOn = (assets: Asset[], held: Asset[], month: string, usd: number, loose: string[]): Asset[] =>
  assets.map((a) => {
    const x = held.find((y) => y.id === a.id);
    const had = a.liveBase?.month === month ? a.liveBase : undefined;
    if (!x || (!isAuto(a) && a.currency !== 'USD') || (a.liveBase && a.liveBase.month > month)) return a;
    const qty = qtyOf(x);
    const later = laterCost(x, a);
    if (!(qty > 0) || (had && !later)) return a;
    const rate = a.currency === 'USD' ? usd : 1;
    // 月底之後的買賣，有逐筆記的就用當時的成本
    const guess = (qtyOf(a) - qty) * (isAuto(a) ? (a.livePx ?? 0) : 1);
    const more = later ?? { cost: guess, twd: guess * rate };
    const each = x.value / qty;
    // 市值四捨五入過，除回來的價格會差一點點
    const px = had && Math.abs(had.px / each - 1) < 1e-3 ? had.px : each;
    return {
      ...a,
      liveBase: {
        ...had,
        ...(loose.includes(a.id) ? { est: true } : {}),
        month,
        px,
        qty,
        cost: x.value + more.cost,
        twd: x.value * rate + more.twd,
      },
    };
  });
