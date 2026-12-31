import type { Asset, Op } from './types';
import {
  aimOf,
  alike,
  averageOf,
  changed,
  costOf,
  cutId,
  fixCostOf,
  fixOf,
  fuseAverage,
  hostOf,
  isAt,
  isCut,
  isSet,
  KEEP,
  orphans,
  splitSince,
  timesOf,
  twdOf,
} from './ops';
import { avg, isAuto, isMoney, mend, paid, priced, qtyOf, tiny, turnOff, unitPx, withQty, type Base } from './qty';

/* 同一檔資產，兩台裝置各改過幾次，合起來是多少。整本帳怎麼合在 fuse，這裡只管一檔的數量 */

/* ── 合併 ──
   每一檔都記得最近改過哪幾次。合併就是把兩邊的紀錄照時間排成一條，從頭再算一遍：
   加減的加減，重填的就以那時填的為準。每台裝置算出來都一樣，跟誰先合、合幾次無關 */
interface Fused {
  q: number;
  ops: Op[];
  liveBase: Asset['liveBase'];
  liveAvg: Asset['liveAvg'];
  /** 兩邊填的數字對不起來，要請使用者看一眼 */
  clash: boolean;
  /** 只有這一邊確認過拆股：價格也要用它的，另一邊的還是拆股前的 */
  split?: 'l' | 'r';
  /** 兩台各賣了一次同一批：這次才發現多賣了幾股、值多少台幣 */
  oversold?: { qty: number; twd: number };
}
const minus = (x: Op[], y: Op[]) => x.filter((o) => !y.some((p) => p.id === o.id));
const sum = (x: Op[], of: (o: Op) => number = (o) => o.d) => x.reduce((s, o) => s + of(o), 0);
/** 先後。同一個時間的看編號：每一台都要排得一樣 */
const early = (p: Op, q: Op) => (p.w ?? 0) - (q.w ?? 0) || p.id.localeCompare(q.id);
const inOrder = (x: Op[]) => [...x].sort(early);
/** 有留紀錄的那幾次之前，本來有多少 */
const startOf = (a: Asset) => qtyOf(a) - sum(a.ops ?? []);

/** 這一次實際差多少，要看它前面有什麼 */
function deltaOf(o: Op, q: number): number {
  if (o.off) return 0;
  if (o.k) return q * (o.k - 1);
  if (o.to === undefined) return o.d;
  const said = o.n ?? o.d;
  // 更正的時候不知道另一台剛買過：填的數字離原本比較近，就是還沒把那幾股算進去，照原本要改的幅度改
  if (o.fix && Math.abs(o.to - q) > Math.abs(said) + 1e-9) return said;
  return o.to + (o.s ?? 0) - q;
}
/** 改、刪以前的某一筆：兩台都動過的話，照先後重算這一次該再退多少 */
function aimed(o: Op, before: Op[]): Op {
  const was = changed(before, aimOf(o.id));
  const [t, tc] = o.all && was.host ? [-was.host.d, -costOf(was.host)] : [o.t as number, o.tc ?? 0];
  const d = (t - was.t) * was.k;
  const c = tc - was.c - d * (o.px ?? 1);
  if (Math.abs(d - o.d) < 1e-9 && Math.abs(c - (o.c ?? 0)) < 1e-6) return o;
  const { c: _, n: _n, ...rest } = o;
  return { ...rest, t, tc, d, ...(Math.abs(c) > 1e-6 ? { c } : {}) };
}
/** 從頭算一遍。實際的差額跟當初以為的不一樣，就留下 n */
function replay(start: number, ops: Op[]): { q: number; ops: Op[] } {
  let q = start;
  const out: Op[] = [];
  for (const o of ops) {
    let next = o;
    if (o.t !== undefined && !o.off) next = aimed(o, out);
    else {
      const d = deltaOf(o, q);
      if (Math.abs(d - o.d) >= 1e-9) {
        const { n: was = o.d, ...rest } = o;
        next = { ...rest, d, ...(o.k || Math.abs(was - d) < 1e-9 ? {} : { n: was }) };
      }
    }
    q += next.d;
    out.push(next);
  }
  return { q, ops: out };
}
/** 整個重填的。counted＝核對之後更正的股數也算 */
const setBy = (counted: boolean) => (o: Op) => isSet(o) && (counted || !o.fix);
/** 從頭算一遍。重填、移除之後別台又扣了錢，扣到變負的：那次重填的時候其實還留著要扣的這些（s），最多就是重填拿掉的那麼多。
    多出來的差額會從它互換的另一邊調回來。先後次序不能動，不然每個帳戶排的不一樣，錢會在帳戶之間兜圈子 */
