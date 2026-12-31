import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BOOK_LABEL, BOOK, KEYS, ls } from './config';
import Gate from './gate';
import './styles/index.css';

/** 把這台裝置上的資料存成備份檔。這裡只碰本機的原始內容，畫面壞掉時也一定能用 */
function rescue() {
  const read = (k: string) => ls.json<{ state?: object }>(k)?.state;
  const body = JSON.stringify(
    {
      app: 'asset-growth-war-room',
      version: 4,
      exportedAt: new Date().toISOString(),
      ...read(KEYS.growthMeta),
      allocation: read(KEYS.allocMeta) ?? null,
    },
    null,
    2
  );
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  Object.assign(document.createElement('a'), {
    href: url,
    download: `資產戰情室備份（${BOOK_LABEL[BOOK]}）.json`,
  }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 畫面出錯時不要整頁空白；資料都在本機和雲端，重新整理就好 */
class Guard extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(e: Error, i: ErrorInfo) {
    console.error(e, i.componentStack);
  }
  render() {
    if (!this.state.err) return this.props.children;
    const stale = /dynamically imported module|Loading chunk|Importing a module/i.test(this.state.err.message);
    return (
      <main className="empty">
        <h1>{stale ? '網站剛更新過' : '畫面出了問題'}</h1>
        <p className="note">
          {stale
            ? '重新整理就會載入新版，資料沒有受影響。'
            : '你的資料沒有受影響。先重新整理；還是一樣的話，下載一份資料留著，再把下面這行字傳給幫你管網站的人。'}
        </p>
        {!stale && (
          <p className="note">
            <code>{this.state.err.message}</code>
          </p>
        )}
        <div className="acts">
          <button className="btn primary" onClick={() => location.reload()}>
            重新整理
          </button>
          {!stale && location.hash.length > 1 && (
            <button
              className="btn"
              onClick={() => {
                location.hash = '';
                location.reload();
              }}
            >
              回總覽
            </button>
          )}
          {!stale && (
            <button className="btn" onClick={rescue}>
              下載這台裝置的資料
            </button>
          )}
        </div>
      </main>
    );
  }
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <Guard>
    <Gate />
  </Guard>
);
