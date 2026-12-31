import { costText, parseAmount, parsePrice } from '../../data/format';
import type { Currency } from '../../data/types';
import type { Draft } from './draft';

/** 換幣別時金額跟著換算，台幣價值不變 */
export function convert(d: Draft, to: Currency, fx: number, base: number): Partial<Draft> {
  if (to === d.cur) return {};
  const go = (y: number) => String(to === 'USD' ? Math.round((y / fx) * 100) / 100 : Math.round(y * fx));
  const v = parseAmount(d.value, base);
  const l = d.limit.trim() ? parseAmount(d.limit) : null;
  const each = d.avg.trim() ? parsePrice(d.avg) : null;
  return {
    cur: to,
    ...(v ? { value: go(v) } : {}),
    ...(l ? { limit: go(l) } : {}),
    ...(each ? { avg: costText(to === 'USD' ? each / fx : each * fx).replace(/,/g, '') } : {}),
  };
}
