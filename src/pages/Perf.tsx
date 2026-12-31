import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useLanding } from '../ctx';
import { benchReturn, loadBench, type Bench } from '../data/bench';
import { IMPORTED, yearsBack, type SeriesRow } from '../data/calc';
import {
  axisMonth,
  axisWan,
  endName,
  gap,
  monthName,
  pct,
  pctSigned,
  remain,
  wan,
  wanSigned,
  ymdOf,
} from '../data/format';
import { Amt, Deck, Line, Seg, Unit, Zh, cx, useMobile, useNarrow } from '../ui/kit';
import { TrendChart, type Extra, type Pt } from '../ui/charts';
import { Blank } from '../ui/mark';
import { useMask } from '../ui/prefs';
import LegacyNotice from '../flows/LegacyNotice';
import ByAsset from './perf/ByAsset';
import Heat from './perf/Heat';
import Records from './perf/Records';
import Years from './perf/Years';

type Metric = 'cum' | 'source' | 'drop';
const DASH = [undefined, '7 5'];
const toneOf = (v: number) => (v >= 0 ? 'up' : 'down');

/** 大盤的走勢，拿來比。下載失敗就不比 */
function useBench(since: string | undefined, demo: boolean) {
  const [bench, setBench] = useState<Bench[]>([]);
  useEffect(() => {
    if (demo || !since) return;
    let live = true;
    void loadBench(since).then((l) => live && setBench(l));
    return () => {
      live = false;
    };
  }, [since, demo]);
  return { bench, mate: bench.find((b) => b.key === '0050') ?? bench[0] };
}

/** 到每個月為止一共存進來多少（含開始記錄時就有的）、更正過多少。
    沒更新的月份，存提款等有更新時一起算，才不會多出假的虧損 */
const paidIn = (all: SeriesRow[]) => {
  let [put, fix, wait, mend] = [all[0]?.totalAssets ?? 0, 0, 0, 0];
  return all.map((r, i) => {
    if (i) [wait, mend] = [wait + r.netFlow, mend + r.fixed];
    if (!r.stale) [put, fix, wait, mend] = [put + wait, fix + mend, 0, 0];
    return { put, fix };
  });
};

/** 看多長：今年、近一年、近兩年、全部 */
type Range = 'ytd' | 12 | 24 | 0;

