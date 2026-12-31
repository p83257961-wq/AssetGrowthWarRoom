import { Fragment, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Lock,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp } from '../../ctx';
import { toTwd, type CategoryGroup, type HoldingRow } from '../../data/alloc';
import { isCashLike } from '../../data/close';
import { ledger, recentTrades } from '../../data/edit';
import { addMonths, ago, digits, gap, int, pct, pctSigned, secret } from '../../data/format';
import { ASK, needOf } from '../../data/money';
import { isAuto } from '../../data/qty';
import { dayText, priceText, sharesText } from '../../data/quotes';
import { stuckText } from '../../data/todos';
import { unitOf } from '../../data/ticker';
import { EMERGENCY, type Asset } from '../../data/types';
import { Amt, Cat, CellInput, Ruler, catName, cx, tell, tint, toast, useMobile } from '../../ui/kit';
import { useMask, usePrefs } from '../../ui/prefs';
import { briefOf } from '../../flows/MoneyQuestion';
import { GapText } from '../home/Cards';

type Sort = 'manual' | 'value' | 'gap';
/** 占比最多一位小數，整數就不寫 */
const goalText = (n: number) => pct(n, n % 1 ? 1 : 0);

/** 直接在表格裡改數字 */
function useCells() {
  const { a, g, m, setA, act, edit, open } = useApp();
  /** 現金變動大時要問錢從哪來，交給「記一筆」的視窗處理；小的直接用最可能的答案，寫在通知裡 */
  const setValue = (x: Asset, value: number) => {
    const d = toTwd({ ...x, value }, m.fx) - toTwd(x, m.fx);
    const tracked = isCashLike(x) && (g.records.length > 0 || a.snapshots.length > 0);
    if (tracked && Math.abs(d) >= ASK) return open({ k: 'update', draft: { [x.id]: String(value) }, focus: x.id });
    const net = { cash: d, trade: 0, other: 0 };
    const q = tracked ? needOf(a.assets, net, m.fx, [x.id], undefined, recentTrades(g, x.id)) : null;
    const why = q ? `，${briefOf(q, q.first, a.assets)}` : '';
    toast(
      `${gap(x.name)}改成 ${secret(digits(value, 2))}${why}`,
      edit((b) => ledger(b, [{ id: x.id, to: value }], '更新餘額', q ? { net: q.net, src: q.first } : undefined))
    );
  };
  const setTarget = (x: Asset, n: number) =>
    toast(
      `${gap(x.name)}的目標改成 ${goalText(n)}`,
      act(() =>
        setA((s) => ({
          assets: s.assets.map((y) => {
            if (y.id !== x.id) return y;
            const { noTarget: _, ...rest } = y;
            return { ...rest, targetPercent: Math.min(100, n) };
          }),
        }))
      )
    );
  return { setValue, setTarget };
}

interface RowProps {
  r: HoldingRow;
  max: number;
  /** 上個月，有上個月底的價格才多一欄「這個月」 */
  last: string;
  mtd: boolean;
  /** 有填平均成本的，才多一欄「買進至今」 */
  ever: boolean;
}
/** 買進至今賺賠多少台幣：價格差照現在的匯率換，不含股息和匯率本身的漲跌。沒填平均成本的是 null */
export const madeOf = ({ asset: x, twd }: HoldingRow): number | null =>
  isAuto(x) && x.livePx && x.liveAvg && x.value > 0 ? twd * (1 - x.liveAvg / x.livePx) : null;
