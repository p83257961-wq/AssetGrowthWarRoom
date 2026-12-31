import type {
  AllocDoc,
  Asset,
  Clash,
  Closing,
  Flow,
  GrowthDoc,
  Op,
  RecordRow,
  RefData,
  Snapshot,
  Trade,
} from './types';
import { STAMPS } from './types';
import { inOf, outOf, recordDay } from './calc';
import { monthName } from './format';
import { mergeFields, mergeList, mergeMap, mergeValue, same, undoFields } from './merge';
import {
  aimOf,
  beaten,
  changed,
  costOf,
  cutId,
  hostOf,
  isAt,
  isCut,
  KEEP,
  orphans,
  seatOf,
  twdOf,
  undoAverage,
} from './ops';
import { add, exchange, inCurrency, isAuto, isMoney, qtyOf, reprice, roundQty, roundValue, turnOff } from './qty';
import { carry, fuseQty, leftOver, matchOver, overOf, undoQty, withOps, withoutOps, type Over } from './fuseqty';

/* 兩台裝置都改過同一本帳時怎麼合，還有怎麼復原。
   原則：錢不會因為合併而多出來或不見，任何一個月的賺賠也不會變；真的對不起來，就留一張紙條請使用者看 */

type Loose = Record<string, unknown>;
type Note = (c: Clash) => void;
/** 跟著收盤價走的欄位，抓價格時會一起換 */
const PRICE = ['livePx', 'livePrev', 'liveDay', 'liveHeld', 'liveBase', 'liveDue'] as const;
/** 開關自動更新、換代號時，一整組一起換 */
const LIVE = [...PRICE, 'liveCode', 'liveQty', 'liveEst', 'liveDca', 'liveAvg', 'value', 'ops', 'since'] as const;
const take = (out: object, from: object, keys: readonly string[]) => {
  for (const k of keys) {
    const v = (from as Loose)[k];
    if (v === undefined) delete (out as Loose)[k];
    else (out as Loose)[k] = v;
  }
};
const byId = <T extends { id: string }>(l: T[] | undefined) => new Map((l ?? []).map((x) => [x.id, x]));

/* ── 一檔資產 ── */
/** 紙條上寫這個，表示一台移除、另一台同時動過它 */
export const REMOVED = '移除';
/** 兩台各賣了一次同一批：多賣的那幾股沒有算。a＝幾股、b＝值多少台幣 */
export const OVERSOLD = '賣了兩次';
/** 一台移除了，另一台改過：移除的時候錢已經換到別的地方，整檔留下來就會多算一次。
    移除算數，只留下另一台後來又買、又存的那幾筆；定期定額也不再買 */
function afterRemoval(b: Asset, x: Asset, note?: Note): Asset | undefined {
  const { asset, under } = leftOver(b, x);
  if (asset) {
    const { liveDca: _, ...rest } = asset;
    return rest;
  }
  if (under || (!isAuto(b) && Math.abs(qtyOf(x) - qtyOf(b)) >= 1))
    note?.({ kind: 'asset', id: b.id, name: x.name, what: REMOVED, a: 0, b: qtyOf(x), kept: 0 });
  return undefined;
}

/** 每台裝置打開都會抓股價，同一檔很容易兩邊都動到：逐欄合併，數量另外算，再用合併後的股數和價格算市值 */
function fuseAsset(b: Asset | undefined, l: Asset, r: Asset, pr: boolean, fx = 1, note?: Note, stale = false): Asset {
  if (!b) return pr ? r : l;
  // 有一邊換了幣別：先把另外兩份也換成一樣的幣別，再照平常的合。都換過的話用比較晚的
  const cross = [l, r].filter((x) => x.currency !== b.currency);
  if (cross.length) {
    const x = cross.length > 1 ? (pr ? r : l) : cross[0];
    const go = (y: Asset) => exchange(y, x.currency, x.crossed ?? fx);
    return fuseAsset(go(b), go(l), go(r), pr, fx, note, stale);
  }
  const out = mergeFields(b, l, r, pr);
  const was = isAuto(b);
  const moved = (x: Asset) => isAuto(x) !== was || x.liveCode !== b.liveCode || x.since !== b.since;
  if (moved(l) || moved(r)) {
    // 有一邊開關了自動更新、或換了代號：代號、股數、價格、市值是一整組，照動手的那一邊；另一邊的買賣再補上去
    const mine = moved(l) && moved(r) ? !pr : moved(l);
    take(out, mine ? l : r, LIVE);
    return carry(out, mine ? r : l, b, fx);
  }
  const f = fuseQty(b, l, r, pr, fx, stale);
  take(out, f, ['liveBase', 'liveAvg']);
  if (f.ops.length || b.ops) out.ops = f.ops;
  else delete out.ops;
  if (f.clash)
    note?.({
      kind: 'asset',
      id: b.id,
      name: out.name,
      what: was ? '數量' : '金額',
      a: was ? (l.liveQty as number) : l.value,
      b: was ? (r.liveQty as number) : r.value,
      kept: f.q,
    });
  if (f.oversold)
    note?.({
      kind: 'asset',
      id: b.id,
      name: out.name,
      what: OVERSOLD,
      a: f.oversold.qty,
      b: f.oversold.twd,
      kept: f.q,
    });
  if (!was) return { ...out, value: Math.max(0, roundValue(f.q, out.currency)) };
  out.liveQty = Math.max(0, roundQty(out, f.q));
  // 價格是一整組，用收盤日比較新的那一邊
  const [p, q] = [l.liveDay ?? '', r.liveDay ?? ''];
  const newer = p === q ? (pr ? r : l) : p > q ? l : r;
  take(out, f.split ? { l, r }[f.split] : newer, ['livePx', 'livePrev', 'liveDay', 'liveHeld']);
  if (b.liveDca && (!l.liveDca || !r.liveDca)) {
    // 有一邊取消了定期定額，另一邊只是又自動記了一個月：取消算數
    const left = l.liveDca ?? r.liveDca;
    if (left && same({ ...left, last: '' }, { ...b.liveDca, last: '' })) delete out.liveDca;
  } else if (l.liveDca && r.liveDca)
    out.liveDca = {
      ...mergeFields(b.liveDca, l.liveDca, r.liveDca, pr),
      last: l.liveDca.last > r.liveDca.last ? l.liveDca.last : r.liveDca.last,
    };
  return reprice(out);
}