function Chart({ bench }: { bench: Bench[] }) {
  const { m, open, spot } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const narrow = useNarrow();
  const top = useRef<HTMLDivElement>(null);
  // 手機上圖在重點的下面：從總覽點「今年以來」過來，直接捲到那張圖，才看得到剛剛點的那個數字
  useEffect(() => {
    if ((spot === 'ytd' || spot === 'drop') && matchMedia('(max-width: 53.75em)').matches)
      top.current?.scrollIntoView({ block: 'start' });
  }, [spot]);
  // 從總覽「離最高點」「今年以來」點過來的，直接看那一張
  const [metric, setMetric] = useState<Metric>(spot === 'drop' ? 'drop' : 'cum');
  const [range, setRange] = useState<Range>(spot === 'ytd' ? 'ytd' : 0);
  const y = m.now.getFullYear();
  const all = m.series;
  const end = all[all.length - 1];
  /* 起點和上面寫的「近一年」「今年」是同一天，數字才會一樣 */
  const ytd = m.years.find((r) => r.year === String(y))?.startDay;
  const start =
    range === 'ytd' ? (all.find((r) => r.day === ytd) ?? all[0]) : range ? yearsBack(all, range / 12) : all[0];
  const first = all.indexOf(start);
  const contrib = useMemo(() => paidIn(all), [all]);
  /** 投資賺賠：總資產扣掉存進來的本金和更正 */
  const made = (i: number) => all[i].totalAssets - contrib[i].put - contrib[i].fix;
  const rows = all.slice(first);
  const base = 1 + start.cumRate / 100;
  const val = (r: SeriesRow) =>
    metric === 'cum' ? ((1 + r.cumRate / 100) / base - 1) * 100 : metric === 'drop' ? r.drawdown : r.totalAssets;
  const pts: Pt[] = rows.map((r) => ({
    key: r.month,
    v: val(r),
    live: r.live,
    stale: r.stale,
    mark: metric === 'source' && !!r.note && r.note !== IMPORTED,
  }));
  const extra: Extra[] =
    metric !== 'cum'
      ? []
      : bench.map((b, k) => ({
          name: b.name,
          dash: DASH[k],
          points: rows.map((r) => (r === start ? 0 : benchReturn(b, start.day, r.day))),
        }));
  const fall = mask(wan((m.total - m.reserve) * 0.3));
  const HELP: Record<Metric, string> = {
    cum: '不算存提款，只看投資本身賺多少。',
    source: '下面那段是你存進來的本金（含開始記錄時就有的），上面那段是投資賺的。',
    drop: `每個月底離最高點差多少，不算存提款；月中跌得更深的看不出來。現在如果跌 30%，約少 ${fall}。`,
  };
  /** 跨年的那一段，頭尾都寫年份 */
  const day = (d: string) => ymdOf(d, start.day.startsWith(String(y)) ? y : 0);
  const till = (r: SeriesRow) => (r.live ? '今天' : day(r.day));
  const label = (r: SeriesRow) =>
    metric === 'cum'
      ? r === start
        ? `從 ${day(start.day)} 算起`
        : `${day(start.day)} 到${r.live ? '今天' : ` ${day(r.day)}`}`
      : r.live
        ? '現在'
        : `${monthName(r.month, y)}底`;
  /** 到這一天為止有大筆存提款、不知道當天的總資產：算出來的是約略值 */
  const about = (r: SeriesRow) =>
    (metric === 'drop' ? r.dropLoose : all.some((x) => x.loose && x.day <= r.day && x.day > start.day)) ? '約 ' : '';
  const text = (r: SeriesRow) =>
    metric === 'source'
      ? mask(wan(r.totalAssets))
      : about(r) + (metric === 'drop' ? pct(r.drawdown) : pctSigned(val(r)));
  const readout = (i: number) => {
    const r = rows[i];
    const { fix } = contrib[first + i];
    const gain = made(first + i);
    return (
      <>
        <span>{label(r)}</span>
        <b className={cx(metric === 'drop' && r.drawdown < -0.05 && 'down')}>
          {metric === 'source' ? (
            <Amt v={r.totalAssets} />
          ) : metric === 'drop' && r.drawdown >= -0.05 ? (
            '就在高點'
          ) : (
            text(r)
          )}
        </b>
        {metric === 'source' && (
          <span>
            本金 {mask(wan(remain(r.totalAssets, gain, fix)))}
            {Math.abs(fix) >= 500 && `、更正 ${mask(wanSigned(fix))}`}、賺賠 {mask(wanSigned(gain))}
          </span>
        )}
        {metric === 'cum' && r !== start && (
          <span className="nb">
            {gain >= made(first) ? '賺' : '賠'} {mask(wan(Math.abs(gain - made(first))))}
          </span>
        )}
        {r.stale && <span>那個月沒更新</span>}
        {r.est && <span>價格還沒定案，暫估的</span>}
        {r.note && r.note !== IMPORTED && <span>{r.note}</span>}
      </>
    );
  };
  const NAME: Record<Metric, string> = { cum: '累積報酬', source: '錢從哪來', drop: '離最高點' };
  /** 唸給螢幕閱讀器聽的 */
  const WHAT: Record<Metric, string> = { cum: '累積報酬', source: '本金和賺賠', drop: '離最高點多少' };
  return (
    <>
      <div className="bar-h" ref={top}>
        <div className="segwrap">
          <Seg<Metric>
            tabs
            label="看什麼"
            value={metric}
            onChange={setMetric}
            options={(['cum', 'source', 'drop'] as const).map((v) => ({ v, label: NAME[v] }))}
          />
        </div>
        {all.length > 2 && (
          <div className="end">
            <Seg<Range>
              label="期間"
              value={range}
              onChange={setRange}
              options={[
                { v: 'ytd', label: '今年' },
                ...(all.length > 12 ? [{ v: 12 as const, label: '1 年' }] : []),
                ...(all.length > 24 ? [{ v: 24 as const, label: '2 年' }] : []),
                { v: 0, label: '全部' },
              ]}
            />
          </div>
        )}
      </div>
      <TrendChart
        key={metric}
        points={pts}
        kind={metric === 'drop' ? 'drop' : 'line'}
        zero
        under={
          metric === 'source'
            ? { points: contrib.slice(first).map((x) => x.put + x.fix), name: '存進來的本金' }
            : undefined
        }
        extra={extra}
        color={metric === 'drop' ? 'var(--down)' : undefined}
        low={metric === 'drop' ? (v) => pct(v) : undefined}
        height={mobile ? 220 : narrow ? 244 : 260}
        tick={axisMonth}
        prefer={(k) => k.endsWith('-01')}
        axis={(v) => (metric === 'source' ? axisWan(v) : `${v < 0 ? '−' : ''}${Number(Math.abs(v).toFixed(1))}%`)}
        veil={metric === 'source' && !!mask('')}
        summary={`${WHAT[metric]}的走勢，${day(start.day)} 到${till(end)} ${text(end)}。左右鍵看每個月，Enter 看明細`}
        spoken={(i) =>
          extra
            .filter((x) => x.points[i] !== null)
            .map((x) => `${x.name} ${pctSigned(x.points[i] as number)}`)
            .join('，')
        }
        onPick={(i) => open({ k: 'month', month: rows[i].month })}
        readout={readout}
        foot={(i) => (
          <>
            {extra.length > 0 && (
              <span>
                <i className="own" /> 我的投資
              </span>
            )}
            {extra.map((x) => (
              <span key={x.name}>
                <i className={cx('ln', x.dash && 'dash')} /> {x.name}
                {x.points[i] !== null && <b>{pctSigned(x.points[i] as number)}</b>}
              </span>
            ))}
            {pts.some((p) => p.mark) && (
              <span>
                <i className="ring" /> 有寫備註
              </span>
            )}
            <span>
              <Zh>
                {HELP[metric] +
                  (extra.length > 0 ? `${gap(extra.map((x) => x.name).join('、'))}都含息，美股換成台幣。` : '')}
              </Zh>
            </span>
          </>
        )}
      />
    </>
  );
}

