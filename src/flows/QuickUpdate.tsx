import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, ClipboardPaste, History, Plus, RefreshCw } from 'lucide-react';
import { useApp } from '../ctx';
import { BOOK, BOOK_LABEL } from '../config';
import { orderedCategories, toTwd } from '../data/alloc';
import { closedDay } from '../data/calc';
import { confirmed, isCashLike } from '../data/close';
import { applyChange, type Books } from '../data/edit';
import { bigChange, closedNote, matchLines, tellEntries, TOO_SOON, type Entry, type How } from '../data/entry';
import { applyQuick, NOTHING, readQuick, type Answer, type Typed } from '../data/quick';
import { priceText, priceThen, sharesText } from '../data/quotes';
import { isAuto } from '../data/qty';
import { closeOn, getQuotes } from '../data/source';
import { unitOf } from '../data/ticker';
import {
  amid,
  digits,
  farOff,
  gap,
  native,
  pctSigned,
  secret,
  today,
  uid,
  unwrap,
  wan,
  wanSigned,
  ymdOf,
} from '../data/format';
import { CASH, type Asset } from '../data/types';
import { Check, Problem, Seg, Sheet, Unit, Zh, catName, confirm, cx, finePointer, tint, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';
import { MoneyQuestion, briefOf, unsure } from './MoneyQuestion';

/** 照畫面上由上到下的順序 */
function inOrder<T extends { x: Asset }>(list: T[]): T[] {
  const rows = [...document.querySelectorAll('.upd-r [id^="u-"]')].map((e) => e.id.slice(2));
  return [...list].sort((p, q) => rows.indexOf(p.x.id) - rows.indexOf(q.x.id));
}
const signed = (s: string) => /^[+\-−＋－]/.test(s.trim());
/** 桌機用鍵盤的人：不用一路按到最後一格 */
const KEYS_HINT = finePointer() ? 'Enter 下一格，Ctrl+Enter 儲存。' : '';

interface RowProps {
  x: Asset;
  e: Entry;
  raw: string;
  paid: string;
  fx: number;
  first: boolean;
  /** 從這一檔的「記買賣」來的：標出來 */
  lit: boolean;
  /** 按過儲存了，這一列還沒選 */
  nag: boolean;
  type: (v: string) => void;
  pick: (h: How) => void;
  pay: (v: string) => void;
  /** 哪一天買賣的，每一列各記各的；at＝那天的收盤價 */
  day: string;
  at?: number;
  setDay: (v: string) => void;
  /** 最後一次月結到哪一天、今年是哪一年 */
  shut: string;
  y: number;
  /** 賣光之後，目標占比要不要一起拿掉。沒有賣光就沒有這一項 */
  aim?: { on: boolean; set: (v: boolean) => void };
}
/** 一項資產一列：名稱和現況在左，要打的在右；打了股數就在下面選買、賣、還是總數 */
function Row({ x, e, raw, paid, fx, first, lit, nag, type, pick, pay, day, at, setDay, shut, y, aim }: RowProps) {
  const mask = useMask();
  const auto = isAuto(x);
  const unit = unitOf(x);
  const next = e.change && !e.bad ? applyChange(x, e.change, fx, 'try') : x;
  const usd = x.currency === 'USD';
  /** 一股多少，用哪一天的收盤價 */
  const each = at ?? x.livePx ?? 0;
  const cost = e.n * each;
  // 和下面「花了多少」同一個算法，兩個數字才會一樣
  const more = auto && !e.change?.fix ? (e.change?.add ?? 0) : 0;
  const diff = more
    ? Math.sign(more) * (e.change?.paid ?? Math.abs(more) * each * (usd ? fx : 1))
    : toTwd(next, fx) - toTwd(x, fx);
  const big = auto && e.change && !e.bad && !e.change.fix ? bigChange(x, next, fx) : null;
  let note: ReactNode;
  if (e.bad) note = <span className="bad">{unwrap(e.bad, mask).replace(/^的/, '')}</span>;
  else if (e.all)
    note = (
      <>
        賣光 {mask(sharesText(e.n))} {unit}，<span className="nb">{mask(wanSigned(diff))}</span>
      </>
    );
  else if (!auto && !signed(raw) && e.change && farOff(next.value, x.value))
    note = (
      <span className="far">
        從 {mask(native(x.value, x.currency))} 變成 {mask(wan(toTwd(next, fx)))}，看看有沒有多打或少打一位
      </span>
    );
  else if (e.change)
    note = (
      <>
        {e.change.fix ? '更正' : '變'}成{' '}
        {auto ? `${mask(sharesText(next.liveQty as number))}\u00a0${unit}` : mask(native(next.value, x.currency))}
        {!e.change.fix && Math.abs(diff) >= 1 && (
          <>
            {/* 買賣、存提不是賺賠，不用漲跌的顏色；手動填的市值才是 */}，
            <span className={cx('nb', !auto && !isCashLike(x) && tint(diff))}>{mask(wanSigned(diff))}</span>
          </>
        )}
        {big !== null && <span className="far">（{pctSigned(big, 0)}，確定嗎？）</span>}
      </>
    );
  else if (auto)
    note =
      x.value > 0 ? (
        <>
          {x.liveEst && '約 '}
          {mask(sharesText(x.liveQty as number))} {unit}，{mask(wan(toTwd(x, fx)))}
        </>
      ) : (
        '已經賣光。再買就填 +10'
      );
  else
    note = raw.trim() ? (
      '沒有變'
    ) : (
      <>
        {mask(native(x.value, x.currency))}
        {usd && x.value > 0 && <>，約 {mask(wan(toTwd(x, fx)))}</>}
      </>
    );
  const what = `${sharesText(e.n)}\u00a0${unit}`;
  /** 記的是以前的買賣：月結過沒有、金額是怎麼來的，要先說 */
  const guess = paid.trim()
    ? ''
    : `沒填實際${e.how === 'sell' ? '拿回' : '花了'}多少，先用${at ? ` ${ymdOf(day, y)} 的收盤價 ${priceText(at)} ` : '最近的收盤價'}算`;
  const old =
    !(e.how === 'buy' || e.how === 'sell') || day === today()
      ? ''
      : day > today()
        ? TOO_SOON
        : day <= shut
          ? `${closedNote(day)}${guess && `。${guess}`}`
          : guess;
  const opts: { v: How; label: string; off?: boolean }[] = [
    { v: 'buy', label: `買 ${what}` },
    { v: 'sell', label: `賣 ${what}`, off: e.n > (x.liveQty ?? 0) + 1e-9 },
    { v: 'total', label: `現在共 ${what}` },
  ];
  return (
    <div className={cx('upd-r', lit && 'lit')}>
      <label htmlFor={`u-${x.id}`} className="grow">
        <b>{x.name || '未命名'}</b>
        <span className="note blk" id={`u-${x.id}h`}>
          {note}
        </span>
      </label>
      <div className={cx('affix', auto && 'end', auto && unit.length > 1 && 'wide')}>
        <span>{auto ? unit : usd ? 'US$' : 'NT$'}</span>
        <input
          id={`u-${x.id}`}
          className={cx('in', e.change && !e.bad && 'set')}
          inputMode="decimal"
          data-sum=""
          autoComplete="off"
          enterKeyHint="next"
          data-first={first ? '' : undefined}
          aria-label={`${x.name} ${auto ? `買賣幾${unit}` : isCashLike(x) ? '現在的餘額' : '現在的市值'}`}
          aria-describedby={`u-${x.id}h`}
          aria-invalid={!!e.bad}
          placeholder={
            auto
              ? `例如 +${(x.liveQty ?? 0) > 0 && (x.liveQty as number) < 1 ? '0.01' : '10'}`
              : isCashLike(x)
                ? '餘額或 +3 萬'
                : '新的市值'
          }
          value={raw}
          onChange={(ev) => type(ev.target.value)}
        />
      </div>
      {(e.ask || e.how) && e.n > 0 && (
        <div className="how-q" role="group" aria-label={`${x.name} 這 ${what}是`}>
          {e.ask && (
            <span className={cx('note', nag && 'bad')} role={nag ? 'alert' : undefined}>
              這 {what}（約 {mask(wan(cost * (usd ? fx : 1)))}）是：
            </span>
          )}
          {!e.zero && <Seg<How> full wrap label="買、賣，還是總數" value={e.how} onChange={pick} options={opts} />}
          {(e.how === 'buy' || e.how === 'sell') && (
            <label className="paid">
              <span className="note">{e.how === 'buy' ? '實際花了' : '實際拿回'}（選填）</span>
              <span className="affix">
                <span>{usd ? 'US$' : 'NT$'}</span>
                <input
                  className="in"
                  inputMode="decimal"
                  data-sum=""
                  autoComplete="off"
                  placeholder={`約 ${mask(digits(cost, usd ? 2 : 0))}`}
                  value={paid}
                  onChange={(ev) => pay(ev.target.value)}
                />
              </span>
            </label>
          )}
          {(e.how === 'buy' || e.how === 'sell') && (
            <label className="paid">
              <span className="note">哪一天</span>
              <input
                className="in"
                type="date"
                max={today()}
                aria-invalid={day > today()}
                value={day}
                onChange={(ev) => setDay(ev.target.value || today())}
              />
            </label>
          )}
          {old && (
            <span className={cx('note past', day > today() && 'bad')}>
              <Zh>{old}</Zh>
            </span>
          )}
          {aim && (
            <Check checked={aim.on} onChange={aim.set} hint="不拿掉的話，試算會叫你再買回來">
              賣光了，目標 {Number(x.targetPercent.toFixed(1))}% 照比例分給其他的
            </Check>
          )}
        </div>
      )}
    </div>
  );
}

export default function QuickUpdate({
  init,
  focus,
  cash,
  onClose,
}: {
  init?: Record<string, string>;
  focus?: string;
  /** 只改現金帳戶的餘額 */
  cash?: boolean;
  onClose: () => void;
}) {
  const { a, g, m, setA, edit, open, quoting, refresh } = useApp();
  const mask = useMask();
  /** 每一格填了什麼 */
  const [t, setT] = useState<Typed>({ ...NOTHING, text: init ?? {} });
  const put = <K extends keyof Typed>(k: K, id: string, v: Typed[K] extends Record<string, infer V> ? V : never) =>
    setT((o) => ({ ...o, [k]: { ...(o[k] as object), [id]: v } }));
  const [paste, setPaste] = useState<string | null>(null);
  const [misses, setMisses] = useState<string[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [picked, setPicked] = useState<{ key: string; v: Answer } | null>(null);
  const [tick, setTick] = useState(0);
  const [showZero, setShowZero] = useState(false);
  // 價格會自己更新的，只有買賣過才要改股數
  const autos = cash ? [] : a.assets.filter(isAuto);
  const mine = useMemo(() => a.assets.filter((x) => !isAuto(x) && (!cash || isCashLike(x))), [a.assets, cash]);
  const cats = useMemo(() => orderedCategories(mine, a.categoryOrder), [mine, a.categoryOrder]);
  /** 有自動更新的，這裡就是記買賣和存提；還有手動填市值的投資，才用得到「貼上」 */
  const isLedger = autos.length > 0;
  const byHand = mine.some((x) => !isCashLike(x) && x.value > 0);

  const read = readQuick({ g, a }, t);
  const { changed, bad, asking, early, far, emptied, spent, till, after, linked, net, q, mixed, what, trades } = read;
  const entry = (id: string) => (read.cells.find((c) => c.x.id === id) as (typeof read.cells)[number]).e;
  const count = changed.length + bad.length + asking.length;
  // 換了方向，原本選的答案就不適用了
  const key = q ? `${q.kind}${Math.sign(q.net)}` : '';
  const ans: Answer = picked?.key === key ? picked.v : (q?.first ?? { kind: 'flow' });
  const apply = (id: string) => (d: Books) => applyQuick(d, read, ans, t.keepAim, id);
  /** 補記以前的：沒填實際金額的，用那天的收盤價算 */
  const setDay = (x: Asset, day: string) => {
    put('days', x.id, day);
    if (day >= (x.liveDay ?? '') || t.closes[x.id]?.day === day) return;
    void getQuotes([x], closeOn(day)).then((got) => {
      const hit = got.get(x.id);
      const p = hit && hit !== 'err' ? priceThen(x, hit, day) : null;
      if (p) put('closes', x.id, { day, px: p.px });
    });
  };
  const shut = closedDay(g.records);
  /** 有補記以前的買賣 */
  const past = trades.some((x) => (t.days[x.id] ?? today()) < (x.liveDay ?? today()));
  const total = read.list.length ? apply('try')({ g, a }).a.assets.reduce((s, x) => s + toTwd(x, m.fx), 0) : m.total;

  /** 存起來。回傳 false＝還有地方要改，游標已經移過去了 */
  const commit = async (): Promise<boolean> => {
    setTick((n) => n + 1);
    const row = (id: string) => document.getElementById(`u-${id}`)?.closest('.upd-r');
    const stop = bad.length
      ? row(inOrder(bad)[0].x.id)?.querySelector<HTMLElement>('input')
      : asking.length
        ? row(asking[0].x.id)?.querySelector<HTMLElement>('.how-q button')
        : early.length
          ? row(early[0].id)?.querySelector<HTMLElement>('input[type=date]')
          : unsure(q, ans)
            ? document.querySelector<HTMLElement>('.ask select')
            : null;
    stop?.focus();
    if (stop) return false;
    if (far.length) {
      const { x, e } = far[0];
      const sure = await confirm({
        title: `${gap(x.name)}真的是 ${mask(native(e.n, x.currency))}？`,
        body: `原本是 ${mask(native(x.value, x.currency))}，看看有沒有多打或少打一位。`,
        ok: '沒錯，儲存',
        no: '再看一下',
      });
      if (!sure) return false;
    }
    let now = a.assets;
    const undo = edit((d) => {
      const n = apply(uid())(d);
      now = n.a.assets;
      // 餘額沒填就是沒變；市值天天在動，沒填的還是上次那天的，不能一起算確認過。只列現金的那一種也不算
      const whole = !cash && mine.every((x) => isCashLike(x) || !(x.value > 0) || changed.some((c) => c.x.id === x.id));
      return whole ? { ...n, a: { ...n.a, refData: confirmed(n.a.refData) } } : n;
    });
    const other = ans.kind === 'swap' && q?.kind === 'trade' ? now.find((x) => x.id === ans.with) : undefined;
    const why = linked
      ? `，${spent > 0 ? '從' : '放進'}「${till!.name}」${spent > 0 ? '扣' : ''}`
      : q
        ? `，${briefOf(q, ans, a.assets)}${other ? `，現在是 ${secret(native(other.value, other.currency))}` : ''}`
        : '';
    toast(`已儲存：${tellEntries(changed, now)}${why}`, undo);
    return true;
  };
  const save = () => {
    if (count) return void commit().then((ok) => ok && onClose());
    // 數字都沒變也算確認過一次
    setA((s) => ({ refData: { ...s.refData, manualAt: Date.now() } }));
    toast('已記下：今天確認過，餘額都沒變');
    onClose();
  };
  // 重新打過，就重新選是買、是賣、還是總數
  const type = (id: string, v: string) =>
    setT(({ how: { [id]: _, ...how }, ...o }) => ({ ...o, how, text: { ...o.text, [id]: v } }));
  const start = focus ?? mine.find((x) => x.category === cats[0] && x.value > 0)?.id ?? autos[0]?.id;
  const row = (x: Asset) => (
    <Row
      key={x.id}
      x={x}
      e={entry(x.id)}
      raw={t.text[x.id] ?? ''}
      paid={t.paid[x.id] ?? ''}
      fx={m.fx}
      first={start === x.id}
      lit={focus === x.id}
      nag={tick > 0 && !!entry(x.id).ask}
      type={(v) => type(x.id, v)}
      pick={(h) => put('how', x.id, h)}
      pay={(v) => put('paid', x.id, v)}
      day={t.days[x.id] ?? today()}
      at={t.closes[x.id]?.day === t.days[x.id] ? t.closes[x.id]?.px : undefined}
      setDay={(v) => setDay(x, v)}
      shut={shut}
      y={m.now.getFullYear()}
      aim={emptied.includes(x.id) ? { on: !t.keepAim[x.id], set: (v) => put('keepAim', x.id, !v) } : undefined}
    />
  );
  // 提問、「買／賣」的選擇冒出來時，清單會變矮、這一列會變高：正在填的那一列整列要留在畫面裡
  const book = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = book.current?.closest<HTMLElement>('.sheet-b');
    if (!box) return;
    const keep = () => {
      const row = document.activeElement?.closest<HTMLElement>('.upd-r');
      if (row && box.contains(row)) row.scrollIntoView({ block: 'nearest' });
    };
    const ro = new ResizeObserver(keep);
    ro.observe(box);
    if (book.current) ro.observe(book.current);
    return () => ro.disconnect();
  }, []);

  // 指定要記哪一檔的：捲到中間，十幾列裡一眼看得到
  useEffect(() => {
    if (focus) document.getElementById(`u-${focus}`)?.closest('.upd-r')?.scrollIntoView({ block: 'center' });
  }, [focus]);

  /** 餘額 0 的收起來，要用再展開。打過字的一直看得到 */
  const idle = (x: Asset) => !x.value && !(t.text[x.id] ?? '').trim() && x.id !== start;
  const zero = a.assets.filter(idle);
  const seen = (l: Asset[]) => l.filter((x) => showZero || !idle(x));
  const hands = cats
    .map((c) => ({ c, l: seen(mine.filter((x) => x.category === c)) }))
    .filter((x) => x.l.length > 0)
    .map(({ c, l }) => (
      <section key={c}>
        <h3>
          <span className="grow">{catName(c)}</span>
        </h3>
        <div className="pairs">{l.map(row)}</div>
      </section>
    ));
  const invest = autos.length > 0 && (
    <section>
      <h3>
        <span className="grow">投資</span>
        <button
          type="button"
          className="btn sm quiet"
          title={m.closed ? `目前是 ${m.closed} 收盤` : undefined}
          aria-disabled={quoting}
          onClick={() => !quoting && void refresh()}
        >
          <RefreshCw size="1rem" className={cx(quoting && 'spin')} /> {quoting ? '更新中' : '更新價格'}
        </button>
      </h3>
      <div className="pairs">{seen(autos).map(row)}</div>
      <button type="button" className="btn quiet flush" onClick={() => open({ k: 'asset', bought: true })}>
        <Plus size="1rem" /> 買了新的一檔
      </button>
    </section>
  );
  const noBank = !mine.some((x) => x.category === CASH);

  return (
    <Sheet
      title={`${cash ? '改餘額' : isLedger ? '記一筆' : '更新市值'}${BOOK === 'wife' ? `（${BOOK_LABEL.wife}）` : ''}`}
      desc={
        isLedger
          ? `有存提款的帳戶，填新的餘額；有買賣的填股數：買\u00a0+10、賣\u00a0−10、賣光\u00a00${byHand ? '；手動的填新的市值' : ''}。沒變的不用填。${KEYS_HINT}`
          : `只填有變的就好。也可以打加減，例如 20000−3500、+30000、12.5 萬。${KEYS_HINT}`
      }
      size={autos.length > 0 && mine.length > 0 ? 'full' : 'md'}
      onClose={onClose}
      dirty={count > 0}
      say={
        asking.length
          ? `${gap(asking[0].x.name)}：選這 ${sharesText(asking[0].e.n)}\u00a0${unitOf(asking[0].x)}是買、賣，還是現在的總數`
          : !count
            ? ''
            : `${q ? `${what}${q.net > 0 ? '，錢是哪來的？先選好的是' : '，錢去哪了？先選好的是'}${briefOf(q, ans, a.assets)}。` : ''}總資產會變成 ${mask(wan(total))}`
      }
      head={
        <>
          {(byHand || !isLedger) && !cash && (
            <button
              className={isLedger ? 'icon' : 'btn sm quiet'}
              onClick={() => setPaste((v) => (v === null ? '' : null))}
              aria-pressed={paste !== null}
              aria-label="貼上"
              title="貼上「名稱 數字」，一次填好幾項"
            >
              <ClipboardPaste size={isLedger ? '1.125rem' : '1rem'} /> {!isLedger && '貼上'}
            </button>
          )}
          {isLedger && (
            <button className="btn sm quiet" onClick={() => open({ k: 'flows', tab: 'trades' })}>
              <History size="1rem" /> 買賣紀錄
            </button>
          )}
        </>
      }
      pinned={
        tick > 0 && bad.length ? (
          <Problem list={inOrder(bad).map((c) => `「${c.x.name}」${unwrap(c.e.bad as string, mask)}`)} tick={tick} />
        ) : tick > 0 && asking.length ? (
          <Problem
            list={[`${gap(asking.map((c) => c.x.name).join('、'))}還沒選是買、賣，還是現在的總數`]}
            tick={tick}
          />
        ) : tick > 0 && early.length ? (
          <Problem list={[`${gap(early.map((x) => x.name).join('、'))}的${TOO_SOON}`]} tick={tick} />
        ) : till && !bad.length && !asking.length ? (
          <div className="ask" role="group" aria-label={`${what}的錢`}>
            <span>
              {mixed
                ? `買賣${amid(what)}之後，${spent > 0 ? '還要' : '多出'}`
                : spent > 0
                  ? `買${amid(what)}花了`
                  : `${gap(what)}賣了`}{' '}
              <b className="nb">{mask(wan(Math.abs(spent)))}</b>，{spent > 0 ? '從哪裡扣？' : '放進哪裡？'}
            </span>
            <Seg
              full
              label="買賣的錢"
              value={linked ? 'till' : 'out'}
              onChange={(v) => setT((o) => ({ ...o, viaTill: v === 'till' }))}
              options={[
                {
                  v: 'till' as const,
                  label: spent > 0 ? `從「${till.name}」扣` : `放進「${till.name}」`,
                  off: after < 0,
                },
                { v: 'out' as const, label: spent > 0 ? '外面存進來的' : '拿出去用了' },
              ]}
            />
            <span className="note">
              {linked
                ? `先${read.put > 0 ? '存進' : '拿出'} ${mask(native(Math.abs(read.put), till.currency))}，再${spent > 0 ? '扣掉買的' : '加上賣的'}，「${till.name}」剩 ${mask(native(after, till.currency))}`
                : after < 0
                  ? '那個帳戶不夠付，算外面存進來的'
                  : `和存提款一起，算${net.cash + net.trade > 0 ? '外面存進來的' : '拿出去用的'}`}
            </span>
          </div>
        ) : q ? (
          <MoneyQuestion
            key={key}
            tried={tick > 0}
            q={q}
            what={what}
            mixed={mixed}
            assets={a.assets}
            value={ans}
            onChange={(v) => setPicked({ key, v })}
            canFix={trades.length > 0 && q.kind === 'trade'}
            past={past}
          />
        ) : undefined
      }
      footer={
        <>
          <div className="grow sum">
            <div className="note">總資產</div>
            <div className="nb">
              <b>
                <Unit>{mask(wan(total))}</Unit>
              </b>{' '}
              {/* 換幣別、四捨五入差的幾塊錢不用寫 */}
              {Math.abs(total - m.total) >= 10 && (
                <span className="plus">
                  <Unit>{mask(wanSigned(total - m.total))}</Unit>
                </span>
              )}
              {past && Math.abs(total - m.total) >= 10 && <span className="note">含那天到現在的漲跌</span>}
            </div>
          </div>
          <button className={cx('btn', count > 0 && 'primary')} onClick={save} data-save>
            {bad.length === 1
              ? `先改「${bad[0].x.name}」`
              : bad.length
                ? `先改 ${bad.length} 格有問題的`
                : count
                  ? `儲存 ${count} 項`
                  : '都沒變，確認過了'}
          </button>
        </>
      }
    >
      {paste !== null && (
        <div className="field">
          <label htmlFor="paste">貼上「名稱 數字」，一行一個</label>
          <textarea
            id="paste"
            className="in"
            rows={4}
            autoFocus
            placeholder={'例如\n甲銀行 25,000\n乙基金 10.5 萬'}
            value={paste}
            onChange={(e) => {
              setPaste(e.target.value);
              // 貼上的是市值；自動更新的那幾檔用股數算，不能拿市值去填
              const r = matchLines(e.target.value, a.assets);
              const auto = autos.filter((x) => x.id in r.hits);
              auto.forEach((x) => delete r.hits[x.id]);
              setMisses(r.misses);
              setIgnored(auto.map((x) => x.name));
              setT((o) => ({ ...o, text: { ...o.text, ...r.hits } }));
            }}
          />
          <span className={cx('hint', misses.length > 0 && 'bad')}>
            {misses.length
              ? `找不到：${misses.slice(0, 3).join('、')}${misses.length > 3 ? '…' : ''}。請在下面自己填。`
              : ignored.length
                ? ''
                : '對到的會自動填進下面'}
            {ignored.length > 0 &&
              `${gap(ignored.slice(0, 3).join('、'))}${ignored.length > 3 ? `等 ${ignored.length} 項` : ''}會自動更新，略過。`}
          </span>
        </div>
      )}
      {m.canAuto.length > 0 && (
        <button type="button" className="tip" onClick={() => open({ k: 'auto' })}>
          <RefreshCw size="1.125rem" />
          <span className="grow">
            <Zh>{`${autos.length > 0 ? '還有 ' : ''}${m.canAuto.length} 項可以自動更新市值，不用再自己填`}</Zh>
            <small>
              {m.canAuto
                .slice(0, 5)
                .map((x) => x.name)
                .join('、')}
              {m.canAuto.length > 5 ? '…' : ''}
            </small>
          </span>
          開啟
        </button>
      )}
      <div
        ref={book}
        className={cx('upd book', autos.length > 0 && mine.length > 0 && 'cols')}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          const el = e.target as HTMLElement;
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || el.tagName !== 'INPUT') return;
          e.preventDefault();
          // 還沒選買賣的先停在選項上，其他的跳下一格
          const chip = el
            .closest('.upd-r')
            ?.querySelector<HTMLElement>('.how-q:not(:has([aria-pressed="true"])) .seg button');
          if (chip) return chip.focus();
          const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input')];
          const n = all[all.indexOf(el as HTMLInputElement) + 1];
          if (n) n.focus();
          else document.querySelector<HTMLButtonElement>('[data-save]')?.focus();
        }}
      >
        <div>
          {hands}
          {noBank && (
            <p className="note">
              <Zh>還沒有現金帳戶。加一個，買賣的錢才有地方進出。</Zh>
            </p>
          )}
          <button type="button" className="btn quiet flush" onClick={() => open({ k: 'asset', category: CASH })}>
            <Plus size="1rem" /> 新增現金帳戶
          </button>
        </div>
        {invest && <div>{invest}</div>}
      </div>
      {zero.length > 0 && (
        <button
          type="button"
          className="btn quiet flush"
          aria-expanded={showZero}
          onClick={() => setShowZero(!showZero)}
        >
          {showZero ? <ChevronUp size="1rem" /> : <ChevronDown size="1rem" />}
          {showZero ? '收起餘額 0 的' : `另外 ${zero.length} 項餘額是 0`}
        </button>
      )}
    </Sheet>
  );
}
