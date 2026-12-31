import { useEffect, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { useApp, useLanding } from '../ctx';
import { addMonths, axisWan, monthName, pct, twd, wan, wanParts } from '../data/format';
import type { PlanEvent } from '../data/types';
import { Amt, Deck, Later, Line, Seg, Unit, Zh, chanceText, useMobile, useNarrow } from '../ui/kit';
import { FanChart } from '../ui/charts';
import { Blank } from '../ui/mark';
import { useMask } from '../ui/prefs';
import Assumptions from './future/Assumptions';
import EventSheet from './future/EventSheet';
import Freedom from './future/Freedom';
import { useDraft, useSim, type Draft, type Sim } from './future/useSim';

/** 看不看得到某個東西 */
function useInView(what: string, first: boolean) {
  const [on, setOn] = useState(first);
  useEffect(() => {
    const el = document.querySelector(what);
    if (!el) return;
    // 頂列蓋住的那一段不算看得到
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { rootMargin: '-66px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [what]);
  return on;
}

/** 幾年後的年份；太久的不寫，免得看起來很篤定 */
const useYear = () => {
  const { m } = useApp();
  return (i: number | null) =>
    i === null ? '30 年以後' : i === 0 ? '現在' : `${addMonths(m.cur, i).slice(0, 4)}\u00a0年`;
};

function Wall({ draft, s }: { draft: ReturnType<typeof useDraft>; s: Sim }) {
  const { d, setYears } = draft;
  const { m, open } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const narrow = useNarrow();
  const yy = useYear();
  const { view, months, goal, near, reach, short } = s;
  const end = view.p50.length - 1;
  const span = months / 12;
  const at = (l: number[], i = end) => Math.max(0, l[i]);
  const big = wanParts(at(view.p50));
  const ym = (i: number) => monthName(addMonths(m.cur, i), 0);
  // 年份刻度放在每年一月；看兩年時再加季度
  const ticks = Array.from({ length: months + 1 }, (_, i) => ({ i, mo: addMonths(m.cur, i) }))
    .filter((t) => t.mo.endsWith('-01') || (span <= 2 && /-(04|07|10)$/.test(t.mo)))
    .map((t) => ({ i: t.i, label: t.mo.endsWith('-01') ? t.mo.slice(0, 4) : `${Number(t.mo.slice(5))} 月` }));
  const seen = goal > 0 && goal <= Math.max(...view.p90) * 1.6;
  const goalText = mask(axisWan(goal));
  const years = (
    <Seg
      label="看幾年"
      value={d.years}
      onChange={setYears}
      options={[2, 5, 10, 20, 30].map((v) => ({ v, label: `${v} 年` }))}
    />
  );
  /** 快一點、慢一點各是哪一年。30 年都看不到的，下面那句會說 */
  const range = ({ soon, mid, late }: NonNullable<Sim['reach']>) => {
    if (mid === 0 || soon === null || late === null) return undefined;
    return [soon, late].map((i) => addMonths(m.cur, i).slice(0, 4)).join('–');
  };
  /** 「1 億」那一行右邊的年份是什麼意思 */
  const footer = () => {
    if (!(goal > 0) || !reach) return '';
    if (reach.mid === 0) return `總資產已經超過 ${goalText}，可以換下一個目標了`;
    if (reach.soon === null) return `30 年後，總資產在 ${goalText}以上的機會還不到一成`;
    const year = (i: number) => `${addMonths(m.cur, i).slice(0, 4)}\u00a0年`;
    const mid = reach.mid === null ? `30 年後，在 ${goalText}以上的機會還不到一半。` : '';
    const once = reach.once
      ? `${year(reach.once.at)}會先到 ${mask(axisWan(reach.once.goal))}一次，付了大筆支出又掉下來。`
      : '';
    return `${once}${mid}${year(reach.soon)}起，有一成機會在 ${goalText}以上；要有九成把握，得等${reach.late === null ? ' 30\u00a0年以後' : `到 ${year(reach.late)}`}`;
  };
  return (
    <Deck
      label={`${span} 年後，一半機會超過`}
      value={mask(big.n)}
      unit={mask(big.n) === big.n ? big.unit : undefined}
      aria={mask('') ? '金額已隱藏' : twd(at(view.p50))}
      sub={
        <>
          <span>
            以年化報酬 {pct(d.r, d.r % 1 ? 1 : 0)} 估，
            <span className="nb">{d.real ? '換算成今天的購買力' : '還沒扣掉通膨'}</span>
          </span>
          {draft.changed && (
            <span className="nb">
              假設改過，已經存好{' '}
              <button className="link soft" onClick={draft.reset}>
                改回去
              </button>
            </span>
          )}
        </>
      }
      lines={
        <>
          <Line label="運氣差時" more="一成比這更少">
            {view.p10[end] < 0 ? '會用完' : <Amt v={at(view.p10)} />}
          </Line>
          <Line label="運氣好時" more="一成比這更多">
            <Amt v={at(view.p90)} />
          </Line>
          {goal > 0 ? (
            <>
              {near && reach && (
                <Line label={`一半機會到 ${mask(axisWan(near))}`}>
                  <Unit>{yy(reach.near)}</Unit>
                </Line>
              )}
              <Line label={`一半機會到 ${goalText}`} onOpen={() => open({ k: 'goal' })} more={reach && range(reach)}>
                {!reach ? '…' : reach.mid === 0 ? '已經有了' : <Unit>{yy(reach.mid)}</Unit>}
              </Line>
              {!near && <Line label={`${span} 年後有 ${goalText}`}>{chanceText(s.chance)}</Line>}
            </>
          ) : (
            <Line label="資產目標" onOpen={() => open({ k: 'goal' })} more="去設定">
              —
            </Line>
          )}
        </>
      }
      foot={
        footer() && (
          <span>
            <Zh>{footer()}</Zh>
          </span>
        )
      }
    >
      {short && (
        <p className="alert">
          有 {chanceText(short.chance)} 的機會，錢會不夠付：多半在 {ym(short.month)}前後，約差 {mask(wan(short.gap))}
          。可以把支出往後延、分幾次，或多存一點。
        </p>
      )}
      {mobile && <div className="segwrap mb">{years}</div>}
      <FanChart
        {...view}
        height={mobile ? 220 : (narrow ? 296 : 312) - (short ? 58 : 0)}
        goal={goal > 0 ? () => goal : null}
        events={s.events.filter((e) => e.month <= months)}
        ticks={ticks}
        aside={mobile ? undefined : years}
        axis={axisWan}
        veil={!!mask('')}
        tip={mask(wan(at(view.p50)))}
        summary={`${span} 年試算：現在 ${mask(wan(m.total))}，${span} 年後一半機會超過 ${mask(wan(at(view.p50)))}。左右鍵看每個月`}
        readout={(i) => (
          <>
            <span>{i === 0 ? '現在' : ym(i)}</span>
            <b>
              <Amt v={at(view.p50, i)} />
            </b>
            {i > 0 && (
              <span>
                八成機會落在 {mask(wan(at(view.p10, i)))}到 {mask(wan(at(view.p90, i)))}
              </span>
            )}
          </>
        )}
      />
      <div className="legend mt-s">
        <span>
          <i className="own" /> 一半機會超過
        </span>
        <span>
          <i className="f5" /> 一半機會落在這
        </span>
        <span>
          <i className="f8" /> 八成機會落在這
        </span>
        {seen && (
          <span>
            <i className="ln dash" /> 目標{d.real && '（今天的物價）'}
          </span>
        )}
        {goal > 0 && !seen && <span>目標 {goalText}在圖的上方</span>}
      </div>
    </Deck>
  );
}

/** 拉滑桿時大數字已經捲到上面去了：把結果和「改回去」固定在頂端。浮在上面，下面的東西不會跟著跳 */
function Echo({ s, draft }: { s: Sim; draft: ReturnType<typeof useDraft> }) {
  const mask = useMask();
  const yy = useYear();
  const { view, months, goal, reach, short } = s;
  return (
    <div className="echo">
      <span aria-hidden="true">
        {months / 12} 年後一半機會超過 <b>{mask(wan(Math.max(0, view.p50[view.p50.length - 1])))}</b>
      </span>
      {short ? (
        <span className="bad" aria-hidden="true">
          {chanceText(short.chance)} 機會不夠付
        </span>
      ) : (
        reach && (
          <span aria-hidden="true">
            到 {mask(axisWan(goal))}：<b>{reach.mid === 0 ? '已經有了' : yy(reach.mid)}</b>
          </span>
        )
      )}
      {draft.changed && (
        <span className="end">
          <button className="link soft" onClick={draft.reset}>
            改回去
          </button>
        </span>
      )}
    </div>
  );
}

function Events({ d }: { d: Draft }) {
  const { g, m } = useApp();
  const [ev, setEv] = useState<PlanEvent | 'new' | null>(null);
  return (
    <section className="card" aria-labelledby="ev-h">
      <div className="card-h">
        <h2 id="ev-h">未來的大筆收支</h2>
        <div className="end">
          <button className="btn sm" onClick={() => setEv('new')}>
            <Plus size="1rem" /> 加入
          </button>
        </div>
      </div>
      {g.scenarioEvents.length === 0 ? (
        <p className="note">
          <Zh>例如交屋款、裝潢、貸款撥款。加進來，上面的圖就會跟著算。</Zh>
        </p>
      ) : (
        <div className="menu">
          {g.scenarioEvents.map((e) => (
            <button key={e.id} onClick={() => setEv(e)}>
              <span className="grow">
                <b>{e.label || (e.amount < 0 ? '支出' : '收入')}</b>
                <small>
                  {e.at.slice(0, 4)} 年 {Number(e.at.slice(5))} 月{e.at <= m.cur ? '（已過，不計入）' : ''}
                </small>
              </span>
              <b>
                <Amt v={e.amount} signed />
              </b>
              <ChevronRight size="1rem" />
            </button>
          ))}
        </div>
      )}
      {ev && <EventSheet old={ev === 'new' ? undefined : ev} d={d} onClose={() => setEv(null)} />}
    </section>
  );
}

function Page() {
  useLanding();
  const mask = useMask();
  const draft = useDraft();
  const s = useSim(draft.d);
  // 看的是大數字，不是整面牆：手機上圖還在畫面裡的時候，大數字早就捲走了
  const wall = useInView('.big', true);
  const sliders = useInView('.assume', false);
  const mid = s.view.p50[s.view.p50.length - 1];
  return (
    <>
      <h1 className="sr">未來</h1>
      <Wall draft={draft} s={s} />
      <div className="page">
        <div className="split">
          <Assumptions {...draft} />
          <div className="stack">
            <Events d={draft.d} />
            <Freedom far={s.far} price={s.price} inflation={draft.d.inflation} />
            <p className="note out">
              <Zh>
                用一千種隨機的漲跌順序試算。「有一半機會」是一千次裡有一半，不是保證；這是依假設推估，不是預測，也不是投資建議。
              </Zh>
            </p>
          </div>
        </div>
      </div>
      {!wall && sliders && <Echo s={s} draft={draft} />}
      <Later text={draft.changed ? `${s.months / 12} 年後一半機會超過 ${mask(wan(Math.max(0, mid)))}` : ''} />
    </>
  );
}

export default function Future() {
  const { m, open } = useApp();
  if (m.total > 0) return <Page />;
  return (
    <Blank title="先有資產才能試算未來" note="加入資產或做一次月結後，這裡會估算幾年後可能有多少、多久能財務自由。">
      <button className="btn primary" onClick={() => open({ k: 'asset' })}>
        新增第一項資產
      </button>
    </Blank>
  );
}
