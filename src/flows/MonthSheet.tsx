import { useState } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { useApp } from '../ctx';
import { snapDate, snapsByMonth } from '../data/alloc';
import { IMPORTED, recordDay } from '../data/calc';
import { addMonths, dateOf, gap, mdOf, monthEnd, monthName, pct, pctSigned, wan } from '../data/format';
import { dayText } from '../data/quotes';
import { isAuto } from '../data/qty';
import { EMERGENCY } from '../data/types';
import { roughText } from '../data/todos';
import { Amt, Cat, Closed, Fact, Sheet, Zh, cx, tint, toast, tell } from '../ui/kit';
import { useMask } from '../ui/prefs';

interface Mover {
  key: string;
  name: string;
  category?: string;
  pct?: number;
  twd: number;
}
/** 誰在漲跌：每一檔影響多少錢，大的在前面。幾乎沒動的收成一行，才不會整排都是 0 */
function Movers({
  list,
  rest = 0,
  own,
}: {
  list: Mover[];
  rest?: number;
  /** 起點的總資產是自己填的（哪個月底） */ own?: string;
}) {
  const quiet = list.filter((p) => Math.abs(p.twd) < 500);
  const shown = quiet.length > 2 ? list.filter((p) => !quiet.includes(p)) : list;
  const still = list.length - shown.length;
  const priced = list.some((p) => p.pct !== undefined);
  return (
    <table className="data">
      <thead>
        <tr>
          <th scope="col">誰在漲跌</th>
          {priced && <th scope="col">價格漲跌</th>}
          <th scope="col">影響多少</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((p) => (
          <tr key={p.key}>
            <th scope="row">
              {p.category ? (
                <Cat name={p.category} plain>
                  {p.name}
                </Cat>
              ) : (
                <span className="cat plain">
                  <i />
                  {p.name}
                </span>
              )}
            </th>
            {priced && (
              <td className={p.pct === undefined ? 'mut' : tint(p.pct)}>
                {p.pct === undefined ? '—' : pctSigned(p.pct)}
              </td>
            )}
            <td>
              <Amt v={p.twd} signed tone tbl />
            </td>
          </tr>
        ))}
        {still > 0 && (
          <tr>
            <td className="mut" colSpan={3}>
              {shown.length ? `另外 ${still} 檔` : `${still} 檔都`}幾乎沒有變動
            </td>
          </tr>
        )}
        {Math.abs(rest) >= 1000 && (
          <tr>
            <th scope="row" className="mut">
              {own ? `對不上的：${own}是你自己填的總額` : '其他：股息、手續費、手動改的市值'}
            </th>
            {priced && <td />}
            <td>
              <Amt v={rest} signed tone tbl />
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** 最近一個交易日，每一檔漲跌多少 */
export function DaySheet({ onClose }: { onClose: () => void }) {
  const { a, m, open } = useApp();
  const list = (m.day?.parts ?? []).map((p): Mover => ({
    key: p.id,
    name: p.name,
    category: a.assets.find((x) => x.id === p.id)?.category,
    pct: p.pct,
    twd: p.twd,
  }));
  return (
    <Sheet
      title="最近一天"
      desc={
        m.day ? (
          <>
            最近的收盤價和前一個交易日比，不含匯率。
            <Closed text={m.dayClosed} />
            {m.day.idle.length > 0 && (
              <>
                。
                {gap(
                  m.day.idle
                    .slice(0, 3)
                    .map((x) => x.name)
                    .join('、')
                )}
                {m.day.idle.length > 3 && `等 ${m.day.idle.length} 檔`}休市或還沒有新價格，沒算進來
              </>
            )}
          </>
        ) : undefined
      }
      onClose={onClose}
      footer={
        <div className="end">
          <button className="btn" onClick={() => open({ k: 'month', month: m.cur })}>
            看這個月的
          </button>
        </div>
      }
    >
      {m.day ? (
        <>
          <dl className="facts">
            <Fact label="投資賺賠">
              <Amt v={m.day.change} signed tone />
              <span className={cx('sub', tint(m.day.pct))}>{pctSigned(m.day.pct)}</span>
            </Fact>
          </dl>
          <Movers list={list} />
        </>
      ) : (
        <p className="note">還沒有兩天以上的收盤價可以比。</p>
      )}
    </Sheet>
  );
}

type Split = { category: string; value: number }[];
const valueOf = (s: Split, c: string) => s.find((x) => x.category === c)?.value ?? 0;
/** 各類別有多少、比上個月差多少 */
function Categories({ here, there, now }: { here: Split; there?: Split; now: boolean }) {
  // 和配置頁同一個算法：緊急備用金不算進占比
  const sum = here.reduce((s, x) => s + (x.category === EMERGENCY ? 0 : x.value), 0);
  const cats = [...new Set([...here, ...(there ?? [])].filter((c) => c.value > 0).map((c) => c.category))].sort(
    (p, q) => valueOf(here, q) - valueOf(here, p)
  );
  return (
    <table className="data cats">
      <thead>
        <tr>
          <th scope="col">類別</th>
          <th scope="col">{now ? '現在' : '有多少'}</th>
          <th scope="col">占比</th>
          {there && <th scope="col">比上個月</th>}
        </tr>
      </thead>
      <tbody>
        {cats.map((c) => (
          <tr key={c}>
            <th scope="row">
              <Cat name={c} plain />
            </th>
            <td>
              <Amt v={valueOf(here, c)} tbl />
            </td>
            <td>
              {c === EMERGENCY ? (
                <span className="mut">不列入</span>
              ) : (
                pct(sum > 0 ? (valueOf(here, c) / sum) * 100 : 0)
              )}
            </td>
            {there && (
              <td data-l="比上個月">
                <Amt v={valueOf(here, c) - valueOf(there, c)} signed tbl />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 「甲基金 12/18，乙基金、丙基金 12/30」：同一天的寫在一起 */
const byDay = (l: { name: string; day: string }[]) =>
  [...new Set(l.map((x) => x.day))]
    .sort()
    .map((d) => {
      const names = l.filter((x) => x.day === d).map((x) => x.name);
      return `${names.join('、')}\u00a0${dayText(d)}`;
    })
    .join('，');

/** 某一個月的摘要：有多少、誰在漲跌、各類別差多少。要改才進到表單 */
export default function MonthSheet({ month, onClose }: { month: string; onClose: () => void }) {
  const { g, a, m, setA, act, open } = useApp();
  const mask = useMask();
  const [mo, setMo] = useState(month);
  const y = m.now.getFullYear();
  const at = m.series.findIndex((r) => r.month === mo);
  const row = at >= 0 ? m.series[at] : null;
  /** 這個月還沒過完 */
  const now = mo === m.cur && m.hasHoldings && (!row || !!row.live);
  const prev = at > 0 ? m.series[at - 1] : null;
  /* 前幾個月沒更新，漲跌是合在這個月算的：存提款也要把那幾個月的一起加進來，不然兜不起來 */
  const merged = row && row.cover > 1 ? `${row.cover} 個月合計` : undefined;
  const span = row
    ? m.series.slice(0, at + 1).filter((r) => r.month > addMonths(row.month, -Math.max(1, row.cover)))
    : [];
  const put = { in: span.reduce((s, r) => s + r.netIn, 0), out: span.reduce((s, r) => s + r.netOut, 0) };
  /** 這個月已經先記過一次的 */
  const early = now ? g.records.find((r) => r.month === mo) : undefined;
  const snaps = snapsByMonth(a.snapshots, g.records);
  const snap = snaps.get(mo);
  const last = snaps.get(addMonths(mo, -1));
  /** 上個月那份占比，要和上個月的月結是同一個總額，才能拿來比；不是同一天的，差的那些會被當成漲跌 */
  const base = m.series.find((r) => r.month === addMonths(mo, -1));
  const before = last && base && Math.abs(last.totalValue - base.totalAssets) > base.totalAssets * 0.01 ? null : last;
  // 還沒過完的看現在的，不看月中留的那一份
  const here: Split = now
    ? m.groups.map((x) => ({ category: x.category, value: x.twd }))
    : (snap?.categoryBreakdown ?? []);
  const months = [
    ...new Set([...m.series.map((r) => r.month), ...snaps.keys(), ...(m.hasHoldings ? [m.cur] : [])]),
  ].sort();
  const i = months.indexOf(mo);
  /** 換到前後一個月。到頭了就停在那裡，焦點不會跑掉 */
  const turn = (d: number) => {
    const next = i < 0 ? undefined : months[i + d];
    if (!next) return;
    setMo(next);
    const r = m.series.find((x) => x.month === next);
    tell(`${monthName(next, y)}${r ? `，總資產 ${mask(wan(r.totalAssets))}` : ''}`);
  };

  /* 每一檔：這個月用現在的價格算，結過的月份看當時留下來的 */
  const movers: Mover[] | null = now
    ? (m.moves?.parts ?? null)
    : row?.parts?.length
      ? row.parts.map((p) => {
          const x = a.assets.find((q) => q.id === p.id);
          return { key: p.id, name: p.name, category: x?.category, twd: p.twd };
        })
      : null;
  const gain = now ? m.month?.market : row?.gain;
  const rest = movers && gain != null ? gain - movers.reduce((s, p) => s + p.twd, 0) : 0;
  /** 類別占比是哪一天的。和月結的總資產差超過 1% 就要說，不然兩邊加不起來 */
  const apart = !now && row && snap && Math.abs(snap.totalValue - row.totalAssets) > row.totalAssets * 0.01;
  const day = row && !now ? recordDay(row) : '';
  const shown = now ? m.total : row ? row.totalAssets : (snap?.totalValue ?? null);
  const desc = now
    ? m.month && `從 ${mdOf(m.month.base.date)} 算起${m.month.base.est ? '。月底的價格還沒公布，先用暫估的' : ''}`
    : row?.rough?.length
      ? roughText(row.rough)
      : row?.est
        ? '月底的價格還沒公布完，先用暫估的，到齊會自動更新'
        : row?.auto
          ? '自動月結'
          : !row && snap && '還沒月結';
  /** 查不到月底那天的淨值、用別天代替的：要寫出來，不然以為是月底的。start＝這個月從哪天算起，end＝月底用哪天的 */
  const nearIn = (month: string) =>
    a.assets.flatMap((x) =>
      isAuto(x) && x.liveBase?.month === month && x.liveBase.near ? [{ name: x.name, day: x.liveBase.near }] : []
    );
  const start = now
    ? nearIn(addMonths(m.cur, -1))
    : (row?.parts ?? []).flatMap((p) => (p.from ? [{ name: p.name, day: p.from }] : []));
  const near = [
    { list: start, day: monthEnd(addMonths(mo, -1)) },
    { list: !now && row?.est ? nearIn(mo) : [], day: monthEnd(mo) },
  ].filter((x) => x.list.length > 0);
  /** 起點那個月底的總資產是他自己填的，不是用股數算的：每一檔加起來本來就會差一點 */
  const from = g.records.find((r) => r.month === prev?.month);
  const own = from && !from.fill && !from.auto && prev ? `${monthName(prev.month, y)}底` : undefined;
  const drop = () =>
    toast(
      `已刪除 ${monthName(mo, y)}的類別占比`,
      act(() => setA((x) => ({ snapshots: x.snapshots.filter((s) => s.monthKey !== snap?.monthKey) })))
    );

  return (
    <Sheet
      title={now ? '這個月到現在' : monthName(mo, y)}
      desc={desc || undefined}
      onClose={onClose}
      head={
        <>
          <button
            className="icon"
            aria-disabled={i <= 0}
            onClick={() => turn(-1)}
            aria-label="前一個月"
            title="前一個月"
          >
            <ChevronLeft size="1.25rem" />
          </button>
          <button
            className="icon"
            aria-disabled={i < 0 || i >= months.length - 1}
            onClick={() => turn(1)}
            aria-label="後一個月"
            title="後一個月"
          >
            <ChevronRight size="1.25rem" />
          </button>
        </>
      }
      footer={
        <div className="end">
          {now && (
            <button className="btn" onClick={() => open({ k: 'flows' })}>
              <ArrowLeftRight size="1rem" /> 記存提款
            </button>
          )}
          {!row?.est && (!now || early || m.canClose) && (
            <button className="btn primary" onClick={() => open({ k: 'record', month: mo })}>
              <Pencil size="1rem" /> {(row && !now) || early ? '改這個月' : '做月結'}
            </button>
          )}
        </div>
      }
    >
      {shown !== null && (
        <div>
          <div className="note">{now ? '現在的總資產' : `${mdOf(row ? dateOf(day) : snapDate(snap!))} 的總資產`}</div>
          <Mid text={mask(wan(shown))} />
        </div>
      )}
      {row && !now && (
        <dl className="facts">
          <Fact label={prev ? `比 ${monthName(prev.month, y)}底` : '第一筆'}>
            {prev ? <Amt v={row.change} signed /> : '—'}
          </Fact>
          <Fact label="投資賺賠" tone={row.rate === null ? 'mut' : undefined} more={merged}>
            {row.gain === null ? (
              row.stale ? (
                '沒更新'
              ) : (
                '—'
              )
            ) : (
              <>
                <Amt v={row.gain} signed tone />
                <span className={cx('sub', tint(row.rate))}>
                  {row.loose && '約 '}
                  {pctSigned(row.rate ?? 0)}
                </span>
              </>
            )}
          </Fact>
          <Fact label="存進來" more={merged}>
            {put.in ? <Amt v={put.in} /> : '0'}
          </Fact>
          <Fact label="拿出去" more={merged}>
            {put.out ? <Amt v={put.out} /> : '0'}
          </Fact>
          {Math.abs(row.fixed) >= 0.5 && (
            <Fact label="更正">
              <Amt v={row.fixed} signed />
            </Fact>
          )}
        </dl>
      )}
      {row?.loose && !now && (
        <p className="note">
          <Zh>這個月有大筆存提款，沒有記到當天的總資產，報酬是照天數估的。</Zh>
        </p>
      )}
      {row?.note && row.note !== IMPORTED && (
        <div>
          <div className="note">備註</div>
          <p>{row.note}</p>
        </div>
      )}
      {now && m.month && (
        <dl className="facts">
          <Fact label="投資賺賠">
            <Amt v={m.month.market} signed tone />
            <span className={cx('sub', tint(m.month.rate))}>
              {m.month.loose && '約 '}
              {pctSigned(m.month.rate)}
            </span>
          </Fact>
          <Fact label="存進來">{put.in >= 0.5 ? <Amt v={put.in} /> : '0'}</Fact>
          {put.out >= 0.5 && (
            <Fact label="拿出去">
              <Amt v={put.out} />
            </Fact>
          )}
          {Math.abs(m.month.fixed) >= 0.5 && (
            <Fact label="更正">
              <Amt v={m.month.fixed} signed />
            </Fact>
          )}
        </dl>
      )}
      {early && (
        <p className="note">
          {mdOf(dateOf(recordDay(early)))} 先記過一次{m.autos.length ? '，月底的價格到齊會自動更新' : ''}。
        </p>
      )}
      {near.map(({ list, day }) => (
        <p className="note" key={mdOf(day)}>
          <Zh>{`${list.length} 檔基金查不到 ${mdOf(day)} 的淨值，改用最接近的：${byDay(list)}。`}</Zh>
        </p>
      ))}
      {movers && <Movers list={movers} rest={rest} own={own} />}
      {now && !movers && m.autos.length > 0 && <p className="note">下個月起，這裡會列出每一檔讓你賺或賠多少。</p>}
      {(!now || !movers) && here.length > 0 && (
        <>
          <Categories here={here} there={before?.categoryBreakdown} now={now} />
          {!now && (
            <p className="note">
              {apart &&
                `各類別是 ${mdOf(snapDate(snap))} 記下來的，那天總共 ${mask(wan(snap.totalValue))}，和月結不是同一天。`}
              {before && '「比上個月」包含漲跌和買賣。'}
              <button className="link soft" onClick={drop}>
                刪掉這份占比
              </button>
            </p>
          )}
        </>
      )}
      {!now && !movers && !here.length && (
        <p className="note">
          <Zh>這個月沒有留下每一檔和各類別的數字，看不到是誰在漲跌。</Zh>
        </p>
      )}
    </Sheet>
  );
}
const Mid = ({ text }: { text: string }) => {
  const [n, unit] = text.split('\u00a0');
  return (
    <div className="mid">
      {n}
      {unit && <small>{unit}</small>}
    </div>
  );
};
