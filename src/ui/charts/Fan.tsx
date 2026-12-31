import { useMemo, useRef, type ReactNode } from 'react';
import { fitted } from '../../data/simulate';
import {
  Caption,
  Grid,
  Spot,
  anchorAt,
  gutter,
  niceTicks,
  rem,
  textWidth,
  useHover,
  useSpoken,
  useWidth,
  type P,
} from './base';
import { curve, line, segments } from './curve';

const T = 12;
const B = 30;
type Bands = Record<'p10' | 'p25' | 'p50' | 'p75' | 'p90', number[]>;

/** 未來試算：中間線＝一半機會超過，內層＝一半的機會落在這裡，外層＝八成的機會 */
export function FanChart(
  p: Bands & {
    height?: number;
    goal?: ((m: number) => number) | null;
    events: { month: number; label: string; amount: number }[];
    /** 橫軸刻度候選，會依寬度挑 */
    ticks: { i: number; label: string }[];
    axis: (v: number) => string;
    /** 金額遮起來：左邊的刻度不寫，位置留著 */
    veil?: boolean;
    readout: (m: number) => ReactNode;
    summary: string;
    aside?: ReactNode;
    /** 最右邊那一點寫多少 */
    tip: string;
  }
) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const cap = useRef<HTMLElement>(null);
  const n = p.p50.length;
  const H = p.height ?? 340;
  const q = useMemo((): Bands => {
    const jumps = p.events.map((e) => e.month).filter((m) => m > 0 && m < n);
    return {
      p10: fitted(p.p10, jumps),
      p25: fitted(p.p25, jumps),
      p50: fitted(p.p50, jumps),
      p75: fitted(p.p75, jumps),
      p90: fitted(p.p90, jumps),
    };
  }, [p.p10, p.p25, p.p50, p.p75, p.p90, p.events, n]);
  // 上緣取 P90 即可，太極端的路徑不值得把整張圖壓扁
  const goalMax = p.goal ? Math.max(p.goal(0), p.goal(n - 1)) : 0;
  const top = Math.max(...q.p90);
  const hi = (goalMax && goalMax < top * 1.6 ? Math.max(top, goalMax) : top) * 1.05 || 1;
  const ticks = niceTicks(0, hi, H > 230 ? 4 : 3);
  const L = gutter(ticks.map(p.axis));
  /** 最右邊那一點的數字寫在線尾外面，不壓在圖上 */
  const R = Math.ceil(textWidth(p.tip, 14, 600)) + 12;
  const plot = Math.max(10, w - L - R);
  const band = plot / Math.max(1, n - 1);
  const x = (i: number) => L + band * i;
  // 錢不夠的那幾段畫在底線上，差多少另外用文字講
  const y = (v: number) => T + (H - T - B) * (1 - Math.max(0, Math.min(v, hi)) / hi);
  const xs = useMemo(() => Array.from({ length: n }, (_, i) => L + band * i), [n, L, band]);
  const h = useHover(xs);
  /** 和下面的年份對齊的細線；只看兩年的話一季一條 */
  const jan = p.ticks[0]?.i ?? 0;
  const ribs = (n > 30 ? p.ticks.map((t) => t.i) : Array.from({ length: n }, (_, i) => i)).filter(
    (i) => i > 0 && i < n - 1 && (n > 30 || (i - jan) % 3 === 0)
  );
  const end: P = [x(n - 1), y(q.p50[n - 1])];
  useSpoken(ref, cap);
  const cur = h.i ?? n - 1;
  /** 半年、一年取一點，用曲線連起來：一個月一點的話，抽樣的毛邊會讓邊線一直抖。
      大筆收支那個月前後照原樣，才看得出是一次跳升、跳降 */
  const idx = useMemo(() => {
    const s = n > 121 ? 12 : n > 36 ? 6 : 3;
    const keep = new Set([0, n - 1]);
    for (let i = s; i < n - 1; i += s) keep.add(i);
    // 一開始那兩年展開得最快，只取一點的話，邊線會折一下
    for (const i of [1, 2, 4, 7, 10, 14, 18, 30]) if (i < s * 3 && i < n - 1) keep.add(i);
    for (const e of p.events) for (const i of [e.month - 1, e.month]) if (i > 0 && i < n) keep.add(i);
    return [...keep].sort((a, b) => a - b);
  }, [n, p.events]);
  const points = (a: number[]) => idx.map((i): P => [x(i), y(a[i])]);
  const area = (a: number[], b: number[]) => {
    const back = points(b).reverse();
    return `${curve(points(a))}L${back[0].join(' ')}${segments(back).join('')}Z`;
  };
  const every = [1, 2, 5, 10].find((s) => p.ticks.length / s <= plot / 54) ?? 10;
  // 目標遠在圖外就不畫，不然會看起來像快到了
  const goal = p.goal && p.goal(0) <= hi ? p.goal : null;
  const goalY = goal ? y(goal(0)) : 0;
  return (
    <figure>
      <Caption cap={cap} aside={p.aside}>
        {p.readout(cur)}
      </Caption>
      <div className="chart" ref={ref} aria-label={p.summary} {...h.bind} style={{ height: rem(H) }}>
        {w > 0 && (
          <svg viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            <Grid ticks={ticks} y={y} left={L} right={w - R} text={p.veil ? undefined : p.axis} />
            {p.ticks
              .filter((_, k) => k % every === 0)
              .map((t) => (
                <g key={t.i}>
                  <line className="grid" x1={x(t.i)} x2={x(t.i)} y1={H - B} y2={H - B + 6} />
                  <text x={x(t.i)} y={H - 5} textAnchor={anchorAt(x(t.i), w, t.label)}>
                    {t.label}
                  </text>
                </g>
              ))}
            <path className="fan-8" d={area(q.p90, q.p10)} />
            <path className="fan-5" d={area(q.p75, q.p25)} />
            {[q.p90, q.p75, q.p25, q.p10].map((l, i) => (
              <path key={i} className="fan-e" d={curve(points(l))} />
            ))}
            {ribs.map((i) => (
              <line key={i} className="rib thin" x1={x(i)} x2={x(i)} y1={y(q.p50[i])} y2={H - B} />
            ))}
            {goal && (
              <>
                <path
                  d={line(idx.map((i): P => [x(i), y(goal(i))]))}
                  fill="none"
                  stroke="var(--bench)"
                  strokeWidth="1.75"
                  strokeDasharray="6 5"
                />
                <text className="hot" x={L + 8} y={goalY < T + 22 ? goalY + 18 : goalY - 8}>
                  目標
                </text>
              </>
            )}
            {p.events
              .filter((e) => e.month > 0 && e.month < n)
              .map((e, i) => (
                <g key={i}>
                  <line
                    x1={x(e.month)}
                    x2={x(e.month)}
                    y1={T + 3}
                    y2={H - B}
                    stroke="var(--line-2)"
                    strokeDasharray="2 3"
                  />
                  <text
                    x={x(e.month)}
                    y={T - 2}
                    textAnchor={x(e.month) > w * 0.8 ? 'end' : 'middle'}
                    style={{ fill: 'var(--ink-2)' }}
                  >
                    {e.label || (e.amount < 0 ? '支出' : '收入')}
                  </text>
                </g>
              ))}
            <path
              className="ridge"
              pathLength={1}
              d={curve(points(q.p50))}
              fill="none"
              stroke="var(--own)"
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {h.i !== null && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} stroke="var(--line-2)" />}
            {/* 光暈是今天；最右邊是試算到的那一年，空心的 */}
            <Spot p={[x(0), y(q.p50[0])]} color="var(--own)" now={w < 480 ? 10 : 12} />
            {h.i === null ? (
              <g className="spot">
                <circle cx={end[0]} cy={end[1]} r="5" fill="var(--surface)" stroke="var(--own)" strokeWidth="2.5" />
                <text className="tip" x={end[0] + 11} y={end[1] + 5}>
                  {/^(.*\d)(\s?[萬億])$/.test(p.tip) ? (
                    <>
                      {p.tip.slice(0, -1)}
                      <tspan className="unit">{p.tip.slice(-1)}</tspan>
                    </>
                  ) : (
                    p.tip
                  )}
                </text>
              </g>
            ) : (
              <Spot p={[x(cur), y(q.p50[cur])]} color="var(--own)" />
            )}
          </svg>
        )}
      </div>
    </figure>
  );
}
