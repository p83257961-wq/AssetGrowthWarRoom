import type { AllocDoc, GrowthDoc } from './types';
import { KEYS, ls } from '../config';
import { normalizeAssets } from './alloc';
import { dayOf } from './format';
import { same } from './merge';

/* 版本紀錄：每天自動留一份在這台裝置，改錯或刪錯可以回到前幾天 */
export interface Version {
  at: number;
  reason: string;
  growth: GrowthDoc;
  alloc: AllocDoc;
}
const KEEP = 20;

/** 以前存的版本也照現在的格式整理過再拿出來用 */
export const versions = (): Version[] => (ls.json<Version[]>(KEYS.history) ?? []).map((v) => ({ ...v, alloc: { ...v.alloc, assets: normalizeAssets(v.alloc.assets) } }));

export function saveVersion(reason: string, growth: GrowthDoc, alloc: AllocDoc) {
  if (!growth.records.length && !alloc.assets.length) return;
  const list = versions();
  const head = list[0];
  if (head && same([head.growth, head.alloc], [growth, alloc])) return;
  let next = [{ at: Date.now(), reason, growth, alloc }, ...list].slice(0, KEEP);
  // 空間不夠就從最舊的開始丟
  while (next.length && !ls.set(KEYS.history, JSON.stringify(next))) next = next.slice(0, -1);
}

export function saveDaily(growth: GrowthDoc, alloc: AllocDoc) {
  const today = dayOf(new Date());
  if (versions().some((v) => v.reason === '每日' && dayOf(new Date(v.at)) === today)) return;
  saveVersion('每日', growth, alloc);
}
