import type { AllocDoc, GrowthDoc } from './types';
import type { CloudPort } from './cloud';
import { KEYS, PATHS, ls } from '../config';
import { emptyAlloc } from './alloc';
import { VERSION, allocFromRaw, emptyGrowth, growthFromRaw } from './docs';
import { addMonths, dayOf, monthOf } from './format';
import { same } from './merge';
import { spare } from './store';

/* 版本紀錄，改錯或刪錯可以回到以前。
   這台裝置上：最近兩週每天一份，更早的每個月一份。
   雲端：每個月另外留一份，手機掉了、電腦壞了也找得回來 */
export interface Version {
  at: number;
  reason: string;
  growth: GrowthDoc;
  alloc: AllocDoc;
  /** 存在雲端的那種 */
  cloud?: boolean;
}
interface Stored {
  at: number;
  reason: string;
  /** 存的時候是哪一版的格式 */
  v?: number;
  growth: unknown;
  alloc: unknown;
}
/** 最多留幾份，和「最近」是幾天 */
const KEEP = 30;
const RECENT = 14 * 864e5;

/** 以前存的也照現在的格式整理過再拿出來用；壞掉的回傳 null，不影響別份 */
function open(v: Partial<Stored> | null): Version | null {
  try {
    const growth = v?.growth as Record<string, unknown> | undefined;
    const alloc = v?.alloc as Record<string, unknown> | undefined;
    if (!(Number(v?.at) > 0) || !Array.isArray(growth?.records) || !Array.isArray(alloc?.assets)) return null;
    return {
      at: Number(v?.at),
      reason: String(v?.reason ?? ''),
      growth: { ...emptyGrowth(), ...growthFromRaw({ ...growth, version: v?.v ?? 0 }) },
      alloc: { ...emptyAlloc(), ...allocFromRaw({ ...alloc, v: 2 }) },
    };
  } catch {
    return null;
  }
}
const stored = (): Stored[] => {
  const raw = ls.json<Stored[]>(KEYS.history);
  return Array.isArray(raw) ? raw.filter((v) => v && typeof v === 'object') : [];
};
export const versions = (): Version[] => stored().flatMap((v) => open(v) ?? []);

/** 太多份時留哪些：最近的都留，更早的每個月留一份 */
export function thin(list: Stored[], now = Date.now()): Stored[] {
  const months = new Set<string>();
  const kept = list.filter((v) => {
    if (now - v.at < RECENT) return true;
    const m = monthOf(new Date(v.at));
    if (months.has(m)) return false;
    months.add(m);
    return true;
  });
  return kept.slice(0, KEEP);
}

/** 留一份。回傳 false＝這台裝置放不下，沒留成 */
export function saveVersion(reason: string, growth: GrowthDoc, alloc: AllocDoc): boolean {
  if (!growth.records.length && !alloc.assets.length) return true;
  const list = stored();
  const head = open(list[0]);
  if (head && same([head.growth, head.alloc], [growth, alloc])) return true;
  let next = thin([{ at: Date.now(), reason, v: VERSION, growth, alloc }, ...list]);
  // 空間不夠就從最舊的開始丟
  while (next.length) {
    if (ls.set(KEYS.history, JSON.stringify(next))) return true;
    next = next.slice(0, -1);
  }
  return false;
}

export function saveDaily(growth: GrowthDoc, alloc: AllocDoc) {
  const today = dayOf(new Date());
  if (stored().some((v) => v.reason === '每日' && dayOf(new Date(v.at)) === today)) return;
  saveVersion('每日', growth, alloc);
}

/** 儲存空間滿了：版本紀錄先讓出來，留最新的幾份就好。沒東西可讓就回傳 false */
spare.free = () => {
  const list = stored();
  if (!list.length) return false;
  const next = list.slice(0, Math.floor(list.length / 2));
  if (next.length) ls.set(KEYS.history, JSON.stringify(next));
  else ls.del(KEYS.history);
  return true;
};

/* ── 雲端每月一份 ── */
/** 兩份文件分開放：加在一起，記了十年會超過雲端一份文件的上限（1 MB） */
const pathOf = (month: string, part: 'growth' | 'alloc'): [string, string] => [
  PATHS.growth[0],
  `${PATHS.growth[1]}-backup-${month}${part === 'alloc' ? '-alloc' : ''}`,
];
interface CloudCopy {
  /** 最後留成的是哪個月 */
  month?: string;
  /** 上一次沒留成：雲端不讓寫、或斷線 */
  failed?: boolean;
}
export const cloudCopy = (): CloudCopy => ls.json<CloudCopy>(KEYS.monthly) ?? {};
/** 這個月還沒留過就留一份。沒留成也要記下來，設定裡才看得到；下次打開會再試 */
export async function saveMonthly(port: CloudPort, growth: GrowthDoc, alloc: AllocDoc, now = new Date()) {
  const month = monthOf(now);
  const was = cloudCopy();
  if (was.month === month || (!growth.records.length && !alloc.assets.length)) return;
  const write = (part: 'growth' | 'alloc', body: object) =>
    port.transact(pathOf(month, part), () => ({
      write: { at: now.getTime(), v: VERSION, body: JSON.stringify(body) },
      result: null,
    }));
  const run = async () => {
    // 成長紀錄那一份最後寫：有它在，就是兩份都齊了
    if (await port.transact(pathOf(month, 'growth'), (raw) => ({ write: null, result: !!raw }))) return;
    await write('alloc', alloc);
    await write('growth', growth);
  };
  const next: CloudCopy = await run().then(
    () => ({ month }),
    () => ({ ...was, failed: true })
  );
  ls.set(KEYS.monthly, JSON.stringify(next));
}
/** 最近一年，雲端上留的那幾份。failed＝有幾個月讀不到，不是沒有 */
export async function cloudVersions(port: CloudPort, now = new Date()): Promise<{ list: Version[]; failed: number }> {
  const months = Array.from({ length: 12 }, (_, i) => addMonths(monthOf(now), -i));
  const read = (m: string, part: 'growth' | 'alloc') =>
    port.transact(pathOf(m, part), (raw) => ({ write: null, result: raw }));
  let failed = 0;
  const one = async (m: string): Promise<Version[]> => {
    try {
      const g = await read(m, 'growth');
      const a = g && (await read(m, 'alloc'));
      if (!g || !a) return [];
      const [growth, alloc] = [g, a].map((x) => JSON.parse(String(x.body)));
      const v = open({ at: Number(g.at), v: Number(g.v), growth, alloc });
      return v ? [{ ...v, reason: '雲端每月', cloud: true }] : [];
    } catch {
      failed++;
      return [];
    }
  };
  const list = (await Promise.all(months.map(one))).flat();
  return { list, failed };
}
