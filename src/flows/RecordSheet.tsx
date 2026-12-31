import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { syncStatus } from '../books';
import { useApp } from '../ctx';
import { buildSnapshot, gapMonths, pinSnapshots, upsertSnapshot } from '../data/alloc';
import { recordRow } from '../data/close';
import { stuckText } from '../data/todos';
import { buildSeries, soldIn, strayCash, strayKey } from '../data/calc';
import { closeForm, closeMonth, removeRecord, type Books } from '../data/edit';
import type { RecordRow } from '../data/types';
import { addMonths, isMonth, monthName, monthOf, parseAmount, pctSigned, remain, wan, wanSigned } from '../data/format';
import { AmountField, Field, Problem, Sheet, Zh, confirm, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

const str = (v: number) => (v ? String(Math.round(v)) : '');
const NAMES = {
  total: '月底總資產',
  cash: '其中現金',
  other: '其中保單、黃金',
  in: '當月存進來',
  out: '當月拿出去',
  debt: '負債',
} as const;
type Key = keyof typeof NAMES;

/** 做月結、改以前的月結、補漏掉的月份，都是這一張 */
export default function RecordSheet({ month, onClose }: { month?: string; onClose: () => void }) {
  const { g, a, m, edit, open } = useApp();
  const mask = useMask();
  const existing = month ? g.records.find((r) => r.month === month) : undefined;
  const editing = !!existing;
  /** 總資產和前一個月一模一樣：那個月其實沒更新 */
  const stale = (mo: string) => m.series.some((r) => r.month === mo && r.stale && !r.live);
  // 沒有欠的，就是要補以前的：先看中間漏掉的、最近一個沒更新的，再來是第一筆的前一個月
  const first =
    month ??
    m.missing[0] ??
    gapMonths(g.records)[0] ??
    (m.canClose || !g.records.length || g.records.some((r) => r.month === m.cur)
      ? m.cur
      : ([...m.series].reverse().find((r) => stale(r.month))?.month ?? addMonths(g.records[0].month, -1)));
  const y = m.now.getFullYear();

  const prefill = (mo: string) => {
    const old = g.records.find((r) => r.month === mo);
    if (old)
      return {
        total: !editing && stale(mo) ? '' : str(old.totalAssets),
        cash: str(old.cashAssets),
        other: str(old.otherAssets),
        in: str(old.netIn),
        out: str(old.netOut),
        debt: str(old.liabilities),
        note: old.note,
        why: old.auto
          ? '這是自動月結的。存提款不對就改，沒問題就按儲存'
          : editing
            ? ''
            : stale(mo)
              ? `${monthName(mo, y)}沒更新，總資產還是前一個月的。填當時的數字，報酬才分得開`
              : `${monthName(mo, y)}已經結過，儲存會蓋掉原本的數字`,
        from: { asOf: old.asOf, fill: old.fill, rough: old.rough, parts: old.parts },
        inHint: '從外面存進來的錢，不是買股金額',
        same: 0,
      };
    const p = closeForm({ g, a }, mo, m.now);
    const early = mo === m.cur && !m.canClose;
    return {
      total: str(p.total),
      cash: str(p.cash),
      other: str(p.other),
      in: str(p.netIn),
      out: str(p.netOut),
      debt: str(p.debt),
      note: '',
      why: early ? `這個月還沒過完，先記今天的數字${m.autos.length ? '，月底的價格到齊會自動更新' : ''}` : p.from,
      from: { asOf: p.asOf, fill: p.fill } as Pick<RecordRow, 'asOf' | 'fill' | 'rough' | 'parts'>,
      inHint: p.inHint,
      same: p.same ?? 0,
    };
  };
  const [mo, setMo] = useState(first);
  const [f, setF] = useState(() => prefill(first));
  /** 打開（或換月份）時帶進來的，存的時候才分得出哪些是他自己改的 */
  const [given, setGiven] = useState(f);
  const [tick, setTick] = useState(0);
  const [dirty, setDirty] = useState(false);
  /** 從這裡去更新市值：存好之後回到這張，帶進來的數字也換成新的。自己改過的欄位不動 */
  const [away, setAway] = useState(false);
  const held = a.refData.handAt;
  useEffect(() => {
    if (!away) return;
    const p = prefill(mo);
    setF((o) => ({
      ...p,
      ...Object.fromEntries((Object.keys(NAMES) as Key[]).filter((k) => o[k] !== given[k]).map((k) => [k, o[k]])),
      note: o.note,
    }));
    setGiven(p);
    setAway(false);
    // 只在市值真的存過之後做一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);
  /** 帶進來的是現在的總資產，可是市值好幾天沒更新了 */
  const old = m.stuck && !editing && mo === m.cur ? m.stuck : null;
  /** 不是月結，是回頭補一個漏掉的月份 */
  const late = !editing && mo < m.cur && !m.missing.includes(mo);
  const set = (k: Key | 'note') => (v: string) => {
    setDirty(true);
    setF((o) => ({ ...o, [k]: v }));
  };
  const n = (s: string) => (s.trim() === '' ? 0 : (parseAmount(s) ?? NaN));
  const read = (x: typeof f) => ({
    total: n(x.total),
    cash: n(x.cash),
    other: n(x.other),
    in: n(x.in),
    out: n(x.out),
    debt: n(x.debt),
  });
  const v = read(f);
  const kept = f.total === given.total && (!editing || mo === month);
  const rowOf = (x: typeof f, same: boolean) => {
    const w = read(x);
    return recordRow(
      mo,
      { total: w.total, cash: w.cash, other: w.other, netIn: w.in, netOut: w.out, debt: w.debt, note: x.note },
      { now: m.now, kept: same, from: x.from }
    );
  };
  const moved = editing && mo !== month;
  /** 存進這本帳會變成什麼 */
  const put = (books: Books) =>
    closeMonth(books, rowOf(given, true), rowOf(f, kept), m.now, moved ? month : undefined).g;

  const odd = (Object.keys(NAMES) as Key[]).filter((k) => Number.isNaN(v[k]) || v[k] < 0);
  const title = mo === m.cur ? '現在的總資產' : NAMES.total;
  const errors = [
    !isMonth(mo) ? '選一個月份' : mo > m.cur && '還沒到的月份不能月結',
    !odd.includes('total') && !(v.total > 0) && `「${title}」還沒填`,
    ...odd.map(
      (k) =>
        `「${k === 'total' ? title : NAMES[k]}」的數字${v[k] < 0 ? '不能是負的' : '看不懂，寫法像 688 萬、6889000'}`
    ),
    v.cash + v.other > v.total && v.total > 0 && '現金加保單、黃金，不能比總資產還多',
  ].filter(Boolean) as string[];

  const prev = useMemo(() => [...g.records].reverse().find((r) => r.month < mo), [g.records, mo]);
  const change = prev ? v.total - prev.totalAssets : 0;
  /** 和績效頁同一套算法：前一個月沒更新的話，是好幾個月合計的 */
  const rows = (() => {
    if (!isMonth(mo) || !(v.total > 0) || odd.length) return [];
    const { records, flows } = put({ g, a });
    return buildSeries(records, flows);
  })();
  const spot = rows.findIndex((r) => r.month === mo);
  const sim = prev && spot >= 0 ? rows[spot] : null;
  /** 補的是以前的月份：下一次的報酬也會跟著變。變得太誇張，多半是少打一位 */
  const next = spot >= 0 ? rows.slice(spot + 1).find((r) => r.rate !== null) : undefined;
  const wasNext = next && m.series.find((r) => r.month === next.month)?.rate;
  const jump = !!next && Math.abs(next.rate as number) > 40 && !(Math.abs(wasNext ?? 0) > 40);
  const rate = sim?.rate ?? null;
  /** 這台還沒跟上雲端：別台記的存提款、買賣還沒過來，現在結會少算 */
  const behind = () => !editing && !late && ['offline', 'connecting', 'error', 'denied'].includes(syncStatus());
  const market = sim?.gain ?? 0;
  const flow = sim?.gain != null ? change - sim.gain - sim.fixed : v.in - v.out;
  const span = sim && sim.cover > 1 ? `${sim.cover} 個月合計` : '';
  const wild = rate !== null && Math.abs(rate) > 40;
  const high = v.total > Math.max(0, ...g.records.filter((r) => r.month !== mo).map((r) => r.totalAssets));

  /** 現金突然多了一大筆，存進來沒記到：多半是貸款、獎金，會被算成投資賺的。說過沒問題的月份不再問 */
  const stray =
    prev && prev.month === addMonths(mo, -1) && !odd.length && !g.prefs.hide.includes(strayKey(mo))
      ? strayCash(prev, { totalAssets: v.total, cashAssets: v.cash, netIn: v.in, netOut: v.out }, soldIn(g.trades, mo))
      : 0;

  const save = async () => {
    setTick((x) => x + 1);
    if (errors.length) return;
    if (
      behind() &&
      !(await confirm({
        title: '這台還沒同步',
        body: '別台記的存提款和買賣還沒過來，現在結可能會少算。連上網、上面寫「已同步」之後再結比較準。',
        ok: '還是要結',
        no: '等同步好',
      }))
    )
      return;
    if (
      ((wild && prev) || jump) &&
      !(await confirm({
        title: '數字確定對嗎？',
        body:
          wild && prev
            ? `和 ${monthName(prev.month, y)}比，投資${market >= 0 ? '賺' : '賠'}了 ${pctSigned(rate, 0)}，看看有沒有多打或少打一位。`
            : `存了之後，${monthName(next!.month, y)}的報酬會變成 ${pctSigned(next!.rate as number, 0)}，看看有沒有多打或少打一位。`,
        ok: '沒錯，儲存',
        no: '再看一下',
      }))
    )
      return;
    if (
      moved &&
      g.records.some((r) => r.month === mo) &&
      !(await confirm({
        title: `${monthName(mo, y)}已經有紀錄`,
        body: '搬過去會蓋掉原本的數字。',
        ok: '蓋掉',
        no: '不要搬',
        danger: true,
      }))
    )
      return;
    const undo = edit((d) => {
      const { a: held } = d;
      const next = put(d);
      // 每份占比是哪個月的先定下來，改了總資產之後才不會認到別的月份去
      const snapshots = pinSnapshots(held.snapshots, d.g.records);
      // 本月月結時順便記下各類別的占比，兩邊不用各記一次
      const more =
        mo === m.cur && m.hasHoldings
          ? upsertSnapshot(snapshots, buildSnapshot(held.assets, held.refData, new Date(), undefined, mo))
          : snapshots;
      return { g: next, a: { ...held, snapshots: more } };
    });
    const name = monthName(mo, y);
    toast(editing ? `${name}的紀錄已儲存` : late ? `已補記 ${name}` : `${name}的月結完成了`, undo);
    onClose();
  };
  const del = () => {
    toast(
      `已刪除 ${monthName(month as string, y)}的紀錄`,
      edit((d) => ({ ...d, g: removeRecord(d.g, month as string) }))
    );
    onClose();
  };
  const pickMonth = (next: string) => {
    setMo(next);
    if (editing || !isMonth(next) || next > m.cur) return;
    const p = prefill(next);
    setF(p);
    setGiven(p);
  };

  return (
    <Sheet
      title={editing ? `改 ${monthName(month as string, y)}的紀錄` : late ? '補記以前的月份' : '月結'}
      desc={f.why || undefined}
      onClose={onClose}
      dirty={dirty}
      keep={away}
      say={rate !== null && !errors.length ? `投資報酬 ${pctSigned(rate)}` : ''}
      pinned={
        tick > 0 && errors.length ? (
          <Problem list={errors} tick={tick} />
        ) : (
          <>
            {stray > 0 && prev && (
              <div className="warnbox">
                <Zh>
                  {`現金比 ${monthName(prev.month, y)}多 ${mask(wan(v.cash - prev.cashAssets))}，「當月存進來」${v.in ? `只填了 ${mask(wan(v.in))}` : '沒有填'}。多的 ${mask(wan(stray))}如果是貸款、獎金：`}
                </Zh>
                <button
                  type="button"
                  className="link nb"
                  onClick={(e) => {
                    const box = e.currentTarget.closest('dialog');
                    set('in')(String(v.in + stray));
                    // 這顆按鈕會不見，焦點不能掉到旁邊的「刪除」去
                    box?.querySelector<HTMLElement>('[data-in] input')?.focus();
                  }}
                >
                  把 {mask(wan(stray))}加進去
                </button>
                <span className="blk">是貸款的話，最近一個月的「負債」也要填。</span>
              </div>
            )}
            {wild && prev ? (
              <div className="warnbox">
                和 {monthName(prev.month, y)}比，投資{market >= 0 ? '賺' : '賠'}了 {pctSigned(rate, 0)}
                。確認一下有沒有多打或少打一位。
              </div>
            ) : (
              prev &&
              v.total > 0 &&
              !errors.length && (
                <div className="result">
                  <span>比 {monthName(prev.month, y)}</span>
                  <b>{mask(wanSigned(change))}</b>
                  {rate !== null && Math.abs(flow) >= 1 && (
                    <span>
                      （存提款 {mask(wanSigned(remain(change, market, sim?.fixed ?? 0)))}、投資賺賠{' '}
                      {mask(wanSigned(market))}）
                    </span>
                  )}
                  {rate !== null && (
                    <span className={rate >= 0 ? 'up' : 'down'}>
                      報酬 {pctSigned(rate)}
                      {span && `（${span}）`}
                    </span>
                  )}
                  {high && <span className="tag good">新高</span>}
                </div>
              )
            )}
          </>
        )
      }
      footer={
        <>
          {editing && (
            <button className="btn quiet danger" onClick={del}>
              <Trash2 size="1rem" /> 刪除
            </button>
          )}
          <div className="end">
            <button className="btn primary" onClick={() => void save()}>
              {editing ? '儲存' : late ? '補記' : '完成月結'}
            </button>
          </div>
        </>
      }
    >
      <form
        className="stack form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {old && (
          <div className="warnbox">
            <Zh>{`${stuckText(old)}，之後的漲跌都沒算進去。先更新再結比較準。`}</Zh>{' '}
            <button
              type="button"
              className="link nb"
              onClick={() => {
                setAway(true);
                open({ k: 'update' });
              }}
            >
              先更新市值
            </button>
          </div>
        )}
        <div className="g2">
          <Field label="月份">
            {(id) => (
              <input
                id={id}
                className="in"
                type="month"
                value={mo}
                max={monthOf(m.now)}
                // 改到別的月份，原本那個月會整筆不見：記錯月份的，刪掉重記
                disabled={editing}
                aria-invalid={tick > 0 && (mo > m.cur || !isMonth(mo))}
                onChange={(e) => pickMonth(e.target.value)}
              />
            )}
          </Field>
          <Field label="備註（選填）">
            {(id) => (
              <input
                id={id}
                className="in"
                value={f.note}
                maxLength={60}
                placeholder="例如市場大跌"
                onChange={(e) => set('note')(e.target.value)}
              />
            )}
          </Field>
        </div>
        <AmountField
          label={title}
          value={f.total}
          onChange={set('total')}
          big
          first
          was={existing?.totalAssets ?? prev?.totalAssets}
          invalid={tick > 0 && !(v.total > 0)}
        />
        {/* 算報酬要用的排前面；下面三格只是另外記著 */}
        <div className="g2" data-in>
          <AmountField
            label={`${NAMES.in}（選填）`}
            value={f.in}
            onChange={set('in')}
            optional
            hint={
              f.same ? (
                <>
                  上個月是 {mask(wan(f.same))}，
                  <button type="button" className="link soft" onClick={() => set('in')(String(f.same))}>
                    一樣
                  </button>
                </>
              ) : (
                f.inHint
              )
            }
          />
          <AmountField
            label={`${NAMES.out}（選填）`}
            value={f.out}
            onChange={set('out')}
            hint="拿出去用掉的錢，例如買房"
            optional
          />
        </div>
        <div className="g2 g3">
          <AmountField
            label={`${NAMES.cash}（選填）`}
            value={f.cash}
            onChange={set('cash')}
            hint="含緊急備用金"
            optional
            invalid={tick > 0 && v.cash + v.other > v.total}
          />
          <AmountField label={`${NAMES.other}（選填）`} value={f.other} onChange={set('other')} optional />
          <AmountField label={`${NAMES.debt}（選填）`} value={f.debt} onChange={set('debt')} optional />
        </div>
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
