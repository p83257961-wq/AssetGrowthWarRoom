import type { CloudPort, Raw } from './cloud';
import type { Clash } from './types';
import { ls } from '../config';
import { same, undoFields, undoList } from './merge';

export type SyncStatus =
  | 'connecting' // 還沒讀到雲端
  | 'synced'
  | 'saving'
  | 'offline' // 連不上；改動已存在這台裝置，連線後自動補上
  | 'denied' // 雲端拒絕存取
  | 'error'
  | 'demo';

export interface DocSpec<T extends { clashes: Clash[] }> {
  path: [string, string];
  /** 內容、比對基準、時間都存在這一個鍵，要嘛一起在、要嘛一起不在 */
  metaKey: string;
  /** 加在文件上的版本記號。這台裝置自己存的不用當成舊版的來處理 */
  own: Record<string, unknown>;
  empty: () => T;
  /** 上一版的內容放在另一個鍵，配得上同一份比對基準 */
  readLocal: () => T | null;
  /** 更早的版本留下的內容，沒有比對基準可用 */
  readLegacy?: () => T | null;
  /** 順手寫一份給舊版看，退回舊版時接得上 */
  writeLocal: (s: T) => void;
  /** 只回傳雲端文件裡真的有的欄位 */
  fromCloud: (raw: NonNullable<Raw>) => Partial<T>;
  toCloud: (s: T) => Record<string, unknown>;
  merge: (base: Partial<T> | null, local: T, remote: Partial<T>, preferRemote: boolean, note?: (c: Clash) => void) => T;
  isEmpty: (s: T) => boolean;
  /** 清單類的欄位怎麼認出同一筆，復原時要用 */
  keys: { [K in keyof T]?: (x: never) => string };
  /** 清單裡的一筆怎麼復原 */
  undoItem: (before: unknown, after: unknown, cur: unknown, list: keyof T) => unknown;
  /** 各欄位都還原之後，彼此牽動的再對一次 */
  afterUndo?: (out: T, before: T, after: T, cur: T) => T;
  /** 把合併時對不起來的寫成紙條，跟著文件走，每台裝置都看得到 */
  addClashes: (s: T, found: Clash[]) => T;
}
interface Saved<T> {
  state?: T;
  base: Partial<T> | null;
  editedAt: number;
  /** 送出去卻還沒收到回覆的內容，不確定雲端有沒有收到 */
  tries?: { id: string; state: T }[];
  /** 有還沒上傳的改動。登出前要看，不用把整本帳讀進來比 */
  dirty?: boolean;
  /** 這次存檔的編號，和它是從哪一次的內容改來的。兩個分頁靠這個找出共同的起點 */
  w?: string;
  over?: string;
  /** 比對基準是什麼時候跟雲端拿的 */
  baseAt?: number;
}
/** 別本帳本在這台裝置上有沒有還沒上傳的改動 */
export const unsentIn = (metaKeys: string[]) => metaKeys.some((k) => !!ls.json<Saved<object>>(k)?.dirty);
const newId = () => Math.random().toString(36).slice(2, 10);

