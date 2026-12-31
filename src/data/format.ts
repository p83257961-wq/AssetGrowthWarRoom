const MINUS = '\u2212';
/** 不會被拆到兩行的空格：數字和單位、年和月要黏在一起 */
const SP = '\u00a0';

/** 讀進來的數字。大到不合理的一定是壞掉的資料，不要讓它把加總變成無限大 */
export const num = (v: unknown): number => {
  const n = Number(v);
  return Math.abs(n) < 1e15 ? n : 0;
};

const formats = new Map<string, Intl.NumberFormat>();
/** 加千分位。格式器建一次要好幾微秒，用過的留著 */
export const digits = (v: number, max = 0, min = 0) => {
  const k = `${min}:${max}`;
  const f =
    formats.get(k) ?? new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  formats.set(k, f);
  return f.format(v);
};

export const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

const signOf = (v: number) => (v > 0 ? '+' : v < 0 ? MINUS : '');

/** 123.4 萬／1.23 億；一萬以下直接寫數字 */
export function wanParts(v: number): { n: string; unit: string } {
  const a = Math.abs(v);
  const s = v < 0 ? MINUS : '';
  if (a >= 1e8) return { n: s + (a / 1e8).toFixed(2), unit: '億' };
  if (a >= 9999.5) {
    const w = a / 1e4;
    return { n: s + (w >= 1000 ? digits(w) : w.toFixed(1)), unit: '萬' };
  }
  // 一萬以下也要寫單位，不然和「萬」並排會看錯
  return { n: s + digits(Math.round(a)), unit: Math.round(a) ? '元' : '' };
}
export const wan = (v: number) => {
  const p = wanParts(v);
  return p.unit ? `${p.n}${SP}${p.unit}` : p.n;
};
/** 四捨五入到畫面上寫的那一位 */
const shown = (v: number) => {
  const a = Math.abs(v);
  const q = a >= 1e8 ? 1e6 : a >= 1e7 ? 1e4 : a >= 9999.5 ? 1e3 : 1;
  return Math.round(v / q) * q;
};
/** 總數拆成幾段寫在同一行：寫出來的數字要加得起來，零頭算在剩下的這一段 */
export const remain = (total: number, ...others: number[]) => others.reduce((s, v) => s - shown(v), shown(total));
/** 圖表縱軸、自己設的目標用：小數尾巴的 0 不寫 */
export const axisWan = (v: number) =>
  v === 0
    ? '0'
    : wan(v)
        .replace(/(\.\d*?)0+(?=\u00a0)/, '$1')
        .replace(/\.(?=\u00a0)/, '');
/** 表格用：同一欄一律以萬為單位，才好上下比 */
export const wanT = (v: number) =>
  Math.abs(v) >= 1e8 ? wan(v) : `${v < 0 && Math.abs(v) >= 500 ? MINUS : ''}${digits(Math.abs(v) / 1e4, 1, 1)}${SP}萬`;
export const wanSigned = (v: number) => (Math.abs(v) < 0.5 ? '0' : signOf(v) + wan(Math.abs(v)));

export const int = (v: number) => (v <= -0.5 ? MINUS : '') + digits(Math.abs(Math.round(v)));
export const twd = (v: number) => `NT$ ${int(v)}`;
export const usd = (v: number) => `US$ ${digits(Math.abs(v), Math.abs(v) < 1000 ? 2 : 0)}`;
export const native = (v: number, c: string) => (c === 'USD' ? usd(v) : twd(v));

export const pct = (v: number, d = 1) => {
  const r = Number(Math.abs(v).toFixed(d));
  return `${v < 0 && r !== 0 ? MINUS : ''}${Math.abs(v).toFixed(d)}%`;
};
export const pctSigned = (v: number, d = 1) => {
  const r = Number(Math.abs(v).toFixed(d));
  return `${r === 0 ? '' : v > 0 ? '+' : MINUS}${Math.abs(v).toFixed(d)}%`;
};

