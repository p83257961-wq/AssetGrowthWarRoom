import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { cx, finePointer, glide, Zh } from './bits';
import { layers, signal } from './signal';
import { dropOld, Say } from './toast';

/* 視窗：開關、疊在一起的順序、手機鍵盤和上一頁、焦點，還有「確定嗎」 */

/** 手機鍵盤蓋住多高，視窗要讓出來，按鈕才看得到 */
const typing = signal(false);
export const useTyping = () => typing.use();
if (typeof visualViewport !== 'undefined' && visualViewport) {
  const vv = visualViewport;
  const root = document.documentElement;
  // Android 的鍵盤會把整個網頁擠矮，蓋住的高度永遠是 0：和沒有鍵盤時最高的樣子比，才知道它出來了
  const tall = { w: 0, h: 0 };
  // 視窗被擠矮之後，正在填的那一格要留在看得到的地方
  const show = () => {
    const e = document.activeElement;
    if (!typing.get() || !e?.matches('dialog :is(input, textarea, select)')) return;
    // 只剩一小條時，連欄位的名稱一起捲進來，才知道在填什麼
    const box = root.hasAttribute('data-short') ? e.closest('.field') : null;
    (box ?? e.closest('.affix') ?? e).scrollIntoView({ block: 'center' });
  };
  let was = 0;
  const fit = () => {
    if (tall.w !== innerWidth) Object.assign(tall, { w: innerWidth, h: 0 });
    tall.h = Math.max(tall.h, innerHeight);
    const kb = innerHeight - vv.height - vv.offsetTop;
    const up = vv.scale < 1.05 && !finePointer() && (kb > 90 || tall.h - innerHeight > 150);
    root.style.setProperty('--kb', kb > 90 && up ? `${Math.round(kb)}px` : '0px');
    root.toggleAttribute('data-typing', up);
    // 橫放手機、小手機、字放很大的人，打字時只剩一小條：標題和按鈕也要讓位
    root.toggleAttribute('data-short', up && vv.height < 21.25 * parseFloat(getComputedStyle(root).fontSize));
    if (typing.get() !== up) typing.set(up);
    if (up && Math.abs(vv.height - was) > 40) setTimeout(show, 60);
    was = up ? vv.height : 0;
  };
  fit();
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

/* 手機往回滑、瀏覽器的上一頁：先關掉最上面的視窗，不是離開網站。
   視窗開著時，歷史紀錄最上面多墊一頁；關掉就拿掉 */
const leaves = new Map<HTMLElement, () => void>();
const pad = { on: false, skip: false };
const push = () => {
  try {
    history.pushState({ sheet: 1 }, '');
  } catch {
    /* 內嵌預覽不能改歷史紀錄 */
  }
};
function padHistory() {
  const open = layers.get().length > 0;
  if (open === pad.on) return;
  pad.on = open;
  if (open) return push();
  if (!history.state?.sheet) return;
  pad.skip = true;
  history.back();
}
addEventListener('popstate', () => {
  if (pad.skip) {
    pad.skip = false;
    // 剛關掉又馬上打開下一個：墊的那頁被一起拿掉了，補回來
    if (pad.on) push();
    return;
  }
  if (!pad.on) return;
  pad.on = false;
  leaves.get(layers.get()[layers.get().length - 1])?.();
  setTimeout(padHistory);
});

/* 按掉一件事、刪掉一列之後，焦點不要掉回整頁開頭：移到同一組裡接下來的那顆按鈕 */
const FOCUS = 'button:not(:disabled), a[href], input:not(:disabled), select, textarea, [tabindex="0"]';
let trail: { box: Element; at: number }[] = [];
let held: HTMLElement | null = null;
export function keepFocus() {
  const inside = (box: Element) => [...box.querySelectorAll<HTMLElement>(FOCUS)];
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    held = el;
    trail = [];
    for (let box = el.parentElement; box && trail.length < 7 && box !== document.body; box = box.parentElement)
      trail.push({ box, at: inside(box).indexOf(el) });
  });
  new MutationObserver(() => {
    if (!trail.length || document.activeElement !== document.body) return;
    // 東西還在，是使用者自己離開的（按了「完成」、點空白處）：不要把他拉回來
    if (held?.isConnected && held.matches(FOCUS)) return;
    const home = trail.find((t) => t.box.isConnected && inside(t.box).length);
    trail = [];
    if (!home) return;
    const list = inside(home.box);
    list[Math.min(Math.max(0, home.at), list.length - 1)].focus({ preventScroll: true });
  }).observe(document.body, { childList: true, subtree: true });
}

