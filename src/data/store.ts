import type { CloudPort, Raw } from './cloud';
import { ls } from '../config';
import { same } from './merge';

export type SyncStatus =
  | 'connecting' // 還沒讀到雲端
  | 'synced'
  | 'saving'
  | 'offline' // 連不上；改動已存在這台裝置，連線後自動補上
  | 'denied' // 雲端拒絕存取
  | 'error'
  | 'demo';

export interface DocSpec<T extends object> {
  path: [string, string];
  /** 上次同步的內容，用來判斷兩邊各改了什麼 */
  metaKey: string;
  empty: () => T;
  readLocal: () => T | null;
  writeLocal: (s: T) => void;
  /** 只回傳雲端文件裡真的有的欄位 */
  fromCloud: (raw: NonNullable<Raw>) => Partial<T>;
  toCloud: (s: T) => Record<string, unknown>;
  merge: (base: Partial<T> | null, local: T, remote: Partial<T>, preferRemote: boolean) => T;
  isEmpty: (s: T) => boolean;
}
interface Meta<T> {
  base: Partial<T> | null;
  editedAt: number;
}

const code = (e: unknown) => String((e as { code?: string })?.code ?? (e as Error)?.message ?? e);
const DEBOUNCE = 700;
/** 雲端文件附著最近幾次寫入的編號，新的在後面 */
const logOf = (raw: Raw): string[] => (Array.isArray(raw?.log) ? raw.log.map(String) : []);
const timeOf = (raw: Raw) => Number(raw?.updatedAtClient) || Date.parse(String(raw?.updatedAt ?? '')) || 0;

/**
 * 一份「本機＋雲端」同步文件。
 * 原則：① 沒確認讀到雲端之前，絕不寫雲端 ② 寫入一律先讀最新、合併、再寫
 *       ③ 沒上傳成功的改動記在本機，關掉網頁也不會不見，下次開啟自動補上
 */
export class SyncedDoc<T extends object> {
  private state: T;
  private base: Partial<T> | null;
  private editedAt: number;
  private listeners = new Set<() => void>();
  private cloud: CloudPort | null = null;
  private stop: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pushing = false;
  /** 上傳途中收到的雲端內容，先放著等上傳有結果再處理 */
  private parked: Raw | undefined;
  /** 手上這份內容包含了雲端的哪幾次寫入 */
  private log: string[] = [];
  /** 送出去卻還沒收到回覆的內容，不確定雲端有沒有收到 */
  private tries: { id: string; state: T }[] = [];
  private retry = 0;
  private again: ReturnType<typeof setTimeout> | null = null;
  private fails = 0;
  /** 雲端確認讀到過了沒 */
  hydrated = false;
  status: SyncStatus = 'connecting';
  lastError = '';
  syncedAt = 0;

