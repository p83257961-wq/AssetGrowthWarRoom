import { createContext, useContext, useEffect } from 'react';
import type { AllocDoc, Clash, GrowthDoc } from './data/types';
import { landOn } from './ui/bits';
import type { Model } from './data/model';
import type { Books } from './data/edit';
import type { PlanMode } from './data/plan';
import type { OddPrice } from './data/quotes';
import type { Patch } from './data/session';

export type Tab = 'home' | 'alloc' | 'perf' | 'future';
export type SheetState =
  /** focus＝打開就停在這一列；cash＝只改現金帳戶的餘額 */
  | { k: 'update'; draft?: Record<string, string>; focus?: string; cash?: boolean }
  /** only＝只處理這一檔；order＝打開之前放著等成交的那張單 */
  | { k: 'plan'; mode?: PlanMode; amount?: number; only?: string; order?: boolean }
  /** 存起來、還沒成交的那張單子 */
  | { k: 'order' }
  | { k: 'targets' }
  /** 核對股數：推算出來的那幾檔，一次改成確切的數字 */
  | { k: 'counts' }
  | { k: 'record'; month?: string }
  | {
      k: 'asset';
      id?: string;
      category?: string;
      /** 從「買了新的一檔」來的：錢多半是帳裡的現金 */
      bought?: boolean;
      /** 連續新增時，每一次都是一張新的表單 */
      n?: number;
      /** 打開就停在定期定額 */
      dca?: boolean;
    }
  /** 最近一天每一檔的漲跌 */
  | { k: 'day' }
  /** asset＝只看這一檔的買賣 */
  | { k: 'flows'; tab?: 'flows' | 'trades'; asset?: string }
  | { k: 'dividend' }
  | { k: 'goal'; focus?: 'exp' }
  | { k: 'fx' }
  | { k: 'auto' }
  /** 新增一筆定期定額：先選是哪一檔 */
  | { k: 'dca' }
  | { k: 'month'; month: string }
  | { k: 'more'; restore?: boolean };

export interface AppCtx {
  g: GrowthDoc;
  a: AllocDoc;
  m: Model;
  setG: (p: Partial<GrowthDoc> | ((s: GrowthDoc) => Partial<GrowthDoc>)) => void;
  setA: (p: Partial<AllocDoc> | ((s: AllocDoc) => Partial<AllocDoc>)) => void;
  /** 做一件事，回傳「復原」 */
  act: (fn: () => void) => () => void;
  /** 還原備份、匯入：換成檔案裡的樣子，回傳「復原」 */
  restore: (v: Patch) => () => void;
  /** 動到錢的改動：整本帳一起換，回傳「復原」。null＝沒做成（要改的東西已經不在了） */
  edit: (f: (d: Books) => Books | null) => (() => void) | null;
  /** 價格怪怪的、等使用者確認的標的。確認過（價格換成新的）就不會再列 */
  odd: OddPrice[];
  /** 這次先不用新價格：收起來，下次抓到再看 */
  dropOdd: (id: string) => void;
  /** 抓到的匯率差太多，還沒套用的那個數字 */
  oddFx: number | null;
  setFx: (v: number) => void;
  dropFx: () => void;
  open: (s: SheetState | null) => void;
  /** 換頁。at＝到了之後停在哪一塊（那張卡片的 id，或圖要先切到哪一種） */
  go: (t: Tab, at?: string) => void;
  /** 剛才那次換頁要停在哪裡 */
  spot: string;
  refreshFx: (force?: boolean) => Promise<number | null>;
  /** 正在抓股價 */
  quoting: boolean;
  /** 抓最新價格，順便把該自動做的都做完，做完說一聲 */
  refresh: () => Promise<void>;
  /** 安靜地再抓一次：剛確認過價格、拆股，月底價和月結要馬上跟著對 */
  recheck: () => void;
  /** 不再提醒這件事 */
  hide: (key: string) => void;
  /** 這個月先不提 */
  later: (key: string) => void;
  /** 按過「不再提醒」的有幾件；bring 全部叫回來 */
  hidden: number;
  bring: () => void;
  /** 兩台裝置填得不一樣的那筆，看過了 */
  settleClash: (c: Clash) => void;
  backup: () => void;
  demo: boolean;
}
export const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => useContext(Ctx) as AppCtx;
/** 從別頁點過來的：直接捲到那張卡片，不要讓他自己找 */
export function useLanding() {
  const { spot } = useApp();
  useEffect(() => {
    if (spot && !landOn(spot)) document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
  }, [spot]);
}
