import type { AllocDoc, Asset, Flow, GrowthDoc, Op, Trade } from './types';
import { totalsOf } from './alloc';
import { BIG } from './calc';
import { dayOf } from './format';
import { KEEP_GONE, mateOf, overAll, uncount, withGone } from './fuse';
import { aimOf, changed, costOf, cutId, fixOf, isAt, isFixId, KEEP, twdOf, undone } from './ops';
import { isMoney } from './qty';

/* 持倉和紀錄（存提款、買賣）是兩份文件，分開送、分開合。兩台同時動過、只送到一半、被舊網站蓋掉，
   兩邊說的就會不一樣。這裡負責對帳，原則是以持倉為準：錢真的進出了多少，紀錄就跟著寫多少 */

export interface Books {
  g: GrowthDoc;
  a: AllocDoc;
}
export const byDate = (l: Flow[]) => [...l].sort((p, q) => q.date.localeCompare(p.date));
/** 這筆買賣和它的錢是用同一個編號記的：「編號-哪一檔」 */
export const opOf = (t: Trade) => (t.id.endsWith(`-${t.asset}`) ? t.id.slice(0, -t.asset.length - 1) : t.id);

/** 大筆存提款當時的總資產，是那時候帳上有的。之後把更早的一筆整個退掉了，那個數字就不對了：拿掉，改用估的 */
export const loosen = (flows: Flow[], gone: Flow | undefined): Flow[] =>
  !gone || !flows.some((f) => f.was && (f.o ?? 0) > (gone.o ?? 0))
    ? flows
    : flows.map((f) => {
        const { was, ...rest } = f;
        return was && (f.o ?? 0) > (gone.o ?? 0) ? rest : f;
      });

/* ── 兩台同時動過 ── */
/** 用外面的錢買的，那筆存進來的錢跟著改成 twd */
export const paidBy = (flows: Flow[], t: Trade, twd: number, w: number): Flow[] => {
  if (t.acct) return flows;
  const line = flows.filter((f) => rootOf(f.id) === opOf(t) && !f.fix && !lessOf(f));
  const mine = line.find((f) => !f.in);
  const more = twd - t.twd;
  if (!mine) {
    // 已經算進月結的那一筆不動，差的是現在才動的錢：另外記在現在這一期（和 squareFlows 同一個編號）
    if (!line.length || Math.abs(more) < 1) return flows;
    const { in: _, was: _w, ...rest } = line[0];
    return byDate([{ ...rest, id: `${opOf(t)}~x`, amount: more, w, by: t.id }, ...flows]);
  }
  const amount = mine.amount + more;
  const next = flows.flatMap((f) => (f !== mine ? [f] : Math.abs(amount) < 1 ? [] : [{ ...f, amount, w, by: t.id }]));
  return loosen(next, mine);
};
/** 編號，和它是哪一次動作的一部分：「那一次-哪一檔」→「那一次-哪一檔」「那一次」 */
const rootsOf = (id: string): string[] => {
  const out = [];
  for (let k = id; k; k = k.slice(0, Math.max(0, k.lastIndexOf('-')))) out.push(k);
  return out;
};
/** 兩份文件是分開送的，別台剛好也動了同一筆的話，兩邊說的可能不一樣，以持倉為準：
    持倉裡已經刪掉、或按過復原的買賣，紀錄和當時存進來的錢也一起拿掉 */