/** 一列要寫的字，桌機和手機共用 */
function useRowText({ r, max, last }: RowProps) {
  const { m } = useApp();
  const mask = useMask();
  const x = r.asset;
  const em = x.category === EMERGENCY;
  const auto = isAuto(x);
  const stale = m.stale.some((q) => q.id === x.id);
  const held = auto && !!x.livePx && x.value > 0;
  const day = held && !stale && x.livePrev ? ((x.livePx as number) / x.livePrev - 1) * 100 : null;
  // 查不到月底那天的淨值、是從月中算起的：不能寫成這個月漲跌多少
  const month =
    held && x.liveBase?.month === last && !x.liveBase.near ? ((x.livePx as number) / x.liveBase.px - 1) * 100 : null;
  const ever = held && x.liveAvg ? ((x.livePx as number) / x.liveAvg - 1) * 100 : null;
  const made = madeOf(r) ?? 0;
  const aim = x.noTarget ? '未定' : goalText(x.targetPercent);
  const over = r.overCap ? `，超過上限 ${pct(x.cap as number, 0)}` : '';
  const limit = x.cap !== undefined && !over ? `，上限 ${pct(x.cap, 0)}` : '';
  return {
    em,
    auto,
    month,
    ever,
    made,
    aim,
    // 一列只有一個有顏色的百分比，才看得出重點；這個用灰字
    day: day === null ? null : <small className="nb mut">{pctSigned(day)}</small>,
    lock: (x.hold || x.sellLimit !== undefined || x.noBuy) && (
      <Lock size=".8125rem" role="img" aria-label={x.hold ? '完全不動' : '有調整限制'} />
    ),
    ruler: em ? null : (
      <Ruler
        pct={r.pct}
        target={x.targetPercent}
        cap={x.cap}
        max={max}
        category={x.category}
        label={`目前 ${pct(r.pct)}，目標${x.noTarget ? '還沒決定' : ` ${aim}`}${limit}${over}`}
      />
    ),
    /** 市值怎麼算出來的，直接寫出來 */
    how:
      auto && x.livePx
        ? `${x.liveEst ? '約 ' : ''}${mask(sharesText(x.liveQty as number))}\u00a0${unitOf(x)} × ${priceText(x.livePx)}`
        : '',
    dca: auto && x.liveDca ? `每月 ${x.liveDca.day} 號買 ${mask(`${int(x.liveDca.amount)} 元`)}` : '',
    late: stale ? <span className="care">價格停在 {dayText(x.liveDay as string)}</span> : null,
  };
}

function PhoneRow(p: RowProps) {
  const { m, open } = useApp();
  const t = useRowText(p);
  const { r } = p;
  const x = r.asset;
  return (
    <button className="row item" onClick={() => open({ k: 'asset', id: x.id })}>
      <span className="nm">
        <b>{x.name || '未命名'}</b> {t.day} {t.lock}
      </span>
      <span className="r">
        <b>
          <Amt v={r.twd} tbl />
        </b>
      </span>
      {t.ruler && (
        <>
          {t.ruler}
          {/* 左邊那把尺已經唸過了 */}
          <span className={cx('note r nb', r.overCap && 'care')} aria-hidden="true">
            {pct(r.pct)}
            {m.hasTargets && ` / ${t.aim}`}
          </span>
        </>
      )}
      {(t.late || t.dca || r.overCap || t.ever !== null) && (
        <span className="note under">
          {[
            t.late,
            t.ever !== null && (
              <>
                買進至今 <Amt v={t.made} signed tone />
                <span className={tint(t.ever)}>（{pctSigned(t.ever)}）</span>
              </>
            ),
            t.dca,
            r.overCap && <span className="care">超過上限 {pct(x.cap as number, 0)}</span>,
          ]
            .filter(Boolean)
            .map((v, i) => (
              <Fragment key={i}>
                {i > 0 && '，'}
                {v}
              </Fragment>
            ))}
        </span>
      )}
    </button>
  );
}

