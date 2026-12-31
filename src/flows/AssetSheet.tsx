import { useState } from 'react';
import { ChevronDown, History, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { defaultCurrency, orderedCategories } from '../data/alloc';
import { dcaNext } from '../data/auto';
import { typedAt } from '../data/close';
import { removeAsset, saveAsset } from '../data/edit';
import {
  addDays,
  amid,
  digits,
  gap,
  int,
  lead,
  native,
  parseAmount,
  pctSigned,
  secret,
  today,
  uid,
  wan,
} from '../data/format';
import { TOO_SOON } from '../data/entry';
import { saveVersion } from '../data/history';
import { needOf } from '../data/money';
import { isAuto } from '../data/qty';
import { dayText, parseShares, priceText, sharesFrom } from '../data/quotes';
import { fundTicker, pickFund, seenAt, type Fund, type Quote } from '../data/source';
import { handOver } from '../data/targets';
import { ABROAD, guessKind } from '../data/ticker';
import { CASH, DEFAULT_CATEGORIES, EMERGENCY, type Asset, type Currency } from '../data/types';
import { AmountField, Check, Field, GIVE_UP, Problem, Seg, Sheet, Zh, catName, confirm, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';
import {
  NEW,
  STOCKS,
  badPct,
  countFor,
  formOf,
  kindOf,
  review,
  startDraft,
  type Draft,
  type Kind,
} from './asset/draft';
import { convert } from './asset/convert';
import { useFunds, useQuote, type Found } from './asset/lookup';
import { DcaFields, DoubtBox, FundField, PctField, RuleFields } from './asset/Parts';
import type { Answer } from '../data/quick';
import { MoneyQuestion, briefOf, unsure } from './MoneyQuestion';

/** 還沒有價格時，下面那行小字要說清楚卡在哪裡 */
function whyNoPrice(d: Draft, k: Kind, quote: Found<Quote | null>, funds: Found<Fund[]>): string {
  if (!d.name.trim()) return k.fund ? '先填基金名稱' : '先填代號，例如 VTI、2330、比特幣';
  if (k.fund && !d.code)
    return funds === 'load' ? '找基金中…' : funds === 'err' ? '現在連不上基金資料，等一下再試' : '先選對應的基金';
  if (!k.market) {
    // 代號沒錯、是類別選錯了，要直接講
    const g = guessKind(d.name);
    return g && g.category !== k.category
      ? `${d.name.trim().toUpperCase()} 看起來是${catName(g.category)}，把類別改過來就抓得到`
      : '代號看不懂，寫法像 VTI、2330、BTC';
  }
  if (quote === null) return `找不到 ${k.ticker.replace(/^F:[ST]\./, '')}，檢查一下代號`;
  return quote === 'err' ? '現在抓不到價格，等一下再試' : '查價格中…';
}

export default function AssetSheet({
  id,
  category,
  bought,
  dca,
  onClose,
}: {
  id?: string;
  category?: string;
  /** 從「買了新的一檔」來的：錢多半是帳裡的現金 */
  bought?: boolean;
  /** 從「新增定期定額」來的 */
  dca?: boolean;
  onClose: () => void;
}) {
  const { a, g, m, odd, dropOdd, edit, open, demo, recheck } = useApp();
  const mask = useMask();
  // 打開時的樣子要留著：存檔時只送出真的改過的欄位，別台裝置同時改的才不會被蓋掉
  const [old, setOld] = useState(() => a.assets.find((x) => x.id === id));
  const [doubt] = useState(() => odd.find((x) => x.id === id && x.from === (old?.livePx ?? 0)));
  /** 現在的市值是什麼時候填的 */
  const [seen] = useState(() => (old ? typedAt(old, a.refData) : 0));
  const cats = [
    ...new Set([...orderedCategories(a.assets, a.categoryOrder), ...a.categoryOrder, ...DEFAULT_CATEGORIES]),
  ];
  const [d, setD] = useState(() => {
    const x = startDraft(old, category ?? cats[0], doubt);
    // 原本扣款的帳戶已經移除了，要重新選
    const from = a.assets.some((y) => y.id === x.dcaFrom) ? x.dcaFrom : '';
    return { ...x, dcaFrom: from, dca: x.dca || !!dca };
  });
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  /** 自己選過類別，就不再從名稱猜 */
  const [chose, setChose] = useState(!!old || !!category);
  /** 只設定定期定額：三格就好，其他的收起來 */
  const [brief, setBrief] = useState(!!old && !!dca && isAuto(old) && !doubt);
  const [rules, setRules] = useState(!!old && (old.cap ?? old.sellLimit ?? (old.noBuy || old.hold)) !== undefined);
  const [picked, setPicked] = useState<{ key: string; v: Answer } | null>(null);
  const [removing, setRemoving] = useState<Answer | null>(null);
  /** 刪掉之後，它的目標占比分給其他的 */
  const [giveAim, setGiveAim] = useState(true);
  /** 這一項剛剛在別台被刪掉了 */
  const [lost, setLost] = useState(false);
  /** 決定當成新的一項存回來：刪掉的時候錢多半換成了現金，要問清楚這次從哪裡來 */
  const [back, setBack] = useState(false);
  const [okCount, setOkCount] = useState('');
  const [tick, setTick] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [word, setWord] = useState('');

  const k = kindOf(d, old);
  const wasAuto = !!old && isAuto(old);
  /** 價格由每天的抓價負責，這裡沿用手上的 */
  const known: Quote | null =
    k.same && old?.livePx && old.liveDay ? { px: old.livePx, prev: old.livePrev, day: old.liveDay } : null;
  const quote = useQuote(
    k.using && !!k.market && (!known || !!doubt),
    { category: k.category, currency: d.cur, liveCode: k.ticker },
    {
      at: old && !wasAuto && seen ? seenAt(seen) : undefined,
      last: k.same && doubt ? old : undefined,
      demo: demo && m.today,
      got: (q) => {
        // 還沒有確切數量的（第一次打開自動更新、換了基金級別），用現在的市值反推
        if (!old || k.same || d.typed || !(old.value > 0) || (wasAuto && !old.liveEst)) return;
        const worth = d.cur === old.currency ? old.value : d.cur === 'USD' ? old.value / m.fx : old.value * m.fx;
        set({ shares: String(sharesFrom(worth, q.then ?? q.px, k.market)) });
      },
    }
  );
  const got = quote && typeof quote === 'object' ? quote : null;
  /** 代號沒錯、只是現在連不上：先用他填的價格存起來，連上之後會自己換成收盤價 */
  const down = quote === 'err' && k.using && !k.fund && !!k.market && !known;
  const hand = down ? parseAmount(d.each) : null;
  // 價格怪怪的那檔，說「價格不對」就還是用舊的
  const px: Quote | null =
    known && (!doubt || d.verdict === 'wait')
      ? known
      : (got ?? (hand && hand > 0 ? { px: hand, day: addDays(today(), -5) } : null));
  /** 用帳裡的錢買的：實際花了多少，和收盤價算出來的不一樣 */
  const buying = !old && (!!bought || back || picked?.v.kind === 'swap');
  const facts = { old, doubt: k.same ? doubt : undefined, px, fx: m.fx, down, buying };
  const r = review(d, k, facts);
  const base = old?.value ?? 0;
  const choose = (f: Fund) => {
    const code = fundTicker(f);
    const back = wasAuto && old.liveCode === code;
    set({
      code,
      ...convert(d, f.cur as Currency, m.fx, base),
      ...(back ? { shares: countFor(old, doubt, d.verdict) } : {}),
    });
  };
  const funds = useFunds(k.using && k.fund && !demo, word.trim() || d.name.trim(), (l) => {
    const f = d.code ? undefined : pickFund(l, d.cur);
    if (f) choose(f);
  });
  /** 新增時打了代號，就順便猜類別和幣別 */
  const typeName = (name: string) => {
    if (old || chose) return set({ name });
    const g = guessKind(name);
    set({ name, cat: g?.category ?? cats[0], cur: g?.currency ?? defaultCurrency(cats[0]) });
  };

  const others = a.assets
    .filter((x) => x.id !== id && x.category !== EMERGENCY)
    .reduce((s, x) => s + x.targetPercent, 0);
  const sum = others + (k.safe || !Number.isFinite(r.target ?? 0) ? 0 : (r.target ?? 0));
  const twin =
    !old && d.name.trim()
      ? a.assets.find(
          (x) => (k.ticker && x.liveCode === k.ticker) || x.name.trim().toUpperCase() === d.name.trim().toUpperCase()
        )
      : undefined;
  const checked = okCount === d.shares;
  /** 新增時打的名字認不出是哪一檔：多半是存款帳戶，或沒有股價可以抓的東西 */
  const strange = !old && k.using && !k.fund && !k.market && !d.code && d.name.trim().length > 1;
  /** 帳裡已經有的，打了股數就是又買了一些：不要變成兩筆 */
  const more = twin && isAuto(twin) && k.using && r.count > 0 ? twin : undefined;

  /* 總資產因為這次編輯變多變少時，弄清楚錢從哪來 */
  const tracked = g.records.length > 0 || a.snapshots.length > 0;
  const skip = old ? [old.id] : [];
  const q0 = tracked ? needOf(a.assets, r.net, m.fx, skip, old ?? ({ currency: d.cur } as Asset)) : null;
  // 新增一檔多半是本來就有、現在才記進來；從「買了新的一檔」來的，才是用帳裡的錢買的
  const q = q0 && !old && !bought && !back ? { ...q0, first: { kind: 'flow' as const } } : q0;
  const key = q ? `${q.kind}${Math.sign(q.net)}` : '';
  const ans: Answer = picked?.key === key ? picked.v : (q?.first ?? { kind: 'flow' });
  const money = q && ans.kind !== 'fix' ? { net: q.net, src: { kind: ans.kind, with: ans.with } } : undefined;

  const save = (more = false) => {
    setTick((n) => n + 1);
    if (r.errors.length || (r.off && !checked)) return;
    if (unsure(q, ans)) return document.querySelector<HTMLElement>('.ask select')?.focus();
    const f = formOf(d, k, r, facts, ans.kind === 'fix', m.now);
    const undo = edit((b) => saveAsset(b, old?.id ?? uid(), old, f, money));
    if (!undo) return setLost(true);
    if (f.sure) recheck();
    // 說「價格不對」的：先照舊的，下次抓到再看，不要一直提醒
    const kept = !!doubt && k.same && d.verdict === 'wait' && !!old?.livePx;
    if (kept) dropOdd(old.id);
    const payer = a.assets.find((x) => x.id === f.dca?.from);
    const plan =
      f.dca && (old?.liveDca?.amount !== f.dca.amount || old?.liveDca?.day !== f.dca.day)
        ? { ...f.dca, last: f.dca.start }
        : null;
    toast(
      plan
        ? `${gap(f.name)}每月 ${plan.day} 號買 ${secret(int(plan.amount))} 元，${payer ? `從「${payer.name}」扣` : '算外面存進來的'}，下次 ${dayText(dcaNext(plan))}`
        : `${old ? `${gap(f.name)}已儲存` : `已新增${lead(f.name)}`}${kept ? `，先用 ${priceText(old.livePx as number)}` : ''}${q && !more ? `，${briefOf(q, ans, a.assets)}` : ''}`,
      undo
    );
    if (more) open({ k: 'asset', category: chose ? k.category : undefined, bought, n: Date.now() });
    else onClose();
  };

  const gone = -r.was;
  const goneQ =
    old && tracked && r.was >= 1
      ? needOf(a.assets, { cash: 0, trade: 0, other: 0, [k.cashy ? 'cash' : 'trade']: gone }, m.fx, skip, old)
      : null;
  const del = (how?: Answer) => {
    if (!old) return;
    // 還有市值的，刪掉前先問錢去哪了
    if (!how && goneQ) return setRemoving(goneQ.first);
    if (how && unsure(goneQ, how)) return document.querySelector<HTMLElement>('.ask select')?.focus();
    const wrong = how?.kind === 'fix';
    const src = how && { kind: how.kind === 'fix' ? ('flow' as const) : how.kind, with: how.with };
    // 通知過了就按不到復原：先留一份，之後還回得去
    saveVersion(`刪除${lead(old.name)}之前`, g, a);
    toast(
      `已刪除${lead(old.name)}`,
      edit((b) => {
        const share = old.targetPercent > 0 && giveAim;
        const assets = share ? handOver(b.a.assets, [old.id]) : b.a.assets;
        return removeAsset({ ...b, a: { ...b.a, assets } }, old.id, src, wrong);
      })
    );
    onClose();
  };

  /** 買賣過的，到「記一筆」去：那裡可以填哪一天、實際花了多少 */
  const trade = async () => {
    if (!old || (dirty && !(await confirm(GIVE_UP)))) return;
    onClose();
    open({ k: 'update', focus: old.id });
  };
  /** 不再定期定額 */
  const stopPlan = () => {
    if (!old) return;
    const f = formOf({ ...d, dca: false }, k, r, facts, false, m.now);
    toast(
      `${gap(old.name)}不再定期定額`,
      edit((b) => saveAsset(b, old.id, old, f))
    );
    onClose();
  };
  const usd = d.cur === 'USD';
  const priced = !px ? '' : hand ? '你填的' : `${dayText(px.day)} ${k.fund ? '淨值' : '收盤'}`;
  /** 查無此檔：寫在代號那一格，不是股數底下 */
  const noSuch = k.using && !k.fund && !!k.market && !px && quote === null;
  const wrongCode = noSuch || (!k.market && d.code.trim() !== '');
  const quantity = k.using ? (
    <AmountField
      label={`${k.unit}數`}
      value={d.shares}
      onChange={(shares) => set({ shares, typed: true })}
      unit={k.unit}
      base={old?.liveQty ?? 0}
      was={k.same && d.verdict !== 'split' ? old?.liveQty : undefined}
      parse={parseShares}
      big
      tail
      first={!!old}
      invalid={tick > 0 && r.noCount}
      placeholder="例如 100"
      echo={
        px
          ? (n) => (
              <>
                × {priceText(px.px)}（{priced}）＝ {mask(native(n * px.px, d.cur))}
                {usd && <>，約 {mask(wan(n * px.px * m.fx))}</>}
              </>
            )
          : undefined
      }
      hint={
        px
          ? `${usd ? 'US$' : 'NT$'} ${priceText(px.px)}（${priced}）`
          : noSuch
            ? undefined
            : whyNoPrice(d, k, quote, funds)
      }
    />
  ) : (
    <AmountField
      label={k.cashy ? '餘額' : '市值'}
      value={d.value}
      onChange={(value) => set({ value })}
      unit={usd ? 'US$' : 'NT$'}
      base={base}
      was={old && d.cur === old.currency ? old.value : undefined}
      big
      first={!!old}
      invalid={tick > 0 && r.noWorth}
      echo={usd ? (n) => <>約 {mask(wan(n * m.fx))}</> : undefined}
    />
  );
  const byHand = down && (
    <AmountField
      label={`一${k.unit}大概多少`}
      value={d.each}
      onChange={(each) => set({ each })}
      unit={usd ? 'US$' : 'NT$'}
      hint="現在抓不到價格，先用你填的；連上之後會自己換成收盤價"
      invalid={tick > 0 && !(hand && hand > 0)}
    />
  );
  const toggle = k.fits && (
    <Check
      checked={d.auto}
      onChange={(auto) => set({ auto, ...(!auto && r.worth ? { value: String(r.worth) } : {}) })}
      hint={d.auto ? `每天自動抓${k.fund ? '淨值' : '收盤價'}，市值不用自己填` : `填${k.unit}數就好，市值每天自動算`}
    >
      自動更新市值
    </Check>
  );
  const sample = k.safe ? '定存' : k.category === CASH ? '台幣活存' : k.fund ? '基金全名' : 'VTI、2330';
  const identity = (
    <div className="g2">
      <Field
        label={old || k.cashy || k.fund ? '名稱' : '代號或名稱'}
        bad={tick > 0 && !d.name.trim()}
        hint={tick > 0 && !d.name.trim() ? '還沒填' : undefined}
      >
        {(i, h) => (
          <input
            id={i}
            className="in"
            aria-describedby={h}
            data-first={old ? undefined : ''}
            value={d.name}
            maxLength={30}
            placeholder={`例如${lead(sample)}`}
            aria-required
            aria-invalid={tick > 0 && !d.name.trim()}
            onChange={(e) => typeName(e.target.value)}
          />
        )}
      </Field>
      <Field label="類別">
        {(i) => (
          <select
            id={i}
            className="in"
            value={d.cat}
            onChange={(e) => {
              const cat = e.target.value;
              setChose(true);
              set({
                cat,
                ...(d.code.startsWith('F:') && STOCKS.includes(cat) ? { code: '' } : {}),
                ...(!old && !d.value ? { cur: defaultCurrency(cat) } : {}),
              });
            }}
          >
            {[...new Set([...cats, d.cat]), NEW].map((x) => (
              <option key={x} value={x}>
                {x === NEW ? x : catName(x)}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
  const needCode = k.using && !k.fund && !!d.name.trim() && (d.code !== '' || !k.byName || (!px && quote === null));

  const plan = k.using && (
    <DcaFields d={d} k={k} r={r} set={set} assets={a.assets} was={old?.liveDca?.amount} tried={tick > 0} only={brief} />
  );
  /** 還沒說是存款還是投資之前，下面這些都還用不到 */
  const rest = (
    <>
      {quantity}
      {byHand}
      {buying && k.using && (
        <AmountField
          label="實際花了（選填）"
          value={d.paid}
          onChange={(paid) => set({ paid })}
          unit={usd ? 'US$' : 'NT$'}
          optional
          placeholder={r.worth ? `約 ${mask(digits(r.avg ? r.avg * r.count : r.worth, usd ? 2 : 0))}` : ''}
          invalid={tick > 0 && r.badPaid}
          hint={r.avg ? '沒填就用股數 × 平均成本算' : '照成交單填，帳戶才會扣得剛好。沒填就用收盤價算'}
        />
      )}
      {buying && k.using && (
        <Field label="哪一天買的" bad={d.day > today()} hint={d.day > today() ? TOO_SOON : undefined}>
          {(i, h) => (
            <input
              id={i}
              className="in"
              type="date"
              min={`${m.cur}-01`}
              max={today()}
              aria-describedby={h}
              aria-invalid={d.day > today()}
              value={d.day}
              onChange={(e) => set({ day: e.target.value || today() })}
            />
          )}
        </Field>
      )}
      {toggle}
      {k.using && k.fund && <FundField code={d.code} funds={funds} word={word} setWord={setWord} choose={choose} />}
      {needCode && (
        <Field
          label="代號"
          bad={wrongCode}
          hint={noSuch ? `找不到 ${k.ticker}，檢查一下代號` : wrongCode ? '代號看不懂，寫法像 VTI、2330' : undefined}
        >
          {(i, h) => (
            <input
              id={i}
              className="in"
              value={d.code}
              maxLength={10}
              autoCapitalize="characters"
              autoComplete="off"
              aria-describedby={h}
              aria-invalid={wrongCode}
              placeholder={k.byName || (usd ? '例如 VTI' : '例如 0050')}
              onChange={(e) => set({ code: e.target.value })}
            />
          )}
        </Field>
      )}
      {old && identity}
      {d.cat === NEW && (
        <Field label="新類別名稱">
          {(i) => (
            <input
              id={i}
              className="in"
              value={d.custom}
              maxLength={12}
              placeholder="例如房產"
              aria-required
              aria-invalid={tick > 0 && !d.custom.trim()}
              onChange={(e) => set({ custom: e.target.value })}
            />
          )}
        </Field>
      )}
      <div className="g2">
        <div className="field">
          <span className="lb">幣別</span>
          {k.fixed ? (
            <p className="note pad">{`${usd ? '美元' : '台幣'}，跟著${k.fund ? '基金' : '代號'}走`}</p>
          ) : (
            <Seg
              full
              label="幣別"
              value={d.cur}
              onChange={(cur) => set(convert(d, cur, m.fx, base))}
              options={[
                { v: 'TWD', label: '台幣' },
                { v: 'USD', label: '美元' },
              ]}
            />
          )}
        </div>
        {k.safe ? (
          <div className="field">
            <span className="lb">目標占比</span>
            <p className="note pad">緊急備用金不列入配置</p>
          </div>
        ) : (
          <PctField
            label="目標占比"
            value={d.target}
            onChange={(target) => set({ target })}
            bad={badPct(r.target) || sum > 100.05}
            placeholder={k.cashy ? '0' : ''}
            hint={
              badPct(r.target)
                ? '請填 0 到 100'
                : r.target === undefined && !k.cashy
                  ? `還沒決定可以先空著；其他加起來 ${Number(others.toFixed(1))}%`
                  : `全部加起來 ${Number(sum.toFixed(1))}%`
            }
          />
        )}
      </div>
      {k.using && (
        <AmountField
          label="平均成本（選填）"
          value={d.avg}
          onChange={(avg) => set({ avg })}
          unit={usd ? 'US$' : 'NT$'}
          optional
          placeholder={px ? `現在是 ${priceText(px.px)}` : ''}
          echo={px ? (n) => <>買進至今 {pctSigned((px.px / n - 1) * 100)}，只看價格</> : undefined}
          hint={`一${k.unit}多少錢。填了就看得到買進至今賺賠多少，之後再買，平均成本會自動重算`}
        />
      )}
      {plan}
      {!k.safe &&
        (rules ? (
          <RuleFields d={d} k={k} r={r} set={set} fx={m.fx} />
        ) : (
          <button type="button" className="btn quiet flush" onClick={() => setRules(true)}>
            設定上限與調整限制 <ChevronDown size="1rem" />
          </button>
        ))}
      {old && wasAuto && g.trades.some((t) => t.asset === old.id) && (
        <button
          type="button"
          className="btn quiet flush"
          onClick={() => open({ k: 'flows', tab: 'trades', asset: old.id })}
        >
          <History size="1rem" /> 看這一檔的買賣紀錄
        </button>
      )}
    </>
  );
  const full = (
    <>
      {doubt && k.same ? (
        <DoubtBox d={d} k={k} set={set} doubt={doubt} old={old} />
      ) : (
        old?.liveEst &&
        k.using && (
          <p className="note">
            <Zh>{`${k.unit}數是用市值推算的。改成${k.fund ? '基金平台' : '券商'}上的數字最準。`}</Zh>
          </p>
        )
      )}
      {!old && identity}
      {strange && (
        <div className="ask">
          <span>{amid(d.name)}不是股票、ETF 或加密貨幣的代號。它是：</span>
          <div className="two">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setChose(true);
                set({ cat: CASH, cur: ABROAD.test(d.name) ? 'USD' : 'TWD' });
              }}
            >
              存款、現金帳戶
            </button>
            <button type="button" className="btn" onClick={() => set({ auto: false })}>
              別的投資
            </button>
          </div>
        </div>
      )}
      {!strange && rest}
    </>
  );

  return (
    <Sheet
      title={
        brief && old
          ? `${gap(old.name)}定期定額`
          : old
            ? `${k.safe ? '緊急備用金：' : ''}${old.name || '未命名'}`
            : back
              ? `把${amid(d.name)}加回來`
              : k.safe
                ? '記緊急備用金'
                : '新增資產'
      }
      onClose={onClose}
      dirty={dirty}
      head={
        old && wasAuto && !brief && !doubt ? (
          <button className="btn sm quiet" onClick={() => void trade()}>
            <Pencil size="1rem" /> 記買賣
          </button>
        ) : undefined
      }
      pinned={
        removing && goneQ ? (
          <>
            <MoneyQuestion
              q={goneQ}
              what={old?.name ?? ''}
              assets={a.assets}
              value={removing}
              onChange={setRemoving}
              gone
            />
            {old && old.targetPercent > 0 && (
              <Check checked={giveAim} onChange={setGiveAim} hint="不分的話，目標加起來就不到 100%">
                目標 {Number(old.targetPercent.toFixed(1))}% 照比例分給其他的
              </Check>
            )}
          </>
        ) : lost ? (
          <div className="warnbox act">
            這一項剛剛在另一台裝置被刪掉了。
            <button
              className="link"
              onClick={() => {
                setOld(undefined);
                setLost(false);
                setBack(true);
                setTick(0);
              }}
            >
              當成新的一項加回來
            </button>
          </div>
        ) : tick > 0 && r.errors.length ? (
          <Problem list={r.errors} tick={tick} />
        ) : r.off && !r.errors.length ? (
          <div className="ask">
            <span>
              算出來是 {mask(wan((r.worth as number) * r.rate))}，和原本的 {mask(wan(r.was))}差很多。{k.unit}
              數沒打錯嗎？
            </span>
            <Check checked={checked} onChange={(on) => setOkCount(on ? d.shares : '')}>
              沒錯，就是這個{k.unit}數
            </Check>
          </div>
        ) : twin ? (
          <div className="warnbox">
            帳裡已經有{amid(twin.name)}了，再新增會變成兩筆。
            {!more && (
              <button className="link" onClick={() => open({ k: 'asset', id: twin.id })}>
                改原本那一筆
              </button>
            )}
          </div>
        ) : q ? (
          <MoneyQuestion
            key={key}
            tried={tick > 0}
            q={q}
            what={old ? old.name : d.name.trim() || '這筆'}
            assets={a.assets}
            value={ans}
            onChange={(v) => setPicked({ key, v })}
            canFix={!!old && q.kind === 'trade'}
            fresh={!old}
          />
        ) : undefined
      }
      footer={
        removing ? (
          <div className="end">
            <button className="btn" onClick={() => setRemoving(null)}>
              不要刪
            </button>
            <button className="btn primary danger" onClick={() => del(removing)}>
              刪除{lead(old?.name ?? '')}
            </button>
          </div>
        ) : brief ? (
          <>
            {old?.liveDca && (
              <button className="btn quiet danger" onClick={stopPlan}>
                不再定期定額
              </button>
            )}
            <div className="end">
              <button className="btn primary" onClick={() => save()}>
                儲存
              </button>
            </div>
          </>
        ) : (
          <>
            {old && (
              <button className="btn quiet danger" onClick={() => del()}>
                <Trash2 size="1rem" /> 刪除
              </button>
            )}
            <div className="end">
              {!old && !k.safe && !more && (
                <button className="btn" onClick={() => save(true)}>
                  存了再加一項
                </button>
              )}
              {more ? (
                <button
                  className="btn primary"
                  onClick={() => {
                    onClose();
                    open({
                      k: 'update',
                      draft: { [more.id]: `+${d.shares.trim().replace(/^\+/, '')}` },
                      focus: more.id,
                    });
                  }}
                >
                  改成記一筆：買{amid(more.name)}
                </button>
              ) : (
                <button className="btn primary" disabled={r.off && !checked} onClick={() => save()}>
                  {old ? '儲存' : '新增'}
                </button>
              )}
            </div>
          </>
        )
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
        {brief ? (
          <>
            <p className="note">
              <Zh>{`這裡只記帳，扣款還是${k.fund ? '基金平台' : '券商'}在做。每個月到了那天，隔天自動加${k.unit}數，照收盤價估；那天放假就算下一個交易日。`}</Zh>
            </p>
            {plan}
            <button type="button" className="btn quiet flush" onClick={() => setBrief(false)}>
              看{amid(old?.name ?? '')}的其他設定 <ChevronDown size="1rem" />
            </button>
          </>
        ) : (
          full
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
