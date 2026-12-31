import { useState } from 'react';
import { useApp } from '../ctx';
import { acctName, cashFor, mainCash } from '../data/close';
import { orderKey, type Books } from '../data/edit';
import { TOO_SOON } from '../data/entry';
import { addDays, dayOf, digits, native, parseAmount, secret, today, wan } from '../data/format';
import { isAuto } from '../data/qty';
import { applyDone, cashMoves, orderFlow, type DoneRow } from '../data/quick';
import { parseShares, sharesText } from '../data/quotes';
import { unitOf } from '../data/ticker';
import { CASH, type Asset, type Currency, type Order } from '../data/types';
import { Field, Seg, Sheet, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

interface Line extends DoneRow {
  x: Asset;
  o: Order['list'][number];
  bad: boolean;
  /** 手上沒有那麼多可以賣 */
  over: boolean;
}
const readCount = (s: string | undefined, or: number, parse: (s: string) => number | null) => {
  const n = s?.trim() ? parse(s) : or;
  return { n: n ?? 0, bad: n === null || n < 0 };
};
/** 成交後更新：沒成交的取消勾選，股數或金額和試算不同就改成實際的。錢的部分自動算到現金 */
export default function DoneSheet({
  order,
  onClose,
  onDone,
}: {
  order: Order;
  onClose: () => void;
  onDone: () => void;
}) {
  const { a, g, m, edit } = useApp();
  const mask = useMask();
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [count, setCount] = useState<Record<string, string>>({});
  const [paid, setPaid] = useState<Record<string, string>>({});
  const rows = order.list.flatMap((o): Line[] => {
    const x = a.assets.find((y) => y.id === o.id);
    if (!x) return [];
    const rate = x.currency === 'USD' ? m.fx : 1;
    const sign = o.twd < 0 ? -1 : 1;
    const auto = isAuto(x) && !!x.livePx && !!o.qty;
    const c = auto ? readCount(count[x.id], Math.abs(o.qty as number), parseShares) : null;
    const est = c ? c.n * (x.livePx as number) : Math.abs(o.twd) / rate;
    const p = readCount(paid[x.id], est, parseAmount);
    const over = sign < 0 && !!c && c.n > (x.liveQty as number) + 1e-9;
    const bad = !!c?.bad || p.bad || over;
    return [{ id: x.id, x, o, sign, ...(c ? { qty: c.n } : {}), twd: p.n * rate, bad, over }];
  });
  const on = rows.filter((r) => !off[r.x.id]);
  const got = on.reduce((s, r) => s - r.sign * r.twd, 0);
  /* 存錢進來：這筆錢可能早就記過存款了，再算一次總資產會多出來；拿錢出去：也可能先留在帳裡 */
  const since = addDays(dayOf(new Date(order.at)), -14);
  const had = g.flows.some(
    (f) => f.date >= since && f.amount * order.flow > 0 && Math.abs(f.amount / order.flow - 1) <= 0.1
  );
  const [inside, setInside] = useState(had);
  const flow = orderFlow(order, on.length, inside);
  const left = got + flow;
  const short = left < -1 && m.totals.cash + left < -1;
  const bad = on.some((r) => r.bad);
  const wait = rows.length - on.length;
  const [day, setDay] = useState(today);
  const soon = day > today();
  /* 錢從哪個帳戶進出：存錢進來買的，錢在主要的帳戶裡；其他的用上次那個、再看幣別 */
  const banks = a.assets.filter((x) => x.category === CASH);
  const [via, setVia] = useState<Partial<Record<Currency, string>>>({});
  const acctOf = (x: Asset) =>
    via[x.currency] ?? (order.flow > 0 && !inside ? mainCash(a.assets)?.id : cashFor(a.assets, x)?.id);
  const money = [...new Set(on.map((r) => r.x.currency))];
  const rest = rows.filter((r) => off[r.x.id]).map((r) => r.o);
  const run = (d: Books, op?: string) => applyDone(d, order, on, { flow, left: rest, day, acct: acctOf }, op);
  /** 存了之後每個帳戶多多少、少多少 */
  const moved = bad || short ? [] : cashMoves(a.assets, run({ g, a }, 'try').a.assets, m.fx);
  const save = () => {
    const sum = moved.map((x) => `「${x.name}」${x.d > 0 ? '多' : '少'} ${secret(wan(Math.abs(x.d)))}`).join('、');
    toast(
      `已更新 ${on.length} 筆${sum && `，${sum}`}${rest.length ? `。還沒成交的 ${rest.length} 筆先留著` : ''}`,
      edit((d) => run(d, orderKey(order)))
    );
    onDone();
  };
  return (
    <Sheet
      title="成交了哪些？"
      desc="沒成交的取消勾選，會繼續留著。股數和金額先照試算的填好，跟成交單不同就改。"
      onClose={onClose}
      dirty={[count, paid, off].some((o) => Object.values(o).some(Boolean))}
      pinned={
        <>
          {order.flow !== 0 && (
            <div className="ask" role="group" aria-label="這筆錢">
              <span>
                {order.flow > 0 ? '用來買的' : '賣掉的'} <b className="nb">{mask(wan(Math.abs(order.flow)))}</b>
                {order.flow > 0 ? '是哪裡的錢？' : '要怎麼用？'}
              </span>
              <Seg
                full
                label="這筆錢"
                value={inside ? 'in' : 'out'}
                onChange={(v) => setInside(v === 'in')}
                options={
                  order.flow > 0
                    ? [
                        { v: 'out' as const, label: '外面存進來的' },
                        { v: 'in' as const, label: '已經在帳裡的現金' },
                      ]
                    : [
                        { v: 'out' as const, label: '拿出去用了' },
                        { v: 'in' as const, label: '先留在帳裡' },
                      ]
                }
              />
              {had && order.flow > 0 && (
                <span className="note">最近已經記過一筆差不多的存款，所以先選「已經在帳裡的現金」</span>
              )}
            </div>
          )}
          {short && (
            <div className="warnbox act">錢對不起來：現金會少 {mask(wan(-left))}。檢查一下是不是有哪一筆還沒成交。</div>
          )}
          {(flow !== 0 || moved.length > 0) && (
            <div className="result">
              {flow !== 0 && (
                <span>
                  {flow < 0 ? '拿出去' : '存進來'} <b className="nb">{mask(wan(Math.abs(flow)))}</b>
                </span>
              )}
              {moved.map((x) => (
                <span key={x.name}>
                  「{x.name}」{x.d > 0 ? '多' : '少'} <b className="nb">{mask(wan(Math.abs(x.d)))}</b>
                </span>
              ))}
            </div>
          )}
        </>
      }
      footer={
        <div className="end">
          <button className="btn primary" disabled={bad || short || soon || (!on.length && !flow)} onClick={save}>
            更新 {on.length} 筆{wait > 0 && on.length > 0 ? `，留 ${wait} 筆` : ''}
          </button>
        </div>
      }
    >
      {on.length > 0 && (
        <div className="g2 one-m">
          <Field label="哪一天成交" bad={soon} hint={soon ? TOO_SOON : undefined}>
            {(i, h) => (
              <input
                id={i}
                className="in"
                type="date"
                min={`${m.cur}-01`}
                max={today()}
                aria-describedby={h}
                aria-invalid={soon}
                value={day}
                onChange={(e) => setDay(e.target.value || today())}
              />
            )}
          </Field>
          {banks.length > 1 &&
            money.map((c) => (
              <Field key={c} label={`${money.length > 1 ? (c === 'USD' ? '美元' : '台幣') : '錢'}用哪個帳戶收付`}>
                {(i) => (
                  <select
                    id={i}
                    className="in"
                    value={acctOf(on.find((r) => r.x.currency === c)!.x) ?? ''}
                    onChange={(e) => setVia((o) => ({ ...o, [c]: e.target.value }))}
                  >
                    {banks.map((x) => (
                      <option key={x.id} value={x.id}>
                        {acctName(x)}（{mask(native(x.value, x.currency))}）
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ))}
        </div>
      )}
      <div className="upd fill">
        {rows.map((r) => {
          const { x, qty, twd, sign } = r;
          const use = !off[x.id];
          const act = sign < 0 ? '賣' : '買';
          const unit = unitOf(x);
          const usd = x.currency === 'USD';
          return (
            <div className={cx('upd-r', !use && 'off')} key={x.id}>
              <label className="tick">
                <input
                  type="checkbox"
                  checked={use}
                  aria-label={`${act} ${x.name} 有成交`}
                  onChange={(e) => setOff((o) => ({ ...o, [x.id]: !e.target.checked }))}
                />
              </label>
              <span className="grow">
                <span className={cx('side-t', sign < 0 ? 'sell' : 'buy')}>{act}</span> <b>{x.name}</b>
              </span>
              <span className="r nb mut">
                {r.over ? (
                  <span className="bad">
                    只有 {mask(sharesText(x.liveQty as number))} {unit}
                  </span>
                ) : r.bad ? (
                  <span className="bad">看不懂</span>
                ) : (
                  mask(wan(twd))
                )}
              </span>
              {use && (
                <div className="pair2">
                  {qty !== undefined && (
                    <div className={cx('affix end', unit.length > 1 && 'wide')}>
                      <span>{unit}</span>
                      <input
                        className="in"
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={`${act} ${x.name} 幾${unit}`}
                        value={count[x.id] ?? mask(sharesText(Math.abs(r.o.qty as number)))}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setCount((o) => ({ ...o, [x.id]: e.target.value }))}
                      />
                    </div>
                  )}
                  <div className="affix">
                    <span>{usd ? 'US$' : 'NT$'}</span>
                    <input
                      className="in"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`${act} ${x.name} 的成交金額`}
                      value={paid[x.id] ?? mask(digits(twd / (usd ? m.fx : 1), usd ? 2 : 0))}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setPaid((o) => ({ ...o, [x.id]: e.target.value }))}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
