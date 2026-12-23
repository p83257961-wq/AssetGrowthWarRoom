/* 三方合併：以「上次同步的內容」為基準，比較這台裝置和雲端各改了什麼。
   兩邊改不同的東西 → 都留；改同一個 → 用比較晚改的那個；一邊刪一邊改 → 留修改的。 */

export function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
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
  const b = base as Record<string, unknown>, l = local as Record<string, unknown>, r = remote as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
    const v = same(l[k], r[k]) ? l[k] : same(l[k], b[k]) ? r[k] : same(r[k], b[k]) ? l[k] : preferRemote ? r[k] : l[k];
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

export function mergeList<T>(base: T[] | undefined, local: T[], remote: T[], key: (x: T) => string, preferRemote: boolean, fuse?: (b: T | undefined, l: T, r: T) => T): T[] {
  if (same(local, remote)) return local;
  // 沒有基準時當作兩邊都是新增的：全部保留，同一筆才看新舊
  const B = new Map((base ?? []).map((x) => [key(x), x]));
  const L = new Map(local.map((x) => [key(x), x]));
  const R = new Map(remote.map((x) => [key(x), x]));
  const out = new Map<string, T>();
  for (const k of new Set([...L.keys(), ...R.keys(), ...B.keys()])) {
    const b = B.get(k), l = L.get(k), r = R.get(k);
    let v: T | undefined;
    if (same(l, r)) v = l;
    else if (same(l, b)) v = r;
    else if (same(r, b)) v = l;
    else if (l === undefined) v = r;
    else if (r === undefined) v = l;
    else v = fuse ? fuse(b, l, r) : preferRemote ? r : l;
    if (v !== undefined) out.set(k, v);
  }
  // 順序：這台裝置有調過順序就用這台的，否則用雲端的；另一邊獨有的插回原本的位置
  const inBoth = (list: T[], other: Map<string, T>) => list.map(key).filter((k) => other.has(k)).join('|');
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
  const l = local as Record<string, unknown>, r = remote as Record<string, unknown>;
  const b = base as Record<string, unknown> | undefined;
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const v = r[k] === undefined ? l[k] : l[k] === undefined ? r[k] : mergeValue(b?.[k], l[k], r[k], preferRemote);
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}
