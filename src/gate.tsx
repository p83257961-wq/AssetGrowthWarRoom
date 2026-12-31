import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { DEMO, OWNER_LOGIN, ls } from './config';
import { Check, Skeleton } from './ui/kit';
import { Backdrop, Mark } from './ui/mark';

const loadApp = () => import('./App');
const App = lazy(loadApp);

const SESSION = 'agwr_authed';
const KEEP = 'agwr_keep_until';
const DAYS = 30;

/* 登入。設了 VITE_OWNER_LOGIN 就改用 Firebase 帳號 */
const GATE = {
  salt: '61c194646ae01f673f9b7918bff3e220',
  hash: '1dfdcfc62fb77519b9f061cc99caac13b414d1359e84f51d3bb8420b40aba72a',
  rounds: 600000,
};

async function digest(pw: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(GATE.salt.match(/../g) as string[], (h) => parseInt(h, 16));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: GATE.rounds },
    key,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const session = {
  get: () => {
    try {
      return sessionStorage.getItem(SESSION) === '1';
    } catch {
      return false;
    }
  },
  set: (v: boolean) => {
    try {
      if (v) sessionStorage.setItem(SESSION, '1');
      else sessionStorage.removeItem(SESSION);
    } catch {
      /* 無痕模式 */
    }
  },
};

/** 主程式還在下載時，先把牆和桌的位置擺好，載完不會跳動 */
const Loading = () => (
  <>
    <div className="top">
      <div className="top-in" />
    </div>
    <Skeleton />
  </>
);

export default function Gate() {
  const [ok, setOk] = useState<boolean | null>(() =>
    DEMO ? true : OWNER_LOGIN ? null : session.get() || Number(ls.get(KEEP)) > Date.now()
  );
  const [pw, setPw] = useState('');
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [see, setSee] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // 打密碼的時候先把主程式抓好，登入後立刻看到畫面
    void loadApp();
    if (OWNER_LOGIN && !DEMO) import('./data/firebase').then((f) => f.ownerSignedIn()).then(setOk, () => setOk(false));
  }, []);

  if (ok)
    return (
      <Suspense fallback={<Loading />}>
        <App
          signOut={() => {
            session.set(false);
            ls.del(KEEP);
            if (OWNER_LOGIN)
              void import('./data/firebase').then((f) => f.ownerSignOut()).finally(() => location.reload());
            else location.reload();
          }}
        />
      </Suspense>
    );
  if (ok === null) return <Loading />;

  const fail = (t: string) => {
    setErr(t);
    box.current?.focus();
    box.current?.select();
  };
  const submit = async () => {
    if (busy) return;
    if (!pw) return fail('先輸入密碼');
    setBusy(true);
    setErr('');
    try {
      if (OWNER_LOGIN) await (await import('./data/firebase')).ownerSignIn(pw);
      else if ((await digest(pw)) !== GATE.hash) throw Object.assign(new Error('bad'), { code: 'bad' });
      if (!OWNER_LOGIN) {
        session.set(true);
        if (keep) ls.set(KEEP, String(Date.now() + DAYS * 864e5));
      }
      setOk(true);
    } catch (e) {
      const c = String((e as { code?: string }).code ?? '');
      setBusy(false);
      fail(
        /network/.test(c)
          ? '連不上網路，請稍後再試'
          : /too-many/.test(c)
            ? '錯太多次了，請過幾分鐘再試'
            : '密碼不對，再輸入一次'
      );
    }
  };
  return (
    <main className="gate">
      <Backdrop />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Mark size={46} />
        <h1>資產成長戰情室</h1>
        <input type="text" name="username" autoComplete="username" value="資產戰情室" readOnly hidden />
        <div className="field">
          <label htmlFor="pw">密碼</label>
          <div className="affix">
            <input
              ref={box}
              id="pw"
              className="in"
              type={see ? 'text' : 'password'}
              autoComplete="current-password"
              autoFocus
              aria-describedby="pw-e"
              aria-invalid={!!err}
              value={pw}
              onChange={(e) => {
                setPw(e.target.value);
                setErr('');
              }}
            />
            <button
              type="button"
              className="icon"
              onClick={() => setSee(!see)}
              aria-label={see ? '隱藏密碼' : '顯示密碼'}
              title={see ? '隱藏密碼' : '顯示密碼'}
            >
              {see ? <EyeOff size="1.125rem" /> : <Eye size="1.125rem" />}
            </button>
          </div>
          <span id="pw-e" className="hint bad" role="alert">
            {err}
          </span>
        </div>
        {!OWNER_LOGIN && (
          <Check checked={keep} onChange={setKeep}>
            這台裝置 {DAYS} 天內不用再輸入
          </Check>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? '確認中' : '進入'}
        </button>
      </form>
    </main>
  );
}
