import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChartNoAxesCombined, Ellipsis, Eye, EyeOff, House, PencilLine, PieChart, Telescope } from 'lucide-react';
import { BOOK, BOOK_LABEL, DEMO, KEYS, ls, openBook, type Book } from './config';
import { Ctx, type AppCtx, type SheetState, type Tab } from './ctx';
import { firebasePort } from './data/cloud';
import { createAlloc, createGrowth } from './data/docs';
import { buildSnapshot, upsertSnapshot } from './data/alloc';
import { buildModel } from './data/model';
import { addMonths, dayOf, monthEnd, monthOf } from './data/format';
import { touched } from './data/close';
import { applyQuotes, closeOn, getQuotes, isAuto, type OddPrice, type Quote } from './data/quotes';
import { addBuys, addFlows, autoClose, closingAssets, findBuys } from './data/auto';
import { normalizeRecords } from './data/calc';
import type { Asset } from './data/types';
import { saveDaily, saveVersion } from './data/history';
import { backupJson } from './data/transfer';
import type { SyncStatus } from './data/store';
import { ConfirmHost, Seg, Toasts, cx, toast } from './ui/kit';
import { PrivacyCtx, setPrefs, usePrefs } from './ui/prefs';
import Home from './pages/Home';
import { SYNC_TEXT } from './flows/MoreSheet';
import MoreSheet from './flows/MoreSheet';
import QuickUpdate from './flows/QuickUpdate';
import PlannerSheet from './flows/Planner';
import RecordSheet from './flows/RecordSheet';
import AssetSheet from './flows/AssetSheet';
import AutoSheet from './flows/AutoSheet';
import SnapSheet from './flows/SnapSheet';
import { FlowsSheet, FxSheet, GoalSheet } from './flows/SmallSheets';

/** 股價多久檢查一次：來源每天更新兩次，常開網頁也不用一直抓 */
const QUOTE_EVERY = 2 * 36e5;
const quoteDue = () => Date.now() - (Number(ls.get(KEYS.quoteAt)) || 0) > QUOTE_EVERY;

const Alloc = lazy(() => import('./pages/Alloc'));
const Perf = lazy(() => import('./pages/Perf'));
const Future = lazy(() => import('./pages/Future'));

const growth = createGrowth();
const alloc = createAlloc();
/** 連上雲端；SDK 下載失敗時可以重來 */
async function connectCloud() {
  try {
    const p = await firebasePort();
    growth.connect(p);
    alloc.connect(p);
  } catch {
    growth.fail();
    alloc.fail();
  }
}
const retrySync = () => {
  if (growth.connected) {
    growth.sync();
    alloc.sync();
  } else void connectCloud();
};
const settle = () => Promise.all([growth.settle(), alloc.settle()]);
const changeBook = (b: Book) => void settle().then(() => openBook(b));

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
const worst = (a: SyncStatus, b: SyncStatus): SyncStatus => (['denied', 'error', 'offline', 'connecting', 'saving', 'synced', 'demo'] as const).find((s) => s === a || s === b) as SyncStatus;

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

