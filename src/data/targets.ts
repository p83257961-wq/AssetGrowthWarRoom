import type { Asset } from './types';
import { EMERGENCY } from './types';

interface Item {
  id: string;
  n: number;
}
/** 照原本的比例調到剛好 100%，每一項留一位小數；四捨五入差的那一點放在最大的那一項。
    keep＝剛剛才自己打的，維持不動，只調其他的（其他的不夠調時就全部一起） */
export function toHundred(list: Item[], keep: string[] = []): Record<string, number> {
  const held = list.filter((x) => keep.includes(x.id));
  const rest = list.filter((x) => !keep.includes(x.id));
  const room = 100 - held.reduce((s, x) => s + x.n, 0);
  if (held.length && rest.some((x) => x.n > 0) && room > 0) {
    return { ...Object.fromEntries(held.map((x) => [x.id, x.n])), ...scaleTo(rest, room) };
  }
  return scaleTo(list, 100);
}
function scaleTo(list: Item[], total: number): Record<string, number> {
  const sum = list.reduce((s, x) => s + x.n, 0);
  if (!(sum > 0)) return Object.fromEntries(list.map((x) => [x.id, x.n]));
  const out = Object.fromEntries(list.map((x) => [x.id, Math.round((x.n / sum) * total * 10) / 10]));
  const left = total - Object.values(out).reduce((s, n) => s + n, 0);
  const top = list.reduce((a, b) => (b.n > a.n ? b : a)).id;
  out[top] = Math.round((out[top] + left) * 10) / 10;
  return out;
}
/** 賣光的那幾檔，目標占比照比例分給其他的：本來加起來是 100% 的，分完還是 100% */
export function handOver(assets: Asset[], gone: string[]): Asset[] {
  const mine = assets.filter((x) => x.category !== EMERGENCY && x.targetPercent > 0);
  const rest = mine.filter((x) => !gone.includes(x.id));
  const sum = mine.reduce((s, x) => s + x.targetPercent, 0);
  const next = Math.abs(sum - 100) < 0.5 ? toHundred(rest.map((x) => ({ id: x.id, n: x.targetPercent }))) : {};
  return assets.map((x) =>
    gone.includes(x.id) ? { ...x, targetPercent: 0 } : x.id in next ? { ...x, targetPercent: next[x.id] } : x
  );
}
