import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** 首頁加上兩件事。
    安全規則：只准跑自己的程式、只准連這幾個網址。切換深淺色的那一小段用雜湊放行，改了內容會自動重算
    預先下載：主程式和數字字型跟第一支程式一起抓，手機上快將近一秒 */
export const head = (): Plugin => ({
  name: 'head',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      const files = Object.keys(ctx.bundle ?? {});
      const early = [
        ...files
          .filter((f) => /\/App-[^/]+\.js$/.test(f))
          .map((f) => `<link rel="modulepreload" crossorigin href="/${f}" />`),
        ...files
          .filter((f) => /\/archivo-ui-[^/]+\.woff2$/.test(f))
          .map((f) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${f}" />`),
      ].join('\n    ');
      const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
        (m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n/g, '\n')).digest('base64')}'`
      );
      const rules = [
        "default-src 'self'",
        `script-src 'self' ${inline.join(' ')}`,
        "style-src 'self' 'unsafe-inline'",
        // 雲端連線不順時，Firebase 會載一張 Google 的小圖來判斷是不是斷網
        "img-src 'self' data: https://www.google.com",
        "connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.finmindtrade.com https://api.coinbase.com https://open.er-api.com",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; ');
      return html
        .replace(
          '<meta charset="utf-8" />',
          `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${rules}" />`
        )
        .replace('</head>', `  ${early}\n  </head>`);
    },
  },
});

export default defineConfig({
  plugins: [react(), head()],
  // 舊專案留下的 public/index.html 會蓋掉新版首頁，所以靜態檔改放 static/
  publicDir: 'static',
  build: {
    // Vercel 專案設定的輸出資料夾是 build，沿用就不用改後台
    outDir: 'build',
    target: 'es2020',
    // 不發佈 source map：上線後不會再把原始碼一起公開
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
});