function runAll(a: Asset, start: number, list: Op[], counted = false): { q: number; ops: Op[] } {
  const mark = setBy(counted);
  let plain = list.map(({ s: _, ...o }): Op => o);
  // 後面又重填過的話，中間變負的會被蓋過去：每一次重填之前都要看，不是只看最後
  const stops = plain.flatMap((o, k) => (k && mark(o) ? [k] : []));
  for (const end of [...stops, plain.length]) {
    const left = keptBack(a, start, plain.slice(0, end), mark);
    if (left.size) plain = plain.map((o, k) => (left.has(k) ? { ...o, s: (o.s ?? 0) + (left.get(k) as number) } : o));
  }
  return replay(start, plain);
}
/** 算到這裡是負的：之前每一次重填各要多留多少 */
function keptBack(a: Asset, start: number, plain: Op[], mark: (o: Op) => boolean): Map<number, number> {
  const left = new Map<number, number>();
  const i = plain.reduce((k, o, j) => (mark(o) ? j : k), -1);
  if (i < 0) return left;
  const x = replay(start, plain);
  if (x.q >= -tiny(a)) return left;
  // 兩台各移除一次的，後面那次什麼都沒拿掉：要看前面幾次一共拿掉多少
  const room = -sum(x.ops.slice(0, i + 1), (o) => (mark(o) ? Math.min(0, o.d) : 0));
  if (!(room > 0)) return left;
  const had = x.ops.reduce<number[]>((l, o) => [...l, l[l.length - 1] + o.d], [start]);
  let need = Math.min(room, -x.q / plain.slice(i + 1).reduce((k, o) => k * timesOf(o), 1));
  // 之前、之後拆過股的，差的股數換算回去
  for (let j = i; j >= 0 && need > tiny(a); j--) {
    if (!mark(plain[j])) need /= timesOf(plain[j]);
    else {
      left.set(j, need);
      // 那次之前手上就沒有那麼多，是更早那次重填拿掉的：那次也要留
      if (had[j] >= need - tiny(a)) break;
    }
  }
  return left;
}
/** 不知道怎麼來的重填，編號是「v多少」。沒有人交代過這筆錢，也就沒有多算要扣的 */
const VAGUE = 'v';
const isVague = (id: string) => /^v[\d.]+$/.test(id);
interface Track {
  ops: Op[];
  gone: Op[];
  /** 差了多少、卻沒有紀錄可以對：太久以前被擠掉的、舊網站直接改的 */
  more: number;
}
/** 這一邊有哪幾次、不要了哪幾次。兜不起來（舊網站直接改數字、沒留編號，或太久沒開、中間的已經被擠掉）：
    at＝這一邊比較晚改，是看過現在的樣子才填的，當作那時整個重填；沒有 at 就只知道差多少，排在所有紀錄前面。
    不能當成「一開始就重填成這個數字」：它知道的那幾次已經在數字裡了，再往上加會算兩次。
    stale＝這一邊剛被舊網站蓋回以前的內容：沒有的是它還不知道，不是不要了 */
