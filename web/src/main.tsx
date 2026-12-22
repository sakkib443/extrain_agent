import '@fontsource/hind-siliguri/bengali-400.css';
import '@fontsource/hind-siliguri/bengali-600.css';
import '@fontsource/hind-siliguri/latin-400.css';
import '@fontsource/hind-siliguri/latin-600.css';
import '@fontsource/hind-siliguri/bengali-700.css';
import '@fontsource/hind-siliguri/latin-700.css';
import './style.css';
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_HOME, api, ApiError, type Brand, type Me, type Role } from './api.ts';
import { ChatsPage, TestPage } from './chat.tsx';
import { Landing, LoginPage, PRODUCT } from './landing.tsx';
import { AccountPage, AuditPage, BusinessPage, ConnectionsPage, NotificationsPage, Home, KnowledgePage, PasswordForm, TeamPage } from './pages.tsx';
import { Orb } from './orb.tsx';
import { LeadsPage } from './leads.tsx';
import { ReportPage } from './report.tsx';
import { ChannelsPage } from './channelsPage.tsx';
import { PostsPage } from './posts.tsx';
import { Field, Form } from './ui.tsx';

const ICONS: Record<string, string> = {
  '/': 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  '/chats': 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  '/test': 'M12 3v3M6 8h12v10H6zM9.5 12v1.5M14.5 12v1.5M3 12v3M21 12v3M9 21h6',
  '/knowledge': 'M5 4h11l3 3v13H5zM9 10h6M9 14h6',
  '/team': 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-4 3-6 6.500-6s6.500 2 6.500 6M16 4.500a3.500 3.500 0 010 6.500M18.500 14.500c2 .8 3 2.800 3 5.500',
  '/business': 'M4 10v10h16V10M3 10l2-6h14l2 6zM9 20v-6h6v6',
  '/connections': 'M9 15l6-6M10.500 6.500l2-2a4.200 4.200 0 016 6l-2 2M13.500 17.500l-2 2a4.200 4.200 0 01-6-6l2-2',
  '/audit': 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3.500 2',
  '/leads': 'M4 4h16v16H4zM4 9h16M4 14h16M10 4v16',
  '/report': 'M4 20h16M7 16v-5M12 16V6M17 16v-8',
  '/posts': 'M4 5h16v14H4zM4 15l4.500-4.500 3.500 3.500 2.500-2.500L20 17M15.500 9.500h.01',
  '/channels': 'M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  '/notifications': 'M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 20.500a2 2 0 004 0',
  '/account': 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 017 0v3',
};
const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

const ALL: Role[] = ['superadmin', 'admin', 'employee'];
const MENU: { to: string; label: string; group: string; roles: Role[] }[] = [
  { to: '/', label: 'Home', group: 'Workspace', roles: ALL },
  { to: '/chats', label: 'Inbox', group: 'Workspace', roles: ALL },
  { to: '/leads', label: 'Lead Sheet', group: 'Workspace', roles: ALL },
  { to: '/report', label: 'Reports', group: 'Workspace', roles: ALL },
  { to: '/posts', label: 'Posts', group: 'Workspace', roles: ['superadmin', 'admin'] },
  { to: '/test', label: 'AI Test', group: 'AI', roles: ['superadmin', 'admin'] },
  { to: '/knowledge', label: 'AI Knowledge', group: 'AI', roles: ['superadmin', 'admin'] },
  { to: '/team', label: 'Team', group: 'Settings', roles: ['superadmin'] },
  { to: '/business', label: 'Business', group: 'Settings', roles: ['superadmin'] },
  { to: '/notifications', label: 'Notifications', group: 'Settings', roles: ['superadmin', 'admin'] },
  { to: '/channels', label: 'Channels', group: 'Settings', roles: ['superadmin'] },
  { to: '/connections', label: 'Connections', group: 'Settings', roles: ['superadmin'] },
  { to: '/audit', label: 'History', group: 'Settings', roles: ['superadmin'] },
  { to: '/account', label: 'My Password', group: 'Settings', roles: ALL },
];
const ROLE_EN: Record<Role, string> = { superadmin: 'Super Admin', admin: 'Admin', employee: 'Team member' };

