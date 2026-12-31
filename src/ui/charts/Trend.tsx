import { useId, useMemo, useRef, type ReactNode } from 'react';
import { monthDiff } from '../../data/format';
import {
  Caption,
  Fade,
  Grid,
  Spot,
  anchorAt,
  gutter,
  niceTicks,
  pickTicks,
  rem,
  textWidth,
  useHover,
  useSpoken,
  useWidth,
  type P,
} from './base';
import { curve, segments, start, under } from './curve';

export interface Pt {
  /** YYYY-MM。橫軸照實際間隔排，中間漏記的月份會空出來 */
  key: string;
  v: number | null;
  /** 圖上的小圓點標記（例如有備註的月份） */
  mark?: boolean;
  /** 現在，還沒月結 */
  live?: boolean;
  /** 那個月沒更新，數字是沿用上個月的 */
  stale?: boolean;
}
/** 疊在上面比較用的線 */
export interface Extra {
  name: string;
  points: (number | null)[];
  dash?: string;
}
type Kind = 'line' | 'drop';
const real = (a: (number | null)[]) => a.filter((v): v is number => v !== null);
const solid = (a: (P | null)[]) => a.filter((q): q is P => q !== null);
const T = 12;
const B = 30;
/** 右邊留給「現在」的光暈，最後一個月份也才能置中 */
const R = 14;