function trackOf(b: Asset, x: Asset, at: number | undefined, how: Pick<Op, 'px' | 'fx'>, stale: boolean): Track {
  const ops = x.ops ?? [];
  const lost = minus(b.ops ?? [], ops);
  const off = qtyOf(x) - startOf(b) - sum(ops);
  // 每存一次就四捨五入一次，好幾筆加起來會差一點點，那不是有人改過
  const near = (v: number) => Math.abs(v) <= tiny(b) * (isAuto(b) ? 1 : 5);
  if (stale) return { ops, gone: [], more: near(off) ? 0 : off };
  // 數量裡已經沒有它們了：不算了的。只留最近幾次，太舊的本來就會不見，那種數量還在
  const without = { ops, gone: lost, more: 0 };
  if (near(off) && ops.length < KEEP) return without;
  const more = off - sum(lost);
  const all = [...lost, ...ops];
  if (near(more)) return { ops: all, gone: [], more: 0 };
  if (near(off)) return without;
  if (at === undefined || ops.length >= KEEP) return { ops: all, gone: [], more };
  const q = qtyOf(x);
  // 一定排在它知道的那幾次後面（別台的時鐘可能比較快）
  const w = all.reduce((t, o) => Math.max(t, (o.w ?? 0) + 1), at);
  return { ops: [...all, { id: VAGUE + q, d: more, ...how, to: q, w }], gone: [], more: 0 };
}

/** 舊網站直接改了數字（v 開頭的重填），而這邊有幾筆還沒上傳：它存檔的時候不可能看過，排到它後面去，才不會被蓋掉 */
function unseen(mine: Map<string, Op>, theirs: Map<string, Op>, base: Map<string, Op>): Map<string, number> {
  const typed = [...theirs.values()].filter((o) => isVague(o.id) && !base.has(o.id) && !mine.has(o.id));
  const last = Math.max(0, ...typed.map((o) => o.w ?? 0));
  const late = inOrder([...mine.values()]).filter(
    (o) => !base.has(o.id) && !theirs.has(o.id) && o.to === undefined && timesOf(o) === 1 && (o.w ?? 0) <= last
  );
  return new Map(late.map((o, i) => [o.id, last + (i + 1) / (late.length + 1)]));
}

/* ── 兩台碰到同一次拆股 ── */
/** 兩台各確認了一次的，只算先確認的那次。另一台還不知道已經拆股、照舊的股數記的那幾筆，排到拆股前面去，才會跟著拆。
    drop＝不算的那一次，keep＝留下的那一次，at＝每一筆要改排在什麼時候，only＝只有這一邊確認過 */
function oneSplit(
  L: Track,
  R: Track,
  seen: Map<string, Op>
): { drop?: string; keep?: string; at: Map<string, number>; only?: 'l' | 'r' } {
  const at = new Map<string, number>();
  const has = (l: Op[], o: Op) => l.some((p) => p.id === o.id);
  /** 只有這一邊有的拆股 */
  const own = (x: Op[], y: Op[]) => x.filter((o) => timesOf(o) !== 1 && !has(y, o)).pop();
  const [x, y] = [own(L.ops, R.ops), own(R.ops, L.ops)];
  const first = !y || (x && early(x, y) < 0) ? x : y;
  // 另一邊本來有、後來不要了（還原到拆股之前）的不算；倍數差很多的是兩次不同的拆股
  if (!first || (!(x && y) && [...L.gone, ...R.gone].some((o) => o.id === first.id))) return { at };
  if (x && y && Math.abs(Math.log(timesOf(x) / timesOf(y))) > 0.05) return { at };
  /** 那一台記這一筆的時候，還沒拆 */
  const old = (l: Op[], s: Op | undefined, o: Op) => !s || l.indexOf(o) < l.indexOf(s);
  const late = [
    ...L.ops.filter((o) => old(L.ops, x, o) && !(y && has(R.ops, o))),
    ...R.ops.filter((o) => old(R.ops, y, o) && !(x && has(L.ops, o))),
  ]
    .filter((o) => !seen.has(o.id) && !aimOf(o.id) && (o.w ?? 0) >= (first.w ?? 0))
    .sort((p, q) => (p.w ?? 0) - (q.w ?? 0));
  late.forEach((o, i) => at.set(o.id, (first.w ?? 0) - 1 + (i + 1) / (late.length + 1)));
  return { at, ...(x && y ? { drop: first === x ? y.id : x.id, keep: first.id } : { only: x ? 'l' : 'r' }) };
}

