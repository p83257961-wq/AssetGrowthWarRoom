import type { Asset } from './types';
import { CASH, EMERGENCY } from './types';

/* 認出一檔標的是哪個市場、代號是什麼 */

export type Market = 'us' | 'tw' | 'coin' | 'fund';
const CRYPTO = '虛擬貨幣';
export const FUND = '基金';

export function marketOf(a: Pick<Asset, 'category' | 'currency' | 'liveCode'>): Market | null {
  const t = a.liveCode ?? '';
  if (!t || a.category === CASH || a.category === EMERGENCY) return null;
  if (/^F:[ST]\.[A-Z0-9-]{3,20}$/.test(t)) return 'fund';
  if (a.category === CRYPTO) return /^[A-Z][A-Z0-9]{1,7}$/.test(t) ? 'coin' : null;
  if (a.currency === 'TWD') return /^\d{4,6}[A-Z]?$/.test(t) ? 'tw' : null;
  return /^[A-Z]{1,5}([.-][A-Z])?$/.test(t) ? 'us' : null;
}
const COINS: Record<string, string> = {
  BITCOIN: 'BTC',
  比特幣: 'BTC',
  ETHEREUM: 'ETH',
  ETHER: 'ETH',
  以太幣: 'ETH',
  以太坊: 'ETH',
  SOLANA: 'SOL',
  索拉納: 'SOL',
  RIPPLE: 'XRP',
  瑞波幣: 'XRP',
  DOGECOIN: 'DOGE',
  狗狗幣: 'DOGE',
  CARDANO: 'ADA',
  LITECOIN: 'LTC',
  萊特幣: 'LTC',
  TETHER: 'USDT',
  泰達幣: 'USDT',
};
/** 常見的中文名：不用查代號，打名字就認得 */
const NAMES: Record<string, string> = {
  ...{ 台積電: '2330', 鴻海: '2317', 聯發科: '2454', 台達電: '2308', 廣達: '2382', 中華電: '2412', 中華電信: '2412' },
  ...{ 富邦金: '2881', 國泰金: '2882', 中信金: '2891', 玉山金: '2884', 兆豐金: '2886', 台塑: '1301', 聯電: '2303' },
  ...{ 元大台灣50: '0050', 台灣50: '0050', 富邦台50: '006208', 元大高股息: '0056', 國泰永續高股息: '00878' },
  ...{ 群益台灣精選高息: '00919', 復華台灣科技優息: '00929', 元大美債20年: '00679B' },
  ...{ 蘋果: 'AAPL', 微軟: 'MSFT', 輝達: 'NVDA', 英偉達: 'NVDA', 特斯拉: 'TSLA', 亞馬遜: 'AMZN', 谷歌: 'GOOGL' },
  ...{ GOOGLE: 'GOOGL', 臉書: 'META', 超微: 'AMD', 博通: 'AVGO', 網飛: 'NFLX', 波克夏: 'BRK.B', 好市多: 'COST' },
  ...{ 帕蘭泰爾: 'PLTR', 英特爾: 'INTC', 美光: 'MU', 高通: 'QCOM', 可口可樂: 'KO', 迪士尼: 'DIS', 標普500: 'VOO' },
};
const named = (s: string) => NAMES[s.replace(/臺/g, '台').replace(/\s/g, '').toUpperCase()] ?? '';
/** 從名稱認出代號，不必再填一次：VTI、0050、Bitcoin、比特幣、台積電、「元大台灣50 0050」 */
export function guessTicker(a: Pick<Asset, 'category' | 'currency' | 'name'>): string {
  const name = a.name.normalize('NFKC').trim();
  const ok = (liveCode: string) => (marketOf({ ...a, liveCode }) ? liveCode : '');
  const words = name.match(/[A-Za-z0-9][A-Za-z0-9.-]*|[\u4e00-\u9fff]+/g) ?? [];
  if (a.category === CRYPTO) {
    const known = [name, ...words].map((w) => COINS[w.toUpperCase()]).find(Boolean);
    if (known) return ok(known);
  }
  const known = ok(named(name));
  if (known) return known;
  const whole = ok(name.toUpperCase());
  if (whole) return whole;
  // 名稱裡夾著代號：只認大寫英文或數字代號，而且剛好一個才算
  const hits = [...new Set(words.filter((w) => w.length > 1 && w === w.toUpperCase() && ok(w)))];
  return hits.length === 1 ? hits[0] : '';
}
const ETFS =
  /^(VT|VTI|VXUS|VOO|VEA|VWO|VUG|VTV|VGT|VB|VO|VYM|VIG|VNQ|BND|BNDX|BNDW|BIL|AVUV|AVDV|AVGV|SPY|SPLG|IVV|IWM|ITOT|IXUS|IEFA|IEMG|AGG|TLT|IEF|SHY|QQQ|QQQM|TQQQ|SCHD|SCHB|SCHG|SOXX|SMH|SOXL|XLK|XLF|XLE|XLV|ARKK|GLD|IAU|SLV|DIA|EWT|INDA|JEPI|JEPQ|ACWI|URTH|IBIT)$/;
/** 銀行、帳戶、電子支付、券商裡的現金：是存款，不是投資。國泰、富邦這種也是投信的，要寫「銀行」「台幣」才算 */
const BANK =
  /銀行$|活存|定存|存款|現金|帳戶|外幣|[台臺]幣|美金|美元|郵局|交割|證券$|複委託|FIRSTRADE|SCHWAB|嘉信|IBKR|盈透|悠遊付|街口|一卡通|全支付|全盈|LINE ?PAY|^([台臺土一華彰合]銀|玉山|台新|中信|國泰世華|中國信託|台北富邦|永豐|兆豐|合庫|星展|滙豐|匯豐|渣打|王道|將來|樂天|LINE BANK|RICHART)$/;
/** 裡面多半是美元的 */
export const ABROAD = /美元|美金|USD|外幣|複委託|FIRSTRADE|SCHWAB|嘉信|IBKR|盈透/i;
/** 只打代號、幣名或銀行，就猜得出是哪一類、哪種幣別。小寫的代號也認得 */
export function guessKind(name: string): { category: string; currency: 'TWD' | 'USD' } | null {
  const s = name.normalize('NFKC').trim().toUpperCase();
  const code = named(s);
  if (code) return guessKind(code);
  if (/^\d{4,6}[A-Z]?$/.test(s)) return { category: '台股', currency: 'TWD' };
  if (COINS[s] || /^(BTC|ETH|SOL|XRP|DOGE|ADA|LTC|USDT|USDC|BNB|AVAX|LINK|DOT)$/.test(s))
    return { category: CRYPTO, currency: 'USD' };
  if (/^[A-Z]{1,5}([.-][A-Z])?$/.test(s)) return { category: ETFS.test(s) ? '美股ETF' : '美股', currency: 'USD' };
  if (/基金$/.test(s)) return { category: FUND, currency: 'TWD' };
  return BANK.test(s) ? { category: CASH, currency: ABROAD.test(s) ? 'USD' : 'TWD' } : null;
}
/** 名稱就是代號的，一律寫成大寫 */
export const tidyName = (name: string, code: string) =>
  code && name.normalize('NFKC').trim().toUpperCase() === code ? code : name.trim();
/** 基金的名稱看不出代碼，要先去查 */
export const isFund = (a: Pick<Asset, 'category'>) => a.category === FUND;
export const unitOf = (a: Pick<Asset, 'category' | 'currency' | 'liveCode'>) =>
  isFund(a) || marketOf(a) === 'fund' ? '單位' : a.category === CRYPTO ? '顆' : '股';
