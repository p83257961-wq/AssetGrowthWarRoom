import { useState } from 'react';
import { acctName } from '../data/close';
import { ASK, type Need } from '../data/money';
import type { Answer } from '../data/quick';
import type { Asset } from '../data/types';
import { amid, gap, native, wan } from '../data/format';
import { Seg, useLow, useTyping } from '../ui/kit';
import { useMask } from '../ui/prefs';

type Pick = Answer['kind'];
/** 用一句話說錢從哪來、去哪了。一行版的提問、存好之後的通知都用這句 */
export function briefOf(q: Need, a: Answer, assets: Asset[]): string {
  const more = q.net > 0;
  if (a.kind === 'fix') return '只更正股數';
  if (a.kind === 'gain') return `${q.kind === 'both' ? '差額' : ''}${more ? '算股息、利息' : '算手續費和稅'}`;
  if (a.kind === 'flow') return more ? '算外面存進來的' : '算拿出去用的';
  const other = assets.find((x) => x.id === a.with);
  return other ? (more ? `從「${other.name}」扣` : `放進「${other.name}」`) : '兩邊都改好了';
}
/** 帳裡互換、但還沒說是哪一項：不能存 */
export const unsure = (q: Need | null, a: Answer) => !!q && a.kind === 'swap' && !a.with && !q.done;

/** 錢變多變少時問一句從哪來、去哪了。先選好最可能的答案，不擋流程；選了帳裡的，另一邊會一起改好。
    金額小、或手機上正在打字時，只留一行說明，要改再展開 */
export function MoneyQuestion({
  q,
  what,
  mixed,
  assets,
  value,
  onChange,
  gone,
  canFix,
  past,
  fresh,
  tried,
}: {
  q: Need;
  what: string;
  /** 同一次有買也有賣，說的是相抵之後的 */
  mixed?: boolean;
  assets: Asset[];
  value: Answer;
  onChange: (v: Answer) => void;
  /** 整項刪掉：多一個「記錯了」 */
  gone?: boolean;
  /** 股數可能只是更正 */
  canFix?: boolean;
  /** 補記以前的：從那天到現在價格變了，總資產會差那一段漲跌 */
  past?: boolean;
  /** 新增的一項：也可能本來就有，現在才記 */
  fresh?: boolean;
  /** 按過儲存了，還沒選好的要標出來 */
  tried?: boolean;
}) {
  const mask = useMask();
  const typing = useTyping();
  const low = useLow();
  const [wide, setWide] = useState(false);
  const { net, kind, list, done } = q;
  const more = net > 0,
    trade = kind === 'trade';
  const sum = <b className="nb">{mask(wan(Math.abs(net)))}</b>;
  /** 買股票，但帳裡沒有一個現金帳戶付得起：只可能是外面的錢 */
  const poor = trade && !list.length;
  const opts: { v: Pick; label: string }[] = [
    ...(kind === 'both'
      ? [
          { v: 'gain' as const, label: more ? '股息、利息' : '手續費、稅' },
          { v: 'flow' as const, label: more ? '外面存進來的' : '拿出去用了' },
        ]
      : trade
        ? [
            ...(poor ? [] : [{ v: 'swap' as const, label: more ? '帳裡的現金' : '放進帳裡的現金' }]),
            { v: 'flow' as const, label: more ? '外面存進來的' : '拿出去用了' },
          ]
        : more
          ? [
              { v: 'flow' as const, label: '外面存進來的' },
              ...(list.length || done ? [{ v: 'swap' as const, label: '賣掉投資換的' }] : []),
              { v: 'gain' as const, label: '股息、利息' },
            ]
          : [
              { v: 'flow' as const, label: '拿出去用了' },
              ...(list.length || done ? [{ v: 'swap' as const, label: '拿去投資了' }] : []),
              ...(gone ? [] : [{ v: 'gain' as const, label: '手續費、稅' }]),
            ]),
    ...(gone || canFix ? [{ v: 'fix' as const, label: gone ? '記錯了' : '更正股數' }] : []),
  ];
  const pick = (v: Pick) =>
    onChange(
      v === 'swap'
        ? { kind: v, with: q.first.kind === 'swap' ? q.first.with : trade ? list[0]?.id : done ? '' : undefined }
        : { kind: v }
    );
  const other = assets.find((x) => x.id === value.with);
  /** 選了帳裡互換，卻沒說是哪一項 */
  const lost = !!tried && unsure(q, value);
  const result =
    value.kind === 'fix' ? (
      gone ? (
        '不算投資虧損，也不算你拿出去的'
      ) : (
        '只把數字改正確，不算買賣'
      )
    ) : value.kind === 'gain' ? (
      !more ? (
        '算在投資的成本裡，不會記成拿出去的錢'
      ) : (
        '算投資賺的，不會記成存進來的錢'
      )
    ) : value.kind === 'flow' && fresh ? (
      '外面存進來的，或本來就有、現在才記。不算投資賺的'
    ) : value.kind === 'flow' ? (
      `算${more ? '存進來' : '拿出去'}的錢，不算投資${more ? '賺的' : '虧的'}`
    ) : other ? (
      <>
        「{other.name}」會一起{more ? '減' : '加'} {mask(wan(Math.abs(net)))}
        {past ? '' : '，總資產不變'}
      </>
    ) : done ? (
      '兩邊都改好了，總資產不變'
    ) : (
      '選一項，另一邊會一起改好'
    );
  const title =
    kind === 'both' ? (
      <>
        買賣和餘額都改了，還{more ? '多' : '差'} {sum}
      </>
    ) : trade ? (
      <>
        {mixed
          ? `買賣${amid(what)}之後，${more ? '還要' : '多出'}`
          : more
            ? `買${amid(what)}花了`
            : gone
              ? `${gap(what)}值`
              : `${gap(what)}賣了`}{' '}
        {sum}
      </>
    ) : (
      <>
        {gap(what)}
        {more ? '多了' : gone ? '裡面有' : '少了'} {sum}
      </>
    );
  if (!wide && !unsure(q, value) && (typing || (low && !gone) || (!gone && Math.abs(net) < ASK)))
    return (
      <button type="button" className="ask one" onClick={() => setWide(true)}>
        <span>
          {title}，{briefOf(q, value, assets)}
        </span>
        <span className="link">改</span>
      </button>
    );
  return (
    <div className="ask" role="group" aria-label={`${gap(what)}的錢${more ? '是哪來的' : '去哪了'}`}>
      <span>
        {title}。{poor ? '帳裡的現金不夠付，算外面存進來的' : more ? '錢是哪來的？' : '錢去哪了？'}
      </span>
      {opts.length > 1 && <Seg<Pick> full wrap label="來源" value={value.kind} onChange={pick} options={opts} />}
      {value.kind === 'swap' && (list.length > 0 || !done) && (
        <label className="pair">
          <span>{trade ? (more ? '從哪個帳戶扣' : '放進哪個帳戶') : more ? '賣了哪一項' : '買了哪一項'}</span>
          <select
            className="in"
            aria-invalid={lost}
            value={value.with ?? ''}
            onChange={(e) => onChange({ kind: 'swap', with: e.target.value || undefined })}
          >
            {!trade && <option value="">{done ? '已經改好了' : '請選一項'}</option>}
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {acctName(x)}（{mask(native(x.value, x.currency))}）
              </option>
            ))}
          </select>
        </label>
      )}
      <span className={lost ? 'note bad' : 'note'} role={lost ? 'alert' : undefined}>
        {lost ? '還沒選是哪一項，選了才能存' : result}
      </span>
    </div>
  );
}