export function dropDead(d: Books): Books {
  const ops = withGone(d.a).flatMap((x) => x.ops ?? []);
  const off = new Map(undone(ops).flatMap((o) => (aimOf(o.id) ? [] : [[o.id, o]])));
  const cut = new Map(ops.flatMap((o) => (o.id.startsWith('x-') && !o.off ? [[o.id.slice(2), o]] : [])));
  if (!off.size && !cut.size) return d;
  const killer = (t: Trade) => {
    const x = cut.get(t.id);
    return rootsOf(t.id).flatMap((k) => off.get(k) ?? [])[0] ?? (x && (x.v ?? 0) >= (t.w ?? 0) ? x : undefined);
  };
  const gone = new Map(
    d.g.trades.flatMap((t) => {
      const o = killer(t);
      return o ? [[t, o.w ?? 0] as const] : [];
    })
  );
  // 存提款也一樣：餘額已經退回去的就跟著拿掉。刪掉之後又復原的，時間比刪掉還晚：是持倉那一份還沒送到
  const dead = (f: Flow) => {
    const x = cut.get(f.id);
    return !!f.acct && !f.fix && (off.has(f.id) || (!!x && (x.w ?? 0) >= (f.w ?? 0)));
  };
  const flows = d.g.flows.filter((f) => !dead(f));
  if (!gone.size && flows.length === d.g.flows.length) return d;
  // 別台剛好月結，已經把它算進去了：那個月的總資產裡還有這筆錢，一起扣掉
  const h = d.g.flows.filter((f) => f.in && dead(f)).reduce(uncount, { records: d.g.records, flows });
  return {
    ...d,
    g: {
      ...d.g,
      records: h.records,
      trades: d.g.trades.filter((t) => !gone.has(t)),
      flows: [...gone].reduce((l, [t, w]) => paidBy(l, t, 0, w), flows),
    },
  };
}
/** 兩台各賣了一次同一批，多賣的那幾股持倉那邊沒有算（見 qty 的 noShort）：買賣紀錄也照實際的寫。
    移除、重填成多少的那次，錢進出帳戶的也一樣：別台更早就動過，實際的差額和當初以為的（n）不同。
    外面進出的不動，存提款照原本的金額記，重複的由 evenOut 另外扣。換過帳戶的，帳戶也照持倉那邊的 */
export function matchTrades(d: Books): Books {
  const all = new Map(withGone(d.a).map((x) => [x.id, x.ops ?? []]));
  const seats = new Map<string, { id: string; w: number }>();
  for (const [id, ops] of all)
    for (const o of ops)
      if (o.mv !== undefined && !o.off && (o.w ?? 0) >= (seats.get(aimOf(o.id))?.w ?? 0))
        seats.set(aimOf(o.id), { id, w: o.w ?? 0 });
  const ids = new Map([...all].map(([id, ops]) => [id, new Set(ops.map((o) => o.id))]));
  const redone = (o: Op) => o.to !== undefined && !o.fix && o.n !== undefined;
  const less = new Map([...all].map(([id, ops]) => [id, ops.filter(redone)]));
  let moved = false;
  const trades = d.g.trades.map((row) => {
    const seat = row.acct && seats.get(row.id)?.id;
    const t = seat && seat !== row.acct ? { ...row, acct: seat } : row;
    if (t !== row) moved = true;
    const cut =
      !!ids.get(t.asset)?.has(cutId(t.id)) || (!!t.acct && !!less.get(t.asset)?.some((o) => isAt(t.id, o.id)));
    if (!cut && !t.cut) return t;
    const { host, t: dq, c } = changed(all.get(t.asset) ?? [], t.id);
    if (!host) return t;
    const each = host.fx ?? 1;
    const [qty, twd] = [host.d + dq, Math.round((costOf(host) + c) * each)];
    const near = Math.abs(qty - t.qty) < 1e-6 && Math.abs(twd - t.twd) <= 1;
    if (near && cut === !!t.cut) return t;
    moved = true;
    const { cut: _, was, ...rest } = t;
    // 重填的那次，實際的差額就寫在它自己身上：之後要改，從那裡算起
    const put = host.to !== undefined;
    const old = put ? { qty: host.d, twd: Math.round(costOf(host) * each) } : (was ?? { qty: t.qty, twd: t.twd });
    // 先賣的那次後來刪掉了，這次又全部算數
    const whole = (put || !cut) && Math.abs(old.qty - qty) < 1e-6 && Math.abs(old.twd - twd) <= 1;
    return { ...rest, qty, twd, ...(whole ? {} : { was: old }), ...(cut ? { cut } : {}) };
  });
  return moved ? { ...d, g: { ...d.g, trades } } : d;
}
const LESS = 'less-';
/** 「less-編號」是第一筆，已經月結之後又多出來的寫「less-編號~1」 */
const lessOf = (f: Flow) => (f.id.startsWith(LESS) ? f.id.slice(LESS.length).replace(/~\d+$/, '') : '');
/** 兩台裝置都改過同一個帳戶：後填的那次交代的錢裡，有一部分另一台已經記過了。記一筆相反的，才不會算兩次。
    金額每次都從持倉的紀錄重新算，做幾次、在哪台做，結果都一樣；已經算進月結的不動，差的另外記 */
