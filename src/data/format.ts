const MINUS = '\u2212';

export const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

const signOf = (v: number) => (v > 0 ? '+' : v < 0 ? MINUS : '');

/** 688.9 萬／1.23 億；一萬以下直接寫數字 */
export function wanParts(v: number): { n: string; unit: string } {
  const a = Math.abs(v);
  const s = v < 0 ? MINUS : '';
  if (a >= 1e8) return { n: s + (a / 1e8).toFixed(2), unit: '億' };
  if (a >= 9999.5) {
    const w = a / 1e4;
    return { n: s + (w >= 1000 ? w.toLocaleString('en-US', { maximumFractionDigits: 0 }) : w.toFixed(1)), unit: '萬' };
  }
  return { n: s + Math.round(a).toLocaleString('en-US'), unit: '' };
}
export const wan = (v: number) => {
  const p = wanParts(v);
  return p.unit ? `${p.n} ${p.unit}` : p.n;
};
/** 表格用：同一欄一律以萬為單位，才好上下比 */
export const wanT = (v: number) => (Math.abs(v) >= 1e8 ? wan(v) : `${v < 0 && Math.abs(v) >= 500 ? MINUS : ''}${(Math.abs(v) / 1e4).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} 萬`);
export const wanSigned = (v: number) => (Math.abs(v) < 0.5 ? '0' : signOf(v) + wan(Math.abs(v)));

export const int = (v: number) => (v <= -0.5 ? MINUS : '') + Math.abs(Math.round(v)).toLocaleString('en-US');
export const twd = (v: number) => `NT$ ${int(v)}`;
export const usd = (v: number) =>
  `US$ ${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 1000 ? 2 : 0 })}`;
export const native = (v: number, c: string) => (c === 'USD' ? usd(v) : twd(v));

export const pct = (v: number, d = 1) => {
  const r = Number(Math.abs(v).toFixed(d));
  return `${v < 0 && r !== 0 ? MINUS : ''}${Math.abs(v).toFixed(d)}%`;
};
export const pctSigned = (v: number, d = 1) => {
  const r = Number(Math.abs(v).toFixed(d));
  return `${r === 0 ? '' : v > 0 ? '+' : MINUS}${Math.abs(v).toFixed(d)}%`;
};

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const monthOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
export const dayOf = (d: Date) => `${monthOf(d)}-${pad2(d.getDate())}`;
export function addMonths(m: string, n: number): string {
  const [y, mo] = m.split('-').map(Number);
  return monthOf(new Date(y, mo - 1 + n, 1));
}
export const monthDiff = (a: string, b: string) => {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
};
export const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo, 0);
};
/** 2026-11 → 11 月；跨年時補上年份 */
export const monthName = (m: string, nowYear?: number) => {
  const [y, mo] = m.split('-').map(Number);
  return nowYear !== undefined && y !== nowYear ? `${y} 年 ${mo} 月` : `${mo} 月`;
};
export const monthShort = (m: string) => `${m.slice(2, 4)}/${m.slice(5)}`;
/** 圖表橫軸：一年左右寫「7月」，一月改寫年份；更長就寫 26/07 */
export const axisMonth = (n: number) => (m: string) => (n > 14 ? monthShort(m) : m.endsWith('-01') ? m.slice(0, 4) : `${Number(m.slice(5))}月`);
export const mdOf = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;

export function duration(months: number): string {
  if (months <= 0) return '現在';
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} 年` : '', m ? `${m} 個月` : ''].filter(Boolean).join(' ');
}

export function ago(ts: number, now = Date.now()): string {
  const d = Math.floor((now - ts) / 864e5);
  if (d <= 0) return '今天';
  if (d === 1) return '昨天';
  if (d < 60) return `${d} 天前`;
  return `${Math.floor(d / 30)} 個月前`;
}

/**
 * 解析使用者輸入的金額。支援千分位、全形數字、「36.3萬」「1.2億」、
 * 簡單加減（26406-6460），以及開頭帶 + 或 − 時在原本的數字上增減。
 * 看不懂就回傳 null，不猜。
 */
export function parseAmount(raw: string, base = 0): number | null {
  let s = String(raw ?? '')
    .replace(/[０-９．，＋－]/g, (c) => '0123456789.,+-'['０１２３４５６７８９．，＋－'.indexOf(c)])
    .replace(/[\u2212–—]/g, '-')
    .replace(/NT\$|US\$|\$|元|,|\s/gi, '');
  if (!s) return null;
  const relative = /^[+-]/.test(s);
  if (!/^[+-]?\d*\.?\d+[萬億]?([+-]\d*\.?\d+[萬億]?)*$/.test(s) && !/^[+-]?\d+\.[萬億]?$/.test(s)) return null;
  if (!relative) s = '+' + s;
  let total = relative ? base : 0;
  const re = /([+-])(\d*\.?\d*)([萬億]?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) && m[0]) {
    const v = Number(m[2]) * (m[3] === '萬' ? 1e4 : m[3] === '億' ? 1e8 : 1);
    if (!Number.isFinite(v)) return null;
    total += m[1] === '-' ? -v : v;
  }
  return Math.round(total * 100) / 100;
}