/* 手機上從標題列往下拉就關掉，和系統的視窗一樣。拉一點點放手會彈回去 */
const pull = {
  onTouchStart: (e: TouchEvent<HTMLElement>) => {
    const d = e.currentTarget.closest('dialog') as HTMLElement;
    const box = d.getBoundingClientRect();
    // 貼在螢幕底部、滿版寬的才是從下面拉上來的
    const from = box.width >= innerWidth - 1 && e.touches.length === 1 ? e.touches[0].clientY : NaN;
    d.dataset.pull = String(from);
  },
  onTouchMove: (e: TouchEvent<HTMLElement>) => {
    const d = e.currentTarget.closest('dialog') as HTMLElement;
    const y = e.touches[0].clientY - Number(d.dataset.pull);
    if (y > 0) d.style.translate = `0 ${y}px`;
  },
  onTouchEnd: (e: TouchEvent<HTMLElement>) => {
    const d = e.currentTarget.closest('dialog') as HTMLElement;
    const y = parseFloat(d.style.translate.split(' ')[1] ?? '') || 0;
    d.style.translate = '';
    if (y > 90) leaves.get(d)?.();
  },
};

/* 從一張視窗又打開一張（記一筆 → 買了新的一檔）：上面那張存好了，下面沒有打到一半的東西就一起關，不用再關一次 */
/** 這張視窗是第幾層開的，見 App 的 useSheets */
export const Depth = createContext(0);
const drafts = new Map<number, Set<() => boolean>>();
/** 那一層有沒有打了還沒存的東西，或正等著上面那張補好資料 */
export const halfDone = (depth: number) => [...(drafts.get(depth) ?? [])].some((f) => f());
const quitting = { on: false };
/** 現在正在關的這一張，是按了關閉、取消、上一頁，不是存好了 */
export const wasQuit = () => quitting.on;

