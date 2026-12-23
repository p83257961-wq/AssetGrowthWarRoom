import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { native, parseAmount, wan, wanT } from '../data/format';
import { PrivacyCtx, colorOf, useMask } from './prefs';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const finePointer = () => matchMedia('(pointer: fine)').matches;

export function useMedia(q: string) {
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
export const useMobile = () => useMedia('(max-width: 860px)');

/** 目前開著的視窗，最後一個在最上面 */
const layers = signal<HTMLElement[]>([]);

/* ── 視窗：用原生 dialog，焦點鎖定、Esc、螢幕閱讀器都由瀏覽器處理 ── */
export function Sheet(p: { title: string; desc?: ReactNode; size?: 'md' | 'lg' | 'full'; onClose: () => void; children: ReactNode; footer?: ReactNode; head?: ReactNode; /** 固定在按鈕上方，不跟著捲動 */ pinned?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const down = useRef<EventTarget | null>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current as HTMLDialogElement;
    if (!d.open) d.showModal();
    layers.set((l) => [...l, d]);
    // 桌機直接把游標放進第一個輸入欄；手機不自動彈鍵盤
    const first = d.querySelector<HTMLElement>('[data-first]');
    if (first && finePointer()) first.focus();
    else d.querySelector<HTMLElement>('.sheet-b')?.focus();
    return () => {
      layers.set((l) => l.filter((x) => x !== d));
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={cx('sheet', p.size === 'lg' && 'lg', p.size === 'full' && 'lg full')}
      aria-labelledby={id}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        p.onClose();
      }}
      onPointerDown={(e) => (down.current = e.target)}
      onClick={(e) => {
        // 按下和放開都在遮罩上才算點背景，拖曳選字滑出去不會誤關
        if (e.target === ref.current && down.current === ref.current) p.onClose();
      }}
    >
      <div className="sheet-in">
        <header className="sheet-h">
          <div className="grow">
            <h2 id={id}>{p.title}</h2>
            {p.desc && <p className="note">{p.desc}</p>}
          </div>
          {p.head}
          <button className="icon" onClick={p.onClose} aria-label="關閉">
            <X size={19} />
          </button>
        </header>
        <div className="sheet-b" tabIndex={-1} style={{ outline: 'none' }}>
          {p.children}
        </div>
        {p.pinned !== undefined && <div className="sheet-p" aria-live="polite">{p.pinned}</div>}
        {p.footer && <footer className="sheet-f">{p.footer}</footer>}
      </div>
    </dialog>
  );
}

/* ── 全域小狀態：通知與確認 ── */
function signal<T>(init: T) {
  let v = init;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: (n: T | ((o: T) => T)) => {
      v = typeof n === 'function' ? (n as (o: T) => T)(v) : n;
      subs.forEach((f) => f());
    },
    use: () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => v, () => v),
  };
}

interface ToastT {
  id: number;
  text: string;
  undo?: () => void;
  label: string;
}
const toasts = signal<ToastT[]>([]);
let seq = 0;
export function toast(text: string, undo?: () => void, label = '復原') {
  const id = ++seq;
  // 一次只留最新一則：舊的「復原」如果還在，會把後來的改動一起蓋掉
  toasts.set([{ id, text, undo, label }]);
  setTimeout(() => toasts.set((l) => l.filter((t) => t.id !== id)), undo ? 8000 : 2600);
}
export function Toasts() {
  const list = toasts.use();
  const top = layers.use();
  // 視窗開著時，外面的東西都按不到。通知要放進最上層的視窗裡，「復原」才有用
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div className="toast" key={t.id}>
          <span>{t.text}</span>
          {t.undo && (
            <button
              onClick={() => {
                t.undo?.();
                toasts.set((l) => l.filter((x) => x.id !== t.id));
              }}
            >
              {t.label}
            </button>
          )}
        </div>
      ))}
    </div>,
    top[top.length - 1] ?? document.body
  );
}

