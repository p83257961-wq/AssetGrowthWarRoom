import { useMemo } from 'react';
import { Banknote, PiggyBank, RefreshCw, Scale, SlidersHorizontal } from 'lucide-react';
import { useApp, useLanding } from '../ctx';
import { deviationLabel } from '../data/alloc';
import { mdOf, pct, wan } from '../data/format';
import { Amt, Cat, Deck, Line, Zh, catName, cx, useMobile, useNarrow } from '../ui/kit';
import { FlowBars } from '../ui/charts';
import { Blank } from '../ui/mark';
import { colorOf, useMask } from '../ui/prefs';
import { PlanPanel, Waiting } from '../flows/Planner';
import LegacyNotice from '../flows/LegacyNotice';
import Holdings, { madeOf } from './alloc/Holdings';
import MixHistory from './alloc/MixHistory';

/** 牆上那張圖：現在怎麼流到目標 */
function Wall() {
  const { a, g, m, open } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  // 窄螢幕下面多兩顆按鈕，圖矮一點，牆才和別頁一樣高
  const narrow = useNarrow();
  const flow = useMemo(() => m.groups.filter((x) => !x.emergency && (x.pct > 0 || x.target > 0)), [m.groups]);
  const items = useMemo(
    () => flow.map((x) => ({ key: x.category, color: colorOf(x.category), now: x.pct, goal: x.target })),
    [flow]
  );
  const most = [...flow].sort((x, y) => y.gapTwd - x.gapTwd);
  const more = most[0];
  const less = most[most.length - 1];
  const usd = m.totals.usdTwd / m.fx;
  const { fxAt } = a.refData;
  const held = a.assets.filter((x) => x.value > 0).length;
  const ready = m.hasTargets && m.fullTargets;
  return (
    <Deck
      label={<>配置偏離 {ready && <span className={cx('tag', m.devLevel)}>{deviationLabel[m.devLevel]}</span>}</>}
      value={ready ? m.deviation.toFixed(1) : '—'}
      unit={ready ? '%' : undefined}
      sub={
        ready ? (
          <span>約 {mask(wan((m.deviation / 100) * m.totals.investable))}要換到別檔</span>
        ) : (
          <button className="link soft" onClick={() => open({ k: 'targets' })}>
            {m.hasTargets
              ? `目標占比加起來是 ${Number(m.totals.targetSum.toFixed(1))}%，調成 100% 才算得準`
              : '替每一項填上目標占比，就算得出來'}
          </button>
        )
      }
      lines={
        <>
          <Line label="總資產" more={`${held} 項`}>
            <Amt v={m.total} />
          </Line>
          <Line
            label="現金"
            more={m.cashTarget > 0 ? `目標 ${pct(m.cashTarget, m.cashTarget % 1 ? 1 : 0)}` : undefined}
          >
            {pct(m.cashPct)}
          </Line>
          <Line label="美元資產">{pct(m.totals.usdShare)}</Line>
          <Line
            label={`美元匯率${a.refData.fxAuto === false ? '（手動）' : ''}`}
            onOpen={() => open({ k: 'fx' })}
            more={fxAt ? `${mdOf(new Date(fxAt))} 的` : undefined}
          >
            {m.fx.toFixed(2)}
          </Line>
        </>
      }
      foot={
        <span>
          <Zh>{`占比都不含緊急備用金${usd > 0 ? `。匯率差 1 元，資產約差 ${mask(wan(usd))}` : ''}`}</Zh>
        </span>
      }
    >
      <FlowBars
        items={items}
        height={mobile ? 210 : narrow ? 260 : 312}
        summary={`各類別目前和目標的占比：${flow.map((x) => `${catName(x.category)} ${pct(x.pct)}，目標 ${pct(x.target, 0)}`).join('；')}。左右鍵看每一類`}
        readout={(i) => {
          const x = i === null ? null : flow[i];
          if (x)
            return (
              <>
                <Cat name={x.category} />
                <b>
                  {pct(x.pct)} → {pct(x.target, x.target % 1 ? 1 : 0)}
                </b>
                <span>
                  {Math.abs(x.gapTwd) < 500
                    ? '剛好在目標'
                    : `${x.gapTwd > 0 ? '多了' : '還差'} ${mask(wan(Math.abs(x.gapTwd)))}`}
                </span>
              </>
            );
          if (!ready || !more || more === less) return <span>各類別占比</span>;
          return (
            <>
              {less.gapTwd < -500 && (
                <span className="pt">
                  缺最多：<b>{catName(less.category)}</b>，還差 {mask(wan(-less.gapTwd))}
                </span>
              )}
              {more.gapTwd > 500 && (
                <span className="pt">
                  超出最多：<b>{catName(more.category)}</b>，多了 {mask(wan(more.gapTwd))}
                </span>
              )}
            </>
          );
        }}
      />
      {g.order && (
        <div className="only-n mt-s">
          <Waiting order={g.order} />
        </div>
      )}
      <div className="only-n deck-b">
        <button className="btn" onClick={() => open({ k: 'plan', mode: 'invest' })}>
          <PiggyBank size="1.125rem" /> 存錢進來
        </button>
        <button className="btn" onClick={() => open({ k: 'plan', mode: 'withdraw' })}>
          <Banknote size="1.125rem" /> 拿錢出去
        </button>
        <button className="btn primary" onClick={() => open({ k: 'plan', mode: 'rebalance' })}>
          <Scale size="1.125rem" /> 調回目標
        </button>
      </div>
    </Deck>
  );
}

