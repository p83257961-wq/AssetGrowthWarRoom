import { useEffect, useState } from 'react';
import { CalendarSync, Check, ChevronRight, Copy } from 'lucide-react';
import { useApp } from '../ctx';
import { mdOf, native, secret, unwrap, wan } from '../data/format';
import { priceText, sharesText } from '../data/quotes';
import { unitOf } from '../data/ticker';
import { Sheet, cx, toast } from '../ui/kit';
import { useMask } from '../ui/prefs';

/** 複製到剪貼簿，回傳成功沒有 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast('清單已複製');
    return true;
  } catch {
    toast('瀏覽器不允許複製，請手動選取');
    return false;
  }
}

/** 存起來、還沒成交的那張單子：下單的時候對著看每一檔幾股、現在多少錢 */
export function OrderSheet({ onClose }: { onClose: () => void }) {
  const { a, g, m, act, setG, open } = useApp();
  const mask = useMask();
  const [copied, setCopied] = useState(false);
  const o = g.order;
  // 全部成交了、或別台按掉了，就沒有清單可看
  useEffect(() => {
    if (!o) onClose();
  }, [o, onClose]);
  if (!o) return null;
  const rows = o.list.map((t) => {
    const x = a.assets.find((y) => y.id === t.id);
    const usd = x?.currency === 'USD';
    return {
      t,
      act: t.twd < 0 ? '賣' : '買',
      qty: t.qty ? secret(`${sharesText(Math.abs(t.qty))}\u00a0${x ? unitOf(x) : '股'}`) : '',
      px: x?.livePx && t.qty ? `${usd ? 'US$ ' : ''}${priceText(x.livePx)}` : '',
      worth: secret(usd ? native(Math.abs(t.twd) / m.fx, 'USD') : wan(Math.abs(t.twd))),
    };
  });
  const text = rows.map((r) =>
    unwrap(`${r.t.name} ${r.act} ${r.qty || r.worth}${r.qty ? `（約 ${r.worth}）` : ''}`, (s) => s)
  );
  const [sell, buy] = [o.list.filter((t) => t.twd < 0).length, o.list.filter((t) => t.twd > 0).length];
  return (
    <Sheet
      title="還沒成交的單子"
      desc={`${mdOf(new Date(o.at))} 存的，${[sell && `賣 ${sell} 筆`, buy && `買 ${buy} 筆`].filter(Boolean).join('、')}。先賣再買，錢才夠。成交後按「成交了」，股數和現金會一起更新。`}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn quiet danger"
            onClick={() => {
              onClose();
              toast(
                '這張單子不做了',
                act(() => setG({ order: null }))
              );
            }}
          >
            不做了
          </button>
          <div className="end">
            <button
              className="btn"
              onClick={() =>
                void copyText(text.join('\n')).then((ok) => {
                  setCopied(ok);
                  setTimeout(() => setCopied(false), 1800);
                })
              }
            >
              {copied ? <Check size="1rem" /> : <Copy size="1rem" />} 複製
            </button>
            <button className="btn primary" onClick={() => open({ k: 'plan', order: true })}>
              成交了
            </button>
          </div>
        </>
      }
    >
      <ul className="mini wide">
        {rows.map((r) => (
          <li key={r.t.id}>
            <span className={cx('side-t', r.t.twd < 0 ? 'sell' : 'buy')}>{r.act}</span>
            <span className="grow">
              <b>{r.t.name}</b>
              {r.px && <small className="mut blk">最近 {r.px}</small>}
            </span>
            <span className="r nb">
              <b>{unwrap(r.qty || r.worth, mask)}</b>
              {r.qty && <small className="mut blk">約 {unwrap(r.worth, mask)}</small>}
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** 新增一筆定期定額：先選是哪一檔，再填每月幾號、買多少 */
export function DcaSheet({ onClose }: { onClose: () => void }) {
  const { m, open } = useApp();
  const mask = useMask();
  const list = m.autos.filter((x) => !x.liveDca);
  const next = (id?: string) => {
    onClose();
    open(id ? { k: 'asset', id, dca: true } : { k: 'asset', dca: true });
  };
  return (
    <Sheet
      title="新增定期定額"
      desc="選是哪一檔。設好之後，每個月到了那天會自動加股數、扣掉帳戶的錢。"
      onClose={onClose}
    >
      <div className="menu">
        {list.map((x) => (
          <button key={x.id} onClick={() => next(x.id)}>
            <CalendarSync size="1.125rem" />
            <span className="grow">
              <b>{x.name}</b>
              <small>
                {mask(sharesText(x.liveQty as number))} {unitOf(x)}
              </small>
            </span>
            <ChevronRight size="1rem" />
          </button>
        ))}
        <button onClick={() => next()}>
          <CalendarSync size="1.125rem" />
          <span className="grow">
            <b>不在清單裡</b>
            <small>先新增一檔，再設定期定額</small>
          </span>
          <ChevronRight size="1rem" />
        </button>
      </div>
    </Sheet>
  );
}