export function evenOut(d: Books): Books {
  const known = new Set(d.g.flows.map((f) => f.id));
  const all = withGone(d.a);
  const ops = new Set(all.flatMap((x) => (x.ops ?? []).map((o) => o.id)));
  const over = overAll(all);
  const mine = new Map<string, Flow[]>();
  for (const f of d.g.flows) if (lessOf(f)) mine.set(lessOf(f), [...(mine.get(lessOf(f)) ?? []), f]);
  const drop = new Set<Flow>();
  const more: Flow[] = [];
  for (const id of new Set([...over.keys(), ...mine.keys()])) {
    // 那次說是股息、利息的，差額本來就是賺賠，不用補；找不到那一筆，可能是還沒同步過來，下次再看。
    // 填的和原本一樣、什麼都沒問的，也要補
    const told = known.has(id) || ops.has(`x-${id}`) || Math.abs(over.get(id)?.said ?? 1) < 1;
    // 太久以前的，持倉那邊已經沒留紀錄了：維持原樣
    if (told && !over.has(id) && !ops.has(id)) continue;
    const x = told && !mateOf(all, id) ? over.get(id) : undefined;
    const had = mine.get(id) ?? [];
    const closed = had.filter((f) => f.in);
    // 月結退回重做過的話，還沒算進去的可能有好幾筆：併成一筆
    const [open, ...rest] = had.filter((f) => !f.in);
    const own = d.g.flows.find((f) => f.id === id);
    // 整筆都是重複的，就照當初記的金額全部抵銷：「記錯了」的更正是照月底的價格算的，和現在值多少不一樣
    const whole = own?.fix && x && Math.abs(x.twd - x.said) < 1;
    const amount = -Math.round(whole ? own.amount : (x?.twd ?? 0)) - closed.reduce((s, f) => s + f.amount, 0);
    if (!rest.length && (open ? Math.abs(open.amount - amount) < 1 : Math.abs(amount) < 1)) continue;
    for (const f of [open, ...rest]) if (f) drop.add(f);
    // 跟著它要抵銷的那一筆；沒有的話就是重填的那天（別台的時鐘可能比較快，不能記到未來去）
    const date = open?.date ?? own?.date ?? dayOf(new Date(Math.min(x?.w ?? Infinity, Date.now())));
    const name = `${LESS}${id}${closed.length ? `~${closed.length}` : ''}`;
    if (amount)
      more.push({ id: name, date, amount, note: '兩台裝置重複記的，扣掉', ...(own?.fix ? { fix: true } : {}) });
  }
  if (!more.length && !drop.size) return d;
  return { ...d, g: { ...d.g, flows: byDate([...more, ...d.g.flows.filter((f) => !drop.has(f))]) } };
}

/** 「編號~…」是同一次動作後來又補記的 */
const rootOf = (id: string) => id.replace(/~.*$/, '');
/** 同一次動作的存提款和更正是兩筆，分開對 */
const lineOf = (id: string) => (isFixId(id) ? `${rootOf(id)}~f` : rootOf(id));
/** 那一次動到的（o）算不算在這一筆裡：更正的看它身上寫的是哪一筆（r），存提款的只看真的進出的錢。
    「記錯了，沒有這一項」是把整項拿掉，那一次本身不是更正，編號一樣的就是它 */
export const partOf = (o: Op, f: Pick<Flow, 'id' | 'fix'>) =>
  isFixId(f.id) ? (o.r ? lineOf(o.r) === lineOf(f.id) : !!o.off) : !!o.fix === !!f.fix || (!!f.fix && f.id === o.id);
/** 這筆存提款是因為哪一次動作 */
export const causeOf = (f: Flow) => lessOf(f) || rootOf(f.id);
/** 多久以內的才對帳：更早的紀錄可能已經被擠掉，對不準 */
const RECENT = 30 * 864e5;
/** 一次動作讓整本帳多了多少錢，就應該記多少存提款。兩台同時改、刪同一筆買賣，又剛好月結的話，兩份文件可能對不起來：
    以持倉為準，差的那些另外記一筆。重填餘額的由 evenOut 處理；紀錄不完整的（太久以前、匯入過）都不動 */
