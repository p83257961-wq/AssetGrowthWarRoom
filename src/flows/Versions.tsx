import { useEffect, useState } from 'react';
import { Cloud, History } from 'lucide-react';
import { useApp } from '../ctx';
import { totalsOf } from '../data/alloc';
import { firebasePort } from '../data/cloud';
import { wan } from '../data/format';
import { cloudVersions, versions, type Version } from '../data/history';
import { Sheet, confirm } from '../ui/kit';
import { useMask } from '../ui/prefs';
import type { Patch } from '../data/session';
import { when } from './useRestore';

/** 這一份是怎麼留下來的 */
const HOW: Record<string, string> = { 每日: '每天自動留的', 雲端每月: '雲端每月留的' };
/** 以前留下的每一份，新的在前面。這台裝置的馬上就有，雲端的等一下才到 */
export default function Versions({
  put,
  onClose,
}: {
  put: (v: Patch, text: string, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const { demo } = useApp();
  const mask = useMask();
  const [here] = useState(versions);
  const [cloud, setCloud] = useState<Version[] | 'load'>(demo ? [] : 'load');
  /** 雲端上有幾份讀不到。和「還沒有」要分清楚 */
  const [bad, setBad] = useState(0);
  useEffect(() => {
    if (demo) return;
    let live = true;
    void firebasePort()
      .then((p) => cloudVersions(p))
      .then(
        (r) => {
          if (!live) return;
          setCloud(r.list);
          setBad(r.failed);
        },
        () => {
          if (!live) return;
          setCloud([]);
          setBad(12);
        }
      );
    return () => {
      live = false;
    };
  }, [demo]);
  const list = [...here, ...(Array.isArray(cloud) ? cloud : [])].sort((x, y) => y.at - x.at);
  const back = async (v: Version) => {
    const yes = await confirm({
      title: `回到 ${when(v.at)} 的版本？`,
      body: '現在的資料會先留一份，隨時可以再換回來。',
      ok: '回到這個版本',
      no: '不要換',
    });
    if (yes) await put({ growth: v.growth, alloc: v.alloc }, '已回到先前的版本', '回到舊版本之前');
  };
  return (
    <Sheet title="版本紀錄" desc="這台裝置每天自動留一份，雲端每個月留一份。改錯時可以回到以前。" onClose={onClose}>
      {!list.length && cloud !== 'load' && <p className="note">還沒有紀錄，明天打開就會有第一份。</p>}
      <div className="menu">
        {list.map((v) => (
          <button key={`${v.at}${v.cloud ? 'c' : ''}`} onClick={() => void back(v)}>
            {v.cloud ? <Cloud size="1.125rem" /> : <History size="1.125rem" />}
            <span className="grow">
              <b>{when(v.at)}</b>
              <small>
                {HOW[v.reason] ?? v.reason}，{v.growth.records.length} 個月的紀錄、{v.alloc.assets.length} 項資產
              </small>
            </span>
            <span className="mut">{mask(wan(totalsOf(v.alloc.assets, v.alloc.refData.usdToTwd).total))}</span>
          </button>
        ))}
      </div>
      <p className="note" aria-live="polite">
        {cloud === 'load'
          ? '正在看雲端上有沒有…'
          : bad
            ? cloud.length
              ? `雲端上有 ${bad} 個月讀不到，等一下再打開看看。`
              : '現在讀不到雲端上的，只列出這台裝置上的。'
            : !cloud.length && !demo
              ? '雲端上還沒有。每個月第一次打開時，會自動留一份。'
              : ''}
      </p>
    </Sheet>
  );
}
