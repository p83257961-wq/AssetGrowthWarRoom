import { useEffect, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { unwrap } from '../data/format';
import { finePointer, Zh } from './bits';
import { useMask } from './prefs';
import { layers, signal } from './signal';

/* 通知：畫面下方那一則，和唸給螢幕閱讀器聽的 */

/** 只唸給螢幕閱讀器聽、畫面上本來就看得到的變化（調了順序、抓到匯率） */
const spoken = signal('');
let hush: ReturnType<typeof setTimeout> | undefined;
export const tell = (text: string) => {
  spoken.set(text);
  // 唸完就清掉，不然之後每打開一張視窗都會再唸到
  clearTimeout(hush);
  hush = setTimeout(() => spoken.set(''), 4000);
};

interface ToastT {
  id: number;
  at: number;
  /** 金額用 secret() 包起來，隱藏金額時才遮得掉 */
  text: string;
  undo?: () => void;
  label: string;
}
const toasts = signal<ToastT[]>([]);
let seq = 0;
/** 現在連不上雲端。存東西的通知要多說一句，不然會以為別台也看得到 */
const away = { on: false };
export const setAway = (on: boolean) => void (away.on = on);
export function toast(said: string, undo?: (() => void) | null, label = '復原') {
  const text = away.on && undo && label === '復原' ? `${said}。先存在這台，連上網會自動同步` : said;
  // 一次只留最新一則：舊的「復原」如果還在，會把後來的改動一起蓋掉
  spoken.set('');
  toasts.set([{ id: ++seq, at: Date.now(), text, undo: undo ?? undefined, label }]);
}
/** 開了新視窗：舊的通知不要蓋住它的內容；跟著這個視窗一起出現的留著 */
export const dropOld = () => toasts.set((l) => (l.some((t) => Date.now() - t.at > 600) ? [] : l));
/** 游標在格子裡、但還沒打過字：這時按 Ctrl+Z 是要復原剛才那件事，不是復原打的字 */
let typedHere = false;
document.addEventListener('focusin', () => (typedHere = false));
document.addEventListener('input', () => (typedHere = true));
const press = (t: ToastT) => {
  toasts.set([]);
  try {
    t.undo?.();
    if (t.label === '復原') toast('已復原');
  } catch (e) {
    // 沒復原成功要說，不能像沒按到
    toast('復原不了，資料維持現在的樣子');
    console.error(e);
  }
};
/** 給螢幕閱讀器唸的。這兩塊一直都在，內容變了才會唸；視窗裡和外面各要有一份。
    通知和小變化分開放：通知還在畫面上時，調了順序、抓到匯率也唸得到 */
export function Say() {
  const list = toasts.use();
  const quiet = spoken.use();
  const mask = useMask();
  return (
    <>
      <div className="sr" role="status" aria-live="polite">
        {list[0]
          ? `${unwrap(list[0].text, mask)}${list[0].undo ? (list[0].label === '復原' && finePointer() ? '。按 Ctrl 加 Z 可以復原' : `。可以按「${list[0].label}」`) : ''}`
          : ''}
      </div>
      <div className="sr" role="status" aria-live="polite">
        {unwrap(quiet, mask)}
      </div>
    </>
  );
}
/** 手機上可以把通知撥掉：往旁邊或往下滑一段就收起來 */
const swipe = {
  onTouchStart: (e: TouchEvent<HTMLElement>) => {
    const t = e.touches[0];
    e.currentTarget.dataset.from = `${t.clientX},${t.clientY}`;
  },
  onTouchMove: (e: TouchEvent<HTMLElement>) => {
    const [x, y] = (e.currentTarget.dataset.from ?? '0,0').split(',').map(Number);
    const [dx, dy] = [e.touches[0].clientX - x, Math.max(0, e.touches[0].clientY - y)];
    e.currentTarget.style.translate = `${dx}px ${dy}px`;
    e.currentTarget.dataset.far = Math.abs(dx) > 70 || dy > 40 ? '1' : '';
  },
  onTouchEnd: (e: TouchEvent<HTMLElement>) => {
    if (e.currentTarget.dataset.far) return toasts.set([]);
    e.currentTarget.style.translate = '';
  },
};
export function Toasts() {
  const list = toasts.use();
  const mask = useMask();
  const top = layers.use();
  const [hold, setHold] = useState(false);
  const t = list[0];
  const host = top[top.length - 1] ?? document.body;
  // 換了一則、或跟著視窗搬家時，舊的「指著」就不算了：東西被移走，瀏覽器不會再通知離開
  useEffect(() => setHold(false), [t, host]);
  useEffect(() => {
    if (!t || hold) return;
    // 有東西可以按的至少留十秒，字多的再久一點；指著時先不收
    const id = setTimeout(() => toasts.set([]), (t.undo ? 10000 : 2400) + t.text.length * 80);
    return () => clearTimeout(id);
  }, [t, hold]);
  // Ctrl+Z 等於按「復原」。正在打字的時候，那是在復原剛打的字
  useEffect(() => {
    if (!t?.undo || t.label !== '復原') return;
    const key = (e: globalThis.KeyboardEvent) => {
      const el = document.activeElement;
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.shiftKey ||
        e.key.toLowerCase() !== 'z' ||
        (typedHere &&
          (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
          el.type !== 'checkbox' &&
          el.type !== 'range')
      )
        return;
      e.preventDefault();
      press(t);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [t]);
  // 視窗開著時，外面的東西都按不到。通知要放進最上層的視窗裡，「復原」才有用
  return createPortal(
    <div
      className="toasts"
      role="region"
      aria-label="通知"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHold(true)}
      onPointerLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
    >
      {t && (
        <div className="toast" key={t.id} {...swipe}>
          <span>
            <Zh>{unwrap(t.text, mask)}</Zh>
          </span>
          {t.undo && (
            <button
              title={t.label === '復原' && finePointer() ? 'Ctrl+Z' : undefined}
              onClick={() => {
                setHold(false);
                press(t);
              }}
            >
              {t.label}
            </button>
          )}
        </div>
      )}
    </div>,
    host
  );
}
