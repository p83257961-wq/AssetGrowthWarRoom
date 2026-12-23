/* 未來試算：1000 條隨機路徑。
   你設的「年化報酬」就是最可能（中位數）的結果，不是平均值——
   平均值會被少數大漲的路徑拉高，看起來比實際樂觀。 */

export interface SimInput {
  start: number;
  months: number;
  /** 年化報酬 %（中位數） */
  annualReturn: number;
  /** 年波動 % */
  annualVol: number;
  monthlyIn: number;
  /** 每月投入每年成長 % */
  inGrowth: number;
  events: { month: number; amount: number }[];
}
export interface SimResult {
  months: number;
  n: number;
  /** 依月份排列：values[月 * n + 路徑] */
  values: Float64Array;
  p10: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p90: number[];
}

const N = 1000;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 固定種子的常態亂數，只算一次：同樣假設永遠得到同樣結果，拉滑桿時不會亂跳 */
let bank: Float32Array | null = null;
function normals(months: number): Float32Array {
  const half = N / 2;
  const need = months * half;
  if (bank && bank.length >= need) return bank;
  const rng = mulberry32(20260702);
  const out = new Float32Array(need);
  for (let i = 0; i < need; i += 2) {
    const u = Math.max(rng(), 1e-12);
    const v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    out[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < need) out[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  bank = out;
  return out;
}

export function simulate(x: SimInput): SimResult {
  const { months } = x;
  const mu = Math.log(1 + Math.max(-0.95, x.annualReturn / 100)) / 12;
  const sigma = Math.max(0, x.annualVol) / 100 / Math.sqrt(12);
  const z = normals(months);
  const half = N / 2;
  const values = new Float64Array((months + 1) * N);
  values.fill(Math.max(0, x.start), 0, N);
  const ev = new Float64Array(months + 1);
  for (const e of x.events) if (e.month >= 1 && e.month <= months) ev[e.month] += e.amount;
  const pick = { p10: [] as number[], p25: [] as number[], p50: [] as number[], p75: [] as number[], p90: [] as number[] };
  const at = (a: Float64Array, q: number) => {
    const k = q * (N - 1);
    const i = Math.floor(k);
    return a[i] + (a[Math.min(N - 1, i + 1)] - a[i]) * (k - i);
  };
  const push = (row: Float64Array) => {
    const s = Float64Array.from(row).sort();
    pick.p10.push(at(s, 0.1));
    pick.p25.push(at(s, 0.25));
    pick.p50.push(at(s, 0.5));
    pick.p75.push(at(s, 0.75));
    pick.p90.push(at(s, 0.9));
  };
  push(values.subarray(0, N));
  for (let m = 1; m <= months; m++) {
    const add = x.monthlyIn * Math.pow(1 + x.inGrowth / 100, Math.floor((m - 1) / 12)) + ev[m];
    const prev = (m - 1) * N;
    const cur = m * N;
    const zi = (m - 1) * half;
    for (let p = 0; p < half; p++) {
      // 一正一負成對抽樣，讓曲線更平滑
      const e = sigma * z[zi + p];
      values[cur + p] = Math.max(0, values[prev + p] * Math.exp(mu + e) + add);
      values[cur + half + p] = Math.max(0, values[prev + half + p] * Math.exp(mu - e) + add);
    }
    push(values.subarray(cur, cur + N));
  }
  return { months, n: N, values, ...pick };
}

/** 抹掉抽樣造成的毛邊，只用在畫圖。頭尾不動；大筆收支那個月前後不抹，才看得出是一次跳升或跳降 */
export function smooth(line: number[], jumps: number[]): number[] {
  const last = line.length - 1;
  const k = Math.max(2, Math.round(last / 24));
  return line.map((_, i) => {
    let w = Math.min(k, i, last - i);
    for (const j of jumps) w = Math.min(w, i < j ? j - 1 - i : i - j);
    let sum = 0;
    for (let d = -w; d <= w; d++) sum += line[i + d];
    return sum / (2 * w + 1);
  });
}

/** 期限內曾經達到門檻的路徑比例（%）；門檻可以隨時間變 */
export function chanceWithin(sim: SimResult, target: (month: number) => number, within: number): number {
  const last = Math.min(within, sim.months);
  const hit = new Uint8Array(sim.n);
  let count = 0;
  for (let m = 0; m <= last && count < sim.n; m++) {
    const t = target(m);
    const o = m * sim.n;
    for (let p = 0; p < sim.n; p++)
      if (!hit[p] && sim.values[o + p] >= t) {
        hit[p] = 1;
        count++;
      }
  }
  return (count / sim.n) * 100;
}

/** 分位線第一次碰到門檻的月份；沒碰到回傳 null */
export function reachMonth(line: number[], target: (month: number) => number): number | null {
  const i = line.findIndex((v, m) => v >= target(m));
  return i < 0 ? null : i;
}
