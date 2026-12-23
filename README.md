# 資產成長戰情室 v2

React 18 + Vite + Firebase。Vercel 會照 `vercel.json` 自動編譯，不用改後台設定。

## 自動更新

打開網站就會自動做，不用按任何東西：

| 項目 | 來源 | 多久 |
| --- | --- | --- |
| 美股、台股、ETF 收盤價 | FinMind（免註冊；免費額度限個人非商業使用，需標示來源） | 每 2 小時檢查一次，來源每天更新 |
| 境內基金淨值 | 投信投顧公會，政府開放資料 11109 | 同上 |
| 境外基金淨值 | 集保結算所，政府開放資料 11641 | 同上 |
| 比特幣等 | Coinbase 公開價格 | 同上 |
| 美元匯率 | open.er-api.com | 每天 |
| 定期定額 | 在標的裡設定「每月幾號、多少錢」 | 扣款隔天自動加股數、記投入 |
| 每月快照、月結 | 用月底當天的收盤價計算 | 每個月第一次打開時 |

查價格只會送出代號，不會送出股數和金額。基金淨值的來源不開放網頁直接讀取，所以由 `api/nav.js`（Vercel 函式）代查。
股價跳動太大（多半是股票分割）時不會直接套用，會在總覽請你確認。

不能自動的只有兩件：銀行存款餘額，以及你臨時自己下單的買賣。銀行和券商沒有開放個人網站讀取。

## 上線

1. 先在現在的網站按一次「備份」，手上留一份檔案。
2. 打開 GitHub 的 `AssetGrowthWarRoom` 倉庫 → Add file → Upload files，把這個資料夾**裡面的所有東西**全選拖進去（不是拖資料夾本身），按 Commit changes。同名檔案會直接覆蓋。
3. 等一兩分鐘，Vercel 會自動部署。網址不變，用原本的密碼登入，資料會自動接上。
4. 其他裝置上開著的舊分頁重新整理一次。
5. 舊的 `public/`、`.codesandbox/`、`.eslintrc.json` 已經用不到，刪不刪都不影響。

要退回舊版：Vercel → Deployments → 上一個版本 → ⋯ → Instant Rollback。新版寫的資料舊版讀得懂。

## 開發

```
npm install
npm run dev        # 本機開發
npm test           # 計算、調倉、同步的測試
npm run typecheck
npm run build
VITE_DEMO=1 npm run dev   # 示範資料，不連雲端
```

| 位置 | 內容 |
| --- | --- |
| `src/data/calc.ts` | 報酬率、年度績效 |
| `src/data/alloc.ts` | 配置、偏離度、快照 |
| `src/data/plan.ts` | 調倉試算 |
| `src/data/simulate.ts`、`assume.ts` | 未來試算、達標時間 |
| `src/data/quotes.ts`、`api/nav.js` | 股價、基金淨值 |
| `src/data/auto.ts` | 定期定額、月底快照、自動月結 |
| `src/data/store.ts`、`merge.ts` | 雲端同步與合併 |
| `src/data/docs.ts` | 資料格式、和舊版的銜接 |
| `src/data/model.ts` | 由資料推導出所有畫面數字 |
| `src/pages/`、`src/flows/` | 四個分頁、各種視窗 |
