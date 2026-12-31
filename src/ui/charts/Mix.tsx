import { useMemo, useRef, type ReactNode } from 'react';
import { monthDiff } from '../../data/format';
import { Caption, rem, textWidth, useHover, useSpoken, useWidth } from './base';

const B = 30;
/** 名稱寫在每一段的中間。太薄的不寫：會對到隔壁的顏色，而且上面的圖例已經有了 */
function labelsAt(cells: { y0: number; y1: number }[], floor: number): (number | null)[] {
  let last = -Infinity;
  return cells.map(({ y0, y1 }) => {
    const y = (y0 + y1) / 2;
    if (y1 - y0 < 10 || y - last < 14 || y > floor) return null;
    last = y;
    return y;
  });
}
/** 每月配置比例變化：每個月一根柱子，同一類別之間用帶子接起來 */
export function MixChart(p: {
  cols: { key: string; parts: { category: string; pct: number }[] }[];
  color: (c: string) => string;
  /** 類別怎麼叫：寫在最後一根柱子的右邊，不用對顏色 */
  name: (c: string) => string;
  tick: (k: string, first: boolean) => string;
  readout: (i: number) => ReactNode;
  summary: string;
  height?: number;
  onPick?: (i: number) => void;
}) {
  const [ref, full] = useWidth<HTMLDivElement>();
  const cap = useRef<HTMLElement>(null);
  const H = p.height ?? 230;
  const n = p.cols.length;
  const names = p.cols[n - 1]?.parts.map((q) => p.name(q.category)) ?? [];
  const side = Math.ceil(Math.max(0, ...names.map((t) => textWidth(t, 12)))) + 10;
  const w = Math.max(0, full - side);
  // 照實際間隔排：中間漏了幾個月，就空幾個月
  const slots = useMemo(() => p.cols.map((c) => monthDiff(p.cols[0].key, c.key)), [p.cols]);
  const last = slots[n - 1] ?? 0;
  const bw = Math.min(30, Math.max(10, (w / (last + 1)) * 0.4));
  const step = last > 0 ? (w - bw) / last : 0;
  const x = (i: number) => slots[i] * step;
  const xs = useMemo(() => slots.map((s) => s * step + bw / 2), [slots, step, bw]);
  const h = useHover(xs, p.onPick);
  useSpoken(ref, cap);
  const cur = h.i ?? n - 1;
  const tall = H - B;
  /** 欄位擠的時候隔幾個才寫月份 */
  const every = step >= 46 ? 1 : step >= 23 ? 2 : 3;
  const cells = useMemo(
    () =>
      p.cols.map((c) => {
        const sum = Math.max(
          1e-9,
          c.parts.reduce((s, q) => s + q.pct, 0)
        );
        let acc = 0;
        return c.parts.map((q) => {
          const y0 = (acc / sum) * tall;
          acc += q.pct;
          return { y0, y1: Math.max(y0, (acc / sum) * tall - 2) };
        });
      }),
    [p.cols, tall]
  );
  const named = (i: number) => i === n - 1 || (slots[i] % every === 0 && (last - slots[i]) * step > 44);
  return (
    <figure>
      <Caption cap={cap} pick={h.pick}>
        {p.readout(cur)}
      </Caption>
      <div
        className="chart"
        ref={ref}
        aria-label={p.summary}
        {...h.bind}
        style={{ height: rem(H), cursor: p.onPick ? 'pointer' : undefined }}
      >
        {w > 0 && (
          <svg viewBox={`0 0 ${full} ${H}`} aria-hidden="true">
            {labelsAt(cells[n - 1], H - 6).map(
              (y, k) =>
                y !== null && (
                  <text key={names[k]} className="tail" x={w + 10} y={y + 4}>
                    {names[k]}
                  </text>
                )
            )}
            {p.cols.slice(1).map((c, i) =>
              c.parts.map((q, k) => {
                const [a, b] = [cells[i][k], cells[i + 1][k]];
                const [x0, x1] = [x(i) + bw, x(i + 1)];
                const mx = (x0 + x1) / 2;
                return (
                  <path
                    key={c.key + q.category}
                    d={`M${x0} ${a.y0}C${mx} ${a.y0} ${mx} ${b.y0} ${x1} ${b.y0}V${b.y1}C${mx} ${b.y1} ${mx} ${a.y1} ${x0} ${a.y1}Z`}
                    fill={p.color(q.category)}
                    opacity="0.2"
                  />
                );
              })
            )}
            {p.cols.map((c, i) => (
              <g key={c.key} opacity={h.i === null || h.i === i ? 1 : 0.55} style={{ transition: 'opacity .15s' }}>
                {c.parts.map((q, k) => {
                  const { y0, y1 } = cells[i][k];
                  return (
                    <rect
                      key={q.category}
                      x={x(i)}
                      width={bw}
                      y={y0}
                      height={y1 - y0}
                      rx={Math.min(5, (y1 - y0) / 2)}
                      fill={p.color(q.category)}
                    />
                  );
                })}
                {named(i) && (
                  <text
                    x={i === 0 ? 0 : i === n - 1 ? w : x(i) + bw / 2}
                    y={H - 5}
                    textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                    style={i === cur ? { fill: 'var(--ink)', fontWeight: 600 } : undefined}
                  >
                    {p.tick(c.key, i === 0)}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}
      </div>
    </figure>
  );
}