/* ── 視窗：用原生 dialog，焦點鎖定、Esc、螢幕閱讀器都由瀏覽器處理 ── */
export function Sheet(p: {
  title: string;
  desc?: ReactNode;
  size?: 'md' | 'lg' | 'full';
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  head?: ReactNode;
  /** 固定在按鈕上方，不跟著捲動。錯誤、警告、要問的事都放這裡，才不會在畫面外 */
  pinned?: ReactNode;
  /** 有打了還沒存的東西：關掉之前先問 */
  dirty?: boolean;
  /** 從這裡又打開一張去補資料：那張存好之後要回到這裡，不要一起關 */
  keep?: boolean;
  /** 要使用者馬上回答的 */
  alert?: boolean;
  /** 停手之後唸給螢幕閱讀器聽的一句話。內容一直在變的（正在打的金額）不能每個字都唸 */
  say?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const down = useRef<EventTarget | null>(null);
  const id = useId();
  const depth = useContext(Depth);
  const leave = async () => {
    if (p.dirty && !(await confirm(GIVE_UP))) return;
    quitting.on = true;
    p.onClose();
    quitting.on = false;
  };
  const quit = useRef(leave);
  quit.current = leave;
  const draft = useRef(false);
  draft.current = !!p.dirty || !!p.keep;
  useEffect(() => {
    const has = () => draft.current;
    const mine = drafts.get(depth) ?? new Set();
    drafts.set(depth, mine.add(has));
    return () => void mine.delete(has);
  }, [depth]);
  useLayoutEffect(() => {
    const d = ref.current as HTMLDialogElement;
    const opener = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    layers.set((l) => [...l, d]);
    leaves.set(d, () => void quit.current());
    setTimeout(padHistory);
    dropOld();
    // 連按好幾次 Esc，瀏覽器會不等我們同意就關掉：打開回來再問一次。上面還疊著別的視窗時，要照原本的順序疊回去
    const shut = () => {
      if (d.open) return;
      const above = layers.get().slice(layers.get().indexOf(d) + 1) as HTMLDialogElement[];
      d.showModal();
      above.forEach((u) => {
        u.close();
        u.showModal();
      });
      if (!above.length) void quit.current();
    };
    d.addEventListener('close', shut);
    // 桌機直接把游標放進第一個輸入欄；手機不自動彈鍵盤
    const first = d.querySelector<HTMLElement>('[data-first]');
    const whole = getComputedStyle(d.querySelector('.sheet-in') as Element).overflowY === 'auto';
    // 字放很大時是整張一起捲：不要因為焦點就把標題捲出去
    if (first && finePointer()) first.focus({ preventScroll: whole });
    else {
      d.querySelector<HTMLElement>('.sheet-b')?.focus({ preventScroll: true });
      if (first?.tagName === 'INPUT' && !whole) first.scrollIntoView({ block: 'nearest' });
    }
    // 內容裡沒有東西可以停的，讓鍵盤停在內容上，才捲得動
    const body = d.querySelector<HTMLElement>('.sheet-b');
    if (body && !body.querySelector(FOCUS)) body.tabIndex = 0;
    // 視窗裡捲不動的時候，滾輪不要去捲後面那一頁
    const hold = (e: WheelEvent) => {
      const moves = (s: string) => {
        const box = (e.target as Element).closest<HTMLElement>(s);
        return box && box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY);
      };
      if (!['textarea', '.sheet-b', '.sheet-in'].some(moves)) e.preventDefault();
    };
    d.addEventListener('wheel', hold, { passive: false });
    return () => {
      d.removeEventListener('close', shut);
      layers.set((l) => l.filter((x) => x !== d));
      leaves.delete(d);
      setTimeout(padHistory);
      d.close();
      // 回到剛才按的那個按鈕；它不在了（例如那一列被刪掉）就回到頁面開頭
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
    };
  }, []);
  /* 上面又疊了一張：這張先藏起來，關掉上面那張就回到原本的位置。「確定嗎」只是問一句，不用藏 */
  const all = layers.use();
  const at = ref.current ? all.indexOf(ref.current) : -1;
  const big = (d: HTMLElement) => d.getAttribute('role') !== 'alertdialog';
  return (
    <dialog
      ref={ref}
      data-under={(at >= 0 && all.slice(at + 1).some(big)) || undefined}
      data-over={(!p.alert && at > 0) || undefined}
      className={cx('sheet', p.size === 'lg' && 'lg', p.size === 'full' && 'lg full')}
      role={p.alert ? 'alertdialog' : undefined}
      aria-labelledby={id}
      aria-describedby={p.alert ? `${id}b` : p.desc ? `${id}d` : undefined}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        void leave();
      }}
      onKeyDown={(e) => {
        // 哪一張表單都一樣：Ctrl+Enter 就是按主要的那顆按鈕
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || layers.get()[layers.get().length - 1] !== ref.current)
          return;
        e.preventDefault();
        ref.current?.querySelector<HTMLButtonElement>('.sheet-f [data-save], .sheet-f .btn.primary')?.click();
      }}
      onPointerDown={(e) => (down.current = e.target)}
      onClick={(e) => {
        // 按下和放開都在遮罩上才算點背景，拖曳選字滑出去不會誤關
        if (e.target === ref.current && down.current === ref.current) void leave();
      }}
    >
      <div className="sheet-in">
        <div className="sheet-h" {...pull}>
          <div className="grow">
            <h2 id={id}>{p.title}</h2>
            {p.desc && (
              <p className="note" id={`${id}d`}>
                <Zh>{p.desc}</Zh>
              </p>
            )}
          </div>
          {p.head}
          <button className="icon" onClick={() => void leave()} aria-label="關閉">
            <X size="1.25rem" />
          </button>
        </div>
        <div
          className="sheet-b"
          id={`${id}b`}
          tabIndex={-1}
          onScroll={(e) => e.currentTarget.toggleAttribute('data-up', e.currentTarget.scrollTop > 2)}
        >
          {p.children}
        </div>
        <i className="sheet-e" aria-hidden="true" />
        <div className="sheet-p" tabIndex={-1}>
          {p.pinned}
        </div>
        <Later text={p.say} />
        {p.footer && <footer className="sheet-f">{p.footer}</footer>}
      </div>
      <NumKeys />
      <Say />
    </dialog>
  );
}
/** 停手一下才更新的文字，只給螢幕閱讀器 */
export function Later({ text = '' }: { text?: string }) {
  const [now, setNow] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setNow(text), 900);
    return () => clearTimeout(id);
  }, [text]);
  return (
    <div className="sr" aria-live="polite">
      {now}
    </div>
  );
}
/** 哪裡填錯：固定在按鈕上方，並把游標移到第一個有問題的欄位 */
export function Problem({ list, tick }: { list: string[]; tick: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const some = list.length > 0;
  useEffect(() => {
    if (!tick || !some) return;
    const bad = ref.current?.closest('dialog')?.querySelector<HTMLElement>('.sheet-b [aria-invalid="true"]');
    bad?.scrollIntoView({ block: 'center', behavior: glide() });
    if (finePointer()) bad?.focus({ preventScroll: true });
  }, [tick, some]);
  return tick && list.length ? (
    <div className="warnbox act" role="alert" ref={ref}>
      {list.join('；')}
    </div>
  ) : null;
}

/** 手機的數字鍵盤沒有加、減和萬，補一排在鍵盤上方 */
export function NumKeys() {
  const ref = useRef<HTMLDivElement>(null);
  const [to, setTo] = useState<HTMLInputElement | null>(null);
  useEffect(() => {
    if (finePointer()) return;
    const home = ref.current?.closest('dialog') ?? null;
    let late: ReturnType<typeof setTimeout> | undefined;
    const on = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (!(el instanceof HTMLInputElement) || el.dataset.sum === undefined || el.closest('dialog') !== home) return;
      clearTimeout(late);
      setTo(el);
    };
    // 晚一點才收起來：正在按「儲存」的時候，按鈕不能先往下跑掉
    const off = () => void (late = setTimeout(() => setTo(null), 250));
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', off);
    return () => {
      clearTimeout(late);
      document.removeEventListener('focusin', on);
      document.removeEventListener('focusout', off);
    };
  }, []);
  const type = (c: string) => {
    if (!to) return;
    const at = to.selectionStart ?? to.value.length;
    const next = to.value.slice(0, at) + c + to.value.slice(to.selectionEnd ?? at);
    // React 只認原生的 setter 改出來的值
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(to, next);
    to.dispatchEvent(new Event('input', { bubbles: true }));
    to.setSelectionRange(at + 1, at + 1);
  };
  return (
    <div ref={ref} className="keys" hidden={!to} onPointerDown={(e) => e.preventDefault()}>
      {['+', '-', '萬'].map((c) => (
        <button
          key={c}
          type="button"
          tabIndex={-1}
          onClick={() => type(c)}
          aria-label={c === '+' ? '加' : c === '-' ? '減' : '萬'}
        >
          {c === '+' ? <Plus size="1.25rem" /> : c === '-' ? <Minus size="1.25rem" /> : c}
        </button>
      ))}
      <button type="button" tabIndex={-1} className="done" onClick={() => to?.blur()}>
        完成
      </button>
    </div>
  );
}

