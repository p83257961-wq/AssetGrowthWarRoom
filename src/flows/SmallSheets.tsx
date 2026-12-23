import { useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { fromTwd, toTwd, today } from '../data/alloc';
import { isCashLike, mainCash, touched } from '../data/close';
import { ago, dayOf, native, parseAmount, uid, wan } from '../data/format';
import { AmountField, Amt, Check, Field, Seg, Sheet, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

/* 資金進出 */
export function FlowsSheet({ onClose }: { onClose: () => void }) {
  const { a, g, m, setA, setG } = useApp();
  const mask = useMask();
  const [dir, setDir] = useState<'out' | 'in'>('in');
  const [raw, setRaw] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const n = parseAmount(raw);
  const ok = !!n && n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  /* 錢放進哪個帳戶、從哪個帳戶拿：順手改持倉，總資產和存提款才對得起來 */
  const accounts = a.assets.filter(isCashLike);
  const valuesDay = a.refData.valuesAt ? dayOf(new Date(a.refData.valuesAt)) : '';
  const enough = (id?: string) => accounts.some((x) => x.id === id && toTwd(x, m.fx) >= (n ?? 0));
  const main = mainCash(a.assets)?.id;
  const auto = date <= valuesDay && valuesDay !== today() ? '' : dir === 'in' ? main ?? '' : enough(main) ? main ?? '' : accounts.find((x) => enough(x.id))?.id ?? '';
  const [where, setWhere] = useState<string | null>(null);
  const acct = where ?? auto;
  const short = dir === 'out' && acct !== '' && !enough(acct);
  const add = () => {
    if (!ok || short) return;
    const id = uid();
    const amount = dir === 'in' ? n : -n;
    const shift = (sign: 1 | -1) => setA((s) => ({ assets: s.assets.map((x) => (x.id === acct ? { ...x, value: Math.max(0, Math.round((x.value + sign * fromTwd(amount, x.currency, m.fx)) * 100) / 100) } : x)), refData: touched(s.refData) }));
    setG((s) => ({ flows: [{ id, date, amount, note: note.trim() }, ...s.flows].sort((x, y) => y.date.localeCompare(x.date)) }));
    if (acct) shift(1);
    else if (date > valuesDay) setA((s) => ({ refData: touched(s.refData) }));
    toast(`已記${dir === 'in' ? '投入' : '提領'} ${wan(n)}`, () => {
      setG((s) => ({ flows: s.flows.filter((f) => f.id !== id) }));
      if (acct) shift(-1);
    });
    setRaw('');
    setNote('');
    setWhere(null);
  };
  return (
    <Sheet title="資金進出" desc="從外面放進來、或拿出去用的錢。記了才分得出是市場漲跌還是你存提款；買賣股票不用記。" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Seg full label="方向" value={dir} onChange={setDir} options={[{ v: 'in', label: '投入' }, { v: 'out', label: '提領' }]} />
        <AmountField label="金額" value={raw} onChange={setRaw} first big min={0.01} />
        <div className="g2">
          <Field label="日期">{(id) => <input id={id} className="in" type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label="備註（選填）">{(id) => <input id={id} className="in" value={note} maxLength={30} placeholder={dir === 'in' ? '定期定額' : '買房'} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
        {a.assets.length > 0 && (
          <Field label={dir === 'in' ? '放進哪裡' : '從哪裡拿'} bad={short} hint={short ? '這個帳戶的餘額不夠' : undefined}>
            {(id) => (
              <select id={id} className="in" value={acct} onChange={(e) => setWhere(e.target.value)}>
                {accounts.map((x) => <option key={x.id} value={x.id}>{x.name}（{mask(native(x.value, x.currency))}）</option>)}
                <option value="">持倉已經改好了，只記這筆</option>
              </select>
            )}
          </Field>
        )}
        <button className="btn primary" disabled={!ok || short}>
          記下來
        </button>
      </form>
      {g.flows.length > 0 && (
        <div className="scroll">
          <table className="data">
            <thead>
              <tr>
                <th>日期</th>
                <th className="l">備註</th>
                <th>金額</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {g.flows.slice(0, 40).map((f) => (
                <tr key={f.id}>
                  <td>{f.date.slice(2).replace(/-/g, '/')}</td>
                  <td className="l memo">{f.note}</td>
                  <td>
                    <Amt v={f.amount} signed />
                  </td>
                  <td style={{ width: 36 }}>
                    <button
                      className="icon sm"
                      aria-label={`刪除 ${f.date} 的紀錄`}
                      onClick={() => {
                        setG((s) => ({ flows: s.flows.filter((x) => x.id !== f.id) }));
                        toast('已刪除這筆紀錄，持倉沒有變', () => setG((s) => ({ flows: [...s.flows, f].sort((x, y) => y.date.localeCompare(x.date)) })));
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Sheet>
  );
}

/* 目標與生活費 */
export function GoalSheet({ onClose }: { onClose: () => void }) {
  const { g, setG } = useApp();
  const [goal, setGoal] = useState(g.goalValue ? String(g.goalValue) : '');
  const [exp, setExp] = useState(g.monthlyExpense ? String(g.monthlyExpense) : '');
  const a = goal.trim() ? parseAmount(goal) : 0, b = exp.trim() ? parseAmount(exp) : 0;
  const ok = a !== null && b !== null && a >= 0 && b >= 0;
  const save = () => {
    if (!ok) return;
    setG({ goalValue: a, monthlyExpense: b });
    toast('已儲存');
    onClose();
  };
  return (
    <Sheet title="目標與生活費" onClose={onClose} footer={<div className="end"><button className="btn primary" disabled={!ok} onClick={save}>儲存</button></div>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <AmountField label="資產目標" value={goal} onChange={setGoal} big first placeholder="1000萬" optional />
        <AmountField label="現在每個月生活費" value={exp} onChange={setExp} hint="用來算現金撐幾個月。和財務自由的「退休年支出」是兩回事" optional />
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

/* 匯率 */
export function FxSheet({ onClose }: { onClose: () => void }) {
  const { a, setA, refreshFx } = useApp();
  const auto = a.refData.fxAuto !== false;
  const [raw, setRaw] = useState(String(a.refData.usdToTwd));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const n = Number(raw);
  const ok = Number.isFinite(n) && n > 10 && n < 100;
  return (
    <Sheet
      title="美元匯率"
      onClose={onClose}
      footer={
        <div className="end">
          <button
            className="btn primary"
            disabled={!ok}
            onClick={() => {
              if (n !== a.refData.usdToTwd) setA((s) => ({ refData: { ...s.refData, usdToTwd: n, fxAt: Date.now() } }));
              onClose();
            }}
          >
            完成
          </button>
        </div>
      }
    >
      <Check checked={auto} onChange={(v) => setA((s) => ({ refData: { ...s.refData, fxAuto: v } }))} hint="每天第一次打開時更新，來源 open.er-api.com">
        自動更新
      </Check>
      <Field label="1 美元換多少台幣" reserve bad={!ok} hint={!ok ? '請填合理的匯率，例如 32.5' : msg || (a.refData.fxAt ? `${ago(a.refData.fxAt)}更新` : '')}>
        {(id, h) => <input id={id} className="in big-in" inputMode="decimal" data-first="" aria-describedby={h} value={raw} onChange={(e) => setRaw(e.target.value)} />}
      </Field>
      <button
        className="btn"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await refreshFx(true);
          setBusy(false);
          if (r) {
            setRaw(String(r));
            setMsg('已抓到最新匯率');
          } else setMsg('抓不到最新匯率，等一下再試');
        }}
      >
        <RefreshCw size={16} /> {busy ? '更新中' : '抓最新匯率'}
      </button>
    </Sheet>
  );
}
