import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { smooth } from '../data/simulate';

/* 自己畫的 SVG 圖：比圖表套件小一個數量級，字級、格線、互動都能照介面調 */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current as T;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const mag = 10 ** Math.floor(Math.log10((max - min) / count));
  const lines = (s: number) => Math.floor(max / s + 1e-9) - Math.ceil(min / s - 1e-9) + 1;
  // 選刻度數最接近 count 的整齊間距；一樣近就選比較密的
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).reduce((a, b) => (Math.abs(lines(b) - count) < Math.abs(lines(a) - count) ? b : a));
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** 指到哪一格：滑鼠、觸控、鍵盤左右鍵共用 */
function useHover(n: number, x0: number, band: number, onPick?: (i: number) => void) {
  const [i, setI] = useState<number | null>(null);
  const at = useCallback((e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.round((e.clientX - r.left - x0) / band)));
  }, [n, x0, band]);
  return {
    i: i !== null && i < n ? i : null,
    bind: {
      onPointerMove: (e: PointerEvent<HTMLElement>) => setI(at(e)),
      onPointerDown: (e: PointerEvent<HTMLElement>) => setI(at(e)),
      onPointerLeave: () => setI(null),
      onClick: onPick ? () => i !== null && onPick(i) : undefined,
      onBlur: () => setI(null),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          setI((v) => Math.min(n - 1, Math.max(0, (v ?? n) + (e.key === 'ArrowLeft' ? -1 : 1))));
        }
        if (e.key === 'Enter' && i !== null) onPick?.(i);
      },
      tabIndex: 0,
    },
  };
}

function pickTicks(n: number, plot: number, minGap: number, prefer: (i: number) => boolean) {
  const room = Math.max(1, Math.floor(plot / minGap));
  const steps = [1, 2, 3, 6, 12, 24, 36, 60, 120];
  const step = steps.find((s) => Math.ceil(n / s) <= room) ?? 120;
  const out: number[] = [];
  if (step === 1) for (let i = 0; i < n; i++) out.push(i);
  else {
    const anchor = Math.max(0, [...Array(n).keys()].find(prefer) ?? 0);
    for (let i = anchor % step; i < n; i += step) out.push(i);
  }
  return out;
}

const line = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');