interface Ask {
  title: string;
  body?: ReactNode;
  ok: string;
  /** 不做的那顆按鈕寫什麼，要說清楚按下去會怎樣 */
  no?: string;
  danger?: boolean;
  /** 除了做和不做，還有另一種做法 */
  alt?: string;
  done: (v: boolean | 'alt') => void;
}
const ask = signal<Ask | null>(null);
export const confirm = (o: Omit<Ask, 'done' | 'alt'>) =>
  new Promise<boolean>((done) => ask.set({ ...o, done: (v) => done(v === true) }));
/** 兩種做法選一種。關掉就是都不做 */
export const choose = (o: Omit<Ask, 'done' | 'no'>) => new Promise<boolean | 'alt'>((done) => ask.set({ ...o, done }));
/** 填到一半要離開 */
export const GIVE_UP = { title: '放棄剛才填的內容？', ok: '放棄', no: '繼續填', danger: true };
export function ConfirmHost() {
  const a = ask.use();
  if (!a) return null;
  const end = (v: boolean | 'alt') => {
    ask.set(null);
    a.done(v);
  };
  return (
    <Sheet
      alert
      title={a.title}
      onClose={() => end(false)}
      footer={
        <div className="end">
          <button className="btn" data-first onClick={() => end(a.alt ? 'alt' : false)}>
            {a.alt ?? a.no ?? '取消'}
          </button>
          <button className={cx('btn primary', a.danger && 'danger')} onClick={() => end(true)}>
            {a.ok}
          </button>
        </div>
      }
    >
      {a.body && <div className="body">{a.body}</div>}
    </Sheet>
  );
}
