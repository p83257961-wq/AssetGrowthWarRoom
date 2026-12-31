import {
  lazy,
  Suspense,
  type ComponentProps,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ChartNoAxesCombined, Ellipsis, Eye, EyeOff, House, PencilLine, PieChart, Plus, Telescope } from 'lucide-react';
import { alloc, book, changeBook, connectCloud, growth, listen, retrySync, settle, syncStatus } from './books';
import { BOOK, BOOK_LABEL, DEMO, KEYS, OTHER_BOOK, OTHER_META, ls, type Book } from './config';
import { Ctx, type AppCtx, type SheetState, type Tab } from './ctx';
import { dayOf } from './data/format';
import { saveVersion } from './data/history';
import { buildModel, type Seen } from './data/model';
import { unsentIn } from './data/store';
import { backupJson } from './data/transfer';
import type { Clash } from './data/types';
import AssetSheet from './flows/AssetSheet';
import AutoSheet from './flows/AutoSheet';
import CountsSheet from './flows/CountsSheet';
import FlowsSheet from './flows/FlowsSheet';
import MonthSheet, { DaySheet } from './flows/MonthSheet';
import MoreSheet, { FULL_TEXT, SYNC_TEXT } from './flows/MoreSheet';
import { DcaSheet, OrderSheet } from './flows/Lists';
import PlannerSheet from './flows/Planner';
import QuickUpdate from './flows/QuickUpdate';
import RecordSheet from './flows/RecordSheet';
import { DividendSheet, FxSheet, GoalSheet } from './flows/SmallSheets';
import TargetsSheet from './flows/TargetsSheet';
import Home from './pages/Home';
import {
  ConfirmHost,
  Depth,
  Later,
  NumKeys,
  Say,
  Seg,
  Skeleton,
  Toasts,
  cx,
  halfDone,
  keepFocus,
  keepWhole,
  setAway,
  toast,
  wasQuit,
} from './ui/kit';
import { Blank, Mark } from './ui/mark';
import { PrivacyCtx, choseGain, noteCategories, setPrefs, usePrefs } from './ui/prefs';
import { useAutomation } from './useAutomation';

const Alloc = lazy(() => import('./pages/Alloc'));
const Perf = lazy(() => import('./pages/Perf'));
const Future = lazy(() => import('./pages/Future'));

const TABS: { k: Tab; label: string; icon: typeof House }[] = [
  { k: 'home', label: '總覽', icon: House },
  { k: 'alloc', label: '配置', icon: PieChart },
  { k: 'perf', label: '績效', icon: ChartNoAxesCombined },
  { k: 'future', label: '未來', icon: Telescope },
];
const tabFromUrl = (): Tab => {
  const h = location.hash.slice(1);
  return TABS.some((t) => t.k === h) ? (h as Tab) : 'home';
};

/** 之前哪一天、看到多少。同一天裡一直更新，隔天打開就和它比 */
interface Visits {
  last: Seen | null;
  now: Seen | null;
}
/** 開著的表單，一張疊一張。關掉最上面那張，就回到原本那張、原本的位置 */
interface Layer {
  id: number;
  s: SheetState;
}
let layerNo = 0;
function useSheets() {
  const [stack, setStack] = useState<Layer[]>([]);
  /** 已經開著的同一種就回到那一張（內容不同就換掉），不同的疊上去 */
  const open = useCallback(
    (s: SheetState | null) =>
      setStack((l) => {
        if (!s) return [];
        const i = l.findIndex((x) => x.s.k === s.k);
        // 沒有特別指定要看什麼，就回到開著的那張，填到一半的都還在
        if (i >= 0 && (Object.keys(s).length === 1 || JSON.stringify(l[i].s) === JSON.stringify(s)))
          return l.slice(0, i + 1);
        return [...(i < 0 ? l : l.slice(0, i)), { id: ++layerNo, s }];
      }),
    []
  );
  const close = useCallback((id: number) => {
    const saved = !wasQuit();
    setStack((l) => {
      let i = Math.max(
        0,
        l.findIndex((x) => x.id === id)
      );
      // 存好了：下面那幾張沒有打到一半的，就一起關
      while (saved && i > 0 && !halfDone(l[i - 1].id)) i--;
      return l.slice(0, i);
    });
  }, []);
  return { stack, open, close };
}