export interface Pt {
  key: string;
  v: number | null;
  /** 圖上的小圓點標記（例如有備註的月份） */
  mark?: boolean;
  live?: boolean;
}
export function TrendChart(p: {
  points: Pt[];
  kind: 'line' | 'bars' | 'drop';
  height?: number;
  /** 沒指到任何一格時顯示的文字；沒給就顯示最後一格 */
  idle?: ReactNode;
  /** 疊在下面的第二條線（例如累計投入） */
  under?: { points: (number | null)[]; name: string };
  tick: (k: string) => string;
  axis: (v: number) => string;
  prefer: (k: string) => boolean;
  readout: (i: number) => ReactNode;
  color?: string;
  summary: string;
  onPick?: (i: number) => void;
  zero?: boolean;
  aside?: ReactNode;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const gid = useId();
  const H = p.height ?? 240;
  const n = p.points.length;
  const nums = p.points.map((x) => x.v).filter((v): v is number => v !== null);
  const all = [...nums, ...(p.under?.points.filter((v): v is number => v !== null) ?? [])];
  let lo = all.length ? Math.min(...all) : 0;
  let hi = all.length ? Math.max(...all) : 1;
  if (p.kind !== 'line' || p.zero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  const span = hi - lo || Math.abs(hi) || 1;
  if (p.kind === 'line' && !p.zero) lo = Math.max(lo >= 0 ? 0 : -Infinity, lo - span * 0.12);
  else if (lo < 0) lo -= span * 0.04;
  if (hi > 0) hi += span * 0.08;
  const ticks = niceTicks(lo, hi, H > 200 ? 4 : 3);
  const L = Math.max(...ticks.map((t) => p.axis(t).length), 2) * 7.2 + 10;
  const T = 10, B = 26, R = 6;
  const plot = Math.max(10, w - L - R);
  const bars = p.kind === 'bars';
  const band = bars ? plot / Math.max(1, n) : plot / Math.max(1, n - 1);
  const x = (i: number) => L + (bars ? band * (i + 0.5) : n === 1 ? plot / 2 : band * i);
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const h = useHover(n, bars ? L + band / 2 : L, band, p.onPick);
  const cur = h.i ?? n - 1;
  const xt = useMemo(() => pickTicks(n, plot, n > 14 ? 56 : 46, (i) => p.prefer(p.points[i].key)), [n, plot, p]);
  const color = p.color ?? 'var(--ink)';
  const pts = p.points.map((q, i) => (q.v === null ? null : ([x(i), y(q.v)] as [number, number])));
  const solid = pts.filter((q, i): q is [number, number] => q !== null && !p.points[i].live);
  const liveI = p.points.findIndex((q) => q.live);
  const drawn = pts.filter((q): q is [number, number] => q !== null);
  return (
    <figure>
      <div className="cap-row">
        <figcaption className="readout">{n > 0 && (h.i === null && p.idle ? p.idle : p.readout(cur))}</figcaption>
        {p.aside}
      </div>
      <div className="chart" ref={ref} role="img" aria-label={p.summary} {...h.bind} style={{ height: H, cursor: p.onPick ? 'pointer' : undefined }}>
        {w > 0 && n > 0 && (
          <svg height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            <defs>
              <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" style={{ stopColor: color, stopOpacity: p.kind === 'drop' ? 0.04 : 0.16 }} />
                <stop offset="1" style={{ stopColor: color, stopOpacity: p.kind === 'drop' ? 0.2 : 0 }} />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 && lo < 0 ? 'zero' : 'grid'} x1={L} x2={w - R} y1={y(t)} y2={y(t)} />
                <text x={L - 10} y={y(t) + 4} textAnchor="end">{p.axis(t)}</text>
              </g>
            ))}
            {xt.map((i) => (
              <text key={i} x={x(i)} y={H - 6} textAnchor={!bars && i === 0 ? 'start' : !bars && i === n - 1 ? 'end' : 'middle'}>{p.tick(p.points[i].key)}</text>
            ))}
            {h.i !== null && !bars && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} stroke="var(--line-2)" />}
            {bars
              ? p.points.map((q, i) => {
                  if (q.v === null) return <rect key={q.key} x={x(i) - 3} width={6} y={y(0) - 1} height={2} fill="var(--line-2)" />;
                  const bw = Math.max(2, Math.min(30, band * 0.62));
                  const top = Math.min(y(q.v), y(0));
                  return <rect key={q.key} x={x(i) - bw / 2} width={bw} y={top} height={Math.max(1.5, Math.abs(y(q.v) - y(0)))} rx={2} fill={q.v >= 0 ? 'var(--up)' : 'var(--down)'} opacity={h.i === null || h.i === i ? 1 : 0.4} />;
                })
              : drawn.length > 1 && (
                  <>
                    {!p.under && <path d={`${line(drawn)}L${drawn[drawn.length - 1][0]} ${p.kind === 'drop' ? y(0) : H - B}L${drawn[0][0]} ${p.kind === 'drop' ? y(0) : H - B}Z`} fill={`url(#${gid})`} />}
                    {p.under && (() => {
                      const u = p.under.points.map((v, i) => (v === null ? null : ([x(i), y(v)] as [number, number]))).filter((q): q is [number, number] => q !== null);
                      const u2 = [...u].reverse();
                      const same = drawn.filter((_, i) => i < u.length);
                      return (
                        <>
                          <path d={`${line(same)}${u2.map((q) => `L${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('')}Z`} fill="var(--up)" opacity="0.14" />
                          <path d={`${line(u)}L${u[u.length - 1][0]} ${H - B}L${u[0][0]} ${H - B}Z`} fill="var(--c-etf)" opacity="0.16" />
                          <path d={line(u)} fill="none" stroke="var(--c-etf)" strokeWidth="1.75" strokeLinejoin="round" />
                        </>
                      );
                    })()}
                    <path d={line(solid)} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                    {liveI > 0 && pts[liveI] && solid.length > 0 && <path d={line([solid[solid.length - 1], pts[liveI] as [number, number]])} fill="none" stroke={color} strokeWidth="2" strokeDasharray="1 5" strokeLinecap="round" />}
                  </>
                )}
            {!bars && p.points.map((q, i) => (q.mark && pts[i] ? <circle key={q.key} cx={x(i)} cy={(pts[i] as [number, number])[1]} r="3.5" fill="var(--surface)" stroke={color} strokeWidth="1.75" /> : null))}
            {!bars && pts[cur] && <circle cx={x(cur)} cy={(pts[cur] as [number, number])[1]} r="4.5" fill={color} stroke="var(--surface)" strokeWidth="2" />}
          </svg>
        )}
      </div>
    </figure>
  );
}

/** 未來試算：中間線＝最可能，深色帶＝一半的機會，淺色帶＝八成的機會 */
export function FanChart(p: {
  p10: number[]; p25: number[]; p50: number[]; p75: number[]; p90: number[];
  height?: number; goal?: ((m: number) => number) | null; events: { month: number; label: string; amount: number }[];
  /** 橫軸刻度候選，會依寬度挑 */
  ticks: { i: number; label: string }[]; axis: (v: number) => string; readout: (m: number) => ReactNode; summary: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const n = p.p50.length;
  const H = p.height ?? 340;
  const q = useMemo(() => {
    const jumps = p.events.map((e) => e.month).filter((m) => m > 0 && m < n);
    return { p10: smooth(p.p10, jumps), p25: smooth(p.p25, jumps), p50: smooth(p.p50, jumps), p75: smooth(p.p75, jumps), p90: smooth(p.p90, jumps) };
  }, [p.p10, p.p25, p.p50, p.p75, p.p90, p.events, n]);
  // 上緣取 P90 即可，太極端的路徑不值得把整張圖壓扁
  const goalMax = p.goal ? Math.max(p.goal(0), p.goal(n - 1)) : 0;
  const top = Math.max(...q.p90);
  const hi = (goalMax && goalMax < top * 1.6 ? Math.max(top, goalMax) : top) * 1.05 || 1;
  const ticks = niceTicks(0, hi, 5);
  const L = Math.max(...ticks.map((t) => p.axis(t).length)) * 7.2 + 10;
  const T = 12, B = 26, R = 6;
  const plot = Math.max(10, w - L - R);
  const band = plot / Math.max(1, n - 1);
  const x = (i: number) => L + band * i;
  const y = (v: number) => T + (H - T - B) * (1 - Math.min(v, hi) / hi);
  const h = useHover(n, L, band);
  const cur = h.i ?? n - 1;
  const idx = useMemo(() => {
    const s = Math.max(1, Math.floor(n / 160));
    const a: number[] = [];
    for (let i = 0; i < n; i += s) a.push(i);
    if (a[a.length - 1] !== n - 1) a.push(n - 1);
    return a;
  }, [n]);
  const area = (a: number[], b: number[]) => `${line(idx.map((i) => [x(i), y(a[i])]))}${[...idx].reverse().map((i) => `L${x(i).toFixed(1)} ${y(b[i]).toFixed(1)}`).join('')}Z`;
  const every = [1, 2, 5, 10].find((s) => p.ticks.length / s <= plot / 50) ?? 10;
  const xt = p.ticks.filter((_, k) => k % every === 0);
  return (
    <figure>
      <figcaption className="readout">{p.readout(cur)}</figcaption>
      <div className="chart" ref={ref} role="img" aria-label={p.summary} {...h.bind} style={{ height: H }}>
        {w > 0 && (
          <svg height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            {ticks.map((t) => (
              <g key={t}>
                <line className="grid" x1={L} x2={w - R} y1={y(t)} y2={y(t)} />
                <text x={L - 10} y={y(t) + 4} textAnchor="end">{p.axis(t)}</text>
              </g>
            ))}
            {xt.map((t) => (
              <g key={t.i}>
                <line className="grid" x1={x(t.i)} x2={x(t.i)} y1={H - B} y2={H - B + 5} />
                <text x={x(t.i)} y={H - 6} textAnchor={x(t.i) < L + 16 ? 'start' : x(t.i) > w - R - 16 ? 'end' : 'middle'}>{t.label}</text>
              </g>
            ))}
            <path d={area(q.p90, q.p10)} fill="var(--c-etf)" opacity="0.13" />
            <path d={area(q.p75, q.p25)} fill="var(--c-etf)" opacity="0.2" />
            {p.goal && <path d={line(idx.map((i) => [x(i), y((p.goal as (m: number) => number)(i))]))} fill="none" stroke="var(--brand)" strokeWidth="1.75" strokeDasharray="6 4" />}
            {p.goal && p.goal(0) <= hi && <text x={L + 6} y={y(p.goal(0)) - 7} style={{ fill: 'var(--brand)', fontWeight: 600 }}>目標</text>}
            {p.events.filter((e) => e.month > 0 && e.month < n).map((e, i) => (
              <g key={i}>
                <line x1={x(e.month)} x2={x(e.month)} y1={T + 14} y2={H - B} stroke="var(--line-2)" strokeDasharray="2 3" />
                <text x={x(e.month)} y={T + 8} textAnchor={x(e.month) > w * 0.8 ? 'end' : 'middle'} style={{ fill: 'var(--ink-2)' }}>{e.label}</text>
              </g>
            ))}
            <path d={line(idx.map((i) => [x(i), y(q.p50[i])]))} fill="none" stroke="var(--c-etf)" strokeWidth="2.25" strokeLinejoin="round" />
            {h.i !== null && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} stroke="var(--line-2)" />}
            <circle cx={x(cur)} cy={y(q.p50[cur])} r="4.5" fill="var(--c-etf)" stroke="var(--surface)" strokeWidth="2" />
          </svg>
        )}
      </div>
    </figure>
  );
}

/** 每月配置比例變化 */
export function MixChart(p: { cols: { key: string; parts: { category: string; pct: number }[] }[]; color: (c: string) => string; tick: (k: string) => string; readout: (i: number) => ReactNode; summary: string; height?: number; onPick?: (i: number) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const H = p.height ?? 200;
  const n = p.cols.length;
  const B = 24;
  const band = w / Math.max(5, n);
  const h = useHover(n, band / 2, band, p.onPick);
  const cur = h.i ?? n - 1;
  return (
    <figure>
      <figcaption className="readout">{p.readout(cur)}</figcaption>
      <div className="chart" ref={ref} role="img" aria-label={p.summary} {...h.bind} style={{ height: H, marginTop: 6, cursor: p.onPick ? 'pointer' : undefined }}>
        {w > 0 && (
          <svg height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            {p.cols.map((c, i) => {
              let acc = 0;
              const bw = Math.min(56, band * 0.7);
              return (
                <g key={c.key} opacity={h.i === null || h.i === i ? 1 : 0.45}>
                  {c.parts.map((q) => {
                    const top = (acc / 100) * (H - B);
                    const hh = (q.pct / 100) * (H - B);
                    acc += q.pct;
                    return <rect key={q.category} x={i * band + (band - bw) / 2} width={bw} y={top} height={Math.max(0, hh - 1.5)} rx="1.5" fill={p.color(q.category)} />;
                  })}
                  <text x={i * band + band / 2} y={H - 5} textAnchor="middle">{p.tick(c.key)}</text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </figure>
  );
}

/** 數字變動時滑過去；第一次出現不動 */
export function useCount(target: number, ms = 500) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const a = from.current;
    if (a === target) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target;
      setV(target);
      return;
    }
    const t0 = performance.now();
    let id = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const cur = a + (target - a) * (1 - (1 - k) ** 3);
      from.current = cur;
      setV(k < 1 ? cur : target);
      if (k < 1) id = requestAnimationFrame(tick);
      else from.current = target;
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [target, ms]);
  return v;
}