/* ── 兩台各賣了一次同一批 ── */
/** 少賣 n 股，寫成「改了那一筆」。之後要改、要刪那一筆，才會從實際的樣子算起。last＝那一筆到目前為止最後改的那一次 */
const cutOf = (sale: Op, n: number, last: Op): Op => {
  const px = costOf(sale) / sale.d;
  const [t, tc] = last === sale ? [0, 0] : [last.t ?? 0, last.tc ?? 0];
  const fx = sale.fx ? { fx: sale.fx } : {};
  return { id: cutId(sale.id), d: n, t: t + n, tc: tc + n * px, px, ...fx, w: (last.w ?? 0) + 0.5 };
};
/** 每一筆買賣算到最後實際是幾股（照當時的單位）：後來改過、刪掉、少賣的，都算回原本那一筆 */
function finalOf(ops: Op[]): Map<Op, number> {
  const out = new Map<Op, number>();
  /** 到那一筆為止一共拆成幾倍 */
  const at = new Map<Op, number>();
  let k = 1;
  for (const o of ops) {
    k *= timesOf(o);
    const host = aimOf(o.id) ? hostOf([...out.keys()], aimOf(o.id)) : undefined;
    if (host) out.set(host, (out.get(host) as number) + (o.d * (at.get(host) as number)) / k);
    else {
      out.set(o, timesOf(o) === 1 ? o.d : 0);
      at.set(o, k);
    }
  }
  return out;
}
/** 照順序加起來，第一次變成負的時候：往回找最近的一次賣（can＝哪些可以扣），它多賣了幾股。沒有就是 null */
function oversold(start: number, ops: Op[], can: (o: Op) => boolean): { sale: Op; n: number } | null {
  const list = [...finalOf(ops)];
  let q = start;
  const i = list.findIndex(([o, d]) => (q = q * timesOf(o) + d) < -1e-6);
  // 中間拆過股的，差的股數換算回去
  let k = 1;
  for (let j = i; j >= 0; j--) {
    const [o, d] = list[j];
    if (can(o) && d < -1e-9) return { sale: o, n: Math.min(-d, -q / k) };
    k *= timesOf(o);
  }
  return null;
}
/** 股數不會是負的：加起來賣得比手上多，就從比較晚的那次扣，照實際還有的算。收錢的帳戶也要跟著退，見 fuse 的 refund。
    每次合併都從頭重算：先賣的那次後來刪掉了，後賣的就又全部算數。seen＝兩邊本來就都有的，早就算好了 */
function noShort(a: Asset, start: number, list: Op[], seen: Map<string, Op>): { q: number; ops: Op[] } {
  const plain = list.filter((o) => !isCut(o.id));
  const had = new Set(list.filter((o) => isCut(o.id)).map((o) => o.id));
  const can = (o: Op) =>
    !o.off && !o.fix && !aimOf(o.id) && o.to === undefined && (!seen.has(o.id) || had.has(cutId(o.id)));
  /** 每一筆最後一次改在哪裡：少賣的寫在它後面 */
  const last = new Map<string, Op>();
  for (const o of plain) last.set((aimOf(o.id) && hostOf(plain, aimOf(o.id))?.id) || o.id, o);
  /** 哪一次賣、少賣幾股 */
  const less = new Map<string, number>();
  const withCuts = () =>
    plain.flatMap((o) => {
      const sale = plain.find((p) => less.has(p.id) && last.get(p.id) === o);
      return sale ? [o, cutOf(sale, less.get(sale.id) as number, o)] : [o];
    });
  for (let n = 0; ; n++) {
    const x = runAll(a, start, withCuts());
    const over = n < 30 ? oversold(start, x.ops, can) : null;
    if (!over) return x;
    const { sale } = over;
    less.set(sale.id, Math.round(((less.get(sale.id) ?? 0) + over.n) * 1e8) / 1e8);
  }
}

