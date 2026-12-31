import { useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useApp } from '../../ctx';
import { IMPORTED, yearOf, type SeriesRow } from '../../data/calc';
import { monthName, pctSigned, wanSigned } from '../../data/format';
import { Amt, tint, useMobile } from '../../ui/kit';
import { useMask } from '../../ui/prefs';

const ONE_YEAR = 12;
/** 沒有的寫一條線，和「填了 0」分得開 */
const Money = ({ v, bare }: { v: number; bare?: boolean }) =>
  v ? <Amt v={v} tbl={!bare} bare={bare} /> : <span className="mut">—</span>;

/** 每月明細 */
export default function Records() {
  const { m, open } = useApp();
  const mobile = useMobile();
  const mask = useMask();
  const [year, setYear] = useState('all');
  const [more, setMore] = useState(false);
  const y = m.now.getFullYear();
  const found = [...m.series].reverse().filter((r) => year === 'all' || yearOf(r.month) === year);
  const table = more || year !== 'all' ? found : found.slice(0, ONE_YEAR);
  const debt = m.series.some((r) => r.liabilities > 0);
  const look = (r: SeriesRow) => open({ k: 'month', month: r.month });
  /** 算不出報酬：第一筆、沒更新，或這個月還沒有一個新的收盤價 */
  const blank = (r: SeriesRow) => r.rate === null || (!!r.live && m.still);
  const memo = (r: SeriesRow) =>
    [
      // 總資產變了、又不是賺賠也不是存提款的，要說是更正
      Math.abs(r.fixed) >= 500 && `更正 ${mask(wanSigned(r.fixed))}`,
      r.note === IMPORTED ? '' : r.note,
    ]
      .filter(Boolean)
      .join('，') || (r.auto ? '自動月結' : '');
  /** 月份旁邊的小字。好幾個月合計的一定要寫，不然會以為是那一個月的報酬 */
  const mark = (r: SeriesRow) =>
    [r.live ? '到今天' : r.est && '暫估', r.cover > 1 && `${r.cover} 個月合計`].filter(Boolean).join('，');
  return (
    <section className="card" aria-labelledby="rec-h">
      <div className="card-h">
        <h2 id="rec-h">每月明細</h2>
        {m.waiting.length === 0 && <span className="note">金額單位是萬</span>}
        {m.waiting.length > 0 && (
          <span className="note">
            {m.waiting.map((x) => monthName(x, y)).join('、')}的價格還沒公布完，先用暫估的，到齊就會自動結好
          </span>
        )}
        <div className="end">
          {m.years.length > 1 && (
            <select className="in sm" aria-label="年份" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="all">{mobile ? '全部' : '全部年份'}</option>
              {m.years.map((r) => (
                <option key={r.year}>{r.year}</option>
              ))}
            </select>
          )}
          <button className="btn sm" onClick={() => open({ k: 'flows' })}>
            <ArrowLeftRight size="1rem" /> 存提款
          </button>
          <button className="btn sm" onClick={() => open({ k: 'record' })}>
            <Plus size="1rem" /> {m.missing.length || m.canClose ? '月結' : '補記'}
          </button>
        </div>
      </div>
      <table className="data even go" aria-labelledby="rec-h">
        <thead>
          <tr>
            <th scope="col">月份</th>
            <th scope="col">總資產</th>
            <th scope="col">報酬</th>
            <th scope="col" className="hide-m">
              投資賺賠
            </th>
            <th scope="col">存進來</th>
            <th scope="col" className="hide-m">
              拿出去
            </th>
            <th scope="col" className="hide-m">
              現金＋備用金
            </th>
            {debt && (
              <th scope="col" className="hide-m">
                負債
              </th>
            )}
            <th scope="col" className="l memo hide-m">
              備註
            </th>
            <th className="act" aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {table.map((r) => (
            <tr key={r.month} className="tap" onClick={() => look(r)}>
              <th scope="row">
                <button onClick={(e) => (e.stopPropagation(), look(r))}>
                  {r.month.replace('-', '/')}
                  <span className="sr">，看明細</span>
                </button>
                {mark(r) && <span className="note mo">{mark(r)}</span>}
              </th>
              <td data-l="總資產">
                <Amt v={r.totalAssets} bare />
              </td>
              <td data-l="報酬" className={blank(r) ? 'mut' : tint(r.rate as number)}>
                {blank(r) ? (r.stale ? '沒更新' : '—') : `${r.loose ? '約 ' : ''}${pctSigned(r.rate as number)}`}
              </td>
              <td className="hide-m">
                {blank(r) || r.gain === null ? <span className="mut">—</span> : <Amt v={r.gain} signed tone bare />}
              </td>
              <td data-l="存進來">
                <Money v={r.netIn} bare />
              </td>
              <td className="hide-m">
                <Money v={r.netOut} bare />
              </td>
              <td className="hide-m">
                <Amt v={r.cashAssets} bare />
              </td>
              {debt && (
                <td className="hide-m">
                  <Money v={r.liabilities} bare />
                </td>
              )}
              <td className="l memo hide-m">{memo(r)}</td>
              <td className="act" aria-hidden="true">
                <ChevronRight size="1rem" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {found.length > table.length && (
        <button className="btn quiet flush" onClick={() => setMore(true)}>
          看更早的 {found.length - table.length} 個月 <ChevronDown size="1rem" />
        </button>
      )}
    </section>
  );
}