/** 縱軸從哪裡到哪裡：上下留一點空，回檔一定要看得到 0 */
function rangeOf(all: number[], kind: Kind, zero: boolean): [number, number] {
  let lo = all.length ? Math.min(...all) : 0;
  let hi = all.length ? Math.max(...all) : 1;
  const fromZero = kind !== 'line' || zero;
  if (fromZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  const span = hi - lo || Math.abs(hi) || 1;
  if (!fromZero) lo = Math.max(lo >= 0 ? 0 : -Infinity, lo - span * 0.18);
  // 回檔圖的最低點下面要寫字，留一行的高度
  else if (lo < 0) lo -= span * (kind === 'drop' ? 0.24 : 0.04);
  if (hi > 0) hi += span * 0.08;
  return [lo, hi];
}

/** 線尾的名字寫在線的右邊、圖的外面。兩條線太近、或會蓋到「現在」那一點的，錯開 */
function tailsOf(list: { name: string; at?: P }[], own?: number): { name: string; y: number }[] {
  const rows = list.flatMap((x) => (x.at ? [{ name: x.name, y: x.at[1] + 4 }] : [])).sort((a, b) => b.y - a.y);
  rows.forEach((r, i) => {
    // 靠近「現在」那一點的，往旁邊讓一點，不要被光暈蓋到
    if (own !== undefined && Math.abs(r.y - 4 - own) < 14) r.y = own + 4 + (r.y - 4 >= own ? 14 : -14);
    if (i && rows[i - 1].y - r.y < 15) r.y = rows[i - 1].y - 15;
  });
  return rows;
}
/** 上面那段是賺賠、下面那段是本金：各自在最高的地方寫一次 */
function areaTags(top: P[], low: P[], floor: number): { text: string; x: number; y: number }[] {
  const best = (h: (i: number) => number) =>
    top.reduce((b, q, i) => (q[0] > top[0][0] + 40 && q[0] < top[top.length - 1][0] - 40 && h(i) > h(b) ? i : b), 0);
  const up = (i: number) => low[i][1] - top[i][1];
  const down = (i: number) => floor - low[i][1];
  const [a, b] = [best(up), best(down)];
  return [
    ...(up(a) > 30 ? [{ text: '賺賠', x: top[a][0], y: (top[a][1] + low[a][1]) / 2 + 4 }] : []),
    ...(down(b) > 30 ? [{ text: '本金', x: low[b][0], y: (low[b][1] + floor) / 2 + 4 }] : []),
  ];
}

/** 主線：一般是實線；沒更新的月份、還沒過完的這個月用虛線，看得出不是真的走成這樣 */
function MainLine({
  pts,
  seen,
  drop,
  color,
  tight,
  band,
}: {
  pts: P[];
  seen: Pt[];
  drop: boolean;
  color: string;
  /** 一個月只有十幾 px：虛線只剩兩點，看起來像斷掉，改用細的實線 */
  tight: boolean;
  /** 一個月有多寬 */
  band: number;
}) {
  const segs = segments(pts);
  const kind = (i: number) => {
    const q = seen[i + 1];
    // 一直在高點的那幾段不要搶眼
    if (drop && !seen[i].v && !q.v) return 'flat';
    return q.live ? 'live' : q.stale ? 'stale' : 'main';
  };
  const paths = { main: '', stale: '', live: '', flat: '' };
  segs.forEach((d, i) => {
    const k = kind(i);
    paths[k] += (i > 0 && kind(i - 1) === k ? '' : start(pts[i])) + d;
  });
  const base = { fill: 'none', stroke: color, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
  const w = drop ? 2.25 : 3;
  return (
    <>
      {paths.flat && <path {...base} d={paths.flat} strokeWidth="1.25" strokeOpacity="0.35" />}
      {paths.main && <path {...base} className="ridge" pathLength={1} d={paths.main} strokeWidth={w} />}
      {paths.stale && (
        <path
          {...base}
          className="spot"
          d={paths.stale}
          strokeWidth="1.75"
          strokeOpacity="0.7"
          strokeDasharray={band < 24 ? '1 4' : '5 5'}
        />
      )}
      {paths.live && (
        <path
          {...base}
          className="spot"
          d={paths.live}
          strokeWidth={tight ? 1.75 : w}
          strokeDasharray={tight ? undefined : '0.5 7'}
        />
      )}
    </>
  );
}

export function TrendChart(p: {
  points: Pt[];
  kind: Kind;
  height?: number;
  /** 沒指到任何一格時顯示的文字；沒給就顯示最後一格 */
  idle?: ReactNode;
  /** 疊在下面的第二條線（例如累計投入） */
  under?: { points: (number | null)[]; name: string };
  extra?: Extra[];
  /** first＝最左邊那一個，要寫出年份 */
  tick: (k: string, first: boolean) => string;
  axis: (v: number) => string;
  /** 金額遮起來：左邊的刻度不寫，位置留著 */
  veil?: boolean;
  prefer: (k: string) => boolean;
  readout: (i: number) => ReactNode;
  /** 圖下面的說明，跟著指到的那一格變 */
  foot?: (i: number) => ReactNode;
  color?: string;
  summary: string;
  /** 指到某一格時，讀數後面還要唸什麼 */
  spoken?: (i: number) => string;
  onPick?: (i: number) => void;
  zero?: boolean;
  /** 最低的那一點下面寫多少 */
  low?: (v: number) => string;
  aside?: ReactNode;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const cap = useRef<HTMLElement>(null);
  const gid = useId().replace(/:/g, '');
  const H = p.height ?? 240;
  const n = p.points.length;
  const { points, kind } = p;
  const drop = kind === 'drop';
  const values = [points.map((x) => x.v), p.under?.points ?? [], ...(p.extra ?? []).map((x) => x.points)];
  const [lo, hi] = rangeOf(values.flatMap(real), kind, !!p.zero);
  const ticks = niceTicks(lo, hi, H > 230 ? 4 : 3);
  const L = gutter(ticks.map(p.axis));
  const names = (p.extra ?? []).map((x) => textWidth(x.name, 12));
  const right = names.length ? Math.ceil(Math.max(...names)) + 18 : R;
  const plot = Math.max(10, w - L - right);
  const slots = useMemo(() => points.map((q) => monthDiff(points[0].key, q.key)), [points]);
  const last = slots[n - 1] ?? 0;
  const band = plot / Math.max(1, last);
  const xs = useMemo(() => slots.map((s) => L + (n === 1 ? plot / 2 : band * s)), [slots, L, band, n, plot]);
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const h = useHover(xs, p.onPick);
  const cur = h.i ?? n - 1;
  useSpoken(ref, cap, n > 0 ? p.spoken?.(cur) : '');
  const color = p.color ?? 'var(--own)';
  /** 線底下那一面 */
  const fill = p.color ?? 'var(--area)';
  const at = (vals: (number | null)[]) => vals.map((v, i) => (v === null ? null : ([xs[i], y(v)] as P)));
  const all = at(points.map((q) => q.v));
  const drawn = solid(all);
  const seen = points.filter((q) => q.v !== null);
  const floor = H - B;
  const base = drop || (p.zero && lo < 0) ? y(0) : floor;
  const below = p.under ? solid(at(p.under.points)) : [];
  const end = all[n - 1];
  const now = !!points[n - 1]?.live && end;

  const plain = drawn.length > 1 && curve(drawn);
  const ribs = Math.max(1, Math.ceil(12 / Math.max(1, band)));
  /** 每個月一條細線，順著看得出是哪一個月 */
  const rib = (thin: boolean) =>
    all.map(
      (q, i) =>
        q &&
        i % ribs === 0 && (
          <line key={points[i].key} className={thin ? 'rib thin' : 'rib'} x1={q[0]} x2={q[0]} y1={q[1]} y2={base} />
        )
    );
  /** 比較用的線，名字直接寫在線尾；太近的往上往下推開 */
  const tails = tailsOf(
    (p.extra ?? []).map((x) => ({ name: x.name, at: solid(at(x.points)).slice(-1)[0] })),
    now ? now[1] : undefined
  );
  /** 最低的那一點。就在最右邊的話不用寫，上面的讀數就是它 */
  const deep = p.low ? points.reduce((b, q, i) => ((q.v ?? 0) < (points[b]?.v ?? 0) ? i : b), 0) : 0;
  const pit = p.low && deep > 0 && deep < n - 1 && h.i === null ? all[deep] : null;
  /** 本金和賺賠：面積夠高的那一段直接寫字 */
  const tag = below.length > 1 && drawn.length === below.length ? areaTags(drawn, below, floor) : [];
  return (
    <figure>
      <Caption cap={cap} pick={h.pick} aside={p.aside}>
        {n > 0 && (h.i === null && p.idle ? p.idle : p.readout(cur))}
      </Caption>
      <div
        className="chart"
        ref={ref}
        aria-label={p.summary}
        {...h.bind}
        style={{ height: rem(H), cursor: p.onPick ? 'pointer' : undefined }}
      >
        {w > 0 && n > 0 && (
          <svg viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            <Grid ticks={ticks} y={y} left={L} right={w - right} text={p.veil ? undefined : p.axis} zero={lo < 0} />
            {pickTicks(xs, 58, (i) => p.prefer(points[i].key)).map((i, k, all) => {
              // 每換一年，第一個寫到的月份要帶年份
              const year = !k || points[i].key.slice(0, 4) !== points[all[k - 1]].key.slice(0, 4);
              const text = p.tick(points[i].key, year);
              const anchor = anchorAt(xs[i], w, text);
              return (
                <text key={i} x={anchor === 'end' ? w : xs[i]} y={H - 5} textAnchor={anchor}>
                  {text}
                </text>
              );
            })}
            {plain && (
              <>
                {below.length > 1 ? (
                  <>
                    <Fade id={gid} color="var(--area)" from={0.62} to={0.3} />
                    <Fade id={`${gid}u`} color="var(--ink)" from={0.1} to={0.02} />
                    {/* 上面那段是賺的，下面那段是本金 */}
                    <path
                      className="rise"
                      d={`${plain}L${[...below].reverse()[0].join(' ')}${segments([...below].reverse()).join('')}Z`}
                      fill={`url(#${gid})`}
                    />
                    <path className="rise" d={under(curve(below), below, floor)} fill={`url(#${gid}u)`} />
                    <path d={curve(below)} fill="none" stroke="var(--ink-2)" strokeWidth="1.75" />
                    {rib(true)}
                    {tag.map((t) => (
                      <text key={t.text} className="area-t" x={t.x} y={t.y} textAnchor="middle">
                        {t.text}
                      </text>
                    ))}
                  </>
                ) : (
                  <>
                    <Fade id={gid} color={fill} from={drop ? 0.05 : 0.34} to={drop ? 0.32 : 0.04} />
                    <path className={drop ? undefined : 'rise'} d={under(plain, drawn, base)} fill={`url(#${gid})`} />
                    {!drop && rib(!!p.extra?.length)}
                  </>
                )}
                {h.i !== null && <line x1={xs[cur]} x2={xs[cur]} y1={T} y2={floor} stroke="var(--line-2)" />}
                {p.extra?.map((x) => {
                  const q = solid(at(x.points));
                  return (
                    q.length > 1 && (
                      <path
                        key={x.name}
                        className="spot"
                        d={curve(q)}
                        fill="none"
                        stroke="var(--bench)"
                        strokeWidth="1.75"
                        strokeDasharray={x.dash}
                        strokeLinejoin="round"
                      />
                    )
                  );
                })}
                <MainLine pts={drawn} seen={seen} drop={drop} color={color} tight={band < 16} band={band} />
                {tails.map((t) => (
                  <text key={t.name} className="tail" x={w - right + 14} y={t.y}>
                    {t.name}
                  </text>
                ))}
              </>
            )}
            {points.map((q, i) => {
              const c = all[i];
              // 和「現在」的光點太近的不畫，才不會疊在一起
              if (!q.mark || !c || (now && xs[n - 1] - xs[i] < 16)) return null;
              return (
                <circle
                  key={q.key}
                  className="spot"
                  cx={c[0]}
                  cy={c[1]}
                  r="4"
                  fill="var(--surface)"
                  stroke={color}
                  strokeWidth="2"
                />
              );
            })}
            {pit && (
              <g className="spot">
                <circle cx={pit[0]} cy={pit[1]} r="4" fill="var(--surface)" stroke={color} strokeWidth="2" />
                <text className="low-t" x={pit[0]} y={pit[1] + 20} textAnchor="middle">
                  最深 {p.low!(points[deep].v as number)}
                </text>
              </g>
            )}
            {now && <Spot p={now} color={color} now={band < 16 ? 8 : w < 800 ? 10 : 12} small={band < 16} />}
            {all[cur] && (cur !== n - 1 || !now) && <Spot p={all[cur] as P} color={color} />}
          </svg>
        )}
      </div>
      {p.foot && n > 0 && <div className="legend mt-s">{p.foot(cur)}</div>}
    </figure>
  );
}
