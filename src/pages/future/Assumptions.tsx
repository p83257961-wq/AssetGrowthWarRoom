import { useApp } from '../../ctx';
import { autoAdd } from '../../data/assume';
import { pct, wan, wanSigned } from '../../data/format';
import { Check, Seg, Slider, toast } from '../../ui/kit';
import { useMask } from '../../ui/prefs';
import type { useDraft } from './useSim';

const PRESETS = [
  { k: '保守', r: 5, vol: 14 },
  { k: '一般', r: 7, vol: 16 },
  { k: '積極', r: 9, vol: 20 },
];

/** 假設：每一格都能拉，改了會自動存。「改回去」寫在標題旁邊，不能把下面的滑桿推走 */
export default function Assumptions({ d, set, changed, reset, accept }: ReturnType<typeof useDraft>) {
  const { m } = useApp();
  const mask = useMask();
  const auto = autoAdd(m.inflow);
  const vol = m.stats?.recentVol ? Math.max(0, Math.min(45, Math.round(m.stats.recentVol))) : null;
  return (
    <section className="card stack assume" id="assume" aria-labelledby="as-h">
      <div className="card-h">
        <h2 id="as-h">假設</h2>
        <span className="note no-p">{changed ? '已經存好' : '拉拉看，改了會自動存'}</span>
        {changed && (
          <div className="end">
            <button className="link soft" onClick={reset}>
              改回去
            </button>
            <button
              className="link soft"
              onClick={() => {
                accept();
                toast('以後就用這組假設');
              }}
            >
              就用這組
            </button>
          </div>
        )}
      </div>
      <Seg
        full
        label="報酬和波動，整組套用"
        value={PRESETS.find((p) => d.r === p.r && d.vol === p.vol)?.k}
        onChange={(k) => {
          const p = PRESETS.find((x) => x.k === k);
          if (p) set({ r: p.r, vol: p.vol });
        }}
        options={PRESETS.map((p) => ({ v: p.k, label: p.k }))}
      />
      <Slider
        label="年化報酬"
        min={-10}
        max={30}
        step={0.5}
        value={d.r}
        format={(v) => pct(v)}
        onChange={(r) => set({ r })}
        hint={d.r > 10 ? '比長期平均高，會太樂觀' : '全球股市長期約 7–10%'}
      />
      <Slider
        label="一年上下波動"
        min={0}
        max={45}
        step={1}
        value={d.vol}
        format={(v) => pct(v, 0)}
        onChange={(v) => set({ vol: v })}
        hint={
          vol !== null && Math.abs(vol - d.vol) >= 3 ? (
            <>
              你近一年約 {vol}%<span className="no-p">，</span>
              <button className="link soft" onClick={() => set({ vol })}>
                用這個
              </button>
            </>
          ) : undefined
        }
      />
      <Slider
        label="每個月存進來"
        min={-200000}
        max={500000}
        step={5000}
        value={d.add ?? auto}
        format={(v) => (v === 0 ? '0' : mask(wanSigned(v)))}
        onChange={(v) => set({ add: v })}
        hint={
          d.add === null ? (
            '照你平常存的'
          ) : (
            <button className="link soft" onClick={() => set({ add: null })}>
              改回平常的 {mask(wan(auto))}
            </button>
          )
        }
      />
      <Slider
        label="存的錢每年增加"
        min={0}
        max={10}
        step={0.5}
        value={d.grow}
        format={(v) => pct(v)}
        onChange={(grow) => set({ grow })}
      />
      <Slider
        label="通膨"
        min={0}
        max={6}
        step={0.1}
        value={d.inflation}
        format={(v) => pct(v)}
        onChange={(inflation) => set({ inflation })}
      />
      <Check
        checked={d.real}
        onChange={(real) => set({ real })}
        hint={`扣掉每年 ${pct(d.inflation)} 通膨，比較貼近實際能買到的東西；目標也照今天的物價算`}
      >
        換算成今天的購買力
      </Check>
    </section>
  );
}
