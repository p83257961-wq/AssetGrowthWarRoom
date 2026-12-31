/* 這台裝置的時間準不準。日期錯了，月結和快照就會記到別的月份去，別台也會以為那個月已經做過了 */

export interface Clock {
  /** 差了一天以上 */
  off: boolean;
  /** 對過時，確定是準的 */
  sure: boolean;
}
export const clock: Clock = { off: false, sure: false };

/** 跟網站的伺服器對時。問不到就當作沒問題 */
export async function checkClock(): Promise<void> {
  try {
    const r = await fetch('/robots.txt', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(6000) });
    const t = Date.parse(r.headers.get('date') ?? '');
    if (!(t > 0)) return;
    // 檔案可能是快取的：有的伺服器寫的是當初存進快取的時間，要再加上放了多久
    const age = (Number(r.headers.get('age')) || 0) * 1000;
    clock.off = Math.min(Math.abs(Date.now() - t), Math.abs(Date.now() - t - age)) > 864e5;
    clock.sure = !clock.off;
  } catch {
    /* 沒有網路，下次再對 */
  }
}
