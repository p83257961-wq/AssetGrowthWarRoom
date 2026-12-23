import { lazy, Suspense, useEffect, useState } from 'react';
import { DEMO, OWNER_LOGIN, ls } from './config';
import { Check, Field } from './ui/kit';

const loadApp = () => import('./App');
const App = lazy(loadApp);

const SESSION = 'agwr_authed';
const KEEP = 'agwr_keep_until';
const DAYS = 30;

/* 登入。設了 VITE_OWNER_LOGIN 就改用 Firebase 帳號 */
const GATE = { salt: '61c194646ae01f673f9b7918bff3e220', hash: '1dfdcfc62fb77519b9f061cc99caac13b414d1359e84f51d3bb8420b40aba72a', rounds: 600000 };

async function digest(pw: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(GATE.salt.match(/../g) as string[], (h) => parseInt(h, 16));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: GATE.rounds }, key, 256);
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

export default function Gate() {
  const [ok, setOk] = useState<boolean | null>(() => (DEMO ? true : OWNER_LOGIN ? null : session.get() || Number(ls.get(KEEP)) > Date.now()));
  const [pw, setPw] = useState('');
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    // 打密碼的時候先把主程式抓好，登入後立刻看到畫面
    void loadApp();
    if (OWNER_LOGIN && !DEMO) import('./data/firebase').then((f) => f.ownerSignedIn()).then(setOk, () => setOk(false));
  }, []);

  if (ok)
    return (
      <Suspense fallback={<div className="page"><div className="sk" style={{ height: 420 }} /></div>}>
        <App
          signOut={() => {
            session.set(false);
            ls.del(KEEP);
            if (OWNER_LOGIN) void import('./data/firebase').then((f) => f.ownerSignOut()).finally(() => location.reload());
            else location.reload();
          }}
        />
      </Suspense>
    );
  if (ok === null) return <div className="page"><div className="sk" style={{ height: 420 }} /></div>;

  const submit = async () => {
    if (!pw || busy) return;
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
      setErr(/network/.test(c) ? '連不上網路，請稍後再試' : /too-many/.test(c) ? '錯太多次了，請過幾分鐘再試' : '密碼不對');
      setBusy(false);
    }
  };
  return (
    <main className="gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <img className="mark" src="/icon-192.png" alt="" />
        <h1>資產成長戰情室</h1>
        <input type="text" name="username" autoComplete="username" value="資產戰情室" readOnly hidden />
        <Field label="密碼" reserve bad={!!err} hint={err}>
          {(id, h) => <input id={id} className="in" type="password" autoComplete="current-password" autoFocus aria-describedby={h} aria-invalid={!!err} value={pw} onChange={(e) => { setPw(e.target.value); setErr(''); }} />}
        </Field>
        {!OWNER_LOGIN && (
          <Check checked={keep} onChange={setKeep}>
            這台裝置 {DAYS} 天內不用再輸入
          </Check>
        )}
        <button className="btn primary" disabled={!pw || busy}>
          {busy ? '確認中' : '進入'}
        </button>
      </form>
    </main>
  );
}
