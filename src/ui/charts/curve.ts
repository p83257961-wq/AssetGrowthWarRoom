import type { P } from './base';

const f = (n: number) => n.toFixed(1);

/** 通過每一點、不會衝過頭的平滑曲線（單調三次插值）。回傳每一段的 SVG 指令 */
export function segments(p: P[]): string[] {
  const n = p.length;
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0] || 1));
  // 轉折點的斜率設 0，曲線就不會畫出實際沒發生過的高低點
  const m = p.map((_, i) =>
    i === 0 ? (d[0] ?? 0) : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i])
  );
  return p.slice(1).map((q, i) => {
    const h = (q[0] - p[i][0]) / 3;
    return `C${f(p[i][0] + h)} ${f(p[i][1] + m[i] * h)} ${f(q[0] - h)} ${f(q[1] - m[i + 1] * h)} ${f(q[0])} ${f(q[1])}`;
  });
}
/** 直線，一點接一點 */
export const straight = (p: P[]) => p.slice(1).map((q) => `L${f(q[0])} ${f(q[1])}`);
export const start = (p: P) => `M${f(p[0])} ${f(p[1])}`;
export const curve = (p: P[]) => start(p[0]) + segments(p).join('');
export const line = (p: P[]) => start(p[0]) + straight(p).join('');
/** 線和基線圍起來的面積 */
export const under = (path: string, p: P[], base: number) =>
  `${path}L${f(p[p.length - 1][0])} ${f(base)}L${f(p[0][0])} ${f(base)}Z`;
