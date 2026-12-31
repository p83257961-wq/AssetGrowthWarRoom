import {
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Minus, Plus } from 'lucide-react';
import { axisWan, digits, farOff, native, parseAmount } from '../data/format';
import { cx, finePointer, Unit, Zh } from './bits';
import { PrivacyCtx } from './prefs';
import { toast } from './toast';

/* ── 表單 ── */
type InProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>;
export function Field(p: {
  label: ReactNode;
  hint?: ReactNode;
  bad?: boolean;
  /** 沒錯，但值得再看一眼 */ far?: boolean;
  children: (id: string, hintId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{p.label}</label>
      {p.children(id, `${id}h`)}
      {p.hint && (
        <span id={`${id}h`} className={cx('hint', p.bad ? 'bad' : p.far && 'far')}>
          <Zh>{p.hint}</Zh>
        </span>
      )}
    </div>
  );
}

/** 金額欄位。可以打 12.5萬、20000-3500、+30000；下方即時顯示換算結果 */
export function AmountField({
  label,
  value,
  onChange,
  unit = 'NT$',
  base = 0,
  hint,
  big,
  first,
  optional,
  min = 0,
  echo,
  parse,
  invalid = false,
  was,
  tail,
  ...rest
}: {
  label: ReactNode;
  value: string;
  onChange: (raw: string, n: number | null) => void;
  unit?: string;
  base?: number;
  hint?: ReactNode;
  big?: boolean;
  first?: boolean;
  optional?: boolean;
  min?: number;
  /** 自訂換算提示，例如美元欄位顯示約多少台幣 */
  echo?: (n: number) => ReactNode;
  /** 按下儲存後才發現沒填 */
  invalid?: boolean;
  /** 不是金額的欄位（股數）用自己的解析 */
  parse?: (raw: string, base: number) => number | null;
  /** 原本存的數字：差太多時提醒一聲 */
  was?: number;
  /** 單位放右邊（股、單位） */
  tail?: boolean;
} & InProps) {
  const privacy = useContext(PrivacyCtx);
  const el = useRef<HTMLInputElement>(null);
  const [on, setOn] = useState(false);
  // 隱私模式：自己點進去或開始打字才看得到數字；打開視窗時自動對焦不算
  const [peek, setPeek] = useState(false);
  const hide = privacy && !peek && value !== '';
  const read = parse ?? parseAmount;
  const n = value.trim() === '' ? null : read(value, base);
  // 只打了一個加號或減號：數字還沒打，不算錯
  const lone = /^[+\-−＋－]$/.test(value.trim());
  const wrong = value.trim() !== '' && !lone && (n === null || n < min);
  const bad = invalid || wrong;
  const plain = /^[\d,]*\.?\d*$/.test(value.trim());
  const far = !wrong && farOff(n, was);
  const show = wrong
    ? n === null
      ? parse
        ? '看不懂，寫法像 10、3.5、+10'
        : '看不懂，寫法像 6 萬、60000、+5000'
      : min > 0
        ? '要大於 0'
        : value.trim().startsWith('-') && base > 0
          ? '不夠扣'
          : '不能是負數'
    : far
      ? `和原本的 ${parse ? digits(was as number, 4) : native(was as number, unit === 'US$' ? 'USD' : 'TWD')} 差很多，看看有沒有多打或少打一位`
      : parse && n !== null
        ? echo
          ? echo(n)
          : hint
        : n !== null && !plain
          ? `＝ ${native(n, unit === 'US$' ? 'USD' : 'TWD')}`
          : n !== null && n > 0 && echo
            ? echo(n)
            : n !== null && Math.abs(n) >= 10000
              ? axisWan(n)
              : hint;
  // 點進去就整個選起來，直接打新的數字。逗號要先拿掉再選，不然選取會跑掉；手機放開手指時會把游標移到點的位置，晚一點再選一次
  useLayoutEffect(() => {
    if (!on) return;
    el.current?.select();
    if (finePointer()) return;
    const id = setTimeout(() => el.current?.select(), 40);
    return () => clearTimeout(id);
  }, [on]);
  return (
    <Field label={label} hint={hide ? hint : show} bad={bad} far={far}>
      {(id, h) => (
        <div className={cx('affix', tail && 'end', tail && unit.length > 1 && 'wide')}>
          <span>{unit}</span>
          <input
            {...rest}
            ref={el}
            id={id}
            className={cx('in', big && 'big-in')}
            inputMode="decimal"
            data-sum=""
            autoComplete="off"
            aria-describedby={h}
            aria-invalid={bad}
            aria-required={optional ? undefined : true}
            data-first={first ? '' : undefined}
            // 離開欄位就補上逗號，位數才看得清楚
            value={hide ? '•••••' : on ? value : commas(value)}
            onPointerDown={() => setPeek(true)}
            onMouseDown={(e) => {
              if (document.activeElement === e.currentTarget || !finePointer()) return;
              e.preventDefault();
              e.currentTarget.focus();
            }}
            onKeyDown={() => setPeek(true)}
            onFocus={() => setOn(true)}
            onBlur={() => {
              setOn(false);
              setPeek(false);
            }}
            onChange={(e) => onChange(e.target.value, e.target.value.trim() === '' ? null : read(e.target.value, base))}
          />
        </div>
      )}
    </Field>
  );
}
const commas = (s: string) =>
  /^\d{4,}(\.\d*)?$/.test(s.trim()) ? s.trim().replace(/^\d+/, (x) => x.replace(/\B(?=(\d{3})+$)/g, ',')) : s;

export function Slider(p: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  hint?: ReactNode;
}) {
  const id = useId();
  const was = useRef(p.value);
  const put = (v: number) => p.onChange(Math.min(p.max, Math.max(p.min, Number(v.toFixed(4)))));
  return (
    <div className="slider">
      <div className="t">
        <label htmlFor={id}>{p.label}</label>
        {p.hint && <span className="note">{p.hint}</span>}
        <output htmlFor={id} aria-live="off">
          <Unit>{p.format(p.value)}</Unit>
        </output>
      </div>
      <div className="rail">
        <button
          type="button"
          onClick={() => put(p.value - p.step)}
          aria-disabled={p.value <= p.min}
          aria-label={`${p.label}少一點`}
        >
          <Minus size="1rem" />
        </button>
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
          onPointerDown={() => (was.current = p.value)}
          // 手指其實是要捲頁面：瀏覽器會取消這次拖曳，把值放回去
          onPointerCancel={() => p.onChange(was.current)}
        />
        <button
          type="button"
          onClick={() => put(p.value + p.step)}
          aria-disabled={p.value >= p.max}
          aria-label={`${p.label}多一點`}
        >
          <Plus size="1rem" />
        </button>
      </div>
    </div>
  );
}