  constructor(private spec: DocSpec<T>) {
    this.state = spec.readLocal() ?? spec.empty();
    const meta = ls.json<Meta<T>>(spec.metaKey);
    // 基準也走一次讀取的整理，換版本後欄位有增減才比得對
    this.base = meta?.base ? spec.fromCloud(meta.base as NonNullable<Raw>) : null;
    this.editedAt = meta?.editedAt ?? 0;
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
    this.spec.writeLocal(this.state);
    ls.set(this.spec.metaKey, JSON.stringify({ base: this.base, editedAt: this.editedAt } satisfies Meta<T>));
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

  /** 使用者的修改 */
  set = (patch: Partial<T> | ((s: T) => Partial<T>)) => {
    const next = { ...this.state, ...(typeof patch === 'function' ? patch(this.state) : patch) };
    if (same(next, this.state)) return;
    // 還沒跟雲端對過就先動手改：以動手前的樣子當基準，之後合併才分得出哪些是新改的
    if (this.base === null) this.base = this.state;
    this.state = next;
    this.editedAt = Date.now();
    this.persist();
    this.emit();
    this.schedule();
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
        const denied = /permission-denied|unauthenticated/.test(c);
        this.setStatus(denied ? 'denied' : /unavailable|network|internal/.test(c) ? 'offline' : 'error', c);
        // 監聽一旦出錯就會停掉，要自己重連；被拒絕存取則等使用者處理
        if (!denied) this.again = setTimeout(() => this.connect(cloud), Math.min(60000, 4000 * 2 ** this.fails++));
      },
      () => this.setStatus('offline')
    );
  }
  disconnect() {
    this.stop?.();
    this.stop = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.again) clearTimeout(this.again);
  }

  /** 合併基準。沒收到回覆、但雲端的編號裡有那一次 → 其實寫成功了，以那次的內容為準 */
  private baseFor(raw: Raw): Partial<T> | null {
    const log = logOf(raw);
    return [...this.tries].reverse().find((t) => log.includes(t.id))?.state ?? this.base;
  }

  private receive(raw: Raw) {
    // 自己寫的內容可能比「寫入成功」更早繞回來。這時就合併，會把上傳途中按的「復原」蓋掉
    if (this.pushing) return void (this.parked = raw);
    this.hydrated = true;
    this.fails = 0;
    if (raw) {
      const log = logOf(raw);
      const at = this.log.indexOf(log[log.length - 1]);
      // 慢網路時通知會遲到。比手上還舊的不理，不然畫面會先跳回舊數字再跳回來
      const late = at >= 0 && at < this.log.length - 1;
      if (!late) {
        const remote = this.spec.fromCloud(raw);
        // 第一次用新版（沒有基準）：和舊版一樣以雲端為準
        const merged = this.spec.merge(this.baseFor(raw) ?? this.state, this.state, remote, timeOf(raw) >= this.editedAt);
        this.base = remote;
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
      this.base = {};
      this.persist();
      if (!this.spec.isEmpty(this.state)) this.schedule();
      else this.status = 'synced';
      this.emit();
    }
  }

  private needsPush(remote: Partial<T>) {
    const s = this.state as Record<string, unknown>;
    const r = remote as Record<string, unknown>;
    const e = this.spec.empty() as Record<string, unknown>;
    return Object.keys(s).some((k) => (r[k] === undefined ? !same(s[k], e[k]) : !same(s[k], r[k])));
  }

  private schedule(delay = DEBOUNCE) {
    if (!this.cloud) return;
    if (!this.hydrated) return; // 還沒讀到雲端：先存本機，讀到後 receive() 會接手
    if (this.timer) clearTimeout(this.timer);
    this.setStatus('saving');
    this.timer = setTimeout(() => void this.push(), delay);
  }

  /** 立即上傳（切到背景、關閉頁面前） */
  flush = () => {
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

  private async push() {
    this.timer = null;
    if (!this.cloud || !this.hydrated) return;
    if (this.pushing) return void this.schedule();
    this.pushing = true;
    await this.upload();
    this.pushing = false;
    const raw = this.parked;
    this.parked = undefined;
    if (raw !== undefined) this.receive(raw);
    this.idle.forEach((f) => f());
  }

  private async upload() {
    if (!this.cloud) return;
    const sent = this.state;
    const editedAt = this.editedAt;
    try {
      const { done, log } = await this.cloud.transact(this.spec.path, (raw) => {
        const remote = raw ? this.spec.fromCloud(raw) : {};
        const remoteAt = timeOf(raw);
        const merged = this.spec.merge(this.baseFor(raw) ?? sent, sent, remote, remoteAt > editedAt);
        const r = remote as Record<string, unknown>;
        if (Object.entries(merged).every(([k, v]) => same(v, r[k]))) return { write: null, result: { done: merged, log: logOf(raw) } };
        const id = Math.random().toString(36).slice(2, 10);
        const log = [...logOf(raw), id].slice(-8);
        this.tries = [...this.tries, { id, state: merged }].slice(-6);
        // 記「最後修改時間」而不是上傳時間：離線改完晚點才上傳，也能跟別台公平比先後
        return { write: { ...this.spec.toCloud(merged), updatedAtClient: Math.max(editedAt, remoteAt), log }, result: { done: merged, log } };
      });
      // 上傳途中又改了東西：以剛上傳的內容為基準，把新改動疊回去
      this.state = same(this.state, sent) ? done : this.spec.merge(sent, this.state, done, false);
      this.base = done;
      this.log = log;
      this.tries = [];
      this.retry = 0;
      this.syncedAt = Date.now();
      this.persist();
      if (!same(this.state, done)) this.schedule();
      else {
        this.status = 'synced';
        this.lastError = '';
        this.emit();
      }
    } catch (e) {
      const c = code(e);
      if (/permission-denied|unauthenticated/.test(c)) return this.setStatus('denied', c);
      this.setStatus('offline', c);
      const wait = Math.min(60000, 3000 * 2 ** this.retry++);
      this.timer = setTimeout(() => void this.push(), wait);
    }
  }
}