/** 不夠扣的補到 0，編號是「zero-最後一次」 */
const ZERO = 'zero-';
/** 從頭算一遍，見 runAll、noShort。最後還是不夠扣的（兩台各花了一筆，加起來比帳戶裡的還多）補到 0，short＝要請使用者看一眼 */
function rerun(
  a: Asset,
  start: number,
  list: Op[],
  seen: Map<string, Op> = new Map()
): { q: number; ops: Op[]; short: boolean } {
  // 補到 0 的每次重算：之後錢又進來了，就不用再補
  const plain = list.filter((o) => !o.id.startsWith(ZERO));
  // 起點就是負的，是紀錄不完整：不要去動已經賣掉的
  let { q, ops } = isAuto(a) && start > -1e-6 ? noShort(a, start, plain, seen) : runAll(a, start, plain);
  // 核對過股數之後，別台才刪掉更早的一筆買進：核對的時候就已經沒有那幾股了，更正的要少扣一點
  if (q < 0) ({ q, ops } = runAll(a, start, ops, true));
  if (q >= 0) return { q, ops, short: false };
  const last = ops[ops.length - 1];
  const how = priced(a, unitPx(a), last?.fx ?? 1);
  // 上次就提醒過、差一樣多的，不用每次都再提醒
  const told = [...seen.values()].some((o) => o.id.startsWith(ZERO) && Math.abs(o.d + q) <= tiny(a));
  const zero: Op = { id: ZERO + last?.id, d: -q, ...how, w: last?.w ?? 0 };
  return { q: 0, ops: [...ops, zero], short: q < -tiny(a) && !told };
}

/** 哪一份月底成本比較可信：月份新的、拆過股的、價格定案的、有改過的 */
function betterBase(old: Asset['liveBase'], x: Base, y: Base, L: Op[], R: Op[], preferRemote: boolean): boolean {
  if (x.month !== y.month) return x.month > y.month;
  const cut = (l: Op[], other: Op[]) => minus(l, other).some((o) => timesOf(o) !== 1);
  if (cut(L, R) !== cut(R, L)) return cut(L, R);
  if (!!x.est !== !!y.est) return !x.est;
  const was = JSON.stringify(old);
  if (JSON.stringify(x) === was) return false;
  return JSON.stringify(y) === was || !preferRemote;
}

