import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp } from '../../ctx';
import { futureEvents, simBase } from '../../data/assume';
import { addMonths, duration, gap, monthDiff, parseAmount, uid } from '../../data/format';
import { shortOf, simulate } from '../../data/simulate';
import type { PlanEvent } from '../../data/types';
import { AmountField, Field, Problem, Seg, Sheet, chanceText, toast } from '../../ui/kit';
import type { Draft } from './useSim';

/** 加入或修改一筆未來的大筆收支 */
export default function EventSheet({ old, d, onClose }: { old?: PlanEvent; d: Draft; onClose: () => void }) {
  const { g, m, setG, act } = useApp();
  const [dir, setDir] = useState<'out' | 'in'>(old && old.amount > 0 ? 'in' : 'out');
  const [raw, setRaw] = useState(old ? String(Math.abs(old.amount)) : '');
  const [at, setAt] = useState(old?.at ?? addMonths(m.cur, 12));
  const [label, setLabel] = useState(old?.label ?? '');
  const [dirty, setDirty] = useState(false);
  const [tick, setTick] = useState(0);
  const n = parseAmount(raw);
  const late = !(at > m.cur);
  const errors = [
    raw.trim() === '' ? '金額還沒填' : n === null ? '金額看不懂，寫法像 300 萬、3000000' : n <= 0 && '金額要大於 0',
    late && '要選下個月以後的月份',
  ].filter(Boolean) as string[];
  const put = (f: (l: PlanEvent[]) => PlanEvent[]) =>
    act(() => setG((s) => ({ scenarioEvents: f(s.scenarioEvents).sort((a, b) => a.at.localeCompare(b.at)) })));
  /** 結果在頁面最上面，可能看不到：錢會不夠付的話，在通知裡就說 */
  const warning = (list: PlanEvent[]) => {
    const base = simBase(d, m.total, m.inflow, futureEvents(list, m.cur));
    const months = d.years * 12;
    const s = shortOf(simulate({ ...base, months, bands: 0 }), months);
    return s && s.chance >= 5 ? `。有 ${chanceText(s.chance)} 的機會錢會不夠付` : '';
  };
  const save = () => {
    setTick((x) => x + 1);
    if (errors.length || !n) return;
    const e: PlanEvent = { id: old?.id ?? uid(), at, amount: dir === 'out' ? -n : n, label: label.trim() };
    const next = [...g.scenarioEvents.filter((x) => x.id !== e.id), e];
    toast(
      (old ? `${gap(e.label || '這筆')}已儲存` : `已加入${e.label || (dir === 'out' ? '一筆支出' : '一筆收入')}`) +
        warning(next),
      put((l) => [...l.filter((x) => x.id !== e.id), e])
    );
    onClose();
  };
  const remove = () => {
    toast(
      `已刪除${old?.label || '這筆'}`,
      put((l) => l.filter((x) => x.id !== old?.id))
    );
    onClose();
  };
  return (
    <Sheet
      title={old ? `改${old.label || '這筆'}` : '加入未來的大筆收支'}
      onClose={onClose}
      dirty={dirty}
      pinned={tick > 0 && errors.length ? <Problem list={errors} tick={tick} /> : undefined}
      footer={
        <>
          {old && (
            <button className="btn quiet danger" onClick={remove}>
              <Trash2 size="1rem" /> 刪除
            </button>
          )}
          <div className="end">
            <button className="btn primary" onClick={save}>
              {old ? '儲存' : '加入'}
            </button>
          </div>
        </>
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
        <Seg<'out' | 'in'>
          full
          label="方向"
          value={dir}
          onChange={(v) => {
            setDir(v);
            setDirty(true);
          }}
          options={[
            { v: 'out', label: '支出' },
            { v: 'in', label: '收入' },
          ]}
        />
        <AmountField
          label="金額"
          value={raw}
          onChange={setRaw}
          big
          first
          was={old && Math.abs(old.amount)}
          hint="填那時候實際會付、會收的金額，不用自己換算通膨"
          placeholder="例如 300 萬"
          min={0.01}
          invalid={tick > 0 && !(n && n > 0)}
        />
        <div className="g2">
          <Field label="什麼時候" bad={late} hint={late ? '要選下個月以後' : `${duration(monthDiff(m.cur, at))}後`}>
            {(id, h) => (
              <input
                id={id}
                className="in"
                type="month"
                min={addMonths(m.cur, 1)}
                aria-describedby={h}
                aria-invalid={late}
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            )}
          </Field>
          <Field label="名稱（選填）">
            {(id) => (
              <input
                id={id}
                className="in"
                maxLength={10}
                value={label}
                placeholder={dir === 'out' ? '例如交屋、裝潢' : '例如貸款撥款'}
                onChange={(e) => setLabel(e.target.value)}
              />
            )}
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
