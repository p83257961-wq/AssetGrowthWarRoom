import { useSyncExternalStore } from 'react';

/** 全域小狀態：通知、確認、開著哪些視窗 */
export function signal<T>(init: T) {
  let v = init;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: (n: T | ((o: T) => T)) => {
      v = typeof n === 'function' ? (n as (o: T) => T)(v) : n;
      subs.forEach((f) => f());
    },
    use: () =>
      useSyncExternalStore(
        (f) => (subs.add(f), () => void subs.delete(f)),
        () => v,
        () => v
      ),
  };
}

/** 目前開著的視窗，最後一個在最上面 */
export const layers = signal<HTMLElement[]>([]);
