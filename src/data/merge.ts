/* 三方合併：以「上次同步的內容」為基準，比較這台裝置和雲端各改了什麼。
   兩邊改不同的東西 → 都留；改同一個 → 用比較晚改的那個；一邊刪一邊改 → 留修改的，
   牽涉到錢的（資產、月結、存提款）另外有自己的規則，見 fuse。 */

/** 帳本裡的東西改了就是換一個新的，同一個物件算過一次就好（十年的紀錄每次都重算會卡） */
const seen = new WeakMap<object, string>();
export function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  const had = seen.get(v);
  if (had !== undefined) return had;
  const o = v as Record<string, unknown>;
  const text = Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : `{${Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
        .join(',')}}`;
  seen.set(v, text);
  return text;
}
export const same = (a: unknown, b: unknown) => a === b || stable(a) === stable(b);

export function mergeValue<T>(base: T | undefined, local: T, remote: T, preferRemote: boolean): T {
  if (same(local, remote)) return local;
  if (base !== undefined) {
    if (same(local, base)) return remote;
    if (same(remote, base)) return local;
  }
  return preferRemote ? remote : local;
}

/** 同一筆兩邊都改過：逐欄比，誰改了用誰的；同一欄都改才看先後。沒有這個欄位也算一種值 */
export function mergeFields<T extends object>(base: T | undefined, local: T, remote: T, preferRemote: boolean): T {
  if (!base) return preferRemote ? remote : local;
  const b = base as Record<string, unknown>,
    l = local as Record<string, unknown>,
    r = remote as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
    const v = same(l[k], r[k]) ? l[k] : same(l[k], b[k]) ? r[k] : same(r[k], b[k]) ? l[k] : preferRemote ? r[k] : l[k];
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

interface ListRules<T> {
  /** 同一筆兩邊都改過時怎麼合 */
  fuse?: (b: T | undefined, l: T, r: T) => T;
  /** 一邊刪掉、另一邊改過：要留下什麼。沒給就留改過的 */
  gone?: (b: T, x: T) => T | undefined;
}
export function mergeList<T>(
  base: T[] | undefined,
  local: T[],
  remote: T[],
  key: (x: T) => string,
  preferRemote: boolean,
  o: ListRules<T> = {}
): T[] {
  if (same(local, remote)) return local;
  // 沒有基準時當作兩邊都是新增的：全部保留，同一筆才看新舊
  const B = new Map((base ?? []).map((x) => [key(x), x]));
  const L = new Map(local.map((x) => [key(x), x]));
  const R = new Map(remote.map((x) => [key(x), x]));
  const out = new Map<string, T>();
  for (const k of new Set([...L.keys(), ...R.keys(), ...B.keys()])) {
    const b = B.get(k),
      l = L.get(k),
      r = R.get(k);
    let v: T | undefined;
    if (same(l, r)) v = l;
    else if (same(l, b)) v = r;
    else if (same(r, b)) v = l;
    else if (l === undefined) v = b && r && o.gone ? o.gone(b, r) : r;
    else if (r === undefined) v = b && o.gone ? o.gone(b, l) : l;
    else v = o.fuse ? o.fuse(b, l, r) : preferRemote ? r : l;
    if (v !== undefined) out.set(k, v);
  }
  // 順序：這台裝置有調過順序就用這台的，否則用雲端的；另一邊獨有的插回原本的位置
  const inBoth = (list: T[], other: Map<string, T>) =>
    list
      .map(key)
      .filter((k) => other.has(k))
      .join('|');
  const localMoved = base !== undefined && inBoth(base, L) !== inBoth(local, B);
  const first = localMoved ? local : remote;
  const second = localMoved ? remote : local;
  const order = first.map(key).filter((k) => out.has(k));
  let before: string | null = null;
  for (const k of second.map(key)) {
    if (!out.has(k)) continue;
    if (!order.includes(k)) order.splice(before === null ? 0 : order.indexOf(before) + 1, 0, k); // 插回原本鄰居的後面
    before = k;
  }
  return order.map((k) => out.get(k) as T);
}

export function mergeMap<T extends object>(base: T | undefined, local: T, remote: T, preferRemote: boolean): T {
  const out: Record<string, unknown> = {};
  const l = local as Record<string, unknown>,
    r = remote as Record<string, unknown>;
  const b = base as Record<string, unknown> | undefined;
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const v = r[k] === undefined ? l[k] : l[k] === undefined ? r[k] : mergeValue(b?.[k], l[k], r[k], preferRemote);
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

/** 欄位逐一還原：只有「那次改過、之後沒人再動」的才放回去 */
export function undoFields<T extends object>(before: T, after: T, cur: T, skip: string[] = []): T {
  const b = before as Record<string, unknown>,
    a = after as Record<string, unknown>;
  const out = { ...cur } as Record<string, unknown>;
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (skip.includes(k) || same(b[k], a[k]) || !same(out[k], a[k])) continue;
    if (b[k] === undefined) delete out[k];
    else out[k] = b[k];
  }
  return out as T;
}
/** 清單的復原：那次新增的拿掉、刪掉的放回原位、改過的逐筆還原。別的都不動 */
export function undoList<T>(
  before: T[],
  after: T[],
  cur: T[],
  key: (x: T) => string,
  item: (b: T, a: T, c: T) => T
): T[] {
  const map = (l: T[]) => new Map(l.map((x) => [key(x), x]));
  const B = map(before),
    A = map(after);
  let out = cur
    .filter((x) => B.has(key(x)) || !A.has(key(x)))
    .map((c) => {
      const b = B.get(key(c)),
        a = A.get(key(c));
      return b && a && !same(b, a) ? item(b, a, c) : c;
    });
  const has = new Set(out.map(key));
  before.forEach((x, i) => {
    if (A.has(key(x)) || has.has(key(x))) return;
    const prev = before
      .slice(0, i)
      .reverse()
      .find((y) => has.has(key(y)));
    const at = prev ? out.findIndex((y) => key(y) === key(prev)) + 1 : 0;
    out = [...out.slice(0, at), x, ...out.slice(at)];
    has.add(key(x));
  });
  // 只是換了順序：之後沒人再動過順序，才換回來
  const order = (l: T[]) => l.map(key).join('|');
  if (order(before) !== order(after) && order(cur) === order(after)) {
    const rank = new Map(before.map((x, i) => [key(x), i]));
    out.sort((x, y) => (rank.get(key(x)) ?? 1e9) - (rank.get(key(y)) ?? 1e9));
  }
  return out;
}
