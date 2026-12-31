import { useEffect, useRef, useState } from 'react';
import type { Asset } from '../../data/types';
import { getQuotes, searchFunds, type Cutoff, type Fund, type Quote } from '../../data/source';

/** load＝查詢中，err＝連不上，null＝查無此檔 */
export type Found<T> = T | 'load' | 'err';

/** 示範模式不連線，給一個假的價格 */
const fake = (ticker: string, day: string): Quote => ({
  px: 20 + ([...ticker].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 9973, 7) % 4000) / 10,
  day,
});

/** 查一檔的最近收盤價。代號停止變動一下才查。at＝順便查那天的價格，反推股數用 */
export function useQuote(
  on: boolean,
  { category, currency, liveCode }: Pick<Asset, 'category' | 'currency'> & { liveCode: string },
  /** last＝上次抓到的價格和日期：拆股的話，前一個交易日的收盤要靠它換算 */
  o: { at?: Cutoff; demo: string | false; last?: Pick<Asset, 'livePx' | 'liveDay'>; got: (q: Quote) => void }
): Found<Quote | null> {
  const [quote, setQuote] = useState<Found<Quote | null>>('load');
  const latest = useRef(o);
  latest.current = o;
  useEffect(() => {
    if (!on) return;
    const { demo, at, last } = latest.current;
    let live = true;
    const put = (q: Found<Quote | null>) => {
      if (!live) return;
      setQuote(q);
      if (q && typeof q === 'object') latest.current.got(q);
    };
    setQuote('load');
    const t = setTimeout(
      () => {
        if (demo) return put(fake(liveCode, demo));
        const one = { id: 'x', category, currency, liveCode, livePx: last?.livePx, liveDay: last?.liveDay };
        void getQuotes([one], at).then((r) => put(r.get('x') ?? null));
      },
      demo ? 0 : 350
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on, category, currency, liveCode]);
  return quote;
}

/** 用名稱找基金。還沒選過級別的，先猜一般人買的那一種 */
export function useFunds(on: boolean, word: string, first: (l: Fund[]) => void): Found<Fund[]> {
  const [funds, setFunds] = useState<Found<Fund[]>>('load');
  const latest = useRef(first);
  latest.current = first;
  useEffect(() => {
    if (!on || word.length < 2) return;
    let live = true;
    setFunds('load');
    const t = setTimeout(() => {
      searchFunds(word)
        .then((l) => {
          if (!live) return;
          setFunds(l);
          latest.current(l);
        })
        .catch(() => live && setFunds('err'));
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on, word]);
  return funds;
}
