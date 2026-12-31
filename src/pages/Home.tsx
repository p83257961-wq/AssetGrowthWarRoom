import { useMemo, useState } from 'react';
import { useApp, useLanding } from '../ctx';
import { nextStop } from '../data/assume';
import { IMPORTED, yearsBack } from '../data/calc';
import {
  axisMonth,
  axisWan,
  dateOf,
  endName,
  mdOf,
  monthName,
  pctSigned,
  remain,
  twd,
  wan,
  wanParts,
  wanSigned,
} from '../data/format';
import { Amt, Closed, Deck, Line, Seg, Zh, cx, glide, landOn, tint, useMobile, useNarrow } from '../ui/kit';
import { TrendChart, useCount, type Pt } from '../ui/charts';
import { useMask } from '../ui/prefs';
import LegacyNotice from '../flows/LegacyNotice';
import { AllocCard, CashCard, GoalCard } from './home/Cards';
import Todos from './home/Todos';

/** 賺賠和百分比，差不到半塊錢就寫「沒有變」。還沒有新收盤價的（still）不能說沒有變；
    loose＝有大筆存提款、不知道當天的總資產，百分比是估的 */
const moved = (v: number, rate: number, { still = false, loose = false } = {}) =>
  Math.abs(v) < 0.5
    ? still
      ? { children: '—', more: '還沒有新價格' }
      : { children: '沒有變' }
    : {
        children: <Amt v={v} signed tone />,
        more: (
          <span className={cx('nb', tint(rate))}>
            {loose && '約 '}
            {pctSigned(rate)}
          </span>
        ),
      };

