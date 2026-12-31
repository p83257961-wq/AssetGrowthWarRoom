import type { Asset, Op } from './types';

/* 一筆一筆的買賣紀錄（ops）上能算出來的東西：花了多少、改的是哪一筆、平均成本 */

/** 每一檔只留最近幾次 */
export const KEEP = 60;
/** 買賣紀錄最多留幾筆。快滿的時候會先提醒（見 todos） */
export const KEEP_TRADES = 2000;
/** 這一次花了多少：原幣、台幣。更正和拆股沒有花錢 */
export const costOf = (o: Op) => (o.fix ? 0 : o.d * (o.px ?? 1) + (o.c ?? 0));
export const twdOf = (o: Op) => costOf(o) * (o.fx ?? 1);
/** 更正股數讓總資產差了多少：照月底那天的價格和匯率算，這個月的漲跌才會用更正後的股數算 */
export const fixCostOf = (o: Op) => (o.fix && o.px ? o.d * o.px : 0);
export const fixOf = (o: Op) => fixCostOf(o) * (o.fx ?? 1);
/** 改一筆買賣的編號是「e-某次-哪一筆」，刪掉的是「x-哪一筆」 */
export const editOf = (id: string) => (id.startsWith('e-') ? id.slice(id.indexOf('-', 2) + 1) : '');
/** 這一次改的、刪的是哪一筆；不是在改以前的就是空的 */
export const aimOf = (id: string) => editOf(id) || (id.startsWith('x-') ? id.slice(2) : '');
/** 兩台各賣了一次同一批，加起來比手上的多：後面那次照實際還有的算。寫成「改了那一筆」，編號是固定的，每台算出來都一樣 */
const CUT = 'e-zero-';
export const cutId = (id: string) => CUT + id;
export const isCut = (id: string) => id.startsWith(CUT);
/** 手動填的市值改了一次：和同一次記的存提款、買賣分開編號 */
const VALUE = 'val-';
export const valueId = (id: string, asset: string) => `${VALUE}${id}-${asset}`;
export const isValue = (id: string) => id.startsWith(VALUE);
/** 更正股數另外記的那一筆。more＝同一次還有一部分算在上個月的，這是剩下的 */
export const fixId = (id: string, more = false) => `${id}~f${more ? 'x' : ''}`;
export const isFixId = (id: string) => /~f/.test(id);
/** aim 指的是不是 id 這一次。同一次可能買了好幾檔，買賣紀錄的編號是「那一次-哪一檔」 */
export const isAt = (aim: string, id: string) => aim === id || aim.startsWith(`${id}-`);
/** aim 指的是哪一次。編號一模一樣的優先：同一次可能一邊存錢、一邊買了好幾檔。
    帳戶上自己有一筆存提款的（r，沒有股價）不算：那是同一張單另外存進來的錢，不是買賣那一筆 */
export const hostOf = <T extends { id: string; r?: string; px?: number }>(
  l: T[] | undefined,
  aim: string
): T | undefined =>
  l?.find((o) => o.id === aim) ?? l?.find((o) => isAt(aim, o.id) && !(o.r === o.id && o.px === undefined));
/** 拆股拆成幾倍；1＝不是拆股。更正股數會寫照什麼價格算（px），以前的沒寫，差一點點的才算更正 */
export function timesOf(o: Op): number {
  if (!o.fix || o.px) return 1;
  if (o.k) return o.k;
  const k = o.to !== undefined && o.to - o.d > 0 ? o.to / (o.to - o.d) : 1;
  return k > 1.3 || k < 0.77 ? k : 1;
}

/** 整個填成多少的：重填餘額，或核對之後更正的股數。拆股不算，那是倍數 */
export const isSet = (o: Op) => o.to !== undefined && (!o.fix || !!o.px);
/** now 比 was 多拆過幾倍 */
export const splitSince = (was: Op[] = [], now: Op[] = []): number => {
  const more = (x: Op[], y: Op[]) => x.reduce((k, o) => (y.some((p) => p.id === o.id) ? k : k * timesOf(o)), 1);
  return more(now, was) / more(was, now);
};

