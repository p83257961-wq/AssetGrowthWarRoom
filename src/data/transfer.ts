import type { AllocDoc, Asset, GrowthDoc, RecordRow } from './types';
import { allocFromRaw, growthFromRaw } from './docs';
import { normalizeAssets, toTwd } from './alloc';
import { BOOK, KEYS, ls } from '../config';
import { dayOf, uid } from './format';

/* 備份、還原、CSV。格式與舊版互通：舊備份可以還原到新版 */

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const tag = () => `${BOOK === 'wife' ? '-wife' : ''}-${dayOf(new Date())}`;

export function backupJson(g: GrowthDoc, a: AllocDoc) {
  const payload = { app: 'asset-growth-war-room', version: 3, exportedAt: new Date().toISOString(), ...g, allocation: a };
  download(`資產戰情室備份${tag()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  ls.set(KEYS.lastBackup, String(Date.now()));
}

export interface Restored {
  growth: (Partial<GrowthDoc> & Pick<GrowthDoc, 'records'>) | null;
  alloc: (Partial<AllocDoc> & Pick<AllocDoc, 'assets'>) | null;
}
/** 只回傳檔案裡真的有的欄位：舊版備份沒有存提款、未來收支等，還原時不能把它們清掉 */
export function parseBackup(text: string): Restored | null {
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== 'object') return null;
    const g = Array.isArray(p.records) ? (growthFromRaw(p) as Restored['growth']) : null;
    const src = p.allocation ?? (Array.isArray(p.assets) ? p : null);
    const a = src && Array.isArray(src.assets) ? (allocFromRaw({ ...src, v: 2 }) as Restored['alloc']) : null;
    return g || a ? { growth: g, alloc: a } : null;
  } catch {
    return null;
  }
}

const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const REC = ['month', 'totalAssets', 'cashAssets', 'otherAssets', 'netIn', 'netOut', 'liabilities', 'note'] as const;

export const recordsCsv = (r: RecordRow[]) => [REC.join(','), ...r.map((x) => REC.map((k) => q(x[k])).join(','))].join('\n');
export const holdingsCsv = (list: Asset[], fx: number) =>
  ['類別,項目,輸入幣別,輸入市值,換算台幣,目標占比,代號,股數', ...list.map((a) => [q(a.category), q(a.name), a.currency, a.value, Math.round(toTwd(a, fx)), `${a.targetPercent}%`, a.liveCode ? q(a.liveCode) : '', a.liveQty ?? ''].join(','))].join('\n');
export const downloadCsv = (name: string, body: string) => download(`${name}${tag()}.csv`, '\uFEFF' + body, 'text/csv;charset=utf-8');

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cur);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cur = '';
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const n = (v: unknown) => {
  const x = Number(String(v ?? '').replace(/[,%\s]/g, ''));
  return Number.isFinite(x) ? x : 0;
};

/** 自動分辨是月紀錄還是持倉 */
export function readCsv(text: string): { kind: 'records'; rows: RecordRow[] } | { kind: 'holdings'; rows: Asset[] } | null {
  const [head, ...body] = parseCsv(text);
  if (!head) return null;
  const h = head.map((x) => x.trim());
  const at = (k: string) => h.indexOf(k);
  if (at('month') >= 0 && at('totalAssets') >= 0) {
    const rows = body
      .map((c) => Object.fromEntries(REC.map((k) => [k, k === 'month' ? (c[at(k)] ?? '').trim() : k === 'note' ? (c[at(k)] ?? '') : n(c[at(k)])])) as unknown as RecordRow)
      .filter((r) => /^\d{4}-\d{2}$/.test(r.month));
    return rows.length ? { kind: 'records', rows } : null;
  }
  if (at('類別') >= 0 && at('項目') >= 0 && at('輸入市值') >= 0) {
    const rows = normalizeAssets(
      body
        .filter((c) => (c[at('項目')] ?? '').trim())
        .map((c) => ({
          id: uid(),
          category: (c[at('類別')] ?? '').trim() || '其他',
          name: (c[at('項目')] ?? '').trim(),
          currency: (c[at('輸入幣別')] ?? '').trim().toUpperCase() === 'USD' ? 'USD' : 'TWD',
          value: n(c[at('輸入市值')]),
          targetPercent: n(c[at('目標占比')]),
          ...(at('代號') >= 0 && at('股數') >= 0 ? { liveCode: (c[at('代號')] ?? '').trim(), liveQty: n(c[at('股數')]) } : {}),
        }))
    );
    return rows.length ? { kind: 'holdings', rows } : null;
  }
  return null;
}
