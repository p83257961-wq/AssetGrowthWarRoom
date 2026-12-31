import { useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronRight, History, X } from 'lucide-react';
import { useApp } from '../ctx';
import { toTwd } from '../data/alloc';
import { closedDay } from '../data/calc';
import { acctName, isCashLike, mainCash, typedAt } from '../data/close';
import { addFlow, closedInto } from '../data/edit';
import { closedNote, TOO_SOON } from '../data/entry';
import { dayOf, isDay, mdOf, monthName, native, parseAmount, secret, today, wan, ymdOf } from '../data/format';
import { withGone } from '../data/fuse';
import { hostOf, soldGains } from '../data/ops';
import { paidFrom } from '../data/trades';
import { signedFlow } from '../data/quick';
import { priceText, sharesText } from '../data/quotes';
import { unitOf } from '../data/ticker';
import type { Flow, Trade } from '../data/types';
import { AmountField, Amt, Field, GIVE_UP, Problem, Seg, Sheet, confirm, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';
import FlowSheet, { sideOf } from './FlowSheet';
import TradeSheet, { kindOf } from './TradeSheet';

type Tab = 'flows' | 'trades';
const KEEP = 12;

/** 存提款，和自動或手動記過的買賣。兩張清單長得一樣，右上角互相切換 */
export default function FlowsSheet({
  tab: start = 'flows',
  asset,
  onClose,
}: {
  tab?: Tab;
  /** 只看這一檔的買賣 */
  asset?: string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(start);
  /** 從存提款點過來，直接打開那一筆買賣 */
  const [one, setOne] = useState<string>();
  return tab === 'flows' ? (
    <Flows onTrades={(id) => (setOne(id), setTab('trades'))} onClose={onClose} />
  ) : (
    <Trades onFlows={() => setTab('flows')} asset={asset} open={one} onClose={onClose} />
  );
}

function Flows({ onTrades, onClose }: { onTrades: (id?: string) => void; onClose: () => void }) {
  const { a, g, m, edit, open } = useApp();
  const mask = useMask();
  const [dir, setDir] = useState<'out' | 'in'>('in');
  const [raw, setRaw] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [where, setWhere] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [one, setOne] = useState<string | null>(null);
  const [twice, setTwice] = useState(false);
  const [all, setAll] = useState(false);
  const n = parseAmount(raw);
  const y = m.now.getFullYear();
  const noDate = !isDay(date);
  const late = !noDate && date > today();
  const ok = !!n && n > 0 && !noDate && !late;

  /* 錢放進哪個帳戶、從哪個帳戶拿：順手改餘額，總資產和存提款才對得起來 */
  const accounts = a.assets.filter(isCashLike);
  const enough = (id?: string) => accounts.some((x) => x.id === id && toTwd(x, m.fx) >= (n ?? 0));
  const main = mainCash(a.assets)?.id ?? '';
  /** 主要那個帳戶的餘額是哪一天填的 */
  const seen = accounts.find((x) => x.id === main);
  const seenAt = seen ? typedAt(seen, a.refData) : 0;
  // 補記更早以前的，那時候填的餘額多半已經含這一筆了
  const done = !!seenAt && date < today() && date <= dayOf(new Date(seenAt));
  const payer = enough(main) ? main : (accounts.find((x) => enough(x.id))?.id ?? main);
  const acct = where ?? (done ? '' : dir === 'in' ? main : payer);
  const short = dir === 'out' && acct !== '' && !enough(acct);
  const bank = accounts.find((x) => x.id === acct);

  const last = closedDay(g.records);
  // 那天已經月結過了：餘額早就改好的，併進那個月；現在才改的，從月結的隔天開始算
  const shut = ok && date <= last;
  const back = shut && !acct ? closedInto(g.records, date) : undefined;
  const amount = signedFlow(dir, n ?? 0);
  /** 同一天、同一個金額已經記過：多半是忘了自己記過 */
  const same = ok && g.flows.some((f) => f.date === date && Math.abs(f.amount - amount) < 1);
  const errors = [
    raw.trim() === '' ? '金額還沒填' : n === null ? '金額看不懂，寫法像 6 萬、60000' : n <= 0 && '金額要大於 0',
    noDate ? '日期還沒選' : late && TOO_SOON,
    short && '這個帳戶的餘額不夠，換一個，或選「餘額已經改好了」',
  ].filter(Boolean) as string[];
  const add = (sure = false) => {
    setTick((x) => x + 1);
    if (!ok || short) return;
    if (same && !sure) return setTwice(true);
    toast(
      `已記下：${dir === 'in' ? '存進來' : '拿出去'} ${secret(wan(n))}${bank ? `，${dir === 'in' ? '放進' : '從'}「${bank.name}」${dir === 'in' ? '' : '扣'}` : ''}${back ? `，${monthName(back.month, y)}的報酬也重算了` : ''}`,
      edit((d) => addFlow(d, { day: date, amount, note: note.trim(), acct: acct || undefined }))
    );
    onClose();
  };
  // 同一天的，後記的在上面
  const at = (f: Flow) => f.o ?? f.w ?? 0;
  const list = [...g.flows].sort((p, q) => q.date.localeCompare(p.date) || at(q) - at(p));
  const now = list.find((f) => f.id === one);
  const whenText = late
    ? TOO_SOON
    : back
      ? `會併進 ${monthName(back.month, y)}的月結`
      : shut && acct
        ? closedNote(date)
        : undefined;

  /** 要用一筆錢、帳戶裡不夠：帶著金額去試算。成交之後那邊會一起記，這裡就不用再記 */
  const raise = () => {
    onClose();
    open({ k: 'plan', mode: 'withdraw', amount: n && n > 0 ? n : undefined });
  };
  const dirty = raw.trim() !== '' || note.trim() !== '';
  const leave = async () => {
    if (!dirty || (await confirm(GIVE_UP))) onTrades();
  };

  return (
    <>
      <Sheet
        title="存提款"
        desc="從外面存進來、或拿出去用的錢。記了才分得出是投資賺賠，還是你自己存提款。"
        onClose={onClose}
        dirty={dirty}
        head={
          <button className="btn sm quiet" onClick={() => void leave()}>
            <History size="1rem" /> 買賣紀錄
          </button>
        }
        pinned={
          twice ? (
            <div className="ask" role="group" aria-label="這一筆記過了嗎">
              <span>
                {ymdOf(date, y)} 已經記過一筆{dir === 'in' ? '存進來' : '拿出去'}{' '}
                <b className="nb">{mask(wan(Math.abs(amount)))}</b>，要再記一筆嗎？
              </span>
              <div className="two">
                <button className="btn" onClick={() => add(true)}>
                  是另外一筆
                </button>
                <button className="btn primary" onClick={onClose}>
                  記過了，不用
                </button>
              </div>
            </div>
          ) : tick > 0 && errors.length ? (
            <Problem list={errors} tick={tick} />
          ) : short ? (
            <div className="warnbox act">
              這個帳戶的餘額不夠，換一個，或選「餘額已經改好了」。
              {m.hasTargets && (
                <button className="link" onClick={raise}>
                  算算看要賣什麼
                </button>
              )}
            </div>
          ) : undefined
        }
        footer={
          twice ? undefined : (
            <div className="end">
              <button className="btn primary" onClick={() => add()}>
                記下來
              </button>
            </div>
          )
        }
      >
        <form
          className="stack form"
          onChange={() => setTwice(false)}
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Seg<'in' | 'out'>
            full
            label="方向"
            value={dir}
            onChange={setDir}
            options={[
              { v: 'in', label: '存進來' },
              { v: 'out', label: '拿出去' },
            ]}
          />
          <AmountField
            label="金額"
            value={raw}
            onChange={setRaw}
            first
            big
            min={0.01}
            invalid={tick > 0 && !(n && n > 0)}
            placeholder={dir === 'in' ? '例如 6 萬' : '例如 50 萬'}
          />
          {dir === 'out' && !short && m.hasTargets && m.totals.cash < m.totals.investable && (
            <button type="button" className="link self" onClick={raise}>
              要賣投資來湊？算算看要賣什麼
            </button>
          )}
          <div className="g2">
            <Field label="日期" bad={noDate || late} hint={whenText}>
              {(id, h) => (
                <input
                  id={id}
                  className="in"
                  type="date"
                  max={today()}
                  value={date}
                  aria-describedby={h}
                  aria-invalid={noDate || late}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
            <Field label="備註（選填）">
              {(id) => (
                <input
                  id={id}
                  className="in"
                  value={note}
                  maxLength={30}
                  placeholder={dir === 'in' ? '例如薪水、分紅' : '例如買房'}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
          </div>
          {accounts.length > 0 && (
            <Field
              label={dir === 'in' ? '放進哪個帳戶' : '從哪個帳戶拿'}
              hint={
                acct
                  ? '餘額會一起改'
                  : done && where === null
                    ? `餘額是 ${mdOf(new Date(seenAt))} 填的，應該已經含這筆。還沒含的話，選一個帳戶`
                    : '只記這筆，餘額不動'
              }
            >
              {(id, h) => (
                <select
                  id={id}
                  className="in"
                  value={acct}
                  aria-describedby={h}
                  onChange={(e) => setWhere(e.target.value)}
                >
                  {accounts.map((x) => (
                    <option key={x.id} value={x.id}>
                      {acctName(x)}（{mask(native(x.value, x.currency))}）
                    </option>
                  ))}
                  <option value="">餘額已經改好了</option>
                </select>
              )}
            </Field>
          )}
          <button type="submit" hidden />
        </form>
        {list.length > 0 && (
          <section>
            <h3 className="sub-h">記過的</h3>
            <ul className="log tap">
              {(all ? list : list.slice(0, KEEP)).map((f) => (
                <li key={f.id}>
                  <button onClick={() => setOne(f.id)}>
                    <span className="day">{ymdOf(f.date, y)}</span>
                    <span className="what">
                      <span>
                        <b>{f.note || sideOf(f)}</b>
                      </span>
                      {(f.acct || f.note) && (
                        <small>
                          {[f.note && sideOf(f), a.assets.find((x) => x.id === f.acct)?.name]
                            .filter(Boolean)
                            .join('，')}
                        </small>
                      )}
                    </span>
                    <span className="r">
                      <Amt v={f.amount} signed />
                    </span>
                    <span className="sr">，看明細或修改</span>
                    <ChevronRight size="1rem" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {!all && list.length > KEEP && (
              <button className="btn quiet flush" onClick={() => setAll(true)}>
                看更早的 {list.length - KEEP} 筆 <ChevronDown size="1rem" />
              </button>
            )}
          </section>
        )}
      </Sheet>
      {now && <FlowSheet f={now} onBack={() => setOne(null)} onTrade={onTrades} />}
    </>
  );
}

function Trades({
  onFlows,
  asset,
  open: first,
  onClose,
}: {
  onFlows: () => void;
  asset?: string;
  open?: string;
  onClose: () => void;
}) {
  const { a, g, m, open } = useApp();
  const mask = useMask();
  const [all, setAll] = useState(false);
  const [only, setOnly] = useState(asset);
  const [one, setOne] = useState<string | null>(first ?? null);
  const y = m.now.getFullYear();
  /** 每一筆賣掉的賺賠多少，有填平均成本的才算得出來 */
  const gains = useMemo(() => new Map(withGone(a).map((x) => [x.id, soldGains(x)])), [a]);
  const gainOf = (t: Trade) => {
    const x = t.qty < 0 ? withGone(a).find((q) => q.id === t.asset) : undefined;
    const o = x && hostOf(x.ops, t.id);
    return o && gains.get(t.asset)?.get(o.id);
  };
  // 兩台各賣了一次同一批、整筆都是多的，不列（見 matchTrades）
  const mine = g.trades.filter((t) => (t.qty || t.twd) && (!only || t.asset === only));
  const list = all ? mine : mine.slice(0, KEEP);
  const name = a.assets.find((q) => q.id === only)?.name ?? mine[0]?.name ?? '';
  const unit = (t: Trade) => {
    const x = a.assets.find((q) => q.id === t.asset);
    return x ? unitOf(x) : '股';
  };
  const now = g.trades.find((t) => t.id === one);
  const sum = (f: (t: Trade) => boolean) => mine.filter(f).reduce((s, t) => s + Math.abs(t.twd), 0);
  /** 今年賣掉的一共賺賠多少，和有幾筆不知道成本 */
  const sold = mine.filter((t) => t.qty < 0 && t.date.startsWith(String(y))).map(gainOf);
  const known = sold.filter((v): v is number => v !== undefined);
  return (
    <>
      <Sheet
        title="買賣紀錄"
        desc="買賣、定期定額和股息都會自動留一筆。點一筆可以改股數、金額、日期，或刪掉。"
        onClose={onClose}
        head={
          <button className="btn sm quiet" onClick={onFlows}>
            <ArrowLeftRight size="1rem" /> 存提款
          </button>
        }
        footer={
          <div className="end">
            <button className="btn primary" onClick={() => open({ k: 'update' })}>
              記一筆買賣
            </button>
          </div>
        }
      >
        {only && (
          <div className="chips">
            <span className="note">只看</span>
            <button className="chip" onClick={() => setOnly(undefined)} aria-label={`不要只看 ${name}`}>
              {name} <X size=".8125rem" />
            </button>
            {mine.length > 0 && (
              <span className="note">
                一共買 {mask(wan(sum((t) => t.qty > 0)))}、賣 {mask(wan(sum((t) => t.qty < 0)))}
                {mine.some((t) => !t.qty) && `、股息 ${mask(wan(sum((t) => !t.qty)))}`}
              </span>
            )}
          </div>
        )}
        {known.length > 0 && (
          <div className="result">
            <span>
              今年賣掉的，{known.reduce((t, v) => t + v, 0) >= 0 ? '賺' : '賠'}{' '}
              <b className={cx('nb', known.reduce((t, v) => t + v, 0) >= 0 ? 'up' : 'down')}>
                {mask(wan(Math.abs(known.reduce((t, v) => t + v, 0))))}
              </b>
            </span>
            {sold.length > known.length && <span>另外 {sold.length - known.length} 筆沒填成本，算不出來</span>}
          </div>
        )}
        {!list.length ? (
          <p className="note">
            {only ? '這一檔還沒有買賣紀錄。' : '還沒有買賣紀錄。從現在開始，每次在「記一筆」改股數都會留下來。'}
          </p>
        ) : (
          <ul className="log tap">
            {list.map((t) => (
              <li key={t.id}>
                <button onClick={() => setOne(t.id)}>
                  <span className="day">{ymdOf(t.date, y)}</span>
                  <span className="what">
                    <span>
                      <span className={cx('side-t', t.qty > 0 ? 'buy' : t.qty < 0 && 'sell')}>{kindOf(t)}</span>{' '}
                      <b>{t.name}</b>
                    </span>
                    <small>
                      {t.qty !== 0 && (
                        <>
                          {mask(sharesText(Math.abs(t.qty)))} {unit(t)}
                          {t.px ? ` × ${priceText(t.px)}` : ''}
                          {gainOf(t) !== undefined &&
                            `，${(gainOf(t) as number) >= 0 ? '賺' : '賠'} ${mask(wan(Math.abs(gainOf(t) as number)))}`}
                        </>
                      )}
                      {t.auto && `${t.qty ? '，' : ''}定期定額`}
                      {paidFrom(g, t) === 'flow' &&
                        `${t.qty || t.auto ? '，' : ''}${t.twd > 0 ? '外面的錢' : '拿出去用了'}`}
                    </small>
                  </span>
                  <span className="r">
                    <Amt v={-t.twd} signed />
                  </span>
                  <span className="sr">，看明細或修改</span>
                  <ChevronRight size="1rem" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {!all && mine.length > KEEP && (
          <button className="btn quiet flush" onClick={() => setAll(true)}>
            看更早的 {mine.length - KEEP} 筆 <ChevronDown size="1rem" />
          </button>
        )}
      </Sheet>
      {now && <TradeSheet key={now.id} t={now} onBack={() => setOne(null)} onOpen={setOne} />}
    </>
  );
}
