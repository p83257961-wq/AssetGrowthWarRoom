import { Children, useContext, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { wan, wanT } from '../data/format';
import { PrivacyCtx, colorOf, useMask } from './prefs';

/* 到處用得到的小零件：金額、類別、分段選擇、牆上那幾行 */

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const finePointer = () => matchMedia('(pointer: fine)').matches;

/** 中文從詞的中間斷行很難讀。把每個詞包起來，換行只會落在詞和詞之間 */
const words = 'Segmenter' in Intl ? new Intl.Segmenter('zh-Hant', { granularity: 'word' }) : null;
const HAN = /[\u4e00-\u9fff]{2,}/;
/** 瀏覽器的詞庫會拆開、但其實是一個詞的 */
const TERMS = ['投信投顧公會', '集保結算所', '不送股數'];
let whole = new RegExp(`(${TERMS.join('|')})`);
/** 持有項目的名稱也不從中間換行（「摩根中國A股」）。太長的除外，手機一行放不下 */
export function keepWhole(names: string[]) {
  const list = [...TERMS, ...names.filter((n) => HAN.test(n) && n.length <= 10)].sort((a, b) => b.length - a.length);
  whole = new RegExp(`(${[...new Set(list)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
}
const split = (s: string): ReactNode =>
  words && HAN.test(s)
    ? s
        .split(whole)
        // 括號裡的那一段排在奇數位：整個名稱，不再切
        .flatMap((part, i) => (i % 2 ? [part] : [...words.segment(part)].map((x) => x.segment)))
        .map((w, i) =>
          HAN.test(w) ? (
            <span className="nb" key={i}>
              {w}
            </span>
          ) : (
            w
          )
        )
    : s;
export const Zh = ({ children }: { children: ReactNode }) => (
  <>{Children.map(children, (c) => (typeof c === 'string' ? split(c) : c))}</>
);

function useMedia(q: string) {
  return useSyncExternalStore(
    (f) => {
      const m = matchMedia(q);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => matchMedia(q).matches,
    () => false
  );
}
export const useMobile = () => useMedia('screen and (max-width: 53.75em)');
/** 排不下左右兩欄 */
export const useNarrow = () => useMedia('screen and (max-width: 82.5em)');
/** 橫放的手機、或字放得很大：高度只剩一點點 */
export const useLow = () => useMedia('screen and (max-height: 30em)');
/** 使用者關掉了動態效果，捲動也不要用滑的 */
export const glide = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** 捲到某一張卡，焦點也過去：不然再按 Tab 會跳回原本的地方。找不到就回傳 false */
export function landOn(id: string, behavior: ScrollBehavior = 'auto'): boolean {
  const card = document.getElementById(id);
  if (!card) return false;
  card.scrollIntoView({ block: 'start', behavior });
  const head = card.querySelector<HTMLElement>('h2') ?? card;
  head.tabIndex = -1;
  head.focus({ preventScroll: true });
  return true;
}

/* ── 牆：每一頁最上面都是一個大數字、幾行重點、一張圖 ── */
export function Deck(p: {
  label: ReactNode;
  value: string;
  unit?: string;
  aria?: string;
  sub?: ReactNode;
  /** 一行一個重點，用 Line 排 */
  lines?: ReactNode;
  /** 重點下面的小字 */
  foot?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="deck">
      <div className="deck-in">
        <div className="deck-h">
          <div className="deck-l">{p.label}</div>
          <div
            className={cx('big', p.value.length > 5 && 'long', p.value[0] === '7' && 'seven')}
            role="img"
            aria-label={p.aria ?? `${p.value} ${p.unit ?? ''}`}
          >
            {/^[+−]/.test(p.value) ? (
              <>
                <span className="sign">{p.value[0]}</span>
                {p.value.slice(1)}
              </>
            ) : (
              p.value
            )}
            {p.unit && <small className={cx(p.unit === '%' && 'per')}>{p.unit}</small>}
          </div>
          {p.sub && <div className="exact">{p.sub}</div>}
        </div>
        {(p.lines || p.foot) && (
          <div className="deck-f">
            {p.lines && <ul className="lines">{p.lines}</ul>}
            {p.foot && <div className="foot">{p.foot}</div>}
          </div>
        )}
        {p.children && <div className="deck-c">{p.children}</div>}
      </div>
    </div>
  );
}
/** 牆左邊的一行：名稱、數字、補充，三欄上下對齊。可以打開的整行都能按，最右邊有箭頭 */
export function Line({
  label,
  children,
  more,
  tone,
  onOpen,
}: {
  label: ReactNode;
  children: ReactNode;
  more?: ReactNode;
  tone?: string;
  onOpen?: () => void;
}) {
  const inside = (
    <>
      <span className="l">
        <Zh>{label}</Zh>
      </span>
      <b className={tone}>{children}</b>
      <span className="m">{more}</span>
      {onOpen && (
        <span className="go-to">
          <ChevronRight size=".875rem" />
        </span>
      )}
    </>
  );
  return <li>{onOpen ? <button onClick={onOpen}>{inside}</button> : <div>{inside}</div>}</li>;
}
/** 「1,000 萬」「2029 年」「114 股」：單位小一號、灰一點，和 Amt 寫出來的一樣 */
export function Unit({ children }: { children: string }) {
  const m = /^(.*\d)(\s?)(萬|億|元|年以後|年左右|年|股|單位|顆|個百分點)$/.exec(children);
  return m ? (
    <span className="nb">
      {m[1]}
      <span className="u">
        {'\u00a0'}
        {m[3]}
      </span>
    </span>
  ) : (
    <>{children}</>
  );
}
/** 視窗裡的重點：名稱在上、數字在下 */
export const Fact = ({
  label,
  children,
  more,
  tone,
}: {
  label: ReactNode;
  children: ReactNode;
  more?: ReactNode;
  tone?: string;
}) => (
  <div className="fact">
    <dt>{label}</dt>
    <dd className={tone}>{children}</dd>
    {more && <dd className="more">{more}</dd>}
  </div>
);

/** 收盤日：一個市場一段，換行不會把日期拆開 */
export const Closed = ({ text, lead = '' }: { text: string; /** 前面接的字，和第一段黏在一起 */ lead?: string }) => {
  const parts = text.split('，');
  return (
    <>
      {parts.map((x, i) => (
        <span className="nb" key={x}>
          {i === 0 && lead}
          {x}
          {i < parts.length - 1 && '，'}
        </span>
      ))}
    </>
  );
};

/* ── 小元件 ── */
/** 幾個裡面選一個，一律長這樣。off＝現在不能選 */
export function Seg<T extends string | number>(p: {
  /** 還沒選就給 undefined */
  value: T | undefined;
  options: { v: T; label: string; off?: boolean }[];
  onChange: (v: T) => void;
  label: string;
  full?: boolean;
  /** 手機放不下時排成兩列 */ wrap?: boolean;
  /** 換一整張圖：畫成底線的分頁，和旁邊挑期間的按鈕分得開 */ tabs?: boolean;
}) {
  return (
    <div
      className={cx('seg', p.full && 'full', p.wrap && p.options.length > 2 && 'wrap', p.tabs && 'tabs-in')}
      role="group"
      aria-label={p.label}
    >
      {p.options.map((o) => (
        <button
          key={String(o.v)}
          type="button"
          aria-pressed={o.v === p.value}
          aria-disabled={o.off || undefined}
          onClick={() => !o.off && p.onChange(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 類別的寫法：英數字和中文之間空一格 */
export const catName = (c: string) =>
  c.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');
export const Cat = ({
  name,
  children,
  plain,
}: {
  name: string;
  children?: ReactNode;
  /** 不加粗 */ plain?: boolean;
}) => (
  <span className={cx('cat', plain && 'plain')} style={{ '--c': colorOf(name) } as CSSProperties}>
    <i />
    {children ?? catName(name)}
  </span>
);

/** 還在讀資料。slow＝等很久了，說一聲 */
export const Skeleton = ({ slow }: { slow?: boolean }) => (
  <div aria-busy="true" aria-label="讀取中">
    <div className="deck">
      <div className="deck-in">
        <div className="deck-h">
          <div className="sk" style={{ height: 118, width: 280, maxWidth: '100%' }} />
        </div>
        <div className="deck-f">
          {slow ? (
            <p role="status">連線比較慢，還在讀取雲端的資料。</p>
          ) : (
            <div className="sk" style={{ height: 176 }} />
          )}
        </div>
        <div className="deck-c">
          <div className="sk" style={{ height: 330 }} />
        </div>
      </div>
    </div>
    <div className="page">
      <div className="split">
        <div className="card" style={{ height: 380 }} />
        <div className="card" style={{ height: 380 }} />
      </div>
    </div>
  </div>
);

/** 金額：隱私模式會遮住。單位比數字小一號。tbl＝同一欄一律用萬，才好上下比；bare＝表頭寫過「萬」了，只寫數字 */
export function Amt({
  v,
  signed,
  tone,
  tbl,
  bare,
}: {
  v: number;
  signed?: boolean;
  tone?: boolean;
  tbl?: boolean;
  bare?: boolean;
}) {
  const mask = useMask();
  const hidden = useContext(PrivacyCtx);
  const col = tbl || bare;
  const zero = Math.abs(v) < (col ? 500 : 0.5);
  const sign = zero ? '' : v < 0 ? '−' : signed && v > 0 ? '+' : '';
  const [n, unit] = (zero ? '0' : (col ? wanT : wan)(Math.abs(v))).split('\u00a0');
  return (
    <span className={cx('nb', tone && !zero && (v > 0 ? 'up' : 'down'))}>
      <span aria-hidden={hidden || undefined}>
        {mask(sign + n)}
        {!hidden && unit && !(bare && unit === '萬') && (
          <span className="u">
            {'\u00a0'}
            {unit}
          </span>
        )}
      </span>
      {hidden && <span className="sr">金額已隱藏</span>}
    </span>
  );
}
/** 漲跌的顏色。四捨五入之後是 0 的不上色 */
export const tint = (v: number | null | undefined) =>
  v === null || v === undefined || Math.abs(v) < 0.05 ? '' : v > 0 ? 'up' : 'down';
/** 機率：不寫 0% 或 100%，試算沒有那麼篤定 */
export const chanceText = (v: number) => (v < 1 ? '不到 1%' : v > 99 ? '99% 以上' : `${Math.round(v)}%`);

/** 配置尺：色條＝目前、黑刻度＝目標、紅刻度＝上限、淺色＝超過的部分 */
export function Ruler({
  pct,
  target,
  cap,
  max,
  category,
  label,
}: {
  pct: number;
  target: number;
  cap?: number;
  max: number;
  category: string;
  label: string;
}) {
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  const limit = cap ?? target;
  const solid = limit > 0 ? Math.min(pct, limit) : pct;
  const over = limit > 0 ? Math.max(0, pct - limit) : 0;
  return (
    <div className="ruler" role="img" aria-label={label} style={{ '--c': colorOf(category) } as CSSProperties}>
      {pct > 0 && <span className={cx('fill', over > 0.01 && 'cut')} style={{ width: x(solid) }} />}
      {over > 0.01 && <span className="over" style={{ left: x(solid), width: x(over) }} />}
      {cap !== undefined && <span className="cap" style={{ left: x(cap) }} />}
      {target > 0 && <span className="goal" style={{ left: x(target) }} />}
    </div>
  );
}
