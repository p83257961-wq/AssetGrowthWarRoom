import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';

/* 自己畫的 SVG 圖：比圖表套件小一個數量級，字級、格線、互動都能照介面調。
   這裡是每張圖共用的：量寬度、挑刻度、指到哪一格、上面那行讀數 */

export type P = [number, number];

/** 圖裡的一單位是幾 px：平常是 1，把瀏覽器的字放大，整張圖（字、線、高度）跟著一起放大 */
const unit = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
/** 圖裡的細線有多粗。畫面縮放不是整數倍時（Windows 的 125%、瀏覽器的 90%），寫 1px 會有的線粗有的線細：
    換成剛好整數個實際的點，每一條才會一樣 */
const hair = () => {
  const k = devicePixelRatio || 1;
  document.documentElement.style.setProperty('--hair', `${Math.max(1, Math.floor(k)) / k}px`);
};
if (typeof document !== 'undefined') {
  hair();
  addEventListener('resize', hair);
}
export const rem = (h: number) => `${h / 16}rem`;

/** 圖有多寬，用圖裡的單位 */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current as T;
    // 暫時看不到（寬度 0）的時候留著原本那張，回來才不會重畫一次
    const fit = () => el.clientWidth && setW(el.clientWidth / unit());
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // 列印：紙比螢幕窄很多，照紙的寬度重畫一次，字才不會跟著縮到看不清楚
    const paper = () => flushSync(() => setW((v) => v && Math.min(v, el.closest('.deck') ? 400 : 700)));
    addEventListener('beforeprint', paper);
    addEventListener('afterprint', fit);
    return () => {
      ro.disconnect();
      removeEventListener('beforeprint', paper);
      removeEventListener('afterprint', fit);
    };
  }, []);
  return [ref, w] as const;
}
/** 游標在圖上的哪裡，用圖裡的單位 */
export function spotOf(e: MouseEvent<HTMLElement>): P {
  const box = e.currentTarget.getBoundingClientRect();
  const k = unit();
  return [(e.clientX - box.left) / k, (e.clientY - box.top) / k];
}

const pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
/** 一段字實際多寬。塞不塞得下、左邊要留多少，都用量的 */
export function textWidth(s: string, px: number, weight = 400): number {
  if (!pen) return s.length * px * 0.6;
  pen.font = `${weight} ${px}px 'Archivo UI', 'PingFang TC', 'TC UI', 'Microsoft JhengHei UI', sans-serif`;
  return pen.measureText(s).width;
}
/** 左邊刻度要留多寬 */
export const gutter = (labels: string[]) => Math.ceil(Math.max(0, ...labels.map((t) => textWidth(t, 12)))) + 12;

export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) return [min];
  const mag = 10 ** Math.floor(Math.log10((max - min) / count));
  const lines = (s: number) => Math.floor(max / s + 1e-9) - Math.ceil(min / s - 1e-9) + 1;
  // 選刻度數最接近 count 的整齊間距；一樣近就選比較密的
  const step = [1, 2, 2.5, 5, 10]
    .map((k) => k * mag)
    .reduce((a, b) => (Math.abs(lines(b) - count) < Math.abs(lines(a) - count) ? b : a));
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step)
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** 橫軸寫哪幾個月：間隔要整齊，頭尾一定寫，太擠的讓給頭尾 */
export function pickTicks(xs: number[], minGap: number, prefer: (i: number) => boolean) {
  const n = xs.length;
  if (n < 2) return n ? [0] : [];
  const each = (xs[n - 1] - xs[0]) / (n - 1);
  // 一年以內的，從頭到尾平均分，不用對齊一月
  const even = n <= 13 ? [1, 2, 3, 4, 6].find((s) => (n - 1) % s === 0 && each * s >= minGap) : undefined;
  if (even) return Array.from({ length: (n - 1) / even + 1 }, (_, i) => i * even);
  const step = [1, 2, 3, 6, 12, 24, 36, 60, 120].find((s) => each * s >= minGap) ?? 120;
  // 每一格一樣寬，對齊每年的一月，才看得出哪裡換年；每個月都寫的從最右邊（現在）往回數
  const jan = step >= 2 ? [...Array(n).keys()].find(prefer) : undefined;
  const mid: number[] = [];
  for (let i = (jan ?? n - 1) % step; i < n; i += step)
    // 最左邊那一個有寫年份，比較長，要多讓一點
    if (i > 0 && i < n - 1 && xs[i] - xs[0] >= minGap && xs[n - 1] - xs[i] >= minGap) mid.push(i);
  return [0, ...mid, ...(xs[n - 1] - xs[0] >= minGap ? [n - 1] : [])];
}

/** 指到哪一格：滑鼠、觸控、鍵盤共用。滑鼠移過去就看，按下去打開；
    手指點一下才選（捲頁面經過圖表不會亂跳），左右滑可以一格一格看，選好旁邊出現「看明細」，點別的地方就收起來 */
