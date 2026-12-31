import { Fragment } from 'react';
import { useApp } from '../../ctx';
import { benchReturn, type Bench } from '../../data/bench';
import type { YearSummary } from '../../data/calc';
import { addMonths, dateOf, mdOf, pctSigned, wanSigned } from '../../data/format';
import { Amt, Zh, cx, tint, useMobile } from '../../ui/kit';
import { useMask } from '../../ui/prefs';

/** 每年成績。mate＝拿來比的大盤 */
export default function Years({ mate }: { mate?: Bench }) {
  const { m } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  /** 年度後面的小字：還沒過完、只有幾個月、年底沒更新、從去年更早的月底算起 */
  const span = (r: YearSummary) =>
    [
      // 去年底那個月沒更新，那個月的漲跌算在這一年裡
      r.wide && `含 ${addMonths(r.startDay.slice(0, 7), 1).replace(/-0?/, '/')}`,
      r.live
        ? '到今天'
        : r.short
          ? `${r.months ? `${mdOf(dateOf(r.startDay))}–` : '只到 '}${mdOf(dateOf(r.endDay))}`
          : !r.months
            ? '起點'
            : r.partial && !r.wide && `${r.months} 個月`,
      // 年底的價格還沒公布完
      !r.live && r.rows.some((x) => x.est) && '暫估',
    ]
      .filter(Boolean)
      .map((x, i) => (
        <Fragment key={i}>
          {i > 0 && '，'}
          <span className="nb">{x}</span>
        </Fragment>
      ));
  /** 今年到現在還沒有一個新的收盤價：不能寫成 0 */
  const idle = (r: YearSummary) => r.live && m.still && r.rows.length === 1;
  const rival = (r: YearSummary) => (mate && r.months ? benchReturn(mate, r.startDay, r.endDay) : null);
  const text = (v: number | null) => (v === null ? '—' : pctSigned(v));
  return (
    <section className="card" aria-labelledby="yr-h">
      <div className="card-h">
        <h2 id="yr-h">每年成績</h2>
        <span className="note">金額單位是萬</span>
      </div>
      <table className="data even" aria-labelledby="yr-h">
        <thead>
          <tr>
            <th scope="col">年度</th>
            {!mobile && <th scope="col">年底資產</th>}
            {!mobile && <th scope="col">總變化</th>}
            <th scope="col">存提款</th>
            <th scope="col">投資賺賠</th>
            <th scope="col">投資報酬</th>
            {!mobile && mate && <th scope="col">同期 {mate.name}</th>}
            {!mobile && <th scope="col">資金報酬</th>}
          </tr>
        </thead>
        <tbody>
          {m.years.map((r) => (
            <Fragment key={r.year}>
              <tr className={cx(mobile && 'has-more')}>
                <th scope="row">
                  <b>{r.year}</b> {span(r).length > 0 && <span className="note mo">{span(r)}</span>}
                </th>
                {!mobile && (
                  <td>
                    <Amt v={r.endTotal} bare />
                  </td>
                )}
                {!mobile && (
                  <td>
                    <Amt v={r.change} signed bare />
                  </td>
                )}
                <td data-l="存提款">
                  <Amt v={r.flow} signed bare />
                </td>
                <td data-l="投資賺賠">
                  {idle(r) ? <span className="mut">—</span> : <Amt v={r.gain} signed tone bare />}
                </td>
                <td data-l="投資報酬" className={idle(r) ? 'mut' : tint(r.twr)}>
                  {r.months && !idle(r) ? `${r.loose ? '約 ' : ''}${pctSigned(r.twr)}` : '—'}
                </td>
                {!mobile && mate && <td className="mut">{text(rival(r))}</td>}
                {!mobile && (
                  <td className={r.mwr === null || idle(r) ? 'mut' : tint(r.mwr)}>{text(idle(r) ? null : r.mwr)}</td>
                )}
              </tr>
              {/* 手機放不下的，排在下面一列 */}
              {mobile && r.months > 0 && (
                <tr className="more">
                  <td colSpan={4}>
                    <dl>
                      <div>
                        <dt>{r.live ? '現在' : '年底'}</dt>
                        <dd>
                          <Amt v={r.endTotal} bare />
                        </dd>
                      </div>
                      <div>
                        <dt>總變化</dt>
                        <dd>
                          <Amt v={r.change} signed bare />
                        </dd>
                      </div>
                      <div>
                        <dt>資金報酬</dt>
                        <dd>{text(r.mwr)}</dd>
                      </div>
                      <div>
                        <dt>{mate ? `同期 ${mate.name}` : ''}</dt>
                        <dd>{mate && text(rival(r))}</dd>
                      </div>
                    </dl>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="note mt-s">
        <Zh>
          投資報酬看你選的投資好不好，不受存提款影響；資金報酬再加上「錢什麼時候放進去」的影響。沒滿一年的，就是那段期間的報酬。
        </Zh>
        {m.years.some((r) => r.loose) && (
          <Zh>寫「約」的，那段期間有大筆存提款、沒有記到當天的總資產，是照天數估的。</Zh>
        )}
        {m.years
          .filter((r) => Math.abs(r.fixed) >= 500)
          .map((r) => (
            <Zh key={r.year}>{`${r.year} 年更正過 ${mask(wanSigned(r.fixed))}，不算存提款，也不算賺賠。`}</Zh>
          ))}
      </p>
    </section>
  );
}
