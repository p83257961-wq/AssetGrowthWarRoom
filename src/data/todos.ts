import { CASH, type AllocDoc, type Clash, type GrowthDoc } from './types';
import { gapMonths, toTwd } from './alloc';
import { autoAdd } from './assume';
import { strayKey } from './calc';
import { isCashLike } from './close';
import { addDays, ago, amid, dateOf, gap, mdOf, monthEnd, monthName, monthOf, pct, secret, wan } from './format';
import { OVERSOLD, REMOVED } from './fuse';
import { KEEP_TRADES } from './ops';
import { lostIn } from './pair';
import type { Extra, Numbers } from './model';
import { dayText, priceText, sharesText } from './quotes';
import { unitOf } from './ticker';

/* 要處理的事。只列真的要他動手或看一眼的，照急的程度排；能按掉的都寫明按下去代表什麼 */

export type TodoAction =
  | 'plan'
  | 'close'
  | 'update'
  | 'backup'
  | 'emergency'
  | 'targets'
  | 'auto'
  | 'asset'
  | 'quotes'
  | 'dividend'
  | 'gain'
  | 'order'
  | 'fx'
  | 'counts'
  | 'trades'
  | 'add'
  | 'none';
export interface Todo {
  key: string;
  level: 'act' | 'watch' | 'info';
  title: string;
  detail?: string;
  action: TodoAction;
  cta: string;
  month?: string;
  /** 要打開哪一檔 */
  id?: string;
  /** 可以按掉的，按鈕上寫什麼。自動月結好的那種是「沒問題」 */
  skip?: string;
  /** 最該先做的那一件：後面的數字都靠它，按鈕用實心的 */
  main?: boolean;
  clash?: Clash;
}
export const NEVER = '不再提醒';
export const LATER = '這個月先不提';
const money = (v: number) => secret(wan(v));
const short = (v: number) => Number(v.toFixed(2)).toString();
/** 最後三天可以先月結 */
export const lastDays = (now: Date) => now.getDate() >= monthEnd(monthOf(now)).getDate() - 2;

export function buildTodos(g: GrowthDoc, a: AllocDoc, m: Numbers, extra: Extra): Todo[] {
  const y = m.now.getFullYear();
  const list = [
    ...wrongClock(m, extra),
    ...overwritten(g, a),
    ...oddPrices(m, extra),
    ...oddFx(m, extra),
    ...clashes([...g.clashes, ...a.clashes]),
    ...stalePrices(m, extra),
    ...staleFx(a, m, extra),
    ...canAuto(m),
    ...strays(m, y),
    ...order(g, a),
    ...lostPayer(a),
    ...unpaid(g, a, m),
    ...targets(m, a),
    ...tilted(g, m),
    ...closings(g, a, m, y),
    ...dividends(m),
    ...upkeep(g, a, m, extra),
  ];
  const hidden = new Set(g.prefs.hide);
  return list.filter((t) => {
    if (hidden.has(t.key)) return false;
    return t.skip !== LATER || g.prefs.later?.[t.key] !== m.cur;
  });
}

/** 使用者確認過（價格已經換成新的）就不用再提醒 */
const oddPrices = (m: Numbers, extra: Extra): Todo[] =>
  (extra.odd ?? [])
    .filter((o) => m.autos.some((q) => q.id === o.id && (q.livePx ?? 0) === o.from))
    .map((o) => {
      const k = o.split ?? 0;
      const t = { key: `odd-${o.id}`, level: 'act', action: 'asset', id: o.id, cta: '確認' } as const;
      if (!o.from)
        return {
          ...t,
          title: `${gap(o.name)}的數量和市值對不上`,
          detail: '確認數量後才會自動更新，市值先維持原樣',
        };
      if (o.bonus)
        return { ...t, title: `${gap(o.name)}除權息，股數變多了`, detail: '照券商的數字改股數，才會套用新價格' };
      if (k > 1 && k < 1.25)
        return {
          ...t,
          title: `${gap(o.name)}配股，每 1,000 股多 ${Math.round((k - 1) * 1000)} 股`,
          detail: '確認股數之後才會套用新價格',
        };
      if (k)
        return {
          ...t,
          title: `${gap(o.name)}看起來${k > 1 ? `一股拆成 ${short(k)} 股` : `每 ${short(1 / k)} 股併成一股`}`,
          detail: '確認股數之後才會套用新價格',
        };
      return {
        ...t,
        title: `${gap(o.name)}價格從 ${priceText(o.from)} 變成 ${priceText(o.to)}`,
        detail: '差太多了，先沿用舊價格。確認沒錯再套用',
      };
    });

