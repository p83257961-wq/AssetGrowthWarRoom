import { useState } from 'react';
import { useApp } from '../ctx';
import { setCounts } from '../data/edit';
import { gap, parsePrice, pctSigned, costText, wan } from '../data/format';
import { parseShares, sharesText } from '../data/quotes';
import { unitOf } from '../data/ticker';
import type { Asset } from '../data/types';
import { Problem, Sheet, Zh, cx, finePointer, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

/** 核對股數和成本：用市值推算出來的那幾檔排在前面，一次改成券商、基金平台上的數字。成本選填 */
export default function CountsSheet({ onClose }: { onClose: () => void }) {
  const { m, edit } = useApp();
  const mask = useMask();
  // 打開的當下就固定，存檔後不會跳動
  const [list] = useState(() =>
    [...m.autos.filter((x) => x.value > 0)].sort((x, y) => Number(!!y.liveEst) - Number(!!x.liveEst))
  );
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [cost, setCost] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const rows = list.map((x) => {
    const text = raw[x.id];
    const n = text === undefined ? (x.liveQty as number) : parseShares(text);
    const paid = cost[x.id];
    /** undefined＝沒動過，null＝清掉 */
    const avg = paid === undefined ? undefined : paid.trim() ? parsePrice(paid) : null;
    const badCost = !!paid?.trim() && !(avg && avg > 0);
    const bad = n === null || !(n > 0);
    return {
      x,
      n: n ?? 0,
      avg,
      badCost,
      bad: bad || badCost,
      badCount: bad,
      moved: !bad && Math.abs((n as number) - (x.liveQty as number)) > 1e-9,
      /** 自己打過的，就算和推算的一樣，也是照著券商看過了 */
      typed: text !== undefined,
      costed: !badCost && avg !== undefined && (avg ?? 0) !== (x.liveAvg ?? 0),
    };
  });
  const bad = rows.filter((r) => r.bad);
  const moved = rows.filter((r) => r.moved);
  const costed = rows.filter((r) => r.costed);
  const guess = list.filter((x) => x.liveEst).length;
  const touched = rows.filter((r) => r.typed || r.moved || r.costed);
  /** 沒動過、還是推算的那幾檔。一檔都沒動就按下去，是全部都看過、都對 */
  const left = touched.length ? rows.filter((r) => r.x.liveEst && !r.typed && !r.moved).length : 0;
  const save = () => {
    setTick((n) => n + 1);
    if (bad.length) return;
    const same = touched.filter((r) => r.typed && !r.moved).length;
    toast(
      [
        moved.length
          ? `${moved.length} 檔的股數已更正`
          : same
            ? `${same} 檔的股數確認過了`
            : !touched.length && `${rows.length} 檔的股數都確認過了`,
        costed.length && `${costed.length} 檔的成本記好了`,
        left > 0 && `另外 ${left} 檔還是推算的`,
      ]
        .filter(Boolean)
        .join('，'),
      edit((d) =>
        setCounts(
          d,
          (touched.length ? touched : rows).map((r) => ({
            id: r.x.id,
            qty: r.n,
            ...(r.costed ? { avg: r.avg } : {}),
            ...(touched.length && !r.typed && !r.moved ? { loose: true } : {}),
          }))
        )
      )
    );
    onClose();
  };
  const row = ({ x, n, avg, badCost, badCount, moved: on, costed: priced }: (typeof rows)[number]) => {
    const usd = x.currency === 'USD';
    const worth = n * (x.livePx ?? 0) * (usd ? m.fx : 1);
    const each = avg === undefined ? x.liveAvg : (avg ?? undefined);
    return (
      <div className="upd-r" key={x.id}>
        <span className="grow">
          <b>{x.name}</b>
          <span className="note blk" id={`q-${x.id}h`}>
            {badCount ? (
              <span className="bad">{unitOf(x)}數看不懂，寫法像 10、3.5</span>
            ) : badCost ? (
              <span className="bad">成本看不懂，寫法像 240、35.6</span>
            ) : (
              <>
                {x.liveEst && !on && '推算的，'}
                {mask(wan(worth))}
                {each && x.livePx ? `，買進至今 ${pctSigned((x.livePx / each - 1) * 100)}` : ''}
              </>
            )}
          </span>
        </span>
        <div className={cx('affix end', unitOf(x).length > 1 && 'wide')}>
          <span>{unitOf(x)}</span>
          <input
            className={cx('in', on && 'set')}
            inputMode="decimal"
            autoComplete="off"
            data-first={list[0] === x ? '' : undefined}
            aria-label={`${x.name} ${unitOf(x)}數`}
            aria-describedby={`q-${x.id}h`}
            aria-invalid={badCount}
            value={raw[x.id] ?? mask(sharesText(x.liveQty as number))}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setRaw((o) => ({ ...o, [x.id]: e.target.value }))}
          />
        </div>
        <div className="affix">
          <span>{usd ? 'US$' : 'NT$'}</span>
          <input
            className={cx('in', priced && 'set')}
            inputMode="decimal"
            autoComplete="off"
            aria-label={`${x.name} 平均成本，選填`}
            aria-describedby={`q-${x.id}h`}
            aria-invalid={badCost}
            placeholder="選填"
            value={cost[x.id] ?? (x.liveAvg ? mask(costText(x.liveAvg)) : '')}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setCost((o) => ({ ...o, [x.id]: e.target.value }))}
          />
        </div>
      </div>
    );
  };
  const some = (title: string, l: Asset[]) =>
    l.length > 0 && (
      <section>
        <div className="upd-r head">
          <h3>{title}</h3>
          <span className="note" aria-hidden="true">
            現在有幾股
          </span>
          <span className="note" aria-hidden="true">
            平均成本
          </span>
        </div>
        {rows.filter((r) => l.includes(r.x)).map(row)}
      </section>
    );
  return (
    <Sheet
      title="核對股數和成本"
      desc="照券商、基金平台上的數字改，沒差的不用動。這是更正，不算買賣。"
      size="lg"
      onClose={onClose}
      dirty={touched.length + bad.length > 0}
      pinned={
        tick > 0 && bad.length ? (
          <Problem
            list={bad.map((r) => `${gap(r.x.name)}的${r.badCount ? `${unitOf(r.x)}數` : '成本'}看不懂`)}
            tick={tick}
          />
        ) : undefined
      }
      footer={
        <>
          {left > 0 ? (
            <span className="grow note">
              <Zh>{`另外 ${left} 檔沒動，還是推算的`}</Zh>
            </span>
          ) : (
            finePointer() && <span className="grow note">Enter 下一格，Ctrl+Enter 儲存</span>
          )}
          <div className="end">
            <button className="btn primary" onClick={save}>
              {touched.length ? `儲存 ${touched.length} 檔` : '都對，記下來'}
            </button>
          </div>
        </>
      }
    >
      {!list.length && <p className="note">還沒有自動更新的項目。</p>}
      <div
        className="upd counts"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input')];
          all[all.indexOf(e.target as HTMLInputElement) + 1]?.focus();
        }}
      >
        {some(
          '用市值推算的',
          list.filter((x) => x.liveEst)
        )}
        {some(
          guess ? '確認過的' : '自動更新的',
          list.filter((x) => !x.liveEst)
        )}
      </div>
      {list.length > 0 && (
        <p className="note">
          <Zh>
            填了成本，就看得到每一檔從買進到現在賺賠多少（只看價格，不含匯率和股息）。之後再買，平均成本會自動重算。
          </Zh>
        </p>
      )}
      {guess > 0 && (
        <p className="note">
          <Zh>推算的數字和實際差一點點，市值就會跟著差一點點。核對過一次，之後買賣都會自己加減。</Zh>
        </p>
      )}
    </Sheet>
  );
}
