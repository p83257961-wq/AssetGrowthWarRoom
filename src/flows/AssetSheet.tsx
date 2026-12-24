import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { defaultCurrency, fromTwd, orderedCategories, toTwd } from '../data/alloc';
import { ASK_CASH, cashFlow, isCashLike, mainCash, touched } from '../data/close';
import { CASH, DEFAULT_CATEGORIES, EMERGENCY, type Asset, type Currency } from '../data/types';
import { native, parseAmount, uid, wan } from '../data/format';
import { AmountField, Check, Field, Seg, Sheet, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';
import { MoneyQuestion, type Move } from './MoneyQuestion';
import { dayText, fundTicker, getQuotes, guessTicker, isAuto, isFund, marketOf, parseShares, pickFund, priceText, roundValue, searchFunds, seenAt, sharesFrom, stopAuto, unitOf, type Fund, type Quote } from '../data/quotes';
import { dcaStart } from '../data/auto';

const NEW = '＋ 新類別';

export default function AssetSheet({ id, category, onClose }: { id?: string; category?: string; onClose: () => void }) {
  const { a, g, m, setA, setG, demo } = useApp();
  const mask = useMask();
  const old = a.assets.find((x) => x.id === id);
  const cats = [...new Set([...orderedCategories(a.assets, a.categoryOrder), ...a.categoryOrder, ...DEFAULT_CATEGORIES])];
  const [cat, setCat] = useState(old?.category ?? category ?? cats[0]);
  const [custom, setCustom] = useState('');
  const [name, setName] = useState(old?.name ?? '');
  const [cur, setCur] = useState<Currency>(old?.currency ?? defaultCurrency(old?.category ?? category ?? cats[0]));
  const [value, setValue] = useState(old ? String(old.value) : '');
  const [target, setTarget] = useState(old && old.targetPercent ? String(old.targetPercent) : '');
  const [cap, setCap] = useState(old?.cap !== undefined ? String(old.cap) : '');
  const [limit, setLimit] = useState(old?.sellLimit !== undefined ? String(old.sellLimit) : '');
  const [noBuy, setNoBuy] = useState(!!old?.noBuy);
  const [hold, setHold] = useState(!!old?.hold);
  const [rules, setRules] = useState(old?.cap !== undefined || old?.sellLimit !== undefined || !!old?.noBuy || !!old?.hold);
  const [picked, setPicked] = useState<Move | null>(null);
  const [removing, setRemoving] = useState(false);
  const [tried, setTried] = useState(false);
  const [auto, setAuto] = useState(!!old && isAuto(old));
  const [code, setCode] = useState(old?.liveCode && old.liveCode !== guessTicker(old) ? old.liveCode : '');
  const [shares, setShares] = useState(old && isAuto(old) ? String(old.liveQty) : '');
  const [quote, setQuote] = useState<Quote | null | 'load' | 'err'>('load');
  const [funds, setFunds] = useState<Fund[] | 'load' | 'err'>('load');
  const [kw, setKw] = useState('');
  const [dca, setDca] = useState(!!old?.liveDca);
  const [dcaDay, setDcaDay] = useState(String(old?.liveDca?.day ?? 6));
  const [dcaRaw, setDcaRaw] = useState(old?.liveDca ? String(old.liveDca.amount) : '');

  const finalCat = cat === NEW ? custom.trim() : cat;
  const safe = finalCat === EMERGENCY;
  /* 自動股價：代號留空就用名稱當代號 */
  const byName = guessTicker({ category: finalCat, currency: cur, name });
  const ticker = (code.trim() || byName).toUpperCase();
  const market = marketOf({ category: finalCat, currency: cur, liveCode: ticker });
  const fund = isFund({ category: finalCat }) || code.startsWith('F:');
  const fits = finalCat !== CASH && !safe && (market !== null || auto || fund || ['美股ETF', '美股', '台股', '虛擬貨幣'].includes(finalCat));
  const using = auto && fits;
  // 抓不到新的就先用上次的價格
  const px = quote && typeof quote === 'object' ? quote : old?.livePx && old.liveDay && old.liveCode === ticker ? { px: old.livePx, prev: old.livePrev, day: old.liveDay } : null;
  const count = shares.trim() === '' ? 0 : parseShares(shares, old?.liveQty ?? 0);
  useEffect(() => {
    if (!using || !market || demo) return;
    let live = true;
    setQuote('load');
    const at = old && !isAuto(old) && a.refData.valuesAt ? seenAt(a.refData.valuesAt) : undefined;
    const id = setTimeout(() => {
      void getQuotes([{ id: 'x', category: finalCat, currency: cur, liveCode: ticker }], at).then((r) => {
        const q = r.get('x') ?? null;
        if (!live) return;
        setQuote(q);
        // 第一次開啟：先用現在的市值反推股數
        if (q && q !== 'err' && old && !isAuto(old) && old.value > 0) {
          const worth = cur === old.currency ? old.value : cur === 'USD' ? old.value / m.fx : old.value * m.fx;
          setShares((s) => s || String(sharesFrom(worth, q.then ?? q.px, market)));
        }
      });
    }, 350);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [using, market, ticker, cur, finalCat]); // eslint-disable-line
  /* 基金：用名稱找對應的級別 */
  const word = kw.trim() || name.trim();
  useEffect(() => {
    if (!using || !fund || demo || word.length < 2) return;
    let live = true;
    setFunds('load');
    const id = setTimeout(() => {
      searchFunds(word)
        .then((l) => {
          if (!live) return;
          setFunds(l);
          const f = code ? undefined : pickFund(l, cur);
          if (f) choose(f);
        })
        .catch(() => live && setFunds('err'));
    }, 450);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [using, fund, word]); // eslint-disable-line
  const choose = (f: Fund) => {
    setCode(fundTicker(f));
    if (f.cur !== cur) switchCur(f.cur as Currency);
  };
  const dcaAmount = parseAmount(dcaRaw);
  const dcaN = Number(dcaDay);
  const dcaBad = using && dca && (!(dcaAmount && dcaAmount > 0) || !(Number.isInteger(dcaN) && dcaN >= 1 && dcaN <= 31));
  const v = using ? (px && count !== null ? roundValue(count * px.px, cur) : null) : value.trim() === '' ? 0 : parseAmount(value, old?.value ?? 0);
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const t = num(target), c = num(cap), l = limit.trim() === '' ? undefined : parseAmount(limit);
  const badPct = (x?: number) => x !== undefined && (!Number.isFinite(x) || x < 0 || x > 100);
  const errors = [!name.trim() && '名稱', !finalCat && '類別', using ? (!market || !px) ? (fund ? '對應的基金' : '代號（要先抓得到股價）') : !(count && count > 0) && `${unitOf({ category: finalCat, currency: cur, liveCode: ticker })}數` : (v === null || v < 0) && '市值', badPct(t) && '目標占比（0–100）', badPct(c) && '上限（0–100）', l === null && '最多可賣', dcaBad && '定期定額的日期和金額'].filter(Boolean);
  const twdEcho = (n: number) => `約 ${wan(n * m.fx)}台幣`;
  const others = a.assets.filter((x) => x.id !== id && x.category !== EMERGENCY).reduce((s, x) => s + x.targetPercent, 0);
  const sum = others + (safe ? 0 : t && Number.isFinite(t) ? t : 0);

  /* 總資產因為這次編輯變多變少時，弄清楚是不是投資賺賠 */
  const delta = v === null ? 0 : (cur === 'USD' ? v * m.fx : v) - (old ? toTwd(old, m.fx) : 0);
  const tracked = g.records.length > 0 || a.snapshots.length > 0;
  const asks = tracked && Math.abs(delta) >= ASK_CASH && (!old || isCashLike({ category: finalCat }));
  const kind = picked ?? 'flow';
  const cash = mainCash(a.assets.filter((x) => x.id !== id));

  const save = () => {
    setTried(true);
    if (errors.length) return;
    const next: Asset = {
      ...stopAuto(old ?? ({} as Asset)), id: old?.id ?? uid(), category: finalCat, name: name.trim(), currency: cur, value: v as number, targetPercent: safe ? 0 : t ?? 0,
      ...(using && px ? { liveCode: ticker, liveQty: count as number, livePx: px.px, liveDay: px.day, ...(px.prev ? { livePrev: px.prev } : {}) } : {}),
      // 改日期時不能往回推，已經記過的月份不會再記一次
      ...(using && dca && dcaAmount ? { liveDca: { day: dcaN, amount: dcaAmount, last: [old?.liveDca?.last ?? '', old?.liveDca?.day === dcaN ? '' : dcaStart(dcaN, m.now)].sort().pop() as string } } : {}),
    };
    delete next.cap;
    delete next.sellLimit;
    delete next.noBuy;
    delete next.hold;
    if (!safe) {
      if (hold) next.hold = true;
      if (c !== undefined) next.cap = c;
      if (l !== undefined && l !== null) next.sellLimit = l;
      if (noBuy) next.noBuy = true;
    }
    const before = a.assets;
    setA((s) => ({
      assets: old ? s.assets.map((x) => (x.id === old.id ? next : x)) : [...s.assets, next],
      categoryOrder: s.categoryOrder.includes(finalCat) ? s.categoryOrder : [...s.categoryOrder, finalCat],
      ...(old?.value !== next.value ? { refData: touched(s.refData) } : {}),
    }));
    const fid = uid();
    if (asks && kind === 'flow') setG((s) => ({ flows: [cashFlow(delta, old ? next.name : `新增 ${next.name}`, fid), ...s.flows] }));
    toast(old ? '已儲存' : `已新增 ${next.name}`, () => {
      setA((s) => ({ assets: old ? s.assets.map((x) => before.find((b) => b.id === x.id && x.id === old.id) ?? x) : s.assets.filter((x) => x.id !== next.id) }));
      setG((s) => ({ flows: s.flows.filter((f) => f.id !== fid) }));
    });
    onClose();
  };
  const worth = old ? toTwd(old, m.fx) : 0;
  const del = (how?: Move) => {
    if (!old) return;
    // 還有市值的標的，刪掉前先問錢去哪了
    if (!how && tracked && worth >= ASK_CASH) return setRemoving(true);
    const at = a.assets.findIndex((x) => x.id === old.id);
    const fid = uid();
    const into = how === 'swap' ? cash : undefined;
    const add = (list: Asset[], sign: 1 | -1) => list.map((x) => (into && x.id === into.id ? { ...x, value: Math.max(0, Math.round((x.value + sign * fromTwd(worth, x.currency, m.fx)) * 100) / 100) } : x));
    setA((s) => ({ assets: add(s.assets.filter((x) => x.id !== old.id), 1), refData: touched(s.refData) }));
    if (how === 'flow') setG((s) => ({ flows: [cashFlow(-worth, `移除 ${old.name}`, fid), ...s.flows] }));
    toast(`已刪除 ${old.name}`, () => {
      setA((s) => (s.assets.some((x) => x.id === old.id) ? {} : { assets: add([...s.assets.slice(0, at), old, ...s.assets.slice(at)], -1) }));
      setG((s) => ({ flows: s.flows.filter((f) => f.id !== fid) }));
    });
    onClose();
  };
  /** 換幣別時金額跟著換算，台幣價值不變 */
  const switchCur = (n: Currency) => {
    if (n === cur) return;
    const x = parseAmount(value, old?.value ?? 0);
    const conv = (y: number) => String(n === 'USD' ? Math.round((y / m.fx) * 100) / 100 : Math.round(y * m.fx));
    if (x) setValue(conv(x));
    const y = limit.trim() ? parseAmount(limit) : null;
    if (y) setLimit(conv(y));
    setCur(n);
  };
  const peers = a.assets.filter((x) => x.category === old?.category);
  const pi = peers.findIndex((x) => x.id === id);
  const move = (d: -1 | 1) => {
    const swap = peers[pi + d];
    if (!old || !swap) return;
    setA((s) => {
      const list = [...s.assets];
      const i = list.findIndex((x) => x.id === old.id), j = list.findIndex((x) => x.id === swap.id);
      [list[i], list[j]] = [list[j], list[i]];
      return { assets: list };
    });
  };

  return (
    <Sheet
      title={old ? old.name || '未命名' : '新增資產'}
      onClose={onClose}
      head={
        old && peers.length > 1 ? (
          <>
            <button className="icon" disabled={pi <= 0} onClick={() => move(-1)} aria-label="往上移" title="在清單裡往上移">
              <ArrowUp size={18} />
            </button>
            <button className="icon" disabled={pi >= peers.length - 1} onClick={() => move(1)} aria-label="往下移" title="在清單裡往下移">
              <ArrowDown size={18} />
            </button>
          </>
        ) : undefined
      }
      footer={
        <>
          {old && (
            <button className="btn quiet danger" onClick={() => del()}>
              <Trash2 size={16} /> 刪除
            </button>
          )}
          <div className="end">
            <button className="btn primary" onClick={save}>
              {old ? '儲存' : '新增'}
            </button>
          </div>
        </>
      }
    >
      {removing && (
        <div className="ask" role="alert">
          <span>這 <b>{mask(wan(worth))}</b> 去哪了？</span>
          <div className="g2" style={{ gap: 8 }}>
            <button className="btn" onClick={() => del('swap')}>{cash ? `換成現金，加到 ${cash.name}` : '換成別的資產'}</button>
            <button className="btn" onClick={() => del('flow')}>拿出帳本了</button>
          </div>
          <span className="note">選對了，報酬率才不會把它當成虧損。</span>
        </div>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {using ? (
          <AmountField
            label={`${unitOf({ category: finalCat, currency: cur, liveCode: ticker })}數`}
            value={shares}
            onChange={setShares}
            unit={unitOf({ category: finalCat, currency: cur, liveCode: ticker })}
            base={old?.liveQty ?? 0}
            min={1e-8}
            parse={parseShares}
            big
            first={!!old}
            placeholder="100"
            echo={px ? (n) => <>× {priceText(px.px)}（{dayText(px.day)} {fund ? '淨值' : '收盤'}）＝ {mask(native(n * px.px, cur))}{cur === 'USD' && `，約 ${mask(wan(n * px.px * m.fx))}`}</> : undefined}
            hint={
              px ? `${cur === 'USD' ? 'US$' : 'NT$'} ${priceText(px.px)}（${dayText(px.day)} ${fund ? '淨值' : '收盤'}）`
              : fund && !code ? (funds === 'load' ? '找基金中…' : funds === 'err' ? '現在連不上基金資料，等一下再試' : '先選對應的基金')
              : !market ? '填對代號才抓得到股價，例如 VTI、0050、BTC'
              : quote === null ? `找不到 ${ticker.replace(/^F:[ST]\./, '')}，檢查一下`
              : quote === 'err' ? '現在抓不到價格，等一下再試'
              : '查價格中…'
            }
          />
        ) : (
          <AmountField label="市值" value={value} onChange={setValue} unit={cur === 'USD' ? 'US$' : 'NT$'} base={old?.value ?? 0} big first={!!old} echo={cur === 'USD' ? twdEcho : undefined} />
        )}
        {fits && (
          <Check
            checked={auto}
            onChange={(on) => {
              setAuto(on);
              if (!on && v) setValue(String(v));
            }}
            hint={auto ? `每天自動抓${fund ? '淨值' : '收盤價'}，市值不用自己填` : `填${fund ? '單位數' : '股數'}就好，市值每天自動算`}
          >
            自動更新市值
          </Check>
        )}
        {using && fund && (
          <Field label="對應的基金" hint={Array.isArray(funds) && funds.length > 1 ? '同一檔基金有很多級別，選對帳單上的那一個' : undefined}>
            {(i) =>
              Array.isArray(funds) && funds.length > 0 ? (
                <select id={i} className="in" value={code.slice(2)} onChange={(e) => { const f = funds.find((x) => x.id === e.target.value); if (f) choose(f); }}>
                  {!funds.some((f) => f.id === code.slice(2)) && <option value={code.slice(2)}>{code ? '目前設定的這檔' : '請選擇'}</option>}
                  {funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              ) : (
                <input id={i} className="in" value={kw} placeholder={funds === 'load' ? '找基金中…' : funds === 'err' ? '現在連不上，等一下再試' : '打基金全名或關鍵字'} onChange={(e) => setKw(e.target.value)} />
              )
            }
          </Field>
        )}
        {asks && (old ? <MoneyQuestion what={old.name} delta={delta} value={kind} onChange={setPicked} /> : (
          <div className="ask" role="group" aria-label="這筆資產的來源">
            <span>這 <b className="nb">{mask(wan(delta))}</b> 是</span>
            <Seg<Move> full label="來源" value={kind} onChange={setPicked} options={[{ v: 'flow', label: '新放進帳本的' }, { v: 'swap', label: '用帳內的錢買的' }]} />
            <span className="note">{kind === 'flow' ? '包含以前就有、現在才補記的。會記成投入，不算投資獲利' : '記得把付錢的那個帳戶也改掉，總資產才不會重複'}</span>
          </div>
        ))}
        {using && !fund && (code !== '' || !byName || quote === null) && (
          <Field label="代號" bad={!market && code.trim() !== ''} hint={!market && code.trim() !== '' ? '看不懂這個代號' : undefined}>
            {(i) => <input id={i} className="in" value={code} maxLength={10} autoCapitalize="characters" autoComplete="off" placeholder={byName || (cur === 'TWD' ? '0050' : 'VTI')} onChange={(e) => setCode(e.target.value)} />}
          </Field>
        )}
        <div className="g2">
          <Field label="名稱">{(i) => <input id={i} className="in" data-first={old ? undefined : ''} value={name} maxLength={30} placeholder="VTI" aria-invalid={tried && !name.trim()} onChange={(e) => setName(e.target.value)} />}</Field>
          <div className="field">
            <span className="lb">幣別</span>
            <Seg full label="幣別" value={cur} onChange={switchCur} options={[{ v: 'TWD', label: '台幣' }, { v: 'USD', label: '美元' }]} />
          </div>
        </div>
        <div className="g2">
          <Field label="類別">
            {(i) => (
              <select
                id={i}
                className="in"
                value={cat}
                onChange={(e) => {
                  setCat(e.target.value);
                  if (code.startsWith('F:') && ['美股ETF', '美股', '台股', '虛擬貨幣'].includes(e.target.value)) setCode('');
                  if (!old && !value) setCur(defaultCurrency(e.target.value));
                }}
              >
                {[...cats, NEW].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            )}
          </Field>
          {cat === NEW ? (
            <Field label="新類別名稱">{(i) => <input id={i} className="in" value={custom} maxLength={12} placeholder="房產" onChange={(e) => setCustom(e.target.value)} />}</Field>
          ) : safe ? (
            <div className="field">
              <span className="lb">目標占比</span>
              <p className="note" style={{ paddingTop: 9 }}>緊急備用金不列入配置</p>
            </div>
          ) : (
            <Field label="目標占比" reserve bad={badPct(t) || sum > 100.05} hint={badPct(t) ? '請填 0 到 100' : `全部加起來 ${Number(sum.toFixed(1))}%`}>
              {(i, h) => (
                <div className="affix end">
                  <span>%</span>
                  <input id={i} className="in" inputMode="decimal" autoComplete="off" value={target} placeholder="0" aria-describedby={h} aria-invalid={badPct(t)} onChange={(e) => setTarget(e.target.value)} />
                </div>
              )}
            </Field>
          )}
        </div>
        {using && (
          <>
            <Check checked={dca} onChange={setDca} hint={`扣款隔天自動加${fund ? '單位數' : '股數'}，並記成投入`}>
              每月定期定額
            </Check>
            {dca && (
              <div className="g2">
                <Field label="每月幾號" reserve bad={!(Number.isInteger(dcaN) && dcaN >= 1 && dcaN <= 31)} hint={Number.isInteger(dcaN) && dcaN >= 1 && dcaN <= 31 ? (dcaN > 28 ? '小月會算在最後一天' : '') : '請填 1 到 31'}>
                  {(i, h) => <input id={i} className="in" inputMode="numeric" aria-describedby={h} value={dcaDay} onChange={(e) => setDcaDay(e.target.value.trim())} />}
                </Field>
                <AmountField label="每次扣款" value={dcaRaw} onChange={setDcaRaw} min={1} placeholder="5000" />
              </div>
            )}
          </>
        )}
        {!safe && !rules && (
          <button type="button" className="btn quiet" style={{ justifySelf: 'start', marginLeft: -14 }} onClick={() => setRules(true)}>
            設定上限與調倉限制
          </button>
        )}
        {!safe && rules && (
          <>
            <div className="hr" />
            <div className="g2">
              <Field label="占比上限" reserve bad={badPct(c)} hint="超過就在總覽提醒">
                {(i, h) => (
                  <div className="affix end">
                    <span>%</span>
                    <input id={i} className="in" inputMode="decimal" autoComplete="off" value={cap} placeholder="不設" aria-describedby={h} aria-invalid={badPct(c)} onChange={(e) => setCap(e.target.value)} />
                  </div>
                )}
              </Field>
              <AmountField label="調倉最多可賣" value={limit} onChange={setLimit} unit={cur === 'USD' ? 'US$' : 'NT$'} hint="留空不限，0 是不賣" echo={cur === 'USD' ? twdEcho : undefined} placeholder="不限" optional />
            </div>
            <Check checked={noBuy} onChange={setNoBuy} hint="低於目標時，把錢補到別的標的">
              不再加碼
            </Check>
            <Check checked={hold} onChange={setHold} hint="試算時不買也不賣">
              完全不動
            </Check>
          </>
        )}
        {tried && errors.length > 0 && <div className={cx('warnbox')} role="alert">請檢查：{errors.join('、')}</div>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
