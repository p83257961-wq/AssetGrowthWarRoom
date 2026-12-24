import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ClipboardPaste, RefreshCw } from 'lucide-react';
import { useApp } from '../ctx';
import { orderedCategories, toTwd } from '../data/alloc';
import { ASK_CASH, cashFlow, confirmed, guessCashMove, isCashLike } from '../data/close';
import { isAuto, parseShares, priceText, roundValue, sharesText, unitOf } from '../data/quotes';
import { native, parseAmount, uid, wan, wanSigned } from '../data/format';
import type { Asset } from '../data/types';
import { Sheet, confirm, cx, toast } from '../ui/kit';
import { colorOf, useMask } from '../ui/prefs';
import { MoneyQuestion, type Move } from './MoneyQuestion';

const plain = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
const norm = (s: string) => s.toLowerCase().replace(/[\s()（）·.\-_/]/g, '');

/** 「名稱 數字」一行一個。對不到的不亂猜，列出來讓使用者自己填 */
export function matchLines(text: string, assets: Asset[]): { hits: Record<string, string>; misses: string[] } {
  const hits: Record<string, string> = {};
  const misses: string[] = [];
  for (const raw of text.split(/\n/)) {
    const s = raw.trim();
    if (!s) continue;
    const m = s.match(/^(.*?)[\s:：,，\t]+(?:NT\$|US\$|\$|TWD|USD)?\s*([\d,]+(?:\.\d+)?[萬億]?)\s*(?:元|TWD|USD)?$/i);
    const name = m ? norm(m[1]) : '';
    const exact = name && assets.filter((a) => norm(a.name) === name);
    const near = name && assets.filter((a) => norm(a.name) && (norm(a.name).includes(name) || name.includes(norm(a.name))));
    const hit = exact && exact.length === 1 ? exact[0] : near && near.length === 1 ? near[0] : null;
    if (m && hit && parseAmount(m[2]) !== null) hits[hit.id] = m[2];
    else misses.push(s);
  }
  return { hits, misses };
}