/** 整本帳記過哪幾次。同一次可能動到好幾檔，用最晚的 */
const timesIn = (list: Asset[]) => {
  const out = new Map<string, Op>();
  for (const x of list) for (const o of x.ops ?? []) if (!((out.get(o.id)?.w ?? 0) > (o.w ?? 0))) out.set(o.id, o);
  return out;
};
const drop = (list: Asset[], ids: Set<string>) =>
  ids.size ? list.map((x) => (x.ops?.some((o) => ids.has(o.id)) ? withoutOps(x, ids) : x)) : list;
/** 一筆買賣或存款被復原了：別台後來改它、刪它，錢可能退在別的帳戶，那幾次也一起拿掉 */
export const follow = (list: Asset[]): Asset[] => drop(list, orphans(list.flatMap((x) => x.ops ?? [])));
/** 換過帳戶的那一筆，後來整個不見了（另一台還原到更早以前）：在別的帳戶為它進出的也不算。
    紀錄太多、只是從最前面被擠掉的，不是不見了 */
function strays(b: Asset[], list: Asset[]): Set<string> {
  const ops = list.flatMap((x) => x.ops ?? []);
  const aims = new Set(ops.filter((o) => o.mv !== undefined && !o.off).map((o) => aimOf(o.id)));
  if (!aims.size) return new Set();
  const now = byId(list);
  const plain = ops.filter((o) => !aimOf(o.id));
  const lost = b.flatMap((x) => {
    const left = now.get(x.id)?.ops ?? [];
    const pushed = (o: Op) => left.length >= KEEP && (o.w ?? 0) <= (left[0].w ?? 0);
    return (x.ops ?? []).filter((o) => !aimOf(o.id) && !plain.some((p) => p.id === o.id) && !pushed(o));
  });
  const gone = [...aims].filter((aim) => hostOf(lost, aim) && !hostOf(plain, aim));
  return new Set(ops.filter((o) => gone.includes(aimOf(o.id))).map((o) => o.id));
}
/** 新增又復原的：收在移除過的那邊，每一次都不算 */
export const voided = (x: Asset): Asset => {
  const { liveDca: _, liveDue: _d, ...rest } = x;
  const empty = isAuto(x) ? { liveQty: 0, liveHeld: 0 } : {};
  return { ...rest, ...empty, value: 0, targetPercent: 0, gone: true, ops: (x.ops ?? []).map(turnOff) };
};

/** 移除過的最多留幾項 */
export const KEEP_GONE = 20;
/** 剛被舊網站蓋回以前的內容：少掉的是那一份還不知道，不是不要了。照比對的起點補回去，再和另一邊合 */
function fill(side: Asset[], b: Asset[] | undefined, fx: number): Asset[] {
  if (!b) return side;
  const had = byId(b);
  const lacks = (x: Asset, y: Asset) => y.ops?.some((o) => !x.ops?.some((p) => p.id === o.id));
  const out = side.map((x) => {
    const y = had.get(x.id);
    return y && lacks(x, y) ? fuseAsset(y, y, x, true, fx, undefined, true) : x;
  });
  // 移除的都會收在另一邊；兩邊都找不到的，是還不知道有它
  return [...out, ...b.filter((x) => !x.gone && !side.some((y) => y.id === x.id))];
}
/** 整份持倉。有人重填過餘額、而另一台更早就改過同一個帳戶：重填的那次多交代的錢，從它互換的另一邊調回來。
    另一邊是存提款的話在另一份文件裡，由 evenOut 處理 */
export function fuseAssets(
  b: Asset[] | undefined,
  mine: Asset[],
  theirs: Asset[],
  pr: boolean,
  fx: number,
  note?: Note,
  stale: readonly [mine: boolean, theirs: boolean] = [false, false]
): Asset[] {
  // 同一筆買賣兩台各動過一次的，錢可能進出不同的帳戶：先整本帳一起看誰算數，不算的那幾次當作沒發生過
  const [B, L, R] = [b ?? [], mine, theirs].map(timesIn);
  const l = drop(stale[0] ? fill(mine, b, fx) : mine, beaten(L, R, B));
  const r = drop(stale[1] ? fill(theirs, b, fx) : theirs, beaten(R, L, B));
  const out = mergeList(b, l, r, (x) => x.id, pr, {
    fuse: (x, y, z) => fuseAsset(x, y, z, pr, fx, note),
    gone: (x, y) => afterRemoval(x, y, note),
  });
  // 一台移除了，另一台後來又買、又存：還有東西在，就還在帳裡
  return balance(squareUp(refund(once(goHome(follow(drop(out, strays(b ?? [], out)))))))).map((x) =>
    x.gone && qtyOf(x) >= (isAuto(x) ? 1e-6 : 1) ? { ...x, gone: undefined } : x
  );
}
/** 兩台各賣了一次同一批，多賣的那幾股沒有算（見 qty 的 noShort）：當時收進帳戶的錢照著退回去。
    先賣的那次後來刪掉、後賣的又全部算數，錢也跟著補回來。拿到外面去的，存提款由 squareFlows 改 */
