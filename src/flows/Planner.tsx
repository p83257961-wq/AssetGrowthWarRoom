import { useMemo, useState } from 'react';
import { Check as CheckIcon, Copy, Lock, LockOpen } from 'lucide-react';
import { useApp } from '../ctx';
import { makePlan, type PlanMode } from '../data/plan';
import { deviationLabel, deviationLevel, today } from '../data/alloc';
import { touched } from '../data/close';
import { isAuto, unitOf } from '../data/quotes';
import { EMERGENCY, type Asset } from '../data/types';
import { native, parseAmount, pct, uid, wan } from '../data/format';
import { AmountField, Check, Seg, Sheet, confirm, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

const QUICK = [100000, 300000, 500000, 1000000];
const locked = (a: Asset) => !!a.hold;
/** 換算成要下單的股數，大概值 */
const lots = (a: Asset, amount: number) => {
  if (!isAuto(a) || !a.livePx) return '';
  const n = amount / a.livePx;
  return `約 ${n >= 10 || a.currency === 'TWD' ? Math.round(n).toLocaleString('en-US') : Number(n.toFixed(n >= 1 ? 1 : 4))} ${unitOf(a)}`;
};
/** 成交後的市值；自動更新的那幾檔，股數也要照比例改，明天抓新股價才會對 */
const traded = (x: Asset, value: number): Asset => ({ ...x, value, ...(isAuto(x) && x.value > 0 ? { liveQty: Math.round((x.liveQty as number) * (value / x.value) * 1e6) / 1e6 } : {}) });

export function PlanPanel({ initial = 'withdraw', onDone }: { initial?: PlanMode; onDone?: () => void }) {
  const { a, m, setA, setG, open } = useApp();
  const mask = useMask();
  const [mode, setMode] = useState<PlanMode>(initial);
  const [raw, setRaw] = useState('');
  const [full, setFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const amount = parseAmount(raw) ?? 0;
  const ready = mode === 'rebalance' || amount > 0;

  const r = useMemo(() => (ready && m.hasTargets ? makePlan({ assets: a.assets, fx: m.fx, order: a.categoryOrder, mode, amount, full }) : null), [ready, m.hasTargets, a.assets, a.categoryOrder, m.fx, mode, amount, full]);
  const lock = (id: string, on: boolean) =>
    setA((s) => ({ assets: s.assets.map((x) => { if (x.id !== id) return x; const { hold: _h, ...rest } = x; return on ? { ...rest, hold: true } : rest; }) }));
  const lockedList = a.assets.filter(locked);
  const limited = a.assets.filter((x) => !locked(x) && x.category !== EMERGENCY && (x.sellLimit !== undefined || x.noBuy));

  if (!m.hasTargets)
    return (
      <div className="stack">
        <p className="note">先替每一檔設定目標占比，才算得出該買賣多少。</p>
      </div>
    );

  const verb = (t: { side: string; asset: Asset }) => (t.asset.category === '現金' ? (t.side === 'sell' ? '動用' : '留存') : t.side === 'sell' ? '賣' : '買');
  const copy = async () => {
    if (!r) return;
    const text = r.trades.map((t) => `${verb(t)} ${t.asset.name} ${native(t.native, t.asset.currency)}${[t.asset.currency === 'USD' ? `約 ${wan(t.twd)}` : '', lots(t.asset, t.native)].filter(Boolean).map((x, i) => (i ? `，${x}` : `（${x}`)).join('')}${t.asset.currency === 'USD' || lots(t.asset, t.native) ? '）' : ''}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('瀏覽器不允許複製，請手動選取');
    }
  };
  const apply = async () => {
    if (!r) return;
    const flow = mode === 'withdraw' ? -(amount - r.shortfall) : mode === 'invest' ? amount - r.shortfall : 0;
    const ok = await confirm({
      title: '這些都成交了嗎？',
      ok: '成交了，更新持倉',
      body: (
        <>
          會照試算結果改 {r.trades.length} 檔的市值
          {flow !== 0 && <>，並記一筆{flow < 0 ? '提領' : '投入'} {wan(Math.abs(flow))}（算報酬率時才不會被當成{flow < 0 ? '虧損' : '獲利'}）</>}。實際成交價會有點出入，之後更新市值就會校正。
        </>
      ),
    });
    if (!ok) return;
    const before = a.assets;
    const fid = uid();
    const ids = new Set(r.trades.map((t) => t.asset.id));
    const nextV = new Map(r.next.map((x) => [x.id, x.value]));
    setA((s) => ({ assets: s.assets.map((x) => (ids.has(x.id) ? traded(x, nextV.get(x.id) ?? x.value) : x)), refData: touched(s.refData) }));
    if (flow) setG((s) => ({ flows: [{ id: fid, date: today(), amount: Math.round(flow), note: '調倉試算' }, ...s.flows] }));
    toast('持倉已更新', () => {
      const old = new Map(before.map((x) => [x.id, x]));
      setA((s) => ({ assets: s.assets.map((x) => { const o = ids.has(x.id) ? old.get(x.id) : undefined; return o ? { ...x, value: o.value, ...(o.liveQty ? { liveQty: o.liveQty } : {}) } : x; }) }));
      if (flow) setG((s) => ({ flows: s.flows.filter((f) => f.id !== fid) }));
    });
    setRaw('');
    onDone?.();
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Seg full label="要做什麼" value={mode} onChange={setMode} options={[{ v: 'withdraw', label: '提領' }, { v: 'invest', label: '投入' }, { v: 'rebalance', label: '再平衡' }]} />
      {mode !== 'rebalance' && (
        <>
          <AmountField label={mode === 'withdraw' ? '要拿多少出來' : '要放多少進去'} value={raw} onChange={setRaw} big first placeholder={mode === 'withdraw' ? '50萬' : '5萬'} />
          <div className="chips" style={{ marginTop: -10 }}>
            {QUICK.map((q) => (
              <button key={q} className="chip" aria-pressed={amount === q} onClick={() => setRaw(String(q))}>
                {q / 1e4} 萬
              </button>
            ))}
          </div>
          <Check checked={full} onChange={setFull} hint={mode === 'withdraw' ? '不勾就只賣到湊足金額，筆數最少' : '不勾就只買缺最多的，不賣任何東西'}>
            順便把其他超標的也調回目標
          </Check>
        </>
      )}

      {r && r.trades.length > 0 && (
        <>
          <div className="trades" aria-live="polite">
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
                  {mask(wan(t.twd))}
                  {(t.asset.currency === 'USD' || lots(t.asset, t.native)) && <small>{mask([t.asset.currency === 'USD' ? native(t.native, 'USD') : '', lots(t.asset, t.native)].filter(Boolean).join('・'))}</small>}
                </div>
                {t.asset.category === '現金' ? (
                  <span />
                ) : (
                  <button className="icon sm" onClick={() => lock(t.asset.id, true)} aria-label={`${t.asset.name} 不要動`} title="這檔不要動">
                    <LockOpen size={15} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {r.shortfall > 100 && <div className="warnbox">能動的標的不夠，還差 {mask(wan(r.shortfall))}。可以放寬「不動」的標的。</div>}
          {r.belowTarget.length > 0 && <div className="warnbox">為了湊足金額，{r.belowTarget.slice(0, 3).join('、')}{r.belowTarget.length > 3 ? '等' : ''}會賣到低於目標。</div>}
          <div className="result">
            <span>配置偏離</span>
            <b>
              {pct(r.before)} → {pct(r.after)}
            </b>
            <span className={cx('tag', deviationLevel(r.after))}>{deviationLabel[deviationLevel(r.after)]}</span>
          </div>
          {r.stillOverCap.length > 0 && (
            <div className="warnbox">
              {r.stillOverCap.map((x) => `${x.name} 之後占 ${pct(x.pct)}，仍超過上限 ${pct(x.cap, 0)}`).join('；')}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={copy}>
              {copied ? <CheckIcon size={16} /> : <Copy size={16} />} {copied ? '已複製' : '複製'}
            </button>
            <button className="btn primary grow" onClick={apply}>
              成交後更新持倉
            </button>
          </div>
        </>
      )}
      {r && r.trades.length === 0 && <div className="result">{mode === 'rebalance' && r.before < 8 ? '已經很接近目標，不用動。' : mode === 'rebalance' ? '能動的都在目標附近了，剩下的偏離來自你設定不動的標的。' : '沒有可以動的標的，看看是不是都設了「不動」。'}</div>}
      {(lockedList.length > 0 || limited.length > 0) && (
        <div className="stack" style={{ gap: 8 }}>
          {lockedList.length > 0 && (
            <div className="chips" style={{ alignItems: 'center' }}>
              <span className="note">不動</span>
              {lockedList.map((x) => (
                <button key={x.id} className="chip" onClick={() => lock(x.id, false)} aria-label={`解除 ${x.name} 不動`}>
                  <Lock size={13} /> {x.name} <span aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          )}
          {limited.map((x) => (
            <p className="note" key={x.id}>
              {x.name}：{[x.sellLimit !== undefined && (x.sellLimit === 0 ? '不賣' : `最多賣 ${mask(native(x.sellLimit, x.currency))}`), x.noBuy && '不再加碼'].filter(Boolean).join('、')}{' '}
              <button className="link soft"  onClick={() => open({ k: 'asset', id: x.id })}>
                修改
              </button>
            </p>
          ))}
        </div>
      )}
      <p className="note">{r && r.trades.length > 0 && '不想動的按鎖頭，會重新算。'}依你設的目標占比計算，沒有計入稅和手續費，不是投資建議。</p>
    </div>
  );
}

export default function PlannerSheet({ mode, onClose }: { mode?: PlanMode; onClose: () => void }) {
  const { m } = useApp();
  return (
    <Sheet title="調倉試算" desc={`可調整的資產 ${wan(m.totals.investable)}`} onClose={onClose}>
      <PlanPanel initial={mode} onDone={onClose} />
    </Sheet>
  );
}