const visits = (): Visits => {
  const v = ls.json<Visits>(KEYS.seen);
  if (!v?.now) return { last: null, now: null };
  return v.now.day < dayOf(new Date()) ? { last: v.now, now: null } : v;
};

function useClock() {
  // 跨日、或從背景切回來時更新「今天」
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = () => setNow((o) => (new Date().toDateString() === o.toDateString() ? o : new Date()));
    const id = setInterval(t, 60000);
    document.addEventListener('visibilitychange', t);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', t);
    };
  }, []);
  return now;
}

/** 開機：示範模式放範例，不然就連雲端。回傳等了多久還沒連上 */
function useBoot(): boolean {
  const [waited, setWaited] = useState(false);
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (DEMO) {
      void import('./data/sample').then(({ sampleData }) => {
        const d = sampleData();
        growth.set(d.growth);
        alloc.set(d.alloc);
        growth.hydrated = alloc.hydrated = true;
        growth.status = alloc.status = 'demo';
        growth.set((s) => ({ prefs: { ...s.prefs } }));
        setWaited(true);
      });
      return;
    }
    // 第一次用新版：先把這台裝置原有的資料留底
    if (growth.firstRun || alloc.firstRun) saveVersion('升級前', growth.get(), alloc.get());
    void connectCloud();
    const id = setTimeout(() => setWaited(true), 5000);
    return () => clearTimeout(id);
  }, []);
  /* 離開畫面前把還沒送出的送出；恢復連線時重試 */
  useEffect(() => {
    const flush = () => {
      growth.flush();
      alloc.flush();
    };
    const vis = () => document.hidden && flush();
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', vis);
    addEventListener('online', retrySync);
    return () => {
      removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', vis);
      removeEventListener('online', retrySync);
    };
  }, []);
  return waited;
}

/** 目前在哪一頁。網址跟著變，手機往回滑就是上一頁 */
function useTab(onLeave: () => void) {
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  const [spot, setSpot] = useState('');
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    const f = () => {
      setTab((was) => {
        const now = tabFromUrl();
        // 用上一頁、下一頁換過來的，從頭看起
        if (now !== was) setSpot('');
        return now;
      });
      leave.current();
    };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const go = useCallback((t: Tab, at = '') => {
    if (t !== tabFromUrl()) location.hash = t === 'home' ? '' : t;
    setTab(t);
    setSpot(at);
    scrollTo({ top: 0 });
  }, []);
  // 按下去分頁先亮，內容隨後就到，手機上不會卡一下
  const shown = useDeferredValue(tab);
  const label = TABS.find((t) => t.k === shown)?.label ?? '';
  const main = useRef<HTMLElement>(null);
  const seen = useRef(shown);
  useEffect(() => {
    document.title = `${label}｜資產成長戰情室`;
    // 換頁後焦點移到新的一頁開頭，螢幕閱讀器才知道換了。直接跳到某一張卡的，焦點已經在那裡
    if (seen.current !== shown && !spot) main.current?.focus({ preventScroll: true });
    seen.current = shown;
  }, [shown, label, spot]);
  return { tab, shown, label, go, spot, main };
}

/** 跟著帳本走的偏好：漲跌顏色、按過不再提醒的 */
const patchPrefs = (f: (p: AppCtx['g']['prefs']) => Partial<AppCtx['g']['prefs']>, auto = false) =>
  growth.set((s) => ({ prefs: { ...s.prefs, ...f(s.prefs) } }), auto);
const hide = (k: string) => patchPrefs((p) => ({ hide: [...new Set([...p.hide, k])] }));
const bring = () => patchPrefs(() => ({ hide: [], later: {} }));
const settleClash = (c: Clash) =>
  (c.kind === 'record' ? growth : alloc).set((s: { clashes: Clash[] }) => ({
    clashes: s.clashes.filter((x) => x.kind !== c.kind || x.id !== c.id || x.what !== c.what),
  }));

/** 登出。要清掉這台的資料時，兩本帳都得先上傳完，不然改動會不見；回傳還沒上傳完的是哪一本 */
const signOutOf =
  (done: () => void) =>
  async (wipe: boolean): Promise<Book | null> => {
    await settle();
    if (wipe) {
      const left = growth.dirty || alloc.dirty ? BOOK : unsentIn(OTHER_META) ? OTHER_BOOK : null;
      if (left) return left;
      growth.halt();
      alloc.halt();
      for (const k of Object.keys(localStorage))
        if (/^(agwr_|bestea_|asset_warroom)/.test(k) && !/theme|gain|privacy/.test(k)) ls.del(k);
    }
    done();
    if (wipe) location.reload();
    return null;
  };