/** 以前的某一筆，到目前為止被改掉多少：t＝數量（照當時的單位）、c＝原幣金額；k＝那之後一共拆成幾倍；host＝那一筆本身 */
export function changed(ops: Op[], aim: string): { t: number; c: number; k: number; host?: Op } {
  let [f, at, t, c] = [1, 1, 0, 0];
  const host = hostOf(ops, aim);
  for (const o of ops) {
    f *= timesOf(o);
    if (o === host) at = f;
    if (aimOf(o.id) !== aim) continue;
    t = o.t ?? t + (o.d * at) / f;
    c += costOf(o);
  }
  return { t, c, k: f / at, ...(host ? { host } : {}) };
}
/** 一筆買賣的錢後來換過帳戶的：最後換到哪個帳戶、換的是哪一次。沒換過就是 undefined。until＝只看那時候以前換的 */
export function seatOf(
  list: { id: string; ops?: Op[] }[],
  aim: string,
  until = Infinity
): { id: string; op: Op } | undefined {
  let last: { id: string; op: Op } | undefined;
  for (const x of list)
    for (const o of x.ops ?? [])
      if (o.mv !== undefined && !o.off && aimOf(o.id) === aim && (o.w ?? 0) <= until)
        if (!last || (o.w ?? 0) >= (last.op.w ?? 0)) last = { id: x.id, op: o };
  return last;
}
/** 按過復原的是哪幾次。復原之後又重做一次（這次換了帳戶）的不算 */
export const undone = (ops: Op[]): Op[] => {
  const on = new Set(ops.filter((o) => !o.off).map((o) => o.id));
  return ops.filter((o) => o.off && !on.has(o.id));
};
/** 被復原掉的那幾次：改它們、刪它們的也跟著不算 */
export function orphans(ops: Op[], all: Op[] = ops): Set<string> {
  const off = undone(all).map((o) => o.id);
  const lost = off.length ? ops.filter((o) => !o.off && off.some((id) => isAt(aimOf(o.id), id))) : [];
  return new Set(lost.map((o) => o.id));
}

/** 同一筆紀錄有沒有不一樣。欄位的先後不管：剛記的和從雲端讀回來的，順序會不同 */
export const alike = (x: Op | undefined, y: Op | undefined): boolean => {
  if (!x || !y) return x === y;
  const [p, q] = [x, y].map((o) => Object.entries(o).filter(([, v]) => v !== undefined));
  return p.length === q.length && p.every(([k, v]) => y[k as keyof Op] === v);
};

type Seen = Map<string, Pick<Op, 'w' | 'v' | 'off'>>;
/** 兩台同時動了同一筆買賣，只能算一邊的，規則和買賣紀錄那邊一樣：一台改、一台刪，算改的
    （除非刪的時候看到的是更新的那一版）；兩台都改，算比較晚的。
    錢可能進出不同的帳戶，所以整本帳一起看。每一份是「編號 → 什麼時候記的」；回傳 mine 這邊不算數的那幾次 */
export function beaten(mine: Seen, theirs: Seen, base: Seen): Set<string> {
  const fresh = (x: Seen, y: Seen) => {
    /** 每一筆：最後一次改是什麼時候、哪一次；刪掉了沒，刪的時候看到的是哪一版 */
    const out = new Map<string, { edit: number; id: string; gone?: number }>();
    for (const [id, { w = 0, v = 0, off }] of x) {
      const aim = isCut(id) ? '' : aimOf(id);
      if (!aim || off || y.has(id) || base.has(id)) continue;
      const had = out.get(aim) ?? { edit: 0, id: '' };
      const newer = w > had.edit || (w === had.edit && id > had.id);
      out.set(aim, !editOf(id) ? { ...had, gone: v } : newer ? { ...had, edit: w, id } : had);
    }
    return out;
  };
  const [m, t] = [fresh(mine, theirs), fresh(theirs, mine)];
  const lost = new Set<string>();
  for (const [aim, x] of m) {
    const y = t.get(aim);
    if (!y || (x.gone !== undefined && y.gone !== undefined)) continue;
    // 兩台都改、時間剛好一樣的，看編號：每一台都要挑到同一次
    const older = x.edit < y.edit || (x.edit === y.edit && x.id < y.id);
    if (x.gone !== undefined ? y.edit > x.gone : y.gone !== undefined ? x.edit <= y.gone : older) lost.add(aim);
  }
  return new Set(
    [...mine.keys()].filter((id) => !isCut(id) && lost.has(aimOf(id)) && !theirs.has(id) && !base.has(id))
  );
}

/** 那一次是哪一天成交的。沒寫就是記的那天，一律用台灣時間：每一台排出來才會一樣 */
export const dayIn = (o: Pick<Op, 'day' | 'w'>) => o.day ?? new Date((o.w ?? 0) + 8 * 36e5).toISOString().slice(0, 10);

/* ── 平均成本 ──
   只存現在的平均：照成交的先後，買進的照金額攤進去，賣掉的不變，拆股跟著除。
   晚幾天才補記的、要改要刪以前的某一筆，或把兩台的紀錄合起來，就照紀錄倒推回最前面，再重新算到現在 */
interface Step {
  id: string;
  day: string;
  d: number;
  cost: number;
  /** 拆股的倍數 */
  k: number;
  /** 到這一步為止一共拆成幾倍 */
  f: number;
  fix: boolean;
  /** 賣光時的平均成本 */
  avg?: number;
}
/** 晚幾天才補記的，排回成交的那天。拆股前後的股數單位不一樣，不能跨過去；更正也是：
    改對的是一開始就有的股數，之後才補記的買進（就算日期比較早）要算在改對之後的股數上 */