export function squareFlows(d: Books): Books {
  const rows = withGone(d.a);
  if (d.a.removed.length >= KEEP_GONE) return d;
  /** 每一次動作動到的，和後來改它、刪它的。十年下來有上千筆，先編好索引，不要每一筆都從頭找 */
  const by = new Map<string, Op[]>();
  for (const x of rows)
    for (const o of x.ops ?? [])
      for (const k of new Set([...rootsOf(o.id), ...rootsOf(aimOf(o.id))])) by.set(k, [...(by.get(k) ?? []), o]);
  const mine = new Map<string, Flow[]>();
  for (const f of d.g.flows) {
    const id = `${lineOf(f.id)}${f.fix ? '+' : ''}`;
    if (by.has(rootOf(f.id)) && !lessOf(f) && !f.acct) mine.set(id, [...(mine.get(id) ?? []), f]);
  }
  const early = since(rows);
  const now = Date.now();
  const drop = new Set<Flow>();
  const more: Flow[] = [];
  for (const list of mine.values()) {
    const id = rootOf(list[0].id);
    const ops = (by.get(id) as Op[]).filter((o) => partOf(o, list[0]));
    const first = Math.min(...ops.filter((o) => isAt(o.id, id)).map((o) => o.w ?? 0));
    if (!Number.isFinite(first) || first <= early || first < now - RECENT) continue;
    if (ops.some((o) => o.to !== undefined && !(o.fix && o.px))) continue;
    // 紀錄這邊剛改過、持倉那邊還沒有：另一份文件還在路上
    const last = Math.max(...ops.map((o) => o.w ?? 0));
    if (list.some((f) => (f.w ?? 0) > last && (f.w ?? 0) > now - 864e5)) continue;
    const off = Math.round(ops.reduce((t, o) => t + twdOf(o) + fixOf(o), 0)) - list.reduce((t, f) => t + f.amount, 0);
    if (Math.abs(off) <= 2) continue;
    // 還沒月結的那一筆直接改；都算進月結了，就另外記在現在這一期
    const open = list.find((f) => !f.in);
    if (open) drop.add(open);
    const amount = (open?.amount ?? 0) + off;
    const { in: _, ...rest } = open ?? list[0];
    if (Math.abs(amount) >= 1) more.push({ ...rest, id: open?.id ?? `${lineOf(list[0].id)}~x`, amount });
  }
  if (!more.length && !drop.size) return d;
  return { ...d, g: { ...d.g, flows: byDate([...more, ...d.g.flows.filter((f) => !drop.has(f))]) } };
}

/* ── 只送到一半 ── */
/** 這次新記的存提款、買賣，和持倉裡的那一次互相註明。之後少了一邊，才看得出來是還沒送到 */
export function tie(was: Books, now: Books): Books {
  const had = new Set(withGone(was.a).flatMap((x) => (x.ops ?? []).map((o) => o.id)));
  const fresh = withGone(now.a).flatMap((x) => (x.ops ?? []).filter((o) => !had.has(o.id)));
  if (!fresh.length) return now;
  const old = new Set([...was.g.flows, ...was.g.trades].map((x) => x.id));
  const mark = <T extends { id: string; o?: number }>(l: T[]) =>
    l.map((x) => {
      const id = rootOf(x.id);
      const o = old.has(x.id) ? undefined : fresh.find((p) => isAt(p.id, id) || isAt(id, p.id));
      return o ? { ...x, o: o.w } : x;
    });
  // 大筆的，順便記下還沒加進去之前的總資產
  const { total } = totalsOf(was.a.assets, was.a.refData.usdToTwd);
  const big = (f: Flow) => f.o && !old.has(f.id) && !f.fix && total > 0 && Math.abs(f.amount) >= total * BIG;
  const flows = mark(now.g.flows).map((f) => (big(f) ? { ...f, was: Math.round(total) } : f));
  const g = { ...now.g, flows, trades: mark(now.g.trades) };
  const mine = g.flows.filter((f) => f.o && !old.has(f.id));
  const root = (o: Op) =>
    // 更正的已經寫好是哪一筆了（見 edit 的 noteFixed）
    had.has(o.id) || o.fix ? undefined : mine.find((f) => isAt(o.id, rootOf(f.id)) && partOf(o, f))?.id;
  const go = (x: Asset): Asset =>
    x.ops?.some(root) ? { ...x, ops: x.ops.map((o) => (root(o) ? { ...o, r: root(o) } : o)) } : x;
  return { g, a: mine.length ? { ...now.a, assets: now.a.assets.map(go), removed: now.a.removed.map(go) } : now.a };
}
/** 每一檔最早記得哪一次：比它更早的就不知道了 */
const since = (rows: Asset[]) =>
  Math.max(0, ...rows.map((x) => ((x.ops?.length ?? 0) >= KEEP ? (x.ops![0].w ?? 0) : 0)));
