import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { catName } from '../kit';
import { Caption, spotOf, rem, textWidth, useSpoken, useWidth } from './base';

const LEFT = 48;
const BAR = 34;
const T = 22;
const B = 22;
const GAP = 2;
/** 色塊上的字 */
const LABEL = 14;
/** 名字左右各留幾 px 才算塞得下 */
const ROOM = 6;

const pc = (v: number) => `${v < 10 && v % 1 ? v.toFixed(1) : Math.round(v)}%`;
const share = (items: { now: number; goal: number }[], k: 'now' | 'goal', plot: number) => {
  const sum = Math.max(
    1e-9,
    items.reduce((s, x) => s + x[k], 0)
  );
  let at = 0;
  return items.map((x): [number, number] => {
    const from = LEFT + (at / sum) * plot;
    at += x[k];
    return [from, LEFT + (at / sum) * plot];
  });
};

/** 現在的配置怎麼流到目標：上面一條是現在，下面一條是目標，中間的帶子變寬就是要補、變窄就是要減 */
export function FlowBars(p: {
  items: { key: string; color: string; now: number; goal: number }[];
  height?: number;
  readout: (i: number | null) => ReactNode;
  summary: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const cap = useRef<HTMLElement>(null);
  const [on, setOn] = useState<number | null>(null);
  const H = p.height ?? 250;
  const n = p.items.length;
  const y1 = T + BAR;
  const y2 = H - B - BAR;
  const plot = Math.max(10, w - LEFT);
  const cols = useMemo(() => {
    const now = share(p.items, 'now', plot);
    const goal = share(p.items, 'goal', plot);
    return p.items.map((x, i) => ({ now: now[i], goal: goal[i], name: textWidth(catName(x.key), LABEL, 600) }));
  }, [p.items, plot]);
  useSpoken(ref, cap);
  const hasGoal = p.items.some((x) => x.goal > 0);
  const at = (e: PointerEvent<HTMLElement>) => {
    const [px, py] = spotOf(e);
    const t = Math.min(1, Math.max(0, (py - y1) / (y2 - y1)));
    const k = t * t * (3 - 2 * t);
    const mix = (a: number, b: number) => a + (b - a) * k;
    const i = cols.findIndex((c) => px >= mix(c.now[0], c.goal[0]) && px < mix(c.now[1], c.goal[1]));
    setOn(i < 0 ? null : i);
  };
  const mid = (y1 + y2) / 2;
  const wide = ([a, b]: [number, number]) => Math.max(0, b - a - GAP);
  const fits = (c: (typeof cols)[number], side: 'now' | 'goal') => wide(c[side]) >= c.name + ROOM;
  /** 有一條塞不下名字的，就列在圖下面：每一類的名字和兩個數字都看得到 */
  const rest = p.items.filter((_, i) => w > 0 && (!fits(cols[i], 'now') || !fits(cols[i], 'goal')));

  /** 一條色塊：名字在裡面，百分比在外面 */
  const block = (i: number, side: 'now' | 'goal') => {
    const c = cols[i];
    const x = p.items[i];
    const [from] = c[side];
    const width = wide(c[side]);
    const top = side === 'now' ? T : y2;
    const label = pc(x[side]);
    const room = width >= textWidth(label, 12.5) - 2;
    return (
      <>
        <rect x={from} y={top} width={width} height={BAR} rx={Math.min(8, width / 2)} fill={x.color} />
        {room && x[side] > 0 && (
          <text x={from + 1} y={side === 'now' ? T - 7 : top + BAR + 18}>
            {label}
          </text>
        )}
        {fits(c, side) && (
          <text
            // 寬的靠左，剛好塞得下的置中
            x={width > c.name + 20 ? from + 9 : from + width / 2}
            textAnchor={width > c.name + 20 ? 'start' : 'middle'}
            y={top + BAR / 2 + 5}
            className="on"
          >
            {catName(x.key)}
          </text>
        )}
      </>
    );
  };
  return (
    <figure>
      <Caption cap={cap}>{p.readout(on)}</Caption>
      <div
        className="chart"
        ref={ref}
        role="slider"
        aria-label={p.summary}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, n - 1)}
        aria-valuenow={on ?? 0}
        style={{ height: rem(H) }}
        tabIndex={0}
        onPointerMove={at}
        onPointerDown={at}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setOn(null)}
        onBlur={() => setOn(null)}
        onKeyDown={(e: KeyboardEvent<HTMLElement>) => {
          const step = { ArrowLeft: n - 1, ArrowUp: n - 1, ArrowRight: 1, ArrowDown: 1 }[e.key];
          const jump = { Home: 0, End: n - 1 }[e.key];
          if (step === undefined && jump === undefined) return;
          e.preventDefault();
          setOn((v) => (jump !== undefined ? jump : v === null ? 0 : (v + (step as number)) % n));
        }}
      >
        {w > 0 && (
          <svg viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            <text className="side-l" x={0} y={T + BAR / 2 + 5}>
              現在
            </text>
            {hasGoal && (
              <text className="side-l" x={0} y={y2 + BAR / 2 + 5}>
                目標
              </text>
            )}
            {p.items.map((x, i) => {
              const { now, goal } = cols[i];
              // 帶子畫滿，中間的縫最後再畫，斜的地方才不會變細
              // 最外面兩側和色塊切齊
              const [first, end] = [i === 0 ? GAP / 2 : 0, i === n - 1 ? GAP / 2 : 0];
              const [a, b] = [now[0] - GAP / 2 + first, goal[0] - GAP / 2 + first];
              const [wa, wb] = [now, goal].map((s) => Math.max(0, s[1] - s[0] - first - end));
              return (
                <g key={x.key}>
                  {hasGoal && (
                    <path
                      className="rise ribbon"
                      // 指到一類時只淡化別的帶子，色塊和上面的字不動
                      data-off={on !== null && on !== i ? '' : undefined}
                      style={{ '--k': i, '--c': x.color } as CSSProperties}
                      d={`M${a} ${y1 + 3}C${a} ${mid} ${b} ${mid} ${b} ${y2 - 3}H${b + wb}C${b + wb} ${mid} ${a + wa} ${mid} ${a + wa} ${y1 + 3}Z`}
                    />
                  )}
                  {block(i, 'now')}
                  {hasGoal && block(i, 'goal')}
                </g>
              );
            })}
            {/* 相鄰兩條帶子之間留一條縫；最外面兩側不描邊 */}
            {hasGoal &&
              cols.slice(1).map(({ now, goal }, i) => {
                const [a, b] = [now[0] - GAP / 2, goal[0] - GAP / 2];
                return (
                  <path
                    key={p.items[i + 1].key}
                    className="rise seam"
                    d={`M${a} ${y1 + 3}C${a} ${mid} ${b} ${mid} ${b} ${y2 - 3}`}
                  />
                );
              })}
          </svg>
        )}
      </div>
      {rest.length > 0 && (
        <div className="legend mt-s">
          {rest.map((x) => (
            <span key={x.key}>
              <i className="dot" style={{ background: x.color }} /> {catName(x.key)} {pc(x.now)}
              {hasGoal && ` → ${pc(x.goal)}`}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}
