import type {
  AllocDoc,
  Asset,
  Assume,
  Clash,
  Flow,
  GrowthDoc,
  Order,
  PlanEvent,
  Prefs,
  RecordRow,
  Trade,
} from './types';
import { STAMPS } from './types';
import type { Raw } from './cloud';
import { BOOK, KEYS, PATHS, ls } from '../config';
import { emptyAlloc, normalizeAssets, normalizeRef, normalizeSnapshots } from './alloc';
import { START } from './assume';
import { normalizeRecords, recordDay } from './calc';
import { addMonths, isDay, isMonth, monthOf, num, uid } from './format';
import {
  balance,
  follow,
  fromOld,
  fuseAssets,
  fuseHistory,
  fuseRef,
  fuseSnapshot,
  fuseTrades,
  overwritten,
  refund,
  uncount,
  undoAsset,
  voided,
  withGone,
} from './fuse';
import { isLegacyAssets, legacyMonths } from './legacy';
import { mergeFields, mergeList, mergeValue, same, undoFields, undoList } from './merge';
import { KEEP_TRADES } from './ops';
import { bury, stamp } from './qty';
import { adoptValue } from './quotes';
import { rebase } from './roll';
import { SyncedDoc, type DocSpec } from './store';

/* 兩份文件的樣子：怎麼從本機、雲端、舊版讀進來，怎麼寫出去。壞掉的欄位在這裡擋下來，後面的程式就不用再防 */

/** Firestore 不接受 undefined */
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** 從這一版開始，每筆存提款都會註明算進哪個月 */
export const VERSION = 4;

const objects = (list: unknown): any[] =>
  Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];

/* ── 兩份文件都有的紙條 ── */
const clashKey = (c: Clash) => `${c.kind}|${c.id}|${c.what}`;
const normalizeClashes = (list: unknown): Clash[] =>
  objects(list)
    .filter((c) => c.id && c.what && (c.kind === 'asset' || c.kind === 'record'))
    .map((c) => ({
      kind: c.kind,
      id: String(c.id),
      name: String(c.name ?? ''),
      what: String(c.what),
      a: num(c.a),
      b: num(c.b),
      kept: num(c.kept),
    }))
    .slice(-20);
const fuseClashes = (b: Clash[] | undefined, l: Clash[], r: Clash[] | undefined, pr: boolean) =>
  r === undefined ? l : mergeList(b, l, r, clashKey, pr);
/** 同一件事只留最新的那張 */
const addClashes = <T extends { clashes: Clash[] }>(s: T, found: Clash[]): T => {
  if (!found.length) return s;
  const now = new Set(found.map(clashKey));
  return { ...s, clashes: [...s.clashes.filter((c) => !now.has(clashKey(c))), ...found].slice(-20) };
};

/* ── 成長紀錄 ── */
export const emptyGrowth = (): GrowthDoc => ({
  records: [],
  goalValue: 0,
  fireExpense: 0,
  firePassiveIncome: 0,
  scenarioEvents: [],
  flows: [],
  fireSwr: 4,
  inflationPct: 2,
  monthlyExpense: 0,
  assume: START,
  prefs: { hide: [] },
  trades: [],
  order: null,
  clashes: [],
});

/** 舊版的事件記「第幾個月後」，每過一個月就跟著往後漂。改成固定年月 */
/** 金額是 0 的不留：以前的版本可以加了不填，圖上會多一條沒有意義的線 */
const normalizeEvents = (list: unknown, lastMonth: string): PlanEvent[] =>
  objects(list)
    .map((e, i) => ({
      id: String(e.id || `ev-${i}`),
      at: isMonth(e.at) ? String(e.at) : addMonths(lastMonth, Math.max(1, Math.round(num(e.month)) || 12)),
      amount: num(e.amount),
      label: e.label ? String(e.label) : '',
    }))
    .filter((e) => e.amount !== 0);