/** stale＝雲端那一份剛被舊網站蓋掉過，見 trackOf */
export function fuseQty(b: Asset, l: Asset, r: Asset, preferRemote: boolean, fx = 1, stale = false): Fused {
  const how = priced(b, unitPx(b), fx);
  const L = trackOf(b, l, preferRemote ? undefined : Date.now(), how, false);
  const R = trackOf(b, r, preferRemote ? Date.now() : undefined, how, stale);
  const [B, A, Z] = [b.ops ?? [], L.ops, R.ops].map((x) => new Map(x.map((o) => [o.id, o])));
  const auto = isAuto(b);
  const split: ReturnType<typeof oneSplit> = auto ? oneSplit(L, R, B) : { at: new Map() };
  const gone = new Set([...L.gone, ...R.gone].map((o) => o.id));
  if (split.drop) gone.add(split.drop);
  // 另一台已經換成它自己那一次了，不是不要拆：兩次裡一定要留一次
  if (split.keep) gone.delete(split.keep);
  // 改的、刪的那一筆已經沒有了（另一台還原到更早以前）：也就不用再改它
  const lost = [...gone].filter((id) => !aimOf(id));
  const moot = (id: string) => !!aimOf(id) && lost.some((h) => isAt(aimOf(id), h));
  const all = [...new Set([...B.keys(), ...A.keys(), ...Z.keys()])].filter((id) => !gone.has(id) && !moot(id));
  const merged = all.map((id) => {
    const [o, x, y] = [B.get(id), A.get(id), Z.get(id)];
    // 兩台各做了同一件事：以先做的為準，每台算出來才會一樣。都刪掉同一筆的看後做的：其中一台可能先改過才刪
    // 有一台按了復原的也看後做的
    if (x && y && x.w !== y.w) return (x.w ?? 0) < (y.w ?? 0) === !(aimOf(id) || x.off || y.off) ? x : y;
    return (!x || alike(x, o) ? (y ?? x ?? o) : !y || alike(y, o) ? x : preferRemote ? y : x) as Op;
  });
  // 復原掉的那一筆，另一台之後改它、刪它的也不算
  const dead = orphans(merged);
  const at = new Map([...split.at, ...unseen(A, Z, B), ...unseen(Z, A, B)]);
  const list = inOrder(
    merged.filter((o) => !dead.has(o.id)).map((o) => (at.has(o.id) ? { ...o, w: at.get(o.id) } : o))
  );
  const start = startOf(b) + L.more + R.more;
  const { q, ops, short } = rerun(b, start, list, B);
  const cuts = auto ? ops.filter((o) => isCut(o.id) && !B.has(o.id)) : [];

  // 有人重填過，而另一邊也改過、看到的不是同一個數字。只是確認拆股的不算
  const typed = ops.filter((o) => o.to !== undefined && !B.has(o.id));
  const last = typed[typed.length - 1];
  const [other, theirs] = last && A.has(last.id) ? [r, R] : [l, L];
  const moved = !!theirs.more || theirs.gone.length > 0 || theirs.ops.some((o) => !B.has(o.id) && timesOf(o) === 1);
  const seen =
    last && moved && Math.abs(qtyOf(other) - qtyOf(b)) > tiny(b) && Math.abs(qtyOf(other) - (last.to ?? 0)) > tiny(b);
  return {
    q,
    ops: ops.slice(-KEEP),
    liveBase: fuseCost(b, l, r, L, R, ops, preferRemote),
    liveAvg: fuseAverage(b, [l, L.ops], [r, R.ops], ops, preferRemote),
    clash: short || (!!seen && !(A.has(last.id) && Z.has(last.id))),
    ...(split.only ? { split: split.only } : {}),
    ...(cuts.length ? { oversold: { qty: sum(cuts), twd: sum(cuts, twdOf) } } : {}),
  };
}
/** 這個月的成本：以比較可信的那一份為準，再補上它沒算到的買賣和更正 */
function fuseCost(
  b: Asset,
  l: Asset,
  r: Asset,
  L: Track,
  R: Track,
  all: Op[],
  preferRemote: boolean
): Asset['liveBase'] {
  const [x, y] = [l.liveBase, r.liveBase];
  if (!x || !y) return x ?? y;
  // 有一邊的紀錄被擠掉過，只有它自己的成本是齊的
  const full = !!L.more !== !!R.more && x.month === y.month;
  const mine = full ? !!L.more : betterBase(b.liveBase, x, y, L.ops, R.ops, preferRemote);
  const [main, had] = mine ? [x, L.ops] : [y, R.ops];
  const more = (of: (o: Op) => number) => sum(all, of) - sum(had, of);
  const fixed = (o: Op) => (o.fix && timesOf(o) === 1 ? o.d : 0);
  // 換月的那台還不知道拆股了：月底的股數和價格是拆股前的
  const k = splitSince(had, all);
  return {
    ...main,
    px: main.px / k,
    qty: main.qty * k + more(fixed),
    cost: main.cost + more(costOf) + more(fixCostOf),
    twd: main.twd + more(twdOf) + more(fixOf),
  };
}

/** 這一檔在別台被移除了，這邊同時又買賣、存提過：移除的時候沒算到的那幾筆留下來，錢才不會多出來或不見。
    沒有就回傳 null。under＝賣掉或拿出去的比較多，已經沒有東西可以扣了 */
