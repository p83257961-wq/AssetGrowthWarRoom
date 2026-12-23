import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import Gate from './gate';
import './styles.css';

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
        <p className="note">{stale ? '重新整理就會載入新版。' : `你的資料沒有受影響。如果重新整理後還是這樣，請記下這行字：${this.state.err.message}`}</p>
        <div className="acts">
          <button className="btn primary" onClick={() => location.reload()}>重新整理</button>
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
