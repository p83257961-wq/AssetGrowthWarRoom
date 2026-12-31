import { useState } from 'react';
import { useApp } from '../ctx';
import { BOOK, BOOK_LABEL, type Book } from '../config';
import { totalsOf } from '../data/alloc';
import { wan } from '../data/format';
import { saveVersion } from '../data/history';
import type { Patch } from '../data/session';
import { parseBackup, putHoldings, putRecords, readCsv, type Restored } from '../data/transfer';
import { confirm, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

export const when = (t: number) =>
  new Date(t)
    .toLocaleString('zh-TW', {
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    // 全形括號後面不用再空一格
    .replace('） ', '）');

const WAIT = '還沒讀到雲端的資料，現在換掉會蓋掉別台裝置的更新。等「設定與資料」最上面寫「已同步」再試一次。';

/** 還原備份、匯入 CSV、回到舊版本：蓋掉之前一定先留一份，留不成就先問。ready＝已經讀到雲端最新的內容 */
export function useRestore(ready: boolean, onDone: () => void) {
  const { g, a, m, restore, recheck, refreshFx } = useApp();
  const mask = useMask();
  const [trouble, setTrouble] = useState<string[] | null>(null);

  const put = async (v: Patch, text: string, reason: string) => {
    if (!ready) return setTrouble([WAIT]);
    if (
      !saveVersion(reason, g, a) &&
      !(await confirm({
        title: '這台裝置空間滿了',
        body: '沒辦法先留一份現在的資料。建議先下載備份再做；要直接繼續嗎？',
        ok: '繼續',
        no: '先不要',
        danger: true,
      }))
    )
      return;
    toast(text, restore(v));
    // 檔案裡的價格和匯率是那時候的：馬上抓新的，不要等到下一次檢查
    void refreshFx();
    recheck();
    onDone();
  };
  /** 說清楚檔案裡是什麼、會蓋掉什麼，才問要不要還原 */
  const askRestore = (b: Restored) => {
    const worth = b.alloc
      ? totalsOf(b.alloc.assets, b.alloc.refData?.usdToTwd ?? m.fx).total
      : (b.growth?.records[b.growth.records.length - 1]?.totalAssets ?? 0);
    const has = [b.growth && `${b.growth.records.length} 個月`, b.alloc && `${b.alloc.assets.length} 項資產`]
      .filter(Boolean)
      .join('、');
    const other = b.book && b.book !== BOOK;
    return confirm({
      title: other ? `這是「${BOOK_LABEL[b.book as Book]}」的備份` : '還原這份備份？',
      body: (
        <>
          <p>
            備份{b.at ? `：${when(b.at)}` : '沒有寫日期'}，總資產 {mask(wan(worth))}，{has}
          </p>
          <p>
            現在的「{BOOK_LABEL[BOOK]}」：總資產 {mask(wan(m.total))}，{g.records.length} 個月、{a.assets.length} 項資產
          </p>
          <p>
            {other
              ? `還原之後，「${BOOK_LABEL[BOOK]}」會變成「${BOOK_LABEL[b.book as Book]}」的內容。`
              : '現在的資料會被取代，會先留一份在「版本紀錄」。'}
          </p>
        </>
      ),
      ok: other ? '還是要還原到這本' : '還原',
      no: '不要還原',
      danger: !!other,
    });
  };
  const csv = async (text: string): Promise<boolean> => {
    const c = readCsv(text, a.assets);
    if (!c) return false;
    if (c.bad.length) {
      const more = c.bad.length > 6 ? [`還有 ${c.bad.length - 6} 格`] : [];
      setTrouble([`有 ${c.bad.length} 格看不懂，還沒匯入。改好檔案再試一次：`, ...c.bad.slice(0, 6), ...more]);
    } else if (c.kind === 'records') {
      const dup = c.rows.filter((r) => g.records.some((x) => x.month === r.month)).length;
      const yes = await confirm({
        title: `匯入 ${c.rows.length} 個月的紀錄？`,
        body: dup ? `其中 ${dup} 個月已經有資料，會以檔案為準。` : '沒有重複的月份。',
        ok: '匯入',
        no: '不要匯入',
      });
      if (yes)
        await put(
          { growth: (s) => ({ records: putRecords(s.records, c.rows) }) },
          `已匯入 ${c.rows.length} 個月`,
          '匯入紀錄之前'
        );
    } else {
      const same = c.rows.filter((r) => a.assets.some((x) => x.id === r.id)).length;
      const lost = a.assets.length - same;
      const yes = await confirm({
        title: `換成檔案裡的 ${c.rows.length} 項資產？`,
        body: `現在有 ${a.assets.length} 項，其中 ${same} 項會更新${lost ? `，另外 ${lost} 項檔案裡沒有，會被拿掉` : ''}。`,
        ok: '換成檔案的',
        no: '不要換',
        danger: lost > 0,
      });
      if (yes)
        await put(
          { alloc: { assets: putHoldings(a.assets, c.rows) } },
          `已換成檔案裡的 ${c.rows.length} 項`,
          '匯入資產之前'
        );
    }
    return true;
  };
  /** 選了一個檔案：自動分辨是備份、每月紀錄還是資產清單 */
  const pick = async (f: File) => {
    setTrouble(null);
    if (!ready) return setTrouble([WAIT]);
    const text = await f.text();
    const b = parseBackup(text);
    if (b) {
      if (await askRestore(b)) await put({ growth: b.growth, alloc: b.alloc }, '已還原備份', '還原備份之前');
    } else if (!(await csv(text)))
      setTrouble(['讀不懂這個檔案。可以用的有：這裡下載的備份檔、每月紀錄 CSV、資產清單 CSV。']);
  };
  return { put, pick, trouble };
}
