import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { ls } from '../config';

export interface Prefs {
  theme: 'auto' | 'light' | 'dark';
  gain: 'green' | 'red';
  privacy: boolean;
}
const read = (): Prefs => {
  const t = ls.get('agwr_theme_v2');
  return { theme: t === 'dark' || t === 'light' ? t : 'auto', gain: ls.get('agwr_gain') === 'red' ? 'red' : 'green', privacy: ls.get('agwr_privacy') === '1' };
};
let state = read();
const subs = new Set<() => void>();
export function setPrefs(p: Partial<Prefs>) {
  state = { ...state, ...p };
  ls.set('agwr_theme_v2', state.theme);
  ls.set('agwr_gain', state.gain);
  ls.set('agwr_privacy', state.privacy ? '1' : '0');
  applyPrefs();
  subs.forEach((f) => f());
}
const dark = matchMedia('(prefers-color-scheme: dark)');
export function applyPrefs() {
  const d = document.documentElement.dataset;
  d.theme = state.theme === 'auto' ? (dark.matches ? 'dark' : 'light') : state.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', d.theme === 'dark' ? '#12150e' : '#f3f4ee');
  if (state.gain === 'red') d.gain = 'red';
  else delete d.gain;
}
dark.addEventListener('change', applyPrefs);
applyPrefs();
export const usePrefs = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => state, () => state);

/** 隱私模式：金額遮住，比例照常顯示 */
export const PrivacyCtx = createContext(false);
export const useMask = () => {
  const on = useContext(PrivacyCtx);
  return useCallback((s: string) => (on ? '•••••' : s), [on]);
};

const VAR: Record<string, string> = { 美股ETF: 'etf', 美股: 'us', 台股: 'tw', 基金: 'fund', 現金: 'cash', 虛擬貨幣: 'coin', 緊急備用金: 'safe', 其他: 'etc' };
export const colorOf = (category: string) => `var(--c-${VAR[category] ?? ([...category].reduce((s, c) => s + c.charCodeAt(0), 0) % 2 ? 'x1' : 'x2')})`;