export function refund(list: Asset[]): Asset[] {
  const cuts = list.filter(isAuto).flatMap((x) => (x.ops ?? []).filter((o) => isCut(o.id)));
  return list.map((x) => {
    if (!isMoney(x) || !x.ops?.length) return x;
    const had = x.ops.filter((o) => isCut(o.id));
    const hosts = x.ops.filter((o) => !aimOf(o.id) && !o.off);
    const want = cuts.flatMap((o) => {
      // 錢後來換到別的帳戶去的，從那個帳戶退
      const seat = seatOf(list, aimOf(o.id));
      const host = !seat ? hostOf(hosts, aimOf(o.id)) : seat.id === x.id ? seat.op : undefined;
      // 餘額是照實際看到的填的，本來就沒有多收
      const d = host && host.to === undefined ? roundValue(-twdOf(o) / (host.fx ?? 1), x.currency) : 0;
      return d ? [{ id: o.id, d, w: o.w, ...(host?.fx ? { fx: host.fx } : {}) }] : [];
    });
    const brief = (l: Op[]) => l.map((o) => [o.id, o.d, o.w]);
    if (same(brief(want), brief(had))) return x;
    // 那一筆後來改過金額的，從改過的樣子再退
    const bare = had.length ? withoutOps(x, new Set(had.map((o) => o.id))) : x;
    const more = want.map((o): Op => {
      const was = changed(bare.ops ?? [], aimOf(o.id));
      return { ...o, t: was.t + o.d, tc: was.c + o.d };
    });
    return more.length ? withOps(bare, [...(bare.ops ?? []), ...more]) : bare;
  });
}
/** 拿掉其中一次。後面又改過同一筆的，它寫的「一共差多少」也跟著少這一次，實際動的金額才不會變 */
function takeOut(x: Asset, o: Op): Asset {
  const after = (p: Op) => p.t !== undefined && aimOf(p.id) === aimOf(o.id) && (p.w ?? 0) > (o.w ?? 0);
  const less = (p: Op): Op => ({ ...p, t: (p.t as number) - o.d, tc: (p.tc ?? 0) - costOf(o) });
  return withOps(
    x,
    (x.ops ?? []).filter((p) => p.id !== o.id).map((p) => (after(p) ? less(p) : p))
  );
}
/** 改、刪一筆買賣的時候，付錢的帳戶剛好被移除了，錢只好從別的帳戶進出；後來移除的那台又按了復原：
    帳戶回來了，那筆錢也要換回原本的帳戶，不然兩邊都不對。帳戶裡的錢真的搬走了的（移除沒有復原）就不用換 */
function goHome(list: Asset[]): Asset[] {
  const plain = (x: Asset) => (x.ops ?? []).filter((p) => !aimOf(p.id));
  let out = list;
  /** 記這一次的時候，那一筆的錢已經換到哪個帳戶。沒換過的，就是當初付錢的那個 */
  const seat = (o: Op) => seatOf(out, aimOf(o.id), (o.w ?? 0) - 0.5);
  const hostIn = (x: Asset, o: Op) => {
    const at = seat(o);
    const host = !at ? hostOf(plain(x), aimOf(o.id)) : at.id === x.id ? at.op : undefined;
    const emptied = host && plain(x).some((p) => p.to === 0 && !p.fix && !p.off && (p.w ?? 0) >= (host.w ?? 0));
    return host?.off || emptied ? undefined : host;
  };
  for (const b of list.filter(isMoney)) {
    // 使用者自己把錢換到這個帳戶的，就照他換的
    const away = (b.ops ?? []).filter((o) => {
      if (!aimOf(o.id) || isCut(o.id) || o.off || o.mv !== undefined) return false;
      const at = seat(o);
      return at ? at.id !== b.id : !hostOf(plain(b), aimOf(o.id));
    });
    for (const o of away) {
      const home = out.find((x) => x.id !== b.id && isMoney(x) && !x.gone && hostIn(x, o));
      const host = home && hostIn(home, o);
      if (!home || !host) continue;
      const there = home.ops?.some((p) => p.id === o.id);
      // 帳戶不夠扣、差的從別的帳戶拿的，兩邊本來就都有
      if (there && !o.all) continue;
      const k = (o.fx ?? 1) / (host.fx ?? 1);
      const { fx: _, ...bare } = inCurrency(o, k, false);
      // 「一共差多少」：有寫和當初比差多少的照寫的，不然接在那邊之前改過的後面
      const had = (home.ops ?? []).filter((p) => (p.w ?? 0) < (o.w ?? 0));
      const was = changed(had, aimOf(o.id));
      const all = o.h === undefined || host.mv !== undefined ? undefined : o.h / (host.fx ?? 1);
      const sum = o.all
        ? { d: -host.d, t: -host.d, tc: -costOf(host) }
        : { t: all ?? was.t + bare.d, tc: all ?? was.c + costOf(bare) };
      const { h: _h, ...rest } = bare;
      const back: Op = { ...rest, ...sum, ...(host.fx ? { fx: host.fx } : {}) };
      out = out.map((x) =>
        x.id === b.id ? takeOut(x, o) : x.id === home.id && !there ? withOps(x, [...(x.ops ?? []), back]) : x
      );
    }
  }
  return out;
}
/** 付錢的帳戶移除之後才改、才刪的，錢從別的帳戶進出（h＝和當初比一共差多少）。那一筆後來又變了
    （多賣的那幾股不算了、別台那次沒算數），每個帳戶加起來還是要剛好差 h：從最後那次補 */
