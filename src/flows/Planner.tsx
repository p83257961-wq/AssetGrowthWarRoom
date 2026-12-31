import { useEffect, useMemo, useRef, useState } from 'react';
import { Check as CheckIcon, Copy, Lock, LockOpen, X } from 'lucide-react';
import { useApp } from '../ctx';
import { joinOrders, makePlan, orderOf, type PlanMode, type PlanResult, type PlanTrade, usdShort } from '../data/plan';
import { deviationLabel, deviationLevel } from '../data/alloc';
import { isCashLike } from '../data/close';
import { sharesText } from '../data/quotes';
import { unitOf } from '../data/ticker';
import { CASH, EMERGENCY, type Asset, type Order } from '../data/types';
import { amountText, dateOf, gap, mdOf, native, parseAmount, pct, wan } from '../data/format';
import { AmountField, Check, Later, Seg, Sheet, Unit, Zh, choose, cx, glide, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';
import DoneSheet from './DoneSheet';
import { copyText } from './Lists';

const QUICK = [100000, 300000, 500000, 1000000];
/** 存錢進來：第一顆是他平常每個月存的 */
const quickIn = (usual: number) =>
  [...new Set([Math.round(usual / 5000) * 5000, 50000, 100000, 300000])].filter((v) => v >= 5000).slice(0, 4);
const verb = (t: Pick<PlanTrade, 'side' | 'asset'>) =>
  t.asset.category === CASH ? (t.side === 'sell' ? '用' : '留') : t.side === 'sell' ? '賣' : '買';
const lots = (t: PlanTrade) => (t.qty ? `${sharesText(t.qty)}\u00a0${unitOf(t.asset)}` : '');

/* ── 試算 ── */
/** 「賣 6 筆，買 5 筆」：清單太長要捲的時候，下面固定的那塊也看得到一共幾筆 */
const tally = (r: PlanResult) => {
  const count = (side: PlanTrade['side'], word: string) => {
    const n = r.trades.filter((t) => t.side === side && t.asset.category !== CASH).length;
    return n ? `${word} ${n} 筆` : '';
  };
  return [count('sell', '賣'), count('buy', '買')].filter(Boolean).join('，');
};
const say = (r: PlanResult | null) => {
  if (!r) return '';
  if (!r.trades.length) return '不用動';
  const kept = r.trades.some((t) => t.asset.category === CASH && t.side === 'buy');
  return `${[tally(r), kept && '其他留在現金'].filter(Boolean).join('，')}，配置偏離從 ${pct(r.before)} 變成 ${pct(r.after)}`;
};
const asText = (r: PlanResult) =>
  r.trades
    .map((t) => {
      const more = [lots(t) && native(t.native, t.asset.currency), t.asset.currency === 'USD' && `約 ${wan(t.twd)}`]
        .filter(Boolean)
        .join('，');
      return `${verb(t)} ${t.asset.name} ${lots(t) || native(t.native, t.asset.currency)}${more ? `（${more}）` : ''}`;
    })
    .join('\n');

/** 資產本身設定的限制，用一句話講 */
const limitText = (x: Asset, mask: (s: string) => string) =>
  [
    x.noTarget && '還沒決定目標，先不動',
    x.hold && '你設成完全不動',
    !x.hold &&
      x.sellLimit !== undefined &&
      (x.sellLimit === 0 ? '不賣' : `最多賣 ${mask(native(x.sellLimit, x.currency))}`),
    !x.hold && x.noBuy && '不再加碼',
  ]
    .filter(Boolean)
    .join('、');

/** 之前存起來、還沒成交的單子 */
export function Waiting({ order }: { order: Order }) {
  const { open } = useApp();
  return (
    <div className="ask">
      <span>
        {mdOf(new Date(order.at))} 存的 {order.list.length} 筆，還沒成交。
      </span>
      <div className="two">
        <button className="btn sm" onClick={() => open({ k: 'order' })}>
          看單子
        </button>
        <button className="btn sm" onClick={() => open({ k: 'plan', order: true })}>
          成交了
        </button>
      </div>
    </div>
  );
}

/** 試算到一半去看別頁、或把視窗關掉：填過的先記著，存好單子或成交之後才清掉 */
interface Draft {
  mode: PlanMode;
  raw: string;
  full: boolean;
  lock: string[];
}
let kept: Draft | null = null;

export function PlanPanel({
  initial,
  fallback = 'withdraw',
  want,
  only,
  onDone,
}: {
  /** 指定要做什麼。沒給就接著上次試算到一半的，再沒有才用 fallback */
  initial?: PlanMode;
  fallback?: PlanMode;
  /** 一打開就填好的金額 */
  want?: number;
  /** 只處理這一檔 */
  only?: string;
  onDone?: () => void;
}) {
  const { a, g, m, open, setG, act } = useApp();
  const mask = useMask();
  const [last] = useState(() => (kept && !want && !only && (!initial || initial === kept.mode) ? kept : null));
  const [mode, setMode] = useState<PlanMode>(initial ?? last?.mode ?? fallback);
  const [one, setOne] = useState(only);
  const [done, setDone] = useState<Order | null>(null);
  const [raw, setRaw] = useState(want ? amountText(want) : (last?.raw ?? ''));
  const [full, setFull] = useState(last?.full ?? false);
  const [copied, setCopied] = useState(false);
  /** 這次試算先不動的。只影響這次，不會改到資產的設定 */
  const [lock, setLock] = useState<string[]>(last?.lock ?? []);
  const [begin] = useState([mode, raw, full, lock]);
  useEffect(() => {
    kept = { mode, raw, full, lock };
  }, [mode, raw, full, lock]);
  const clear = () => {
    setRaw('');
    setFull(false);
    setLock([]);
  };
  const amount = parseAmount(raw) ?? 0;
  const ready = mode === 'rebalance' || amount > 0;
  const target = mode === 'rebalance' ? a.assets.find((x) => x.id === one) : undefined;

  const r = useMemo(
    () =>
      ready && m.hasTargets
        ? makePlan({
            assets: a.assets,
            fx: m.fx,
            order: a.categoryOrder,
            mode,
            amount,
            full,
            lock,
            only: target?.id,
          })
        : null,
    [ready, m.hasTargets, a.assets, a.categoryOrder, m.fx, mode, amount, full, lock, target?.id]
  );
  /* 桌機旁邊那張卡：填了金額、算出清單，存單的按鈕會在畫面外：把整張卡捲上來。一打開這頁就有的清單不捲 */
  const root = useRef<HTMLDivElement>(null);
  const some = !!r?.trades.length;
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) return void (opened.current = true);
    const card = root.current?.closest('.card.side');
    const end = root.current?.querySelector('.row-b')?.getBoundingClientRect().bottom ?? 0;
    if (some && card && end > innerHeight) card.scrollIntoView({ block: 'start', behavior: glide() });
  }, [some]);
  const mine = a.assets.filter((x) => lock.includes(x.id));
  const limited = a.assets.filter(
    (x) =>
      x.category !== EMERGENCY &&
      x.value > 0 &&
      !lock.includes(x.id) &&
      (x.hold || x.noTarget || x.sellLimit !== undefined || x.noBuy)
  );

  if (!m.hasTargets)
    return (
      <div className="stack">
        <p className="note">先替每一項設定目標占比，才算得出該買賣多少。</p>
        <button className="btn primary" onClick={() => open({ k: 'targets' })}>
          設定目標占比
        </button>
      </div>
    );

  const copy = async () => {
    if (!r || !(await copyText(asText(r)))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const finish = () => {
    setDone(null);
    clear();
    kept = null;
    onDone?.();
  };
  const keep = async () => {
    if (!r) return;
    const order = orderOf(r, mode, amount);
    const had = g.order;
    // 上次存的還沒成交：不能默默換掉
    const how =
      had &&
      (await choose({
        title: '已經有一張還沒成交的單子',
        body: `${mdOf(new Date(had.at))} 存的 ${had.list.length} 筆。這次的 ${order.list.length} 筆要加進去，還是換成這一張？加進去的話，同一檔用這次的。`,
        ok: '加進去',
        alt: '換成這張',
      }));
    if (had && !how) return;
    toast(
      '存好了，成交後在「要處理的事」按一下就更新',
      act(() => setG({ order: had && how === true ? joinOrders(had, order) : order }))
    );
    clear();
    kept = null;
    onDone?.();
  };
  const real = r?.trades.some((t) => !isCashLike(t.asset));
  /** 賣台股、買美股，帳上又沒有美元：錢要先換過去 */
  const short = r ? usdShort(r, a.assets) : 0;
  const touched = !!want || [mode, raw, full, lock].some((x, i) => x !== begin[i]);
  return (
    <div className="stack plan" ref={root}>
      {g.order && <Waiting order={g.order} />}
      <Seg
        full
        label="要做什麼"
        value={mode}
        onChange={setMode}
        options={[
          { v: 'withdraw', label: '拿錢出去' },
          { v: 'invest', label: '存錢進來' },
          { v: 'rebalance', label: '調回目標' },
        ]}
      />
      {target && (
        <div className="chips">
          <span className="note">從這一檔開始調</span>
          <button className="chip" aria-label={`不要只調 ${target.name}，全部一起調`} onClick={() => setOne(undefined)}>
            {target.name} <X size=".8125rem" />
          </button>
          <button className="link soft" onClick={() => setOne(undefined)}>
            全部一起調
          </button>
        </div>
      )}
      {mode !== 'rebalance' && (
        <>
          <AmountField
            label={mode === 'withdraw' ? '要拿多少出去' : '要存多少進來'}
            value={raw}
            onChange={setRaw}
            big
            first
            placeholder={mode === 'withdraw' ? '例如 50 萬' : '例如 5 萬'}
          />
          <div className="chips">
            {(mode === 'invest' ? quickIn(m.inflow) : QUICK).map((q) => (
              <button key={q} className="chip" aria-pressed={amount === q} onClick={() => setRaw(String(q))}>
                {Number((q / 1e4).toFixed(1))} 萬
              </button>
            ))}
          </div>
          <Check
            checked={full}
            onChange={setFull}
            hint={mode === 'withdraw' ? '不勾就只賣到湊足金額，筆數最少' : '不勾就只買缺最多的，什麼都不賣'}
          >
            順便把其他超標的也調回目標
          </Check>
        </>
      )}

      {r && r.trades.length > 0 && (
        <>
          <div className="trades">
            {r.trades.map((t) => (
              <div className="trade" key={t.asset.id}>
                <span className={cx('side-t', t.side)}>{verb(t)}</span>
                <div className="grow">
                  <b>{t.asset.name}</b>
                  <small>
                    {pct(t.beforePct)} → {pct(t.afterPct)}
                  </small>
                </div>
                <div className="amt">
                  <Unit>{lots(t) ? mask(lots(t)) : mask(wan(t.twd))}</Unit>
                  <small>
                    {t.asset.currency === 'USD' && <span className="nb">{mask(native(t.native, 'USD'))}</span>}
                    {lots(t) && <span className="nb">{mask(wan(t.twd))}</span>}
                  </small>
                </div>
                {t.asset.category === CASH ? (
                  <span />
                ) : (
                  <button
                    className="icon sm"
                    onClick={() => setLock((l) => [...l, t.asset.id])}
                    aria-label={`這次不動 ${t.asset.name}`}
                    title="這次不動它"
                  >
                    <LockOpen size="1rem" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="plan-f">
            {r.shortfall > 100 && (
              <div className="warnbox">
                {mode === 'withdraw' ? '最多只能拿' : '最多只能買'} {mask(wan(amount - r.shortfall))}，還少{' '}
                {mask(wan(r.shortfall))}
                {lock.length || limited.length ? '。打開幾個鎖頭，或放寬賣出上限，再試一次' : ''}。
              </div>
            )}
            {r.belowTarget.length > 0 && (
              <div className="warnbox">
                為了湊足金額，{gap(r.belowTarget.slice(0, 3).join('、'))}
                {r.belowTarget.length > 3 ? '等' : ''}會賣到低於目標。
              </div>
            )}
            <div className="result">
              {tally(r) && <span className="line">{tally(r)}</span>}
              <span>配置偏離</span>
              <b>
                {pct(r.before)} → {pct(r.after)}
              </b>
              <span className={cx('tag', deviationLevel(r.after))}>{deviationLabel[deviationLevel(r.after)]}</span>
              {short >= 100 && (
                <span className="line">
                  美元不夠，要先換約 {mask(native(Math.ceil(short / 100) * 100, 'USD'))}（{mask(wan(short * m.fx))}）
                </span>
              )}
            </div>
            {r.stillOverCap.length > 0 && (
              <div className="warnbox">
                {r.stillOverCap
                  .map((x) => `${gap(x.name)}之後占 ${pct(x.pct)}，仍超過上限 ${pct(x.cap, 0)}`)
                  .join('；')}
              </div>
            )}
            <div className="row-b">
              <button className="btn" onClick={() => void copy()} aria-label="複製清單" title="複製清單">
                {copied ? <CheckIcon size="1rem" /> : <Copy size="1rem" />}
              </button>
              {real && (
                <button className="btn grow" onClick={() => setDone(orderOf(r, mode, amount))}>
                  成交了
                </button>
              )}
              {real ? (
                <button className="btn primary grow" onClick={() => void keep()}>
                  存起來去下單
                </button>
              ) : (
                <button className="btn primary grow" onClick={() => setDone(orderOf(r, mode, amount))}>
                  照這樣更新
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {r && r.trades.length === 0 && (
        <div className="result">
          {r.shortfall > 100
            ? '沒有可以動的，看看是不是都設成不動了。'
            : target
              ? `${gap(target.name)}已經在目標附近，或是設成不動了。`
              : mode === 'rebalance' && r.before >= 8 && (lock.length || limited.length)
                ? '能動的都在目標附近了，剩下的偏離來自不動或有限制的那幾項。'
                : '已經很接近目標，不用動。'}
        </div>
      )}
      {(mine.length > 0 || limited.length > 0) && (
        <div className="stack tight">
          {mine.length > 0 && (
            <div className="chips">
              <span className="note">這次不動</span>
              {mine.map((x) => (
                <button
                  key={x.id}
                  className="chip"
                  onClick={() => setLock((l) => l.filter((y) => y !== x.id))}
                  aria-label={`放開 ${x.name}`}
                >
                  <Lock size=".8125rem" /> {x.name} <X size=".8125rem" />
                </button>
              ))}
            </div>
          )}
          {limited.map((x) => (
            <p className="note" key={x.id}>
              {x.name}：{limitText(x, mask)}{' '}
              <button
                className="link soft"
                aria-label={`修改 ${x.name} 的限制`}
                onClick={() => open({ k: 'asset', id: x.id })}
              >
                修改
              </button>
            </p>
          ))}
        </div>
      )}
      <p className="note">
        <Zh>
          {`${r && r.trades.length > 0 ? '不想動的按鎖頭，會重新算；只影響這次。' : ''}${m.autos.length ? '股數照最近的收盤價算' : m.stuck ? `照 ${mdOf(dateOf(m.stuck.day))} 填的市值算` : '照你填的市值算'}，沒有計入稅和手續費。依你設的目標占比計算，不是投資建議。`}
        </Zh>
      </p>
      {/* 一打開就有的那份不唸，他動過才唸 */}
      <Later text={touched ? say(r) : ''} />
      {done && <DoneSheet order={done} onClose={() => setDone(null)} onDone={finish} />}
    </div>
  );
}

export default function PlannerSheet({
  mode,
  amount,
  only,
  order,
  onClose,
}: {
  mode?: PlanMode;
  /** 從「存提款」來的：已經說了要多少 */
  amount?: number;
  only?: string;
  /** 直接打開之前存的那張單子 */
  order?: boolean;
  onClose: () => void;
}) {
  const { g, m } = useApp();
  const mask = useMask();
  const [saved] = useState(order ? g.order : null);
  if (saved) return <DoneSheet order={saved} onClose={onClose} onDone={onClose} />;
  return (
    <Sheet title="試算怎麼調" desc={`不含緊急備用金，可以調整的有 ${mask(wan(m.totals.investable))}`} onClose={onClose}>
      <PlanPanel initial={mode} want={amount} only={only} onDone={onClose} />
    </Sheet>
  );
}
