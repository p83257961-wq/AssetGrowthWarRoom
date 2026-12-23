import { useMemo, useState } from 'react';
import { ArrowRight, Check, Pencil, X } from 'lucide-react';
import { useApp } from '../ctx';
import { deviationLabel } from '../data/alloc';
import { addMonths, axisMonth, monthName, pct, pctSigned, twd, wan, wanParts, wanSigned } from '../data/format';
import type { Todo } from '../data/model';
import { netFlowSince, recordDay } from '../data/calc';
import { futureEvents, goalMonth, readAssume, simBase } from '../data/assume';
import { Amt, Cat, Ruler, Seg, cx, useMobile } from '../ui/kit';
import { TrendChart, useCount, type Pt } from '../ui/charts';
import { useMask } from '../ui/prefs';
import LegacyNotice from '../flows/LegacyNotice';

export default function Home() {
  const { m, g, open, go, backup, hide } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const shown = useCount(m.total);
  const p = wanParts(shown);
  const [range, setRange] = useState<12 | 24 | 0>(12);

  const act = (t: Todo) => {
    if (t.action === 'plan') open({ k: 'plan', mode: 'rebalance' });
    else if (t.action === 'close') open({ k: 'record', month: t.month });
    else if (t.action === 'update') open({ k: 'update' });
    else if (t.action === 'emergency') open({ k: 'asset', category: '緊急備用金' });
    else if (t.action === 'targets') go('alloc');
    else if (t.action === 'backup') backup();
    else if (t.action === 'auto') open({ k: 'auto' });
    else if (t.action === 'asset') open({ k: 'asset', id: t.id });
  };

  const rows = range ? m.series.slice(-range) : m.series;
  const pts: Pt[] = useMemo(
    () => [...rows.map((r) => ({ key: r.month, v: r.totalAssets, mark: !!r.note && r.note !== '歷史資料導入' })), ...(m.livePoint && rows.length ? [{ key: m.cur, v: m.total, live: true }] : [])],
    [rows, m.livePoint, m.cur, m.total]
  );
  const y = m.now.getFullYear();
  /* 沒指著圖的時候，直接講這段期間成長多少、錢從哪來 */
  const span = useMemo(() => {
    const first = rows[0], last = rows[rows.length - 1];
    if (!first || pts.length < 2) return null;
    const change = (m.livePoint ? m.total : last.totalAssets) - first.totalAssets;
    const flow = m.livePoint ? netFlowSince(recordDay(first), g.records, g.flows) : rows.slice(1).reduce((s, r) => s + r.netFlow, 0);
    return { from: first.month, change, flow, market: change - flow };
  }, [rows, pts.length, m.livePoint, m.total, g.records, g.flows]);
  // 和「未來」頁同一組假設、同一個算法
  const hit = useMemo(
    () => (m.goal && m.goal.left > 0 && m.total > 0 ? goalMonth(simBase(readAssume(), m.total, m.inflow, futureEvents(g.scenarioEvents, m.cur)), m.goal.value) : null),
    [m.goal?.value, m.total, m.inflow, g.scenarioEvents, m.cur] // eslint-disable-line
  );
  const max = Math.max(...m.groups.filter((x) => !x.emergency).map((x) => Math.max(x.pct, x.target)), 1) * 1.08;
  const plans = m.todos.filter((t) => t.action === 'plan');
  const rest = m.todos.filter((t) => t.action !== 'plan' && t.level !== 'act');
  // 會讓總資產不準的事，排在調倉建議前面
  const first = m.todos.filter((t) => t.action !== 'plan' && t.level === 'act');
  const line = (t: Todo) => (
    <>
      <i aria-hidden="true" />
      <div>
        <b>{t.title.replace(/[\d.,]+ 萬/g, (x) => mask(x))}</b>
        {t.detail && <span className="note">{t.detail.replace(/[\d.,]+ 萬/g, (x) => mask(x))}</span>}
      </div>
    </>
  );

  const item = (t: Todo) => (
    <li key={t.key} data-l={t.level}>
      {line(t)}
      <span className="do">
        <button className="btn sm" onClick={() => act(t)}>{t.cta}</button>
        {t.skip && <button className="icon sm" onClick={() => hide(t.key)} aria-label={`不再提醒：${t.title}`} title="不再提醒"><X size={15} /></button>}
      </span>
    </li>
  );

  return (
    <div className="page">
      <h1 className="sr">總覽</h1>
      <LegacyNotice />
      <div className="ov">
        <div className="stack col">
        <section className="card hero o1" aria-label="總資產">
          <div className="k">總資產</div>
          <div className="hero-n">
            <div className="big" aria-label={mask(twd(m.total))}>
              {mask(p.n)}
              {p.unit && <small>{p.unit}</small>}
            </div>
            <div className="exact">
              <span className="nb">{mask(twd(m.total))}</span>
              {m.liabilities > 0 && <span className="nb">扣掉負債後 {mask(wan(m.netWorth))}</span>}
            </div>
          </div>
          <dl className="facts">
            {m.day && (
              <div className="fact">
                <dt>最近收盤</dt>
                <dd>
                  {Math.abs(m.day.change) < 0.5 ? '沒有變' : <><Amt v={m.day.change} signed tone /><span className={cx('sub', m.day.change >= 0 ? 'up' : 'down')}>{pctSigned(m.day.pct)}</span></>}
                </dd>
                <dd className="more">{m.closed || '加密貨幣現價'}</dd>
              </div>
            )}
            {m.month ? (
              <div className="fact">
                <dt>{m.month.base.label}</dt>
                <dd>
                  {Math.abs(m.month.change) < 0.5 ? '沒有變' : <Amt v={m.month.change} signed tone={m.month.flow === 0} />}
                  {m.month.flow === 0 && Math.abs(m.month.change) >= 0.5 && <span className={cx('sub', m.month.change >= 0 ? 'up' : 'down')}>{pctSigned(m.month.rate)}</span>}
                </dd>
                {m.month.flow !== 0 ? (
                  <dd className="more">
                    <span className="nb">市場 <Amt v={m.month.market} signed tone /> {Math.abs(m.month.market) >= 0.5 && <span className={m.month.market >= 0 ? 'up' : 'down'}>{pctSigned(m.month.rate)}</span>}</span>
                    <button className="link soft" onClick={() => open({ k: 'flows' })}>進出 {mask(wanSigned(m.month.flow))}</button>
                  </dd>
                ) : (
                  <dd className="more">
                    <button className="link soft" onClick={() => open({ k: 'flows' })}>有存提款？記一筆</button>
                  </dd>
                )}
              </div>
            ) : (
              <div className="fact">
                <dt>本月變化</dt>
                <dd className="mut">—</dd>
                <dd className="more">完成一次月結後開始比較</dd>
              </div>
            )}
            {m.ytd && (
              <div className="fact">
                <dt>今年以來</dt>
                <dd>
                  <Amt v={m.ytd.change} signed tone />
                  <span className={cx('sub', m.ytd.change >= 0 ? 'up' : 'down')}>{pctSigned(m.ytd.pct)}</span>
                </dd>
                <dd className="more">
                  <span className="nb">投入 <Amt v={m.ytd.flow} signed /></span>
                  <span className="nb">市場 <Amt v={m.ytd.market} signed /></span>
                </dd>
              </div>
            )}
            <div className="fact">
              <dt>離最高點</dt>
              <dd>{m.fromPeak >= -0.05 ? '就在高點' : pctSigned(m.fromPeak)}</dd>
              <dd className="more">
                {monthName(m.peakMonth, y)} <Amt v={m.peak} />
              </dd>
            </div>
          </dl>
          {pts.length > 1 ? (
            <>
              <TrendChart
                kind="line"
                points={pts}
                height={mobile ? 176 : 236}
                aside={m.series.length > 12 ? <Seg label="期間" value={range} onChange={setRange} options={[{ v: 12, label: '1 年' }, ...(m.series.length > 24 ? [{ v: 24 as const, label: '2 年' }] : []), { v: 0, label: '全部' }]} /> : undefined}
                tick={axisMonth(pts.length)}
                prefer={(k) => k.endsWith('-01')}
                axis={(v) => mask(wan(v).replace(/\.0 /, ' ').replace(' ', ''))}
                summary={`總資產走勢，${pts[0].key} 到 ${pts[pts.length - 1].key}`}
                idle={
                  span && (
                    <>
                      <span>{monthName(span.from, y)}起</span>
                      <b>{mask(wanSigned(span.change))}</b>
                      <span className="nb hide-m">投入 {mask(wanSigned(span.flow))}</span>
                      <span className="nb hide-m">市場 {mask(wanSigned(span.market))}</span>
                    </>
                  )
                }
                readout={(i) => {
                  const live = pts[i]?.live;
                  const r = m.series.find((x) => x.month === pts[i]?.key);
                  return (
                    <>
                      <span>{live ? '現在' : monthName(pts[i].key, y)}</span>
                      <b>{mask(wan(pts[i].v ?? 0))}</b>
                      {!live && r?.rate != null && <span className={r.rate >= 0 ? 'up' : 'down'}>{pctSigned(r.rate)}</span>}
                      {!live && r?.note && r.note !== '歷史資料導入' && <span>{r.note}</span>}
                    </>
                  );
                }}
              />
            </>
          ) : (
            <p className="note" style={{ padding: '18px 0' }}>
              有兩個月以上的月結就會畫出走勢。<button className="link" onClick={() => open({ k: 'record' })}>做一次月結</button>
            </p>
          )}
        </section>

        {m.hasHoldings && (
          <section className="card o3" aria-labelledby="al-h">
            <div className="card-h">
              <h2 id="al-h">配置</h2>
              {m.hasTargets && (
                <>
                  <span className="note">偏離 {pct(m.deviation)}</span>
                  <span className={cx('tag', m.devLevel)}>{deviationLabel[m.devLevel]}</span>
                </>
              )}
              <div className="end">
                <button className="btn sm quiet" onClick={() => go('alloc')}>
                  看每一檔 <ArrowRight size={15} />
                </button>
              </div>
            </div>
            <ul className="alloc">
              {m.groups.filter((x) => !x.emergency).map((x) => (
                <li key={x.category}>
                  <Cat name={x.category} />
                  <Ruler pct={x.pct} target={x.target} max={max} category={x.category} label={`${x.category} 目前 ${pct(x.pct)}，目標 ${pct(x.target, 0)}`} />
                  <span className="r nb">
                    <b style={{ fontWeight: 600 }}>{pct(x.pct)}</b> <span className="mut">/ {pct(x.target, 0)}</span>
                  </span>
                  <span className="r mut gap">
                    <Amt v={x.gapTwd} signed tbl />
                  </span>
                </li>
              ))}
            </ul>
            <div className="legend" style={{ marginTop: 12 }}>
              <span><i /> 目前</span>
              <span><i className="t" /> 目標</span>
              <span><i className="h" /> 超過目標的部分</span>
            </div>
          </section>

        )}
        </div>
        <div className="stack col">
        <section className="card o2" aria-labelledby="todo-h">
          <div className="card-h">
            <h2 id="todo-h">要處理的事</h2>
            {m.todos.length > 0 && <span className="note">{m.todos.length} 件</span>}
          </div>
          {m.todos.length === 0 ? (
            <div className="calm">
              <Check size={26} />
              <b>沒有要處理的事</b>
              <span className="note">配置、月結和備份都在狀態內</span>
            </div>
          ) : (
            <>
              {first.length > 0 && <ul className="todo todo-1">{first.map(item)}</ul>}
              {plans.length > 0 && (
                <div className="todo-g">
                  <ul className="todo">{plans.slice(0, 5).map((t) => <li key={t.key} data-l={t.level}>{line(t)}</li>)}</ul>
                  <button className="btn primary" onClick={() => act(plans[0])}>試算怎麼調</button>
                </div>
              )}
              {rest.length > 0 && (
                <ul className="todo">{rest.map(item)}</ul>
              )}
            </>
          )}
        </section>
        {m.hasHoldings && (
          <>
            <section className="card o4" aria-labelledby="goal-h">
              <div className="card-h" style={{ marginBottom: 8 }}>
                <h2 id="goal-h">目標</h2>
                <div className="end">
                  <button className="icon sm" onClick={() => open({ k: 'goal' })} aria-label="修改目標與生活費">
                    <Pencil size={16} />
                  </button>
                </div>
              </div>
              {m.goal ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                    <span style={{ fontSize: 22, fontWeight: 600 }}>{pct(m.goal.pct)}</span>
                    <span className="mut">{mask(wan(m.goal.value))}</span>
                  </div>
                  <div className="bar" role="img" aria-label={`達成 ${pct(m.goal.pct)}`}>
                    <i style={{ width: `${Math.min(100, m.goal.pct)}%` }} />
                  </div>
                  <p className="note" style={{ marginTop: 10 }}>
                    {m.goal.left <= 0 ? '已經達標。' : <>還差 {mask(wan(m.goal.left))}{hit !== null && <>，最可能在 <button className="link soft" onClick={() => go('future')}>{addMonths(m.cur, hit).slice(0, 4)} 年 {Number(addMonths(m.cur, hit).slice(5))} 月</button> 達標</>}</>}
                  </p>
                </>
              ) : (
                <button className="btn" onClick={() => open({ k: 'goal' })}>設定資產目標</button>
              )}
            </section>
            <section className="card o4" aria-labelledby="cash-h">
              <div className="card-h" style={{ marginBottom: 8 }}>
                <h2 id="cash-h">現金與備用金</h2>
              </div>
              <dl className="kv">
                <div>
                  <dt>可動用現金</dt>
                  <dd><Amt v={m.totals.cash} /> <span className="mut" style={{ fontWeight: 400 }}>{pct(m.cashPct)}</span></dd>
                </div>
                <div>
                  <dt>緊急備用金</dt>
                  <dd>{m.totals.emergency > 0 ? <Amt v={m.totals.emergency} /> : <span className="mut" style={{ fontWeight: 400 }}>還沒記</span>}</dd>
                </div>
                <div>
                  <dt>合計可以撐</dt>
                  <dd>
                    {m.runway !== null ? (
                      m.runway >= 1 ? `${m.runway.toFixed(1)} 個月` : '不到 1 個月'
                    ) : (
                      <button className="link" onClick={() => open({ k: 'goal' })}>填每月生活費</button>
                    )}
                  </dd>
                </div>
              </dl>
            </section>
          </>
        )}
        </div>
      </div>
      {!m.hasHoldings && g.records.length > 0 && (
        <section className="card">
          <div className="card-h"><h2>還沒有持倉</h2></div>
          <p className="note" style={{ marginBottom: 12 }}>把每一檔加進來，總資產就會即時加總，也能看配置和試算調倉。</p>
          <button className="btn primary" onClick={() => go('alloc')}>新增持倉</button>
        </section>
      )}
    </div>
  );
}
