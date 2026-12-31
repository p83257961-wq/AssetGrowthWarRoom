import { useCallback, useEffect, useRef, useState } from 'react';
import { growth } from '../../books';
import { useApp } from '../../ctx';
import { addMonths, amountText, axisWan, duration, parseAmount, pct, secret, wan } from '../../data/format';
import { chanceAt, reachDates } from '../../data/simulate';
import { AmountField, Seg, Unit, Zh, chanceText, toast } from '../../ui/kit';
import { useMask } from '../../ui/prefs';
import type { Sim } from './useSim';

/** 金額格：打的時候只改畫面，停下來才存進帳本；還沒存就離開這一頁，也要存。別台裝置改了也會跟上 */
function useAmount(value: number, save: (n: number) => void) {
  const [raw, setRaw] = useState(amountText(value));
  const latest = useRef(save);
  latest.current = save;
  /** 打好了、還沒存的 */
  const wait = useRef<number | null>(null);
  const typed = useRef(false);
  const flush = useCallback(() => {
    const n = wait.current;
    wait.current = null;
    typed.current = false;
    if (n !== null) latest.current(n);
  }, []);
  useEffect(() => {
    if (!typed.current) setRaw(amountText(value));
  }, [value]);
  useEffect(() => {
    if (!typed.current) return;
    const t = setTimeout(flush, 900);
    return () => clearTimeout(t);
  }, [raw, flush]);
  useEffect(() => {
    addEventListener('pagehide', flush);
    return () => {
      removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);
  const type = (s: string) => {
    typed.current = true;
    const n = s.trim() ? parseAmount(s) : 0;
    wait.current = n !== null && n >= 0 ? n : null;
    setRaw(s);
  };
  return [raw, type, flush] as const;
}

function Inputs() {
  const { g, setG, act } = useApp();
  const [exp, setExp, saveExp] = useAmount(g.fireExpense, (n) => setG({ fireExpense: n }));
  const [inc, setInc, saveInc] = useAmount(g.firePassiveIncome, (n) => setG({ firePassiveIncome: n }));
  /** 剛進這一格時是多少。打的時候默默存，離開這一格才說一聲：通知不能蓋住正在打的字 */
  const was = useRef(0);
  const box = (what: string, k: 'fireExpense' | 'firePassiveIncome', flush: () => void) => ({
    onFocus: () => void (was.current = g[k]),
    onBlur: () => {
      flush();
      const [old, n] = [was.current, growth.get()[k]];
      if (n !== old)
        toast(`${what}${n ? ` ${secret(axisWan(n))}` : '清空了'}，已儲存`, () => act(() => setG({ [k]: old })));
    },
  });
  return (
    <>
      <div className="g2">
        <div {...box('退休後一年要花', 'fireExpense', saveExp)}>
          <AmountField label="退休後一年要花" value={exp} placeholder="例如 120 萬" onChange={setExp} />
        </div>
        <div {...box('退休後每年收入', 'firePassiveIncome', saveInc)}>
          <AmountField
            label="退休後每年收入（選填）"
            value={inc}
            placeholder="沒有就空著"
            hint="和這些投資無關的，例如租金、年金"
            optional
            onChange={setInc}
          />
        </div>
      </div>
      <div className="set">
        <div>
          <span className="lb">每年拿多少出來花</span>
          <Seg
            label="每年從資產拿多少比例出來花"
            value={g.fireSwr}
            onChange={(fireSwr) =>
              fireSwr !== g.fireSwr &&
              toast(
                `每年拿 ${fireSwr}% 出來花，已儲存`,
                act(() => setG({ fireSwr }))
              )
            }
            options={[
              { v: 4, label: '4%' },
              { v: 3.5, label: '3.5%' },
              { v: 3.25, label: '3.25%' },
            ]}
          />
        </div>
      </div>
      <p className="note">
        <Zh>每年從資產拿出來花的比例。4% 是以退休 30 年估的；想更早退休，選 3.25% 到 3.5% 比較保險。</Zh>
        <span className="only-p"> 現在選的是 {g.fireSwr}%。</span>
      </p>
    </>
  );
}

/** 財務自由：需要多少、走到哪、大概什麼時候 */
export default function Freedom({ far, price, inflation }: Pick<Sim, 'far' | 'price'> & { inflation: number }) {
  const { g, m } = useApp();
  const mask = useMask();
  const year = (i: number) => `${addMonths(m.cur, i).slice(0, 4)}\u00a0年`;
  // 二十年以後的年份，差個一兩年很正常：寫「左右」
  const when = (i: number | null | undefined) =>
    i === undefined ? '…' : i === null ? '50 年內到不了' : i === 0 ? '現在就夠' : `${year(i)}${i > 240 ? '左右' : ''}`;
  const need = Math.max(0, g.fireExpense - g.firePassiveIncome);
  const number = (need * 100) / g.fireSwr;
  /** 門檻照通膨每年墊高 */
  const at = (i: number) => number * price(i);
  const [soon, mid, late] = far
    ? reachDates(far.net, at, [0.1, 0.5, 0.9])
    : ([undefined, undefined, undefined] as const);
  const worth = Math.max(0, m.netWorth);
  const share = number > 0 ? (worth / number) * 100 : 100;
  const stats: [string, string][] = [
    ['一成機會夠用', when(soon)],
    ['九成機會夠用', when(late)],
    ['10 年後夠用的機會', far ? chanceText(chanceAt(far.net, at, 120)) : '…'],
    ['20 年後夠用的機會', far ? chanceText(chanceAt(far.net, at, 240)) : '…'],
  ];
  const result = !(g.fireExpense > 0) ? (
    <p className="note">填退休後一年想花多少，就會算出需要多少資產、大概什麼時候夠用。</p>
  ) : need === 0 ? (
    <p className="say">退休後的收入已經夠用，不用動到投資。</p>
  ) : (
    <>
      <p className="say">
        需要 <b className="nb">{mask(wan(number))}</b>，現在走到 <b className="nb">{pct(share)}</b>。
        {mid === 0 && '已經達成，現在的資產就夠用了。'}
        {mid === null && '照目前的假設，50 年內夠用的機會不到一半。'}
        {!!mid && (
          <>
            到 <b className="nb">{year(mid)}</b>有一半機會夠用，大約還要{' '}
            {duration(Math.max(12, Math.round(mid / 12) * 12))}。
          </>
        )}
      </p>
      <div className="bar" role="img" aria-label={`走到 ${pct(share)}`}>
        <i style={{ width: `${Math.min(100, share)}%` }} />
      </div>
      <dl className="stats">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt className="k">{k}</dt>
            <dd>
              <Unit>{v}</Unit>
            </dd>
          </div>
        ))}
      </dl>
      <p className="note">
        金額用今天的物價填就好，門檻會照每年 {pct(inflation)} 通膨墊高
        {mid ? `，到 ${year(mid)}會變成 ${mask(wan(at(mid)))}` : ''}。
        {m.liabilities > 0 && '有負債，所以用扣掉負債後的淨值計算。'}
      </p>
    </>
  );
  return (
    <section className="card stack a-free" aria-labelledby="fire-h">
      <div className="card-h">
        <h2 id="fire-h">財務自由</h2>
      </div>
      <Inputs />
      {result}
    </section>
  );
}