function squareUp(list: Asset[]): Asset[] {
  const banks = list.filter(isMoney);
  const last = new Map<string, { id: string; o: Op }>();
  for (const x of banks)
    for (const o of x.ops ?? []) {
      if (o.off || !aimOf(o.id) || isCut(o.id)) continue;
      const had = last.get(aimOf(o.id))?.o;
      if (!had || (o.w ?? 0) > (had.w ?? 0) || (o.w === had.w && o.h !== undefined))
        last.set(aimOf(o.id), { id: x.id, o });
    }
  let out = list;
  for (const [aim, { id, o }] of last) {
    if (o.h === undefined || list.some((x) => x.ops?.some((p) => p.id === cutId(aim)))) continue;
    const all = banks.flatMap((x) => (x.ops ?? []).filter((p) => !p.off && aimOf(p.id) === aim));
    const off = (o.h - all.reduce((s, p) => s + twdOf(p), 0)) / (o.fx ?? 1);
    if (Math.abs(off * (o.fx ?? 1)) < 1 || all.some((p) => p.mv !== undefined)) continue;
    const more = (p: Op): Op => ({ ...p, d: p.d + off, t: (p.t ?? p.d) + off, tc: (p.tc ?? p.d) + off });
    out = out.map((x) =>
      x.id !== id
        ? x
        : withOps(
            x,
            (x.ops ?? []).map((p) => (p.id === o.id ? more(p) : p))
          )
    );
  }
  return out;
}
/** 兩台各做了一次同一件事，錢進出不同的帳戶（刪同一筆買賣、同一筆股息入帳）：只算其中一次 */
function once(list: Asset[]): Asset[] {
  const first = new Map<string, { a: Asset; v: number; w: number }>();
  const again = new Map<Asset, Set<string>>();
  for (const a of list) {
    if (!isMoney(a)) continue;
    for (const o of a.ops ?? []) {
      if (o.off || !/^(x|div)-/.test(o.id)) continue;
      const had = first.get(o.id);
      // 股息算先記的、刪除算後刪的，和同一個帳戶裡的規則一樣。刪的時候看到的是比較新那一版的優先：退的錢才對
      const w = (o.id.startsWith('x-') ? -1 : 1) * (o.w ?? 0);
      const v = -(o.v ?? 0);
      const wins = had && (v !== had.v ? v < had.v : w < had.w || (w === had.w && a.id < had.a.id));
      const extra = !had ? undefined : wins ? had.a : a;
      if (!had || wins) first.set(o.id, { a, v, w });
      if (extra) again.set(extra, (again.get(extra) ?? new Set()).add(o.id));
    }
  }
  return again.size ? list.map((a) => (again.has(a) ? withoutOps(a, again.get(a) as Set<string>) : a)) : list;
}
/** 重填的那次和它互換的另一邊，永遠一樣多。每次合併、復原之後都重算一遍：之前調過、現在不用調的也要還原。
    調了這一邊，別的帳戶可能又要跟著調（錢一路搬過好幾個帳戶），做到不再變為止。
    一直停不下來的（好幾台同時把帳戶互相併來併去）就不調，紙條會請使用者看 */
export function balance(list: Asset[]): Asset[] {
  let out = list;
  for (let n = 0; n < 12; n++) {
    const over = overAll(out);
    const ops = out.flatMap((x) => x.ops ?? []);
    const set = new Set(ops.filter((o) => o.to !== undefined && !o.fix).map((o) => o.id));
    const ids = [...over.keys(), ...ops.filter((o) => o.to === undefined && o.n !== undefined).map((o) => o.id)];
    const was = out;
    for (const id of new Set(ids)) {
      const mate = set.has(id) ? mateOf(out, id) : undefined;
      const next = mate && matchOver(mate, id, over.get(id)?.twd ?? 0);
      if (next && next !== mate) out = out.map((x) => (x === mate ? next : x));
    }
    if (out === was) return out;
  }
  return list;
}
/** 每一次重填多交代了多少錢。同一次可能改了好幾個帳戶，加在一起算 */
export function overAll(list: Asset[]): Map<string, Over> {
  const all = new Map<string, Over>();
  for (const o of list.flatMap(overOf)) {
    const x = all.get(o.id);
    all.set(o.id, x ? { ...x, twd: x.twd + o.twd, said: x.said + o.said } : o);
  }
  return all;
}
/** 那一次互換的另一邊：同一個編號、只是加減的那一檔 */
export const mateOf = (list: Asset[], id: string) =>
  list.find((x) => x.ops?.some((o) => o.id === id && o.to === undefined && !o.off));

/** 復原一檔：欄位逐一還原；數量只扣掉那一筆，之後又加減的留著 */
export function undoAsset(b: Asset, a: Asset, c: Asset): Asset {
  // 之後沒人再動過，就原封不動放回去；那幾次的編號留著，別台才知道不算了
  const off = (a.ops ?? []).filter((o) => !b.ops?.some((p) => p.id === o.id)).map(turnOff);
  const back = off.length ? { ...b, ops: [...(b.ops ?? []), ...off] } : b;
  if (same(c, a)) return back;
  const cleared = !!b.ops?.length && !a.ops?.length;
  const other = b.currency !== a.currency;
  const swapped =
    cleared ||
    other ||
    isAuto(b) !== isAuto(a) ||
    b.liveCode !== a.liveCode ||
    b.livePx !== a.livePx ||
    b.liveDay !== a.liveDay;
  if (swapped) {
    // 那次動作換過代號、幣別、開關自動更新、或換過價格（確認拆股、還原備份）：整組放回去
    const out = undoFields(b, a, c, [...LIVE]);
    if (isAuto(c) !== isAuto(a) || c.liveCode !== a.liveCode || c.currency !== a.currency) return out;
    take(out, back, [...LIVE, 'currency']);
    // 之後又買賣的，照當時的金額補上。換過幣別的，一塊錢值多少照那時換算的
    const later = (c.ops ?? []).filter((o) => !a.ops?.some((p) => p.id === o.id));
    const px = isAuto(b) ? (b.livePx ?? 0) : 1;
    const at = isAuto(a) ? (a.livePx ?? 0) : 1;
    const k = other && a.value > 0 && b.value > 0 ? b.value / a.value : 1;
    const fx = (o: Op) => (!other ? (o.fx ?? 1) : b.currency === 'USD' ? 1 / k : 1);
    return px > 0
      ? later.reduce((x, o) => add(x, (o.d * at * k) / px, fx(o), o.id, { px, w: o.w, day: o.day }), out)
      : out;
  }
  const out = undoQty(b, a, undoFields(b, a, c, ['value', 'liveQty', 'liveBase', 'liveAvg', 'ops']));
  take(out, { liveAvg: undoAverage(b, a, c, out.ops ?? []) }, ['liveAvg']);
  // 賣光又復原：那段時間沒有抓價，用原本的
  if (isAuto(b) && !c.livePx) take(out, b, PRICE);
  return reprice(out);
}