function DeskRow(p: RowProps) {
  const { m, open } = useApp();
  const { privacy } = usePrefs();
  const { setValue, setTarget } = useCells();
  const t = useRowText(p);
  const { r, mtd, ever } = p;
  const x = r.asset;
  const edit = () => open({ k: 'asset', id: x.id });
  return (
    // 整列都可以點開；要直接改的格子和按鈕除外
    <div
      className="row item tap"
      role="row"
      onClick={(e) => !(e.target as Element).closest('button, input') && !getSelection()?.toString() && edit()}
    >
      <span className="nm" role="rowheader">
        <button onClick={edit} title={x.name}>
          {x.name || '未命名'}
        </button>
        {t.day}
        {t.lock}
        {(t.late || t.how) && <small className="how">{t.late ?? t.how}</small>}
        {t.dca && <small className="how">{t.dca}</small>}
      </span>
      <span role="cell">
        {privacy ? (
          <span className="r mut blk">•••••</span>
        ) : t.auto ? (
          // 市值是算出來的，要改的是股數；名稱和右邊箭頭都能打開，這裡不再多停一站
          <button className="calc" tabIndex={-1} onClick={edit} title={t.how}>
            <span className="sr">{x.name} 市值</span> {x.currency === 'USD' && <span>US$</span>}{' '}
            {digits(x.value, x.value < 1000 ? 2 : 0)}
            <span className="sr">，自動更新</span>
          </button>
        ) : (
          <CellInput
            label={`${x.name} 市值｜value`}
            format={x.currency === 'USD' ? 'US$' : ''}
            base={x.value}
            value={digits(x.value, 2)}
            onCommit={(n) => setValue(x, n)}
          />
        )}
      </span>
      <span className="r" role="cell">
        <Amt v={r.twd} bare />
      </span>
      {mtd && (
        <span className={cx('r nb', t.month === null ? 'mut' : tint(t.month))} role="cell">
          {t.month === null ? '—' : pctSigned(t.month)}
        </span>
      )}
      {ever && (
        <span className={cx('r nb', t.ever === null ? 'mut' : tint(t.ever))} role="cell">
          {t.ever === null ? (
            '—'
          ) : (
            <>
              <Amt v={t.made} signed bare />
              <small className="how">{pctSigned(t.ever)}</small>
            </>
          )}
        </span>
      )}
      <span role="cell">
        {t.em ? (
          <span className="note">不列入配置</span>
        ) : (
          <span className="pc">
            {t.ruler}
            <span className="r nb">{pct(r.pct)}</span>
          </span>
        )}
      </span>
      <span role="cell">
        {!t.em && (
          <CellInput
            label={`${x.name} 目標占比｜target`}
            unit="%"
            base={x.noTarget ? -1 : x.targetPercent}
            max={100}
            value={x.noTarget ? '' : `${x.targetPercent}`}
            onCommit={(n) => setTarget(x, n)}
          />
        )}
      </span>
      <span className={cx('r nb', r.overCap ? 'care' : 'mut')} role="cell">
        {t.em || !m.hasTargets ? '' : x.noTarget ? '未定' : <GapText v={r.gapTwd} bare />}
      </span>
      <span role="cell">
        <button className="icon sm" tabIndex={-1} onClick={edit} aria-label={`編輯 ${x.name}`}>
          <ChevronRight size="1rem" />
        </button>
      </span>
    </div>
  );
}