const oddFx = (m: Numbers, extra: Extra): Todo[] =>
  extra.oddFx
    ? [
        {
          key: 'odd-fx',
          level: 'act',
          action: 'fx',
          cta: '確認',
          title: `美元匯率從 ${m.fx.toFixed(2)} 變成 ${extra.oddFx.toFixed(2)}`,
          detail: '差太多了，先沿用原本的。確認沒錯再套用',
        },
      ]
    : [];

/** 日期錯了幾天，月結就會記到別的月份 */
const wrongClock = (m: Numbers, extra: Extra): Todo[] =>
  extra.clockOff
    ? [
        {
          key: 'clock',
          level: 'act',
          action: 'none',
          cta: '',
          title: '這台裝置的日期不對',
          detail: `現在顯示 ${m.today.replace(/-/g, '/')}。調好之後重新打開，才會自動更新價格和月結`,
        },
      ]
    : [];

/** 舊網站存檔把後來記的蓋掉了：要打開記那幾筆的裝置才補得回來 */
function overwritten(g: GrowthDoc, a: AllocDoc): Todo[] {
  const list = lostIn({ g, a });
  if (!list.length) return [];
  const names = list
    .slice(0, 2)
    .map((x) =>
      'asset' in x
        ? `${gap(x.name)}${x.qty < 0 ? '賣' : x.qty ? '買' : '股息'} ${money(Math.abs(x.twd))}`
        : `${x.amount < 0 ? '拿出' : '存進'} ${money(Math.abs(x.amount))}`
    );
  return [
    {
      key: `old-${a.refData.oldSite!.to}`,
      level: 'act',
      action: 'none',
      cta: '',
      skip: NEVER,
      title: `舊網站把 ${list.length} 筆紀錄蓋掉了`,
      detail: `${names.join('、')}${list.length > 2 ? `，還有 ${list.length - 2} 筆` : ''}。打開記這幾筆的那台裝置，會自動補回來`,
    },
  ];
}

/** 定期定額原本從哪個帳戶扣，那個帳戶已經移除了 */
const lostPayer = (a: AllocDoc): Todo[] =>
  a.assets
    .filter((x) => x.liveDca?.from && !a.assets.some((y) => y.id === x.liveDca!.from))
    .map((x) => ({
      key: `payer-${x.id}-${x.liveDca!.from}`,
      level: 'watch',
      action: 'asset',
      id: x.id,
      cta: '選帳戶',
      skip: NEVER,
      title: `${gap(x.name)}定期定額的扣款帳戶已經刪除了`,
      detail: '先算外面存進來的。選好從哪個帳戶扣，餘額才會跟著減少',
    }));

/** 定期定額那天帳戶不夠扣，已經先算成外面存進來的：要讓他知道，不然總資產會平白多一筆 */
const unpaid = (g: GrowthDoc, a: AllocDoc, m: Numbers): Todo[] =>
  a.assets.flatMap((x) => {
    const from = a.assets.find((y) => y.id === x.liveDca?.from);
    const t = from && g.trades.find((y) => y.auto && y.asset === x.id && y.id.startsWith('dca-'));
    if (!t || t.acct || t.date < addDays(m.today, -35)) return [];
    return [
      {
        key: `short-${t.id}`,
        level: 'watch',
        action: 'asset',
        id: from.id,
        cta: '改餘額',
        skip: NEVER,
        title: `「${from.name}」不夠扣${amid(x.name)}的定期定額`,
        detail: `${dayText(t.date)} 那次的 ${money(t.twd)}先算外面存進來的。之後要先把錢放進去，或改從別的帳戶扣`,
      },
    ];
  });

/** 匯率停住：股價照常更新時看不出來，總資產卻會慢慢不準 */
const staleFx = (a: AllocDoc, m: Numbers, extra: Extra): Todo[] => {
  const at = a.refData.fxAt ?? 0;
  const old = a.refData.fxAuto !== false && at > 0 && m.now.getTime() - at > 2 * 864e5;
  if (!old || !extra.fxDown || !(m.totals.usdTwd > 0)) return [];
  return [
    {
      key: 'stale-fx',
      level: 'watch',
      action: 'fx',
      cta: '去更新',
      title: `美元匯率停在 ${mdOf(new Date(at))} 的 ${m.fx.toFixed(2)}`,
      detail: '抓不到新的，之後的變動還沒算進總資產',
    },
  ];
};