export default function QuickUpdate({ onClose }: { onClose: () => void }) {
  const { a, g, m, setA, setG, open, quoting, refreshQuotes } = useApp();
  const mask = useMask();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState<string | null>(null);
  const [misses, setMisses] = useState<string[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);
  // 會自己更新的不用填，放到最下面，買賣過才改股數
  const autos = a.assets.filter(isAuto);
  const mine = useMemo(() => a.assets.filter((x) => !isAuto(x)), [a.assets]);
  const cats = useMemo(() => orderedCategories(mine, a.categoryOrder), [mine, a.categoryOrder]);

  const read = (x: Asset): { n: number; bad: boolean; set: boolean; shares?: number } => {
    const d = draft[x.id];
    if (d === undefined || d.trim() === '') return { n: x.value, bad: false, set: false };
    if (isAuto(x)) {
      const k = parseShares(d, x.liveQty);
      if (k === null || k < 0) return { n: x.value, bad: true, set: false };
      return { n: roundValue(k * (x.livePx ?? 0), x.currency), shares: k, bad: false, set: k !== x.liveQty };
    }
    const n = parseAmount(d, x.value);
    return { n: n !== null && n >= 0 ? n : x.value, bad: n === null || n < 0, set: n !== null && n >= 0 && n !== x.value };
  };
  const changed = a.assets.filter((x) => read(x).set);
  const bad = a.assets.filter((x) => read(x).bad);
  const dOf = (list: Asset[]) => list.reduce((s, x) => s + toTwd({ ...x, value: read(x).n }, m.fx) - toTwd(x, m.fx), 0);
  const dCash = dOf(changed.filter(isCashLike)), dOther = dOf(changed.filter((x) => !isCashLike(x)));
  // 還沒有任何月結或快照時沒有報酬率可算，不用問
  const asks = Math.abs(dCash) >= ASK_CASH && (g.records.length > 0 || a.snapshots.length > 0);
  const [picked, setPicked] = useState<Move | null>(null);
  const move = picked ?? guessCashMove(dCash, dOther);
  // 提問冒出來會讓清單變矮，別把正在打字的那一格擠出畫面
  useEffect(() => {
    if (asks) document.activeElement?.scrollIntoView({ block: 'nearest' });
  }, [asks]);
  const next = a.assets.reduce((s, x) => s + toTwd({ ...x, value: read(x).n }, m.fx), 0);

  const save = () => {
    if (bad.length) return;
    if (!changed.length) {
      // 數字都沒變也算確認過一次
      setA((s) => ({ refData: confirmed(s.refData) }));
      toast('市值都沒有變');
      return onClose();
    }
    const pick = (x: Asset) => ({ value: x.value, ...(x.liveQty !== undefined ? { liveQty: x.liveQty } : {}) });
    const before = new Map(changed.map((x) => [x.id, pick(x)]));
    const after = new Map(changed.map((x) => { const r = read(x); return [x.id, { value: r.n, ...(r.shares !== undefined ? { liveQty: r.shares } : {}) }]; }));
    setA((s) => ({ assets: s.assets.map((x) => (after.has(x.id) ? { ...x, ...after.get(x.id) } : x)), refData: confirmed(s.refData) }));
    const fid = uid();
    if (asks && move === 'flow') setG((s) => ({ flows: [cashFlow(dCash, '更新市值', fid), ...s.flows] }));
    toast(`已更新 ${changed.length} 檔`, () => {
      setA((s) => ({ assets: s.assets.map((x) => (before.has(x.id) ? { ...x, ...before.get(x.id) } : x)) }));
      setG((s) => ({ flows: s.flows.filter((f) => f.id !== fid) }));
    });
    onClose();
  };
  const close = async () => {
    if (changed.length && !(await confirm({ title: `放棄剛輸入的 ${changed.length} 筆？`, ok: '放棄', danger: true }))) return;
    onClose();
  };

  const line = (x: Asset, first: boolean) => {
    const r = read(x);
    const d = toTwd({ ...x, value: r.n }, m.fx) - toTwd(x, m.fx);
    const auto = isAuto(x);
    const typed = r.set && draft[x.id] !== undefined;
    return (
      <div className="upd-r" key={x.id}>
        <label htmlFor={`u-${x.id}`} className="grow">
          <b style={{ fontWeight: 600 }}>{x.name || '未命名'}</b>
          <span className="note" style={{ display: 'block' }}>
            {r.bad ? (
              <span className="down">看不懂這個數字</span>
            ) : auto ? (
              typed ? <>原 {mask(sharesText(x.liveQty ?? 0))} {unitOf(x)}</> : <>{priceText(x.livePx ?? 0)}，{mask(native(x.value, x.currency))}</>
            ) : typed ? (
              <>原 {mask(native(x.value, x.currency))}</>
            ) : x.currency === 'USD' ? (
              `≈ ${mask(wan(toTwd(x, m.fx)))}`
            ) : (
              ' '
            )}
          </span>
        </label>
        <div className="affix">
          <span>{auto ? unitOf(x) : x.currency === 'USD' ? 'US$' : 'NT$'}</span>
          <input
            id={`u-${x.id}`}
            className={cx('in', r.set && 'set')}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="next"
            data-first={first ? '' : undefined}
            aria-invalid={r.bad}
            placeholder={mask(auto ? sharesText(x.liveQty ?? 0) : plain(x.value))}
            value={draft[x.id] ?? ''}
            onChange={(e) => setDraft((o) => ({ ...o, [x.id]: e.target.value }))}
          />
        </div>
        <span className={cx('r nb dl', d > 0 ? 'up' : d < 0 ? 'down' : 'mut')}>{r.set ? mask(wanSigned(d)) : ''}</span>
      </div>
    );
  };

  return (
    <Sheet
      title="更新市值"
      desc="只填有變的就好。可以直接打算式：20000-3500、+30000、12.5萬"
      size="full"
      onClose={close}
      head={
        <button className="btn sm quiet" onClick={() => setPaste((v) => (v === null ? '' : null))} aria-pressed={paste !== null}>
          <ClipboardPaste size={16} /> 貼上
        </button>
      }
      pinned={asks && <MoneyQuestion what="現金" delta={dCash} value={move} onChange={setPicked} />}
      footer={
        <>
          <div className="grow">
            <div className="note">總資產</div>
            <div className="nb" style={{ fontWeight: 600 }}>
              {mask(wan(next))}{' '}
              {changed.length > 0 && <span className={next >= m.total ? 'up' : 'down'}>{mask(wanSigned(next - m.total))}</span>}
            </div>
          </div>
          <button className="btn primary" disabled={bad.length > 0} onClick={save} data-save>
            {changed.length ? `儲存 ${changed.length} 檔` : '沒有變動'}
          </button>
        </>
      }
    >
      {paste !== null && (
        <div className="field">
          <label htmlFor="paste">貼上「名稱 數字」，一行一個</label>
          <textarea
            id="paste"
            className="in"
            rows={4}
            autoFocus
            placeholder={'國泰台幣 25,000\n安聯 10.5萬\n定存 600000'}
            value={paste}
            onChange={(e) => {
              setPaste(e.target.value);
              // 貼上的是市值；自動更新的那幾檔用股數算，不能拿市值去填
              const r = matchLines(e.target.value, a.assets);
              const auto = autos.filter((x) => x.id in r.hits);
              auto.forEach((x) => delete r.hits[x.id]);
              setMisses(r.misses);
              setIgnored(auto.map((x) => x.name));
              setDraft((d) => ({ ...d, ...r.hits }));
            }}
          />
          <span className={cx('hint', misses.length > 0 && 'bad')}>{misses.length ? `對不到：${misses.slice(0, 3).join('、')}${misses.length > 3 ? '…' : ''}` : ignored.length ? `${ignored.slice(0, 3).join('、')}${ignored.length > 3 ? ` 等 ${ignored.length} 檔` : ''}會自動更新，略過` : '對到的會自動填進下面'}</span>
        </div>
      )}
      <div
        className="upd"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || (e.target as HTMLElement).tagName !== 'INPUT') return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input')];
          const n = all[all.indexOf(e.target as HTMLInputElement) + 1];
          if (n) n.focus();
          else document.querySelector<HTMLButtonElement>('[data-save]')?.focus();
        }}
      >
        {cats.map((c, ci) => (
          <section key={c} style={{ '--c': colorOf(c) } as CSSProperties}>
            <h3><i />{c}</h3>
            {mine.filter((x) => x.category === c).map((x, i) => line(x, ci === 0 && i === 0))}
          </section>
        ))}
        {autos.length > 0 && (
          <section className="autos">
            <h3>
              自動更新
              <span className="note grow">{m.closed ? `${m.closed} 收盤。` : ''}買賣過才要改股數</span>
              <button type="button" className="btn sm quiet" disabled={quoting} onClick={async () => { const f = await refreshQuotes(); toast(f.length ? `${f.slice(0, 2).join('、')}${f.length > 2 ? ` 等 ${f.length} 檔` : ''}抓不到，等一下再試` : '股價已是最新'); }}>
                <RefreshCw size={14} className={cx(quoting && 'spin')} /> {quoting ? '抓取中' : '抓最新'}
              </button>
            </h3>
            {autos.map((x) => line(x, false))}
          </section>
        )}
        {m.canAuto.length > 0 && (
          <button type="button" className="tip" onClick={() => open({ k: 'auto' })}>
            <RefreshCw size={16} />
            <span className="grow">
              <b>{autos.length > 0 && '還有 '}{m.canAuto.length} 檔可以自動更新市值</b>
              <small>{m.canAuto.slice(0, 5).map((x) => x.name).join('、')}{m.canAuto.length > 5 ? '…' : ''}</small>
            </span>
            開啟
          </button>
        )}
      </div>
    </Sheet>
  );
}
