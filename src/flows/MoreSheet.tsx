import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeftRight,
  Bell,
  CalendarCheck,
  CalendarSync,
  CloudUpload,
  DollarSign,
  Download,
  FileDown,
  FileUp,
  Flag,
  History,
  ListChecks,
  LogOut,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../ctx';
import { BOOK, BOOK_LABEL, DEMO, type Book } from '../config';
import { emptyAlloc } from '../data/alloc';
import { dcaNext } from '../data/auto';
import { emptyGrowth } from '../data/docs';
import { ago, axisWan, int, monthName } from '../data/format';
import { dayText } from '../data/quotes';
import { SOURCES } from '../data/source';
import type { SyncStatus } from '../data/store';
import { isFund } from '../data/ticker';
import type { Asset } from '../data/types';
import { cloudCopy } from '../data/history';
import { downloadCsv, holdingsCsv, recordsCsv } from '../data/transfer';
import { setPrefs, useMask, usePrefs } from '../ui/prefs';
import { Seg, Sheet, Zh, confirm, cx, toast } from '../ui/kit';
import { useRestore } from './useRestore';
import Versions from './Versions';

export const SYNC_TEXT: Record<SyncStatus, string> = {
  connecting: '連線中',
  synced: '已同步',
  saving: '儲存中',
  offline: '離線',
  denied: '沒存到雲端',
  error: '沒同步成功',
  demo: '示範',
};
const SYNC_HELP: Record<SyncStatus, string> = {
  connecting: '正在讀取雲端資料。',
  synced: '這台裝置和雲端的資料一致。',
  saving: '正在上傳剛才的改動。',
  offline: '連不上網路。改動已存在這台裝置，恢復連線後會自動上傳，關掉網頁也不會不見。',
  denied: '請登出再登入一次；還是不行，找幫你管網站的人。改動先存在這台裝置，不會不見。',
  error: '改動先存在這台裝置。按「重試」再送一次。',
  demo: '這是示範資料，不會儲存。',
};
export const FULL_TEXT = '這台裝置空間滿了';

/** 登出。別人也會用的裝置可以順便把資料清掉 */
function Leave({ signOut, onClose }: { signOut: (wipe: boolean) => Promise<Book | null>; onClose: () => void }) {
  const [stuck, setStuck] = useState<Book | null>(null);
  return (
    <Sheet
      title="登出"
      onClose={onClose}
      pinned={
        stuck ? (
          <div className="warnbox act" role="alert">
            「{BOOK_LABEL[stuck]}」還有改動沒上傳到雲端，現在清掉會不見。先連上網路
            {stuck === BOOK ? '' : '、切到那本帳'}，等顯示「已同步」再來。
          </div>
        ) : undefined
      }
      footer={
        <div className="end">
          <button className="btn" onClick={() => void signOut(true).then(setStuck)}>
            登出並清掉這台的資料
          </button>
          <button className="btn primary" onClick={() => void signOut(false)}>
            登出
          </button>
        </div>
      }
    >
      <p className="body">
        自己的電腦或手機直接登出就好。別人也會用的裝置，把資料一起清掉比較安全；雲端的資料都還在，但這台的版本紀錄會不見。
      </p>
    </Sheet>
  );
}

/** 選單的一列：圖示、名稱、一行說明 */
const Item = ({
  icon,
  title,
  note,
  onClick,
  danger,
  disabled,
  end,
  busy,
}: {
  icon: ReactNode;
  title: string;
  note?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  end?: ReactNode;
  /** 正在做：先不能再按，但焦點留在這裡 */
  busy?: boolean;
}) => {
  const inside = (
    <>
      {icon}
      <span className="grow">
        <b>{title}</b>
        {note && (
          <small>
            <Zh>{note}</Zh>
          </small>
        )}
      </span>
      {end}
    </>
  );
  return onClick ? (
    <button
      className={cx(danger && 'danger')}
      disabled={disabled}
      aria-disabled={busy || undefined}
      onClick={() => !busy && onClick()}
    >
      {inside}
    </button>
  ) : (
    <div className="line">{inside}</div>
  );
};