export default function App({ signOut }: { signOut: () => void }) {
  const g = useSyncExternalStore(growth.subscribe, growth.get);
  const a = useSyncExternalStore(alloc.subscribe, alloc.get);
  const sync = useSyncExternalStore(listen, syncStatus);
  /** 這台裝置存不進去。改動還沒到雲端時關掉網頁會不見，要講清楚 */
  const full = useSyncExternalStore(listen, () => growth.unsaved || alloc.unsaved);
  const hydrated = useSyncExternalStore(listen, () => growth.hydrated && alloc.hydrated);
  const prefs = usePrefs();
  const now = useClock();
  const waited = useBoot();
  const { stack, open, close } = useSheets();
  const [lastBackup, setLastBackup] = useState(() => (DEMO ? Date.now() : Number(ls.get(KEYS.lastBackup)) || 0));
  const [visit] = useState(visits);
  // 手機往回滑換到上一個分頁時，開著的視窗一起收掉
  const { tab, shown, label, go, spot, main } = useTab(() => open(null));
  const { quoting, odd, dropOdd, oddFx, fxDown, clockOff, setFx, dropFx, refreshFx, refresh, recheck } = useAutomation(
    hydrated,
    now,
    open
  );
  useEffect(keepFocus, []);
  /* 捲下去之後，頂列加一條細線和影子，才和底下的內容分得開 */
  useEffect(() => {
    const f = () => document.documentElement.toggleAttribute('data-scrolled', scrollY > 4);
    f();
    addEventListener('scroll', f, { passive: true });
    return () => removeEventListener('scroll', f);
  }, []);

  /* 資料一口氣少掉一大半時，先把原本的留一份在版本紀錄。不管是誤刪還是同步出錯，都找得回來 */
  const seen = useRef({ g, a });
  useEffect(() => {
    const p = seen.current;
    seen.current = { g, a };
    const lost = (was: unknown[], is: unknown[]) => was.length >= 4 && is.length < was.length / 2;
    if (!DEMO && (lost(p.a.assets, a.assets) || lost(p.g.records, g.records)))
      saveVersion('資料大幅減少之前', p.g, p.a);
  }, [g, a]);
  /* 漲跌顏色跟著帳本走，換一台裝置也一樣。以前只存在這台的「不再提醒」先搬上去 */
  const { gain } = g.prefs;
  useEffect(() => {
    if (gain && gain !== prefs.gain) setPrefs({ gain });
  }, [gain, prefs.gain]);
  useEffect(() => {
    const old = hydrated && ls.json<string[]>(KEYS.snooze);
    if (!old) return;
    ls.del(KEYS.snooze);
    if (old.length) patchPrefs((p) => ({ hide: [...new Set([...p.hide, ...old])] }), true);
  }, [hydrated]);

  const m = useMemo(
    () =>
      buildModel(g, a, now, {
        lastBackup,
        odd,
        oddFx,
        fxDown,
        clockOff,
        seen: visit.last,
        askGain: !DEMO && !gain && !choseGain(),
      }),
    [g, a, now, lastBackup, odd, oddFx, fxDown, clockOff, visit, gain]
  );
  useEffect(() => {
    if (!hydrated || DEMO || !m.hasHoldings) return;
    const today: Seen = { day: m.today, total: m.total, put: m.put };
    ls.set(KEYS.seen, JSON.stringify({ last: visit.last, now: today } satisfies Visits));
  }, [hydrated, visit, m.hasHoldings, m.today, m.total, m.put]);
  const backup = useCallback(() => {
    if (DEMO) return toast('示範模式不下載備份');
    backupJson(growth.get(), alloc.get());
    setLastBackup(Date.now());
    toast('備份已下載');
  }, []);
  const later = useCallback((k: string) => patchPrefs((p) => ({ later: { ...p.later, [k]: m.cur } })), [m.cur]);
  // 要在畫面排字之前就知道有哪些名稱
  useMemo(() => keepWhole(a.assets.map((x) => x.name)), [a.assets]);
  const ctx: AppCtx = useMemo(
    () => ({
      g,
      a,
      m,
      odd,
      dropOdd,
      oddFx,
      setFx,
      dropFx,
      setG: (p) => growth.set(p),
      setA: (p) => alloc.set(p),
      act: book.act,
      edit: book.edit,
      restore: book.put,
      open,
      go,
      spot,
      refreshFx,
      quoting,
      refresh,
      recheck,
      hide,
      later,
      hidden: g.prefs.hide.length + Object.keys(g.prefs.later ?? {}).length,
      bring,
      settleClash,
      backup,
      demo: DEMO,
    }),
    [g, a, m, odd, dropOdd, oddFx, setFx, dropFx, open, go, spot, refreshFx, quoting, refresh, recheck, later, backup]
  );

  // 自己取名的類別照出現的順序配色，每一張圖都一樣
  noteCategories(a.categoryOrder);

  const empty = !g.records.length && !a.assets.length;
  /** 還沒確定雲端有沒有資料之前，不能說「帳本是空的」 */
  const loading = empty && !hydrated && (sync === 'connecting' || !waited);
  /** 有自動更新的，要自己動手的就是買賣和存提；一項都沒有，才是一直在填市值 */
  const main1 = !m.hasHoldings ? '新增資產' : m.autos.length ? '記一筆' : '更新市值';
  const openMain = () => open(m.hasHoldings ? { k: 'update' } : { k: 'asset' });
  const say = full ? FULL_TEXT : SYNC_TEXT[sync];
  const trouble = full || ['offline', 'denied', 'error'].includes(sync);
  const seenTrouble = useRef(false);
  if (trouble) seenTrouble.current = true;
  setAway(sync === 'offline');
  /** 按了重試：幾秒後還是不行，要說一聲，不能像沒按到 */
  const again = async () => {
    retrySync();
    toast('重新連線中');
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (syncStatus() === 'synced') return toast('連上了，資料已同步');
    }
    toast('還是連不上，改動先留在這台裝置');
  };

  const more = {
    sync,
    ready: hydrated || DEMO,
    full,
    retry: () => void again(),
    signOut: signOutOf(signOut),
    openBook: changeBook,
  };

  let page;
  if (loading) page = <Skeleton slow={waited} />;
  else if (empty && shown === 'home')
    page = (
      <Blank
        tile
        title={hydrated ? `${BOOK_LABEL[BOOK]}還是空的` : '目前讀不到雲端'}
        note={
          hydrated
            ? '先加入手上的資產，或從備份檔還原。'
            : '如果你之前有資料，先檢查網路，不用重新輸入。連上之後會自己出現。'
        }
      >
        <button className="btn primary" onClick={() => open({ k: 'asset' })}>
          新增第一項資產
        </button>
        <button className="btn" onClick={() => open({ k: 'more', restore: true })}>
          還原備份
        </button>
      </Blank>
    );
  else page = shown === 'home' ? <Home /> : shown === 'alloc' ? <Alloc /> : shown === 'perf' ? <Perf /> : <Future />;

  return (
    <PrivacyCtx.Provider value={prefs.privacy}>
      <Ctx.Provider value={ctx}>
        <a
          className="skip"
          href="#main"
          onClick={(e) => {
            e.preventDefault();
            main.current?.focus();
          }}
        >
          跳到內容
        </a>
        <header className="top">
          <div className="top-in">
            <Mark />
            <span className="name">資產成長戰情室</span>
            <nav className="tabs" aria-label="主要分頁">
              {TABS.map((t) => (
                <button
                  key={t.k}
                  className="tab"
                  aria-current={tab === t.k ? 'page' : undefined}
                  onClick={() => go(t.k)}
                >
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="top-end">
              <button
                className={cx('sync', trouble && 'loud')}
                data-s={full && sync !== 'synced' ? 'error' : sync}
                onClick={() => open({ k: 'more' })}
                aria-label={`同步狀態：${say}`}
                title={say}
              >
                <i /> <span>{say}</span>
              </button>
              {!DEMO && (
                <Seg<Book>
                  label="帳本"
                  value={BOOK}
                  onChange={changeBook}
                  options={[
                    { v: 'me', label: '我的' },
                    { v: 'wife', label: '老婆的' },
                  ]}
                />
              )}
              {!DEMO && BOOK === 'wife' && (
                <button className="tag info only-m" onClick={() => changeBook('me')} aria-label="老婆的帳本，換回我的">
                  老婆的
                </button>
              )}
              <button
                className="icon"
                onClick={() => setPrefs({ privacy: !prefs.privacy })}
                aria-label={prefs.privacy ? '顯示金額' : '隱藏金額'}
                title={prefs.privacy ? '顯示金額' : '隱藏金額'}
              >
                {prefs.privacy ? <EyeOff size="1.125rem" /> : <Eye size="1.125rem" />}
              </button>
              <button className="icon" onClick={() => open({ k: 'more' })} aria-label="設定與資料" title="設定與資料">
                <Ellipsis size="1.25rem" />
              </button>
              <button className="btn primary" onClick={openMain}>
                {main1}
              </button>
            </div>
          </div>
        </header>
        <main id="main" ref={main} tabIndex={-1} aria-label={label}>
          <Suspense fallback={<Skeleton />}>{page}</Suspense>
        </main>
        <nav className="dock" aria-label="主要分頁">
          {TABS.slice(0, 2).map((t) => (
            <DockBtn key={t.k} t={t} on={tab === t.k} go={go} />
          ))}
          <button className="go" onClick={openMain}>
            <span>{m.hasHoldings ? <PencilLine size="1.125rem" /> : <Plus size="1.25rem" />}</span>
            {main1}
          </button>
          {TABS.slice(2).map((t) => (
            <DockBtn key={t.k} t={t} on={tab === t.k} go={go} />
          ))}
        </nav>
        {stack.map(({ id, s }) => (
          <Depth.Provider key={id} value={id}>
            <OneSheet s={s} onClose={() => close(id)} more={more} />
          </Depth.Provider>
        ))}
        {/* 斷線、恢復連線：畫面上只有一個小圓點，要唸出來 */}
        <Later text={trouble ? say : seenTrouble.current ? '已經恢復同步' : ''} />
        <ConfirmHost />
        <NumKeys />
        <Say />
        <Toasts />
      </Ctx.Provider>
    </PrivacyCtx.Provider>
  );
}
/** 一張表單。more＝「設定與資料」另外要知道的 */
function OneSheet({
  s,
  onClose,
  more,
}: {
  s: SheetState;
  onClose: () => void;
  more: Omit<ComponentProps<typeof MoreSheet>, 'onClose' | 'restore'>;
}) {
  switch (s.k) {
    case 'update':
      return <QuickUpdate init={s.draft} focus={s.focus} cash={s.cash} onClose={onClose} />;
    case 'plan':
      return <PlannerSheet mode={s.mode} amount={s.amount} only={s.only} order={s.order} onClose={onClose} />;
    case 'order':
      return <OrderSheet onClose={onClose} />;
    case 'targets':
      return <TargetsSheet onClose={onClose} />;
    case 'counts':
      return <CountsSheet onClose={onClose} />;
    case 'record':
      return <RecordSheet month={s.month} onClose={onClose} />;
    case 'asset':
      return <AssetSheet id={s.id} category={s.category} bought={s.bought} dca={s.dca} onClose={onClose} />;
    case 'flows':
      return <FlowsSheet tab={s.tab} asset={s.asset} onClose={onClose} />;
    case 'dividend':
      return <DividendSheet onClose={onClose} />;
    case 'goal':
      return <GoalSheet focus={s.focus} onClose={onClose} />;
    case 'fx':
      return <FxSheet onClose={onClose} />;
    case 'auto':
      return <AutoSheet onClose={onClose} />;
    case 'dca':
      return <DcaSheet onClose={onClose} />;
    case 'day':
      return <DaySheet onClose={onClose} />;
    case 'month':
      return <MonthSheet month={s.month} onClose={onClose} />;
    case 'more':
      return <MoreSheet {...more} restore={s.restore} onClose={onClose} />;
  }
}
const DockBtn = ({ t, on, go }: { t: (typeof TABS)[number]; on: boolean; go: (t: Tab) => void }) => (
  <button className={cx(on && 'on')} aria-current={on ? 'page' : undefined} onClick={() => go(t.k)}>
    <t.icon size="1.25rem" strokeWidth={on ? 2.2 : 1.8} />
    {t.label}
  </button>
);