/** 紀錄說持倉那邊也有這一次，卻找不到：還沒送到，或是被舊網站蓋掉了 */
export function missing(x: { id: string; o?: number }, rows: Asset[]): boolean {
  if (!x.o || x.o <= since(rows) || rows.filter((y) => y.gone).length >= KEEP_GONE) return false;
  const id = rootOf(x.id);
  return !rows.some((y) => y.ops?.some((o) => isAt(o.id, id) || isAt(id, o.id)));
}
/** 整份持倉換掉過（還原、匯入）：對不到的那幾筆不是還沒送到，是換掉的時候沒有了。改回看日期 */
export function relink(d: Books): Books {
  const rows = withGone(d.a);
  const go = <T extends { id: string; o?: number }>(l: T[]) =>
    l.map((x) => {
      if (!missing(x, rows)) return x;
      const { o: _, ...rest } = x;
      return rest as T;
    });
  return { ...d, g: { ...d.g, flows: go(d.g.flows), trades: go(d.g.trades) } };
}
/** 只看錢已經在持倉裡的存提款 */
export function present(d: Books): Books {
  const rows = withGone(d.a);
  const flows = d.g.flows.filter((f) => f.in || !missing(f, rows));
  return flows.length < d.g.flows.length ? { ...d, g: { ...d.g, flows } } : d;
}
/** 舊網站把持倉蓋回以前的樣子，持倉裡就沒有那之後記的了。再打開記這幾筆的那台裝置，會自己補回來 */
export function lostIn(d: Books): (Flow | Trade)[] {
  const { oldSite: x } = d.a.refData;
  if (!x) return [];
  const rows = withGone(d.a);
  const mine = (y: Flow | Trade) => !!y.o && y.o > x.from && y.o <= x.to && missing(y, rows);
  const trades = d.g.trades.filter(mine);
  // 用外面的錢買的，存進來的那筆和買的那筆是同一件事
  return [...trades, ...d.g.flows.filter((f) => mine(f) && !trades.some((t) => isAt(t.id, f.id)))];
}
/** 持倉說這一次另外記了存提款，紀錄裡卻沒有：那台只送出一半。先照持倉補一筆，月結才對得起來；
    編號一樣，之後真的送到了也只算一次 */
export function healFlows(d: Books): Books {
  const all = withGone(d.a).flatMap((x) => (x.ops ?? []).filter((o) => !o.off).map((o) => ({ x, o })));
  const have = new Set(d.g.flows.map((f) => lineOf(f.id)));
  const want = new Map<string, typeof all>();
  for (const p of all) if (p.o.r && !have.has(lineOf(p.o.r))) want.set(p.o.r, [...(want.get(p.o.r) ?? []), p]);
  const aimAt = (o: Op, id: string) => isAt(aimOf(o.id), id);
  const more = [...want].flatMap(([id, found]): Flow[] => {
    // 整筆刪掉的，存提款本來就該跟著不見，不是還沒送到
    const list = found.filter((p) => !all.some(({ o }) => o.all && aimAt(o, p.o.id)));
    if (!list.length) return [];
    // 之後改過的也要算進去；重填餘額的，用當時說的那個數字
    const mine = [...list, ...all.filter(({ o }) => !o.r && list.some((p) => aimAt(o, p.o.id)))];
    const amount = Math.round(mine.reduce((s, { o }) => s + twdOf({ ...o, d: o.n ?? o.d }) + fixOf(o), 0));
    if (Math.abs(amount) < 1) return [];
    const { x, o } = list[0];
    const date = dayOf(new Date(Math.min(o.w ?? Infinity, Date.now())));
    return [
      {
        id,
        date,
        amount,
        note: '',
        ...(list.every((p) => p.o.fix) ? { fix: true } : {}),
        ...(list.length === 1 && isMoney(x) ? { acct: x.id } : {}),
        ...(o.w ? { o: o.w } : {}),
      },
    ];
  });
  return more.length ? { ...d, g: { ...d.g, flows: byDate([...more, ...d.g.flows]) } } : d;
}
