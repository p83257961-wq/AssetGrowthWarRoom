import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { toTwd } from '../data/alloc';
import { acctName, isCashLike } from '../data/close';
import { countedIn, editFlow, flowAcct, flowEditable, removeFlow, shortBy } from '../data/edit';
import { TOO_SOON } from '../data/entry';
import { isDay, monthName, native, parseAmount, secret, today, wan, ymdOf } from '../data/format';
import { isAt } from '../data/ops';
import { signedFlow } from '../data/quick';
import type { Flow } from '../data/types';
import { AmountField, Field, Problem, Sheet, Zh, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

export const sideOf = (f: Flow) => (f.fix ? '更正' : f.amount > 0 ? '存進來' : '拿出去');

/** 一筆存提款：改金額、日期、備註、帳戶，或刪掉。帳戶的餘額一起跟著動 */
export default function FlowSheet({
  f,
  onBack,
  onTrade,
}: {
  f: Flow;
  onBack: () => void;
  /** 這筆錢是跟著哪一筆買賣走的，去看那一筆 */
  onTrade: (id: string) => void;
}) {
  const { a, g, m, edit } = useApp();
  const mask = useMask();
  const y = m.now.getFullYear();
  const books = { g, a };
  const banks = a.assets.filter(isCashLike);
  const at = flowAcct(a, f);
  /** 當時的帳戶已經移除了 */
  const moved = !!at && at.id !== f.acct;
  const dir = f.amount > 0 ? 'in' : 'out';
  const was = Math.abs(f.amount);
  const [raw, setRaw] = useState(String(was));
  const [date, setDate] = useState(f.date);
  const [note, setNote] = useState(f.note);
  const [acct, setAcct] = useState(at?.id ?? '');
  const [tick, setTick] = useState(0);
  const [asking, setAsking] = useState(false);
  const n = parseAmount(raw);
  const noDate = !isDay(date) || date > today();
  const trade = g.trades.find((t) => isAt(t.id, f.id));
  const month = countedIn(g.records, f);
  const lack = shortBy(a, f);
  const free = flowEditable(books, f);
  /** 自己記的才刪得掉；系統補的那種，刪了也會再算出來 */
  const own = !f.fix && !f.id.startsWith('less-') && !trade;
  /** 為什麼不能直接改 */
  const why = trade
    ? `這是買賣「${trade.name}」時外面進出的錢，要改就改那一筆買賣。`
    : f.fix
      ? '這是更正數字時留下的，不是存提款。要改回來，就再更正一次。'
      : !own
        ? '兩台裝置記了同一筆錢，系統自動扣掉重複的。'
        : month
          ? `已經算進 ${monthName(month.month, y)}的月結，金額不能改。記錯了就刪掉重記。`
          : lack > 0
            ? `「${at?.name}」的餘額少了 ${mask(wan(lack))}，退不回去，所以不能改。先把餘額補回來，或只刪這筆紀錄。`
            : '這一筆還沒從另一台裝置同步過來，等一下再改。';

  /** 改完之後，選的帳戶夠不夠 */
  const pick = banks.find((x) => x.id === acct);
  const back = pick && pick.id === at?.id ? f.amount : 0;
  const poor = !!pick && !!n && toTwd(pick, m.fx) - back + signedFlow(dir, n) < -1;
  const errors = [
    !(n && n > 0) && (raw.trim() ? '金額看不懂，寫法像 6 萬、60000' : '金額還沒填'),
    noDate && (isDay(date) ? TOO_SOON : '日期還沒選'),
    poor && '這個帳戶的餘額不夠，換一個',
  ].filter(Boolean) as string[];
  const same = n === was && date === f.date && note.trim() === f.note && acct === (at?.id ?? '');
  const save = () => {
    setTick((v) => v + 1);
    if (errors.length) return;
    if (!same) {
      const to = { day: date, amount: signedFlow(dir, n as number), note: note.trim(), acct: acct || undefined };
      toast(
        `已儲存：${ymdOf(date, y)} ${sideOf(f)} ${secret(wan(n as number))}`,
        edit((d) => editFlow(d, f.id, to))
      );
    }
    onBack();
  };
  const remove = (refund: boolean) => {
    toast(
      `已刪除這筆存提款${refund && at ? `，「${at.name}」也退回了` : at ? '，帳戶餘額沒有動' : ''}${month && !refund ? `。${monthName(month.month, y)}的報酬也重算了` : ''}`,
      edit((d) => removeFlow(d, f.id, refund))
    );
    onBack();
  };
  return (
    <Sheet
      title={`${sideOf(f)} ${mask(wan(was))}`}
      desc={`${ymdOf(f.date, y)}${at && !moved ? `，${dir === 'in' ? '放進' : '從'}「${at.name}」${dir === 'in' ? '' : '拿'}` : ''}${month ? `，算在 ${monthName(month.month, y)}` : ''}`}
      onClose={onBack}
      dirty={free && !same}
      pinned={
        asking ? (
          <div className="ask" role="group" aria-label="刪掉這筆存提款">
            <span>
              {moved
                ? `要刪掉嗎？當時的帳戶已經移除了，${f.amount > 0 ? '會從' : '會退回'}「${at?.name}」${f.amount > 0 ? '扣' : ''}。`
                : `要刪掉嗎？當時一起改了「${at?.name}」的餘額。`}
            </span>
            {lack > 0 && (
              <span className="note">
                「{at?.name}」現在還差 {mask(wan(lack))}才夠退。先把餘額補回來，或只刪這筆紀錄。
              </span>
            )}
            <div className="two">
              <button className="btn" onClick={() => remove(false)}>
                只刪紀錄
              </button>
              <button className="btn primary" disabled={lack > 0} onClick={() => remove(true)}>
                餘額也退回去
              </button>
            </div>
            <button className="link self" onClick={() => setAsking(false)}>
              先不刪
            </button>
          </div>
        ) : !free ? (
          <div className="ask">
            <span>
              <Zh>{why}</Zh>
            </span>
            {trade && (
              <button className="link self" onClick={() => onTrade(trade.id)}>
                看那一筆買賣
              </button>
            )}
          </div>
        ) : tick > 0 && errors.length ? (
          <Problem list={errors} tick={tick} />
        ) : undefined
      }
      footer={
        own ? (
          <>
            <button className="btn quiet danger" onClick={() => (at ? setAsking(true) : remove(false))}>
              <Trash2 size="1rem" /> 刪除
            </button>
            {free && (
              <div className="end">
                <button className="btn primary" onClick={save}>
                  儲存
                </button>
              </div>
            )}
          </>
        ) : undefined
      }
    >
      {free ? (
        <form
          className="stack form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <AmountField
            label="金額"
            value={raw}
            onChange={setRaw}
            first
            big
            min={0.01}
            was={was}
            invalid={tick > 0 && !(n && n > 0)}
          />
          <div className="g2">
            <Field label="日期" bad={noDate} hint={noDate && isDay(date) ? TOO_SOON : undefined}>
              {(id, h) => (
                <input
                  id={id}
                  className="in"
                  type="date"
                  max={today()}
                  value={date}
                  aria-describedby={h}
                  aria-invalid={noDate}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
            <Field label="備註（選填）">
              {(id) => (
                <input id={id} className="in" value={note} maxLength={30} onChange={(e) => setNote(e.target.value)} />
              )}
            </Field>
          </div>
          {at && (
            <Field label={dir === 'in' ? '放進哪個帳戶' : '從哪個帳戶拿'} bad={poor} hint="餘額會一起改">
              {(id, h) => (
                <select
                  id={id}
                  className="in"
                  value={acct}
                  aria-describedby={h}
                  aria-invalid={poor}
                  onChange={(e) => setAcct(e.target.value)}
                >
                  {banks.map((x) => (
                    <option key={x.id} value={x.id}>
                      {acctName(x)}（{mask(native(x.value, x.currency))}）
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <button type="submit" hidden />
        </form>
      ) : (
        f.note && (
          <dl className="facts">
            <div className="fact">
              <dt>備註</dt>
              <dd>{f.note}</dd>
            </div>
          </dl>
        )
      )}
    </Sheet>
  );
}
