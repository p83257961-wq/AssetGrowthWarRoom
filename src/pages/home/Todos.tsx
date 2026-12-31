import { useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { useApp } from '../../ctx';
import { monthName, unwrap } from '../../data/format';
import type { Todo } from '../../data/model';
import { LATER } from '../../data/todos';
import { EMERGENCY } from '../../data/types';
import { Zh, cx, toast } from '../../ui/kit';
import { setPrefs, useMask } from '../../ui/prefs';

/** 圓點的意思。要緊的直接寫在標題後面，不只靠顏色 */
const URGENT = { act: '', watch: '留意：', info: '' } as const;
/** 一次大概列幾件，其他的收起來 */
const FEW = 5;

/** 按下去做什麼、按掉代表什麼 */
function useTodo() {
  const { m, a, g, open, act, backup, hide, later, setG, settleClash, refresh } = useApp();
  const gain = (v: 'red' | 'green') => {
    setPrefs({ gain: v });
    setG((s) => ({ prefs: { ...s.prefs, gain: v } }));
  };
  /** 換漲跌的顏色：整站都變了，要說一聲、也要能換回來 */
  const flip = () => {
    gain('red');
    toast('已改成紅漲綠跌', () => gain('green'));
  };
  const run = (t: Todo) => {
    const safe = a.assets.find((x) => x.category === EMERGENCY);
    const go: Record<Todo['action'], () => void> = {
      plan: () => open({ k: 'plan', mode: 'rebalance', only: t.id }),
      order: () => open({ k: 'plan', order: true }),
      close: () => open({ k: 'record', month: t.month }),
      update: () => open({ k: 'update' }),
      // 已經有餘額 0 的備用金帳戶，就改那一個，不要再多一個
      emergency: () => open(safe ? { k: 'asset', id: safe.id } : { k: 'asset', category: EMERGENCY }),
      targets: () => open({ k: 'targets' }),
      backup,
      auto: () => open({ k: 'auto' }),
      asset: () => open({ k: 'asset', id: t.id }),
      quotes: () => void refresh(),
      dividend: () => open({ k: 'dividend' }),
      gain: flip,
      fx: () => open({ k: 'fx' }),
      counts: () => open({ k: 'counts' }),
      trades: () => open({ k: 'flows', tab: 'trades', asset: t.id }),
      add: () => open({ k: 'asset' }),
      none: () => undefined,
    };
    go[t.action]();
    if (t.clash) settleClash(t.clash);
  };
  const dismiss = (t: Todo) => {
    if (t.clash) return settleClash(t.clash);
    if (t.action === 'gain') {
      const was = g.prefs.gain;
      gain('green');
      return toast('維持綠漲紅跌，之後在設定也能換', () => setG((s) => ({ prefs: { ...s.prefs, gain: was } })));
    }
    if (t.action === 'order') return open({ k: 'order' });
    // 看過自動月結了，就當作確認過
    if (t.key.startsWith('auto-2'))
      return void toast(
        `${monthName(t.month as string, m.now.getFullYear())}的月結確認過了`,
        act(() =>
          setG((s) => ({
            records: s.records.map((r) => {
              if (r.month !== t.month) return r;
              const { auto: _, ...rest } = r;
              return rest;
            }),
          }))
        )
      );
    const month = t.skip === LATER;
    toast(
      month ? '這個月先不提這件事' : '這件事不再提醒了',
      act(() => (month ? later : hide)(t.key))
    );
  };
  return { run, dismiss };
}

function Item({ t }: { t: Todo }) {
  const { quoting } = useApp();
  const mask = useMask();
  const { run, dismiss } = useTodo();
  /** 這個月先不提的，按一下就收起來；「不再提醒」是永久的，要寫字 */
  const quiet = t.skip === LATER;
  /** 兩個選項都要看清楚字的，按鈕排在下面一列 */
  const two = !!t.skip && !quiet;
  const cta = t.cta && (
    <button
      className={cx('btn sm', t.main && 'primary')}
      aria-disabled={t.action === 'quotes' && quoting}
      onClick={() => !(t.action === 'quotes' && quoting) && run(t)}
    >
      {t.cta}
      {/* 好幾顆都叫「試算」，要唸得出是哪一件 */}
      <span className="sr">：{unwrap(t.title, mask)}</span>
    </button>
  );
  return (
    // 整列都可以按；鍵盤和螢幕閱讀器用按鈕
    <li
      data-l={t.level}
      className={cx(t.cta && 'tap', two && 'two-b')}
      onClick={(e) => t.cta && !(e.target as Element).closest('button') && run(t)}
    >
      <i aria-hidden="true" />
      <div>
        <span className="sr">{URGENT[t.level]}</span>
        <b>
          <Zh>{unwrap(t.title, mask)}</Zh>
          {t.level === 'act' && (
            <small className="now-t">
              <span className="sr">，</span>要緊
            </small>
          )}
        </b>
        {t.detail && (
          <span className="note">
            <Zh>{unwrap(t.detail, mask)}</Zh>
          </span>
        )}
        {two && (
          <span className="do">
            {cta}
            <button className="btn sm quiet" onClick={() => dismiss(t)}>
              {t.skip}
              <span className="sr">：{unwrap(t.title, mask)}</span>
            </button>
          </span>
        )}
      </div>
      {!two && (
        <span className="do">
          {cta}
          {quiet && (
            <button
              className="icon sm"
              onClick={() => dismiss(t)}
              aria-label={`${t.skip}：${unwrap(t.title, mask)}`}
              title={t.skip}
            >
              <X size="1rem" />
            </button>
          )}
        </span>
      )}
    </li>
  );
}

/** 要處理的事：會讓數字不準的排最前面，再來是占比跑掉的，最後是平常的維護 */
export default function Todos() {
  const { m, open } = useApp();
  const [all, setAll] = useState(false);
  const tilt = m.todos.filter((t) => t.action === 'plan');
  const first = m.todos.filter((t) => t.action !== 'plan' && t.level !== 'info');
  const rest = m.todos.filter((t) => t.action !== 'plan' && t.level === 'info');
  // 照急的程度列，超過五件的收起來；只多一件就不用收
  const open5 = all || m.todos.length <= FEW + 1;
  const one = open5 ? first : first.slice(0, FEW);
  const two = open5 ? tilt : tilt.slice(0, Math.max(1, FEW - one.length));
  const three = open5 ? rest : rest.slice(0, Math.max(0, FEW - one.length - two.length));
  const more = m.todos.length - one.length - two.length - three.length;
  return (
    <section className="card a-todo" id="todo" data-all={all || undefined} aria-labelledby="todo-h">
      <div className="card-h">
        <h2 id="todo-h">要處理的事</h2>
        {m.count > 0 && (
          <span className="tag" aria-label={`${m.count} 件`}>
            {m.count}
          </span>
        )}
      </div>
      {m.todos.length === 0 && (
        <div className="calm">
          <Check size="1.75rem" />
          <b>沒有要處理的事</b>
          <span className="note">配置、月結和備份都沒問題</span>
        </div>
      )}
      {one.length > 0 && (
        <ul className="todo">
          {one.map((t) => (
            <Item t={t} key={t.key} />
          ))}
        </ul>
      )}
      {two.length > 0 && (
        <div className="todo-g">
          <ul className="todo">
            {two.map((t) => (
              <Item t={t} key={t.key} />
            ))}
          </ul>
          {tilt.length > 1 && (
            <button
              className={cx('btn', !one.some((t) => t.main) && 'primary')}
              onClick={() => open({ k: 'plan', mode: 'rebalance' })}
            >
              全部一起試算
            </button>
          )}
        </div>
      )}
      {three.length > 0 && (
        <ul className="todo">
          {three.map((t) => (
            <Item t={t} key={t.key} />
          ))}
        </ul>
      )}
      {more > 0 && (
        <button className="btn quiet flush sm" onClick={() => setAll(true)}>
          看另外 {more} 件 <ChevronDown size="1rem" />
        </button>
      )}
    </section>
  );
}