const clashes = (list: Clash[]): Todo[] =>
  list.map((c): Todo => {
    const base = { key: `clash-${c.kind}-${c.id}-${c.what}`, level: 'act', clash: c } as const;
    if (c.what === REMOVED)
      return {
        ...base,
        skip: '知道了',
        action: 'none',
        cta: '',
        title: `${gap(c.name)}被一台裝置刪除，另一台同時改過它`,
        detail: '現在算已經刪除。看一下現金的餘額對不對，不對就直接改',
      };
    if (c.what === OVERSOLD)
      return {
        ...base,
        skip: '沒問題',
        action: 'trades',
        id: c.id,
        cta: '看紀錄',
        title: `${gap(c.name)}在兩台裝置都記了賣，一共比手上的多`,
        detail: `多的 ${secret(sharesText(c.a))} 股沒有算，也沒有多收 ${money(c.b)}。看一下留著的那筆對不對`,
      };
    const text = (v: number) => (c.what === '數量' ? secret(sharesText(v)) : money(v));
    return {
      ...base,
      skip: '用這個',
      cta: '去改',
      title: `${gap(c.name)}的${c.what}，兩台裝置填得不一樣`,
      detail: `一台填 ${text(c.a)}，另一台填 ${text(c.b)}。現在用的是 ${text(c.kept)}`,
      ...(c.kind === 'asset' ? { action: 'asset' as const, id: c.id } : { action: 'close' as const, month: c.id }),
    };
  });

function stalePrices(m: Numbers, extra: Extra): Todo[] {
  const old = m.stale.filter((x) => !(extra.odd ?? []).some((o) => o.id === x.id));
  const days = old.map((x) => x.liveDay as string).sort();
  if (old.length > 2)
    return [
      {
        key: 'stale-px',
        level: 'watch',
        title: `${old.length} 檔抓不到新價格`,
        detail: `停在 ${dayText(days[0])}${days[days.length - 1] > days[0] ? ` 到 ${dayText(days[days.length - 1])}` : ''}，之後的漲跌還沒算進去`,
        action: 'quotes',
        cta: '更新價格',
      },
    ];
  return old.map((x) => ({
    key: `stale-${x.id}`,
    level: 'watch',
    title: `${gap(x.name)}的價格停在 ${dayText(x.liveDay as string)}`,
    detail: '之後的漲跌還沒算進去',
    action: 'asset',
    id: x.id,
    cta: '看一下',
  }));
}

/** 影響總資產準不準的，排在調整配置前面。一項都還沒開的，連總資產停在哪一天一起說 */
function canAuto(m: Numbers): Todo[] {
  const n = m.canAuto.length;
  if (!n) return [];
  const base = { key: 'auto', level: 'watch', skip: NEVER, action: 'auto' } as const;
  if (m.autos.length)
    return [{ ...base, title: `還有 ${n} 項可以自動更新市值`, detail: '每天自動抓價格，不用再自己填', cta: '開啟' }];
  const what = '每天自動抓價格，月底也會自己月結';
  return [
    m.stuck
      ? {
          ...base,
          main: true,
          title: stuckText(m.stuck),
          detail: `之後的漲跌都沒算進去。${n} 項可以${what}`,
          cta: '開啟自動更新',
        }
      : { ...base, main: true, title: `${n} 項可以自動更新市值`, detail: `${what}，不用再自己填`, cta: '開啟自動更新' },
  ];
}
/** 「市值停在 12/24」；只有一部分沒更新的寫幾項 */
export const stuckText = (s: NonNullable<Numbers['stuck']>) =>
  `${s.all ? '' : `${s.n} 項`}市值停在 ${mdOf(dateOf(s.day))}`;

/** 「5 月多了 50.0 萬現金，還沒記是哪來的」。最近的兩個月就好，不要一次列一整排 */
const strays = (m: Numbers, y: number): Todo[] =>
  m.strays.slice(-2).map((x) => ({
    key: strayKey(x.month),
    level: 'watch',
    skip: '沒問題',
    month: x.month,
    action: 'close',
    cta: '去改',
    title: `${monthName(x.month, y)}多了 ${money(x.twd)}現金，還沒記是哪來的`,
    detail: `現在當成投資賺的，${monthName(x.month, y)}的報酬會太高。貸款、獎金、分紅請加到「當月存進來」`,
  }));

