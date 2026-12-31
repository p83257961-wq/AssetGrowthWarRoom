import { useMemo, useRef, type ReactNode } from 'react';
import { monthDiff } from '../../data/format';
import { Caption, rem, textWidth, useHover, useSpoken, useWidth } from './base';

const B = 30;
/** 名稱寫在每一段的中間，太擠的往上推開。前面有一小塊顏色，推開了也對得起來。沒有的那一類不寫 */
function labelsAt(cells: { y0: number; y1: number; some: boolean }[], floor: number): (number | null)[] {
  let next = floor + 14;
  const out = cells.map((): number | null => null);
  for (let k = cells.length - 1; k >= 0; k--) {
    const { y0, y1, some } = cells[k];
    if (!some) continue;
    next = Math.min((y0 + y1) / 2, next - 14);
    out[k] = next;
  }
  return out;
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
  const side = Math.ceil(Math.max(0, ...names.map((t) => textWidth(t, 12)))) + 24;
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
          return { y0, y1: Math.max(y0 + (q.pct > 0 ? 1 : 0), (acc / sum) * tall - 2), some: q.pct > 0 };
        });
      }),
    [p.cols, tall]
  );
  /** 哪幾個月寫得下：第一個有寫年份，比較寬，後面那個太近就不寫 */
  const named = useMemo(() => {
    const on = new Set([n - 1]);
    const wide = p.cols.map((c, i) => textWidth(p.tick(c.key, i === 0), 12));
    let right = -Infinity;
    for (let i = 0; i < n - 1; i++) {
      const left = i ? x(i) + bw / 2 - wide[i] / 2 : 0;
      if (slots[i] % every || left < right + 8 || left + wide[i] > w - wide[n - 1] - 8) continue;
      on.add(i);
      right = left + wide[i];
    }
    return on;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.cols, w, bw, step, every]);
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
            {labelsAt(cells[n - 1], tall).map(
              (y, k) =>
                y !== null && (
                  <g key={names[k]}>
                    <rect
                      x={w + 10}
                      y={y - 4}
                      width="8"
                      height="8"
                      rx="2"
                      fill={p.color(p.cols[n - 1].parts[k].category)}
                    />
                    <text className="tail" x={w + 23} y={y + 4}>
                      {names[k]}
                    </text>
                  </g>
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
                {named.has(i) && (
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
