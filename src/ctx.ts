import { createContext, useContext } from 'react';
import type { AllocDoc, GrowthDoc } from './data/types';
import type { Model } from './data/model';
import type { PlanMode } from './data/plan';
import type { Snapshot } from './data/types';

export type Tab = 'home' | 'alloc' | 'perf' | 'future';
export type SheetState =
  | { k: 'update' }
  | { k: 'plan'; mode?: PlanMode }
  | { k: 'record'; month?: string }
  | { k: 'asset'; id?: string; category?: string }
  | { k: 'flows' }
  | { k: 'goal' }
  | { k: 'fx' }
  | { k: 'auto' }
  | { k: 'snap'; snap: Snapshot }
  | { k: 'more' };

export interface AppCtx {
  g: GrowthDoc;
  a: AllocDoc;
  m: Model;
  setG: (p: Partial<GrowthDoc> | ((s: GrowthDoc) => Partial<GrowthDoc>)) => void;
  setA: (p: Partial<AllocDoc> | ((s: AllocDoc) => Partial<AllocDoc>)) => void;
  open: (s: SheetState | null) => void;
  go: (t: Tab) => void;
  refreshFx: (force?: boolean) => Promise<number | null>;
  /** 正在抓股價 */
  quoting: boolean;
  /** 抓最新股價，回傳沒抓到的名稱 */
  refreshQuotes: () => Promise<string[]>;
  /** 不再提醒這件事 */
  hide: (key: string) => void;
  backup: () => void;
  demo: boolean;
}
export const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => useContext(Ctx) as AppCtx;
