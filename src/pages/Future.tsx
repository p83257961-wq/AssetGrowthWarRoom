import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { chanceWithin, reachMonth, simulate } from '../data/simulate';
import { autoAdd, futureEvents, readAssume, simBase, type Assume } from '../data/assume';
import { addMonths, duration, monthDiff, parseAmount, pct, uid, wan, wanSigned } from '../data/format';
import type { PlanEvent } from '../data/types';
import { AmountField, Amt, Check, chanceText, Field, Seg, Sheet, Slider, cx, toast, useMobile } from '../ui/kit';
import { FanChart } from '../ui/charts';
import { useMask } from '../ui/prefs';
import { KEYS, ls } from '../config';

const FAR = 600;

function EventSheet({ old, onClose }: { old?: PlanEvent; onClose: () => void }) {
  const { m, setG } = useApp();
  const [dir, setDir] = useState<'out' | 'in'>(old && old.amount > 0 ? 'in' : 'out');
  const [raw, setRaw] = useState(old ? String(Math.abs(old.amount)) : '');
  const [at, setAt] = useState(old?.at ?? addMonths(m.cur, 12));
  const [label, setLabel] = useState(old?.label ?? '');
  const n = parseAmount(raw);
  const ok = !!n && n > 0 && at > m.cur;
  const save = () => {
    if (!ok) return;
    const e: PlanEvent = { id: old?.id ?? uid(), at, amount: dir === 'out' ? -n : n, label: label.trim() };
    setG((s) => ({ scenarioEvents: [...s.scenarioEvents.filter((x) => x.id !== e.id), e].sort((a, b) => a.at.localeCompare(b.at)) }));
    onClose();
  };
  return (
    <Sheet
      title={old ? '修改這筆' : '加入未來的大筆收支'}
      onClose={onClose}
      footer={
        <>
          {old && (
            <button
              className="btn quiet danger"
              onClick={() => {
                setG((s) => ({ scenarioEvents: s.scenarioEvents.filter((x) => x.id !== old.id) }));
                toast('已刪除', () => setG((s) => ({ scenarioEvents: [...s.scenarioEvents, old].sort((a, b) => a.at.localeCompare(b.at)) })));
                onClose();
              }}
            >
              <Trash2 size={16} /> 刪除
            </button>
          )}
          <div className="end"><button className="btn primary" disabled={!ok} onClick={save}>{old ? '儲存' : '加入'}</button></div>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Seg full label="方向" value={dir} onChange={setDir} options={[{ v: 'out', label: '支出' }, { v: 'in', label: '收入' }]} />
        <AmountField label="金額" value={raw} onChange={setRaw} big first placeholder="300萬" min={0.01} />
        <div className="g2">
          <Field label="什麼時候" reserve bad={at <= m.cur} hint={at <= m.cur ? '要選下個月以後' : `${duration(monthDiff(m.cur, at))}後`}>{(id) => <input id={id} className="in" type="month" min={addMonths(m.cur, 1)} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
          <Field label="名稱" reserve>{(id) => <input id={id} className="in" maxLength={10} value={label} placeholder={dir === 'out' ? '交屋、裝潢' : '貸款撥款'} onChange={(e) => setLabel(e.target.value)} />}</Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

export default function Future() {
  const { m, g, setG, open } = useApp();
  const mask = useMask();
  const mobile = useMobile();
  const [x, setX] = useState<Assume>(readAssume);
  const [ev, setEv] = useState<PlanEvent | 'new' | null>(null);
  useEffect(() => void ls.set(KEYS.assume, JSON.stringify(x)), [x]);
  const set = (p: Partial<Assume>) => setX((o) => ({ ...o, ...p }));

  const auto = autoAdd(m.inflow);
  const add = x.add ?? auto;
  const mine = m.stats && m.stats.recentMonths >= 6 ? { r: Math.round(m.stats.recentAnn * 2) / 2, vol: Math.round(m.stats.recentVol) } : null;
  const presets = [
    { k: '保守', r: 5, vol: 14 },
    { k: '長期平均', r: 7, vol: 16 },
    ...(mine ? [{ k: `我的近 ${m.stats?.recentMonths} 個月`, r: Math.max(-10, Math.min(30, mine.r)), vol: Math.max(0, Math.min(45, mine.vol)) }] : []),
  ];
  const events = useMemo(() => futureEvents(g.scenarioEvents, m.cur), [g.scenarioEvents, m.cur]);
  const months = x.years * 12;

  const input = useDeferredValue(useMemo(() => ({ base: simBase(x, m.total, m.inflow, events), net: m.netWorth }), [x.r, x.vol, x.add, x.grow, events, m.total, m.inflow, m.netWorth])); // eslint-disable-line
  const needFar = g.fireExpense > 0;
  const sim = useMemo(
    () => simulate({ ...input.base, months: Math.max(360, needFar ? FAR : 0) }),
    [input, needFar]
  );
  const simNet = useMemo(
    () => (needFar && input.net !== input.base.start ? simulate({ ...input.base, start: Math.max(0, input.net), months: FAR }) : sim),
    [input, needFar, sim]
  );

  const infl = g.inflationPct / 100;
  const k = (i: number) => (x.real ? Math.pow(1 + infl, i / 12) : 1);
  const cut = (a: number[]) => a.slice(0, months + 1).map((v, i) => v / k(i));
  const view = useMemo(() => ({ p10: cut(sim.p10), p25: cut(sim.p25), p50: cut(sim.p50), p75: cut(sim.p75), p90: cut(sim.p90) }), [sim, months, x.real, infl]); // eslint-disable-line
  const goalAt = g.goalValue > 0 ? (i: number) => g.goalValue / k(i) : null;
  const chance = useMemo(() => (g.goalValue > 0 ? chanceWithin(sim, () => g.goalValue, months) : null), [sim, g.goalValue, months]);
  const reach = useMemo(() => {
    if (!(g.goalValue > 0)) return null;
    const at = () => g.goalValue;
    // 只看 30 年內，和總覽的算法一致
    const by = (line: number[]) => reachMonth(line.slice(0, 361), at);
    return { mid: by(sim.p50), best: by(sim.p90), worst: by(sim.p10) };
  }, [sim, g.goalValue]);
  const ym = (i: number | null) => (i === null ? '30 年以後' : `${addMonths(m.cur, i).slice(0, 4)} 年 ${Number(addMonths(m.cur, i).slice(5))} 月`);

  /* 財務自由 */
  const need = Math.max(0, g.fireExpense - g.firePassiveIncome);
  const fire = useMemo(() => {
    if (!(g.fireExpense > 0)) return null;
    const number = (need * 100) / g.fireSwr;
    const at = (i: number) => number * Math.pow(1 + infl, i / 12);
    return {
      number,
      best: reachMonth(simNet.p90, at), mid: reachMonth(simNet.p50, at), worst: reachMonth(simNet.p10, at),
      c10: chanceWithin(simNet, at, 120), c20: chanceWithin(simNet, at, 240),
      later: at,
    };
  }, [g.fireExpense, g.fireSwr, need, infl, simNet]);
  const base = Math.max(0, m.liabilities > 0 ? m.netWorth : m.total);
  const when = (i: number | null) => (i === null ? '50 年內到不了' : i === 0 ? '已經達成' : `${duration(i)}後`);

  if (!(m.total > 0))
    return (
      <div className="page">
        <div className="empty">
          <h1>先有資產才能試算未來</h1>
          <p className="note">加入持倉或做一次月結後，這裡會估算幾年後可能有多少、多久能財務自由。</p>
          <div className="acts"><button className="btn primary" onClick={() => open({ k: 'asset' })}>新增資產</button></div>
        </div>
      </div>
    );

  const end = view.p50.length - 1;
  // 年份刻度放在每年一月；看兩年時再加季度
  const ticks = Array.from({ length: months + 1 }, (_, i) => ({ i, mo: addMonths(m.cur, i) }))
    .filter((t) => t.mo.endsWith('-01') || (x.years <= 2 && /-(04|07|10)$/.test(t.mo)))
    .map((t) => ({ i: t.i, label: t.mo.endsWith('-01') ? t.mo.slice(0, 4) : `${Number(t.mo.slice(5))}月` }));
  return (
    <div className="page">
      <h1 className="sr">未來</h1>
      <div className="sc">
        <section className="card stack o3" aria-labelledby="as-h" style={{ gap: 18 }}>
          <h2 id="as-h" style={{ fontSize: 16 }}>假設</h2>
          <div className="chips">
            {presets.map((p) => (
              <button key={p.k} className="chip" aria-pressed={x.r === p.r && x.vol === p.vol} onClick={() => set({ r: p.r, vol: p.vol })}>
                {p.k}
              </button>
            ))}
          </div>
          <Slider label="年化報酬" min={-10} max={30} step={0.5} value={x.r} format={(v) => pct(v)} onChange={(r) => set({ r })} hint={x.r > 10 ? '高於長期股市平均，推越多年越樂觀' : undefined} />
          <Slider label="一年上下波動" min={0} max={45} step={1} value={x.vol} format={(v) => pct(v, 0)} onChange={(vol) => set({ vol })} />
          <Slider label="每個月投入" min={-200000} max={500000} step={5000} value={add} format={(v) => (v === 0 ? '0' : mask(wanSigned(v)))} onChange={(v) => set({ add: v })}
            hint={x.add === null ? '依你近一年的例行投入' : <button className="link" style={{ fontWeight: 500 }} onClick={() => set({ add: null })}>改回自動（{mask(wan(auto))}）</button>} />
          <Slider label="投入每年增加" min={0} max={10} step={0.5} value={x.grow} format={(v) => pct(v)} onChange={(grow) => set({ grow })} />
          <Slider label="通膨" min={0} max={6} step={0.1} value={g.inflationPct} format={(v) => pct(v)} onChange={(inflationPct) => setG({ inflationPct })} />
          <div className="hr" />
          <div>
            <div className="card-h" style={{ marginBottom: 4 }}>
              <h3 style={{ fontSize: 14 }}>未來的大筆收支</h3>
              <div className="end"><button className="btn sm" onClick={() => setEv('new')}><Plus size={15} /> 加入</button></div>
            </div>
            {g.scenarioEvents.length === 0 ? (
              <p className="note">例如交屋款、裝潢、貸款撥款。</p>
            ) : (
              <div className="menu">
                {g.scenarioEvents.map((e) => (
                  <button key={e.id} onClick={() => setEv(e)} style={{ padding: '7px 10px' }}>
                    <span className="grow">
                      <b>{e.label || (e.amount < 0 ? '支出' : '收入')}</b>
                      <small>{e.at.replace('-', '/')}{e.at <= m.cur ? '（已過，不計入）' : ''}</small>
                    </span>
                    <Amt v={e.amount} signed />
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <div className="stack col">
          <section className="card o1" aria-labelledby="fan-h">
            <div className="bar-h">
              <h2 id="fan-h" style={{ fontSize: 16 }}>可能有多少</h2>
              <div className="end" style={{ overflowX: 'auto', maxWidth: '100%' }}>
                <Seg label="看幾年" value={x.years} onChange={(years) => set({ years })} options={[2, 5, 10, 20, 30].map((v) => ({ v, label: `${v} 年` }))} />
              </div>
            </div>
            <p className="say" aria-live="polite">
              {x.years} 年後最可能是 <b className="nb">{mask(wan(view.p50[end]))}</b>
              。運氣差時約 <b className="nb">{mask(wan(view.p10[end]))}</b>，運氣好時約 <b className="nb">{mask(wan(view.p90[end]))}</b>。
            </p>
            {reach && chance !== null && (
              <p className="say">
                {reach.mid === 0 ? (
                  <>{mask(wan(g.goalValue))}目標已經達成。</>
                ) : (
                  <>
                    {mask(wan(g.goalValue))}目標最可能在 <b className="nb">{ym(reach.mid)}</b>達成<span className="mut">（運氣好 {ym(reach.best)}，運氣差 {ym(reach.worst)}）</span>。{x.years} 年內達成的機會是 <b className="nb">{chanceText(chance)}</b>。
                  </>
                )}
              </p>
            )}
            <div style={{ marginTop: 14 }}>
              <FanChart
                {...view}
                height={mobile ? 270 : 340}
                goal={goalAt}
                events={events.filter((e) => e.month <= months)}
                ticks={ticks}
                axis={(v) => mask(wan(v).replace(/\.0 /, ' ').replace(' ', ''))}
                summary={`${x.years} 年試算圖`}
                readout={(i) => (
                  <>
                    <span>{i === 0 ? '現在' : addMonths(m.cur, i).replace('-', '/')}</span>
                    <b>{mask(wan(view.p50[i]))}</b>
                    <span>八成機會落在 {mask(wan(view.p10[i]))} 到 {mask(wan(view.p90[i]))}</span>
                  </>
                )}
              />
            </div>
            <div className="legend" style={{ marginTop: 12, alignItems: 'center' }}>
              <span><i style={{ background: 'var(--c-etf)', height: 3 }} /> 最可能</span>
              <span><i style={{ background: 'color-mix(in srgb, var(--c-etf) 36%, var(--surface))' }} /> 一半的機會</span>
              <span><i style={{ background: 'color-mix(in srgb, var(--c-etf) 14%, var(--surface))' }} /> 八成的機會</span>
            </div>
            <div style={{ marginTop: 16 }}>
              <Check checked={x.real} onChange={(real) => set({ real })} hint={`扣掉每年 ${pct(g.inflationPct)} 通膨，比較貼近實際能買到的東西`}>換算成今天的購買力</Check>
            </div>
          </section>

          <section className="card stack o4" aria-labelledby="fire-h">
            <h2 id="fire-h" style={{ fontSize: 16 }}>財務自由</h2>
            <FireInputs />
            {fire ? (
              <>
                <p className="say">
                  {need === 0 ? (
                    <>退休後的收入已經夠用，不需要靠投資組合。</>
                  ) : (
                    <>
                      需要 <b className="nb">{mask(wan(fire.number))}</b>，現在走到 <b className="nb">{pct((base / fire.number) * 100)}</b>。照目前的假設，最可能 <b className="nb">{when(fire.mid)}</b>{fire.mid ? <>（{addMonths(m.cur, fire.mid).slice(0, 4)} 年）</> : ''}達成。
                    </>
                  )}
                </p>
                {need > 0 && (
                  <>
                    <div className="bar" role="img" aria-label={`達成 ${pct((base / fire.number) * 100)}`}><i style={{ width: `${Math.min(100, (base / fire.number) * 100)}%` }} /></div>
                    <dl className="stats">
                      <div><dt className="k">運氣好</dt><dd>{when(fire.best)}</dd></div>
                      <div><dt className="k">運氣差</dt><dd>{when(fire.worst)}</dd></div>
                      <div><dt className="k">10 年內達成的機會</dt><dd>{chanceText(fire.c10)}</dd></div>
                      <div><dt className="k">20 年內達成的機會</dt><dd>{chanceText(fire.c20)}</dd></div>
                    </dl>
                    <p className="note">
                      金額用今天的物價填就好，門檻會照每年 {pct(g.inflationPct)} 通膨墊高{fire.mid ? <>，到 {addMonths(m.cur, fire.mid).slice(0, 4)} 年會變成 {mask(wan(fire.later(fire.mid)))}</> : ''}。{m.liabilities > 0 && '有負債，所以用扣掉負債後的淨值計算。'}
                    </p>
                  </>
                )}
              </>
            ) : (
              <p className="note">填退休後一年想花多少，就會算出需要多少資產、大概什麼時候達成。</p>
            )}
          </section>
          <p className="note o5" style={{ padding: '0 6px' }}>
            用 1,000 種隨機的漲跌順序試算，「運氣差」和「運氣好」各代表最差、最好的一成。這是依假設推估，不是預測，也不是投資建議。
          </p>
        </div>
      </div>
      {ev && <EventSheet old={ev === 'new' ? undefined : ev} onClose={() => setEv(null)} />}
    </div>
  );
}

function FireInputs() {
  const { g, setG } = useApp();
  const [exp, setExp] = useState(g.fireExpense ? String(g.fireExpense) : '');
  const [inc, setInc] = useState(g.firePassiveIncome ? String(g.firePassiveIncome) : '');
  useEffect(() => setExp((v) => (parseAmount(v) === g.fireExpense || (!v && !g.fireExpense) ? v : g.fireExpense ? String(g.fireExpense) : '')), [g.fireExpense]);
  useEffect(() => setInc((v) => (parseAmount(v) === g.firePassiveIncome || (!v && !g.firePassiveIncome) ? v : g.firePassiveIncome ? String(g.firePassiveIncome) : '')), [g.firePassiveIncome]);
  return (
    <>
      <div className="g2">
        <AmountField label="退休後一年要花" value={exp} placeholder="600萬" onChange={(r, n) => { setExp(r); if (n === null ? !r.trim() : n >= 0) setG({ fireExpense: n ?? 0 }); }} />
        <AmountField label="退休後每年還有的收入" value={inc} placeholder="0" hint="分紅、租金、年金" optional onChange={(r, n) => { setInc(r); if (n === null ? !r.trim() : n >= 0) setG({ firePassiveIncome: n ?? 0 }); }} />
      </div>
      <div className={cx('set')}>
        <div>
          <span>每年提領比例</span>
          <Seg label="每年提領比例" value={g.fireSwr} onChange={(fireSwr) => setG({ fireSwr })} options={[{ v: 4, label: '4%' }, { v: 3.5, label: '3.5%' }, { v: 3.25, label: '3.25%' }]} />
        </div>
      </div>
      <p className="note" style={{ marginTop: -8 }}>4% 是以退休 30 年估的；想更早退休，選 3.25% 到 3.5% 比較保險。</p>
    </>
  );
}
