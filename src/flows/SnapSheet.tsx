import { Camera, Trash2 } from 'lucide-react';
import { useApp } from '../ctx';
import { buildSnapshot, snapDate, upsertSnapshot } from '../data/alloc';
import { mdOf, monthName, pct } from '../data/format';
import type { Snapshot } from '../data/types';
import { Amt, Cat, Sheet, toast } from '../ui/kit';

/** 某個月的配置快照：看明細、拍錯了刪掉或重拍 */
export default function SnapSheet({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  const { a, m, setA } = useApp();
  const now = snap.monthKey === m.cur;
  const put = (s: Snapshot) => setA((x) => ({ snapshots: upsertSnapshot(x.snapshots, s) }));
  return (
    <Sheet
      title={`${monthName(snap.monthKey, m.now.getFullYear())}的快照`}
      desc={`${mdOf(snapDate(snap))} 的市值，美元匯率 ${snap.usdToTwd}`}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn quiet danger"
            onClick={() => {
              setA((x) => ({ snapshots: x.snapshots.filter((s) => s.monthKey !== snap.monthKey) }));
              toast('已刪除這張快照', () => put(snap));
              onClose();
            }}
          >
            <Trash2 size={16} /> 刪除
          </button>
          {now && a.assets.length > 0 && (
            <div className="end">
              <button
                className="btn"
                onClick={() => {
                  put(buildSnapshot(a.assets, a.refData, new Date(), snap.id));
                  toast('已用現在的持倉重拍', () => put(snap));
                  onClose();
                }}
              >
                <Camera size={16} /> 用現在的持倉重拍
              </button>
            </div>
          )}
        </>
      }
    >
      <table className="data">
        <thead>
          <tr>
            <th>類別</th>
            <th>金額</th>
            <th>占比</th>
          </tr>
        </thead>
        <tbody>
          {[...snap.categoryBreakdown].filter((c) => c.value > 0).sort((x, y) => y.value - x.value).map((c) => (
            <tr key={c.category}>
              <td><Cat name={c.category} /></td>
              <td><Amt v={c.value} tbl /></td>
              <td>{pct(snap.totalValue > 0 ? (c.value / snap.totalValue) * 100 : 0)}</td>
            </tr>
          ))}
          <tr>
            <td><b style={{ fontWeight: 600 }}>合計</b></td>
            <td><b style={{ fontWeight: 600 }}><Amt v={snap.totalValue} tbl /></b></td>
            <td />
          </tr>
        </tbody>
      </table>
      <p className="note">每個月第一次打開時自動拍一張，用來比較每月變化。</p>
    </Sheet>
  );
}
