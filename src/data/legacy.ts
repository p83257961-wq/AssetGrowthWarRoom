import type { normalizeRecords } from './calc';

/* 舊版把「範例資料」直接存進每一本帳。這裡只留指紋，用來認出那份範例，不把內容寫進程式 */
function fingerprint(s: string): string {
  let a = 0x811c9dc5,
    b = 0x9747b28c;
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
const recordsPrint = (r: ReturnType<typeof normalizeRecords>) =>
  fingerprint(r.map((x) => `${x.month}:${x.totalAssets}`).join('|'));
const assetsPrint = (a: { name: string; value: number }[]) =>
  fingerprint(a.map((x) => `${x.name}:${x.value}`).join('|'));
/** 最前面有幾個月是舊版的範例；後面接著自己記的也認得出來 */
export const legacyMonths = (r: ReturnType<typeof normalizeRecords>) =>
  r.length >= LEGACY_COUNT && recordsPrint(r.slice(0, LEGACY_COUNT)) === LEGACY_RECORDS ? LEGACY_COUNT : 0;
export const isLegacyAssets = (a: { name: string; value: number }[]) =>
  a.length > 0 && assetsPrint(a) === LEGACY_ASSETS;