/** 試算好、放著等成交的單子。下單時要看的是股數，直接寫出來 */
function order(g: GrowthDoc, a: AllocDoc): Todo[] {
  const o = g.order;
  if (!o) return [];
  const names = o.list.slice(0, 3).map((t) => {
    const x = a.assets.find((y) => y.id === t.id);
    const n = t.qty ? secret(`${sharesText(Math.abs(t.qty))}\u00a0${x ? unitOf(x) : '股'}`) : money(Math.abs(t.twd));
    return `${gap(t.name)}${t.twd < 0 ? '賣' : '買'} ${n}`;
  });
  return [
    {
      key: 'order',
      level: 'watch',
      title: `試算好的 ${o.list.length} 筆，成交了嗎？`,
      detail: `${names.join('、')}${o.list.length > 3 ? `，還有 ${o.list.length - 3} 筆` : ''}`,
      action: 'order',
      cta: '成交了',
      skip: '看單子',
    },
  ];
}

function targets(m: Numbers, a: AllocDoc): Todo[] {
  if (!m.hasHoldings) return [];
  const base = { level: 'watch', action: 'targets', cta: '去設定' } as const;
  if (!m.hasTargets)
    return [{ ...base, key: 'targets', title: '還沒設定目標占比', detail: '設好之後，才算得出偏離多少、該怎麼調' }];
  const blank = a.assets.filter((x) => x.noTarget && x.value > 0);
  if (blank.length)
    return [
      {
        ...base,
        key: `blank-${blank[0].id}`,
        title: blank.length > 1 ? `${blank.length} 項還沒決定目標占比` : `${gap(blank[0].name)}還沒決定目標占比`,
        detail: '決定之前，試算時先不動它',
      },
    ];
  if (m.fullTargets) return [];
  const off = Number((100 - m.totals.targetSum).toFixed(1));
  return [
    {
      ...base,
      key: 'targets',
      title: `目標占比加起來是 ${Number(m.totals.targetSum.toFixed(1))}%`,
      detail: off > 0 ? `還有 ${off}% 沒有分配` : `多了 ${-off}%，要調成 100%`,
    },
  ];
}

/** 占比跑掉的。自己鎖住「不動」的，就是不想賣，不用天天提醒；已經在等成交的單子裡的，也先不提 */
function tilted(g: GrowthDoc, m: Numbers): Todo[] {
  if (!m.hasTargets) return [];
  const doing = new Set(g.order?.list.map((t) => t.id));
  const rows = m.groups.flatMap((x) => x.rows).filter((r) => !r.asset.hold && !doing.has(r.asset.id));
  const base = { action: 'plan', cta: '試算', skip: LATER } as const;
  const over = rows
    .filter((r) => r.overCap)
    .sort((p, q) => q.pct - (q.asset.cap as number) - (p.pct - (p.asset.cap as number)))
    .map((r): Todo => ({
      ...base,
      key: `cap-${r.asset.id}`,
      id: r.asset.id,
      level: 'act',
      title: `${gap(r.asset.name)}占 ${pct(r.pct)}，超過上限 ${pct(r.asset.cap as number, 0)}`,
      detail: `比目標多 ${money(Math.max(0, r.gapTwd))}`,
    }));
  // 現金看全部加起來的：賣股票的錢進了哪個帳戶都一樣
  const big = rows
    .filter((r) => !r.overCap && r.asset.cap === undefined && r.asset.targetPercent > 0 && r.asset.category !== CASH)
    .filter((r) => r.gapPct >= 4 && r.pct >= r.asset.targetPercent * 1.3)
    .sort((p, q) => q.gapPct - p.gapPct)
    .slice(0, 2)
    .map((r): Todo => ({
      ...base,
      key: `over-${r.asset.id}`,
      id: r.asset.id,
      level: r.pct >= r.asset.targetPercent * 2 ? 'act' : 'watch',
      title: `${gap(r.asset.name)}占 ${pct(r.pct)}，目標是 ${pct(r.asset.targetPercent, 0)}`,
      detail: `多了 ${money(r.gapTwd)}`,
    }));
  const short = m.cashLevel === 'low' && m.cashTarget > 0 && !doing.size;
  const cash = m.groups.find((x) => x.category === CASH);
  const much =
    !!cash && !doing.size && m.cashTarget > 0 && m.cashPct - m.cashTarget >= 4 && m.cashPct >= m.cashTarget * 1.3;
  return [
    ...over,
    ...big,
    ...(much
      ? [
          {
            ...base,
            key: 'cash-much',
            level: 'watch' as const,
            title: `現金占 ${pct(m.cashPct)}，目標是 ${pct(m.cashTarget, 0)}`,
            detail: `多了 ${money(cash.gapTwd)}，看看要買什麼`,
          },
        ]
      : []),
    ...(short
      ? [
          {
            ...base,
            key: 'cash',
            id: cash?.rows.find((r) => r.asset.targetPercent > 0)?.asset.id,
            level: 'watch' as const,
            title: `現金剩 ${money(m.totals.cash)}（${pct(m.cashPct)}）`,
            detail: `目標 ${pct(m.cashTarget, 0)}，還差 ${money(Math.max(0, -(cash?.gapTwd ?? 0)))}`,
          },
        ]
      : []),
  ];
}

