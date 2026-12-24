import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApp } from '../ctx';
import { KEYS, ls } from '../config';
import { touched } from '../data/close';
import { saveVersion } from '../data/history';
import { wan } from '../data/format';
import { SOURCES, dayText, fundTicker, getQuote, guessTicker, isFund, marketOf, parseShares, pickFund, priceText, roundValue, searchFunds, seenAt, sharesFrom, sharesText, unitOf, type Fund, type Quote } from '../data/quotes';
import type { Asset } from '../data/types';
import { Sheet, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

interface Found {
  /** null＝查無此檔 */
  q: Quote | null | 'err';
  /** 基金：名稱相近的級別，讓使用者選對的那一個 */
  funds?: Fund[];
  pick?: string;
}

/** 一次把能自動更新的標的都打開。股數先用市值反推，不知道確切股數也能馬上開始用 */
export default function AutoSheet({ onClose }: { onClose: () => void }) {
  const { a, g, m, setA, demo } = useApp();
  const mask = useMask();
  const [list] = useState(() => m.canAuto); // 打開的當下就固定，存檔後不會跳動
  const [got, setGot] = useState<Record<string, Found>>({});
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (demo) return;
    let live = true;
    const at = a.refData.valuesAt ? seenAt(a.refData.valuesAt) : undefined;
    const put = (id: string, f: Found) => live && setGot((o) => ({ ...o, [id]: f }));
    setGot({});
    for (const x of list) {
      const job = isFund(x)
        ? searchFunds(x.name).then((funds) => {
            const f = pickFund(funds, x.currency);
            put(x.id, { q: f ? quoteOf(f) : null, funds, pick: f?.id });
          })
        : getQuote({ ...x, liveCode: guessTicker(x) }, at).then((q) => put(x.id, { q }));
      job.catch(() => put(x.id, { q: 'err' }));
    }
    return () => {
      live = false;
    };
  }, [round]); // eslint-disable-line

  const row = (x: Asset) => {
    const r = got[x.id];
    const fund = r?.funds?.find((f) => f.id === r.pick);
    const ok = r?.q && r.q !== 'err' ? r.q : null;
    const cur = (fund?.cur as Asset['currency']) ?? x.currency;
    // 台幣記帳、美元計價的基金：先換成同一個幣別再除
    const worth = cur === x.currency ? x.value : cur === 'USD' ? x.value / m.fx : x.value * m.fx;
    const ticker = fund ? fundTicker(fund) : guessTicker(x);
    const typed = (raw[x.id] ?? '').trim();
    const guess = ok ? sharesFrom(worth, ok.then ?? ok.px, marketOf({ ...x, liveCode: ticker })) : 0;
    const n = typed ? parseShares(typed) : guess;
    const bad = typed !== '' && !(n !== null && n > 0);
    return { x, r, ok, fund, cur, ticker, guess, n: n ?? 0, bad, on: !!ok && !skip[x.id] && !bad && (n ?? 0) > 0 };
  };
  const rows = list.map(row);
  const on = rows.filter((r) => r.on);
  const loading = rows.some((r) => r.r === undefined);
  const lost = rows.filter((r) => r.r?.q === 'err');

  const save = () => {
    if (!on.length) return;
    const before = new Map(a.assets.map((x) => [x.id, x]));
    const ref = a.refData;
    saveVersion('開啟自動更新之前', g, a);
    const next = new Map<string, Partial<Asset>>(
      on.map(({ x, ok, n, ticker, cur }) => [
        x.id,
        {
          liveCode: ticker, currency: cur, liveQty: n, livePx: ok!.px, liveDay: ok!.day, ...(ok!.prev ? { livePrev: ok!.prev } : {}), value: roundValue(n * ok!.px, cur),
          ...(x.sellLimit && cur !== x.currency ? { sellLimit: Math.round(cur === 'USD' ? x.sellLimit / m.fx : x.sellLimit * m.fx) } : {}),
        },
      ])
    );
    const manualAt = ref.manualAt ?? ref.valuesAt;
    setA((s) => ({ assets: s.assets.map((x) => (next.has(x.id) ? { ...x, ...next.get(x.id) } : x)), refData: { ...touched(s.refData), ...(manualAt ? { manualAt } : {}) } }));
    ls.set(KEYS.quoteAt, String(Date.now()));
    toast(`${on.length} 檔改成自動更新`, () => setA((s) => ({ assets: s.assets.map((x) => (next.has(x.id) ? before.get(x.id) ?? x : x)), refData: { ...s.refData, valuesAt: ref.valuesAt, manualAt: ref.manualAt } })));
    onClose();
  };

  const status = ({ x, r, ok, fund, cur, ticker, bad }: (typeof rows)[number]) => {
    if (!r) return '查價格中…';
    if (r.q === 'err') return '現在連不上，先維持手動';
    if (!ok) return isFund(x) ? '找不到這檔基金。名稱改成正式全名再試' : '找不到這個代號，維持手動';
    if (bad) return <span className="down">看不懂這個{unitOf(x)}數</span>;
    // 名稱不是代號的（例如 Bitcoin），寫出抓的是哪一個
    return `${fund || ticker === x.name.trim().toUpperCase() ? '' : `${ticker}・`}${cur === 'USD' ? 'US$' : 'NT$'} ${priceText(ok.px)}・${dayText(ok.day)}${fund ? ' 淨值' : ''}`;
  };
  return (
    <Sheet
      title="自動更新市值"
      desc="市值＝股數 × 最近收盤價，每天自動算好。灰色是用你現在的市值反推的，直接用就可以；知道確切數字再填。"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <div className="grow note">來源 {SOURCES}。只送出代號，不送股數和金額</div>
          <button className="btn primary" disabled={loading || !on.length} onClick={save}>
            {loading ? '查價格中' : `開啟 ${on.length} 檔`}
          </button>
        </>
      }
    >
      {lost.length > 0 && !loading && (
        <div className="warnbox">
          {lost.length === rows.length ? '現在抓不到價格' : `${lost.map((r) => r.x.name).slice(0, 3).join('、')}抓不到價格`}，等一下再試。{' '}
          <button className="link" onClick={() => setRound((n) => n + 1)}>
            <RefreshCw size={13} style={{ display: 'inline', verticalAlign: -2 }} /> 重試
          </button>
        </div>
      )}
      <div className="upd auto">
        {rows.map((r) => {
          const { x, ok, fund, cur, guess, n, bad, on: use } = r;
          return (
            <div className={cx('upd-r', !use && 'off')} key={x.id}>
              <input type="checkbox" checked={!skip[x.id] && !!ok} disabled={!ok} aria-label={`自動更新 ${x.name}`} onChange={(e) => setSkip((o) => ({ ...o, [x.id]: !e.target.checked }))} />
              <div className="grow">
                <label htmlFor={`s-${x.id}`}><b style={{ fontWeight: 600 }}>{x.name}</b></label>
                <span className="note" style={{ display: 'block' }}>{status(r)}</span>
                {fund && (
                  <select className="pick" aria-label={`${x.name} 是哪一檔`} value={fund.id} onChange={(e) => { const f = r.r!.funds!.find((y) => y.id === e.target.value)!; setGot((o) => ({ ...o, [x.id]: { ...o[x.id], q: quoteOf(f), pick: f.id } })); }}>
                    {r.r!.funds!.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                )}
              </div>
              <div className={cx('affix end', unitOf(x).length > 1 && 'wide')}>
                <span>{unitOf(x)}</span>
                <input id={`s-${x.id}`} className="in" inputMode="decimal" autoComplete="off" disabled={!ok || skip[x.id]} aria-invalid={bad} placeholder={guess ? mask(sharesText(guess)) : ''} value={raw[x.id] ?? ''} onChange={(e) => setRaw((o) => ({ ...o, [x.id]: e.target.value }))} />
              </div>
              <span className="r nb dl mut">{use && ok ? mask(wan(n * ok.px * (cur === 'USD' ? m.fx : 1))) : ''}</span>
            </div>
          );
        })}
      </div>
      {rows.some((r) => r.fund) && <p className="note">基金查不到以前的淨值，灰色的單位數是概算。填對帳單或庫存頁上的單位數最準。</p>}
    </Sheet>
  );
}
const quoteOf = (f: Fund): Quote => ({ px: f.nav, prev: f.prev, day: f.day });
