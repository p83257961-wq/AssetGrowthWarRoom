import { useState, type CSSProperties } from 'react';
import { useApp } from '../ctx';
import { isCashLike } from '../data/close';
import { gap, parseAmount, pct } from '../data/format';
import { toHundred } from '../data/targets';
import type { Asset } from '../data/types';
import { Problem, Sheet, catName, confirm, cx, finePointer, toast } from '../ui/kit';
import { colorOf } from '../ui/prefs';

const short = (n: number) => String(Number(n.toFixed(1)));

/** 每一項的目標占比，一次排好。加起來要是 100%，才算得出偏離多少、該怎麼調 */
export default function TargetsSheet({ onClose }: { onClose: () => void }) {
  const { m, setA, act } = useApp();
  const groups = m.groups.filter((x) => !x.emergency);
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const was = (a: Asset) => (a.noTarget ? '' : String(a.targetPercent));
  const cells = groups
    .flatMap((x) => x.rows)
    .map((r) => {
      const text = raw[r.asset.id] ?? was(r.asset);
      const n = text.trim() === '' ? 0 : parseAmount(text.replace(/%$/, ''));
      return { r, a: r.asset, text, n: n ?? 0, bad: n === null || n < 0 || n > 100 };
    });
  const of = (id: string) => cells.find((c) => c.a.id === id)!;
  const sum = cells.reduce((s, c) => s + (c.bad ? 0 : c.n), 0);
  const off = Math.round((100 - sum) * 10) / 10;
  const bad = cells.filter((c) => c.bad);
  const changed = cells.filter((c) => c.text.trim() !== was(c.a));

  const spread = () => {
    // 剛剛自己打的那幾格不動，只調其他的
    const next = toHundred(
      cells.filter((c) => c.n > 0).map((c) => ({ id: c.a.id, n: c.n })),
      changed.map((c) => c.a.id)
    );
    setRaw((o) => ({ ...o, ...Object.fromEntries(Object.entries(next).map(([id, n]) => [id, String(n)])) }));
  };
  const save = async () => {
    setTick((n) => n + 1);
    if (bad.length) return;
    if (!changed.length) return onClose();
    if (
      off &&
      !(await confirm({
        title: `加起來是 ${short(sum)}%，先存起來？`,
        body: '不是 100% 的話，偏離多少、該怎麼調會算不準。之後隨時可以回來補。',
        ok: '先存起來',
        no: '繼續調',
      }))
    )
      return;
    const to = new Map(changed.map((c) => [c.a.id, c]));
    toast(
      `目標占比已儲存，加起來 ${short(sum)}%`,
      act(() =>
        setA((s) => ({
          assets: s.assets.map((x) => {
            const c = to.get(x.id);
            if (!c) return x;
            const { noTarget: _, ...rest } = x;
            // 空著＝還沒決定，和「目標就是 0」不同。現金常有好幾個帳戶，空的就是 0
            return { ...rest, targetPercent: c.n, ...(c.text.trim() || isCashLike(x) ? {} : { noTarget: true }) };
          }),
        }))
      )
    );
    onClose();
  };
  return (
    <Sheet
      title="目標占比"
      desc="全部加起來要是 100%。還沒決定的先空著，試算時不會動它。"
      onClose={onClose}
      dirty={changed.length > 0}
      pinned={
        tick > 0 && bad.length ? (
          <Problem list={bad.map((c) => `${gap(c.a.name)}要填 0 到 100`)} tick={tick} />
        ) : (
          <div className={cx('result', off !== 0 && 'warn')}>
            <span>加起來</span>
            <b>{short(sum)}%</b>
            <span className="grow">
              {off > 0 ? `還有 ${short(off)}% 沒分配` : off < 0 ? `多了 ${short(-off)}%` : '剛好'}
            </span>
            {off !== 0 && sum > 0 && (
              <button className="link" onClick={spread}>
                {changed.length && changed.length < cells.length ? '其他照比例調成 100%' : '照比例調成 100%'}
              </button>
            )}
          </div>
        )
      }
      footer={
        <>
          {finePointer() && <span className="grow note">Enter 下一格，Ctrl+Enter 儲存</span>}
          <div className="end">
            <button className="btn primary" onClick={() => void save()}>
              {changed.length ? `儲存 ${changed.length} 項` : '關閉'}
            </button>
          </div>
        </>
      }
    >
      <div
        className="upd aims"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input')];
          all[all.indexOf(e.target as HTMLInputElement) + 1]?.focus();
        }}
      >
        <div className="upd-r head" aria-hidden="true">
          <span />
          <span className="note r">現在</span>
          <span className="note r">目標</span>
        </div>
        {groups.map((x) => (
          <section key={x.category} style={{ '--c': colorOf(x.category) } as CSSProperties}>
            <h3>
              <i />
              <span className="grow">{catName(x.category)}</span>
              <span className="note">
                {pct(x.pct)} → {short(x.rows.reduce((s, r) => s + (of(r.asset.id).bad ? 0 : of(r.asset.id).n), 0))}%
              </span>
            </h3>
            {x.rows.map(({ asset, pct: now }) => {
              const c = of(asset.id);
              return (
                <div className="upd-r" key={asset.id}>
                  <label className="grow" htmlFor={`t-${asset.id}`}>
                    <b>{asset.name || '未命名'}</b>
                  </label>
                  <span className="r nb mut" id={`t-${asset.id}h`}>
                    <span className="sr">現在 </span>
                    {pct(now)}
                  </span>
                  <div className="affix end">
                    <span>%</span>
                    <input
                      id={`t-${asset.id}`}
                      className={cx('in', c.text.trim() !== was(asset) && 'set')}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-describedby={`t-${asset.id}h`}
                      aria-invalid={c.bad}
                      placeholder={isCashLike(asset) ? '0' : '未定'}
                      value={c.text}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRaw((o) => ({ ...o, [asset.id]: e.target.value }))}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </Sheet>
  );
}
