import { useEffect, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { useApp } from '../ctx';
import { KEYS, ls } from '../config';
import { toTwd } from '../data/alloc';
import { typedAt } from '../data/close';
import { saveAsset } from '../data/edit';
import { saveVersion } from '../data/history';
import { wan } from '../data/format';
import { FIRST, dayText, parseShares, priceText, sharesFrom, sharesText } from '../data/quotes';
import { SOURCES, fundTicker, getQuote, pickFund, searchFunds, seenAt, type Fund, type Quote } from '../data/source';
import { guessTicker, isFund, marketOf, unitOf } from '../data/ticker';
import type { Asset } from '../data/types';
import { Sheet, Zh, cx, toast } from '../ui/kit';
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
  const { a, g, m, edit, demo } = useApp();
  const mask = useMask();
  const [list] = useState(() => m.canAuto); // 打開的當下就固定，存檔後不會跳動
  const [got, setGot] = useState<Record<string, Found>>({});
  const [raw, setRaw] = useState<Record<string, string>>({});
  /** 自己勾過或取消過的；沒動過的看算出來的市值合不合理 */
  const [use, setUse] = useState<Record<string, boolean>>({});
  const [round, setRound] = useState(0);
  /** 每一項的市值是什麼時候填的：股數要用那天的價格去除 */
  const [seen] = useState(() => new Map(list.map((x) => [x.id, typedAt(x, a.refData)])));

  useEffect(() => {
    if (demo) return;
    let live = true;
    const put = (id: string, f: Found) => live && setGot((o) => ({ ...o, [id]: f }));
    setGot({});
    for (const x of list) {
      const job = isFund(x)
        ? searchFunds(x.name).then((funds) => {
            const f = pickFund(funds, x.currency);
            put(x.id, { q: f ? quoteOf(f) : null, funds, pick: f?.id });
          })
        : getQuote({ ...x, liveCode: guessTicker(x) }, whenOf(seen.get(x.id))).then((q) => put(x.id, { q }));
      job.catch(() => put(x.id, { q: 'err' }));
    }
    return () => {
      live = false;
    };
  }, [round, list, demo, seen]);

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
    const twd = ok ? (n ?? 0) * ok.px * (cur === 'USD' ? m.fx : 1) : 0,
      was = toTwd(x, m.fx);
    // 用同一天的價格比：和原本的市值差太多，多半是數量不對、或選錯級別。先不勾，要自己確認
    const then = ok ? (n ?? 0) * (ok.then ?? ok.px) : 0;
    const off = !!ok && !bad && worth > 0 && Math.abs(then / worth - 1) > FIRST;
    return {
      x,
      r,
      ok,
      fund,
      cur,
      ticker,
      guess,
      n: n ?? 0,
      bad,
      off,
      twd,
      was,
      on: !!ok && (use[x.id] ?? !off) && !bad && (n ?? 0) > 0,
    };
  };
  const rows = list.map(row);
  const on = rows.filter((r) => r.on);
  const loading = rows.some((r) => r.r === undefined);
  const lost = rows.filter((r) => r.r?.q === 'err');

  const save = () => {
    if (!on.length) return;
    saveVersion('開啟自動更新之前', g, a);
    const undo = edit((d) =>
      on.reduce((b, { x, ok, n, ticker, cur }) => {
        const { category, name, targetPercent, cap, noBuy, hold, noTarget, sellLimit } = x;
        const limit =
          sellLimit && cur !== x.currency ? Math.round(cur === 'USD' ? sellLimit / m.fx : sellLimit * m.fx) : sellLimit;
        // 沒有自己填的，就是用市值推算的
        return (
          saveAsset(b, x.id, x, {
            category,
            name,
            currency: cur,
            targetPercent,
            cap,
            noBuy,
            hold,
            noTarget,
            sellLimit: limit,
            qty: n,
            live: { code: ticker, px: ok!.px, prev: ok!.prev, day: ok!.day, est: !(raw[x.id] ?? '').trim() },
          }) ?? b
        );
      }, d)
    );
    ls.set(KEYS.quoteAt, String(Date.now()));
    toast(`${on.length} 項改成自動更新`, undo);
    onClose();
  };

  const status = ({ x, r, ok, fund, cur, ticker, bad, off, twd, was }: (typeof rows)[number]) => {
    if (!r) return '查價格中…';
    if (r.q === 'err') return '現在連不上，先維持自己填';
    if (!ok) return isFund(x) ? '找不到這檔基金。把名稱改成正式全名再試' : '找不到這個代號，先維持自己填';
    if (bad) return <span className="bad">{unitOf(x)}數看不懂，寫法像 10、3.5</span>;
    if (off)
      return (
        <span className="far">
          算出來 {mask(wan(twd))}，和原本的 {mask(wan(was))}差很多，沒錯再勾
        </span>
      );
    // 名稱不是代號的（例如 Bitcoin），寫出抓的是哪一個
    const which = fund || ticker === x.name.trim().toUpperCase() ? '' : `${ticker}，`;
    return (
      <>
        {which}
        {cur === 'USD' ? 'US$' : 'NT$'} {priceText(ok.px)}（{dayText(ok.day)}
        {fund ? ' 淨值' : ''}），<span className="nb">共 {mask(wan(twd))}</span>
      </>
    );
  };
  return (
    <Sheet
      title="自動更新市值"
      desc="市值＝股數 × 最近收盤價，每天自動算好。寫「約」的是用你現在的市值推算的，可以先開啟，之後再到「核對股數和成本」改。"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <div className="grow note">
            <Zh>{`來源 ${SOURCES}。只送出代號，不送股數和金額`}</Zh>
          </div>
          <button className="btn primary" disabled={loading || !on.length} onClick={save}>
            {loading ? '查價格中' : `開啟 ${on.length} 項`}
          </button>
        </>
      }
    >
      {lost.length > 0 && !loading && (
        <div className="warnbox">
          {lost.length === rows.length
            ? '現在抓不到價格'
            : `${lost
                .map((r) => r.x.name)
                .slice(0, 3)
                .join('、')}抓不到價格`}
          ，等一下再試。{' '}
          <button className="link" onClick={() => setRound((n) => n + 1)}>
            <RefreshCw size=".8125rem" style={{ display: 'inline', verticalAlign: -2 }} /> 重試
          </button>
        </div>
      )}
      <div className="upd auto">
        {rows.map((r) => {
          const { x, ok, fund, guess, bad, on: yes } = r;
          return (
            <div className={cx('upd-r', !yes && 'off')} key={x.id}>
              <label className="tick">
                <input
                  type="checkbox"
                  checked={yes}
                  disabled={!ok}
                  aria-label={`自動更新 ${x.name}`}
                  onChange={(e) => setUse((o) => ({ ...o, [x.id]: e.target.checked }))}
                />
              </label>
              <div className="grow">
                <label htmlFor={`s-${x.id}`}>
                  <b>{x.name}</b>
                </label>
                <span className="note blk">{status(r)}</span>
                {fund && (
                  <span className="pick">
                    {/* 看得到的是會換行的全名，真正的選單透明疊在上面 */}
                    <span aria-hidden="true">{fund.name}</span>
                    <ChevronDown size="1rem" aria-hidden="true" />
                    <select
                      aria-label={`${x.name} 是哪一檔`}
                      value={fund.id}
                      onChange={(e) => {
                        const f = r.r!.funds!.find((y) => y.id === e.target.value)!;
                        setGot((o) => ({ ...o, [x.id]: { ...o[x.id], q: quoteOf(f), pick: f.id } }));
                      }}
                    >
                      {r.r!.funds!.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </span>
                )}
              </div>
              <div className={cx('affix end', unitOf(x).length > 1 && 'wide')}>
                <span>{unitOf(x)}</span>
                <input
                  id={`s-${x.id}`}
                  className="in"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`${x.name} ${unitOf(x)}數`}
                  data-sum=""
                  disabled={!ok}
                  aria-invalid={bad}
                  placeholder={guess ? `約 ${mask(sharesText(guess))}` : ''}
                  value={raw[x.id] ?? ''}
                  onChange={(e) => setRaw((o) => ({ ...o, [x.id]: e.target.value }))}
                />
              </div>
            </div>
          );
        })}
      </div>
      {rows.some((r) => r.fund) && (
        <p className="note">
          <Zh>
            基金查不到以前的淨值，寫「約」的單位數是推算的。換了級別會重新推算；填對帳單或平台庫存頁上的單位數最準。
          </Zh>
        </p>
      )}
    </Sheet>
  );
}
const quoteOf = (f: Fund): Quote => ({ px: f.nav, prev: f.prev, day: f.day });
const whenOf = (t = 0) => (t ? seenAt(t) : undefined);