export function leftOver(b: Asset, x: Asset): { asset: Asset | null; under: boolean } {
  const more = minus(x.ops ?? [], b.ops ?? []).filter((o) => !o.fix && (isAuto(b) || o.to === undefined || isMoney(b)));
  const q = sum(more);
  if (q <= tiny(b)) return { asset: null, under: q < -tiny(b) };
  const { ops: _, liveBase: base, ...rest } = x;
  const liveBase = base && { ...base, qty: 0, cost: sum(more, costOf), twd: sum(more, twdOf) };
  const asset = { ...withQty(rest as Asset, q, isAuto(b)), ...(liveBase ? { liveBase } : {}), ops: more };
  return { asset: isAuto(asset) ? { ...asset, liveHeld: Math.min(asset.liveHeld ?? q, q) } : asset, under: false };
}
/** 一邊換了代號、或開關過自動更新，另一邊同時買賣過：把那幾筆照金額換算成新的單位，和換好的那一份排在一起從頭再算；
    不要了的（還原備份）也拿掉。手動填市值的投資，重填只是漲跌，不是買賣，不用補 */
export function carry(to: Asset, from: Asset, base: Asset, fx: number): Asset {
  const px = unitPx(to);
  if (!(px > 0)) return to;
  const track = trackOf(base, from, undefined, priced(base, unitPx(base), fx), false);
  const gone = new Set(track.gone.map((o) => o.id));
  const count = (o: Op) => !o.off && timesOf(o) === 1 && (o.to === undefined || isAuto(base) || isMoney(base));
  const more = minus(minus(from.ops ?? [], base.ops ?? []), to.ops ?? []).filter(count);
  const go = (o: Op): Op => {
    const { px: was, c: _, k: _k, n: _n, s: _s, avg: _a, ...rest } = o;
    // 本來是股數、現在是金額的，值多少看現在的價格；花了多少另外照當時的算
    const each = (isAuto(from) && !isAuto(to) ? unitPx(from) : (was ?? 1)) / px;
    const d = o.d * each;
    const c = o.fix ? 0 : costOf(o) - d * px;
    return {
      ...rest,
      d,
      px,
      ...(Math.abs(c) > 1e-6 ? { c } : {}),
      ...(o.t === undefined ? {} : { t: o.t * each }),
      ...(o.to === undefined ? {} : { to: o.to * each }),
    };
  };
  const theirs = new Map((from.ops ?? []).map((o) => [o.id, o]));
  const kept = (to.ops ?? [])
    .filter((o) => !gone.has(o.id))
    .map((o) => {
      const x = theirs.get(o.id);
      if (!x || o.off) return o;
      // 另一邊按過復原的；兩邊都刪過同一筆的，和 fuseQty 一樣看後做的那次
      return x.off ? x : aimOf(o.id) && (x.w ?? 0) > (o.w ?? 0) ? go(x) : o;
    });
  if (!more.length && same(kept, to.ops)) return to;
  const next = withOps(to, [...kept, ...more.map(go)]);
  const fixed = more.filter((o) => o.fix).map(go);
  return fixed.reduce((x, o) => ({ ...x, ...mend(x.liveBase, o.d, px, o.fx ?? 1) }), next);
}

export interface Over {
  id: string;
  /** 多交代了多少錢（台幣）：當初以為的差額，減掉實際的 */
  twd: number;
  /** 當初以為的差額（台幣）。0＝填的和原本一樣，根本沒有交代過 */
  said: number;
  w: number;
}
export function overOf(a: Asset): Over[] {
  // 手動填市值的投資，重填只是漲跌，沒有人交代過錢
  if (!isAuto(a) && !isMoney(a)) return [];
  return (a.ops ?? [])
    .filter((o) => o.n !== undefined && o.to !== undefined && !o.fix && !isVague(o.id))
    .map((o) => {
      const said = twdOf({ ...o, d: o.n as number });
      return { id: o.id, twd: said - twdOf(o), said, w: o.w ?? 0 };
    })
    .filter((o) => Math.abs(o.twd) >= 1);
}
/** 和那次重填互換的另一邊（同一個編號、在別的帳戶或標的上）：少交代多少，就跟著調多少 */
export function matchOver(a: Asset, id: string, twd: number): Asset {
  const o = a.ops?.find((x) => x.id === id);
  if (!o || !a.ops) return a;
  const n = o.n ?? o.d;
  const d = n + twd / ((o.px ?? 1) * (o.fx ?? 1));
  if (Math.abs(d - o.d) < tiny(a) / 100) return a;
  const { n: _, ...rest } = o;
  const { q, ops } = rerun(
    a,
    startOf(a),
    a.ops.map((x) => (x !== o ? x : Math.abs(d - n) < 1e-9 ? { ...rest, d } : { ...x, d, n }))
  );
  const more = (of: (o: Op) => number) => sum(ops, of) - sum(a.ops as Op[], of);
  return { ...withQty(a, q), ...avg(averageOf(a, a.ops, ops)), ...paid(a.liveBase, more(costOf), more(twdOf)), ops };
}