export function useHover(xs: number[], onPick?: (i: number) => void) {
  const n = xs.length;
  const [i, setI] = useState<number | null>(null);
  const [touch, setTouch] = useState(false);
  const mouse = useRef(true);
  const from = useRef<{ x: number; y: number; i: number | null; drag: boolean } | null>(null);
  const home = useRef<Element | null>(null);
  const at = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      const [px] = spotOf(e);
      let best = 0;
      for (let k = 1; k < xs.length; k++) if (Math.abs(xs[k] - px) < Math.abs(xs[best] - px)) best = k;
      return best;
    },
    [xs]
  );
  const cur = i !== null && i < n ? i : null;
  useEffect(() => {
    if (!touch) return;
    const away = (e: Event) => {
      if (home.current?.contains(e.target as Node)) return;
      setTouch(false);
      setI(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [touch]);
  return {
    i: cur,
    /** 觸控選好之後，用按鈕打開 */
    pick: touch && cur !== null && onPick ? () => onPick(cur) : undefined,
    bind: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        mouse.current = e.pointerType === 'mouse';
        home.current = e.currentTarget.closest('figure');
        if (mouse.current) {
          setTouch(false);
          setI(at(e));
        } else from.current = { x: e.clientX, y: e.clientY, i: cur, drag: false };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') return setI(at(e));
        const f = from.current;
        if (!f) return;
        const dx = Math.abs(e.clientX - f.x);
        const dy = Math.abs(e.clientY - f.y);
        if (dx > 8 && dx > dy) f.drag = true;
        if (!f.drag) return;
        setTouch(true);
        setI(at(e));
      },
      // 手指其實是要捲頁面：回到原本選的那一格
      onPointerCancel: () => {
        if (from.current?.drag) setI(from.current.i);
        from.current = null;
      },
      onPointerUp: () => void (from.current = null),
      onPointerLeave: (e: PointerEvent<HTMLElement>) => e.pointerType === 'mouse' && setI(null),
      onClick: (e: MouseEvent<HTMLElement>) => {
        if (mouse.current) return onPick?.(at(e));
        setTouch(true);
        setI(at(e));
      },
      // 打開明細再關掉，還停在剛才看的那一格
      onBlur: (_: FocusEvent) => !touch && !document.querySelector('dialog[open]') && setI(null),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const step: Record<string, number> = {
          ArrowLeft: -1,
          ArrowDown: -1,
          ArrowRight: 1,
          ArrowUp: 1,
          PageUp: 12,
          PageDown: -12,
          Home: -n,
          End: n,
        };
        if (e.key in step) {
          e.preventDefault();
          setI((v) => Math.min(n - 1, Math.max(0, (v ?? n - 1) + step[e.key])));
        }
        // 沒選就按 Enter，打開最後一格，也就是上面正在寫的那一格
        if (e.key === 'Enter') onPick?.(cur ?? n - 1);
      },
      tabIndex: 0,
      role: 'slider',
      'aria-valuemin': 0,
      'aria-valuemax': Math.max(0, n - 1),
      'aria-valuenow': cur ?? Math.max(0, n - 1),
    },
  };
}

/** 圖上方那行讀數，同時給螢幕閱讀器當作目前的值。more＝跟著變的其他數字（大盤） */
export function useSpoken(chart: RefObject<HTMLElement>, cap: RefObject<HTMLElement>, more = '') {
  useEffect(() => {
    chart.current?.setAttribute(
      'aria-valuetext',
      [
        ...[...(cap.current?.children ?? [])]
          .filter((x) => x.tagName !== 'BUTTON')
          // 一排好幾類的，每一類之間要停一下
          .flatMap((x) => (x.classList.contains('cats-l') ? [...x.children] : [x]))
          .map((x) => x.textContent),
        ...(more ? [more] : []),
      ].join('，')
    );
  });
}
export const Caption = ({
  cap,
  children,
  pick,
  aside,
}: {
  cap: RefObject<HTMLElement>;
  children: ReactNode;
  pick?: () => void;
  aside?: ReactNode;
}) => (
  <div className="cap-row">
    <figcaption className="readout" ref={cap}>
      {children}
      {pick && (
        <button type="button" className="link" onClick={pick}>
          看明細
        </button>
      )}
    </figcaption>
    {aside}
  </div>
);

/** 刻度的字置中寫；最右邊放不下的才靠右 */
export const anchorAt = (x: number, w: number, text: string) => (x + textWidth(text, 12) / 2 > w ? 'end' : 'middle');

/** 橫的格線和左邊的刻度 */
export const Grid = ({
  ticks,
  y,
  left,
  right,
  text,
  zero = false,
}: {
  ticks: number[];
  y: (v: number) => number;
  left: number;
  right: number;
  /** 沒給就不寫刻度 */
  text?: (v: number) => string;
  /** 0 那條線畫清楚一點 */
  zero?: boolean;
}) => (
  <>
    {ticks.map((t) => (
      <g key={t}>
        <line className={t === 0 && zero ? 'zero' : 'grid'} x1={left} x2={right} y1={y(t)} y2={y(t)} />
        {text && (
          <text x={left - 12} y={y(t) + 4} textAnchor="end">
            {text(t)}
          </text>
        )}
      </g>
    ))}
  </>
);

/** 指到的點。now＝最後一格「現在」：外圈有光暈，等線畫完才出現；指到別格時要馬上跟上，不做動畫 */
export const Spot = ({
  p,
  color,
  now,
  small,
}: {
  p: P;
  color: string;
  /** 光暈半徑 */
  now?: number;
  /** 一個月只有十幾 px：點小一點，光暈才露得出來 */
  small?: boolean;
}) => (
  <g className={now ? 'spot' : undefined}>
    {!!now && <circle className="halo" cx={p[0]} cy={p[1]} r={now} />}
    <circle
      cx={p[0]}
      cy={p[1]}
      r={small ? 3.5 : 5.5}
      fill={color}
      stroke="var(--surface)"
      strokeWidth={small ? 2 : 2.5}
    />
  </g>
);

/** 由上往下淡掉的漸層 */
export const Fade = ({ id, color, from, to }: { id: string; color: string; from: number; to: number }) => (
  <defs>
    <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" style={{ stopColor: color, stopOpacity: from }} />
      <stop offset="1" style={{ stopColor: color, stopOpacity: to }} />
    </linearGradient>
  </defs>
);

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