/* ── 匯率、時間、等著月結的持倉 ── */
const FX = ['usdToTwd', 'fxAuto', 'fxAt'] as const;
type Held = Pick<AllocDoc, 'assets' | 'removed' | 'refData'>;
/** 移除過、又還原回來的，就不算移除了 */
export const stillGone = (d: Pick<AllocDoc, 'assets' | 'removed'>): Asset[] =>
  d.removed.filter((x) => !d.assets.some((y) => y.id === x.id));
/** 連最近移除的一起 */
export const withGone = (d: Pick<AllocDoc, 'assets' | 'removed'>): Asset[] => [...d.assets, ...stillGone(d)];
const monthOfDay = (day: string) => day.slice(0, 7);
/** 最後一次有人動手改持倉是什麼時候。舊版沒記是誰改的，就看最後一次變動 */
export const lastTouch = (r: RefData) => r.handAt ?? r.valuesAt ?? 0;
/** 這一邊已經換到下個月了 */
const rolled = (d: Held, day: string) => (d.refData.autoMonth ?? '') > monthOfDay(day);
const closingOn = (d: Held | undefined, day: string) => d?.refData.closings?.find((c) => c.day === day);
/** 這一邊認為月底那天手上有什麼。還沒換月的，現在的就是 */
const heldAt = (d: Held, day: string): Asset[] | undefined =>
  closingOn(d, day)?.assets ?? (rolled(d, day) ? undefined : withGone(d));

/** 比對的起點之後，哪一邊被舊網站蓋掉過 */
export const overwritten = (b: Held | undefined, l: Held, r: Held): [boolean, boolean] => {
  const at = (d: Held | undefined) => d?.refData.oldSite?.to ?? 0;
  return [at(l) > at(b), at(r) > at(b)];
};
/** 某個月底的那一份：兩邊月底前各改了什麼都要算進去。有一邊已經結完了，就不用再結 */
function fuseClosing(b: Held | undefined, l: Held, r: Held, day: string, pr: boolean, fx: number): Closing[] {
  const [x, y] = [closingOn(l, day), closingOn(r, day)];
  const had = !!closingOn(b, day);
  if ((!x && (had || rolled(l, day))) || (!y && (had || rolled(r, day)))) return [];
  if (same(x, y)) return x ? [x] : [];
  // 已經先用暫估價結過的那一份不能再加東西進去，不然總資產會多出沒算到的存提款
  if (x?.rough || y?.rough) return [(!y?.rough || (x?.rough && !pr) ? x : y) as Closing];
  const [p, q] = [heldAt(l, day), heldAt(r, day)] as Asset[][];
  const at = Math.min(x?.at ?? Infinity, y?.at ?? Infinity);
  const assets = fuseAssets(b && (heldAt(b, day) ?? withGone(b)), p, q, pr, fx, undefined, overwritten(b, l, r));
  return [{ day, assets, ...(Number.isFinite(at) ? { at } : {}) }];
}
function fuseClosings(b: Held | undefined, l: Held, r: Held, pr: boolean, fx: number): Closing[] {
  const days = [l, r].flatMap((d) => (d.refData.closings ?? []).map((c) => c.day));
  return [...new Set(days)].sort().flatMap((day) => fuseClosing(b, l, r, day, pr, fx));
}

export function fuseRef(b: Held | undefined, l: Held, r: Held, pr: boolean): RefData {
  const [x, y, z] = [l.refData, r.refData, b?.refData];
  const { closings: _, ...out } = mergeMap(z, x, y, pr);
  // 只有一邊動過就照它：可能是把記到未來去的拿掉（見 backToNow）
  for (const k of STAMPS) {
    const at = x[k] === z?.[k] ? y[k] : y[k] === z?.[k] ? x[k] : Math.max(x[k] ?? 0, y[k] ?? 0);
    if (at) out[k] = at;
    else delete out[k];
  }
  // 匯率、自動或手動、哪時候抓的，是一整組
  const auto = (d: RefData | undefined) => d?.fxAuto !== false;
  const [cx, cy] = [auto(x) !== auto(z), auto(y) !== auto(z)];
  // 兩邊都沒記什麼時候抓的（很早以前存的）：用和基準不一樣的那一邊，新裝置才不會拿預設值蓋掉雲端的
  const tied = x.fxAt === y.fxAt && x.usdToTwd === z?.usdToTwd;
  const newer = !tied && (y.fxAt === z?.fxAt || (x.fxAt !== z?.fxAt && (x.fxAt ?? 0) > (y.fxAt ?? 0))) ? x : y;
  const pick = cx !== cy ? (cx ? x : y) : auto(x) && auto(y) ? newer : null;
  if (z && pick) take(out, pick, FX);
  // 兩邊都換月了，用比較晚的；只有一邊動過就照它（可能是把記到未來去的改回來）
  if (x.autoMonth && y.autoMonth && x.autoMonth !== z?.autoMonth && y.autoMonth !== z?.autoMonth)
    out.autoMonth = x.autoMonth > y.autoMonth ? x.autoMonth : y.autoMonth;
  // 已經都補回來了的，就不用再記著
  if (z?.oldSite && (!x.oldSite || !y.oldSite)) delete out.oldSite;
  // 上個月底的匯率：月份新的、定案的優先
  const [p, q] = [x.fxBase, y.fxBase];
  if (p && q && !same(p, q))
    out.fxBase = p.month !== q.month ? (p.month > q.month ? p : q) : !!p.est !== !!q.est ? (p.est ? q : p) : out.fxBase;
  const closings = fuseClosings(b, l, r, pr, out.usdToTwd);
  return closings.length ? { ...out, closings } : out;
}