/** 下次什麼時候買。日子到了、價格還沒公布的，不能還寫「下次」 */
const nextBuy = (x: Asset, today: string) => {
  const day = dcaNext(x.liveDca!);
  return day < today ? `${dayText(day)} 那筆，等${isFund(x) ? '淨值' : '收盤價'}公布就會記` : `下次 ${dayText(day)}`;
};
/** 哪些事是自己會做的、現在做到哪了 */
function Automation() {
  const { a, m, open, quoting, refresh } = useApp();
  const mask = useMask();
  const plans = m.autos.filter((x) => x.liveDca);
  const { fxAuto, fxAt } = a.refData;
  const y = m.now.getFullYear();
  const copy = cloudCopy();
  return (
    <section>
      <h3 className="sub-h">自動化</h3>
      <div className="menu">
        <Item
          icon={<TrendingUp size="1.125rem" />}
          title="股價和基金淨值"
          note={
            m.autos.length
              ? `每天自動更新。價格日期：${m.closed}。來源：${SOURCES}`
              : '還沒開啟。打開之後填股數就好，市值每天自動算'
          }
          onClick={() => (m.autos.length ? void refresh() : open({ k: 'auto' }))}
          busy={quoting}
          end={
            <span className={quoting ? 'mut' : 'link soft'}>
              {quoting ? '更新中' : m.autos.length ? '更新' : '開啟'}
            </span>
          }
        />
        <Item
          icon={<DollarSign size="1.125rem" />}
          title={`美元匯率 ${m.fx.toFixed(2)}`}
          note={
            fxAuto === false
              ? '手動固定，不會自動更新'
              : `每天自動更新${fxAt ? `，${ago(fxAt, m.now.getTime())}更新過` : ''}`
          }
          onClick={() => open({ k: 'fx' })}
          end={<span className="link soft">改</span>}
        />
        {plans.length > 0 &&
          plans.map((x) => {
            const d = x.liveDca!;
            const from = a.assets.find((y) => y.id === d.from)?.name;
            return (
              <Item
                key={x.id}
                icon={<CalendarSync size="1.125rem" />}
                title={`定期定額 ${x.name}`}
                note={`每月 ${d.day} 號買 ${mask(int(d.amount))} 元，${from ? `從「${from}」扣` : '算外面存進來的'}，${nextBuy(x, m.today)}`}
                onClick={() => open({ k: 'asset', id: x.id, dca: true })}
                end={<span className="link soft">改</span>}
              />
            );
          })}
        <Item
          icon={<CalendarSync size="1.125rem" />}
          title={plans.length ? '再加一筆定期定額' : '定期定額'}
          note={
            plans.length
              ? undefined
              : m.autos.length
                ? '還沒設定。設好之後，每個月到了那天會自動加股數'
                : '先開啟自動更新，才能設定'
          }
          onClick={m.autos.length ? () => open({ k: 'dca' }) : undefined}
          end={m.autos.length > 0 && <span className="link soft">新增</span>}
        />
        <Item
          icon={<CalendarCheck size="1.125rem" />}
          title="月結"
          note={
            m.waiting.length
              ? `${m.waiting.map((x) => monthName(x, y)).join('、')}先用暫估的，月底的價格到齊會自動更新`
              : m.autos.length
                ? '每個月月底的價格到齊，就自動月結'
                : '開啟自動更新市值之後，月結也會自動做'
          }
        />
        <Item
          icon={<CloudUpload size="1.125rem" />}
          title="自動備份"
          note={
            copy.failed
              ? `這台裝置每天留一份。雲端這個月的還沒留成${copy.month ? `，上一份是 ${monthName(copy.month, y)}` : ''}，下次打開會再試`
              : `這台裝置每天留一份、雲端每個月留一份${copy.month ? `（最近是 ${monthName(copy.month, y)}）` : ''}，在「版本紀錄」裡`
          }
        />
      </div>
    </section>
  );
}

