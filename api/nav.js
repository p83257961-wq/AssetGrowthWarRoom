/* 基金淨值。兩個來源都是政府資料開放授權條款的公開資料：
   境內基金＝投信投顧公會每日淨值（data.gov.tw 資料集 11109），不開放網頁直接讀，要由伺服器代抓
   境外基金＝集保結算所近 7 日淨值（資料集 11641），整包 5 MB，由伺服器挑出要的幾檔再回傳

   GET /api/nav?id=S.T3604Y,T.LU0823414478   查淨值
   GET /api/nav?q=安聯台灣科技               用名稱找基金
   S.＝境內（受益憑證代號；「基金代號」各公司會重複，不能用）  T.＝境外（集保基金代碼） */

const SITCA = 'https://www.sitca.org.tw/MemberK0000/F/03/nav.csv';
const TDCC = 'https://openapi.tdcc.com.tw/v1/opendata/3-4';
const KEEP = 36e5; // 來源一天更新一次，一小時內重複查詢用同一份

const day = (s) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : '');
const round = (n) => Math.round(n * 1e6) / 1e6;

/** 一檔一列：日期,會員代號,公司名稱,基金統編,基金代號,基金名稱,基金淨值,漲跌,漲跌幅,類型代號,幣別,受益憑證代號 */
export function parseSitca(text) {
  const [head, ...rows] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => l.split(',').map((x) => x.trim()));
  const map = new Map();
  if (!head) return map;
  const name = head.indexOf('基金名稱');
  const tail = head.length - name - 1; // 名稱後面固定幾欄，從後面數回來，名稱裡有逗號也不會錯位
  if (name < 0 || tail < 6) return map;
  for (const c of rows) {
    if (c.length < head.length) continue;
    const end = c.slice(c.length - tail);
    const nav = Number(end[0]);
    const code = end[5];
    if (!(nav > 0) || !code || !day(c[0])) continue;
    const diff = Number(end[1]);
    map.set(`S.${code}`, { id: `S.${code}`, name: c.slice(name, c.length - tail).join(','), nav, ...(Number.isFinite(diff) && nav - diff > 0 ? { prev: round(nav - diff) } : {}), day: day(c[0]), cur: end[4] });
  }
  return map;
}

/** 每檔每天一列，留最新和前一天 */
export function parseTdcc(rows) {
  const map = new Map();
  if (!Array.isArray(rows) || !rows.length) return map;
  const key = (s) => Object.keys(rows[0]).find((k) => k.includes(s)); // 欄名前面有看不見的 BOM
  const [code, name, date, nav, cur] = ['基金代碼', '基金名稱', '日期', '基金淨值', '計價幣別'].map(key);
  for (const r of rows) {
    const v = Number(r[nav]);
    const d = day(String(r[date] ?? ''));
    const id = `T.${String(r[code] ?? '').trim().toUpperCase()}`;
    if (!(v > 0) || !d || id === 'T.') continue;
    const old = map.get(id);
    if (!old) map.set(id, { id, name: String(r[name]).trim(), nav: v, day: d, cur: String(r[cur] ?? '').trim() });
    else if (d > old.day) map.set(id, { ...old, nav: v, day: d, prev: old.nav });
    else if (d < old.day && (!old.pd || d > old.pd)) map.set(id, { ...old, prev: v, pd: d });
  }
  for (const f of map.values()) delete f.pd;
  return map;
}

const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/[^\p{L}\p{N}]/gu, '');
const pairs = (s) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
/** 名稱包含查詢字的排前面；都沒有就找字面最接近的 */
export function search(funds, q, max = 20) {
  const want = norm(q).replace(/基金$/, '');
  if (want.length < 2) return [];
  const all = funds.map((f) => ({ f, n: norm(f.name) }));
  const hit = all.filter((x) => x.n.includes(want));
  if (hit.length) return hit.sort((a, b) => a.n.indexOf(want) - b.n.indexOf(want) || a.n.length - b.n.length).slice(0, max).map((x) => x.f);
  const w = pairs(want);
  return all
    .map((x) => {
      const p = pairs(x.n);
      return { ...x, s: [...w].filter((y) => p.has(y)).length / w.size };
    })
    .filter((x) => x.s >= 0.6)
    .sort((a, b) => b.s - a.s || a.n.length - b.n.length)
    .slice(0, max)
    .map((x) => x.f);
}

const cache = {};
async function load(which) {
  const c = cache[which];
  if (c && Date.now() - c.at < KEEP) return c.map;
  try {
    const r = await fetch(which === 'S' ? SITCA : TDCC, { signal: AbortSignal.timeout(22000), headers: { accept: '*/*' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const map = which === 'S' ? parseSitca(await r.text()) : parseTdcc(await r.json());
    if (!map.size) throw new Error('empty');
    cache[which] = { at: Date.now(), map };
    return map;
  } catch (e) {
    if (c) return c.map; // 來源暫時掛掉，先用上一份
    throw e;
  }
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const ids = (url.searchParams.get('id') ?? '').toUpperCase().split(',').filter((x) => /^[ST]\.[A-Z0-9-]{3,20}$/.test(x)).slice(0, 30);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 40);
  if (!ids.length && !q) return void res.status(400).json({ error: 'id or q required' });
  const need = ['S', 'T'].filter((s) => q || ids.some((x) => x.startsWith(s)));
  const failed = [];
  const maps = {};
  await Promise.all(need.map(async (s) => { maps[s] = await load(s).catch((e) => (failed.push(s), console.error(s, String(e)), new Map())); }));
  // 有一邊沒抓到就別讓快取留太久
  res.setHeader('Cache-Control', failed.length ? 'no-store' : 'public, max-age=0, s-maxage=3600, stale-while-revalidate=43200');
  if (q) return void res.status(200).json({ list: search([...(maps.S?.values() ?? []), ...(maps.T?.values() ?? [])], q), failed });
  const funds = {};
  for (const id of ids) {
    const f = maps[id[0]]?.get(id);
    if (f) funds[id] = f;
  }
  res.status(200).json({ funds, failed });
}
