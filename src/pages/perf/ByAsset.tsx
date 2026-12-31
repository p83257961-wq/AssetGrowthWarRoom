import { useState } from 'react';
import { useApp } from '../../ctx';
import { monthName, wanT } from '../../data/format';
import { Amt, Seg, cx } from '../../ui/kit';
import { rem, textWidth } from '../../ui/charts/base';
import { colorOf } from '../../ui/prefs';

const GAP = 10;
/** 零線放哪裡、每條多長：名稱寫在零線的另一邊，長條往外長，尾端寫金額，兩邊都要放得下。
    只算比例，寬度交給 CSS：列印的紙比較窄也不會超出去 */
function layout(list: Part[]) {
  const wide = (l: string[], weight?: number) =>
    rem(Math.ceil(Math.max(0, ...l.map((x) => textWidth(x, 15, weight)))) + GAP);
  const [up, down] = [list.filter((p) => p.twd >= 0), list.filter((p) => p.twd < 0)];
  const [gain, lose] = [Math.max(0, ...up.map((p) => p.twd)), Math.max(0, ...down.map((p) => -p.twd))];
  const name = (l: Part[]) => (l.length ? `min(${wide(l.map((p) => p.name))}, 13.75rem, 42%)` : '0px');
  const amt = wide(
    list.map((p) => `+${wanT(Math.abs(p.twd))}`),
    600
  );
  const both = up.length && down.length ? 2 : 1;
  const mid = down.length ? `(100% - ${amt} * ${both}) * ${lose / Math.max(1, gain + lose)} + ${amt}` : '0px';
  const zero = `min(100% - ${name(down)}, max(${name(up)}, ${mid}))`;
  /** 最長的那條剛好放得下，其他的照比例 */
  const long = (twd: number) => {
    const n = Math.abs(twd);
    const room = [gain && `(100% - ${zero} - ${amt}) * ${n / gain}`, lose && `(${zero} - ${amt}) * ${n / lose}`].filter(
      Boolean
    );
    return `max(2px, ${room.length > 1 ? `min(${room.join(', ')})` : room[0]})`;
  };
  return { zero, long };
}

type Part = { key: string; name: string; twd: number };
/** 一列一檔 */
function Bars({ list }: { list: Part[] }) {
  const { a } = useApp();
  const { zero, long } = layout(list);
  return (
    <ul className="gains" style={{ ['--zero' as string]: zero }}>
      {[...list]
        .sort((p, q) => q.twd - p.twd)
        .map((p) => {
          const cat = a.assets.find((x) => x.id === p.key)?.category ?? '';
          return (
            <li key={p.key} className={cx(p.twd < 0 && 'neg')}>
              <span className="who" title={p.name}>
                {p.name}
              </span>
              <i style={{ width: long(p.twd), background: cat ? colorOf(cat) : 'var(--ink-3)' }} />
              <Amt v={p.twd} signed tone tbl />
            </li>
          );
        })}
    </ul>
  );
}

/** 每一檔賺賠多少，一年一年看：往右是賺、往左是賠，長度照金額 */
export default function ByAsset() {
  const { m } = useApp();
  const all = m.byAsset
    .map((x) => ({ ...x, list: x.parts.filter((p) => Math.abs(p.twd) >= 500) }))
    .filter((x) => x.list.length >= 2);
  const [year, setYear] = useState('');
  const now = all.find((x) => x.year === year) ?? all[0];
  if (!now) return null;
  const from = now.from || m.cur;
  const late = from > `${now.year}-01`;
  const sum = now.parts.reduce((t, p) => t + p.twd, 0);
  return (
    <section className="card" aria-labelledby="as-h">
      <div className="card-h">
        <h2 id="as-h">
          {all.length > 1 ? '每一檔賺賠' : `${now.year === m.cur.slice(0, 4) ? '今年' : now.year}每一檔賺賠`}
        </h2>
        <span className="note">
          {late ? `從 ${monthName(from)}開始記的，` : ''}加起來 <Amt v={sum} signed />
          {now.est.length > 0 && `，${now.est.map((x) => monthName(x)).join('、')}是暫估的`}
        </span>
        {all.length > 1 && (
          <div className="end">
            <Seg
              label="看哪一年"
              value={now.year}
              onChange={setYear}
              options={all.slice(0, 4).map((x) => ({ v: x.year, label: x.year }))}
            />
          </div>
        )}
      </div>
      <Bars list={now.list} />
    </section>
  );
}
