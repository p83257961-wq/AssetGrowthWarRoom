import { DEMO, openBook, type Book } from './config';
import { firebasePort } from './data/cloud';
import { createAlloc, createGrowth } from './data/docs';
import { Session } from './data/session';
import type { SyncStatus } from './data/store';

/* 目前打開的這本帳，整個網站共用一份 */
export const book = new Session(createGrowth(), createAlloc());
export const { growth, alloc } = book;

/** 連上雲端；SDK 下載失敗時可以重來 */
export async function connectCloud() {
  try {
    const p = await firebasePort();
    growth.connect(p);
    alloc.connect(p);
  } catch {
    growth.fail();
    alloc.fail();
  }
}
export const retrySync = () => {
  if (growth.connected) {
    growth.sync();
    alloc.sync();
  } else void connectCloud();
};
/** 等手上的改動都送完 */
export const settle = () => Promise.all([growth.settle(), alloc.settle()]);
export const changeBook = (b: Book) => void settle().then(() => openBook(b));

export const listen = (f: () => void) => {
  const x = growth.subscribe(f);
  const y = alloc.subscribe(f);
  return () => {
    x();
    y();
  };
};
const ORDER: SyncStatus[] = ['denied', 'error', 'offline', 'connecting', 'saving', 'synced', 'demo'];
/** 兩份文件裡比較糟的那個狀態 */
export const syncStatus = () => ORDER.find((s) => s === growth.status || s === alloc.status) as SyncStatus;

if (!DEMO) {
  // 同一個瀏覽器開兩個分頁：另一個分頁存的東西併進來
  addEventListener('storage', (e) => {
    growth.fromTab(e.key, e.newValue);
    alloc.fromTab(e.key, e.newValue);
  });
  book.watch();
}