/** Black or white, whichever reads better on the client's own colour. */
function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
}

const BrandMark = ({ brand }: { brand: Brand }) => (
  <div className="brand">{brand.logo && <img src={brand.logo} alt="" />}<span>{brand.businessName}</span></div>
);

const Gate = ({ brand, title, children }: { brand: Brand; title: string; children: ReactNode }) => (
  <main className="gate"><div className="orb-top"><Orb /></div><BrandMark brand={brand} /><h1>{title}</h1>{children}</main>
);

function Setup({ code, done }: { code: string; done: () => Promise<void> }) {
  const navigate = useNavigate();
  const [f, setF] = useState({ businessName: '', name: '', username: '', password: '', again: '' });
  const field = (key: keyof typeof f) => ({ required: true, value: f[key], onChange: (v: string) => setF({ ...f, [key]: v }) });
  return (
    <Form button="শুরু করুন" onSubmit={async () => {
      if (f.password !== f.again) throw new Error('পাসওয়ার্ড দুইবার একরকম হয়নি');
      await api('POST', '/setup', { code, businessName: f.businessName, name: f.name, username: f.username, password: f.password });
      await done();
      navigate(ROLE_HOME.superadmin, { replace: true });
    }}>
      <p className="muted">শুধু প্রথমবার লাগবে। এরপর এই ইমেইল আর পাসওয়ার্ড দিয়েই ঢুকবেন।</p>
      <div className="two">
      <Field label="ব্যবসার নাম" {...field('businessName')} />
      <Field label="আপনার নাম" {...field('name')} />
      <Field label="ইমেইল বা ইউজারনেম" autoComplete="username" {...field('username')} />
      <Field label="পাসওয়ার্ড (কমপক্ষে ১০ অক্ষর)" type="password" autoComplete="new-password" {...field('password')} />
      <Field label="পাসওয়ার্ড আবার দিন" type="password" autoComplete="new-password" {...field('again')} />
      </div>
    </Form>
  );
}

