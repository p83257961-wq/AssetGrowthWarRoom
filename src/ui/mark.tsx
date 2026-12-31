import type { ReactNode } from 'react';
import { curve, under } from './charts/curve';
import type { P } from './charts/base';

/** H 標誌：中間那一橫往上走。畫布剛好貼齊筆畫，左緣才對得齊下面的字 */
export const Mark = ({ size = 25 }: { size?: number }) => (
  <svg
    className="mark"
    width={`${(size * 32.5) / 36 / 16}rem`}
    height={`${size / 16}rem`}
    viewBox="15.75 14 32.5 36"
    aria-hidden="true"
  >
    <path d="M20 14v36M44 14v36" strokeWidth="8.5" />
    <path d="M20 35.8 44 28.2" strokeWidth="7.5" />
  </svg>
);

const [W, H, STEPS] = [1200, 420, 30];
/** 一路有高有低、慢慢往上走的線 */
const RISE = Array.from({ length: STEPS + 1 }, (_, i): P => {
  const t = i / STEPS;
  return [t * W, H - 70 - 270 * t ** 1.7 - 15 * Math.sin(t * 9) - 9 * Math.sin(t * 21 + 1)];
});
const LINE = curve(RISE);
/** 登入頁和空白頁的底圖：和總覽的走勢圖同一種畫法，線底下一個月一條細線 */
export const Backdrop = () => (
  <svg className="backdrop" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="rise" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" style={{ stopColor: 'var(--area)', stopOpacity: 0.36 }} />
        <stop offset="1" style={{ stopColor: 'var(--area)', stopOpacity: 0.04 }} />
      </linearGradient>
    </defs>
    <path d={under(LINE, RISE, H)} fill="url(#rise)" />
    {RISE.map(([x, y]) => (
      <line key={x} className="rib" x1={x} x2={x} y1={y} y2={H} vectorEffect="non-scaling-stroke" />
    ))}
    <path d={LINE} fill="none" stroke="var(--own)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
  </svg>
);

/** 還沒有資料的頁面：和登入頁同一張底圖 */
export const Blank = ({
  title,
  note,
  children,
  tile,
}: {
  title: string;
  note: ReactNode;
  children: ReactNode;
  tile?: boolean;
}) => (
  <div className="gate blank">
    <Backdrop />
    <div className="empty">
      {tile && <Mark size={46} />}
      <h1>{title}</h1>
      <p className="note">{note}</p>
      <div className="acts">{children}</div>
    </div>
  </div>
);
