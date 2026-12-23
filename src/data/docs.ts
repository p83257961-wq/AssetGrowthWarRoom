import type { AllocDoc, Flow, GrowthDoc, PlanEvent } from './types';
import type { Raw } from './cloud';
import { KEYS, PATHS, BOOK, ls } from '../config';
import { emptyAlloc, normalizeAssets, normalizeRef, normalizeSnapshots } from './alloc';
import { normalizeRecords } from './calc';
import { addMonths, monthOf, num } from './format';
import { mergeFields, mergeList, mergeMap, mergeValue } from './merge';
import { reprice } from './quotes';
import { SyncedDoc, type DocSpec } from './store';

const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v)); // Firestore 不接受 undefined

/* ── 舊版把「範例資料」直接存進每一本帳 ──
   這裡只留指紋，用來認出那份範例，不把內容寫進程式 */
export function fingerprint(s: string): string {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
const LEGACY_RECORDS = '0238e5e74127f172';
const LEGACY_COUNT = 23;
const LEGACY_ASSETS = 'de68ae0594ff6182';
export const recordsPrint = (r: ReturnType<typeof normalizeRecords>) => fingerprint(r.map((x) => `${x.month}:${x.totalAssets}`).join('|'));
export const assetsPrint = (a: { name: string; value: number }[]) => fingerprint(a.map((x) => `${x.name}:${x.value}`).join('|'));
/** 最前面有幾個月是舊版的範例；後面接著自己記的也認得出來 */
export const legacyMonths = (r: ReturnType<typeof normalizeRecords>) => (r.length >= LEGACY_COUNT && recordsPrint(r.slice(0, LEGACY_COUNT)) === LEGACY_RECORDS ? LEGACY_COUNT : 0);
export const isLegacyAssets = (a: { name: string; value: number }[]) => a.length > 0 && assetsPrint(a) === LEGACY_ASSETS;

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
});