function byDay(l: Step[]): Step[] {
  let n = 0;
  const part = new Map(l.map((s) => [s, s.k === 1 && !s.fix ? n : (n += 2) - 1] as const));
  return [...l].sort((p, q) => part.get(p)! - part.get(q)! || (p.day < q.day ? -1 : p.day > q.day ? 1 : 0));
}
/** 改過的、刪掉的，併回原本那一筆 */
function stepsOf(ops: Op[]): Step[] {
  const out: Step[] = [];
  let f = 1;
  for (const o of ops) {
    const k = timesOf(o);
    f *= k;
    const aim = aimOf(o.id);
    const host = aim ? hostOf(out, aim) : undefined;
    if (host) {
      host.d += o.d * (host.f / f);
      host.cost += costOf(o);
      if (o.day) host.day = o.day;
    } else out.push({ id: o.id, day: dayIn(o), d: k === 1 ? o.d : 0, cost: costOf(o), k, f, fix: !!o.fix, avg: o.avg });
  }
  return byDay(out);
}
const TINY = 1e-9;
type At = [qty: number, avg: number];
const forth = (l: Step[], from: At): At =>
  l.reduce(([q, avg], s): At => {
    if (s.k !== 1) return [q * s.k, avg / s.k];
    const n = q + s.d;
    // 本來一股都沒有的，就是這次買的價格
    return [n, s.fix || s.d <= TINY ? avg : q > TINY ? (avg * q + s.cost) / n : s.cost / s.d];
  }, from);
const back = (l: Step[], from: At): At =>
  l.reduceRight(([q, avg], s): At => {
    if (s.k !== 1) return [q / s.k, avg * s.k];
    const n = q - s.d;
    // 賣光之後又買的，賣之前的平均要看當時記下來的
    if (s.fix || s.d <= TINY) return [n, Number.isNaN(avg) && s.avg ? s.avg : avg];
    // 之前一股都沒有，更早以前的平均就不知道了
    return n > TINY ? [n, (avg * q - s.cost) / n] : [0, NaN];
  }, from);
const near = (x: number | undefined, y: number | undefined) => x === y || (!!x && !!y && Math.abs(x / y - 1) < 1e-5);

/** 紀錄從 was 變成 now 之後的平均成本。a＝照 was 算到現在的樣子 */
export function averageOf(a: Asset, was: Op[], now: Op[]): number | undefined {
  if (!a.liveAvg) return undefined;
  // 太舊的本來就會從最前面被擠掉，不是被刪掉的
  const cut = now.length >= KEEP ? was.findIndex((o) => o.id === now[0].id) : 0;
  const from = back(stepsOf(was.slice(Math.max(0, cut))), [a.liveQty ?? 0, a.liveAvg]);
  const [, avg] = forth(stepsOf(now), from);
  return avg > 0 && Number.isFinite(avg) ? Math.round(avg * 1e6) / 1e6 : a.liveAvg;
}
/** 每一次賣掉賺賠多少（台幣，不含匯率）：拿回的錢，減掉那時候的平均成本。沒填過成本的算不出來 */
export function soldGains(a: Asset): Map<string, number> {
  const out = new Map<string, number>();
  if (!a.liveAvg) return out;
  const ops = a.ops ?? [];
  const steps = stepsOf(ops);
  let at = back(steps, [a.liveQty ?? 0, a.liveAvg]);
  for (const s of steps) {
    if (s.k === 1 && !s.fix && s.d < -TINY && at[1] > 0)
      out.set(s.id, (s.d * at[1] - s.cost) * (ops.find((o) => o.id === s.id)?.fx ?? 1));
    at = forth([s], at);
  }
  return out;
}
type Side = [x: Asset, ops: Op[]];
/** 兩台合起來：沒有人自己填過，就照合好的那一串重算；有人填過，從他填的開始，補上他還沒算到的 */
export function fuseAverage(b: Asset, l: Side, r: Side, all: Op[], preferRemote: boolean): number | undefined {
  const was = b.ops ?? [];
  const told = ([x, ops]: Side) => !near(x.liveAvg, averageOf(b, was, ops));
  const [mine, theirs] = [told(l), told(r)];
  const [x, ops] = !mine && !theirs ? [b, was] : (mine && theirs ? !preferRemote : mine) ? l : r;
  const avg = averageOf(x, ops, all);
  return near(avg, r[0].liveAvg) ? r[0].liveAvg : avg;
}
/** 復原之後。那一次動作自己填過平均成本，就回到原本填的 */
export function undoAverage(before: Asset, after: Asset, cur: Asset, now: Op[]): number | undefined {
  const told = (x: Asset, y: Asset) => !near(y.liveAvg, averageOf(x, x.ops ?? [], y.ops ?? []));
  return told(before, after) && !told(after, cur)
    ? averageOf(before, before.ops ?? [], now)
    : averageOf(cur, cur.ops ?? [], now);
}