/** 表格裡直接改的數字格：離開欄位才存，Esc 取消，Enter／↓ 跳下一格 */
export function CellInput({
  value,
  base,
  format,
  unit,
  onCommit,
  label,
  max,
}: {
  value: string;
  base: number;
  format?: ReactNode;
  /** 寫在數字後面的單位 */ unit?: string;
  onCommit: (n: number) => void;
  label: string;
  max?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // 只點一下沒打字，離開時什麼都不送：這段時間別台裝置可能已經改過這個數字
  const typed = useRef(false);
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
    <span className="money">
      {format && <span>{format}</span>}
      {unit && <span className="tail">{unit}</span>}
      <input
        ref={el}
        className={cx('cell', bad && 'bad', unit && 'unit')}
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
          typed.current = false;
          setDraft(value.replace(/,/g, ''));
        }}
        onChange={(e) => {
          typed.current = true;
          setDraft(e.target.value);
        }}
        onBlur={() => {
          if (typed.current && !cancel.current) {
            if (n !== null && !bad && n !== base) onCommit(n);
            // 不能默默改回去，要說沒有存
            else if (bad || draft?.trim() === '')
              toast(
                draft?.trim() === ''
                  ? `${label.split('｜')[0]}沒有填，維持 ${value}`
                  : n !== null && max !== undefined && n > max
                    ? `${label.split('｜')[0]}最多 ${max}，沒有改`
                    : `「${draft?.trim()}」看不懂，沒有改。寫法像 ${max === undefined ? '12.5 萬、30000' : '12、7.5'}`
              );
          }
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
  const id = useId();
  return (
    <label className="check">
      <input
        type="checkbox"
        aria-labelledby={`${id}l`}
        aria-describedby={p.hint ? `${id}h` : undefined}
        checked={p.checked}
        onChange={(e) => p.onChange(e.target.checked)}
      />
      <span>
        <span id={`${id}l`}>{p.children}</span>
        {p.hint && (
          <span className="note blk" id={`${id}h`}>
            <Zh>{p.hint}</Zh>
          </span>
        )}
      </span>
    </label>
  );
}