export default function MoreSheet({
  sync,
  ready,
  full,
  restore,
  retry,
  signOut,
  openBook,
  onClose,
}: {
  sync: SyncStatus;
  /** 已經讀到雲端最新的內容 */
  ready: boolean;
  full: boolean;
  /** 打開就直接選檔 */
  restore?: boolean;
  retry: () => void;
  /** 回傳哪一本帳還沒上傳完、所以沒有登出 */
  signOut: (wipe: boolean) => Promise<Book | null>;
  openBook: (b: Book) => void;
  onClose: () => void;
}) {
  const { g, a, m, setG, open, backup, hidden, bring, demo } = useApp();
  const mask = useMask();
  const prefs = usePrefs();
  const file = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<'main' | 'versions' | 'leave'>('main');
  const { put, pick, trouble } = useRestore(ready, onClose);
  /** 還沒填平均成本的有幾檔 */
  const bare = m.autos.filter((x) => x.value > 0 && !x.liveAvg).length;
  useEffect(() => {
    if (restore) file.current?.click();
  }, [restore]);

  const save = (name: string, body: string) => {
    downloadCsv(name, body);
    toast(`${name}已下載`);
  };
  const clear = async () => {
    const yes = await confirm({
      title: `清空${demo ? '示範資料' : BOOK_LABEL[BOOK]}？`,
      body: demo ? undefined : '所有裝置上的這本帳都會變空。會先自動下載一份備份，也會留在版本紀錄。',
      ok: '清空',
      no: '不要清空',
      danger: true,
    });
    if (!yes) return;
    if (!DEMO) backup();
    const alloc = { ...emptyAlloc(), refData: { ...a.refData, startYearValue: 0, lastMonthValue: 0 } };
    await put({ growth: emptyGrowth(), alloc }, '已清空', '清空之前');
  };
  const main = (
    <Sheet
      title="設定與資料"
      onClose={onClose}
      pinned={
        trouble ? (
          <div className="warnbox act" role="alert">
            {trouble.map((x) => (
              <div key={x}>{x}</div>
            ))}
          </div>
        ) : undefined
      }
    >
      {!demo && (
        <div className="result">
          <span className="grow">
            <b>{full ? FULL_TEXT : SYNC_TEXT[sync]}</b>
            <br />
            {full
              ? sync === 'synced'
                ? '資料都在雲端，但這台裝置存不下離線備份。清掉一些瀏覽器資料就會恢復。'
                : '剛才的改動還沒存下來。先不要關網頁，連上網路就會存到雲端。'
              : SYNC_HELP[sync]}
          </span>
          {sync !== 'synced' && sync !== 'saving' && (
            <button className="btn sm" onClick={retry}>
              <RefreshCw size="1rem" /> 重試
            </button>
          )}
        </div>
      )}
      <div className="set">
        {!demo && (
          <div>
            <span>帳本</span>
            <Seg<Book>
              label="帳本"
              value={BOOK}
              onChange={openBook}
              options={[
                { v: 'me', label: BOOK_LABEL.me },
                { v: 'wife', label: BOOK_LABEL.wife },
              ]}
            />
          </div>
        )}
        <div>
          <span>外觀</span>
          <Seg
            label="外觀"
            value={prefs.theme}
            onChange={(theme) => setPrefs({ theme })}
            options={[
              { v: 'auto', label: '跟隨系統' },
              { v: 'light', label: '淺色' },
              { v: 'dark', label: '深色' },
            ]}
          />
        </div>
        <div>
          <span>漲跌顏色</span>
          <Seg
            label="漲跌顏色"
            value={prefs.gain}
            onChange={(gain) => {
              setPrefs({ gain });
              setG((s) => ({ prefs: { ...s.prefs, gain } }));
            }}
            options={[
              { v: 'green', label: '綠漲紅跌' },
              { v: 'red', label: '紅漲綠跌' },
            ]}
          />
        </div>
      </div>
      <div className="menu">
        <Item
          icon={<Flag size="1.125rem" />}
          title="目標與生活費"
          note={
            <>
              目標{g.goalValue ? ` ${mask(axisWan(g.goalValue))}` : '還沒設定'}，每月生活費
              {g.monthlyExpense ? ` ${mask(axisWan(g.monthlyExpense))}` : '還沒填'}
            </>
          }
          onClick={() => open({ k: 'goal' })}
          end={<span className="link soft">改</span>}
        />
        <Item
          icon={<SlidersHorizontal size="1.125rem" />}
          title="目標占比"
          note={m.hasTargets ? `加起來 ${Number(m.totals.targetSum.toFixed(1))}%` : '還沒設定'}
          onClick={() => open({ k: 'targets' })}
          end={<span className="link soft">改</span>}
        />
        {m.autos.length > 0 && (
          <Item
            icon={<ListChecks size="1.125rem" />}
            title="核對股數和成本"
            note={
              m.autos.some((x) => x.liveEst && x.value > 0)
                ? `${m.autos.filter((x) => x.liveEst && x.value > 0).length} 檔是用市值推算的，照券商的數字改一次就準`
                : bare
                  ? `${bare} 檔還沒填平均成本，填了就看得到買進至今賺賠多少`
                  : '每一檔都確認過了'
            }
            onClick={() => open({ k: 'counts' })}
            end={<span className="link soft">核對</span>}
          />
        )}
      </div>
      <Automation />
      <section>
        <h3 className="sub-h">紀錄與備份</h3>
        <div className="menu">
          <Item
            icon={<ArrowLeftRight size="1.125rem" />}
            title="存提款與買賣紀錄"
            note="存進來、拿出去的錢，和每一筆買賣、股息"
            onClick={() => open({ k: 'flows' })}
          />
          <Item
            icon={<History size="1.125rem" />}
            title="版本紀錄"
            note="改錯或刪錯，可以回到以前"
            onClick={() => setView('versions')}
          />
          <Item
            icon={<Download size="1.125rem" />}
            title="下載完整備份"
            note="一個檔案包含全部資料，可以還原"
            onClick={backup}
          />
          <Item
            icon={<FileUp size="1.125rem" />}
            title="還原備份或匯入"
            note="備份檔、每月紀錄 CSV、資產清單 CSV，會自動分辨"
            onClick={() => file.current?.click()}
          />
          <Item
            icon={<FileDown size="1.125rem" />}
            title="下載每月紀錄"
            note="CSV，可以用 Excel 打開"
            disabled={!g.records.length}
            onClick={() => save('每月紀錄', recordsCsv(g.records))}
          />
          <Item
            icon={<FileDown size="1.125rem" />}
            title="下載資產清單"
            note="CSV，可以用 Excel 打開"
            disabled={!a.assets.length}
            onClick={() => save('資產清單', holdingsCsv(a.assets, m.fx))}
          />
          {hidden > 0 && (
            <Item
              icon={<Bell size="1.125rem" />}
              title={`恢復關掉的 ${hidden} 件提醒`}
              note="會重新出現在「要處理的事」"
              onClick={() => {
                bring();
                toast('提醒都恢復了');
              }}
            />
          )}
        </div>
      </section>
      <div className="hr" />
      <div className="menu">
        <Item icon={<Trash2 size="1.125rem" />} title="清空這本帳" danger onClick={() => void clear()} />
        {demo ? (
          <Item icon={<RotateCcw size="1.125rem" />} title="重新載入示範資料" onClick={() => location.reload()} />
        ) : (
          <Item icon={<LogOut size="1.125rem" />} title="登出" onClick={() => setView('leave')} />
        )}
      </div>
      <input
        ref={file}
        type="file"
        accept=".json,.csv,application/json,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
    </Sheet>
  );
  return (
    <>
      {main}
      {view === 'versions' && <Versions put={put} onClose={() => setView('main')} />}
      {view === 'leave' && <Leave signOut={signOut} onClose={() => setView('main')} />}
    </>
  );
}
