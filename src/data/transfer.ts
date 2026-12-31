import type { AllocDoc, Asset, GrowthDoc, RecordRow } from './types';
import { VERSION, allocFromRaw, growthFromRaw } from './docs';
import { normalizeAssets, toTwd } from './alloc';
import { normalizeRecords } from './calc';
import { touched } from './close';
import { BOOK, KEYS, ls, type Book } from '../config';
import { dayOf, isDay, isMonth, parseAmount, parsePrice, uid } from './format';
import { stillGone } from './fuse';
import { qtyOf, reprice } from './qty';
import { parseShares } from './quotes';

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
  const payload = {
    app: 'asset-growth-war-room',
    version: VERSION,
    book: BOOK,
    exportedAt: new Date().toISOString(),
    ...g,
    allocation: a,
  };
  download(`資產戰情室備份${tag()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  ls.set(KEYS.lastBackup, String(Date.now()));
}

export interface Restored {
  growth: (Partial<GrowthDoc> & Pick<GrowthDoc, 'records'>) | null;
  alloc: (Partial<AllocDoc> & Pick<AllocDoc, 'assets'>) | null;
  /** 哪一本帳、什麼時候備份的。舊的備份沒寫 */
  book?: Book;
  at?: number;
}
/** 只回傳檔案裡真的有的欄位：舊版備份沒有存提款、未來收支等，還原時不能把它們清掉 */
export function parseBackup(text: string): Restored | null {
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== 'object') return null;
    const g = Array.isArray(p.records) ? (growthFromRaw(p) as Restored['growth']) : null;
    const src = p.allocation ?? (Array.isArray(p.assets) ? p : null);
    const a = src && Array.isArray(src.assets) ? (allocFromRaw({ ...src, v: 2 }) as Restored['alloc']) : null;
    const at = Date.parse(String(p.exportedAt ?? ''));
    return g || a
      ? {
          growth: g,
          alloc: a,
          ...(p.book === 'me' || p.book === 'wife' ? { book: p.book as Book } : {}),
          ...(at > 0 ? { at } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

/** 還原備份、匯入資產清單：檔案裡有的就還在帳裡，之前刪過的紀錄不能再把它們蓋掉 */
export function putAlloc(s: AllocDoc, v: Partial<AllocDoc>): AllocDoc {
  const { oldSite: _, ...ref } = v.refData ?? s.refData;
  const next = { ...s, ...v, refData: touched(ref) };
  return { ...next, removed: stillGone(next) };
}
/** 價格、改過哪幾次這些，檔案裡沒有 */
const KEPT = ['livePx', 'livePrev', 'liveDay', 'liveHeld', 'liveBase', 'liveDue', 'liveEst', 'ops', 'payer'] as const;
/** 匯入資產清單：數量沒變的，檔案裡沒有的欄位照原本的留著；數量不一樣的，從檔案的數字重新開始 */
export function putHoldings(old: Asset[], rows: Asset[]): Asset[] {
  return rows.map((r) => {
    const x = old.find((y) => y.id === r.id);
    if (!x || x.liveCode !== r.liveCode || x.currency !== r.currency || Math.abs(qtyOf(x) - qtyOf(r)) > 1e-6) return r;
    const kept = Object.fromEntries(KEPT.flatMap((k) => (x[k] === undefined ? [] : [[k, x[k]]])));
    return reprice({ ...kept, ...r } as Asset);
  });
}
/** 匯入每月紀錄：檔案裡只有數字。總資產沒變的，那個月是怎麼結的、每一檔賺賠多少都留著 */
export function putRecords(old: RecordRow[], rows: RecordRow[]): RecordRow[] {
  const kept = rows.map((r) => {
    const x = old.find((y) => y.month === r.month);
    return x && x.totalAssets === r.totalAssets ? { ...x, ...r } : r;
  });
  return normalizeRecords([...old, ...kept]);
}

const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** 欄位的中文名稱。舊版匯出的是英文欄名，兩種都讀得懂 */
const REC = {
  month: '月份',
  asOf: '哪一天的數字',
  totalAssets: '總資產',
  cashAssets: '現金',
  otherAssets: '其他',
  netIn: '存進來',
  netOut: '拿出去',
  liabilities: '負債',
  note: '備註',
} as const;
type RecKey = keyof typeof REC;

export const recordsCsv = (r: RecordRow[]) =>
  [Object.values(REC).join(','), ...r.map((x) => (Object.keys(REC) as RecKey[]).map((k) => q(x[k])).join(','))].join(
    '\n'
  );
const ASSET: [string, (a: Asset, fx: number, list: Asset[]) => unknown][] = [
  ['類別', (a) => q(a.category)],
  ['項目', (a) => q(a.name)],
  ['幣別', (a) => a.currency],
  ['市值', (a) => a.value],
  ['換算台幣', (a, fx) => Math.round(toTwd(a, fx))],
  ['目標占比', (a) => (a.noTarget ? '' : `${a.targetPercent}%`)],
  ['代號', (a) => (a.liveCode ? q(a.liveCode) : '')],
  ['股數', (a) => a.liveQty],
  ['平均成本', (a) => a.liveAvg],
  ['占比上限', (a) => a.cap],
  ['調整時最多可賣', (a) => a.sellLimit],
  ['不再加碼', (a) => (a.noBuy ? '是' : '')],
  ['完全不動', (a) => (a.hold ? '是' : '')],
  ['定期定額日', (a) => a.liveDca?.day],
  ['定期定額金額', (a) => a.liveDca?.amount],
  ['定期定額記到', (a) => a.liveDca?.last],
  [
    '定期定額從哪裡扣',
    (a, _, list) => {
      const x = list.find((y) => y.id === a.liveDca?.from);
      return x ? q(x.name) : '';
    },
  ],
  // 匯回來時才認得出是同一筆，定期定額不會重複記
  ['編號', (a) => q(a.id)],
];
export const holdingsCsv = (list: Asset[], fx: number) =>
  [ASSET.map(([k]) => k).join(','), ...list.map((a) => ASSET.map(([, f]) => f(a, fx, list) ?? '').join(','))].join(
    '\n'
  );
export const downloadCsv = (name: string, body: string) =>
  download(`${name}${tag()}.csv`, '\uFEFF' + body, 'text/csv;charset=utf-8');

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

const MONEY = ['totalAssets', 'cashAssets', 'otherAssets', 'netIn', 'netOut', 'liabilities'] as const;
type CsvRead = { bad: string[] } & ({ kind: 'records'; rows: RecordRow[] } | { kind: 'holdings'; rows: Asset[] });

/** 沒有編號的舊檔案：和手上的比，代號一樣、或類別和名稱都一樣，就是同一筆 */
const sameAsset = (known: Asset[], x: Pick<Asset, 'category' | 'name'> & { code: string }) =>
  known.find((y) => x.code && y.liveCode === x.code && y.category === x.category) ??
  known.find((y) => y.name === x.name && y.category === x.category);

/** 自動分辨是每月紀錄還是資產清單。看不懂的格子不當成 0，列在 bad 裡，由使用者改好再匯入。known＝手上現有的資產 */
export function readCsv(text: string, known: Asset[] = []): CsvRead | null {
  const [head, ...body] = parseCsv(text);
  if (!head) return null;
  const h = head.map((x) => x.trim());
  /** 一個欄位可能有好幾個叫法（舊版的英文欄名、改過的中文） */
  const at = (...names: string[]) => h.findIndex((x) => names.includes(x));
  const cell = (c: string[], ...names: string[]) => (at(...names) >= 0 ? (c[at(...names)] ?? '').trim() : '');
  const bad: string[] = [];
  /** 空的是 0；看得懂「1.2億」「NT$ 7,633,000」「45%」；其他的記下來 */
  const num = (c: string[], line: number, ...names: string[]) => {
    const raw = cell(c, ...names);
    const v = raw.replace(/%$/, '');
    if (!v) return 0;
    const n = names[0] === '平均成本' ? parsePrice(v) : parseAmount(v);
    if (n === null) bad.push(`第 ${line} 列的${names[0]}「${raw}」看不懂，請改成數字`);
    else if (n < 0) bad.push(`第 ${line} 列的${names[0]}「${raw}」不能是負的`);
    return n ?? 0;
  };
  if (at(REC.month, 'month') >= 0 && at(REC.totalAssets, 'totalAssets') >= 0) {
    const rows = body.map((c, i) => {
      const raw = cell(c, REC.month, 'month');
      const month = raw
        .replace(/[/.年]/, '-')
        .replace(/月$/, '')
        .replace(/-(\d)$/, '-0$1');
      if (!isMonth(month)) bad.push(`第 ${i + 2} 列的月份「${raw || '空的'}」看不懂，請寫成 2026-01`);
      const day = cell(c, REC.asOf, 'asOf')
        .replace(/\//g, '-')
        .replace(/-(\d)(?=-|$)/g, '-0$1');
      return {
        month,
        note: cell(c, REC.note, 'note'),
        ...(isDay(day) ? { asOf: day } : {}),
        ...Object.fromEntries(MONEY.map((k) => [k, num(c, i + 2, REC[k], k)])),
      } as RecordRow;
    });
    return rows.length ? { kind: 'records', rows, bad } : null;
  }
  if (at('類別') >= 0 && at('項目') >= 0 && at('市值', '輸入市值') >= 0) {
    const from = new Map<string, string>();
    const rows: Asset[] = normalizeAssets(
      body
        .map((c, i) => ({ c, i }))
        .filter(({ c }) => cell(c, '項目'))
        .map(({ c, i }) => {
          const opt = (...k: string[]) => (cell(c, ...k) ? num(c, i + 2, ...k) : undefined);
          const day = opt('定期定額日');
          const amount = opt('定期定額金額');
          const last = cell(c, '定期定額記到');
          const category = cell(c, '類別') || '其他';
          const name = cell(c, '項目');
          const code = cell(c, '代號').toUpperCase();
          const id = cell(c, '編號') || sameAsset(known, { category, name, code })?.id || uid();
          // 股數可以很多位小數，不能用金額的讀法
          const count = cell(c, '股數');
          const qty = count ? parseShares(count) : undefined;
          if (qty === null || (qty && qty < 0)) bad.push(`第 ${i + 2} 列的股數「${count}」看不懂，請改成數字`);
          if (cell(c, '定期定額從哪裡扣')) from.set(id, cell(c, '定期定額從哪裡扣'));
          const target = cell(c, '目標占比');
          return {
            id,
            category,
            name,
            currency: cell(c, '幣別', '輸入幣別').toUpperCase() === 'USD' ? 'USD' : 'TWD',
            value: num(c, i + 2, '市值', '輸入市值'),
            targetPercent: num(c, i + 2, '目標占比'),
            ...(target ? {} : { noTarget: true }),
            liveCode: code,
            liveQty: qty ?? undefined,
            liveAvg: opt('平均成本'),
            cap: opt('占比上限'),
            sellLimit: opt('調整時最多可賣', '調倉最多可賣'),
            noBuy: cell(c, '不再加碼') === '是',
            hold: cell(c, '完全不動') === '是',
            ...(day && amount && last ? { liveDca: { day, amount, last } } : {}),
          };
        })
    );
    // 扣款帳戶用名稱對回來
    const list = rows.map((x): Asset => {
      const acct = x.liveDca && from.has(x.id) ? rows.find((y) => y.name === from.get(x.id)) : undefined;
      return reprice(acct && x.liveDca ? { ...x, liveDca: { ...x.liveDca, from: acct.id } } : x);
    });
    return list.length ? { kind: 'holdings', rows: list, bad } : null;
  }
  return null;
}
