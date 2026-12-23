import { useRef, useState } from 'react';
import { Download, FileDown, FileUp, History, LogOut, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { BOOK, BOOK_LABEL, type Book } from '../config';
import type { AllocDoc, GrowthDoc } from '../data/types';
import { versions, saveVersion, type Version } from '../data/history';
import { downloadCsv, holdingsCsv, parseBackup, readCsv, recordsCsv } from '../data/transfer';
import { emptyGrowth } from '../data/docs';
import { emptyAlloc, totalsOf } from '../data/alloc';
import { normalizeRecords } from '../data/calc';
import { wan } from '../data/format';
import { Seg, Sheet, confirm, toast } from '../ui/kit';
import { setPrefs, usePrefs } from '../ui/prefs';
import type { SyncStatus } from '../data/store';

export const SYNC_TEXT: Record<SyncStatus, string> = {
  connecting: '連線中',
  synced: '已同步',
  saving: '儲存中',
  offline: '離線',
  denied: '雲端拒絕存取',
  error: '同步失敗',
  demo: '示範',
};
export const SYNC_HELP: Record<SyncStatus, string> = {
  connecting: '正在讀取雲端資料。',
  synced: '這台裝置和雲端的資料一致。',
  saving: '正在上傳剛才的改動。',
  offline: '連不上雲端。改動已存在這台裝置，恢復連線後會自動上傳，關掉網頁也不會不見。',
  denied: 'Firebase 規則不允許存取，請重新登入或檢查規則。改動先存在這台裝置。',
  error: '同步出了問題，改動先存在這台裝置。',
  demo: '這是示範資料，不會儲存。',
};

export default function MoreSheet({ sync, retry, signOut, openBook, onClose }: { sync: SyncStatus; retry: () => void; signOut: () => void; openBook: (b: Book) => void; onClose: () => void }) {
  const { g, a, m, setG, setA, backup, demo } = useApp();
  const prefs = usePrefs();
  const file = useRef<HTMLInputElement>(null);
  const [list, setList] = useState<Version[] | null>(null);

  type Patch = { growth?: Partial<GrowthDoc> | ((s: GrowthDoc) => Partial<GrowthDoc>) | null; alloc?: Partial<AllocDoc> | null };
  const put = (v: Patch, text: string, reason: string) => {
    const old = { g, a };
    saveVersion(reason, g, a);
    if (v.growth) setG(v.growth);
    if (v.alloc) setA(v.alloc);
    toast(text, () => {
      setG(old.g);
      setA(old.a);
    });
    onClose();
  };
  const pick = async (f: File) => {
    // 還沒讀到雲端最新內容就匯入，可能蓋掉別台裝置的更新
    if (sync === 'connecting') return toast('正在讀取雲端資料，等「已同步」再匯入');
    const text = await f.text();
    const b = parseBackup(text);
    if (b) {
      const parts = [b.growth && `${b.growth.records.length} 個月的紀錄`, b.alloc && `${b.alloc.assets.length} 項持倉`].filter(Boolean).join('、');
      if (await confirm({ title: '還原這份備份？', body: `內容有 ${parts}，會取代現在的資料。現在的資料會先留一份在「版本紀錄」。`, ok: '還原' })) put(b, '已還原備份', '還原備份之前');
      return;
    }
    const c = readCsv(text);
    if (c?.kind === 'records') {
      const dup = c.rows.filter((r) => g.records.some((x) => x.month === r.month)).length;
      if (await confirm({ title: `匯入 ${c.rows.length} 個月的紀錄？`, body: dup ? `其中 ${dup} 個月已經有資料，會以檔案為準。` : '沒有重複的月份。', ok: '匯入' }))
        put({ growth: (s) => ({ records: normalizeRecords([...s.records, ...c.rows]) }) }, `已匯入 ${c.rows.length} 個月`, '匯入紀錄之前');
      return;
    }
    if (c?.kind === 'holdings') {
      if (await confirm({ title: `用檔案裡的 ${c.rows.length} 項取代持倉？`, body: `現在的 ${a.assets.length} 項會換成檔案內容。`, ok: '取代' })) put({ alloc: { assets: c.rows } }, '已匯入持倉', '匯入持倉之前');
      return;
    }
    toast('讀不懂這個檔案。支援備份 JSON、月紀錄 CSV、持倉 CSV');
  };

  if (list)
    return (
      <Sheet title="版本紀錄" desc="每天自動留一份在這台裝置，改錯時可以回到前幾天" onClose={() => setList(null)}>
        {list.length === 0 ? (
          <p className="note">還沒有紀錄，明天打開就會有第一份。</p>
        ) : (
          <div className="menu">
            {list.map((v) => (
              <button
                key={v.at}
                onClick={async () => {
                  if (await confirm({ title: '回到這個版本？', body: '現在的資料會先留一份，隨時可以再換回來。', ok: '回到這個版本' })) put({ growth: v.growth, alloc: v.alloc }, '已回到先前的版本', '回到舊版本之前');
                }}
              >
                <History size={18} />
                <span className="grow">
                  <b>{new Date(v.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</b>
                  <small>
                    {v.reason}・{v.growth.records.length} 個月・{v.alloc.assets.length} 項
                  </small>
                </span>
                {!prefs.privacy && <span className="mut">{wan(totalsOf(v.alloc.assets, v.alloc.refData.usdToTwd).total)}</span>}
              </button>
            ))}
          </div>
        )}
      </Sheet>
    );

  return (
    <Sheet title="設定與資料" onClose={onClose}>
      {!demo && (
        <div className="result">
          <span className="grow">
            <b>{SYNC_TEXT[sync]}</b>
            <br />
            {SYNC_HELP[sync]}
          </span>
          {sync !== 'synced' && sync !== 'saving' && (
            <button className="btn sm" onClick={retry}>
              <RefreshCw size={15} /> 重試
            </button>
          )}
        </div>
      )}
      <div className="set">
        {!demo && (
          <div>
            <span>帳本</span>
            <Seg<Book> label="帳本" value={BOOK} onChange={openBook} options={[{ v: 'me', label: BOOK_LABEL.me }, { v: 'wife', label: BOOK_LABEL.wife }]} />
          </div>
        )}
        <div>
          <span>外觀</span>
          <Seg label="外觀" value={prefs.theme} onChange={(theme) => setPrefs({ theme })} options={[{ v: 'auto', label: '跟隨系統' }, { v: 'light', label: '淺色' }, { v: 'dark', label: '深色' }]} />
        </div>
        <div>
          <span>漲跌顏色</span>
          <Seg label="漲跌顏色" value={prefs.gain} onChange={(gain) => setPrefs({ gain })} options={[{ v: 'green', label: '綠漲紅跌' }, { v: 'red', label: '紅漲綠跌' }]} />
        </div>
      </div>
      <div className="hr" />
      <div className="menu">
        <button onClick={backup}>
          <Download size={18} />
          <span>
            <b>下載完整備份</b>
            <small>一個檔案包含全部資料，可以還原</small>
          </span>
        </button>
        <button onClick={() => file.current?.click()}>
          <FileUp size={18} />
          <span>
            <b>還原或匯入</b>
            <small>備份 JSON、月紀錄 CSV、持倉 CSV，會自動分辨</small>
          </span>
        </button>
        <button onClick={() => setList(versions())}>
          <History size={18} />
          <span>
            <b>版本紀錄</b>
            <small>回到前幾天的資料</small>
          </span>
        </button>
        <button disabled={!g.records.length} onClick={() => downloadCsv('月紀錄', recordsCsv(g.records))}>
          <FileDown size={18} />
          <span>
            <b>匯出月紀錄 CSV</b>
          </span>
        </button>
        <button disabled={!a.assets.length} onClick={() => downloadCsv('持倉', holdingsCsv(a.assets, m.fx))}>
          <FileDown size={18} />
          <span>
            <b>匯出持倉 CSV</b>
          </span>
        </button>
      </div>
      <div className="hr" />
      <div className="menu">
        <button
          onClick={async () => {
            if (await confirm({ title: `清空${demo ? '示範資料' : BOOK_LABEL[BOOK]}？`, body: demo ? undefined : '所有裝置上的這本帳都會變空。會先自動下載一份備份，也會留在版本紀錄。', ok: '清空', danger: true })) {
              if (!demo) backup();
              put({ growth: emptyGrowth(), alloc: { ...emptyAlloc(), refData: { ...a.refData, startYearValue: 0, lastMonthValue: 0 } } }, '已清空', '清空之前');
            }
          }}
        >
          <Trash2 size={18} />
          <span>
            <b>清空這本帳</b>
          </span>
        </button>
        {demo ? (
          <button onClick={() => location.reload()}>
            <RotateCcw size={18} />
            <span>
              <b>重新載入示範資料</b>
            </span>
          </button>
        ) : (
          <button onClick={signOut}>
            <LogOut size={18} />
            <span>
              <b>登出</b>
            </span>
          </button>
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
}