interface Ask {
  title: string;
  body?: ReactNode;
  ok: string;
  danger?: boolean;
  done: (v: boolean) => void;
}
const ask = signal<Ask | null>(null);
export const confirm = (o: Omit<Ask, 'done'>) => new Promise<boolean>((done) => ask.set({ ...o, done }));
export function ConfirmHost() {
  const a = ask.use();
  if (!a) return null;
  const end = (v: boolean) => {
    ask.set(null);
    a.done(v);
  };
  return (
    <Sheet
      title={a.title}
      onClose={() => end(false)}
      footer={
        <div className="end">
          <button className="btn" data-first onClick={() => end(false)}>
            取消
          </button>
          <button className={cx('btn primary', a.danger && 'danger')} onClick={() => end(true)}>
            {a.ok}
          </button>
        </div>
      }
    >
      <div style={{ color: 'var(--ink-2)' }}>{a.body}</div>
    </Sheet>
  );
}

/* ── 小元件 ── */
export function Seg<T extends string | number>(p: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string; full?: boolean }) {
  return (
    <div className={cx('seg', p.full && 'full')} role="group" aria-label={p.label}>
      {p.options.map((o) => (
        <button key={String(o.v)} type="button" aria-pressed={o.v === p.value} onClick={() => p.onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const Cat = ({ name, children }: { name: string; children?: ReactNode }) => (
  <span className="cat" style={{ '--c': colorOf(name) } as CSSProperties}>
    <i />
    {children ?? name}
  </span>
);

/** 金額：隱私模式會遮住 */
export function Amt({ v, signed, tone, tbl }: { v: number; signed?: boolean; tone?: boolean; tbl?: boolean }) {
  const mask = useMask();
  const zero = Math.abs(v) < (tbl ? 500 : 0.5);
  const s = (zero ? '' : v < 0 ? '−' : signed && v > 0 ? '+' : '') + (tbl ? wanT : wan)(Math.abs(v));
  return <span className={cx('nb', tone && (v > 0 ? 'up' : v < 0 ? 'down' : ''))}>{mask(s)}</span>;
}
/** 機率：不寫 0% 或 100%，試算沒有那麼篤定 */
export const chanceText = (v: number) => (v < 1 ? '不到 1%' : v > 99 ? '99% 以上' : `${Math.round(v)}%`);

/** 配置尺：色條＝目前、黑刻度＝目標、紅刻度＝上限、斜紋＝超過的部分 */
export function Ruler({ pct, target, cap, max, category, label }: { pct: number; target: number; cap?: number; max: number; category: string; label: string }) {
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  const limit = cap ?? target;
  const solid = limit > 0 ? Math.min(pct, limit) : pct;
  const over = limit > 0 ? Math.max(0, pct - limit) : 0;
  return (
    <div className="ruler" role="img" aria-label={label} style={{ '--c': colorOf(category) } as CSSProperties}>
      <span className="fill" style={{ width: x(solid), borderRadius: over > 0.01 ? '2px 0 0 2px' : undefined }} />
      {over > 0.01 && <span className="over" style={{ left: x(solid), width: x(over) }} />}
      {cap !== undefined && <span className="cap" style={{ left: x(cap) }} />}
      {target > 0 && <span className="goal" style={{ left: x(target) }} />}
    </div>
  );
}

/* ── 表單 ── */
type InProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>;
export function Field(p: { label: ReactNode; hint?: ReactNode; bad?: boolean; children: (id: string, hintId: string) => ReactNode; reserve?: boolean }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{p.label}</label>
      {p.children(id, `${id}h`)}
      {(p.hint || p.reserve) && (
        <span id={`${id}h`} className={cx('hint', p.bad && 'bad')}>
          {p.hint}
        </span>
      )}
    </div>
  );
}

/** 金額欄位。可以打 12.5萬、20000-3500、+30000；下方即時顯示換算結果 */
export function AmountField({ label, value, onChange, unit = 'NT$', base = 0, hint, note, big, first, optional, min = 0, echo, parse, ...rest }: {
  label: ReactNode; value: string; onChange: (raw: string, n: number | null) => void; unit?: string; base?: number; hint?: ReactNode; big?: boolean; first?: boolean; optional?: boolean; min?: number;
  /** 有輸入時也一直顯示的說明 */
  note?: string;
  /** 自訂換算提示，例如美元欄位顯示約多少台幣 */
  echo?: (n: number) => ReactNode;
  /** 不是金額的欄位（股數）用自己的解析 */
  parse?: (raw: string, base: number) => number | null;
} & InProps) {
  // 隱私模式：點進去才看得到數字
  const privacy = useContext(PrivacyCtx);
  const [open, setOpen] = useState(false);
  const hide = privacy && !open && value !== '';
  const read = parse ?? parseAmount;
  const n = value.trim() === '' ? null : read(value, base);
  const bad = value.trim() !== '' && (n === null || n < min);
  const plain = /^[\d,]*\.?\d*$/.test(value.trim());
  const show = bad ? (n === null ? '看不懂這個數字' : min > 0 ? '要大於 0' : '不能是負數') : parse && n !== null ? (echo ? echo(n) : hint) : n !== null && !plain ? `= ${native(n, unit === 'US$' ? 'USD' : 'TWD')}` : n !== null && n > 0 && echo ? echo(n) : n !== null && Math.abs(n) >= 10000 ? wan(n) : hint;
  return (
    <Field label={label} hint={hide ? hint : note && show && show !== note && !bad ? <>{show}　{note}</> : show || note} bad={bad} reserve>
      {(id, h) => (
        <div className="affix">
          <span>{unit}</span>
          <input
            {...rest}
            id={id}
            className={cx('in', big && 'big-in')}
            inputMode="decimal"
            autoComplete="off"
            aria-describedby={h}
            aria-invalid={bad}
            aria-required={!optional}
            data-first={first ? '' : undefined}
            value={hide ? '•••••' : value}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(e) => onChange(e.target.value, e.target.value.trim() === '' ? null : read(e.target.value, base))}
          />
        </div>
      )}
    </Field>
  );
}

export function Slider(p: { label: ReactNode; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="slider">
      <div className="t">
        <label htmlFor={id}>{p.label}</label>
        <output htmlFor={id}>{p.format(p.value)}</output>
      </div>
      <input
        id={id}
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        aria-valuetext={p.format(p.value)}
        style={{ '--p': `${((p.value - p.min) / (p.max - p.min)) * 100}%` } as CSSProperties}
        onChange={(e) => p.onChange(Number(e.target.value))}
      />
      {p.hint && <span className="note">{p.hint}</span>}
    </div>
  );
}

/** 表格裡直接改的數字格：離開欄位才存，Esc 取消，Enter／↓ 跳下一格 */
export function CellInput({ value, base, format, onCommit, label, width, max }: { value: string; base: number; format?: ReactNode; onCommit: (n: number) => void; label: string; width?: number; max?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const n = draft === null ? null : parseAmount(draft, base);
  const bad = draft !== null && draft.trim() !== '' && (n === null || n < 0 || (max !== undefined && n > max));
  const cancel = useRef(false);
  const el = useRef<HTMLInputElement>(null);
  const editing = draft !== null;
  // 進入編輯的同一瞬間就全選，馬上打字也不會漏字
  useLayoutEffect(() => {
    if (editing) el.current?.select();
  }, [editing]);
  return (
    <span className="money" style={{ width, display: 'block' }}>
      {format && <span>{format}</span>}
      <input
        ref={el}
        className={cx('cell', bad && 'bad')}
        onMouseDown={(e) => {
          // 瀏覽器預設會把游標插在點的位置，取消全選；第一下點擊改由我們聚焦
          if (document.activeElement === e.currentTarget) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        inputMode="decimal"
        autoComplete="off"
        data-cell={label.split('｜')[1] ?? ''}
        aria-label={label.split('｜')[0]}
        aria-invalid={bad}
        value={draft ?? value}
        onFocus={() => {
          cancel.current = false;
          setDraft(value.replace(/,/g, ''));
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (!cancel.current && n !== null && !bad && n !== base) onCommit(n);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            cancel.current = true;
            e.currentTarget.blur();
          }
          if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const kind = e.currentTarget.dataset.cell;
            const all = [...document.querySelectorAll<HTMLInputElement>(`input[data-cell="${kind}"]`)];
            const next = all[all.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1)];
            if (next) next.focus();
            else e.currentTarget.blur();
          }
        }}
      />
    </span>
  );
}

export function Check(p: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} />
      <span>
        {p.children}
        {p.hint && <span className="note" style={{ display: 'block' }}>{p.hint}</span>}
      </span>
    </label>
  );
}
