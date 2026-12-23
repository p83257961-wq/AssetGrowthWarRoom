import { wan } from '../data/format';
import { Seg } from '../ui/kit';
import { useMask } from '../ui/prefs';

export type Move = 'flow' | 'swap';
/** 錢變多變少時問一句來源。答錯只影響報酬率，不影響總資產，所以放在旁邊、給預設值，不擋流程 */
export function MoneyQuestion({ delta, what, value, onChange }: { delta: number; what: string; value: Move; onChange: (v: Move) => void }) {
  const mask = useMask();
  const more = delta > 0;
  return (
    <div className="ask" role="group" aria-label={`${what}的來源`}>
      <span>
        {what}{more ? '多了' : '少了'} <b className="nb">{mask(wan(Math.abs(delta)))}</b>，這筆錢是
      </span>
      <Seg<Move>
        full
        label="來源"
        value={value}
        onChange={onChange}
        options={more ? [{ v: 'flow', label: '外面放進來的' }, { v: 'swap', label: '賣標的換來的' }] : [{ v: 'flow', label: '拿出去用了' }, { v: 'swap', label: '拿去買標的' }]}
      />
      <span className="note">{value === 'flow' ? `會記成${more ? '投入' : '提領'}，不算投資${more ? '獲利' : '虧損'}` : '帳內互換，不影響報酬率'}</span>
    </div>
  );
}
