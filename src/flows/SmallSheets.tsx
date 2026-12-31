import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApp } from '../ctx';
import { acctName, cashFor, isCashLike } from '../data/close';
import { takeDividends } from '../data/edit';
import { ago, amountText, digits, native, parseAmount, pctSigned, secret, wan } from '../data/format';
import { dayText, oddRate } from '../data/quotes';
import type { Currency } from '../data/types';
import { AmountField, Check, Field, Sheet, cx, tell, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

/* 股息入帳 */
export function DividendSheet({ onClose }: { onClose: () => void }) {
  const { a, m, edit } = useApp();
  const mask = useMask();
  // 打開時的那幾檔就固定，存檔後不會跳動
  const [list] = useState(() => m.dues);
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [where, setWhere] = useState<Partial<Record<Currency, string>>>({});
  const rows = list.map((x) => {
    const s = (raw[x.id] ?? '').trim();
    const n = s ? parseAmount(s) : (x.liveDue?.cash ?? 0);
    return {
      x,
      bad: n === null || n <= 0,
      n: n ?? 0,
      on: !off[x.id],
      twd: (n ?? 0) * (x.currency === 'USD' ? m.fx : 1),
    };
  });
  const on = rows.filter((r) => r.on);
  const kinds = [...new Set(list.map((x) => x.currency))];
  const into = (c: Currency) => where[c] ?? cashFor(a.assets, { currency: c })?.id ?? '';
  const accounts = a.assets.filter(isCashLike);
  const sum = on.reduce((s, r) => s + r.twd, 0);
  const save = () => {
    toast(
      `股息 ${secret(wan(sum))}已入帳`,
      edit((d) =>
        takeDividends(
          d,
          on.map((r) => ({ id: r.x.id, twd: r.twd, acct: into(r.x.currency) || undefined }))
        )
      )
    );
    onClose();
  };
  const none = () => {
    toast(
      '這幾筆不記了',
      edit((d) =>
        takeDividends(
          d,
          list.map((x) => ({ id: x.id, twd: 0 }))
        )
      )
    );
    onClose();
  };
  return (
    <Sheet
      title="股息入帳"
      desc="照配息公告估的，美股先扣掉三成稅。和實際入帳不同就改；還沒入帳的取消勾選，之後再記。"
      onClose={onClose}
      dirty={Object.keys(raw).length > 0}
      footer={
        <>
          <button className="btn quiet" onClick={none}>
            都不用記
          </button>
          <div className="end">
            <button className="btn primary" disabled={!on.length || on.some((r) => r.bad)} onClick={save}>
              記 {on.length} 筆
            </button>
          </div>
        </>
      }
    >
      {list.length === 0 && <p className="note">沒有還沒入帳的股息。</p>}
      {kinds.map((c) => (
        <section className="stack form" key={c}>
          <div className="upd auto done">
            {rows
              .filter((r) => r.x.currency === c)
              .map(({ x, bad, on: yes }) => (
                <div className={cx('upd-r', !yes && 'off')} key={x.id}>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={yes}
                      aria-label={`${x.name} 入帳了`}
                      onChange={(e) => setOff((o) => ({ ...o, [x.id]: !e.target.checked }))}
                    />
                  </label>
                  <label className="grow" htmlFor={`v-${x.id}`}>
                    <b>{x.name}</b>
                    <span className="note blk">
                      {bad ? (
                        <span className="bad">看不懂，寫法像 1200、35.6</span>
                      ) : (
                        `${dayText(x.liveDue?.day ?? '')} 除息`
                      )}
                    </span>
                  </label>
                  <div className="affix">
                    <span>{c === 'USD' ? 'US$' : 'NT$'}</span>
                    <input
                      id={`v-${x.id}`}
                      className="in"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`${x.name} 股息`}
                      disabled={!yes}
                      aria-invalid={bad}
                      value={raw[x.id] ?? mask(digits(x.liveDue?.cash ?? 0, 2))}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRaw((o) => ({ ...o, [x.id]: e.target.value }))}
                    />
                  </div>
                </div>
              ))}
          </div>
          {accounts.length > 0 && (
            <Field label={kinds.length > 1 ? `${c === 'USD' ? '美元' : '台幣'}股息放進哪個帳戶` : '放進哪個帳戶'}>
              {(id) => (
                <select
                  id={id}
                  className="in"
                  value={into(c)}
                  onChange={(e) => setWhere((o) => ({ ...o, [c]: e.target.value }))}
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
        </section>
      ))}
    </Sheet>
  );
}

/* 目標與生活費 */
export function GoalSheet({ focus, onClose }: { focus?: 'exp'; onClose: () => void }) {
  const { g, setG, act } = useApp();
  const [goal, setGoal] = useState(amountText(g.goalValue));
  const [exp, setExp] = useState(amountText(g.monthlyExpense));
  const [dirty, setDirty] = useState(false);
  const a = goal.trim() ? parseAmount(goal) : 0,
    b = exp.trim() ? parseAmount(exp) : 0;
  const ok = a !== null && b !== null && a >= 0 && b >= 0;
  const save = () => {
    if (!ok) return;
    toast(
      '目標與生活費已儲存',
      act(() => setG({ goalValue: a, monthlyExpense: b }))
    );
    onClose();
  };
  return (
    <Sheet
      title="目標與生活費"
      onClose={onClose}
      dirty={dirty}
      footer={
        <div className="end">
          <button className="btn primary" disabled={!ok} onClick={save}>
            儲存
          </button>
        </div>
      }
    >
      <form
        className="stack form"
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <AmountField
          label="資產目標（選填）"
          value={goal}
          onChange={setGoal}
          big
          first={focus !== 'exp'}
          was={g.goalValue}
          placeholder="例如 1000 萬"
          optional
        />
        <AmountField
          label="現在每個月生活費（選填）"
          value={exp}
          onChange={setExp}
          first={focus === 'exp'}
          was={g.monthlyExpense}
          placeholder="例如 6 萬"
          hint="用來算現金撐幾個月，和「退休後一年要花」分開算"
          optional
        />
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

/* 匯率 */
const okRate = (n: number) => Number.isFinite(n) && n > 10 && n < 100;
export function FxSheet({ onClose }: { onClose: () => void }) {
  const { a, m, setA, act, refreshFx, oddFx, setFx, dropFx } = useApp();
  const [auto, setAuto] = useState(a.refData.fxAuto !== false);
  const [raw, setRaw] = useState(String(a.refData.usdToTwd));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const n = Number(raw);
  const ok = okRate(n);
  const save = () => {
    if (!ok) return;
    const was = a.refData.fxAuto !== false;
    if (auto === was && n === a.refData.usdToTwd) return onClose();
    const undo = act(() => setA((s) => ({ refData: { ...s.refData, fxAuto: auto, usdToTwd: n, fxAt: Date.now() } })));
    toast(auto ? '匯率每天自動更新' : `匯率固定用 ${n}，不再自動更新`, undo);
    onClose();
  };
  const fetchNow = async () => {
    setBusy(true);
    const r = await refreshFx(true);
    setBusy(false);
    if (!r) {
      tell('抓不到最新匯率');
      return setMsg('抓不到最新匯率，等一下再試');
    }
    // 差太多的不直接套用，上面會問
    if (a.refData.fxAt && oddRate(m.fx, r)) return;
    setRaw(String(r));
    setAuto(true);
    setMsg('已抓到最新匯率');
    tell(`最新匯率 ${r}`);
  };
  return (
    <Sheet
      title="美元匯率"
      onClose={onClose}
      pinned={
        oddFx ? (
          <div className="ask" role="group" aria-label="匯率差很多">
            <span>
              抓到的匯率是 <b className="nb">{oddFx.toFixed(2)}</b>，和現在用的 {m.fx.toFixed(2)} 差了{' '}
              {pctSigned((oddFx / m.fx - 1) * 100)}。一天差這麼多，多半是來源給錯。
            </span>
            <div className="two">
              <button className="btn" onClick={dropFx}>
                先不要，沿用原本的
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  toast(
                    `匯率改成 ${oddFx.toFixed(2)}`,
                    act(() => setFx(oddFx))
                  );
                  onClose();
                }}
              >
                沒錯，套用
              </button>
            </div>
          </div>
        ) : undefined
      }
      footer={
        oddFx ? undefined : (
          <div className="end">
            <button className="btn primary" disabled={!ok} onClick={save}>
              儲存
            </button>
          </div>
        )
      }
    >
      <Check checked={auto} onChange={setAuto} hint="每天第一次打開時更新。抓不到時，改用臺灣銀行買進和賣出價的平均">
        自動更新
      </Check>
      <Field
        label="1 美元換多少台幣"
        bad={!ok}
        hint={!ok ? '請填合理的匯率，例如 32.5' : msg || (a.refData.fxAt ? `${ago(a.refData.fxAt)}更新` : undefined)}
      >
        {(id, h) => (
          <input
            id={id}
            className="in big-in"
            inputMode="decimal"
            data-first=""
            aria-describedby={h}
            aria-invalid={!ok}
            value={raw}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setRaw(e.target.value);
              // 自己填了就不要再被自動更新蓋掉
              setAuto(false);
              setMsg('改用你填的匯率，不再自動更新');
            }}
          />
        )}
      </Field>
      <button className="btn" aria-disabled={busy} onClick={() => !busy && void fetchNow()}>
        <RefreshCw size="1rem" className={cx(busy && 'spin')} /> {busy ? '更新中' : '更新匯率'}
      </button>
    </Sheet>
  );
}