/** 往上、往下各一顆 */
const Arrows = ({ name, up, down, move }: { name: string; up: boolean; down: boolean; move: (d: -1 | 1) => void }) => (
  <span className="updown">
    {/* 移到底了只是不能再按，焦點要留著：真的停用的話，鍵盤的位置會跳到別的按鈕 */}
    <button
      className="icon sm"
      aria-disabled={!up}
      onClick={() => up && move(-1)}
      aria-label={`${gap(name)}往上`}
      title="往上"
    >
      <ArrowUp size="1rem" />
    </button>
    <button
      className="icon sm"
      aria-disabled={!down}
      onClick={() => down && move(1)}
      aria-label={`${gap(name)}往下`}
      title="往下"
    >
      <ArrowDown size="1rem" />
    </button>
  </span>
);
const swap = <T,>(list: T[], i: number, j: number): T[] => {
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};
/** 調整順序：類別和裡面每一項都能往上往下 */
function Reorder() {
  const { m, setA } = useApp();
  const moveCat = (i: number, d: -1 | 1) => {
    const used = swap(
      m.groups.map((g) => g.category),
      i,
      i + d
    );
    setA((s) => ({ categoryOrder: [...used, ...s.categoryOrder.filter((x) => !used.includes(x))] }));
    tell(`${gap(catName(used[i + d]))}移到第 ${i + d + 1} 個`);
  };
  const moveItem = (rows: HoldingRow[], i: number, d: -1 | 1) => {
    const [x, y] = [rows[i].asset.id, rows[i + d].asset.id];
    setA((s) => {
      const at = (id: string) => s.assets.findIndex((q) => q.id === id);
      return at(x) < 0 || at(y) < 0 ? {} : { assets: swap(s.assets, at(x), at(y)) };
    });
    tell(`${gap(rows[i].asset.name)}移到第 ${i + d + 1} 個`);
  };
  return (
    <ul className="sorter">
      {m.groups.map((g, i) => (
        <li key={g.category}>
          <div className="grp">
            <Cat name={g.category} />
            <Arrows name={catName(g.category)} up={i > 0} down={i < m.groups.length - 1} move={(d) => moveCat(i, d)} />
          </div>
          {g.rows.length > 1 && (
            <ul>
              {g.rows.map((r, k) => (
                <li key={r.asset.id}>
                  <span>{r.asset.name || '未命名'}</span>
                  <Arrows
                    name={r.asset.name}
                    up={k > 0}
                    down={k < g.rows.length - 1}
                    move={(d) => moveItem(g.rows, k, d)}
                  />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

const TableHead = ({ mtd, ever }: { mtd: boolean; ever: boolean }) => (
  <div className="row head" role="row">
    <span role="columnheader">名稱</span>
    <span className="r cur" role="columnheader">
      市值（原幣別）
    </span>
    <span className="r" role="columnheader">
      台幣（萬）
    </span>
    {mtd && (
      <span className="r" role="columnheader">
        這個月
      </span>
    )}
    {ever && (
      <span className="r" role="columnheader">
        買進至今（萬）
      </span>
    )}
    <span className="r" role="columnheader">
      目前占比
    </span>
    <span className="r aim" role="columnheader">
      目標
    </span>
    <span className="r" role="columnheader">
      離目標（萬）
    </span>
    <span role="columnheader">
      <span className="sr">編輯</span>
    </span>
  </div>
);

/** 一個類別的小計 */
function GroupHead({ x, mtd, ever, mobile }: { x: CategoryGroup; mtd: boolean; ever: boolean; mobile: boolean }) {
  const { m, open } = useApp();
  const made = x.rows.map(madeOf).filter((v) => v !== null);
  if (mobile)
    return (
      <div className="row grp">
        <span>
          <Cat name={x.category} />
        </span>
        <span className="note nb">
          {!x.emergency && `${pct(x.pct)}${m.hasTargets ? ` / ${goalText(x.target)}` : ''}`}
        </span>
        <span className="r nb">
          <Amt v={x.twd} tbl />
        </span>
      </div>
    );
  return (
    <div className="row grp" role="row">
      <span role="rowheader">
        <Cat name={x.category} />
      </span>
      <span role="cell" />
      <span className="r" role="cell">
        <Amt v={x.twd} bare />
      </span>
      {mtd && <span role="cell" />}
      {ever && (
        <span className="r" role="cell">
          {made.length > 0 && <Amt v={made.reduce((s, v) => s + v, 0)} signed bare tone />}
        </span>
      )}
      <span className="r" role="cell">
        {!x.emergency && pct(x.pct)}
      </span>
      <span className="r aim" role="cell">
        {!x.emergency && m.hasTargets && goalText(x.target)}
      </span>
      <span className="r mut" role="cell">
        {!x.emergency && m.hasTargets && <GapText v={x.gapTwd} bare />}
      </span>
      <span role="cell">
        <button
          className="icon sm"
          onClick={() => open({ k: 'asset', category: x.category })}
          aria-label={`新增${catName(x.category)}`}
          title={`新增${catName(x.category)}`}
        >
          <Plus size="1rem" />
        </button>
      </span>
    </div>
  );
}

/** 持有項目 */
export default function Holdings() {
  const { a, m, open, quoting, refresh } = useApp();
  const mobile = useMobile();
  const [sort, setSort] = useState<Sort>('manual');
  const [reorder, setReorder] = useState(false);
  const [idle, setIdle] = useState(false);
  const rows = useMemo(() => m.groups.flatMap((x) => x.rows).filter((r) => r.asset.category !== EMERGENCY), [m.groups]);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.pct, r.asset.targetPercent, r.asset.cap ?? 0))) * 1.06;
  const flat = useMemo(() => {
    if (sort === 'manual') return null;
    const by = (r: HoldingRow) => (sort === 'value' ? r.twd : Math.abs(r.gapPct));
    return [...rows].sort((x, y) => by(y) - by(x));
  }, [rows, sort]);
  const last = addMonths(m.cur, -1);
  const mtd = m.autos.some((x) => x.liveBase?.month === last && x.value > 0);
  const ever = m.autos.some((x) => x.liveAvg && x.value > 0);
  const Row = mobile ? PhoneRow : DeskRow;
  const line = (r: HoldingRow) => <Row key={r.asset.id} r={r} max={max} last={last} mtd={mtd} ever={ever} />;

  /** 賣光的、餘額 0 又沒設目標的，收成一行 */
  const list = (rs: HoldingRow[]) => {
    const zero = rs.filter((r) => r.asset.value === 0 && r.asset.targetPercent === 0);
    const out = zero.filter((r) => isAuto(r.asset));
    if (!out.length && zero.length < 2) return rs.map(line);
    const names = zero.map((r) => r.asset.name).join('、');
    const what = out.length === zero.length ? `賣光的 ${zero.length} 檔` : `餘額 0 的 ${zero.length} 項`;
    return (
      <>
        {rs.filter((r) => idle || !zero.includes(r)).map(line)}
        <div role={mobile ? undefined : 'row'}>
          <div role={mobile ? undefined : 'cell'}>
            <button className="row idle" aria-expanded={idle} onClick={() => setIdle(!idle)}>
              <span>{idle ? `收起${what}` : `${what}：${names}`}</span>
              {idle ? <ChevronUp size="1rem" /> : <ChevronDown size="1rem" />}
            </button>
          </div>
        </div>
      </>
    );
  };
  const tools = reorder ? (
    <button className="btn sm primary" onClick={() => setReorder(false)}>
      <Check size="1rem" /> 排好了
    </button>
  ) : (
    <>
      <select className="in sm" aria-label="排序" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
        <option value="manual">依類別</option>
        <option value="value">市值高到低</option>
        <option value="gap">偏離大到小</option>
      </select>
      {sort === 'manual' && a.assets.length > 1 && (
        <button className="btn sm i sq" onClick={() => setReorder(true)} aria-label="調整順序" title="調整順序">
          <ArrowUpDown size="1rem" />
        </button>
      )}
      <button className="btn sm i" onClick={() => open({ k: 'targets' })} title="目標占比">
        <SlidersHorizontal size="1rem" /> <span>目標占比</span>
      </button>
      <button className="btn sm i" onClick={() => open({ k: 'asset' })} title="新增資產">
        <Plus size="1rem" /> <span>新增</span>
      </button>
    </>
  );
  return (
    <section className="card tbl" id="holdings" aria-labelledby="hold-h">
      <div className="card-h">
        <h2 id="hold-h">持有項目</h2>
        {m.autos.length > 0 ? (
          <button
            className="btn sm quiet"
            aria-disabled={quoting}
            onClick={() => !quoting && void refresh()}
            title={m.closed ? `目前是 ${m.closed} 收盤` : undefined}
          >
            <RefreshCw size="1rem" className={cx(quoting && 'spin')} /> {quoting ? '更新中' : '更新價格'}
          </button>
        ) : (
          <span className="note hide-m">
            {m.stuck
              ? stuckText(m.stuck)
              : m.checkedAt
                ? `市值 ${ago(m.checkedAt, m.now.getTime())}更新`
                : `${a.assets.length} 項`}
          </span>
        )}
        <div className="end">{tools}</div>
      </div>
      {!m.fullTargets && m.hasTargets && (
        <div className="warnbox in-tbl">
          目標占比加起來是 {Number(m.totals.targetSum.toFixed(1))}%，{m.totals.targetSum > 100 ? '超過' : '不到'} 100%。
          <button className="link" onClick={() => open({ k: 'targets' })}>
            一次調好
          </button>
        </div>
      )}
      {reorder ? (
        <Reorder />
      ) : (
        <div
          className={cx('rows', mtd && 'mtd', ever && 'ever')}
          role={mobile ? undefined : 'table'}
          aria-label={mobile ? undefined : '持有項目'}
        >
          {!mobile && <TableHead mtd={mtd} ever={ever} />}
          {flat
            ? flat.map(line)
            : m.groups.map((x) => (
                <div key={x.category} role={mobile ? 'group' : 'rowgroup'} aria-label={catName(x.category)}>
                  <GroupHead x={x} mtd={mtd} ever={ever} mobile={mobile} />
                  {list(x.rows)}
                </div>
              ))}
        </div>
      )}
    </section>
  );
}
