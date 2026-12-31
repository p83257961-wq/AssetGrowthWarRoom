# 資產成長戰情室

React 18 + Vite + Firebase。推上 GitHub 之後，Vercel 會照 `vercel.json` 自動編譯上線，不用改後台設定。

## 自動做的事

打開網站就會做，不用按任何東西：

| 項目 | 來源 | 什麼時候 |
| --- | --- | --- |
| 美股、台股、ETF 收盤價 | FinMind（免註冊；免費額度限個人非商業使用，需標示來源） | 每 2 小時檢查一次，來源每天更新 |
| 境內基金淨值 | 投信投顧公會，政府開放資料 11109 | 同上 |
| 境外基金淨值 | 集保結算所，政府開放資料 11641 | 同上 |
| 比特幣等 | Coinbase 公開價格 | 同上 |
| 美元匯率 | 現在的用 open.er-api.com；月底和扣款日用台灣銀行的買賣中間價（FinMind） | 每 12 小時 |
| 定期定額 | 在那一檔裡設定「每月幾號、多少錢、從哪裡扣」 | 扣款隔天，等那天的收盤價定案才記 |
| 月結和每月快照 | 月底當天的收盤價和匯率 | 新的一個月，等價格到齊就結；等 5 天還缺，就先用最後看到的結並標「暫估」，到齊再補正 |
| 大盤比較 | 0050 含息、VTI 含息換台幣（FinMind） | 打開「績效」時，12 小時更新一次 |
| 備份 | 每天一份留在這台裝置（兩週前的每月留一份）；每月一份留在雲端 | 打開網站時 |

自動寫的一律讓給人手寫的：那個月自己填過總資產，就不會再自動結。
看起來是拆股，或價格、匯率突然跳很多，不會直接套用，會先問。

查價格只會送出代號，不會送出股數和金額。瀏覽器會自動附上網站的網址（Origin），所以來源看得到是哪個網站在查，看不到是誰、有多少。
基金淨值的來源不開放網頁直接讀取，由 `api/nav.js`（Vercel 函式）代查，每個 IP 每分鐘最多 60 次。
股價由瀏覽器直接查：FinMind 的免費額度是看每個 IP，改由自己的伺服器代查反而會共用同一份額度。

不能自動的只有兩件：銀行存款餘額，以及你臨時自己下單的買賣。銀行和券商沒有開放個人網站讀取。

## 開發

```
npm install
npm run dev               # 本機開發
VITE_DEMO=1 npm run dev   # 示範資料（虛構），不連雲端
npm run lint              # 檢查寫法
npm run build             # 先檢查型別再編譯
```

| 位置 | 內容 |
| --- | --- |
| `src/books.ts`、`src/data/session.ts` | 目前打開的那本帳：連雲端、做一件事、復原 |
| `src/useAutomation.ts`、`src/data/auto.ts` | 不用動手的事：匯率、股價、定期定額、月結、備份 |
| `src/data/edit.ts`、`trades.ts`、`qty.ts`、`ops.ts` | 所有會動到錢和股數的動作；改和刪一筆買賣；平均成本、已實現的賺賠 |
| `src/data/roll.ts`、`close.ts` | 換月和月結：自動結、手動補、改以前的月份 |
| `src/data/entry.ts`、`quick.ts`、`money.ts` | 記一筆填的是什麼意思；按下儲存之後整本帳變成什麼樣子；錢從哪裡來、去哪了 |
| `src/data/store.ts`、`merge.ts`、`fuse.ts`、`fuseqty.ts`、`pair.ts` | 雲端同步；兩台裝置同時改的合併；持倉和紀錄兩份文件怎麼對起來 |
| `src/data/docs.ts` | 資料格式、和舊版的銜接 |
| `src/data/source.ts`、`quotes.ts`、`api/nav.js` | 抓收盤價、匯率、基金淨值；拆股和異常價格的判斷 |
| `src/data/calc.ts`、`alloc.ts`、`history.ts`、`bench.ts` | 報酬與回檔；配置與快照；版本紀錄和每月備份；大盤比較 |
| `src/data/plan.ts`、`targets.ts` | 調倉試算、目標占比 |
| `src/data/simulate.ts`、`assume.ts` | 未來試算、達標時間 |
| `src/data/model.ts`、`todos.ts` | 由資料推導出畫面數字；要處理的事 |
| `src/pages/`、`src/flows/`、`src/ui/` | 四個分頁、各種視窗、共用元件和圖表 |
| `src/styles/` | 樣式，從 `index.css` 開始；顏色和字級都在 `tokens.css` |

首頁的安全規則（CSP）在編譯時由 `vite.config.ts` 加上。要連新的資料來源，記得把網址加進 `connect-src`。

## 退回上一版

Vercel → Deployments → 上一個版本 → ⋯ → Instant Rollback。新版寫的資料舊版讀得懂。
