import { useEffect, useRef } from 'react';
import type { Asset } from '../../data/types';
import type { OddPrice } from '../../data/quotes';
import { priceText, sharesText } from '../../data/quotes';
import type { Fund } from '../../data/source';
import { acctName } from '../../data/close';
import { wan } from '../../data/format';
import { AmountField, Check, Field, Seg, cx, glide } from '../../ui/kit';
import { useMask } from '../../ui/prefs';
import { accountsOf, avgFor, badPct, type Draft, type Kind, type Review, type Verdict } from './draft';
import type { Found } from './lookup';

/* 「新增／修改資產」表單裡的幾個區塊 */

interface PartProps {
  d: Draft;
  k: Kind;
  r: Review;
  set: (p: Partial<Draft>) => void;
}

/** 價格怪怪的：請他說是拆股、是真的、還是來源給錯 */
export function DoubtBox({ d, k, set, doubt, old }: Omit<PartProps, 'r'> & { doubt: OddPrice; old?: Asset }) {
  const mask = useMask();
  const was = old?.liveQty ?? 0;
  const broker = k.fund ? '基金平台' : '券商';
  if (!doubt.from)
    return (
      <div className="ask">
        照現在的{k.unit}數算，和原本的市值差很多。把{k.unit}數改成{broker}上的數字，按儲存就會開始自動更新。
      </div>
    );
  const s = doubt.split ?? 0;
  const why = s
    ? `，看起來${s > 1 ? `一股拆成 ${sharesText(s)} 股` : `每 ${sharesText(1 / s)} 股併成一股`}`
    : '，差太多了，也可能是來源給錯';
  const result: Record<Verdict, string> = {
    split: `${k.unit}數和平均成本已經從 ${mask(sharesText(was))} ${k.unit}換算好，和${broker}的不同就改`,
    real: `${k.unit}數不變，套用新價格`,
    wait: '先沿用舊價格，明天再抓一次',
  };
  return (
    <div className="ask">
      <span>
        收盤價從 {priceText(doubt.from)} 變成 {priceText(doubt.to)}
        {why}。跟{broker}核對一下：
      </span>
      <Seg<Verdict>
        full
        wrap
        label="價格為什麼變了"
        value={d.verdict}
        onChange={(verdict) =>
          set({
            verdict,
            shares: String(verdict === 'split' && s ? Math.round(was * s * 1e6) / 1e6 : was),
            // 自己改過平均成本的就不動
            ...(d.avg === avgFor(old, doubt, d.verdict) ? { avg: avgFor(old, doubt, verdict) } : {}),
          })
        }
        options={[
          ...(s ? [{ v: 'split' as const, label: '拆股了' }] : []),
          { v: 'real', label: '真的漲跌這麼多' },
          { v: 'wait', label: '價格不對' },
        ]}
      />
      <span className="note">{result[d.verdict]}</span>
    </div>
  );
}

