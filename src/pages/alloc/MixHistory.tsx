import { useMemo } from 'react';
import { useApp } from '../../ctx';
import { snapDate, snapsByMonth } from '../../data/alloc';
import { mdOf, monthName, axisMonth, pct, wan } from '../../data/format';
import { EMERGENCY } from '../../data/types';
import { Cat, catName } from '../../ui/kit';
import { MixChart } from '../../ui/charts';
import { colorOf, useMask } from '../../ui/prefs';

/** 近一年，每個月各類別占多少 */
export default function MixHistory() {
  const { a, g, m, open } = useApp();
  const mask = useMask();
  const y = m.now.getFullYear();
  const cols = useMemo(() => {
    // 月份跟著資料那一天走：12/1 早上留的那張，其實是 11 月底的樣子
    const snaps = [...snapsByMonth(a.snapshots, g.records)].slice(-12);
    const valueOf = (s: (typeof snaps)[number][1], c: string) =>
      s.categoryBreakdown.find((x) => x.category === c)?.value ?? 0;
    // 和上面一樣，占比不含緊急備用金
    const share = (s: (typeof snaps)[number][1], c: string) => {
      const all = s.totalValue - valueOf(s, EMERGENCY);
      return all > 0 ? (valueOf(s, c) / all) * 100 : 0;
    };
    // 每個月都列同一組類別（順序跟持倉表一樣），圖例才對得起來；從來沒有錢的類別不列
    const cats = [
      ...new Set([
        ...m.groups.map((x) => x.category),
        ...snaps.flatMap(([, s]) => s.categoryBreakdown.map((x) => x.category)),
      ]),
    ].filter((c) => c !== EMERGENCY && snaps.some(([, s]) => share(s, c) > 0));
    return snaps.map(([key, s]) => {
      // 那個月的總資產以月結為準；兩個數字差超過 1%，表示不是同一天記的，要寫出是哪一天
      const r = g.records.find((x) => x.month === key && x.totalAssets > 0);
      const apart = !r || Math.abs(r.totalAssets - s.totalValue) > r.totalAssets * 0.01;
      return {
        key,
        parts: cats.map((category) => ({ category, pct: share(s, category) })),
        total: apart ? s.totalValue : r.totalAssets,
        day: apart ? mdOf(snapDate(s)) : '',
      };
    });
  }, [a.snapshots, g.records, m.groups]);
  if (cols.length < 2) return null;
  const name = (i: number) => monthName(cols[i].key, y);
  return (
    <section className="card" aria-labelledby="mix-h">
      <div className="card-h">
        <h2 id="mix-h">配置怎麼變的</h2>
        <span className="note no-p">點一個月看明細</span>
      </div>
      <MixChart
        cols={cols}
        color={colorOf}
        name={catName}
        tick={axisMonth}
        onPick={(i) => open({ k: 'month', month: cols[i].key })}
        summary={`${name(0)}到 ${name(cols.length - 1)}，各類別占比。左右鍵看每個月，Enter 看明細`}
        readout={(i) => (
          <>
            <b>{cols[i].day ? `${name(i)}（${cols[i].day} 記的）` : `${name(i)}底`}</b>
            <span>{mask(wan(cols[i].total))}</span>
            <span className="cats-l">
              {cols[i].parts.map((q) => (
                <Cat key={q.category} name={q.category} plain>
                  {catName(q.category)} {pct(q.pct, q.pct > 0 && q.pct < 1 ? 1 : 0)}
                </Cat>
              ))}
            </span>
          </>
        )}
      />
    </section>
  );
}