export default function App({ signOut }: { signOut: () => void }) {
  const g = useSyncExternalStore(growth.subscribe, growth.get);
  const a = useSyncExternalStore(alloc.subscribe, alloc.get);
  const sync = useSyncExternalStore((f) => { const x = growth.subscribe(f), y = alloc.subscribe(f); return () => { x(); y(); }; }, () => worst(growth.status, alloc.status));
  const hydrated = useSyncExternalStore((f) => { const x = growth.subscribe(f), y = alloc.subscribe(f); return () => { x(); y(); }; }, () => growth.hydrated && alloc.hydrated);
  const prefs = usePrefs();
  const now = useClock();
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [waited, setWaited] = useState(false);
  const [lastBackup, setLastBackup] = useState(() => Number(ls.get(KEYS.lastBackup)) || 0);
  const [quoting, setQuoting] = useState(false);
  const [odd, setOdd] = useState<OddPrice[]>([]);
  const [hidden, setHidden] = useState<string[]>(() => ls.json<string[]>(KEYS.snooze) ?? []);
  const booted = useRef(false);

  /* 啟動 */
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
        growth.set((s) => ({ goalValue: s.goalValue + 0 }));
        setWaited(true);
        setLastBackup(Date.now());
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

  useEffect(() => {
    const f = () => setTab(tabFromUrl());
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const go = useCallback((t: Tab) => {
    if (t !== tabFromUrl()) location.hash = t === 'home' ? '' : t;
    setTab(t);
    scrollTo({ top: 0 });
  }, []);

  const refreshFx = useCallback(async (force = false) => {
    try {
      const r = await fetch('https://open.er-api.com/v6/latest/USD', { cache: force ? 'reload' : 'default' });
      const d = await r.json();
      const v = Math.round(Number(d?.rates?.TWD) * 100) / 100;
      if (!(v > 10 && v < 100)) return null;
      alloc.set((s) => (s.refData.usdToTwd === v && !force ? { refData: { ...s.refData, fxAt: Date.now() } } : { refData: { ...s.refData, usdToTwd: v, fxAt: Date.now() } }));
      return v;
    } catch {
      return null;
    }
  }, []);

  /** 抓最新價格，順便把到期的定期定額、月底快照、上個月月結一起做完 */
  const pullQuotes = useCallback(async () => {
    const start = alloc.get();
    const list = start.assets.filter(isAuto);
    if (DEMO || !list.length) return [];
    // 還沒做完的月底快照；上次斷線沒做成，這次補
    const job = ls.json<{ day: string; assets: Asset[] }>(KEYS.closing);
    const closing = job && addMonths(job.day.slice(0, 7), 1) === monthOf(new Date()) ? job : null;
    setQuoting(true);
    try {
      const raw = await getQuotes(list, closing ? closeOn(closing.day) : undefined);
      const got = new Map([...raw].filter((x): x is [string, Quote] => !!x[1] && x[1] !== 'err'));
      const failed = list.filter((x) => !got.has(x.id)).map((x) => x.name);
      if (!got.size) return failed;
      const buys = await findBuys(start.assets, start.refData.usdToTwd, new Date());
      ls.set(KEYS.quoteAt, String(Date.now()));

      // 從這裡開始一次做完，抓價格的時候使用者改了什麼都還在
      const s = alloc.get();
      const r = applyQuotes(s.assets, got);
      setOdd(r.odd);
      const assets = addBuys(r.assets, buys);
      const old = s.snapshots.find((x) => x.monthKey === monthOf(new Date()));
      const snap =
        closing && old && ![...raw.values()].includes('err')
          ? buildSnapshot(closingAssets(closing.assets, got, buys, closing.day), { ...s.refData, valuesAt: new Date(`${closing.day}T23:59:00`).getTime() }, new Date(old.date), old.id)
          : null;
      const moved = r.changed || assets !== r.assets;
      if (moved || snap) alloc.set({ ...(moved ? { assets, refData: touched(s.refData) } : {}), ...(snap ? { snapshots: upsertSnapshot(s.snapshots, snap) } : {}) });
      if (buys.length) growth.set((g) => ({ flows: addFlows(g.flows, buys) }));
      const row = snap ? autoClose(growth.get(), alloc.get(), new Date()) : null;
      if (row) growth.set((g) => ({ records: normalizeRecords([...g.records, row]) }));
      if (snap) ls.del(KEYS.closing);

      const bought = [...new Set(buys.filter((x) => x.flow).map((x) => s.assets.find((y) => y.id === x.id)?.name ?? ''))].filter(Boolean);
      const did = [bought.length && `已記入定期定額：${bought.slice(0, 3).join('、')}${bought.length > 3 ? ` 等 ${bought.length} 檔` : ''}`, row && `${Number(row.month.slice(5))} 月已自動月結`].filter(Boolean).join('，');
      if (did) toast(did, () => setSheet(row ? { k: 'record', month: row.month } : { k: 'flows' }), '看一下');
      return failed;
    } finally {
      setQuoting(false);
    }
  }, []);

  /* 雲端資料到齊後，每天做一次的事 */
  const daily = useRef('');
  useEffect(() => {
    if (!hydrated || DEMO) return;
    const key = now.toDateString();
    if (daily.current === key) return;
    daily.current = key;
    const s = alloc.get();
    saveDaily(growth.get(), s);
    // 每個月第一次打開就留一張快照（舊版只有剛好 1 號打開才會拍）。此時市值還沒更新，等於上個月底的狀態
    const first = s.assets.length > 0 && !s.snapshots.some((x) => x.monthKey === monthOf(now));
    if (first)
      alloc.set((o) => ({ snapshots: upsertSnapshot(o.snapshots, buildSnapshot(o.assets, o.refData, now)) }));
    if (s.assets.some((x) => x.currency === 'USD') && s.refData.fxAuto !== false && now.getTime() - (s.refData.fxAt ?? 0) > 12 * 36e5) void refreshFx();
    // 快照先留下新價格進來之前的樣子，再用月底那天的收盤價拍準
    if (first && s.assets.some(isAuto)) ls.set(KEYS.closing, JSON.stringify({ day: dayOf(monthEnd(addMonths(monthOf(now), -1))), assets: s.assets }));
    if (first || quoteDue()) void pullQuotes();
  }, [hydrated, now, refreshFx, pullQuotes]);
  useEffect(() => {
    // 從背景切回來，隔夠久就再抓一次
    const back = () => !document.hidden && growth.hydrated && alloc.hydrated && quoteDue() && void pullQuotes();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [pullQuotes]);
  const hide = useCallback((k: string) => {
    setHidden((l) => {
      const next = [...new Set([...l, k])];
      ls.set(KEYS.snooze, JSON.stringify(next));
      return next;
    });
  }, []);

  const m = useMemo(() => buildModel(g, a, now, { lastBackup, odd, hidden }), [g, a, now, lastBackup, odd, hidden]);
  const backup = useCallback(() => {
    if (DEMO) return toast('示範模式不下載備份');
    backupJson(growth.get(), alloc.get());
    setLastBackup(Date.now());
    toast('備份已下載');
  }, []);
  const ctx: AppCtx = useMemo(() => ({ g, a, m, setG: growth.set, setA: alloc.set, open: setSheet, go, refreshFx, quoting, refreshQuotes: pullQuotes, hide, backup, demo: DEMO }), [g, a, m, go, refreshFx, quoting, pullQuotes, hide, backup]);

  const empty = !g.records.length && !a.assets.length;
  const loading = empty && !hydrated && !waited;
  const close = () => setSheet(null);

  let page;
  if (loading)
    page = (
      <div className="page" aria-busy="true" aria-label="讀取中">
        <div className="ov"><div className="sk" style={{ height: 420 }} /><div className="sk" style={{ height: 260 }} /></div>
        <div className="sk" style={{ height: 240 }} />
      </div>
    );
  else if (empty && tab === 'home')
    page = (
      <div className="page">
        <div className="empty">
          <img className="mark" src="/icon-192.png" alt="" style={{ width: 56, height: 56, borderRadius: 14, marginBottom: 8 }} />
          <h1>{BOOK_LABEL[BOOK]}還是空的</h1>
          <p className="note">{sync === 'offline' || sync === 'denied' ? '目前讀不到雲端。如果你之前有資料，先檢查網路，不用重新輸入。' : '先加入手上的資產，或從備份檔還原。'}</p>
          <div className="acts">
            <button className="btn primary" onClick={() => setSheet({ k: 'asset' })}>新增第一檔資產</button>
            <button className="btn" onClick={() => setSheet({ k: 'more' })}>還原備份</button>
          </div>
        </div>
      </div>
    );
  else page = tab === 'home' ? <Home /> : tab === 'alloc' ? <Alloc /> : tab === 'perf' ? <Perf /> : <Future />;

  return (
    <PrivacyCtx.Provider value={prefs.privacy}>
      <Ctx.Provider value={ctx}>
        <header className="top">
          <div className="top-in">
            <img className="mark" src="/icon-192.png" alt="" />
            <span className="name">資產成長戰情室</span>
            <nav className="tabs" aria-label="主要分頁">
              {TABS.map((t) => (
                <button key={t.k} className="tab" aria-current={tab === t.k ? 'page' : undefined} onClick={() => go(t.k)}>
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="top-end">
              <button className="sync" data-s={sync} onClick={() => setSheet({ k: 'more' })} aria-label={`同步狀態：${SYNC_TEXT[sync]}`} title={SYNC_TEXT[sync]}>
                <i /> <span>{SYNC_TEXT[sync]}</span>
              </button>
              {!DEMO && <Seg<Book> label="帳本" value={BOOK} onChange={changeBook} options={[{ v: 'me', label: '我的' }, { v: 'wife', label: '老婆的' }]} />}
              {!DEMO && BOOK === 'wife' && <span className="tag info only-m">老婆的</span>}
              <button className="icon" aria-pressed={prefs.privacy} onClick={() => setPrefs({ privacy: !prefs.privacy })} aria-label={prefs.privacy ? '顯示金額' : '隱藏金額'} title={prefs.privacy ? '顯示金額' : '隱藏金額'}>
                {prefs.privacy ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
              <button className="icon" onClick={() => setSheet({ k: 'more' })} aria-label="設定與資料" title="設定與資料">
                <Ellipsis size={20} />
              </button>
              <button className="btn primary" disabled={!m.hasHoldings} onClick={() => setSheet({ k: 'update' })}>更新市值</button>
            </div>
          </div>
        </header>
        <main>
          <Suspense fallback={<div className="page"><div className="sk" style={{ height: 420 }} /></div>}>{page}</Suspense>
        </main>
        <nav className="dock" aria-label="主要分頁">
          {TABS.slice(0, 2).map((t) => <DockBtn key={t.k} t={t} on={tab === t.k} go={go} />)}
          <button className="go" disabled={!m.hasHoldings} onClick={() => setSheet({ k: 'update' })}>
            <span><PencilLine size={19} /></span>
            更新市值
          </button>
          {TABS.slice(2).map((t) => <DockBtn key={t.k} t={t} on={tab === t.k} go={go} />)}
        </nav>
        {sheet?.k === 'update' && <QuickUpdate onClose={close} />}
        {sheet?.k === 'plan' && <PlannerSheet mode={sheet.mode} onClose={close} />}
        {sheet?.k === 'record' && <RecordSheet month={sheet.month} onClose={close} />}
        {sheet?.k === 'asset' && <AssetSheet key={sheet.id ?? 'new'} id={sheet.id} category={sheet.category} onClose={close} />}
        {sheet?.k === 'flows' && <FlowsSheet onClose={close} />}
        {sheet?.k === 'goal' && <GoalSheet onClose={close} />}
        {sheet?.k === 'fx' && <FxSheet onClose={close} />}
        {sheet?.k === 'auto' && <AutoSheet onClose={close} />}
        {sheet?.k === 'snap' && <SnapSheet snap={sheet.snap} onClose={close} />}
        {sheet?.k === 'more' && <MoreSheet sync={sync} retry={retrySync} signOut={() => void settle().then(signOut)} openBook={changeBook} onClose={close} />}
        <ConfirmHost />
        <Toasts />
      </Ctx.Provider>
    </PrivacyCtx.Provider>
  );
}
const DockBtn = ({ t, on, go }: { t: (typeof TABS)[number]; on: boolean; go: (t: Tab) => void }) => (
  <button className={cx(on && 'on')} aria-current={on ? 'page' : undefined} onClick={() => go(t.k)}>
    <t.icon size={21} strokeWidth={on ? 2.2 : 1.8} />
    {t.label}
  </button>
);