function closings(g: GrowthDoc, a: AllocDoc, m: Numbers, y: number): Todo[] {
  const out: Todo[] = [];
  // 自動月結的，請使用者看一眼存提款對不對
  for (const r of g.records.filter((x) => x.auto).slice(-2)) {
    const name = monthName(r.month, y);
    const flow =
      r.netIn || r.netOut
        ? `存進 ${money(r.netIn)}、拿出 ${money(r.netOut)}，對嗎？`
        : `沒有記到存提款${m.inflow >= 10000 ? `，平常每個月約存 ${money(autoAdd(m.inflow))}` : ''}。有的話補上`;
    const wait = r.rough?.length ? `。${roughText(r.rough)}` : '';
    out.push({
      key: `auto-${r.month}`,
      level: 'info',
      skip: '沒問題',
      month: r.month,
      action: 'close',
      cta: '改一下',
      title: `${name}的月結完成了`,
      detail: `${flow}${wait}`,
    });
  }
  // 還在等月底價的那個月，等一下就會自己結
  const missing = m.missing.filter((x) => !a.refData.closings?.some((c) => c.day.startsWith(x)));
  if (missing.length)
    out.push({
      key: 'close',
      level: 'watch',
      month: missing[0],
      action: 'close',
      cta: '月結',
      title: missing.length === 1 ? `${monthName(missing[0], y)}還沒月結` : `有 ${missing.length} 個月還沒月結`,
      detail:
        missing.length > 1
          ? missing.map((x) => monthName(x, y)).join('、')
          : m.autos.length
            ? '那之後買賣過，月底的數字要請你填'
            : '沒有自動更新，月底的總資產要請你看一下',
    });
  else if (m.hasHoldings && !m.autos.length && lastDays(m.now) && !g.records.some((r) => r.month === m.cur))
    out.push({
      key: 'close-cur',
      level: 'info',
      month: m.cur,
      title: `${monthName(m.cur)}可以月結了`,
      action: 'close',
      cta: '月結',
    });
  const gaps = gapMonths(g.records);
  if (gaps.length) {
    const names = gaps.slice(0, 3).map((x) => monthName(x, y));
    out.push({
      key: `gap-${gaps[0]}-${gaps.length}`,
      level: 'info',
      skip: NEVER,
      month: gaps[0],
      action: 'close',
      cta: '補上',
      title: `中間漏了 ${gaps.length} 個月沒記`,
      detail: `${names.join('、')}${gaps.length > 3 ? '等' : ''}。補上之後，每月報酬才分得開`,
    });
  }
  return out;
}
/** 「PLTR 還沒公布月底價，先用最後看到的，到齊會自動更新」 */
export const roughText = (names: string[]) =>
  `${gap(names.slice(0, 2).join('、'))}${names.length > 2 ? `等 ${names.length} 項` : ''}還沒公布月底的數字，先用最後看到的，到齊會自動更新`;

function dividends(m: Numbers): Todo[] {
  if (!m.dues.length || m.dueSum < 30) return [];
  const names = m.dues.slice(0, 2).map((x) => x.name);
  const last = m.dues.map((x) => x.liveDue!.day).sort();
  return [
    {
      key: 'dividend',
      level: 'info',
      action: 'dividend',
      cta: '記進來',
      title: `${gap(names.join('、'))}${m.dues.length > 2 ? `等 ${m.dues.length} 檔` : ''}配息，約 ${money(m.dueSum)}`,
      detail: `${dayText(last[last.length - 1])} 除息，股價已經先扣掉這一段。入帳後記進來，才不會算成賠錢`,
    },
  ];
}

