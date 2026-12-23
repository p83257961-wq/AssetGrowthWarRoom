import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { buildSnapshot, today, upsertSnapshot } from '../data/alloc';
import { closePrefill } from '../data/close';
import { normalizeRecords } from '../data/calc';
import type { RecordRow } from '../data/types';
import { monthName, monthOf, parseAmount, pctSigned, twd, wanSigned } from '../data/format';
import { AmountField, Field, Sheet, confirm, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

const str = (v: number) => (v ? String(Math.round(v)) : '');

export default function RecordSheet({ month, onClose }: { month?: string; onClose: () => void }) {
  const { g, a, m, setG, setA } = useApp();
  const mask = useMask();
  const existing = month ? g.records.find((r) => r.month === month) : undefined;
  const editing = !!existing;
  const first = month ?? m.missing[0] ?? m.cur;

  const prefill = (mo: string) => {
    const old = g.records.find((r) => r.month === mo);
    if (old)
      return {
        total: str(old.totalAssets), cash: str(old.cashAssets), other: str(old.otherAssets), in: str(old.netIn), out: str(old.netOut), debt: str(old.liabilities), note: old.note,
        from: editing ? '' : `${monthName(mo)}已經結過，儲存會蓋掉原本的數字`, asOf: old.asOf, inHint: '從外面放進來的錢，不是買股金額',
      };
    const p = closePrefill(mo, g, a, m.now);
    return { total: str(p.total), cash: str(p.cash), other: str(p.other), in: str(p.netIn), out: str(p.netOut), debt: str(p.debt), note: '', from: p.from, asOf: p.asOf, inHint: p.inHint };
  };
  const [mo, setMo] = useState(first);
  const [f, setF] = useState(() => prefill(first));
  const [given, setGiven] = useState(f.total);
  const [tried, setTried] = useState(false);
  const set = (k: 'total' | 'cash' | 'other' | 'in' | 'out' | 'debt' | 'note') => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const n = (s: string) => (s.trim() === '' ? 0 : parseAmount(s) ?? NaN);
  const v = { total: n(f.total), cash: n(f.cash), other: n(f.other), in: n(f.in), out: n(f.out), debt: n(f.debt) };
  // 自己改過總資產，就當成那個月月底的數字；沒改就沿用帶入那天
  const asOf = mo === m.cur && !editing ? today() : f.total === given ? f.asOf : undefined;

  const errors = [
    !/^\d{4}-\d{2}$/.test(mo) && '選一個月份',
    !(v.total > 0) && '總資產要大於 0',
    Object.values(v).some((x) => Number.isNaN(x) || x < 0) && '有欄位的數字看不懂或是負的',
    v.cash + v.other > v.total && '現金加其他不能超過總資產',
  ].filter(Boolean) as string[];

  const prev = useMemo(() => [...g.records].reverse().find((r) => r.month < mo), [g.records, mo]);
  const flow = v.in - v.out;
  const change = prev ? v.total - prev.totalAssets : 0;
  const market = change - flow;
  const rate = prev && prev.totalAssets > 0 ? (market / prev.totalAssets) * 100 : null;
  const wild = prev && prev.totalAssets > 0 && Math.abs(change / prev.totalAssets) > 0.4;
  const high = v.total > Math.max(0, ...g.records.filter((r) => r.month !== mo).map((r) => r.totalAssets));

  const save = async () => {
    setTried(true);
    if (errors.length) return;
    const row: RecordRow = { month: mo, totalAssets: v.total, cashAssets: v.cash, otherAssets: v.other, netIn: v.in, netOut: v.out, liabilities: v.debt, note: f.note.trim(), ...(asOf ? { asOf } : {}) };
    const moved = editing && mo !== month;
    if (moved && g.records.some((r) => r.month === mo) && !(await confirm({ title: `${monthName(mo)}已經有紀錄`, body: `搬過去會蓋掉原本的數字。`, ok: '蓋掉', danger: true }))) return;
    const before = g.records;
    const oldSnaps = a.snapshots;
    setG((s) => ({ records: normalizeRecords([...s.records.filter((r) => r.month !== mo && !(moved && r.month === month)), row]) }));
    // 本月月結時順便留一張配置快照，兩邊不用各記一次
    if (mo === m.cur && m.hasHoldings) setA((s) => ({ snapshots: upsertSnapshot(s.snapshots, buildSnapshot(s.assets, s.refData, new Date())) }));
    toast(editing ? '已儲存' : `${monthName(mo)}月結完成`, () => {
      setG({ records: before });
      setA({ snapshots: oldSnaps });
    });
    onClose();
  };
  const del = () => {
    const before = g.records;
    setG((s) => ({ records: s.records.filter((r) => r.month !== month) }));
    toast(`已刪除 ${month}`, () => setG({ records: before }));
    onClose();
  };

  return (
    <Sheet
      title={editing ? `${monthName(month as string, m.now.getFullYear())}的紀錄` : '月結'}
      desc={f.from || undefined}
      onClose={onClose}
      footer={
        <>
          {editing && (
            <button className="btn quiet danger" onClick={del}>
              <Trash2 size={16} /> 刪除
            </button>
          )}
          <div className="end">
            <button className="btn primary" onClick={save}>
              {editing ? '儲存' : '完成月結'}
            </button>
          </div>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="g2">
          <Field label="月份">
            {(id) => (
              <input
                id={id}
                className="in"
                type="month"
                value={mo}
                max={monthOf(m.now)}
                onChange={(e) => {
                  setMo(e.target.value);
                  if (editing || !/^\d{4}-\d{2}$/.test(e.target.value)) return;
                  const next = prefill(e.target.value);
                  setF(next);
                  setGiven(next.total);
                }}
              />
            )}
          </Field>
          <AmountField label="負債（選填）" value={f.debt} onChange={set('debt')} optional />
        </div>
        <AmountField label="月底總資產" value={f.total} onChange={set('total')} big first />
        <div className="g2">
          <AmountField label="其中現金" value={f.cash} onChange={set('cash')} hint="含緊急備用金" />
          <AmountField label="其中其他" value={f.other} onChange={set('other')} hint="保單、黃金等" />
        </div>
        <div className="g2">
          <AmountField label="這個月投入" value={f.in} onChange={set('in')} hint={f.inHint} note={f.inHint} />
          <AmountField label="這個月提領" value={f.out} onChange={set('out')} hint="拿出去用掉的錢，例如買房" />
        </div>
        <Field label="備註（選填）">{(id) => <input id={id} className="in" value={f.note} maxLength={60} placeholder="這個月發生了什麼" onChange={(e) => set('note')(e.target.value)} />}</Field>
        <button type="submit" hidden />
      </form>
      {tried && errors.length > 0 ? (
        <div className="warnbox" role="alert">{errors.join('；')}</div>
      ) : (
        prev && v.total > 0 && !errors.length && (
          <div className="result">
            <span>比 {monthName(prev.month, m.now.getFullYear())}</span>
            <b>{mask(wanSigned(change))}</b>
            {flow !== 0 && <span>＝ 進出 {mask(wanSigned(flow))}、市場 {mask(wanSigned(market))}</span>}
            {rate !== null && <span className={rate >= 0 ? 'up' : 'down'}>報酬 {pctSigned(rate, 2)}</span>}
            {high && <span className="tag good">新高</span>}
          </div>
        )
      )}
      {wild && !errors.length && <div className="warnbox">和上個月（{mask(twd(prev.totalAssets))}）差了 {pctSigned((change / prev.totalAssets) * 100, 0)}，確認一下有沒有多打或少打一位數。</div>}
    </Sheet>
  );
}
