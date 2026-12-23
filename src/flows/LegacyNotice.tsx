import { useApp } from '../ctx';
import { BOOK } from '../config';
import { isLegacyAssets, legacyMonths } from '../data/docs';
import { toast } from '../ui/kit';

/** 舊版會把範例塞進每一本帳。只有跟範例一模一樣才提醒，要不要清由使用者決定 */
export default function LegacyNotice() {
  const { a, g, setA, setG } = useApp();
  const assets = isLegacyAssets(a.assets);
  // 「我的帳本」裡那幾個月是真的紀錄，只有另一本才算混進來的
  const months = BOOK === 'wife' ? legacyMonths(g.records) : 0;
  if (!assets && !months) return null;
  const what = [assets && `${a.assets.length} 項持倉`, months > 0 && `最早的 ${months} 個月紀錄`].filter(Boolean).join('和');
  const clear = () => {
    if (assets) setA({ assets: [], snapshots: [] });
    if (months) setG((s) => ({ records: s.records.slice(months) }));
    toast('已清掉範例', () => {
      if (assets) setA({ assets: a.assets, snapshots: a.snapshots });
      if (months) setG({ records: g.records });
    });
  };
  return (
    <div className="banner">
      <span className="grow">{what}是舊版網站放進來的範例，不是這本帳的資料。</span>
      <button className="btn sm" onClick={clear}>清掉範例</button>
    </div>
  );
}