/** 表格下面的說明：只放看表格用得到的 */
function Notes() {
  const { m, open } = useApp();
  const rows = m.groups.flatMap((x) => x.rows);
  const caps = rows.some((r) => r.asset.cap !== undefined);
  const made = rows.map(madeOf).filter((v) => v !== null);
  return (
    <div className="legend out">
      <span>
        <i /> 目前占比
      </span>
      <span>
        <i className="t" /> 目標
      </span>
      {caps && (
        <span>
          <i className="x" /> 你設的上限
        </span>
      )}
      <span>
        <i className="h" /> 超過的部分
      </span>
      {m.autos.length > 0 && (
        <span>
          名稱旁的 % 是最近一天
          <span className="hide-m">
            ，「這個月」從月初算起{m.autos.some((x) => x.liveBase?.near) && '，查不到月初淨值的基金先不寫'}
          </span>
          。都只看價格，不含匯率
        </span>
      )}
      {made.length > 0 ? (
        <span>
          買進至今：填過平均成本的 {made.length} 檔，手上還有的一共{' '}
          <Amt v={made.reduce((s, v) => s + v, 0)} signed tone />
          。不含股息、匯率和已經賣掉的，賣掉的賺賠在
          <button className="link soft" onClick={() => open({ k: 'flows', tab: 'trades' })}>
            買賣紀錄
          </button>
        </span>
      ) : (
        m.autos.some((x) => x.value > 0) && (
          <span className="no-p">
            <button className="link soft" onClick={() => open({ k: 'counts' })}>
              填平均成本
            </button>
            ，就看得到每一檔買進至今賺賠多少
          </span>
        )
      )}
    </div>
  );
}

export default function Alloc() {
  const { m, open } = useApp();
  useLanding();
  if (!m.hasHoldings)
    return (
      <Blank
        title="先加入第一項資產"
        note="股票、ETF、基金、存款都可以。填股數或餘額，再設目標占比，就能看出偏離多少、該怎麼調。"
      >
        <button className="btn primary" onClick={() => open({ k: 'asset' })}>
          新增第一項資產
        </button>
        <button className="btn" onClick={() => open({ k: 'more', restore: true })}>
          還原備份
        </button>
      </Blank>
    );
  return (
    <>
      <h1 className="sr">配置</h1>
      <Wall />
      <div className="page">
        <LegacyNotice />
        <div className="split">
          <aside className="card side" aria-labelledby="plan-h">
            <div className="card-h">
              <h2 id="plan-h">試算怎麼調</h2>
              <div className="end">
                <button
                  className="icon sm"
                  onClick={() => open({ k: 'targets' })}
                  aria-label="設定目標占比"
                  title="設定目標占比"
                >
                  <SlidersHorizontal size="1rem" />
                </button>
              </div>
            </div>
            <PlanPanel fallback="rebalance" />
          </aside>
          <div className="stack">
            <Holdings />
            {m.canAuto.length > 0 && (
              <button className="tip" onClick={() => open({ k: 'auto' })}>
                <RefreshCw size="1.125rem" />
                <span className="grow">
                  {m.autos.length ? '還有 ' : ''}
                  {m.canAuto.length} 項可以自動更新市值
                  <small>股票、ETF、基金、比特幣每天自動抓價格，不用再自己填</small>
                </span>
                開啟
              </button>
            )}
            <Notes />
            <MixHistory />
          </div>
        </div>
      </div>
    </>
  );
}