const code = (e: unknown) => String((e as { code?: string })?.code ?? (e as Error)?.message ?? e);
/** 等一下再試也沒用的錯誤，要讓使用者知道 */
const FATAL = /invalid-argument|failed-precondition|not-found|out-of-range|data-loss|unimplemented|resource-exhausted/;
const DENIED = /permission-denied|unauthenticated/;
const DEBOUNCE = 700;
/** 沒有人動手，連續自己上傳這麼多次：多半是哪裡對不起來。之後每次隔兩倍久，最久十分鐘，才不會把雲端一天的額度用完 */
const RESTLESS = 12;
const SLOWEST = 6e5;
/** 送出去這麼久沒有回覆，就當作斷線，等一下重送。那次其實有寫成的話，看編號認得出來 */
const PATIENCE = 25000;
const within = <V>(p: Promise<V>, ms: number) => {
  let t: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, no) => {
    t = setTimeout(() => no(Object.assign(new Error('no answer'), { code: 'deadline-exceeded' })), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
};
/** 記得最近幾次存檔的內容，兩個分頁才找得到共同的起點 */
const SEEN = 40;
/** 給舊版看的那一份不急，停手之後再寫 */
const MIRROR = 1500;
/** 雲端文件附著最近幾次寫入的編號，新的在後面 */
const logOf = (raw: Raw): string[] => (Array.isArray(raw?.log) ? raw.log.map(String) : []);
/** 有一台的時鐘快了好幾天，也不能讓它永遠贏 */
const sane = (t: number) => Math.min(t, Date.now() + 5 * 6e4);
const timeOf = (raw: Raw) => sane(Number(raw?.updatedAtClient) || Date.parse(String(raw?.updatedAt ?? '')) || 0);

/** 那一份自己寫的存檔時間。只拿來和同一個網站存的比先後 */
const whenOf = (raw: Raw) =>
  new Date(Date.parse(String(raw?.updatedAt ?? '')) || Number(raw?.updatedAtClient) || 0).toISOString();

/** 空間不夠時，誰可以先讓出來（版本紀錄會登記自己） */
export const spare: { free: (() => boolean) | null } = { free: null };

/**
 * 一份「本機＋雲端」同步文件。
 * 原則：① 沒確認讀到雲端之前，絕不寫雲端 ② 寫入一律先讀最新、合併、再寫
 *       ③ 沒上傳成功的改動記在本機，關掉網頁也不會不見，下次開啟自動補上
 */
export class SyncedDoc<T extends { clashes: Clash[] }> {
  private state: T;
  private base: Partial<T> | null;
  private baseAt = 0;
  /** 使用者最後一次動手改的時間。系統自動更新的不算，才不會贏過別台裝置上手動改的 */
  private editedAt: number;
  private listeners = new Set<() => void>();
  private cloud: CloudPort | null = null;
  private stop: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pushing: Promise<boolean> | null = null;
  /** 上傳途中收到的雲端內容，先放著等上傳有結果再處理 */
  private parked: Raw | undefined;
  /** 手上這份內容包含了雲端的哪幾次寫入 */
  private log: string[] = [];
  /** 上次上傳時讀到的那一份沒有編號（舊網站剛蓋掉）：它是什麼時候存的、我們什麼時候讀到的 */
  private bare = { when: '', at: 0 };
  private tries: { id: string; state: T }[];
  /** 最近幾次存檔的內容（自己的和別的分頁的），新的在後面 */
  private seen: { w: string; state: T }[] = [];
  /** 這個分頁最後一次存檔的編號 */
  private wrote = '';
  private retry = 0;
  private again: ReturnType<typeof setTimeout> | null = null;
  private fails = 0;
  /** 上次有人動手之後，自己上傳了幾次；每閒十分鐘少算一次 */
  private streak = 0;
  private halted = false;
  /** 雲端確認讀到過了沒 */
  hydrated = false;
  status: SyncStatus = 'connecting';
  lastError = '';
  syncedAt = 0;
  /** 這台裝置存不進去（空間滿了）。這時關掉網頁，還沒上傳的改動會不見 */
  unsaved = false;
  private mirror: ReturnType<typeof setTimeout> | null = null;
  /** 比對基準只有同步的時候才會變，不用每次存檔都重寫一遍 */
  private baseText: { of: Partial<T> | null; text: string } = { of: null, text: 'null' };

  constructor(private spec: DocSpec<T>) {
    const saved = ls.json<Saved<T>>(spec.metaKey);
    const fix = (s: Partial<T>) => this.own(s);
    const mine = saved?.state ? fix(saved.state) : spec.readLocal();
    this.state = mine ?? spec.readLegacy?.() ?? spec.empty();
    // 內容讀不到、只剩比對基準時不能拿來比：會被當成「全部刪掉了」，把雲端也清空
    const ok = mine !== null && !!saved?.base;
    // 內容和基準分開存的是上一版留下的，要照上一版的規矩讀
    this.base = ok ? spec.fromCloud({ ...saved!.base, ...(saved!.state ? spec.own : {}) } as NonNullable<Raw>) : null;
    this.baseAt = ok ? (saved!.baseAt ?? 0) : 0;
    this.editedAt = ok ? sane(saved!.editedAt ?? 0) : 0;
    this.tries = ok ? (saved!.tries ?? []).map((t) => ({ id: t.id, state: fix(t.state) })) : [];
    if (saved?.w && mine) this.seen = [{ w: saved.w, state: this.state }];
  }
  private setBase(b: Partial<T>) {
    this.base = b;
    this.baseAt = Date.now();
  }
  /** 這台裝置自己存的內容 */
  private own(s: Partial<T>): T {
    return { ...this.spec.empty(), ...this.spec.fromCloud({ ...s, ...this.spec.own } as NonNullable<Raw>) } as T;
  }
  /** 合併，對不起來的寫成紙條 */
  private fuse(base: Partial<T> | null, local: T, remote: Partial<T>, preferRemote: boolean): T {
    const found: Clash[] = [];
    const out = this.spec.merge(base, local, remote, preferRemote, (c) => found.push(c));
    return this.spec.addClashes(out, found);
  }

  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private emit() {
    this.listeners.forEach((f) => f());
  }
  private setStatus(s: SyncStatus, err = '') {
    if (this.status === s && this.lastError === err) return;
    this.status = s;
    this.lastError = err;
    this.emit();
  }
  private persist() {
    if (this.halted) return;
    const w = newId();
    if (this.baseText.of !== this.base) this.baseText = { of: this.base, text: JSON.stringify(this.base) };
    const { state, editedAt, tries, dirty, baseAt } = this;
    const over = this.seen[this.seen.length - 1]?.w;
    const rest: Omit<Saved<T>, 'base'> = { state, editedAt, tries, dirty, w, over, baseAt };
    const body = `{"base":${this.baseText.text},${JSON.stringify(rest).slice(1)}`;
    let ok = ls.set(this.spec.metaKey, body);
    while (!ok && spare.free?.()) ok = ls.set(this.spec.metaKey, body);
    this.unsaved = !ok;
    if (!ok) return;
    this.wrote = w;
    this.seen = [...this.seen, { w, state }].slice(-SEEN);
    this.mirror ??= setTimeout(this.copyOut, MIRROR);
  }
  private copyOut = () => {
    if (!this.mirror || this.halted) return;
    clearTimeout(this.mirror);
    this.mirror = null;
    this.spec.writeLocal(this.state);
  };
  /** 同一個瀏覽器的另一個分頁存了東西：併進來，兩個分頁才不會互相蓋掉。
      比對的起點是那個分頁動手前的內容，不是雲端的：不然「改了又改回來」會被當成沒改過 */
  fromTab = (key: string | null, value: string | null) => {
    if (key !== this.spec.metaKey || !value) return;
    try {
      const o = JSON.parse(value) as Saved<T>;
      if (!o.state || this.seen.some((x) => x.w === o.w)) return;
      const theirs = this.own(o.state);
      const from = this.seen.find((x) => x.w === o.over)?.state ?? this.older(o) ?? this.state;
      // 一樣晚的話，兩個分頁要挑到同一邊，不然會一直互相換過來
      const newer = o.editedAt === this.editedAt ? (o.w ?? '') > this.wrote : o.editedAt > this.editedAt;
      const next = this.fuse(from, this.state, theirs, newer);
      this.editedAt = Math.max(this.editedAt, o.editedAt);
      if (o.w) this.seen = [...this.seen, { w: o.w, state: theirs }].slice(-SEEN);
      const changed = !same(next, this.state);
      this.state = next;
      // 兩邊剛好同時存：後存的蓋掉了先存的，要把合起來的再存一次
      if (!same(next, theirs)) this.persist();
      if (!changed) return;
      this.emit();
      this.schedule();
    } catch {
      /* 看不懂就不理 */
    }
  };
  /** 找不到共同的起點（隔太久了）：用兩邊比對基準裡比較舊的那一份，它的內容兩邊一定都有 */
  private older(o: Saved<T>): Partial<T> | null {
    if (!o.base || !this.base || (o.baseAt ?? 0) > this.baseAt) return this.base;
    return this.spec.fromCloud({ ...o.base, ...this.spec.own } as NonNullable<Raw>);
  }
  /** 有還沒上傳的改動 */
  get dirty() {
    return this.base ? this.needsPush(this.base) : !this.spec.isEmpty(this.state);
  }
  get connected() {
    return this.cloud !== null;
  }
  /** 連 SDK 都載不下來 */
  fail() {
    this.setStatus('offline');
  }
  /** 這台裝置第一次用新版同步 */
  get firstRun() {
    return this.base === null;
  }

  /** 修改。auto＝系統自己更新的（抓價格、自動月結），兩邊衝突時讓給人手改的 */
  set = (patch: Partial<T> | ((s: T) => Partial<T>), auto = false) => {
    const next = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) };
    if (same(next, this.state)) return;
    // 還沒跟雲端對過就先動手改：以動手前的樣子當基準，之後合併才分得出哪些是新改的
    if (this.base === null) this.base = this.state;
    this.state = next;
    if (!auto) {
      this.editedAt = Date.now();
      this.streak = 0;
    }
    this.persist();
    this.emit();
    this.schedule();
  };
  /** 把某一次改動還原。只還原那一次改的，後來別的地方又改的都留著 */
  undo = (before: T, after: T) => {
    const cur = this.state;
    const out: T = { ...cur };
    for (const k of Object.keys(after) as (keyof T)[]) {
      const [b, a, c] = [before[k], after[k], cur[k]];
      const key = this.spec.keys[k] as ((x: unknown) => string) | undefined;
      if (same(b, a)) continue;
      if (key)
        out[k] = undoList(b as unknown[], a as unknown[], c as unknown[], key, (x, y, z) =>
          this.spec.undoItem(x, y, z, k)
        ) as T[keyof T];
      else if ([b, a, c].every((x) => x && typeof x === 'object' && !Array.isArray(x)))
        out[k] = undoFields(b as object, a as object, c as object) as T[keyof T];
      // 整個拿掉、或本來沒有的（待成交的單子）：之後沒人再動過，就整個放回去
      else if (same(c, a)) out[k] = b;
    }
    this.set(this.spec.afterUndo?.(out, before, after, cur) ?? out);
  };

  connect(cloud: CloudPort) {
    this.cloud = cloud;
    this.stop?.();
    if (this.again) clearTimeout(this.again);
    this.stop = cloud.subscribe(
      this.spec.path,
      (raw) => this.receive(raw),
      (e) => {
        const c = code(e);
        const denied = DENIED.test(c);
        this.setStatus(denied ? 'denied' : FATAL.test(c) ? 'error' : 'offline', c);
        // 監聽一旦出錯就會停掉，要自己重連；被拒絕存取則等使用者處理
        if (!denied) this.again = setTimeout(() => this.connect(cloud), Math.min(60000, 4000 * 2 ** this.fails++));
      },
      () => this.setStatus('offline')
    );
  }
  /** 停下來，之後什麼都不再寫。要把這台裝置的資料清掉之前用：不然還在路上的那次存檔會把整本帳寫回來 */
  halt() {
    this.halted = true;
    this.stop?.();
    this.stop = null;
    for (const t of [this.timer, this.again, this.mirror]) if (t) clearTimeout(t);
    this.timer = this.again = this.mirror = null;
  }

  /** 合併基準。沒收到回覆、但雲端的編號裡有那一次 → 其實寫成功了，我們那時的改動已經在裡面，以送出的內容為準 */
  private baseFor(raw: Raw): Partial<T> | null {
    const log = logOf(raw);
    return [...this.tries].reverse().find((t) => log.includes(t.id))?.state ?? this.base;
  }

  private receive(raw: Raw) {
    if (this.halted) return;
    // 自己寫的內容可能比「寫入成功」更早繞回來。這時就合併，會把上傳途中按的「復原」蓋掉
    if (this.pushing) return void (this.parked = raw);
    this.hydrated = true;
    this.fails = 0;
    if (raw) {
      const log = logOf(raw);
      const at = this.log.indexOf(log[log.length - 1]);
      // 慢網路時通知會遲到。比手上還舊的不理，不然畫面會先跳回舊數字再跳回來。
      // 舊網站蓋掉的沒有編號：剛才上傳時讀到的就是它（或更早的），也是遲到的
      const bare = !log.length && Date.now() - this.bare.at < PATIENCE && whenOf(raw) <= this.bare.when;
      const late = bare || (at >= 0 && at < this.log.length - 1);
      if (!late) {
        const remote = this.spec.fromCloud(raw);
        // 第一次用新版（沒有基準）：和舊版一樣以雲端為準
        const base = this.baseFor(raw) ?? this.state;
        const merged = this.fuse(base, this.state, remote, timeOf(raw) >= this.editedAt);
        this.setBase(remote);
        this.log = log;
        if (this.tries.some((t) => log.includes(t.id))) this.tries = [];
        if (!same(merged, this.state)) this.state = merged;
        this.persist();
      }
      this.syncedAt = Date.now();
      if (this.needsPush(this.base ?? {})) this.schedule();
      else this.status = 'synced';
      this.lastError = '';
      this.emit();
    } else {
      // 雲端確定沒有這份文件：有本機資料才建立，空的就不寫
      this.setBase({});
      this.persist();
      if (!this.spec.isEmpty(this.state)) this.schedule();
      else this.status = 'synced';
      this.emit();
    }
  }

  /** 和雲端有沒有差。雲端沒有的欄位，我們這邊也是預設值就不算 */
  private needsPush(remote: Partial<T>, state = this.state) {
    const s = state as Record<string, unknown>;
    const r = remote as Record<string, unknown>;
    const e = this.spec.empty() as Record<string, unknown>;
    return Object.keys(s).some((k) => (r[k] === undefined ? !same(s[k], e[k]) : !same(s[k], r[k])));
  }

  private schedule(delay = DEBOUNCE) {
    if (!this.cloud || this.halted) return;
    if (!this.hydrated) return; // 還沒讀到雲端：先存本機，讀到後 receive() 會接手
    if (this.timer) clearTimeout(this.timer);
    this.setStatus('saving');
    const idle = Math.floor((Date.now() - this.syncedAt) / SLOWEST);
    this.streak = Math.max(0, this.streak - Math.max(0, idle));
    const slow = Math.min(SLOWEST, delay * 2 ** Math.max(0, this.streak - RESTLESS));
    this.timer = setTimeout(() => void this.push(), slow);
  }

  /** 立即上傳（切到背景、關閉頁面前） */
  flush = () => {
    this.copyOut();
    if (this.timer && !this.pushing) {
      clearTimeout(this.timer);
      void this.push();
    }
  };
  private idle = new Set<() => void>();
  /** 等手上的改動送完（最多等 ms 毫秒），換帳本或登出前用 */
  settle = (ms = 2500) =>
    new Promise<void>((done) => {
      if (!this.timer && !this.pushing) return done();
      const end = () => {
        this.idle.delete(end);
        done();
      };
      this.idle.add(end);
      setTimeout(end, ms);
      this.flush();
    });
  /** 手動重試 */
  sync = () => {
    if (!this.cloud) return;
    if (!this.hydrated) this.connect(this.cloud);
    else this.schedule(0);
  };
  /** 直接跟伺服器要最新的內容，還沒送的也一起送。自動記帳之前一定要先做，不能拿電腦睡著前的舊資料來算 */
  refresh = async (ms = 12000): Promise<boolean> => {
    if (!this.cloud || !this.hydrated) return false;
    if (this.pushing) await this.pushing;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    let late: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((r) => (late = setTimeout(() => r(false), ms)));
    const ok = await Promise.race([this.run(), timeout]);
    clearTimeout(late);
    return ok;
  };

  private async push() {
    this.timer = null;
    if (!this.cloud || !this.hydrated) return;
    if (this.pushing) return void this.schedule();
    await this.run();
  }
  private run(): Promise<boolean> {
    if (this.pushing) return this.pushing;
    this.pushing = this.upload().then((ok) => {
      this.pushing = null;
      const raw = this.parked;
      this.parked = undefined;
      if (raw !== undefined) this.receive(raw);
      this.idle.forEach((f) => f());
      return ok;
    });
    return this.pushing;
  }

  private async upload(): Promise<boolean> {
    if (!this.cloud) return false;
    const sent = this.state;
    const editedAt = this.editedAt;
    try {
      const send = this.cloud.transact(this.spec.path, (raw) => {
        const remote = raw ? this.spec.fromCloud(raw) : {};
        const remoteAt = timeOf(raw);
        const merged = this.fuse(this.baseFor(raw) ?? sent, sent, remote, remoteAt > editedAt);
        // 雲端還沒有這份文件、手上也是空的，就不要去建立
        if (!this.needsPush(remote, merged) || (!raw && this.spec.isEmpty(merged)))
          return { write: null, result: { done: merged, log: logOf(raw), bare: '', wrote: false } };
        const id = newId();
        const log = [...logOf(raw), id].slice(-8);
        // 記的是「我們送出時的內容」，不是合併結果：下次比對時，合併進來的別人的改動才不會被當成我們改回去
        this.tries = [...this.tries, { id, state: sent }].slice(-4);
        this.persist();
        // 記「最後修改時間」而不是上傳時間：離線改完晚點才上傳，也能跟別台公平比先後
        return {
          write: { ...this.spec.toCloud(merged), updatedAtClient: Math.max(editedAt, remoteAt), log },
          result: { done: merged, log, bare: raw && !logOf(raw).length ? whenOf(raw) : '', wrote: true },
        };
      });
      const { done, log, bare, wrote } = await within(send, PATIENCE);
      if (wrote) this.streak++;
      if (bare) this.bare = { when: bare, at: Date.now() };
      // 上傳途中又改了東西：以剛上傳的內容為基準，把新改動疊回去
      this.state = same(this.state, sent) ? done : this.fuse(sent, this.state, done, false);
      this.setBase(done);
      this.log = log;
      this.tries = [];
      this.retry = 0;
      this.syncedAt = Date.now();
      this.persist();
      if (!same(this.state, done)) this.schedule();
      else this.status = 'synced';
      this.lastError = '';
      this.emit();
      return true;
    } catch (e) {
      const c = code(e);
      if (DENIED.test(c)) {
        this.setStatus('denied', c);
        return false;
      }
      const fatal = FATAL.test(c);
      this.setStatus(fatal ? 'error' : 'offline', c);
      // 不是網路的問題，一直重送也沒用，隔久一點再試
      const wait = fatal ? 3e5 : Math.min(60000, 3000 * 2 ** this.retry++);
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.push(), wait);
      return false;
    }
  }
}