/** 同一個月兩邊各留了一張快照：用市值比較新的那一張。一樣新的話，兩邊要挑到同一張，不然會一直換來換去 */
export function fuseSnapshot(l: Snapshot, r: Snapshot): Snapshot {
  const [p, q] = [l.valuesAt ?? 0, r.valuesAt ?? 0];
  if (p !== q) return p > q ? l : r;
  return `${l.date} ${l.id}` <= `${r.date} ${r.id}` ? l : r;
}

/* ── 月結和存提款 ── */
const MONEY = {
  totalAssets: '總資產',
  cashAssets: '現金',
  otherAssets: '其他',
  liabilities: '負債',
} as const;
/** 總資產那一組：是哪一天的、怎麼來的，要一起換 */
const TOTALS = ['totalAssets', 'cashAssets', 'otherAssets', 'asOf', 'fill', 'rough', 'parts'] as const;
const totals = (r: RecordRow): Loose => Object.fromEntries(TOTALS.map((k) => [k, r[k]]));
/** 總資產是系統帶的，不是人手填的 */
const bySystem = (r: RecordRow) => !!(r.fill || r.auto);
type Side = 'l' | 'r' | 'both';
/** 兩邊的總資產不一樣，用哪一邊的：自己填的、日期比較晚的、月底之後才結的、價格比較齊的。分不出來就是 null */
function betterTotal(l: RecordRow, r: RecordRow): boolean | null {
  if (bySystem(l) !== bySystem(r)) return bySystem(r);
  if (!bySystem(l)) return null;
  if (recordDay(l) !== recordDay(r)) return recordDay(l) > recordDay(r);
  if (l.fill !== r.fill) return l.fill === 'end';
  const [x, y] = [l.rough?.length ?? 0, r.rough?.length ?? 0];
  return x === y ? null : x < y;
}

/** 同一個月兩邊都改過。自己填的贏過系統帶的；都是系統帶的，用日期比較晚、價格比較齊的 */
function fuseRecord(
  b: RecordRow | undefined,
  l: RecordRow,
  r: RecordRow,
  pr: boolean,
  note?: Note
): { row: RecordRow; src: Side } {
  const row = { ...mergeFields(b, l, r, pr) };
  if (l.auto && r.auto) row.auto = true;
  else delete row.auto;
  const [tl, tr] = [totals(l), totals(r)];
  const tb = b && totals(b);
  const both = !same(tl, tr) && !same(tl, tb) && !same(tr, tb);
  let src: Side = 'both';
  if (both) {
    const mine = betterTotal(l, r) ?? !pr;
    src = mine ? 'l' : 'r';
    take(row, mine ? l : r, TOTALS);
    row.note = [l.note, r.note].filter((x, i, a) => x && a.indexOf(x) === i).join('；');
  }
  if (!bySystem(l) && !bySystem(r))
    for (const [k, what] of Object.entries(MONEY) as [keyof typeof MONEY, string][])
      if (l[k] !== r[k] && l[k] !== b?.[k] && r[k] !== b?.[k])
        note?.({ kind: 'record', id: l.month, name: monthName(l.month), what, a: l[k], b: r[k], kept: row[k] });
  return { row, src };
}

/** 兩台都改過的那幾個欄位是一組：用比較晚改的 */
function later<T extends { w?: number }>(b: T | undefined, l: T, r: T, pr: boolean, keys: (keyof T & string)[]): T {
  const out = mergeFields(b, l, r, pr);
  const pick = (x: T | undefined) => x && keys.map((k) => x[k]);
  if (!b || same(pick(l), pick(b)) || same(pick(r), pick(b))) return out;
  const [x, y] = [l.w ?? 0, r.w ?? 0];
  take(out, (x === y ? !pr : x > y) ? l : r, [...keys, 'w']);
  return out;
}
/** 買賣紀錄。一台改、一台刪：算改的；兩台各記了一次同一筆（股息、成交了），算先記的，和持倉那邊一樣 */
export const fuseTrades = (b: Trade[] | undefined, l: Trade[], r: Trade[], pr: boolean): Trade[] =>
  mergeList(b, l, r, (x) => x.id, pr, {
    fuse: (x, y, z) => {
      if (x || !y.o || !z.o) return later(x, y, z, pr, ['qty', 'twd', 'px', 'was', 'acct']);
      return (y.o === z.o ? (y.acct ?? '') < (z.acct ?? '') : y.o < z.o) ? y : z;
    },
  });
/** 用外面的錢一次買了好幾檔，兩台各改了其中一檔：兩邊改的都要算 */
const fuseFlow = (b: Flow | undefined, l: Flow, r: Flow, pr: boolean): Flow => {
  const out = later(b, l, r, pr, ['amount', 'by']);
  const both = b && l.amount !== b.amount && r.amount !== b.amount && l.by && r.by && l.by !== r.by;
  return both ? { ...out, amount: l.amount + r.amount - b.amount } : out;
};

type History = Pick<GrowthDoc, 'records' | 'flows'>;
/** 用外面的錢買的那一筆還在不在。買賣的編號是「那一次」或「那一次-哪一檔」 */
const boughtBy = (h: Partial<GrowthDoc> | undefined, id: string) => !!h?.trades?.some((t) => isAt(t.id, id));
/** 一筆月結的存進來、拿出去，扣掉有逐筆記的，剩下就是直接打在月結上的 */
const typedOf = (h: Partial<History> | undefined, month: string) => {
  const r = h?.records?.find((x) => x.month === month);
  if (!r) return undefined;
  const mine = (h?.flows ?? []).filter((f) => f.in === month);
  const cents = (v: number) => Math.round(v * 100) / 100;
  return {
    netIn: cents(r.netIn - mine.reduce((s, f) => s + inOf(f), 0)),
    netOut: cents(r.netOut - mine.reduce((s, f) => s + outOf(f), 0)),
  };
};