function Login({ done }: { done: () => Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  return (
    <Form button="লগইন" onSubmit={async () => { await api('POST', '/login', { username, password }); await done(); }}>
      <Field label="ইমেইল বা ইউজারনেম" autoComplete="username" required value={username} onChange={setUsername} />
      <Field label="পাসওয়ার্ড" type="password" autoComplete="current-password" required value={password} onChange={setPassword} />
    </Form>
  );
}

function App() {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('theme') === 'light' ? 'light' : 'dark'));
  const [waiting, setWaiting] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();
  const atHome = location.pathname === '/';
  const [setupCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('setup') ?? '');

  const refresh = useCallback(async () => {
    try {
      const nextBrand = await api<Brand>('GET', '/brand');
      const nextMe = await api<Me>('GET', '/me').catch((err: ApiError) => {
        if (err.status === 401) return null;
        throw err;
      });
      setBrand(nextBrand);
      setMe(nextMe);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const out = () => setMe(null);
    window.addEventListener('logged-out', out);
    return () => window.removeEventListener('logged-out', out);
  }, [refresh]);
  useEffect(() => setMenuOpen(false), [location.pathname]);
  const signedIn = !!me && !me.mustChangePassword;
  useEffect(() => {
    if (!signedIn) return setWaiting(0);
    const check = () => api<{ human: number }>('GET', '/attention').then((a) => setWaiting(a.human), () => {});
    void check();
    const timer = setInterval(check, 20_000);
    return () => clearInterval(timer);
  }, [signedIn, location.pathname]);
  useEffect(() => {
    if (!brand) return;
    document.title = !me || atHome ? PRODUCT : waiting ? `(${waiting}) ${brand.businessName}` : brand.businessName;
    document.documentElement.style.setProperty('--accent', brand.color);
    document.documentElement.style.setProperty('--on-accent', textOn(brand.color));
  }, [brand, me, waiting, atHome]);

  const inDashboard = !!me && !me.mustChangePassword && !atHome;
  useEffect(() => {
    if (inDashboard) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
    localStorage.setItem('theme', theme);
  }, [inDashboard, theme]);

  if (!brand) return <main className="gate">{error ? <p className="error">{error} <button onClick={refresh}>আবার চেষ্টা করুন</button></p> : <p className="muted">লোড হচ্ছে...</p>}</main>;
  const canSetup = !!setupCode || brand.openSetup;
  if (atHome && !(brand.needsSetup && setupCode)) return <Landing home={me ? ROLE_HOME[me.role] : undefined} />;
  if (!me) {
    if (!brand.needsSetup) return <LoginPage title="লগইন"><Login done={refresh} /></LoginPage>;
    return (
      <LoginPage title="আপনার অ্যাকাউন্ট খুলুন">
        {canSetup ? <Setup code={setupCode} done={refresh} /> : <p>প্রথম অ্যাকাউন্ট খোলার লিংকটা সার্ভার চালু করলে দেখা যায়। যিনি সার্ভার চালান, তাঁর কাছ থেকে লিংকটা নিন।</p>}
      </LoginPage>
    );
  }

  const logout = async () => { await api('POST', '/logout').catch(() => {}); navigate('/'); await refresh(); };
  if (me.mustChangePassword) {
    return (
      <Gate brand={brand} title="নতুন পাসওয়ার্ড দিন">
        <p className="muted">আপনাকে অস্থায়ী পাসওয়ার্ড দেওয়া হয়েছিল। এখন নিজেরটা দিন।</p>
        <PasswordForm done={refresh} />
        <button onClick={logout}>লগআউট</button>
      </Gate>
    );
  }

  const menu = MENU.filter((m) => m.roles.includes(me.role));
  const base = ROLE_HOME[me.role];
  const page = (path: string, element: ReactNode) => menu.some((m) => m.to === path) && <Route path={base + path} element={element} />;
  // An old address, or one of another role: the same page in this person's own place, if they have it.
  const wanted = location.pathname.replace(/^\/(superadmin|admin|dashboard)(?=\/|$)/, '');
  const instead = base + (menu.some((m) => m.to !== '/' && m.to === wanted) ? wanted : '');
  return (
    <div className="shell">
      <aside className={menuOpen ? 'open' : ''}>
        <BrandMark brand={brand} />
        <button className="menu-button" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>Menu</button>
        <nav>{menu.map((m, i) => <Fragment key={m.to}>{m.group !== menu[i - 1]?.group && <p className="nav-group">{m.group}</p>}<NavLink to={m.to === '/' ? base : base + m.to} end className={`c${i % 6}`}><Icon name={m.to} />{m.label}{m.to === '/chats' && waiting > 0 && <span className="count" aria-label={`${waiting} জনের মানুষ দরকার`}>{waiting.toLocaleString('bn-BD')}</span>}</NavLink></Fragment>)}</nav>
        <div className="spacer" />
        <button className="theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <div className="who"><strong>{me.name}</strong><span>{ROLE_EN[me.role]}</span><button onClick={logout}>Log out</button></div>
      </aside>
      <main>
        <Routes>
          {page('/', <Home me={me} />)}
          {page('/chats', <ChatsPage me={me} />)}
          {page('/leads', <LeadsPage me={me} />)}
          {page('/report', <ReportPage me={me} />)}
          {page('/posts', <PostsPage me={me} />)}
          {page('/test', <TestPage me={me} />)}
          {page('/knowledge', <KnowledgePage />)}
          {page('/team', <TeamPage me={me} />)}
          {page('/business', <BusinessPage refreshBrand={refresh} />)}
          {page('/notifications', <NotificationsPage />)}
          {page('/channels', <ChannelsPage />)}
          {page('/connections', <ConnectionsPage />)}
          {page('/audit', <AuditPage />)}
          {page('/account', <AccountPage />)}
          <Route path="*" element={<Navigate to={instead} replace />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><App /></BrowserRouter>);