const normalizeFlows = (list: unknown): Flow[] =>
  objects(list)
    .filter((f) => isDay(f.date) && num(f.amount) !== 0)
    .map((f, i) => ({
      id: String(f.id || `fl-${i}`),
      date: String(f.date),
      amount: num(f.amount),
      note: f.note ? String(f.note) : '',
      ...(isMonth(f.in) ? { in: String(f.in) } : {}),
      ...(f.acct ? { acct: String(f.acct) } : {}),
      ...(num(f.w) > 0 ? { w: num(f.w) } : {}),
      ...(f.by ? { by: String(f.by) } : {}),
      ...(num(f.o) > 0 ? { o: num(f.o) } : {}),
      ...(f.fix ? { fix: true } : {}),
      ...(num(f.was) > 0 ? { was: num(f.was) } : {}),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

/** 以前的存提款沒有註明算進哪個月，當時是看日期的：照日期補上 */
function markFlows(flows: Flow[], records: RecordRow[]): Flow[] {
  return flows.map((f) => {
    if (f.in) return f;
    const r = records.find((x) => recordDay(x) >= f.date);
    return r ? { ...f, in: r.month } : f;
  });
}

const normalizeTrades = (list: unknown): Trade[] =>
  objects(list)
    .filter((t) => t.id && t.asset && isDay(t.date) && (num(t.qty) !== 0 || num(t.twd) !== 0 || t.cut))
    .map((t) => ({
      id: String(t.id),
      date: String(t.date),
      asset: String(t.asset),
      name: String(t.name ?? ''),
      qty: num(t.qty),
      twd: num(t.twd),
      ...(num(t.px) > 0 ? { px: num(t.px) } : {}),
      currency: t.currency === 'USD' ? ('USD' as const) : ('TWD' as const),
      ...(t.acct ? { acct: String(t.acct) } : {}),
      ...(t.auto ? { auto: true } : {}),
      ...(num(t.w) > 0 ? { w: num(t.w) } : {}),
      ...(t.was ? { was: { qty: num(t.was.qty), twd: num(t.was.twd) } } : {}),
      ...(num(t.o) > 0 ? { o: num(t.o) } : {}),
      ...(t.late ? { late: true } : {}),
      ...(t.cut ? { cut: true } : {}),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, KEEP_TRADES);

function normalizeOrder(raw: unknown): Order | null {
  const x = (raw && typeof raw === 'object' ? raw : {}) as Partial<Order>;
  const list = objects(x.list)
    .filter((t) => t.id && num(t.twd))
    .map((t) => ({
      id: String(t.id),
      name: String(t.name ?? ''),
      twd: num(t.twd),
      ...(num(t.qty) ? { qty: num(t.qty) } : {}),
    }));
  if (!list.length || !(num(x.at) > 0)) return null;
  return { at: num(x.at), flow: num(x.flow), mode: x.mode === 'in' || x.mode === 'out' ? x.mode : 'rebalance', list };
}

const swrOf = (v: unknown) => ([4, 3.5, 3.25].includes(Number(v)) ? Number(v) : 4);
const within = (v: unknown, lo: number, hi: number, d: number) =>
  v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Math.min(hi, Math.max(lo, Number(v)));
function normalizeAssume(raw: unknown): Assume {
  const x = (raw && typeof raw === 'object' ? raw : {}) as Partial<Assume>;
  return {
    r: within(x.r, -10, 30, START.r),
    vol: within(x.vol, 0, 45, START.vol),
    add: x.add === null || x.add === undefined || !Number.isFinite(Number(x.add)) ? null : Number(x.add),
    grow: within(x.grow, 0, 10, START.grow),
    years: [2, 5, 10, 20, 30].includes(Number(x.years)) ? Number(x.years) : START.years,
    real: !!x.real,
  };
}
function normalizePrefs(raw: unknown): Prefs {
  const x = (raw && typeof raw === 'object' ? raw : {}) as Partial<Prefs>;
  // 雲端上是「哪一件|哪個月」的清單：雲端存物件時是合併寫入，拿掉其中一項會拿不掉
  const pairs = Array.isArray(x.later)
    ? x.later.map((s) => [String(s).slice(0, -8), String(s).slice(-7)])
    : Object.entries(x.later && typeof x.later === 'object' ? x.later : {});
  const later = pairs.filter(([k, m]) => k && isMonth(m));
  return {
    ...(x.gain === 'red' || x.gain === 'green' ? { gain: x.gain } : {}),
    hide: Array.isArray(x.hide) ? [...new Set(x.hide.map(String))].slice(-60) : [],
    ...(later.length ? { later: Object.fromEntries(later.slice(-60)) } : {}),
  };
}

export function growthFromRaw(raw: Record<string, unknown>): Partial<GrowthDoc> {
  const out: Partial<GrowthDoc> = {};
  if (Array.isArray(raw.records)) out.records = normalizeRecords(raw.records);
  if (raw.goalValue != null) out.goalValue = num(raw.goalValue);
  if (raw.fireExpense != null) out.fireExpense = num(raw.fireExpense);
  if (raw.firePassiveIncome != null) out.firePassiveIncome = num(raw.firePassiveIncome);
  const last = out.records?.length ? out.records[out.records.length - 1].month : monthOf(new Date());
  if (Array.isArray(raw.scenarioEvents)) out.scenarioEvents = normalizeEvents(raw.scenarioEvents, last);
  if (Array.isArray(raw.flows)) {
    out.flows = normalizeFlows(raw.flows);
    if (!(num(raw.version) >= VERSION)) out.flows = markFlows(out.flows, out.records ?? []);
  }
  if (raw.fireSwr != null) out.fireSwr = swrOf(raw.fireSwr);
  if (raw.inflationPct != null) out.inflationPct = within(raw.inflationPct, 0, 8, 2);
  if (raw.monthlyExpense != null) out.monthlyExpense = num(raw.monthlyExpense);
  if (raw.assume != null) out.assume = normalizeAssume(raw.assume);
  if (raw.prefs != null) out.prefs = normalizePrefs(raw.prefs);
  if (Array.isArray(raw.trades)) out.trades = normalizeTrades(raw.trades);
  if (raw.order !== undefined) out.order = normalizeOrder(raw.order);
  if (Array.isArray(raw.clashes)) out.clashes = normalizeClashes(raw.clashes);
  return out;
}

/** 按過的提醒，兩台各按一個要都算 */
function fusePrefs(b: Prefs | undefined, l: Prefs, r: Prefs, pr: boolean): Prefs {
  const { later: _, ...out } = mergeFields(b, l, r, pr);
  // 收起來的都算數，又叫回來的也算數
  const later = b ? mergeFields(b.later ?? {}, l.later ?? {}, r.later ?? {}, pr) : { ...l.later, ...r.later };
  return {
    ...out,
    hide: mergeList(b?.hide, l.hide, r.hide, (x) => x, pr),
    ...(Object.keys(later).length ? { later } : {}),
  };
}

type Plain =
  | 'goalValue'
  | 'fireExpense'
  | 'firePassiveIncome'
  | 'fireSwr'
  | 'inflationPct'
  | 'monthlyExpense'
  | 'assume'
  | 'order';

const growthSpec: DocSpec<GrowthDoc> = {
  path: PATHS.growth,
  metaKey: KEYS.growthMeta,
  own: { version: VERSION },
  empty: emptyGrowth,
  readLocal() {
    const v2 = ls.json<Record<string, unknown>>(KEYS.growthV2);
    // 假設原本只存在這台裝置，搬進帳本
    return v2 ? { ...emptyGrowth(), assume: normalizeAssume(ls.json(KEYS.assume)), ...growthFromRaw(v2) } : null;
  },
  readLegacy() {
    // 從舊版的幾個本機鍵接過來
    const old = ls.json<{ records?: unknown }>(KEYS.records);
    const gf = ls.json<{ goalValue?: number; fireExpense?: number; firePassive?: number }>(KEYS.goalFire);
    if (!old && !gf) return null;
    let records = normalizeRecords(old?.records);
    if (BOOK === 'wife') records = records.slice(legacyMonths(records));
    const oldInfl = Number(ls.get(KEYS.inflation));
    return {
      ...emptyGrowth(),
      records,
      goalValue: num(gf?.goalValue),
      fireExpense: num(gf?.fireExpense),
      firePassiveIncome: num(gf?.firePassive),
      scenarioEvents: normalizeEvents(
        ls.json(KEYS.events),
        records.length ? records[records.length - 1].month : monthOf(new Date())
      ),
      fireSwr: swrOf(ls.get(KEYS.swr)),
      // 舊版在新裝置會把通膨誤存成 0，所以 0 不採用
      inflationPct: oldInfl > 0 && oldInfl <= 8 ? oldInfl : 2,
    };
  },
  writeLocal(s) {
    ls.set(KEYS.growthV2, JSON.stringify({ ...s, version: VERSION }));
    // 舊鍵同步更新，萬一要退回舊版也接得上
    ls.set(KEYS.records, JSON.stringify({ records: s.records, updatedAt: Date.now() }));
    ls.set(
      KEYS.goalFire,
      JSON.stringify({ goalValue: s.goalValue, fireExpense: s.fireExpense, firePassive: s.firePassiveIncome })
    );
  },
  fromCloud: (raw: NonNullable<Raw>) => growthFromRaw(raw),
  toCloud(s) {
    const last = s.records.length ? s.records[s.records.length - 1].month : monthOf(new Date());
    const [y, m] = last.split('-').map(Number);
    return clean({
      ...s,
      prefs: { gain: null, ...s.prefs, later: Object.entries(s.prefs.later ?? {}).map(([k, m]) => `${k}|${m}`) },
      scenarioEvents: s.scenarioEvents.map((e) => {
        const [ey, em] = e.at.split('-').map(Number);
        return { ...e, amount: String(e.amount), month: String(Math.max(1, (ey - y) * 12 + em - m)) };
      }),
      appName: 'asset-growth-war-room',
      version: VERSION,
    });
  },
  merge(b, l, r, pr, note) {
    const val = <K extends Plain>(k: K): GrowthDoc[K] =>
      r[k] === undefined ? l[k] : mergeValue(b?.[k] as GrowthDoc[K] | undefined, l[k], r[k] as GrowthDoc[K], pr);
    // 雲端那份沒有這一欄（以前的版本存的）：它不知道這件事，就是和起點一樣，不是和這台一樣
    const past = {
      records: r.records ?? b?.records ?? [],
      flows: r.flows ?? b?.flows ?? [],
      trades: r.trades ?? b?.trades ?? [],
    };
    const h = fuseHistory(b ?? undefined, l, past, pr, note);
    return {
      records: normalizeRecords(h.records),
      flows: normalizeFlows(h.flows),
      goalValue: val('goalValue'),
      fireExpense: val('fireExpense'),
      firePassiveIncome: val('firePassiveIncome'),
      scenarioEvents: r.scenarioEvents
        ? mergeList(b?.scenarioEvents, l.scenarioEvents, r.scenarioEvents, (x) => x.id, pr)
        : l.scenarioEvents,
      fireSwr: val('fireSwr'),
      inflationPct: val('inflationPct'),
      monthlyExpense: val('monthlyExpense'),
      assume: val('assume'),
      prefs: r.prefs === undefined ? l.prefs : fusePrefs(b?.prefs, l.prefs, r.prefs, pr),
      trades: r.trades ? normalizeTrades(fuseTrades(b?.trades, l.trades, r.trades, pr)) : l.trades,
      order: val('order'),
      clashes: fuseClashes(b?.clashes, l.clashes, r.clashes, pr),
    };
  },
  addClashes,
  keys: {
    records: (x: RecordRow) => x.month,
    flows: (x: Flow) => x.id,
    scenarioEvents: (x: PlanEvent) => x.id,
    trades: (x: Trade) => x.id,
    clashes: clashKey,
  },
  undoItem: (b, a, c) => undoFields(b as object, a as object, c as object),
  afterUndo(out, _b, a, c) {
    // 剛記的那筆，在按復原之前已經被自動月結算進去了：從那筆月結裡一起扣掉
    const gone = c.flows.filter(
      (f) => f.in && !out.flows.some((x) => x.id === f.id) && a.flows.some((x) => x.id === f.id && x.in !== f.in)
    );
    // 刪掉又復原的買賣、存提款：重新蓋上時間，才不會被當成該刪的（見 dropDead）。
    // 兩份文件是分開送的，別台可能先收到這一份，那時它的持倉還寫著「刪掉了」
    const w = stamp(uid());
    const back = <T extends { id: string }>(l: T[], had: T[]) => {
      const ids = new Set(had.map((x) => x.id));
      return l.map((x) => (ids.has(x.id) ? x : { ...x, w }));
    };
    const h = { records: out.records, flows: back(out.flows, c.flows) };
    return { ...out, trades: back(out.trades, c.trades), ...gone.reduce(uncount, h) };
  },
  // 每一欄都還是預設值才算空的：只有買賣紀錄、生活費的新帳本也要上傳
  isEmpty: (s) => Object.entries(emptyGrowth()).every(([k, v]) => same(s[k as keyof GrowthDoc], v)),
};

/* ── 資產配置 ── */
/** old＝這是舊網站存的（它不會留下 v 這個記號）：什麼時候存的，和它載入的那一份持倉最後變動的時間 */
type AllocRead = Partial<AllocDoc> & { old?: { at: number; stamp: number } };
export function allocFromRaw(raw: Record<string, unknown>): AllocRead {
  const out: AllocRead = {};
  if (Array.isArray(raw.assets)) out.assets = normalizeAssets(raw.assets);
  if (Array.isArray(raw.removed))
    out.removed = normalizeAssets(raw.removed)
      .slice(-20)
      .map((x) => ({ ...x, gone: true }));
  if (raw.refData && typeof raw.refData === 'object') {
    out.refData = normalizeRef(raw.refData);
    const at = Number(raw.updatedAtClient) || Date.parse(String(raw.updatedAt ?? '')) || 0;
    if (raw.v !== 2 && at) out.old = { at, stamp: Math.max(out.refData.valuesAt ?? 0, out.refData.handAt ?? 0) };
  }
  if (Array.isArray(raw.snapshots)) out.snapshots = normalizeSnapshots(raw.snapshots);
  if (Array.isArray(raw.categoryOrder)) out.categoryOrder = raw.categoryOrder.map(String);
  if (Array.isArray(raw.clashes)) out.clashes = normalizeClashes(raw.clashes);
  return out;
}
const worthOf = (l: Asset[] | undefined) => (l ?? []).map((x) => [x.id, x.value, x.currency]);
/** 舊網站存的：在那邊直接改的市值要算數，股數跟著換算；它手上的內容比較舊時，只取它改過的部分 */
function readOld(b: Partial<AllocDoc> | null, r: AllocRead): Partial<AllocDoc> {
  const { old, ...doc } = r;
  if (!old) return doc;
  const seen = b?.assets && b.refData ? { ...b, assets: b.assets, removed: b.removed ?? [], refData: b.refData } : null;
  const x = seen ? fromOld(seen, doc, old.stamp, old.at) : doc;
  const assets = x.assets?.map((y) => adoptValue(y, old.at));
  // 持倉真的變了，才算有人動過（它每個月一號打開也會存一次檔）
  const hand = !!assets && !same(worthOf(b?.assets), worthOf(assets));
  // 舊網站改持倉時不會更新這兩個時間，以那次存檔的時間為準。沒改就不動，不然會以為月底之後有人改過
  const at = (t: number | undefined) => Math.max(t ?? 0, old.at);
  const { valuesAt, handAt } = x.refData ?? {};
  const from = Math.min(old.stamp, b?.refData?.oldSite?.from ?? Infinity);
  // 它不認得的時間欄位可能沒寫回來：不是拿掉了
  const times = Object.fromEntries(STAMPS.map((k) => [k, b?.refData?.[k]]).filter(([, t]) => t));
  const refData = x.refData && {
    ...times,
    ...x.refData,
    ...(hand ? { valuesAt: at(valuesAt), handAt: at(handAt) } : {}),
    oldSite: { from, to: old.at },
  };
  return { ...x, ...(assets ? { assets } : {}), ...(refData ? { refData } : {}) };
}

const allocSpec: DocSpec<AllocDoc> = {
  path: PATHS.alloc,
  metaKey: KEYS.allocMeta,
  own: { v: 2 },
  empty: emptyAlloc,
  readLocal() {
    const raw = ls.get(KEYS.allocMeta) ? ls.json<Record<string, unknown>>(KEYS.alloc) : null;
    return raw ? { ...emptyAlloc(), ...allocFromRaw({ ...raw, v: 2 }) } : null;
  },
  readLegacy() {
    const raw = ls.json<Record<string, unknown>>(KEYS.alloc);
    if (!raw) return null;
    const s = { ...emptyAlloc(), ...allocFromRaw({ ...raw, v: 2 }) };
    // 舊版第一次開啟時會塞一組範例持倉，認出來就不當成真資料
    // 只在第一次接手時這樣做；之後交給畫面上的「清掉範例」讓使用者自己決定
    return isLegacyAssets(s.assets) ? { ...s, assets: [] } : s;
  },
  writeLocal: (s) => void ls.set(KEYS.alloc, JSON.stringify(s)),
  fromCloud: (raw) => allocFromRaw(raw),
  // 雲端是「合併寫入」，少寫一個欄位不會把它刪掉，要明白寫成 null。裡面那一層（fxBase 的 est）也是：
  // 不然雲端永遠留著「還沒公布」，這台永遠覺得和雲端不一樣，會一直上傳停不下來
  toCloud: (s) =>
    clean({
      ...s,
      refData: {
        ...s.refData,
        closings: s.refData.closings ?? [],
        fxBase: s.refData.fxBase ? { est: null, ...s.refData.fxBase } : null,
        oldSite: s.refData.oldSite ?? null,
        ...Object.fromEntries(STAMPS.map((k) => [k, s.refData[k] ?? null])),
      },
      v: 2,
      updatedAt: new Date().toISOString(),
    }),
  merge(b, l, raw: AllocRead, pr, note) {
    const r = readOld(b, raw);
    const base =
      b?.assets && b.refData ? { assets: b.assets, removed: b.removed ?? [], refData: b.refData } : undefined;
    const assets = r.assets ?? l.assets;
    const has = (x: Asset) => assets.some((y) => y.id === x.id);
    // 還沒有這一欄（舊網站整份蓋掉、或上一版存的）：當作它不知道我們移除過什麼
    const removed = r.removed ?? (b?.removed ?? []).filter((x) => !has(x));
    // 在舊網站上刪掉的：照這邊的樣子收起來，別台才知道是刪掉的
    const cut = raw.old ? (b?.assets ?? []).filter((x) => !has(x) && !removed.some((y) => y.id === x.id)) : [];
    const fx = (r.refData ?? l.refData).usdToTwd;
    const remote = {
      assets,
      removed: [...removed, ...cut.map((x) => bury(x, fx, `old-${raw.old?.at}-${x.id}`))],
      refData: r.refData ?? l.refData,
    };
    const refData = fuseRef(base, l, remote, pr);
    // 移除的和還在的放在一起合：一台移除、另一台同時動過，才算得清楚
    const old = b?.assets && withGone({ assets: b.assets, removed: b.removed ?? [] });
    const stale = overwritten(base, l, remote);
    const all = fuseAssets(old, withGone(l), withGone(remote), pr, refData.usdToTwd, note, stale);
    const { assets: live } = rebase({ ...l, assets: all.filter((x) => !x.gone), refData });
    return {
      assets: live,
      removed: all.filter((x) => x.gone),
      refData,
      snapshots:
        r.snapshots === undefined
          ? l.snapshots
          : normalizeSnapshots(
              mergeList(b?.snapshots, l.snapshots, r.snapshots, (x) => x.monthKey, pr, {
                fuse: (_, y, z) => fuseSnapshot(y, z),
              })
            ),
      categoryOrder:
        r.categoryOrder === undefined
          ? l.categoryOrder
          : mergeValue(b?.categoryOrder, l.categoryOrder, r.categoryOrder, pr),
      clashes: fuseClashes(b?.clashes, l.clashes, r.clashes, pr),
    };
  },
  addClashes,
  keys: {
    assets: (x: Asset) => x.id,
    removed: (x: Asset) => x.id,
    snapshots: (x: AllocDoc['snapshots'][number]) => x.monthKey,
    clashes: clashKey,
  },
  undoItem: (b, a, c, k) =>
    k === 'assets' || k === 'removed'
      ? undoAsset(b as Asset, a as Asset, c as Asset)
      : undoFields(b as object, a as object, c as object),
  afterUndo(out, b, a, c) {
    // 移除又復原的，這段時間別台可能動過它：和還在的放在一起還原。搬到別的帳戶去的那一邊也要跟著改
    const list = undoList(withGone(b), withGone(a), withGone(c), (x) => x.id, undoAsset);
    // 那次新增的整檔拿掉：也收在移除過的那邊，別台同時買賣過它才對得起來
    const fresh = withGone(a).filter((x) => !withGone(b).some((y) => y.id === x.id) && x.ops?.length);
    const all = balance(refund(follow([...list, ...fresh.map(voided)])));
    return { ...out, assets: all.filter((x) => !x.gone), removed: all.filter((x) => x.gone) };
  },
  isEmpty: (s) => !s.assets.length && !s.snapshots.length,
};

export const createGrowth = () => new SyncedDoc(growthSpec);
export const createAlloc = () => new SyncedDoc(allocSpec);
