import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { ls } from '../config';

export interface Prefs {
  theme: 'auto' | 'light' | 'dark';
  gain: 'green' | 'red';
  privacy: boolean;
}
const read = (): Prefs => {
  const t = ls.get('agwr_theme_v2');
  return {
    theme: t === 'dark' || t === 'auto' ? t : 'light',
    gain: ls.get('agwr_gain') === 'red' ? 'red' : 'green',
    privacy: ls.get('agwr_privacy') === '1',
  };
};
let state = read();
const subs = new Set<() => void>();
export function setPrefs(p: Partial<Prefs>) {
  state = { ...state, ...p };
  if (p.theme) ls.set('agwr_theme_v2', p.theme);
  if (p.gain) ls.set('agwr_gain', p.gain);
  if (p.privacy !== undefined) ls.set('agwr_privacy', p.privacy ? '1' : '0');
  applyPrefs();
  subs.forEach((f) => f());
}
const dark = matchMedia('(prefers-color-scheme: dark)');
/** 手機最上面那一條，和頂列同一個顏色 */
const BAR = { light: '#fbf9f5', dark: '#161b28' };
function applyPrefs() {
  const d = document.documentElement.dataset;
  const now = state.theme === 'auto' ? (dark.matches ? 'dark' : 'light') : state.theme;
  d.theme = now;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[now]);
  if (state.gain === 'red') d.gain = 'red';
  else delete d.gain;
}
/** 自己選過漲跌顏色沒有 */
export const choseGain = () => ls.get('agwr_gain') !== null;
dark.addEventListener('change', applyPrefs);
applyPrefs();
export const usePrefs = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => state,
    () => state
  );

/** 隱私模式：金額遮住，比例照常顯示 */
export const PrivacyCtx = createContext(false);
export const useMask = () => {
  const on = useContext(PrivacyCtx);
  return useCallback((s: string) => (on ? '•••••' : s), [on]);
};

const VAR: Record<string, string> = {
  美股ETF: 'etf',
  美股: 'us',
  台股: 'tw',
  基金: 'fund',
  現金: 'cash',
  虛擬貨幣: 'coin',
  緊急備用金: 'safe',
  其他: 'etc',
};
/** 自己取名的類別，照在帳本裡的順序。六種顏色輪流用 */
const custom: string[] = [];
export function noteCategories(order: string[]) {
  const list = order.filter((c) => !VAR[c]);
  custom.splice(0, custom.length, ...list);
}
export const colorOf = (category: string) =>
  `var(--c-${VAR[category] ?? `x${(Math.max(0, custom.indexOf(category)) % 6) + 1}`})`;
