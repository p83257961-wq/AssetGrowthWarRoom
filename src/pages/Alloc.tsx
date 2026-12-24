import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Banknote, ChevronDown, ChevronRight, ChevronUp, Lock, Plus, RefreshCw, Scale } from 'lucide-react';
import { useApp } from '../ctx';
import { deviationLabel, toTwd, type CategoryGroup, type HoldingRow } from '../data/alloc';
import { ASK_CASH, cashFlow, isCashLike, touched } from '../data/close';
import { EMERGENCY } from '../data/types';
import { ago, monthName, monthShort, pct, pctSigned, uid, wan } from '../data/format';
import { SOURCES, dayText, isAuto, priceText, sharesText, unitOf } from '../data/quotes';
import { Amt, Cat, CellInput, Ruler, cx, toast, useMobile } from '../ui/kit';
import { MixChart } from '../ui/charts';
import { colorOf, useMask, usePrefs } from '../ui/prefs';
import { PlanPanel } from '../flows/Planner';
import LegacyNotice from '../flows/LegacyNotice';

type Sort = 'manual' | 'value' | 'gap';

export default function Alloc() {
  const { a, g, m, setA, setG, open, quoting, refreshQuotes } = useApp();
  const mask = useMask();
  const { privacy } = usePrefs();
  const mobile = useMobile();
  const [sort, setSort] = useState<Sort>('manual');
  const [reorder, setReorder] = useState(false);
  const [idle, setIdle] = useState(false);

  const rows = m.groups.flatMap((g) => g.rows).filter((r) => r.asset.category !== EMERGENCY);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.pct, r.asset.targetPercent, r.asset.cap ?? 0))) * 1.06;
  const flat = useMemo(() => (sort === 'manual' ? null : [...rows].sort((x, y) => (sort === 'value' ? y.twd - x.twd : Math.abs(y.gapPct) - Math.abs(x.gapPct)))), [rows, sort]);

  const patch = (id: string, p: Partial<HoldingRow['asset']>, moved = false) =>
    setA((s) => ({ assets: s.assets.map((x) => (x.id === id ? { ...x, ...p } : x)), ...(moved ? { refData: touched(s.refData) } : {}) }));
  /** 表格裡直接改市值；現金變動大時，順手問要不要記成存提款 */
  const setValue = (x: HoldingRow['asset'], value: number) => {
    patch(x.id, { value }, true);
    const d = toTwd({ ...x, value }, m.fx) - toTwd(x, m.fx);
    if (!isCashLike(x) || Math.abs(d) < ASK_CASH || (!g.records.length && !a.snapshots.length)) return;
    toast(`${x.name}${d > 0 ? '多了' : '少了'} ${mask(wan(Math.abs(d)))}`, () => setG((s) => ({ flows: [cashFlow(d, x.name, uid()), ...s.flows] })), d > 0 ? '是外面放進來的' : '是拿出去用的');
  };
  const moveCat = (c: string, d: -1 | 1) => {
    const used = m.groups.map((g) => g.category);
    const i = used.indexOf(c), j = i + d;
    if (j < 0 || j >= used.length) return;
    [used[i], used[j]] = [used[j], used[i]];
    setA((s) => ({ categoryOrder: [...used, ...s.categoryOrder.filter((x) => !used.includes(x))] }));
  };

  if (!m.hasHoldings)
    return (
      <div className="page">
        <div className="empty">
          <h1>先加入第一檔資產</h1>
          <p className="note">股票、ETF、基金、存款都可以。填市值和目標占比，就能看出偏離多少、該怎麼調。</p>
          <div className="acts">
            <button className="btn primary" onClick={() => open({ k: 'asset' })}>
              <Plus size={17} /> 新增資產
            </button>
            <button className="btn" onClick={() => open({ k: 'more' })}>從備份還原</button>
          </div>
        </div>
      </div>
    );

  const row = (r: HoldingRow) => {
    const x = r.asset;
    const em = x.category === EMERGENCY;
    const flags = (x.hold || x.sellLimit !== undefined || x.noBuy) && <Lock size={13} aria-label="有調倉限制" />;
    const ruler = !em && <Ruler pct={r.pct} target={x.targetPercent} cap={x.cap} max={max} category={x.category} label={`目前 ${pct(r.pct)}，目標 ${pct(x.targetPercent, 0)}${x.cap !== undefined ? `，上限 ${pct(x.cap, 0)}` : ''}`} />;
    const auto = isAuto(x);
    const move = auto && x.livePx && x.livePrev ? (x.livePx / x.livePrev - 1) * 100 : null;
    const moved = move !== null && <small className={cx('nb', Math.abs(move) < 0.05 ? 'mut' : move > 0 ? 'up' : 'down')}>{pctSigned(move)}</small>;
    if (mobile)
      return (
        <button className="row item" key={x.id} onClick={() => open({ k: 'asset', id: x.id })}>
          <span className="nm">
            <b style={{ fontWeight: 600 }}>{x.name || '未命名'}</b> {moved} {flags}
          </span>
          <span className="r" style={{ fontWeight: 600 }}><Amt v={r.twd} tbl /></span>
          {!em && (
            <>
              {ruler}
              <span className={cx('note r nb', r.overCap && 'down')}>
                {pct(r.pct)} / {pct(x.targetPercent, x.targetPercent % 1 ? 1 : 0)}
              </span>
            </>
          )}
        </button>
      );
    return (
      <div className="row item" key={x.id}>
        <span className="nm">
          <button onClick={() => open({ k: 'asset', id: x.id })} title={auto ? `${mask(sharesText(x.liveQty as number))} ${unitOf(x)} × ${priceText(x.livePx ?? 0)}` : '編輯'}>{x.name || '未命名'}</button>
          {moved}
          {flags}
        </span>
        {privacy ? (
          <span className="r mut">•••••</span>
        ) : auto ? (
          // 市值是算出來的，點下去改股數
          <button className="calc" onClick={() => open({ k: 'asset', id: x.id })} aria-label={`${x.name} 市值，自動更新`} title={`${sharesText(x.liveQty as number)} ${unitOf(x)} × ${priceText(x.livePx ?? 0)}（${x.liveDay ? dayText(x.liveDay) : ''} 收盤）`}>
            <span>{x.currency === 'USD' ? 'US$' : ''}</span>
            {x.value.toLocaleString('en-US', { maximumFractionDigits: x.value < 1000 ? 2 : 0 })}
          </button>
        ) : (
          <CellInput label={`${x.name} 市值｜value`} format={x.currency === 'USD' ? 'US$' : ''} base={x.value} value={x.value.toLocaleString('en-US', { maximumFractionDigits: 2 })} onCommit={(n) => setValue(x, n)} />
        )}
        <span className="r"><Amt v={r.twd} tbl /></span>
        {em ? <span className="note">不列入配置</span> : <div className="pc">{ruler}<span className="r nb">{pct(r.pct)}</span></div>}
        {em ? <span /> : <CellInput label={`${x.name} 目標占比｜target`} base={x.targetPercent} max={100} value={`${x.targetPercent}`} onCommit={(n) => patch(x.id, { targetPercent: Math.min(100, n) })} />}
        <span className={cx('r nb', r.overCap ? 'down' : 'mut')}>{em ? '' : <Amt v={r.gapTwd} signed tbl />}</span>
        <button className="icon sm" onClick={() => open({ k: 'asset', id: x.id })} aria-label={`編輯 ${x.name}`}>
          <ChevronRight size={17} />
        </button>
      </div>
    );
  };
  const group = (g: CategoryGroup, i: number) => (
    <div key={g.category}>
      <div className="row grp">
        <Cat name={g.category} />
        {mobile ? (
          <span className="r nb" style={{ fontWeight: 500 }}>
            {reorder ? order(g, i) : <><Amt v={g.twd} tbl /> <span className="mut">{g.emergency ? '' : `　${pct(g.pct)} / ${pct(g.target, 0)}`}</span></>}
          </span>
        ) : (
          <>
            <span />
            <span className="r"><Amt v={g.twd} tbl /></span>
            <span className="r">{g.emergency ? '' : pct(g.pct)}</span>
            <span className="r" style={{ paddingRight: 10 }}>{g.emergency ? '' : pct(g.target, g.target % 1 ? 1 : 0)}</span>
            <span className="r mut" style={{ fontWeight: 500 }}>{g.emergency ? '' : pctSigned(g.gapPct)}</span>
            {reorder ? order(g, i) : <button className="icon sm" onClick={() => open({ k: 'asset', category: g.category })} aria-label={`新增${g.category}`}><Plus size={16} /></button>}
          </>
        )}
      </div>
      {!reorder && list(g.rows)}
    </div>
  );
  /** 餘額 0、也沒設目標的帳戶有兩個以上就收起來 */
  const list = (rs: HoldingRow[]) => {
    const zero = rs.filter((r) => r.asset.value === 0 && r.asset.targetPercent === 0);
    if (zero.length < 2) return rs.map(row);
    return (
      <>
        {rs.filter((r) => idle || !zero.includes(r)).map(row)}
        <button className="row idle" aria-expanded={idle} onClick={() => setIdle(!idle)}>
          <span>{idle ? '收起餘額 0 的項目' : `另外 ${zero.length} 項餘額 0：${zero.map((r) => r.asset.name).join('、')}`}</span>
          {idle ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      </>
    );
  };
  const order = (g: CategoryGroup, i: number) => (
    <span style={{ display: 'inline-flex', marginLeft: mobile ? 0 : -34 }}>
      <button className="icon sm" disabled={i === 0} onClick={() => moveCat(g.category, -1)} aria-label={`${g.category}往上`}><ArrowUp size={16} /></button>
      <button className="icon sm" disabled={i === m.groups.length - 1} onClick={() => moveCat(g.category, 1)} aria-label={`${g.category}往下`}><ArrowDown size={16} /></button>
    </span>
  );

  const snaps = [...a.snapshots].sort((x, y) => x.monthKey.localeCompare(y.monthKey)).slice(-12);
  const share = (s: (typeof snaps)[number], c: string) => (s.totalValue > 0 ? ((s.categoryBreakdown.find((x) => x.category === c)?.value ?? 0) / s.totalValue) * 100 : 0);
  // 每個月都列同一組類別（順序跟持倉表一樣），圖例才對得起來；從來沒有錢的類別不列
  const mix = [...new Set([...m.groups.map((g) => g.category), ...snaps.flatMap((s) => s.categoryBreakdown.map((x) => x.category))])].filter((c) => snaps.some((s) => share(s, c) > 0));
  const cols = snaps.map((s) => ({ key: s.monthKey, parts: mix.map((category) => ({ category, pct: share(s, category) })) }));

  return (
    <div className="page">
      <h1 className="sr">配置</h1>
      <LegacyNotice />
      <dl className="card strip">
        <div>
          <dt>總資產</dt>
          <dd><Amt v={m.total} /></dd>
        </div>
        <div>
          <dt>配置偏離</dt>
          <dd>{m.hasTargets ? <>{pct(m.deviation)} <span className={cx('tag', m.devLevel)}>{deviationLabel[m.devLevel]}</span></> : <span className="mut" style={{ fontSize: 14, fontWeight: 400 }}>還沒設目標</span>}</dd>
        </div>
        <div>
          <dt>美元資產</dt>
          <dd>{pct(m.totals.usdShare)}</dd>
        </div>
        <div>
          <dt>美元匯率</dt>
          <dd>
            <button className="link" style={{ fontWeight: 600 }} onClick={() => open({ k: 'fx' })}>{m.fx}</button>
            <span className="note" style={{ fontWeight: 400 }}>{a.refData.fxAuto === false ? '手動' : a.refData.fxAt ? `${ago(a.refData.fxAt, m.now.getTime())}更新` : '自動'}</span>
          </dd>
        </div>
      </dl>
      <div className="only-m" style={{ display: 'grid', gap: 10, gridTemplateColumns: '1fr 1fr' }}>
        <button className="btn" onClick={() => open({ k: 'plan', mode: 'withdraw' })}><Banknote size={17} /> 提領試算</button>
        <button className="btn" onClick={() => open({ k: 'plan', mode: 'rebalance' })}><Scale size={17} /> 再平衡</button>
      </div>
      <div className="hold">
        <div className="stack">
          <section className="card tbl" aria-label="持倉">
            <div className="card-h">
              <h2>持倉</h2>
              {m.autos.length > 0 ? (
                <button className="link soft note quote" disabled={quoting} onClick={async () => { const f = await refreshQuotes(); toast(f.length ? `${f.slice(0, 2).join('、')}${f.length > 2 ? ` 等 ${f.length} 檔` : ''}抓不到，等一下再試` : '股價已是最新'); }} title="抓最新股價" aria-label={`抓最新股價${m.closed ? `，目前是${m.closed}收盤` : ''}`}>
                  <RefreshCw size={12} className={cx(quoting && 'spin')} /> <span className="hide-m">{quoting ? '抓取中' : m.closed ? `${m.closed} 收盤` : '抓股價'}</span>
                </button>
              ) : (
                <span className="note hide-m">{a.refData.valuesAt ? `市值 ${ago(a.refData.valuesAt, m.now.getTime())}更新` : `${a.assets.length} 項`}</span>
              )}
              <div className="end">
                {!reorder && (
                  <select className="in" aria-label="排序" style={{ height: 34, width: 'auto', fontSize: 13, paddingLeft: 10 }} value={sort} onChange={(e) => (e.target.value === 'edit' ? (setSort('manual'), setReorder(true)) : setSort(e.target.value as Sort))}>
                    <option value="manual">依類別</option>
                    <option value="value">市值高到低</option>
                    <option value="gap">偏離大到小</option>
                    <option value="edit">調整類別順序…</option>
                  </select>
                )}
                {reorder ? (
                  <button className="btn sm primary" onClick={() => setReorder(false)}><ArrowUpDown size={15} /> 排好了</button>
                ) : (
                  <button className="btn sm" onClick={() => open({ k: 'asset' })}><Plus size={16} /> 新增</button>
                )}
              </div>
            </div>
            {Math.abs(m.totals.targetSum - 100) > 0.05 && m.hasTargets && (
              <div className="warnbox" style={{ margin: '0 22px 12px' }}>
                目標占比加起來是 {Number(m.totals.targetSum.toFixed(1))}%，{m.totals.targetSum > 100 ? '超過' : '不到'} 100%。
              </div>
            )}
            <div className="rows">
              {!mobile && (
                <div className="row head">
                  <span>名稱</span>
                  <span className="r">市值（原幣）</span>
                  <span className="r">台幣</span>
                  <span className="r">目前占比</span>
                  <span className="r" style={{ paddingRight: 10 }}>目標 %</span>
                  <span className="r">和目標差</span>
                  <span />
                </div>
              )}
              {flat ? flat.map(row) : m.groups.map(group)}
            </div>
          </section>
          <div className="legend" style={{ padding: '0 6px' }}>
            <span><i /> 目前占比</span>
            <span><i className="t" /> 目標</span>
            {rows.some((r) => r.asset.cap !== undefined) && <span><i className="x" /> 你設的上限</span>}
            <span><i className="h" /> 超過的部分</span>
            {m.autos.length > 0 && <span className="src">價格來源 {SOURCES}</span>}
          </div>
          {cols.length > 1 && (
            <section className="card" aria-labelledby="mix-h">
              <div className="card-h" style={{ marginBottom: 6 }}>
                <h2 id="mix-h">配置怎麼變的</h2>
                <span className="note">點一個月看明細</span>
              </div>
              <MixChart
                cols={cols}
                color={colorOf}
                tick={monthShort}
                onPick={(i) => open({ k: 'snap', snap: snaps[i] })}
                summary={`${cols[0].key} 到 ${cols[cols.length - 1].key} 各類別占比`}
                readout={(i) => (
                  <>
                    <b>{monthName(cols[i].key, m.now.getFullYear())}</b>
                    <span>{mask(wan(snaps[i].totalValue))}</span>
                    {cols[i].parts.map((q) => (
                      <Cat key={q.category} name={q.category}><span style={{ fontWeight: 400 }}>{q.category} {pct(q.pct, q.pct > 0 && q.pct < 1 ? 1 : 0)}</span></Cat>
                    ))}
                  </>
                )}
              />
            </section>
          )}
        </div>
        <aside className="card side" aria-labelledby="plan-h">
          <div className="card-h">
            <h2 id="plan-h">調倉試算</h2>
          </div>
          <PlanPanel initial="rebalance" />
        </aside>
      </div>
    </div>
  );
}
