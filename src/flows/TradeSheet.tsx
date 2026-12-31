import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { toTwd } from '../data/alloc';
import { closedDay } from '../data/calc';
import { acctName } from '../data/close';
import {
  acctOf,
  badTrade,
  canReseat,
  editTrade,
  laterTrades,
  lockedTrade,
  removeTrade,
  stuckTrade,
} from '../data/edit';
import { closedNote, TOO_SOON } from '../data/entry';
import { gap, isDay, monthName, native, parseAmount, secret, today, wan, ymdOf } from '../data/format';
import { hostOf } from '../data/ops';
import { parseShares, priceText, sharesText } from '../data/quotes';
import { paidFrom } from '../data/trades';
import { unitOf } from '../data/ticker';
import { CASH, type Trade } from '../data/types';
import { AmountField, Field, Problem, Sheet, Zh, confirm, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

/** 為什麼不能改，還有可以怎麼辦 */
const why = (t: Trade, kind: ReturnType<typeof lockedTrade>, y: number) =>
  kind === 'closed'
    ? `${monthName(t.date.slice(0, 7), y)}已經月結，那個月的數字定了，這筆不能再改。股數不對，到「核對股數和成本」更正；金額不對，到「記一筆」改帳戶的餘額`
    : kind === 'wait'
      ? '這一筆的股數和錢還沒從另一台裝置同步過來，等一下再改'
      : kind === 'gone'
        ? '這一檔已經不在帳裡，不能改'
        : kind === 'turned'
          ? '這一檔後來重新設定過自動更新，之前的買賣不能再改。股數不對的話，到「核對股數和成本」更正'
          : kind === 'lost'
            ? '記這筆的時候同時改了好幾個帳戶，不知道錢該退到哪裡，所以不能改。要更正的話，到「記一筆」直接填現在的餘額，股數到「核對股數和成本」改'
            : '帳裡沒有現金帳戶可以退，先新增一個';
export const kindOf = (t: Trade) => (!t.qty ? '股息' : t.qty > 0 ? '買' : '賣');

/** 改一筆買賣：股數、實際花了（拿回）多少、哪一天、用哪個帳戶。改完，股數和帳戶的餘額一起跟著動 */
export default function TradeSheet({
  t,
  onBack,
  onOpen,
}: {
  t: Trade;
  onBack: () => void;
  /** 改看另一筆 */ onOpen: (id: string) => void;
}) {
  const { a, g, m, edit, open } = useApp();
  const mask = useMask();
  const y = m.now.getFullYear();
  const x = a.assets.find((q) => q.id === t.asset);
  const unit = x ? unitOf(x) : '股';
  const books = { g, a };
  const lock = lockedTrade(books, t);
  /** 按了刪除、可是後來又用掉了：先告訴他是哪幾筆 */
  const [blocked, setBlocked] = useState(false);
  const later = laterTrades(books, t).slice(0, 3);
  // 金額用原幣填，跟成交單一樣；換算成台幣用當時的匯率
  const usd = t.currency === 'USD';
  const rate = usd ? (hostOf(x?.ops, t.id)?.fx ?? m.fx) : 1;
  // 台幣記到整數，換回原幣會差一兩分：和「股數 × 成交價」只差在這裡的，就用乘出來的
  const exact = Math.abs(t.qty) * (t.px ?? 0);
  const rough = Math.abs(t.twd) / rate;
  const cost = Math.abs(exact - rough) * rate < 1 ? exact : rough;
  const was = { qty: Math.abs(t.qty), paid: Math.round(cost * 100) / 100 };
  const [count, setCount] = useState(String(was.qty));
  const [paid, setPaid] = useState(String(was.paid));
  const [date, setDate] = useState(t.date);
  /** 錢從哪個帳戶進出。用外面的錢買的、拿出去用掉的就沒有 */
  const home = acctOf(a.assets, t);
  const banks = a.assets.filter((z) => z.category === CASH);
  const [bank, setBank] = useState(home?.id ?? '');
  const next = home && bank !== home.id ? banks.find((z) => z.id === bank) : undefined;
  const [tick, setTick] = useState(0);
  const q = t.qty ? parseShares(count) : 0;
  const n = parseAmount(paid);
  const kind = kindOf(t);
  const noDate = !isDay(date) || date > today();
  const early = !noDate && date <= closedDay(g.records);
  const changed = date !== t.date;
  const to = { qty: q ?? 0, twd: (n ?? 0) * rate, date, ...(next ? { acct: next.id } : {}) };
  const bad = q !== null && n !== null ? badTrade(books, t, to) : null;
  const errors = [
    t.qty !== 0 && !(q !== null && q > 0) && `${unit}數${count.trim() ? '看不懂，寫法像 10、3.5' : '還沒填'}`,
    !(n !== null && n > 0) && (paid.trim() ? '金額看不懂，寫法像 6 萬、60000' : '金額還沒填'),
    noDate && (isDay(date) ? TOO_SOON : '日期還沒選'),
    bad === 'shares' && `手上沒有那麼多${unit}可以賣`,
    bad === 'cash' && '現金帳戶的餘額不夠扣',
    bad === 'moved' &&
      (t.twd > 0 ? `「${next?.name}」的餘額不夠扣` : `「${home?.name}」裡的這筆錢已經用掉了，換不過去`),
  ].filter(Boolean) as string[];
  const same = q === was.qty && n === was.paid && date === t.date && !next;
  const save = () => {
    setTick((v) => v + 1);
    if (errors.length) return;
    if (!same)
      toast(
        `已儲存：${gap(t.name)}${kind}${t.qty ? ` ${secret(sharesText(q as number))}\u00a0${unit}` : ''}，${t.twd > 0 ? '花了' : '拿回'} ${secret(native(n as number, t.currency))}${changed ? `，日期 ${ymdOf(date, y)}` : ''}${next ? `，改${t.twd > 0 ? `從「${next.name}」扣` : `放進「${next.name}」`}` : ''}`,
        edit((d) => editTrade(d, t.id, to))
      );
    onBack();
  };
  const remove = async () => {
    if (stuckTrade(books, t)) return setBlocked(true);
    const yes = await confirm({
      title: '刪掉這筆紀錄？',
      body: `${t.qty ? '股數和' : ''}錢都會退回去，像沒發生過。`,
      ok: '刪掉',
      no: '不要刪',
      danger: true,
    });
    if (!yes) return;
    toast(
      `已刪除，${t.qty ? '股數和' : ''}錢都退回去了`,
      edit((d) => removeTrade(d, t.id))
    );
    onBack();
  };
  const acct = a.assets.find((z) => z.id === t.acct);
  /** 錢從哪來、去哪了 */
  const from = acct
    ? `，${t.twd > 0 ? `從「${acct.name}」扣` : `放進「${acct.name}」`}`
    : paidFrom(g, t) === 'flow'
      ? `，${t.twd > 0 ? '用外面存進來的錢' : '錢拿出去用了'}`
      : '';
  // 少拿回的錢，那個帳戶現在不夠扣：說清楚差的從哪裡來
  const less = (t.twd > 0 ? 1 : -1) * Math.round(to.twd) - t.twd - (home ? toTwd(home, rate) : 0);
  const spill =
    home && !next && !bad && less >= 1 && t.twd !== 0 && n !== null
      ? `「${home.name}」不夠扣，差的 ${mask(wan(less))}從別的現金帳戶扣`
      : undefined;
  return (
    <Sheet
      title={`${kind} ${t.name}`}
      desc={`${ymdOf(t.date, y)}${t.auto ? '，定期定額' : ''}${from}`}
      onClose={onBack}
      dirty={!lock && !same}
      pinned={
        lock ? (
          <div className="ask">
            <span>
              <Zh>{why(t, lock, y)}。</Zh>
            </span>
            {lock === 'closed' && t.qty !== 0 && (
              <button className="link self" onClick={() => open({ k: 'counts' })}>
                核對股數和成本
              </button>
            )}
          </div>
        ) : blocked ? (
          <div className="ask">
            <span>
              {t.qty > 0 ? `這次買的${unit}數後來賣掉了，整筆刪不掉。` : '這筆錢後來用掉了，整筆刪不掉。'}
              {later.length > 0 && '要刪的話，先刪後來的：'}
            </span>
            {later.map((l) => (
              <button key={l.id} className="link self" onClick={() => onOpen(l.id)}>
                {ymdOf(l.date, y)} {kindOf(l)} {l.name}
                {l.qty ? ` ${mask(sharesText(Math.abs(l.qty)))}\u00a0${unit}` : ''}
              </button>
            ))}
          </div>
        ) : tick > 0 && errors.length ? (
          <Problem list={errors} tick={tick} />
        ) : undefined
      }
      footer={
        lock ? undefined : (
          <>
            <button className="btn quiet danger" onClick={() => void remove()}>
              <Trash2 size="1rem" /> 刪除
            </button>
            <div className="end">
              <button className="btn primary" onClick={save}>
                儲存
              </button>
            </div>
          </>
        )
      }
    >
      {lock ? (
        <dl className="facts">
          {t.qty !== 0 && (
            <div className="fact">
              <dt>{unit}數</dt>
              <dd>{mask(sharesText(was.qty))}</dd>
            </div>
          )}
          <div className="fact">
            <dt>{t.twd > 0 ? '花了' : '拿回'}</dt>
            <dd>{mask(native(was.paid, t.currency))}</dd>
          </div>
        </dl>
      ) : (
        <form
          className="stack form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {t.qty !== 0 && (
            <AmountField
              label={`${kind}了幾${unit}`}
              value={count}
              onChange={setCount}
              unit={unit}
              parse={parseShares}
              tail
              big
              first
              was={was.qty}
              echo={(v) =>
                n && v ? (
                  <>
                    一{unit === '單位' ? '單位' : unit} {priceText(n / v)}
                  </>
                ) : undefined
              }
              invalid={tick > 0 && !(q !== null && q > 0)}
            />
          )}
          <div className="g2">
            <AmountField
              label={!t.qty ? '入帳多少' : t.twd > 0 ? '實際花了' : '實際拿回'}
              value={paid}
              onChange={setPaid}
              unit={usd ? 'US$' : 'NT$'}
              first={!t.qty}
              was={was.paid}
              min={0.01}
              hint={spill ?? (usd ? `約 ${mask(wan((n ?? 0) * rate))}` : undefined)}
              invalid={tick > 0 && !(n !== null && n > 0)}
            />
            <Field
              label="哪一天"
              bad={noDate}
              hint={noDate && isDay(date) ? TOO_SOON : early && changed ? closedNote(date) : undefined}
            >
              {(id) => (
                <input
                  id={id}
                  className="in"
                  type="date"
                  max={today()}
                  value={date}
                  aria-invalid={noDate}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
          </div>
          {canReseat(books, t) && banks.length > 1 && (
            <Field label={t.twd > 0 ? '從哪個帳戶扣' : '放進哪個帳戶'}>
              {(id) => (
                <select id={id} className="in" value={bank} onChange={(e) => setBank(e.target.value)}>
                  {banks.map((z) => (
                    <option key={z.id} value={z.id}>
                      {acctName(z)}（{mask(native(z.value, z.currency))}）
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <p className="note">
            <Zh>
              {home
                ? `改了之後，${t.qty ? `${unit}數和` : ''}${next ? '兩個帳戶' : `「${home.name}」`}的餘額會一起跟著改。`
                : `改了之後，${t.qty ? `${unit}數和` : ''}存提款會一起跟著改。`}
            </Zh>
          </p>
          <button type="submit" hidden />
        </form>
      )}
    </Sheet>
  );
}