function Wall() {
  const { g, m, open, go } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const narrow = useNarrow();
  /** 上次打開之後賺賠多少；沒有的話，寫離下一站還差多少 */
  const news = m.visit && Math.abs(m.visit.change) >= 500 ? m.visit : null;
  const target = g.goalValue > m.total ? (nextStop(m.total, g.goalValue) ?? g.goalValue) : 0;
  /** 金額和報酬一正一負：不是算錯，是本金多的時候剛好碰到跌（或漲） */
  const odd =
    m.ytd && Math.abs(m.ytd.market) >= 5000 && Math.abs(m.ytd.rate) >= 0.05 && m.ytd.market > 0 !== m.ytd.rate > 0
      ? m.ytd.market < 0
        ? '今年賠錢、報酬卻是正的：跌的時候本金比較多'
        : '今年賺錢、報酬卻是負的：漲的時候本金比較多'
      : '';
  const shown = useCount(m.total);
  const p = wanParts(shown);
  const [range, setRange] = useState<12 | 24 | 0>(12);
  const y = m.now.getFullYear();
  // 和「績效」的近一年從同一天算起
  const from = range && m.series.length ? yearsBack(m.series, range / 12).month : '';
  const pts: Pt[] = useMemo(
    () =>
      m.series
        .filter((r) => r.month >= from)
        .map((r) => ({
          key: r.month,
          v: r.totalAssets,
          live: r.live,
          stale: r.stale,
          mark: !!r.note && r.note !== IMPORTED,
        })),
    [m.series, from]
  );
  const tail = pts[pts.length - 1];
  /** 圖上這一段：總資產變多少，其中存提款多少、投資賺賠多少 */
  const part = useMemo(() => {
    const rows = m.series.filter((r) => r.month >= from);
    const change = rows.length ? rows[rows.length - 1].totalAssets - rows[0].totalAssets : 0;
    const put = rows.slice(1).reduce((s, r) => s + r.netFlow, 0);
    const fixed = rows.slice(1).reduce((s, r) => s + r.fixed, 0);
    const gain = change - put - fixed;
    return { change, put: put && remain(change, gain, fixed), fixed, gain };
  }, [m.series, from]);
  const base = m.month?.base;
  /** 比較的起點就是月初，才能叫「這個月」 */
  const whole = base && Math.abs(base.date.getTime() - new Date(y, m.now.getMonth(), 1).getTime()) < 7 * 864e5;
  return (
    <Deck
      label={
        <>
          <span className="grow">總資產</span>
          {m.count > 0 && (
            <button className="link soft only-m" onClick={() => landOn('todo', glide())}>
              {m.count} 件要處理
            </button>
          )}
        </>
      }
      value={mask(p.n)}
      unit={mask(p.n) === p.n ? p.unit : undefined}
      aria={mask('') ? '金額已隱藏' : twd(m.total)}
      sub={
        <>
          {/* 上面的大數字已經唸過了 */}
          <span className="nb" aria-hidden="true">
            {mask(twd(m.total))}
          </span>
          {m.liabilities > 0 && <span className="nb">扣掉負債後 {mask(wan(m.netWorth))}</span>}
          {target > 0 && !news && !m.liabilities && (
            <span className="nb visit">
              離 {mask(axisWan(target))}還差 {mask(wan(target - m.total))}
            </span>
          )}
          {news && (
            <span className="nb visit">
              {mdOf(dateOf(news.day))} 起投資{news.change > 0 ? '賺' : '賠'}{' '}
              <span className={news.change > 0 ? 'up' : 'down'}>
                <Amt v={Math.abs(news.change)} />
              </span>
            </span>
          )}
        </>
      }
      lines={
        <>
          {m.day && <Line label="最近一天" onOpen={() => open({ k: 'day' })} {...moved(m.day.change, m.day.pct)} />}
          {m.month ? (
            <Line
              label={`${whole ? '這個月' : m.month.base.label}${m.month.base.est ? '（暫估）' : ''}`}
              onOpen={() => open({ k: 'month', month: m.cur })}
              {...moved(m.month.market, m.month.rate, { still: m.still, loose: m.month.loose })}
            />
          ) : (
            <Line label="這個月" tone="mut" more="月結後開始算">
              —
            </Line>
          )}
          {m.ytd && (
            <Line
              label={`${m.ytd.label}${m.ytd.est ? '（暫估）' : ''}`}
              onOpen={() => go('perf', 'ytd')}
              {...moved(m.ytd.market, m.ytd.rate, { still: m.still, loose: m.ytd.loose })}
            />
          )}
          {m.stats && (
            <Line
              label="離最高點"
              onOpen={() => go('perf', 'drop')}
              tone={m.stats.drawdown >= -0.05 ? undefined : 'down'}
              more={m.stats.drawdown < -0.05 ? `高點 ${endName(m.stats.peakMonth, y)}` : undefined}
            >
              {m.stats.drawdown >= -0.05 ? '就在高點' : `${m.stats.loose ? '約 ' : ''}${pctSigned(m.stats.drawdown)}`}
            </Line>
          )}
        </>
      }
      foot={
        <>
          <span>
            <Zh>{odd || `這幾行都不算存提款${m.totals.usdShare > 0 && m.day ? '，最近一天也不算匯率' : ''}`}</Zh>
          </span>
          <button className="link soft" onClick={() => open({ k: 'flows' })}>
            記存提款
          </button>
        </>
      }
    >
      {pts.length > 1 ? (
        <TrendChart
          kind="line"
          zero
          points={pts}
          height={mobile ? 200 : narrow ? 296 : 312}
          aside={
            m.series.length > 12 ? (
              <Seg
                label="期間"
                value={range}
                onChange={setRange}
                options={[
                  { v: 12, label: '1 年' },
                  ...(m.series.length > 24 ? [{ v: 24 as const, label: '2 年' }] : []),
                  { v: 0, label: '全部' },
                ]}
              />
            ) : undefined
          }
          tick={axisMonth}
          prefer={(k) => k.endsWith('-01')}
          axis={axisWan}
          veil={!!mask('')}
          summary={`總資產走勢，${monthName(pts[0].key, y)}底 ${mask(wan(pts[0].v ?? 0))}，${tail.live ? '現在' : `${monthName(tail.key, y)}底`} ${mask(wan(tail.v ?? 0))}。左右鍵看每個月，Enter 看明細`}
          onPick={(i) => open({ k: 'month', month: pts[i].key })}
          idle={
            <>
              <span>{monthName(pts[0].key, y)}底到現在</span>
              <b>
                <Amt v={part.change} signed />
              </b>
              <span>
                {part.put >= 0 ? '存進' : '拿出'} {mask(wan(Math.abs(part.put)))}、投資
                {part.gain >= 0 ? '賺' : '賠'} {mask(wan(Math.abs(part.gain)))}
                {Math.abs(part.fixed) >= 500 && `、更正 ${mask(wanSigned(part.fixed))}`}
              </span>
            </>
          }
          readout={(i) => {
            const live = pts[i]?.live;
            const r = m.series.find((x) => x.month === pts[i]?.key);
            return (
              <>
                <span>{live ? '現在' : `${monthName(pts[i].key, y)}底`}</span>
                <b>
                  <Amt v={pts[i].v ?? 0} />
                </b>
                {!live && r?.rate != null && (
                  <span className="nb">
                    報酬 <span className={tint(r.rate)}>{`${r.loose ? '約 ' : ''}${pctSigned(r.rate)}`}</span>
                  </span>
                )}
                {!live && r?.stale && <span>那個月沒更新</span>}
                {!live && r?.est && <span>價格還沒定案，暫估的</span>}
                {!live && r?.note && r.note !== IMPORTED && <span>{r.note}</span>}
              </>
            );
          }}
          foot={() => (
            <>
              {pts.some((q) => q.mark) && (
                <span>
                  <i className="ring" /> 有寫備註
                </span>
              )}
              {m.closed && (
                <span>
                  <Closed lead="收盤價：" text={m.closed} />
                </span>
              )}
            </>
          )}
        />
      ) : (
        <p className="note mt">
          <Zh>
            {m.autos.length
              ? '再過一個月，這裡就會畫出走勢。月底的價格到齊，會自動記一筆。'
              : '有兩個月以上的紀錄，這裡就會畫出走勢。'}
          </Zh>
          {!m.autos.length && m.hasHoldings && (
            <button className="link" onClick={() => open({ k: 'record' })}>
              先記這個月的
            </button>
          )}
        </p>
      )}
    </Deck>
  );
}

export default function Home() {
  const narrow = useNarrow();
  useLanding();
  return (
    <>
      <h1 className="sr">總覽</h1>
      <Wall />
      <div className="page">
        <LegacyNotice />
        <div className={narrow ? 'stack' : 'board'}>
          <Todos />
          <AllocCard />
          {narrow ? (
            <>
              <GoalCard />
              <CashCard />
            </>
          ) : (
            <>
              <CashCard />
              <GoalCard />
            </>
          )}
        </div>
      </div>
    </>
  );
}
