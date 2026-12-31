import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { useApp } from '../../ctx';
import { deviationLabel } from '../../data/alloc';
import { autoAdd, futureEvents, goalMonths, nextStop, priceAt, simBase } from '../../data/assume';
import { addMonths, axisWan, gap, mdOf, pct, wan } from '../../data/format';
import { EMERGENCY } from '../../data/types';
import { Amt, Cat, Ruler, Unit, catName, cx } from '../../ui/kit';
import { useMask } from '../../ui/prefs';

/** 現金與備用金：能撐多久 */
export function CashCard() {
  const { a, m, open } = useApp();
  if (!m.hasHoldings) return null;
  const safe = a.assets.find((x) => x.category === EMERGENCY);
  return (
    <section className="card a-cash" aria-labelledby="cash-h">
      <div className="card-h">
        <h2 id="cash-h">現金與備用金</h2>
        <div className="end">
          <button className="link soft" onClick={() => open({ k: 'update', cash: true })}>
            改餘額
          </button>
        </div>
      </div>
      <dl className="kv">
        <div>
          <dt>可動用現金</dt>
          <dd>
            <Amt v={m.totals.cash} />
            <span className="mut light">占 {pct(m.cashPct)}</span>
          </dd>
        </div>
        <div>
          <dt>緊急備用金</dt>
          <dd>
            {m.totals.emergency > 0 ? (
              <Amt v={m.totals.emergency} />
            ) : (
              <>
                <button
                  className="link soft"
                  onClick={() => open(safe ? { k: 'asset', id: safe.id } : { k: 'asset', category: EMERGENCY })}
                >
                  還沒記，加進來
                </button>
                <span className="only-p">還沒記</span>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>可以撐多久</dt>
          <dd>
            {m.runway === null ? (
              <>
                <button className="link soft" onClick={() => open({ k: 'goal', focus: 'exp' })}>
                  填每月生活費
                </button>
                <span className="only-p">—</span>
              </>
            ) : m.runway >= 1 ? (
              `${m.runway.toFixed(1)} 個月`
            ) : (
              '不到 1 個月'
            )}
          </dd>
        </div>
      </dl>
      {m.cashAt > 0 && <p className="note foot">餘額是 {mdOf(new Date(m.cashAt))} 確認的</p>}
    </section>
  );
}

/** 和目標差多少錢。用字說多了還是差，不用猜正負號 */
export const GapText = ({ v, bare }: { v: number; bare?: boolean }) =>
  Math.abs(v) < 500 ? (
    <span>剛好</span>
  ) : (
    <span className="nb">
      {v > 0 ? '多' : '差'} <Amt v={Math.abs(v)} tbl={!bare} bare={bare} />
    </span>
  );

/** 各類別現在和目標 */
export function AllocCard() {
  const { m, open, go } = useApp();
  if (!m.hasHoldings)
    return (
      <section className="card a-alloc">
        <div className="card-h">
          <h2>還沒有加入資產</h2>
        </div>
        <p className="note mb">把每一項加進來，總資產就會即時加總，也能看配置、試算怎麼調。</p>
        <button className="btn primary" onClick={() => open({ k: 'asset' })}>
          新增第一項資產
        </button>
      </section>
    );
  const list = m.groups.filter((x) => !x.emergency);
  const max = Math.max(...list.map((x) => Math.max(x.pct, x.target)), 1) * 1.08;
  return (
    <section className="card a-alloc" aria-labelledby="al-h">
      <div className="card-h">
        <h2 id="al-h">配置</h2>
        {m.hasTargets && m.fullTargets && (
          <>
            <span className="note hide-se">偏離 {pct(m.deviation)}</span>
            <span className={cx('tag', m.devLevel)}>{deviationLabel[m.devLevel]}</span>
          </>
        )}
        <div className="end">
          <button className="btn sm quiet" onClick={() => go('alloc', 'holdings')}>
            看每一項 <ArrowRight size="1rem" />
          </button>
        </div>
      </div>
      <ul className="alloc">
        {list.map((x) => (
          <li key={x.category}>
            <Cat name={x.category} />
            <Ruler
              pct={x.pct}
              target={x.target}
              max={max}
              category={x.category}
              label={`${gap(catName(x.category))}目前 ${pct(x.pct)}${m.hasTargets ? `，目標 ${pct(x.target, 0)}` : ''}`}
            />
            {/* 尺上已經唸過占比，這裡只唸差多少 */}
            <span className="now nb" aria-hidden="true">
              <b>{pct(x.pct)}</b>
            </span>
            {m.hasTargets && (
              <>
                <span className="aim nb mut" aria-hidden="true">
                  / {pct(x.target, 0)}
                </span>
                <span className="gap mut">
                  <GapText v={x.gapTwd} />
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {m.hasTargets && (
        <div className="legend mt">
          <span>
            <i /> 目前
          </span>
          <span>
            <i className="t" /> 目標
          </span>
          <span>
            <i className="h" /> 超過目標的部分
          </span>
        </div>
      )}
    </section>
  );
}

/** 下一站和最終目標。和「未來」頁同一組假設、同一個算法 */
export function GoalCard() {
  const { m, g, open, go } = useApp();
  const mask = useMask();
  const { assume, scenarioEvents, inflationPct } = g;
  const goal = m.goal && m.goal.left > 0 && m.total > 0 ? m.goal.value : 0;
  const stops = useMemo(() => {
    if (!goal) return [];
    const near = nextStop(m.total, goal);
    const list = near ? [near, goal] : [goal];
    const at = goalMonths(
      simBase(assume, m.total, m.inflow, futureEvents(scenarioEvents, m.cur)),
      list,
      assume.real ? priceAt(inflationPct) : undefined
    );
    return list.map((v, i) => ({ v, last: v === goal, at: at[i] }));
  }, [goal, m.total, m.inflow, m.cur, assume, scenarioEvents, inflationPct]);
  if (!m.hasHoldings) return null;
  const add = assume.add ?? autoAdd(m.inflow);
  return (
    <section className="card a-goal" aria-labelledby="goal-h">
      <div className="card-h">
        <h2 id="goal-h">資產目標</h2>
        {m.goal && (
          <div className="end">
            <button className="link soft" onClick={() => open({ k: 'goal' })}>
              改目標
            </button>
          </div>
        )}
      </div>
      {!m.goal && (
        <button className="btn" onClick={() => open({ k: 'goal' })}>
          設定資產目標
        </button>
      )}
      {m.goal && !goal && (
        <p>
          <b>
            <Unit>{mask(axisWan(m.goal.value))}</Unit>
          </b>
          {m.goal.left > 0 ? `，還差 ${mask(wan(m.goal.left))}。` : ' 已經達標。'}
          {m.goal.left <= 0 && (
            <button className="link soft" onClick={() => open({ k: 'goal' })}>
              換下一個目標
            </button>
          )}
        </p>
      )}
      {goal > 0 && (
        <div className="goals">
          {stops.map((s) => (
            <div key={s.v}>
              <div className="gt">
                <span className="mut">{s.last ? '最終目標' : '下一站'}</span>
                <b>
                  <Unit>{mask(axisWan(s.v))}</Unit>
                </b>
                <b className="r">{pct((m.total / s.v) * 100)}</b>
              </div>
              <div className="bar" role="img" aria-label={`達成 ${pct((m.total / s.v) * 100)}`}>
                <i style={{ width: `${Math.min(100, (m.total / s.v) * 100)}%` }} />
              </div>
              <p className="note">
                <span className="seg-t">還差 {mask(wan(s.v - m.total))}</span>
                <span className="seg-t">
                  {s.at !== null ? (
                    <>
                      {addMonths(m.cur, s.at).slice(0, 4)}
                      {'\u00a0'}年有一半機會超過 {mask(axisWan(s.v))}
                    </>
                  ) : (
                    `30 年後，超過 ${mask(axisWan(s.v))}的機會不到一半`
                  )}
                </span>
              </p>
            </div>
          ))}
          <p className="note">
            照年化報酬 {pct(assume.r, assume.r % 1 ? 1 : 0)}、
            {add === 0 ? '不再存錢來' : `每月${add > 0 ? '存' : '拿出'} ${mask(wan(Math.abs(add)))}`}估，
            <span className="nb">{assume.real ? '目標會跟著通膨墊高' : '沒有扣掉通膨'}</span>。
            <button className="link soft" onClick={() => go('future', 'assume')}>
              改假設
            </button>
          </p>
        </div>
      )}
    </section>
  );
}