/** 舊版的事件記「第幾個月後」，每過一個月就跟著往後漂。改成固定年月 */
export function normalizeEvents(list: unknown, lastMonth: string): PlanEvent[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((e) => e && typeof e === 'object')
    .slice(0, 20)
    .map((e, i) => ({
      id: String(e.id || `ev-${i}`),
      at: /^\d{4}-\d{2}$/.test(String(e.at ?? '')) ? String(e.at) : addMonths(lastMonth, Math.max(1, Math.round(num(e.month)) || 12)),
      amount: num(e.amount),
      label: e.label ? String(e.label) : '',
    }));
}
export function normalizeFlows(list: unknown): Flow[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((f) => f && /^\d{4}-\d{2}-\d{2}$/.test(String(f.date ?? '')) && num(f.amount) !== 0)
    .map((f, i) => ({ id: String(f.id || `fl-${i}`), date: String(f.date), amount: num(f.amount), note: f.note ? String(f.note) : '' }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
const swrOf = (v: unknown) => ([4, 3.5, 3.25].includes(Number(v)) ? Number(v) : 4);
const inflOf = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? 2 : Math.min(8, Math.max(0, Number(v))));

export function growthFromRaw(raw: Record<string, unknown>): Partial<GrowthDoc> {
  const out: Partial<GrowthDoc> = {};
  if (Array.isArray(raw.records)) out.records = normalizeRecords(raw.records);
  if (raw.goalValue != null) out.goalValue = num(raw.goalValue);
  if (raw.fireExpense != null) out.fireExpense = num(raw.fireExpense);
  if (raw.firePassiveIncome != null) out.firePassiveIncome = num(raw.firePassiveIncome);
  const last = out.records?.length ? out.records[out.records.length - 1].month : monthOf(new Date());
  if (Array.isArray(raw.scenarioEvents)) out.scenarioEvents = normalizeEvents(raw.scenarioEvents, last);
  if (Array.isArray(raw.flows)) out.flows = normalizeFlows(raw.flows);
  if (raw.fireSwr != null) out.fireSwr = swrOf(raw.fireSwr);
  if (raw.inflationPct != null) out.inflationPct = inflOf(raw.inflationPct);
  if (raw.monthlyExpense != null) out.monthlyExpense = num(raw.monthlyExpense);
  return out;
}

const growthSpec: DocSpec<GrowthDoc> = {
  path: PATHS.growth,
  metaKey: KEYS.growthMeta,
  empty: emptyGrowth,
  readLocal() {
    const v2 = ls.json<Record<string, unknown>>(KEYS.growthV2);
    if (v2) return { ...emptyGrowth(), ...growthFromRaw(v2) };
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
      scenarioEvents: normalizeEvents(ls.json(KEYS.events), records.length ? records[records.length - 1].month : monthOf(new Date())),
      fireSwr: swrOf(ls.get(KEYS.swr)),
      // 舊版在新裝置會把通膨誤存成 0，所以 0 不採用
      inflationPct: oldInfl > 0 && oldInfl <= 8 ? oldInfl : 2,
    };
  },
  writeLocal(s) {
    ls.set(KEYS.growthV2, JSON.stringify(s));
    // 舊鍵同步更新，萬一要退回舊版也接得上
    ls.set(KEYS.records, JSON.stringify({ records: s.records, updatedAt: Date.now() }));
    ls.set(KEYS.goalFire, JSON.stringify({ goalValue: s.goalValue, fireExpense: s.fireExpense, firePassive: s.firePassiveIncome }));
  },
  fromCloud: (raw: NonNullable<Raw>) => growthFromRaw(raw),
  toCloud(s) {
    const last = s.records.length ? s.records[s.records.length - 1].month : monthOf(new Date());
    const [y, m] = last.split('-').map(Number);
    return clean({
      ...s,
      scenarioEvents: s.scenarioEvents.map((e) => {
        const [ey, em] = e.at.split('-').map(Number);
        return { ...e, amount: String(e.amount), month: String(Math.max(1, (ey - y) * 12 + em - m)) };
      }),
      appName: 'asset-growth-war-room',
      version: 2,
    });
  },
  merge(b, l, r, pr) {
    const base = b ?? undefined;
    const list = <K extends 'records' | 'scenarioEvents' | 'flows'>(k: K, key: (x: GrowthDoc[K][number]) => string) =>
      (r[k] === undefined ? l[k] : mergeList(base?.[k] as GrowthDoc[K][number][] | undefined, l[k] as GrowthDoc[K][number][], r[k] as GrowthDoc[K][number][], key, pr)) as GrowthDoc[K];
    const val = <K extends 'goalValue' | 'fireExpense' | 'firePassiveIncome' | 'fireSwr' | 'inflationPct' | 'monthlyExpense'>(k: K) =>
      r[k] === undefined ? l[k] : mergeValue(base?.[k] as number | undefined, l[k], r[k] as number, pr);
    return {
      records: normalizeRecords(list('records', (x) => (x as GrowthDoc['records'][number]).month)),
      goalValue: val('goalValue'),
      fireExpense: val('fireExpense'),
      firePassiveIncome: val('firePassiveIncome'),
      scenarioEvents: list('scenarioEvents', (x) => (x as PlanEvent).id),
      flows: normalizeFlows(list('flows', (x) => (x as Flow).id)),
      fireSwr: val('fireSwr'),
      inflationPct: val('inflationPct'),
      monthlyExpense: val('monthlyExpense'),
    };
  },
  isEmpty: (s) => !s.records.length && !s.goalValue && !s.fireExpense && !s.flows.length && !s.scenarioEvents.length,
};

/* ── 資產配置 ── */
export function allocFromRaw(raw: Record<string, unknown>): Partial<AllocDoc> {
  const out: Partial<AllocDoc> = {};
  if (Array.isArray(raw.assets)) out.assets = normalizeAssets(raw.assets);
  if (raw.refData && typeof raw.refData === 'object') {
    out.refData = normalizeRef(raw.refData);
    // 舊網站改持倉時不會更新 valuesAt，也不會留下 v 這個記號：看到沒有記號，就以那次存檔的時間為準
    const at = Number(raw.updatedAtClient) || Date.parse(String(raw.updatedAt ?? '')) || 0;
    if (raw.v !== 2 && at) out.refData.valuesAt = Math.max(out.refData.valuesAt ?? 0, at);
  }
  if (Array.isArray(raw.snapshots)) out.snapshots = normalizeSnapshots(raw.snapshots);
  if (Array.isArray(raw.categoryOrder)) out.categoryOrder = raw.categoryOrder.map(String);
  return out;
}

const allocSpec: DocSpec<AllocDoc> = {
  path: PATHS.alloc,
  metaKey: KEYS.allocMeta,
  empty: emptyAlloc,
  readLocal() {
    const raw = ls.json<Record<string, unknown>>(KEYS.alloc);
    if (!raw) return null;
    const s = { ...emptyAlloc(), ...allocFromRaw(raw) };
    // 舊版第一次開啟時會塞一組範例持倉，認出來就不當成真資料
    // 只在第一次接手時這樣做；之後交給畫面上的「清掉範例」讓使用者自己決定
    return isLegacyAssets(s.assets) && !ls.get(KEYS.allocMeta) ? { ...s, assets: [] } : s;
  },
  writeLocal: (s) => void ls.set(KEYS.alloc, JSON.stringify(s)),
  fromCloud: (raw) => allocFromRaw(raw),
  toCloud: (s) => clean({ ...s, v: 2, updatedAt: new Date().toISOString() }),
  merge(b, l, r, pr) {
    const base = b ?? undefined;
    return {
      // 每台裝置打開都會抓股價，同一檔很容易兩邊都動到：逐欄合併，再用合併後的股數和價格算市值
      assets: r.assets === undefined ? l.assets : mergeList(base?.assets, l.assets, r.assets, (x) => x.id, pr, (x, y, z) => reprice(mergeFields(x, y, z, pr))),
      refData: r.refData === undefined ? l.refData : mergeMap(base?.refData, l.refData, r.refData, pr),
      snapshots: r.snapshots === undefined ? l.snapshots : normalizeSnapshots(mergeList(base?.snapshots, l.snapshots, r.snapshots, (x) => x.monthKey, pr)),
      categoryOrder: r.categoryOrder === undefined ? l.categoryOrder : mergeValue(base?.categoryOrder, l.categoryOrder, r.categoryOrder, pr),
    };
  },
  isEmpty: (s) => !s.assets.length && !s.snapshots.length,
};

export const createGrowth = () => new SyncedDoc(growthSpec);
export const createAlloc = () => new SyncedDoc(allocSpec);