/** 拿掉其中幾次，剩下的照順序再算一遍 */
export const withoutOps = (a: Asset, ids: Set<string>): Asset =>
  withOps(
    a,
    (a.ops ?? []).filter((o) => !ids.has(o.id))
  );
/** 紀錄換成這一串，從頭再算一遍 */
export function withOps(a: Asset, list: Op[]): Asset {
  const { q, ops } = rerun(a, startOf(a), inOrder(list));
  const more = (of: (o: Op) => number) => sum(ops, of) - sum(a.ops ?? [], of);
  return {
    ...withQty(a, q),
    ...avg(averageOf(a, a.ops ?? [], ops)),
    ...paid(a.liveBase, more(costOf), more(twdOf)),
    ops,
  };
}

/* ── 復原 ── */
/** 復原某一次改動：那一次不算了，後面的照順序再算一遍 */
export function undoQty(before: Asset, after: Asset, cur: Asset): Asset {
  const auto = isAuto(before);
  const src = auto ? { ...cur, liveQty: cur.liveQty ?? 0 } : cur;
  const ops = cur.ops ?? [];
  const done = new Set(minus(after.ops ?? [], before.ops ?? []).map((o) => o.id));
  // 沒有留下編號的改法：之後沒人再動過，就直接放回去
  if (!done.size && qtyOf(before) !== qtyOf(after) && qtyOf(cur) === qtyOf(after))
    return { ...withQty(src, qtyOf(before), auto), ...undoCost(before, after, cur, ops) };
  if (!ops.some((o) => done.has(o.id) && !o.off)) return cur;
  const now = { ...src, ops: cur.ops };
  const res = rerun(
    now,
    startOf(now),
    ops.map((o) => (done.has(o.id) ? turnOff(o) : o))
  );
  const { ops: _, ...rest } = withQty(src, res.q, auto);
  return { ...rest, ...undoCost(before, after, cur, res.ops), ops: res.ops };
}
/** 這個月的成本：拿掉的那幾次花的錢扣回來；更正、拆股另外改過起點的，把起點也放回去。
    已經換月的，起點是月底定的，不動 */
function undoCost(before: Asset, after: Asset, cur: Asset, left: Op[]): Partial<Asset> {
  const [x, y, b] = [before.liveBase, after.liveBase, cur.liveBase];
  if (!b) return {};
  if (x && y && JSON.stringify(b) === JSON.stringify(y) && same(cur.ops, after.ops)) return { liveBase: x };
  const done = minus(after.ops ?? [], before.ops ?? []);
  const fix = x && y && b.month === x.month && x.month === y.month;
  const off = (k: 'cost' | 'twd', of: (o: Op) => number) =>
    b[k] + sum(left, of) - sum(cur.ops ?? [], of) - (fix ? y[k] - x[k] - sum(done, of) : 0);
  return {
    liveBase: { ...b, qty: b.qty - (fix ? y.qty - x.qty : 0), cost: off('cost', costOf), twd: off('twd', twdOf) },
  };
}
const same = (x: Op[] | undefined, y: Op[] | undefined) => JSON.stringify(x ?? []) === JSON.stringify(y ?? []);
