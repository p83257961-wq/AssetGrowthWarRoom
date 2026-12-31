import type { AllocDoc, GrowthDoc } from './types';
import { clock } from './clock';
import { rebase, rollMonth } from './edit';
import { withGone } from './fuse';
import { dropDead, evenOut, healFlows, matchTrades, relink, squareFlows, tie, type Books } from './pair';
import { tick } from './qty';
import type { SyncedDoc } from './store';
import { putAlloc } from './transfer';

/** 要換成什麼。沒給的那一份不動 */
export interface Patch {
  growth?: Partial<GrowthDoc> | ((s: GrowthDoc) => Partial<GrowthDoc>) | null;
  alloc?: Partial<AllocDoc> | null;
}

/* 兩份文件一起用的動作：改了什麼、怎麼復原、別台裝置重複記的怎麼對平。畫面和測試走同一條路。
   什麼時候對帳，只有兩種：
   ① 內容有變（自己改的、別台送來的）→ tidy：dropDead 拿掉已經刪掉的，matchTrades 買賣紀錄照實際的，
      evenOut 重填時多算的扣回來，squareFlows 存提款照持倉的金額
   ② 自己動手改、每天自動月結之前 → healFlows 補上只送到一半的
   原則都是以持倉為準 */
export class Session {
  private busy = false;
  constructor(
    readonly growth: SyncedDoc<GrowthDoc>,
    readonly alloc: SyncedDoc<AllocDoc>
  ) {}
  get = (): Books => ({ g: this.growth.get(), a: this.alloc.get() });

  /** 兩份都改完才對帳：只改到一半就對，會把還沒放回去的當成不要的 */
  private both(fn: () => void) {
    const was = this.busy;
    this.busy = true;
    try {
      fn();
    } finally {
      this.busy = was;
    }
    this.check();
  }
  private check = () => {
    if (this.busy || !this.growth.hydrated || !this.alloc.hydrated) return;
    this.busy = true;
    try {
      this.tidy();
    } finally {
      this.busy = false;
    }
  };
  /** 內容一有變就對帳。回傳「不用再看了」 */
  watch(): () => void {
    const off = [this.growth.subscribe(this.check), this.alloc.subscribe(this.check)];
    return () => off.forEach((f) => f());
  }

  /** 做一件事，回傳「復原」。只還原這件事改到的，別台裝置同時改的都留著 */
  act = (fn: () => void): (() => void) => {
    const was = this.get();
    this.both(fn);
    const now = this.get();
    return () =>
      this.both(() => {
        this.growth.undo(was.g, now.g);
        this.alloc.undo(was.a, now.a);
      });
  };
  /** 動到錢的改動。換月之後第一次動手：先把月底的樣子記下來，再改。f 回傳 null＝沒有改成 */
  edit = (f: (d: Books) => Books | null, now = new Date()): (() => void) | null => {
    if (!clock.off) this.alloc.set((s) => rollMonth(s, now), true);
    // 別台只送到一半的先補上：接著如果是月結，那筆錢才會算在對的月份。買賣紀錄也先對好，改和刪才退得準
    this.growth.set((g) => matchTrades(healFlows({ g, a: this.alloc.get() })).g, true);
    const d = this.get();
    tick(withGone(d.a), Math.max(0, ...d.g.trades.map((t) => t.w ?? 0), ...d.g.flows.map((x) => x.w ?? 0)));
    const next = f(d);
    if (!next) return null;
    const { g, a: made } = tie(d, next);
    const a = rebase(made);
    return this.act(() => {
      this.growth.set(g);
      this.alloc.set(a);
    });
  };
  /** 還原備份、匯入：換成檔案裡的樣子，回傳「復原」 */
  put = (v: Patch): (() => void) =>
    this.act(() => {
      if (v.growth) this.growth.set(v.growth);
      const { alloc } = v;
      if (!alloc) return;
      this.alloc.set((s) => putAlloc(s, alloc));
      this.growth.set((g) => relink({ g, a: this.alloc.get() }).g);
    });
  /** 兩台裝置重複記的扣掉。每次內容有變就做一次，沒事就什麼都不動。
      兩份文件是分開送的：都到齊了才對金額，不然會把只到一半的當成對不起來 */
  tidy = () =>
    this.growth.set((g) => {
      const d = evenOut(matchTrades(dropDead({ g, a: this.alloc.get() })));
      return this.growth.status === 'synced' && this.alloc.status === 'synced' ? squareFlows(d).g : d.g;
    }, true);
}
