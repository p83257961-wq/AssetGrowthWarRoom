import { Fragment, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useApp } from '../ctx';
import { yearOf } from '../data/calc';
import { axisMonth, monthName, pct, pctSigned, wan, wanSigned } from '../data/format';
import { Amt, Seg, cx, useMobile } from '../ui/kit';
import { TrendChart, type Pt } from '../ui/charts';
import { useMask } from '../ui/prefs';
import LegacyNotice from '../flows/LegacyNotice';

type Metric = 'total' | 'source' | 'cum' | 'rate' | 'drop';
const HELP: Record<Metric, string> = {
  total: '每個月底的總資產。空心圓點是有寫備註的月份。',
  source: '藍色是你放進來的本金（含開始記錄時就有的），上面那段是市場幫你賺的。',
  cum: '排除存提款的影響，只看投資本身賺多少（TWR）。',
  rate: '每個月的投資報酬，已扣掉當月存提款。沒更新的月份不計。',
  drop: '每個月離歷史最高點差多少。',
};

export default function Perf() {
  const { m, open } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const [metric, setMetric] = useState<Metric>('total');
  const [range, setRange] = useState<12 | 24 | 0>(0);
  const [year, setYear] = useState('all');
  const [more, setMore] = useState(false);
  const y = m.now.getFullYear();

  const rows = useMemo(() => (range ? m.series.slice(-range) : m.series), [m.series, range]);
  const contrib = useMemo(() => {
    let acc = 0;
    return m.series.map((r, i) => {
      if (i) acc += r.netFlow;
      return m.series[0].totalAssets + acc;
    });
  }, [m.series]);

  if (!m.series.length)
    return (
      <div className="page">
        <div className="empty">
          <h1>還沒有月結紀錄</h1>
          <p className="note">每個月底記一次總資產和存提款，這裡就會算出報酬率、走勢和年度績效。</p>
          <div className="acts">
            <button className="btn primary" onClick={() => open({ k: 'record' })}>做第一次月結</button>
            <button className="btn" onClick={() => open({ k: 'more' })}>匯入舊資料</button>
          </div>
        </div>
      </div>
    );

  const s = m.stats as NonNullable<typeof m.stats>;
  const off = m.series.length - rows.length;
  const base = off > 0 ? 1 + m.series[off - 1].cumRate / 100 : 1;
  const val = (i: number) => {
    const r = rows[i];
    if (metric === 'cum') return ((1 + r.cumRate / 100) / base - 1) * 100;
    if (metric === 'rate') return r.rate;
    if (metric === 'drop') return r.drawdown;
    return r.totalAssets;
  };
  const pts: Pt[] = rows.map((r, i) => ({ key: r.month, v: val(i), mark: metric === 'total' && !!r.note && r.note !== '歷史資料導入' }));
  const money = metric === 'total' || metric === 'source';
  const found = [...m.series].reverse().filter((r) => year === 'all' || yearOf(r.month) === year);
  const table = more || year !== 'all' ? found : found.slice(0, 12);
  const debt = m.series.some((r) => r.liabilities > 0);

  return (
    <div className="page">
      <h1 className="sr">績效</h1>
      <LegacyNotice />
      <section className="card">
        <div className="bar-h">
          <div className="segwrap">
            <Seg<Metric> label="看什麼" value={metric} onChange={setMetric} options={[{ v: 'total', label: '總資產' }, { v: 'source', label: '錢從哪來' }, { v: 'cum', label: '累積報酬' }, { v: 'rate', label: '每月報酬' }, { v: 'drop', label: '回檔' }]} />
          </div>
          {m.series.length > 12 && (
            <div className="end">
              <Seg label="期間" value={range} onChange={setRange} options={[{ v: 12, label: '1 年' }, ...(m.series.length > 24 ? [{ v: 24 as const, label: '2 年' }] : []), { v: 0, label: '全部' }]} />
            </div>
          )}
        </div>
        <TrendChart
          key={metric}
          points={pts}
          kind={metric === 'rate' ? 'bars' : metric === 'drop' ? 'drop' : 'line'}
          zero={metric === 'source' || metric === 'cum'}
          under={metric === 'source' ? { points: contrib.slice(off), name: '累計投入' } : undefined}
          color={metric === 'drop' ? 'var(--down)' : metric === 'cum' ? 'var(--c-us)' : 'var(--ink)'}
          height={mobile ? 250 : 320}
          tick={axisMonth(pts.length)}
          prefer={(k) => k.endsWith('-01')}
          axis={(v) => (money ? mask(wan(v).replace(/\.0 /, ' ').replace(' ', '')) : `${v < 0 ? '−' : ''}${Number(Math.abs(v).toFixed(1))}%`)}
          summary={HELP[metric]}
          onPick={(i) => open({ k: 'record', month: rows[i].month })}
          readout={(i) => {
            const r = rows[i];
            const v = val(i);
            return (
              <>
                <span>{monthName(r.month, y)}</span>
                <b>{money ? mask(wan(r.totalAssets)) : v === null ? '沒更新' : metric === 'drop' ? pct(v) : pctSigned(v)}</b>
                {metric === 'source' && <span>本金 {mask(wan(contrib[off + i]))}、市場 {mask(wanSigned(r.totalAssets - contrib[off + i]))}</span>}
                {metric === 'total' && r.rate !== null && <span className={r.rate >= 0 ? 'up' : 'down'}>{pctSigned(r.rate)}</span>}
                {metric === 'rate' && r.gain !== null && <span>{mask(wanSigned(r.gain))}</span>}
                {r.note && r.note !== '歷史資料導入' && <span>{r.note}</span>}
              </>
            );
          }}
        />
        <p className="note" style={{ marginTop: 8 }}>{HELP[metric]}</p>
      </section>

      <section className="card" aria-label="重點數字">
        <dl className="stats">
          <div>
            <dt className="k">年化報酬</dt>
            <dd className={s.annTwr >= 0 ? 'up' : 'down'}>{pctSigned(s.annTwr)}</dd>
            <dd className="more">{s.months} 個月累積 {pctSigned(s.cumTwr, 0)}</dd>
          </div>
          <div>
            <dt className="k">近 {s.recentMonths} 個月</dt>
            <dd className={s.recentAnn >= 0 ? 'up' : 'down'}>{pctSigned(s.recentAnn)}</dd>
            <dd className="more">年化</dd>
          </div>
          <div>
            <dt className="k">賺錢的月份</dt>
            <dd>{pct(s.winRate, 0)}</dd>
            <dd className="more">{s.sampled} 個有更新的月份</dd>
          </div>
          <div>
            <dt className="k">最大回檔</dt>
            <dd>{pct(s.maxDrawdown)}</dd>
            <dd className="more">從高點往下最深一次</dd>
          </div>
          <div>
            <dt className="k">最好的月份</dt>
            <dd className="up">{s.best ? pctSigned(s.best.rate as number) : '—'}</dd>
            <dd className="more">{s.best ? monthName(s.best.month, y) : ''}</dd>
          </div>
          <div>
            <dt className="k">最差的月份</dt>
            <dd className="down">{s.worst ? pctSigned(s.worst.rate as number) : '—'}</dd>
            <dd className="more">{s.worst ? monthName(s.worst.month, y) : ''}</dd>
          </div>
        </dl>
      </section>

      <section className="card" aria-labelledby="yr-h">
        <div className="card-h"><h2 id="yr-h">每年成績</h2></div>
        <div className="scroll">
          <table className="data">
            <thead>
              <tr>
                <th>年度</th>
                <th className="hide-m">年底資產</th>
                <th>增加</th>
                <th>其中投入</th>
                <th>其中市場</th>
                <th title="時間加權報酬 TWR：排除存提款時點，看投資本身的表現"><span className="hide-m">投資</span>報酬 TWR</th>
                <th className="hide-m" title="金額加權報酬 MWR：把你什麼時候放錢進去也算進來">資金報酬 MWR</th>
              </tr>
            </thead>
            <tbody>
              {m.years.map((r) => (
                <tr key={r.year}>
                  <td><b style={{ fontWeight: 600 }}>{r.year}</b>{r.partial && <span className="note mo">{r.months} 個月</span>}</td>
                  <td className="hide-m"><Amt v={r.endTotal} tbl /></td>
                  <td><Amt v={r.change} signed tbl /></td>
                  <td><Amt v={r.flow} signed tbl /></td>
                  <td><Amt v={r.gain} signed tone tbl /></td>
                  <td className={r.twr >= 0 ? 'up' : 'down'}>{pctSigned(r.twr)}</td>
                  <td className={cx('hide-m', r.mwr === null ? 'mut' : r.mwr >= 0 ? 'up' : 'down')}>{r.mwr === null ? '—' : pctSigned(r.mwr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 10 }}>投資報酬看你選的標的好不好，不受存提款影響{!mobile && '；資金報酬再加上「錢什麼時候放進去」的影響'}。未滿一年的數字沒有年化。</p>
      </section>

      <section className="card" aria-labelledby="ht-h">
        <div className="card-h"><h2 id="ht-h">每月報酬</h2><span className="note">點一格可以看或改那個月</span></div>
        <div className="heat">
          <span className="h" />
          {Array.from({ length: 12 }, (_, i) => <span key={i} className="h">{i + 1} 月</span>)}
          <span className="h r">全年</span>
          {m.years.map((r) => (
            <Fragment key={r.year}>
              <span className="y">{mobile ? r.year.slice(2) : r.year}</span>
              {Array.from({ length: 12 }, (_, i) => {
                const k = `${r.year}-${String(i + 1).padStart(2, '0')}`;
                const x = r.rows.find((q) => q.month === k);
                if (!x) return <span key={k} className="e" aria-hidden="true"><small>{i + 1} 月</small></span>;
                const v = x.rate;
                const a = v === null ? 0 : Math.min(1, Math.abs(v) / 10) * 0.5 + 0.1;
                return (
                  <button
                    key={k}
                    className={cx(v === null && 'none')}
                    style={v === null ? undefined : { background: `color-mix(in srgb, var(${v >= 0 ? '--up' : '--down'}) ${Math.round(a * 100)}%, var(--surface))` }}
                    onClick={() => open({ k: 'record', month: k })}
                    aria-label={`${monthName(k, y)}，${v === null ? (x.stale ? '沒更新' : '第一筆') : pctSigned(v)}`}
                  >
                    <small>{i + 1} 月</small>{v === null ? '—' : pctSigned(v).replace('%', '')}
                  </button>
                );
              })}
              <span className={cx('t', r.twr >= 0 ? 'up' : 'down')}>{pctSigned(r.twr, 0)}</span>
            </Fragment>
          ))}
        </div>
      </section>

      <section className="card" aria-labelledby="rec-h">
        <div className="card-h">
          <h2 id="rec-h">每月明細</h2>
          <div className="end">
            {m.years.length > 1 && (
              <select className="in" aria-label="年份" style={{ height: 34, width: 'auto', fontSize: 13, paddingLeft: 10 }} value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="all">全部年份</option>
                {m.years.map((r) => <option key={r.year}>{r.year}</option>)}
              </select>
            )}
            <button className="btn sm" onClick={() => open({ k: 'record' })}><Plus size={16} /> 月結</button>
          </div>
        </div>
        <div className="scroll">
          <table className="data">
            <thead>
              <tr>
                <th>月份</th>
                <th>總資產</th>
                <th>報酬</th>
                <th className="hide-m">市場</th>
                <th>投入</th>
                <th className="hide-m">提領</th>
                <th className="hide-m">現金</th>
                {debt && <th className="hide-m">負債</th>}
                <th className="l hide-m">備註</th>
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr
                  key={r.month}
                  tabIndex={0}
                  aria-label={`編輯 ${monthName(r.month, y)}`}
                  onClick={() => open({ k: 'record', month: r.month })}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open({ k: 'record', month: r.month }))}
                >
                  <td>{r.month.replace('-', '/')}</td>
                  <td><Amt v={r.totalAssets} tbl /></td>
                  <td className={r.rate === null ? 'mut' : r.rate >= 0 ? 'up' : 'down'}>{r.rate === null ? (r.stale ? '沒更新' : '—') : pctSigned(r.rate, 2)}</td>
                  <td className="hide-m">{r.gain === null ? <span className="mut">—</span> : <Amt v={r.gain} signed tbl />}</td>
                  <td>{r.netIn ? <Amt v={r.netIn} tbl /> : <span className="mut">—</span>}</td>
                  <td className="hide-m">{r.netOut ? <Amt v={r.netOut} tbl /> : <span className="mut">—</span>}</td>
                  <td className="hide-m"><Amt v={r.cashAssets} tbl /></td>
                  {debt && <td className="hide-m">{r.liabilities ? <Amt v={r.liabilities} tbl /> : <span className="mut">—</span>}</td>}
                  <td className="l memo hide-m">{r.note === '歷史資料導入' ? '' : r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {found.length > table.length && (
          <button className="btn quiet" style={{ margin: '8px 0 -6px -14px' }} onClick={() => setMore(true)}>看更早的 {found.length - table.length} 個月</button>
        )}
      </section>
    </div>
  );
}
