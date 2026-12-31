import { Fragment, type CSSProperties, type KeyboardEvent } from 'react';
import { useApp } from '../../ctx';
import type { SeriesRow, YearSummary } from '../../data/calc';
import { addMonths, monthName, pctSigned } from '../../data/format';
import { cx, tint, Zh } from '../../ui/kit';

const mo = (k: string) => Number(k.slice(5));
/** 好幾個月合計的，寫出是哪幾個月 */
const spanOf = (x: SeriesRow) => (x.cover > 1 ? `${mo(addMonths(x.month, 1 - x.cover))}–${mo(x.month)}` : '');
/** 顏色多深：12% 以上一樣深 */
const depth = (v: number) => Math.round(Math.min(1, Math.abs(v) / 12) * 38 + 12);

function Cell({ x, stop }: { x: SeriesRow; /** 整張圖只有一格停得到，裡面用方向鍵 */ stop: boolean }) {
  const { m, open } = useApp();
  // 這個月還沒有一個新的收盤價：不能寫成 0
  const v = x.live && m.still ? null : x.rate;
  const span = spanOf(x);
  const style =
    v === null
      ? undefined
      : ({ '--h': `var(${v >= 0 ? '--heat-up' : '--heat-down'})`, '--d': depth(v) } as CSSProperties);
  return (
    <button
      className={cx(v === null && 'none')}
      style={style}
      tabIndex={stop ? 0 : -1}
      data-month={x.month}
      onClick={() => open({ k: 'month', month: x.month })}
    >
      <span className="sr">{monthName(x.month, m.now.getFullYear())}，</span>
      <small className={cx(!span && !x.live && !x.est && 'only-m')} aria-hidden="true">
        {span ||
          (x.live ? (
            <>
              <span className="hide-m">到</span>今天
            </>
          ) : x.est ? (
            '暫估'
          ) : (
            `${mo(x.month)} 月`
          ))}
      </small>
      {v === null ? <span aria-hidden="true">—</span> : pctSigned(v).replace('%', '')}
      {x.loose && <span aria-hidden="true">*</span>}
      <span className="sr">
        {v === null ? (x.live ? '還沒有新價格' : x.stale ? '沒更新' : '第一筆') : '%'}
        {x.cover > 1 && `，${x.cover} 個月合計`}
        {x.live && '，到今天'}
        {x.est && '，暫估'}
        {x.loose && '，約'}
      </span>
    </button>
  );
}
const YearRow = ({ r, last }: { r: YearSummary; last: string }) => (
  <>
    <span className="y">{r.year}</span>
    {Array.from({ length: 12 }, (_, i) => {
      const k = `${r.year}-${String(i + 1).padStart(2, '0')}`;
      const x = r.rows.find((q) => q.month === k);
      return x ? (
        <Cell key={k} x={x} stop={k === last} />
      ) : (
        <span key={k} className="e" aria-hidden="true">
          <small>{i + 1} 月</small>
        </span>
      );
    })}
    <span className={cx('t', tint(r.twr))}>
      <span className="sr">{r.year} 全年 </span>
      {r.months ? `${r.loose ? '約 ' : ''}${pctSigned(r.twr)}` : '—'}
    </span>
  </>
);

/** 左右是前後一個月，上下是前後一年 */
function move(e: KeyboardEvent<HTMLElement>) {
  const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 12, ArrowDown: -12 };
  const from = (e.target as HTMLElement).dataset.month;
  if (!from || !(e.key in step)) return;
  e.preventDefault();
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-month]')];
  const to = all.find((x) => x.dataset.month === addMonths(from, step[e.key]));
  if (!to) return;
  all.forEach((x) => (x.tabIndex = x === to ? 0 : -1));
  to.focus();
}

/** 每月報酬：一年一列，顏色愈深幅度愈大 */
export default function Heat() {
  const { m } = useApp();
  const s = m.stats;
  const wide = m.years.find((r) => r.wide);
  const joined = m.series.find((x) => x.cover > 1);
  return (
    <section className="card" aria-labelledby="ht-h">
      <div className="card-h">
        <h2 id="ht-h">每月報酬</h2>
        <span className="note">
          單位是 %<span className="no-p">，點一格看那個月</span>
        </span>
        {s?.best && s.worst && s.best !== s.worst && (
          <div className="end extremes">
            <span>
              最好 {monthName(s.best.month, 0)} <b className={tint(s.best.rate)}>{pctSigned(s.best.rate as number)}</b>
            </span>
            <span>
              最差 {monthName(s.worst.month, 0)}{' '}
              <b className={tint(s.worst.rate)}>{pctSigned(s.worst.rate as number)}</b>
            </span>
          </div>
        )}
      </div>
      <div className="heat" role="group" aria-label="每月報酬，方向鍵換月份" onKeyDown={move}>
        <span className="h" />
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="h">
            {i + 1} 月
          </span>
        ))}
        <span className="h t">全年</span>
        {m.years.map((r) => (
          <Fragment key={r.year}>
            <YearRow r={r} last={m.series[m.series.length - 1].month} />
          </Fragment>
        ))}
      </div>
      <div className="legend mt">
        <span>
          <i className="sw up-s" /> 漲
        </span>
        <span>
          <i className="sw down-s" /> 跌
        </span>
        <span>
          <i className="sw none" /> 第一筆，或那個月沒更新
        </span>
      </div>
      {(joined || wide || m.series.some((r) => r.loose)) && (
        <p className="note mt-s">
          <Zh>
            {[
              joined && `寫「${spanOf(joined)}」的是那幾個月合計，不算進賺錢的月份`,
              m.series.some((r) => r.loose) && '有 * 的中間有大筆存提款，是估的',
              wide && `${wide.year} 的全年含 ${addMonths(wide.startDay.slice(0, 7), 1).replace(/-0?/, '/')}`,
            ]
              .filter(Boolean)
              .join('；') + '。'}
          </Zh>
        </p>
      )}
    </section>
  );
}