/** 月結和存提款要一起合：每一筆存提款只能算進一個月，月結上的數字要等於算進去的那幾筆加總 */
export function fuseHistory(
  b: Partial<GrowthDoc> | undefined,
  l: History & Partial<GrowthDoc>,
  r: History & Partial<GrowthDoc>,
  pr: boolean,
  note?: Note
): History {
  const month = (x: RecordRow) => x.month;
  const find = (h: Partial<History> | undefined, m: string) => h?.records?.find((x) => x.month === m);
  const src = new Map<string, Side>();
  const rows = mergeList(b?.records, l.records, r.records, month, pr, {
    fuse: (x, y, z) => {
      const f = fuseRecord(x, y, z, pr, note);
      src.set(y.month, f.src);
      return f.row;
    },
    gone: (x, y) => (bySystem(x) && bySystem(y) ? undefined : y),
  });
  /** 總資產用的是哪一邊的數字 */
  const from = new Map<string, Side>();
  for (const { month: m } of rows) {
    const [x, y, o] = [find(l, m), find(r, m), find(b, m)];
    const side: Side = x && y ? 'both' : x ? 'l' : 'r';
    const s = src.get(m) ?? side;
    src.set(m, s);
    if (s !== 'both' || !x || !y || same(totals(x), totals(y))) from.set(m, s);
    else from.set(m, o && same(totals(x), totals(o)) ? 'r' : 'l');
  }

  const [B, L, R] = [byId(b?.flows), byId(l.flows), byId(r.flows)];
  /** 一台已經把它算進月結，另一台那時還不知道、改了那筆買賣的金額 */
  const amended = new Map<string, Flow>();
  // 另一台只是把它標成「已經月結」，不算有人改過
  const flows = mergeList(b?.flows, l.flows, r.flows, (x) => x.id, pr, {
    // 有一邊已經算進月結的，金額就以當時算進去的為準
    fuse: (x, y, z) => {
      if (!!y.in === !!z.in) return fuseFlow(x, y, z, pr);
      const [shut, open] = y.in ? [y, z] : [z, y];
      if (x && open.by && Math.abs(open.amount - shut.amount) >= 1) amended.set(open.id, open);
      // 先照持倉補上的那一筆沒有備註（見 healFlows），本人送到了就用他寫的
      return shut.note ? shut : { ...shut, note: open.note };
    },
    gone: (x, y) => (same({ ...x, in: '' }, { ...y, in: '' }) ? undefined : y),
  }).flatMap((f): Flow[] => {
    const [p, q, o] = [L.get(f.id)?.in, R.get(f.id)?.in, B.get(f.id)?.in];
    const valid = (m: string | undefined) => {
      const s = m && src.get(m);
      if (!s) return false;
      // 用誰的月結，就看誰有沒有把這筆算進去
      if (s === 'l') return p === m;
      if (s === 'r') return q === m;
      return o === m ? p === m && q === m : true;
    };
    // 兩邊各自算進不同的月份：比較早的那個月底，總資產裡就已經有這筆錢了
    const m = [p, q, o].filter(valid).sort()[0];
    const { in: _, ...rest } = f;
    const open = amended.get(f.id);
    if (!m) return [open ?? rest];
    // 差的那些是現在才動的錢，另外記一筆，算在還沒月結的這一期
    const id = `${f.id}~e`;
    const more = open && !L.has(id) && !R.has(id) ? [{ ...open, id, amount: open.amount - f.amount }] : [];
    return [{ ...rest, in: m }, ...more];
  });

  // 這邊刪掉幾筆（餘額也退回去），另一邊同時又月結了：那幾個月的總資產裡還有這些錢，一起退
  const back = new Map<string, number>();
  for (const side of ['l', 'r'] as const) {
    const [kept, gone] = side === 'l' ? [L, R] : [R, L];
    const [has, not] = side === 'l' ? [l, r] : [r, l];
    const mine = [...B.keys()].filter((id) => !gone.has(id) && !flows.some((f) => f.id === id));
    const cut = (f: Flow) => !!f.acct || ([has, b].some((h) => boughtBy(h, f.id)) && !boughtBy(not, f.id));
    const list = mine.map((id) => kept.get(id)).filter((f): f is Flow => !!f?.in && cut(f));
    for (const k of new Set(list.map((f) => f.in as string))) {
      const amount = list.filter((f) => f.in === k).reduce((t, f) => t + f.amount, 0);
      // 刪的那邊本來就知道是算在這個月的：總資產完全沒動，就是只刪紀錄、餘額沒有退
      const [was, now] = [find(b, k), find(side === 'l' ? r : l, k)];
      const known = list.some((f) => f.in === k && B.get(f.id)?.in === k);
      if (known && was && now && Math.abs(was.totalAssets - now.totalAssets) < 1) continue;
      for (const { month: m } of rows) if (m >= k && from.get(m) === side) back.set(m, (back.get(m) ?? 0) + amount);
    }
  }
  const records = rows.map((row): RecordRow => {
    const m = row.month;
    const [p, q] = [typedOf(l, m), typedOf(r, m)];
    const o = typedOf(b, m);
    const s = src.get(m);
    const typed = (k: 'netIn' | 'netOut') => {
      const [x, y] = [p?.[k], q?.[k]];
      if (x === undefined || y === undefined) return x ?? y ?? 0;
      if (s !== 'both' && !o) return (s === 'l' ? x : y) || (s === 'l' ? y : x);
      if (Math.abs(x - y) < 1) return x;
      if (o && Math.abs(x - o[k]) >= 1 && Math.abs(y - o[k]) >= 1)
        note?.({
          kind: 'record',
          id: m,
          name: monthName(m),
          what: k === 'netIn' ? '存進來' : '拿出去',
          a: x,
          b: y,
          kept: pr ? y : x,
        });
      return mergeValue(o?.[k], x, y, pr);
    };
    const mine = flows.filter((f) => f.in === m);
    const off = back.get(m) ?? 0;
    return {
      ...row,
      netIn: Math.max(0, typed('netIn') + mine.reduce((t, f) => t + inOf(f), 0)),
      netOut: Math.max(0, typed('netOut') + mine.reduce((t, f) => t + outOf(f), 0)),
      ...(off ? { totalAssets: row.totalAssets - off, cashAssets: Math.max(0, row.cashAssets - off) } : {}),
    };
  });
  // 兩台各自記了新的存提款：大筆的當時看到的總資產都少了對方那一筆，不能用
  const fresh = (x: Map<string, Flow>, y: Map<string, Flow>) => [...x.keys()].filter((id) => !y.has(id) && !B.has(id));
  const [mine, theirs] = [fresh(L, R), fresh(R, L)];
  if (!mine.length || !theirs.length) return { records, flows };
  const both = new Set([...mine, ...theirs]);
  return { records, flows: flows.map(({ was, ...f }) => (was && !both.has(f.id) ? { ...f, was } : f)) };
}

