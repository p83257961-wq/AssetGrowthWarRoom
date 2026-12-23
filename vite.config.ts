import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