/** 平常的維護：確認餘額、打開自動更新、備份 */
function upkeep(g: GrowthDoc, a: AllocDoc, m: Numbers, extra: Extra): Todo[] {
  const out: Todo[] = [];
  const now = m.now.getTime();
  const age = m.checkedAt ? Math.floor((now - m.checkedAt) / 864e5) : null;
  // 整站漲跌的顏色，只問一次：排在平常的維護前面，不要被收起來
  if (extra.askGain && m.hasHoldings)
    out.push({
      key: 'gain',
      level: 'info',
      skip: '不用',
      title: '要改成紅漲綠跌嗎？',
      detail: '現在是綠漲紅跌，之後在設定也能換',
      action: 'gain',
      cta: '改',
    });
  // 剛開始用：帶著他把其他的也加進來
  if (m.hasHoldings && a.assets.length < 3 && !g.records.length)
    out.push({
      key: 'more',
      level: 'watch',
      skip: NEVER,
      title: '把其他的也加進來',
      detail: '存款、股票、基金都可以。全部加完，總資產和配置才完整',
      action: 'add',
      cta: '再加一項',
    });
  // 現金只有自己存提時才會變，占比很小的話一個月問一次就好
  const small =
    m.autos.length > 0 &&
    m.manual.every(isCashLike) &&
    m.manual.reduce((s, x) => s + toTwd(x, m.fx), 0) < m.total * 0.05;
  // 上面「開啟自動更新」那一件已經說過停在哪一天，就不用再說一次
  const told = !!m.stuck && m.canAuto.length > 0 && !g.prefs.hide.includes('auto');
  if (m.manual.length && !told && age !== null && age >= (small ? 30 : 14)) {
    const kinds = [...new Set(m.manual.map((x) => x.category))].slice(0, 3).join('、');
    out.push({
      key: 'stale',
      level: 'info',
      title: m.stuck ? stuckText(m.stuck) : `${kinds}的餘額是 ${ago(m.checkedAt, now)}確認的`,
      detail: m.stuck ? '之後的漲跌都沒算進去' : small ? '沒有變的話，打開按一下就好' : undefined,
      action: 'update',
      cta: m.stuck ? '更新' : '確認',
    });
  }
  const est = a.assets.filter((x) => x.liveEst && x.value > 0);
  if (est.length)
    out.push({
      key: `est-${est.map((x) => x.id).join('.')}`,
      level: 'info',
      skip: NEVER,
      id: est[0].id,
      title:
        est.length > 1
          ? `${est.length} 檔的股數是推算的`
          : `${gap(est[0].name)}的${unitOf(est[0]) === '單位' ? '單位數' : '股數'}是推算的`,
      detail: '照券商或基金平台的數字核對一次，市值才會準',
      action: 'counts',
      cta: '去核對',
    });
  if (m.hasHoldings && m.totals.emergency === 0)
    out.push({
      key: 'emergency',
      level: 'info',
      skip: NEVER,
      title: '緊急備用金還沒記進來',
      detail: '記了會算進「可以撐多久」，不影響配置占比',
      action: 'emergency',
      cta: '去記',
    });
  const full = g.trades.length;
  if (full > KEEP_TRADES * 0.95)
    out.push({
      key: `full-${Math.floor(full / 50)}`,
      level: 'watch',
      skip: NEVER,
      title: `買賣紀錄快滿了（${full.toLocaleString()} 筆）`,
      detail: `超過 ${KEEP_TRADES.toLocaleString()} 筆，最早的會拿掉，報酬不受影響。先下載一份備份，裡面都還在`,
      action: 'backup',
      cta: '下載備份',
    });
  const kept = extra.lastBackup ? (now - extra.lastBackup) / 864e5 : Infinity;
  if ((m.hasHoldings || g.records.length > 0) && kept >= 90)
    out.push({
      key: 'backup',
      level: 'info',
      skip: NEVER,
      title: extra.lastBackup ? `上次備份是 ${ago(extra.lastBackup, now)}` : '還沒下載過備份',
      detail: '資料平常就在雲端和這台裝置，手上再留一份更保險',
      action: 'backup',
      cta: '下載備份',
    });
  return out;
}