/** 同一檔基金有很多級別，要選對帳單上的那一個 */
export function FundField({
  code,
  funds,
  word,
  setWord,
  choose,
}: {
  code: string;
  funds: Found<Fund[]>;
  word: string;
  setWord: (s: string) => void;
  choose: (f: Fund) => void;
}) {
  const list = Array.isArray(funds) ? funds : [];
  const id = code.slice(2);
  return (
    <Field label="對應的基金" hint={list.length > 1 ? '同一檔基金有很多級別，選對帳單上的那一個' : undefined}>
      {(i) =>
        list.length > 0 ? (
          <select
            id={i}
            className="in"
            value={id}
            onChange={(e) => {
              const f = list.find((x) => x.id === e.target.value);
              if (f) choose(f);
            }}
          >
            {!list.some((f) => f.id === id) && <option value={id}>{code ? '目前設定的這檔' : '請選擇'}</option>}
            {list.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={i}
            className="in"
            value={word}
            placeholder={
              funds === 'load' ? '找基金中…' : funds === 'err' ? '現在連不上，等一下再試' : '打基金全名或關鍵字'
            }
            onChange={(e) => setWord(e.target.value)}
          />
        )
      }
    </Field>
  );
}

/** 每月定期定額 */
export function DcaFields({
  d,
  k,
  r,
  set,
  assets,
  was,
  tried,
  only,
}: PartProps & { assets: Asset[]; was?: number; tried: boolean; /** 整張表單就只有這幾格 */ only?: boolean }) {
  // 一勾起來就多三格，最後一格（從哪裡扣）要看得到，不能躲在視窗下緣外面
  const box = useRef<HTMLDivElement>(null);
  const was0 = useRef(d.dca);
  useEffect(() => {
    if (d.dca && !was0.current) box.current?.scrollIntoView({ block: 'end', behavior: glide() });
    was0.current = d.dca;
  }, [d.dca]);
  return (
    <>
      {!only && (
        <Check checked={d.dca} onChange={(dca) => set({ dca })} hint={`扣款隔天自動加${k.unit}數`}>
          每月定期定額
        </Check>
      )}
      {d.dca && (
        <div className={cx('stack form', !only && 'tail')} ref={box}>
          <div className="g2">
            <Field
              label="每月幾號"
              bad={!r.dca.okDay}
              hint={!r.dca.okDay ? '請填 1 到 31' : r.dca.day > 28 ? '小月會算在最後一天' : undefined}
            >
              {(i, h) => (
                <input
                  id={i}
                  className="in"
                  inputMode="numeric"
                  aria-describedby={h}
                  aria-invalid={tried && !r.dca.okDay}
                  value={d.dcaDay}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => set({ dcaDay: e.target.value.trim() })}
                />
              )}
            </Field>
            <AmountField
              label="每次扣款"
              first={only}
              value={d.dcaRaw}
              onChange={(dcaRaw) => set({ dcaRaw })}
              min={1}
              placeholder="例如 5000"
              was={was}
              invalid={tried && !(r.dca.amount > 0)}
            />
          </div>
          <Field
            label="從哪裡扣"
            hint={d.dcaFrom ? '那個帳戶的餘額會一起減掉；不夠扣的那次，算外面存進來的' : '每次扣的都算外面存進來的'}
          >
            {(i, h) => (
              <select
                id={i}
                className="in"
                aria-describedby={h}
                value={d.dcaFrom}
                onChange={(e) => set({ dcaFrom: e.target.value })}
              >
                <option value="">沒記在這裡的帳戶（例如薪轉）</option>
                {accountsOf(assets).map((x) => (
                  <option key={x.id} value={x.id}>
                    {acctName(x)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      )}
    </>
  );
}

/** 占比的格子：右邊寫 % */
export function PctField({
  label,
  value,
  onChange,
  hint,
  bad,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  hint?: string;
  bad: boolean;
  placeholder?: string;
}) {
  return (
    <Field label={label} bad={bad} hint={hint}>
      {(i, h) => (
        <div className="affix end">
          <span>%</span>
          <input
            id={i}
            className="in"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            placeholder={placeholder}
            aria-describedby={h}
            aria-invalid={bad}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )}
    </Field>
  );
}

/** 上限、最多可賣、不再加碼、完全不動 */
export function RuleFields({ d, r, set, fx }: PartProps & { fx: number }) {
  const mask = useMask();
  return (
    <>
      <div className="hr" />
      <div className="g2">
        <PctField
          label="占比上限"
          value={d.cap}
          onChange={(cap) => set({ cap })}
          bad={badPct(r.cap)}
          hint="超過就在總覽提醒"
          placeholder="不設"
        />
        <AmountField
          label="調整時最多可賣"
          value={d.limit}
          onChange={(limit) => set({ limit })}
          unit={d.cur === 'USD' ? 'US$' : 'NT$'}
          hint="留空不限，0 是不賣"
          echo={d.cur === 'USD' ? (n) => <>約 {mask(wan(n * fx))}</> : undefined}
          placeholder="不限"
          optional
        />
      </div>
      <Check checked={d.noBuy} onChange={(noBuy) => set({ noBuy })} hint="低於目標時，把錢補到別的項目">
        不再加碼
      </Check>
      <Check checked={d.hold} onChange={(hold) => set({ hold })} hint="試算時不買也不賣，總覽也不再提醒它超標">
        完全不動
      </Check>
    </>
  );
}