/** 剛記的存提款，在按復原之前已經被自動月結算進去了：從那筆月結裡扣掉，後面幾個月的總資產也一起扣 */
export function uncount(h: History, f: Flow): History {
  if (!f.in) return h;
  const from = h.records.find((r) => r.month === f.in);
  if (!from) return h;
  return {
    ...h,
    records: h.records.map((r) => {
      if (r.month < from.month) return r;
      const x = r === from && !f.fix ? dropFlow(r, f.amount) : r;
      return f.acct
        ? { ...x, totalAssets: Math.max(0, x.totalAssets - f.amount), cashAssets: Math.max(0, x.cashAssets - f.amount) }
        : x;
    }),
  };
}
export const addFlowTo = (r: RecordRow, amount: number): RecordRow =>
  amount > 0 ? { ...r, netIn: r.netIn + amount } : { ...r, netOut: r.netOut - amount };
export const dropFlow = (r: RecordRow, amount: number): RecordRow =>
  amount > 0 ? { ...r, netIn: Math.max(0, r.netIn - amount) } : { ...r, netOut: Math.max(0, r.netOut + amount) };

/* ── 舊網站 ── */
/** 舊網站存檔是整份蓋掉，而且它手上的可能是好幾天前載入的。換算成「以我們最後看到的為準，它又改了什麼」。
    stamp＝它載入的那一份，持倉最後變動的時間 */
export function fromOld(
  b: Held & Partial<AllocDoc>,
  r: Partial<AllocDoc>,
  stamp: number,
  at: number
): Partial<AllocDoc> {
  if (!r.assets) return r;
  const have = byId(r.assets);
  // 我們後來記的它都沒有，就是載入之後一直沒更新
  const missed = b.assets.some((x) => {
    const y = have.get(x.id);
    return !!y && (x.ops ?? []).some((o) => !y.ops?.some((p) => p.id === o.id));
  });
  if (!missed && stamp >= Math.max(b.refData.valuesAt ?? 0, b.refData.handAt ?? 0)) return r;
  const fx = b.refData.usdToTwd;
  const sum = (l: Op[]) => l.reduce((s, o) => s + o.d, 0);
  const mine = b.assets.flatMap((x): Asset[] => {
    const y = have.get(x.id);
    const id = `old-${at}-${x.id}`;
    if (!y) {
      // 它載入之後才在這邊新增的，它當然沒有；本來就有的，是在那邊刪掉的，只留下之後又存進來的那幾筆
      const later = sum((x.ops ?? []).filter((o) => !o.off && (o.w ?? 0) > stamp));
      const left = qtyOf(x) - later;
      if (left < (isAuto(x) ? 1e-6 : 1)) return [x];
      return later > 0 ? [add(x, -left, fx, id)] : [];
    }
    // 它載入的時候應該是多少；和現在寫的差多少，才是在那邊改的
    const lacks = (x.ops ?? []).filter((o) => !y.ops?.some((p) => p.id === o.id));
    // 同一個分頁前幾次存的，數字早就在它手上了（v 加市值是 adoptValue 記的）
    const own = (o: Op) => /^(old-|v[\d.]+$)/.test(o.id);
    const was = isAuto(y)
      ? roundValue(((y.liveQty as number) + sum(lacks.filter(own))) * (y.livePx ?? 0), y.currency)
      : x.value - sum(lacks.filter((o) => !own(o)));
    const off = y.value - was;
    // 有股價的，兩邊的價格新舊差一點不算；現金差一塊錢也是真的
    if (Math.abs(off) < (isAuto(y) ? Math.max(1, was * 0.002) : 1)) return [x];
    return [add(x, isAuto(x) ? off / (x.livePx || Infinity) : off, fx, id)];
  });
  // 帶著我們的記號、我們這邊卻沒有的，是載入之後被刪掉的；沒有記號的才是在那邊新增的
  const added = r.assets.filter((y) => !withGone(b).some((x) => x.id === y.id) && !y.ops && !y.liveCode);
  const last = (b.snapshots ?? []).reduce((m, s) => (s.monthKey > m ? s.monthKey : m), '');
  return {
    ...r,
    assets: [...mine, ...added],
    removed: b.removed,
    refData: b.refData,
    snapshots: [...(r.snapshots ?? []).filter((s) => s.monthKey > last), ...(b.snapshots ?? [])],
    categoryOrder: b.categoryOrder ?? r.categoryOrder,
    clashes: b.clashes ?? [],
  };
}