function Wall({ bench, mate }: { bench: Bench[]; mate?: Bench }) {
  const { m, open } = useApp();
  const y = m.now.getFullYear();
  const s = m.stats;
  const first = m.series[0];
  const end = m.series[m.series.length - 1];
  const lead = s ? (s.long ? s.annTwr : s.cumTwr) : 0;
  // 和自己同一段期間的 0050
  const rival = (from: string) => (mate ? benchReturn(mate, from, end.day) : null);
  const versus = (from: string) => {
    const v = rival(from);
    return v === null || !mate ? undefined : `${mate.name} ${pctSigned(v)}`;
  };
  const near = s && rival(s.recentFrom.day);
  // 用畫面上寫的那兩個數字相減，才不會差 0.1
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const lag = s && near !== null ? tenth(s.recent) - tenth(near) : null;
  const year = !!s?.recentYear && s.recentFrom.month !== first.month;
  const mask = useMask();
  const stray = m.strays[m.strays.length - 1];
  /** 看不出單月賺賠的有幾個月 */
  const skipped = s ? m.series.filter((r) => !r.live).length - 1 - s.sampled : 0;
  return (
    <Deck
      label={
        <>
          {s?.long ? '年化報酬' : '累積報酬'}
          {s && (
            <span className="mut">
              {s.loose ? '約略，' : ''}
              {s.long ? '平均一年賺這麼多，' : ''}不算存提款
            </span>
          )}
        </>
      }
      value={s ? `${lead > 0.05 ? '+' : lead < -0.05 ? '−' : ''}${Math.abs(lead).toFixed(1)}` : '—'}
      unit={s ? '%' : undefined}
      sub={
        !s ? (
          '有兩個月以上的月結就算得出來'
        ) : lag !== null && mate && Math.abs(lag) >= 0.1 ? (
          <span className="versus">
            {s.recentYear ? '近一年' : '同期'}比 {mate.name} {s.recentLoose && '約'}
            {lag < 0 ? '少' : '多'}{' '}
            <b>
              <Unit>{`${Math.abs(lag).toFixed(1)} 個百分點`}</Unit>
            </b>
          </span>
        ) : (
          <span>{`從 ${monthName(first.month, y)}底到今天`}</span>
        )
      }
      lines={
        s && (
          <>
            <Line
              label={s.recentYear ? '近一年' : '開始記錄以來'}
              tone={toneOf(s.recent)}
              more={versus(s.recentFrom.day)}
            >
              {s.recentLoose && '約 '}
              {pctSigned(s.recent)}
            </Line>
            {year ? (
              <Line label={`全部 ${s.months} 個月`} tone={toneOf(s.cumTwr)} more={versus(first.day)}>
                {s.loose && '約 '}
                {pctSigned(s.cumTwr)}
              </Line>
            ) : (
              <Line
                label="離最高點"
                tone={s.drawdown >= -0.05 ? undefined : 'down'}
                more={s.drawdown >= -0.05 ? undefined : `高點 ${endName(s.peakMonth, y)}`}
              >
                {s.drawdown >= -0.05 ? '就在高點' : `${s.dropLoose ? '約 ' : ''}${pctSigned(s.drawdown)}`}
              </Line>
            )}
            <Line
              label="跌最深的一次"
              tone={s.maxDrawdown < -0.05 ? 'down' : undefined}
              more={s.maxDrawdown < -0.05 ? (s.bottomNow ? '現在' : endName(s.bottomMonth, y)) : undefined}
              onOpen={s.maxDrawdown < -0.05 ? () => open({ k: 'month', month: s.bottomMonth }) : undefined}
            >
              {s.maxLoose && s.maxDrawdown < -0.05 && '約 '}
              {pct(s.maxDrawdown)}
            </Line>
            <Line label="賺錢的月份" more={s.sampled ? `${s.sampled} 個月裡 ${s.wins} 個` : undefined}>
              {s.sampled ? pct(s.winRate, 0) : '—'}
            </Line>
          </>
        )
      }
      foot={
        s &&
        (stray ? (
          // 比平常那句重要：上面每一個報酬都會受影響
          <>
            <span>
              <Zh>{`${monthName(stray.month, y)}有 ${mask(wan(stray.twd))}沒記是哪來的，報酬算高了`}</Zh>
            </span>
            <button className="link soft" onClick={() => open({ k: 'record', month: stray.month })}>
              去改 {monthName(stray.month, y)}
            </button>
          </>
        ) : (
          <span>
            <Zh>
              {[
                year && `近一年從 ${ymdOf(s.recentFrom.day, y)} 起`,
                s.sampled > 0 && skipped > 0 && `另外 ${skipped} 個月看不出單月賺賠，沒算進來`,
                s.loose && '寫「約」的，中間有大筆存提款',
              ]
                .filter(Boolean)
                .join('；')}
            </Zh>
          </span>
        ))
      }
    >
      <Chart bench={bench} />
    </Deck>
  );
}

export default function Perf() {
  const { m, open, demo } = useApp();
  useLanding();
  const { bench, mate } = useBench(m.series[0]?.day, demo);
  if (!m.series.length)
    return (
      <Blank
        title="還沒有月結紀錄"
        note={
          m.autos.length
            ? '月底的價格到齊，就會自動記一筆，下個月初就看得到報酬和走勢。之前的月份想補也可以。'
            : '加入股票、ETF 或基金之後，每個月底會自動記一筆。也可以自己記：填總資產和存提款，就會算出報酬和走勢。'
        }
      >
        <button className="btn primary" onClick={() => open({ k: 'record' })}>
          {m.autos.length ? '補記以前的月份' : '做第一次月結'}
        </button>
        <button className="btn" onClick={() => open({ k: 'more', restore: true })}>
          還原備份
        </button>
      </Blank>
    );
  return (
    <>
      <h1 className="sr">績效</h1>
      <Wall bench={bench} mate={mate} />
      <div className="page">
        <LegacyNotice />
        <Years mate={mate} />
        <Heat />
        <ByAsset />
        <Records />
      </div>
    </>
  );
}