/** 文字裡的金額用 secret 包起來，隱藏金額時 unwrap 才遮得乾淨 */
export const secret = (s: string) => `⟦${s}⟧`;
export const unwrap = (s: string, mask: (x: string) => string) => s.replace(/⟦(.*?)⟧/g, (_, x) => mask(x));

/** 英數字後面接中文時空一格 */
export const gap = (s: string) => (/[\w%.)]$/.test(s) ? `${s} ` : s);
/** 中文後面接英數字時空一格，後面不接字：「已刪除 VTI」「已刪除國泰台幣」 */
export const lead = (s: string) => (/^\w/.test(s) ? ' ' : '') + s;
/** 前後都接中文的名稱：「買 VTI 花了」「買台積電花了」 */
export const amid = (s: string) => (/^\w/.test(s) ? ' ' : '') + gap(s);

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const monthOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
export const dayOf = (d: Date) => `${monthOf(d)}-${pad2(d.getDate())}`;
/** 今天，照這台裝置的時區 */
export const today = () => dayOf(new Date());
/** 真的有這個月、這一天：備份檔、CSV、雲端讀進來的都先過這一關，「2026-13」「2026-02-30」不能混進帳裡 */
export const isMonth = (v: unknown): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? ''));
export const isDay = (v: unknown): boolean => {
  const s = String(v ?? '');
  return /^\d{4}-\d\d-\d\d$/.test(s) && dayOf(dateOf(s)) === s;
};
/** 2026-12-24 → 那天的 0 點 */
export const dateOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (day: string, n: number) => {
  const d = dateOf(day);
  return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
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
  return nowYear !== undefined && y !== nowYear ? `${y}${SP}年${SP}${mo}${SP}月` : `${mo}${SP}月`;
};
/** 「10 月底」；不是今年的寫「2025/10」，窄的那一欄才不會折成兩行 */
export const endName = (m: string, nowYear: number) =>
  Number(m.slice(0, 4)) === nowYear ? `${monthName(m)}底` : m.replace('-', '/');
/** 圖表橫軸：一月寫年份，其他寫「7 月」；最左邊那一個要看得出是哪一年 */
export const axisMonth = (m: string, first: boolean) =>
  m.endsWith('-01') ? m.slice(0, 4) : first ? `${m.slice(0, 4)}/${Number(m.slice(5))}` : `${Number(m.slice(5))} 月`;
export const mdOf = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
/** 2026-12-24 → 今年的寫 12/24，其他年份寫 2025/12/31 */
export const ymdOf = (day: string, nowYear: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return y === nowYear ? `${m}/${d}` : `${y}/${m}/${d}`;
};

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

/** 填進輸入格的金額：整萬、整億的寫成「50 萬」「1 億」，和別的地方一樣，也不用數幾個 0 */
export const amountText = (v: number): string => {
  if (!v) return '';
  if (v >= 1e8 && v % 1e6 === 0) return `${v / 1e8} 億`;
  return v >= 1e4 && v % 1e3 === 0 ? `${v / 1e4} 萬` : String(v);
};

/**
 * 解析使用者輸入的金額。支援千分位、全形數字、「12.5萬」「1.2億」、
 * 簡單加減（20000-3500），以及開頭帶 + 或 − 時在原本的數字上增減。
 * 看不懂就回傳 null，不猜。places＝留幾位小數
 */
export function parseAmount(raw: string, base = 0, places = 2): number | null {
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
  return Math.round(total * 10 ** places) / 10 ** places;
}
/** 和原本差了將近十倍，多半是多打或少打一位 */
export const farOff = (now: number | null | undefined, was: number | undefined) =>
  !!now && !!was && was > 0 && (now / was >= 8 || now / was <= 1 / 8);
/** 一股、一單位多少錢：便宜的只有幾分錢，不能照金額四捨五入到兩位 */
export const parsePrice = (raw: string) => parseAmount(raw, 0, 8);
/** 平均成本寫幾位小數 */
export const costText = (v: number) => digits(v, v < 1 ? 6 : v < 10 ? 4 : 2);
