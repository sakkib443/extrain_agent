import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_HOME, api, formatTime, ROLE_NAME, type Me, type Member, type Role } from './api.ts';
import { Orb } from './orb.tsx';
import { Field, Form, Loading, Page, useLoad } from './ui.tsx';

export function Home({ me }: { me: Me }) {
  return me.role === 'employee'
    ? <Page title={`স্বাগতম, ${me.name}`} intro="আপনার অ্যাকাউন্ট তৈরি। আপনাকে দেওয়া চ্যাট ও কল লিস্ট এখানে আসবে, সেগুলো এখনো বানানো হয়নি।"><></></Page>
    : <Checklist me={me} />;
}

export interface Status {
  knowledge: boolean; team: boolean; ai: boolean; demo: boolean; demoAllowed: boolean; demoChats: number; facebook: boolean; autoReply: boolean; pageName: string;
  aiCalls: number; costTaka: number; averageTaka: number;
}
const taka = (n: number) => `${n.toLocaleString('bn-BD', { maximumFractionDigits: 2 })} টাকা`;

function Checklist({ me }: { me: Me }) {
  const { data, error, reload } = useLoad<Status>('/status');
  const { data: waiting } = useLoad<{ human: number; complaint: number }>('/attention');
  const [switchError, setSwitchError] = useState('');
  if (!data) return <Loading error={error} retry={reload} />;
  const toggle = async () => {
    setSwitchError('');
    try {
      await api('PUT', '/auto-reply', { on: !data.autoReply });
    } catch (err) {
      setSwitchError((err as Error).message);
    }
    await reload();
  };
  const items = [
    { done: data.knowledge, title: 'AI-কে ব্যবসার তথ্য দিন', text: 'সার্ভিস ও দাম, সাধারণ প্রশ্নের উত্তর, AI কী বলবে না', to: '/knowledge' },
    { done: data.ai, title: 'AI অ্যাকাউন্ট যুক্ত করুন', text: data.demo ? 'এখন ডেমো মোড চলছে, আসল AI-এর জন্য OpenRouter-এর key লাগবে' : 'OpenRouter-এর key', to: '/connections', superOnly: true },
    { done: data.aiCalls > 0, title: 'AI পরীক্ষা করুন', text: 'কাস্টমার সেজে প্রশ্ন করে দেখুন', to: '/test' },
    { done: data.facebook, title: 'Facebook Page যুক্ত করুন', text: data.pageName || 'App ও Page-এর তথ্য', to: '/connections', superOnly: true },
    { done: data.team, title: 'টিমের কাউকে যোগ করুন', text: 'প্রত্যেকের আলাদা লগইন', to: '/team', superOnly: true },
  ].filter((i) => !i.superOnly || me.role === 'superadmin');
  const left = items.filter((i) => !i.done).length;
  return (
    <Page title={`স্বাগতম, ${me.name}`}>
      <section className={data.autoReply ? 'power on' : 'power'}>
        <div className="power-orb"><Orb awake={data.autoReply} /></div>
        <div>
          <h2 id="power-title">অটো-রিপ্লাই {data.autoReply ? 'চালু আছে' : 'বন্ধ আছে'}</h2>
          <p>{data.autoReply ? `${data.pageName}-এ মেসেজ এলে AI উত্তর দিচ্ছে।` : 'এখন AI কোনো কাস্টমারকে উত্তর দেবে না।'}</p>
          {switchError && <p className="error" role="alert">{switchError}</p>}
        </div>
        <button className="toggle" role="switch" aria-checked={data.autoReply} aria-labelledby="power-title" onClick={toggle} />
      </section>
      <div className="stats">
        <Link to={`${ROLE_HOME[me.role]}/chats`}><strong>{(waiting?.human ?? 0).toLocaleString('bn-BD')}</strong><span>জনের মানুষ দরকার</span></Link>
        <Link to={`${ROLE_HOME[me.role]}/chats`}><strong>{(waiting?.complaint ?? 0).toLocaleString('bn-BD')}</strong><span>অভিযোগ বাকি</span></Link>
        <div><strong>{taka(data.costTaka)}</strong><span>AI-এর খরচ, ৩০ দিনে</span></div>
        <div><strong>{data.aiCalls ? taka(data.averageTaka) : 'এখনো নেই'}</strong><span>প্রতি উত্তরে গড়ে</span></div>
      </div>
      <h2>{left ? `চালু করতে আর ${left.toLocaleString('bn-BD')}টা কাজ বাকি` : 'সব গোছানো আছে'}</h2>
      <ol className="checklist">
        {items.map((i, n) => (
          <li key={i.title} className={i.done ? 'done' : ''}>
            <span className="step">{i.done ? <><span aria-hidden="true">✓</span><span className="sr">হয়েছে</span></> : (n + 1).toLocaleString('bn-BD')}</span>
            <div><strong>{i.title}</strong><span>{i.text}</span></div>
            <Link to={ROLE_HOME[me.role] + i.to} aria-label={`${i.title}: ${i.done ? 'দেখুন' : 'শুরু করুন'}`}>{i.done ? 'দেখুন' : 'শুরু করুন'}</Link>
          </li>
        ))}
      </ol>
    </Page>
  );
}

type Knowledge = Record<'about' | 'services' | 'faq' | 'never' | 'orderFields' | 'nudge' | 'style' | 'templates', string>;
interface Template { name: string; when: string; text: string }
const readTemplates = (json: string): Template[] => { try { return JSON.parse(json || '[]'); } catch { return []; } };

export function KnowledgePage() {
  const { data, setData, error, reload } = useLoad<Knowledge>('/settings/knowledge');
  const [templates, setTemplates] = useState<Template[] | null>(null);
  if (!data) return <Loading error={error} retry={reload} />;
  const list = templates ?? readTemplates(data.templates);
  const field = (key: keyof Knowledge) => ({ value: data[key], onChange: (v: string) => setData({ ...data, [key]: v }) });
  const change = (i: number, part: Partial<Template>) => setTemplates(list.map((t, n) => (n === i ? { ...t, ...part } : t)));
  return (
    <Page title="AI-এর তথ্য" intro="AI শুধু এখানকার তথ্য থেকে উত্তর দেবে। গুছিয়ে লেখার দরকার নেই, যেভাবে মুখে বলেন সেভাবেই লিখুন।">
      <Form button="সেভ করুন" onSubmit={async () => { await api('PUT', '/settings/knowledge', { ...data, templates: list }); return 'সেভ হয়েছে'; }}>
        <Field label="ব্যবসার পরিচয়" hint="কী করেন, কোথায়, কখন খোলা" rows={3} {...field('about')} />
        <Field label="সার্ভিস বা পণ্য, আর দাম" rows={8} placeholder={'ব্যবসার ওয়েবসাইট: ... টাকা থেকে\nঅনলাইন দোকান: ... টাকা থেকে'} {...field('services')} />
        <Field label="সাধারণ প্রশ্ন ও উত্তর" hint="কাস্টমাররা যে ১০-১৫টা প্রশ্ন বেশি করে" rows={12} placeholder={'প্রশ্ন: কত দিন লাগে?\nউত্তর: ...'} {...field('faq')} />
        <Field label="AI কী কখনো বলবে না" rows={4} placeholder="নিজে থেকে ডিসকাউন্ট দেবে না" {...field('never')} />
        <Field label="কাজের কথায় ফেরানোর প্রশ্ন" hint="সালাম, গল্পগুজব বা বাইরের প্রশ্নের পর AI এটা জিজ্ঞেস করবে" placeholder="স্যার, আপনার কী ধরনের ওয়েবসাইট লাগবে?" {...field('nudge')} />
        <Field label="কথা বলার ধরন (নমুনা চ্যাট)" hint="আপনার নিজের আসল কয়েকটা চ্যাট দিন। AI এই ধরনে কথা বলবে। কাস্টমারের নাম আর নম্বর বাদ দিন" rows={10} placeholder={'কাস্টমার: একটা ওয়েবসাইট লাগবে\nআমরা: ওকে স্যার, কী ধরনের ব্যবসা আপনার?'} {...field('style')} />
        <Field label="অর্ডারের সময় কী কী তথ্য নেবে" rows={3} placeholder="নাম, ফোন, ঠিকানা" {...field('orderFields')} />
        <fieldset className="templates">
          <legend>মেসেজ টেমপ্লেট</legend>
          <p className="hint">লম্বা মেসেজ, যেমন লিংকের তালিকা বা পেমেন্টের নম্বর। AI প্রতিবার পুরোটা পড়ে না, শুধু নাম আর কখন পাঠাবে দেখে। দরকার হলে সিস্টেম মেসেজটা হুবহু পাঠায়। এতে খরচ কমে আর লেখা ভুল হয় না।</p>
          {list.map((t, i) => (
            <div className="template" key={i}>
              <div className="template-head">
                <Field label="নাম" required value={t.name} onChange={(v) => change(i, { name: v })} />
                <button type="button" onClick={() => setTemplates(list.filter((_, n) => n !== i))} aria-label={`${t.name || 'টেমপ্লেট'} মুছুন`}>মুছুন</button>
              </div>
              <Field label="কখন পাঠাবে" placeholder="যেমন: কাস্টমার পেমেন্ট করতে চাইলে" value={t.when} onChange={(v) => change(i, { when: v })} />
              <Field label="মেসেজ" required rows={6} value={t.text} onChange={(v) => change(i, { text: v })} />
            </div>
          ))}
          <button type="button" onClick={() => setTemplates([...list, { name: '', when: '', text: '' }])}>টেমপ্লেট যোগ করুন</button>
        </fieldset>
      </Form>
    </Page>
  );
}

export function TeamPage({ me }: { me: Me }) {
  const { data, error, reload } = useLoad<Member[]>('/users');
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  if (!data) return <Loading error={error} retry={reload} />;
  const close = () => { setEditing(null); void reload(); };
  return (
    <Page title="টিম" intro="প্রত্যেকের আলাদা লগইন দিন, তাহলে কে কী করেছে দেখা যাবে।">
      {editing
        ? <MemberForm key={editing === 'new' ? 'new' : editing.id} member={editing === 'new' ? null : editing} isMe={editing !== 'new' && editing.id === me.id} close={close} />
        : <button className="primary" onClick={() => setEditing('new')}>নতুন ইউজার</button>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>নাম</th><th>ইউজারনেম</th><th>রোল</th><th>শেষ লগইন</th><th>অবস্থা</th><th><span className="sr">বদলান</span></th></tr></thead>
          <tbody>
            {data.map((u) => (
              <tr key={u.id}>
                <td>{u.name}{u.id === me.id && ' (আপনি)'}</td>
                <td>{u.username}</td>
                <td>{ROLE_NAME[u.role]}</td>
                <td>{u.lastLoginAt ? formatTime(u.lastLoginAt) : 'এখনো করেননি'}</td>
                <td><span className={u.active ? 'tag on' : 'tag'}>{u.active ? 'চালু' : 'বন্ধ'}</span></td>
                <td><button onClick={() => setEditing(u)} aria-label={`${u.name}: বদলান`}>বদলান</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Page>
  );
}

const ROLE_HELP: Record<Role, string> = {
  superadmin: 'সব দেখবে ও বদলাবে, key ও ইউজারসহ',
  admin: 'AI-এর তথ্য বদলাতে পারবে। key, টিম ও হিস্ট্রি দেখবে না',
  employee: 'শুধু নিজের কাজ দেখবে',
};

function MemberForm({ member, isMe, close }: { member: Member | null; isMe: boolean; close: () => void }) {
  const [name, setName] = useState(member?.name ?? '');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<Role>(member?.role ?? 'employee');
  const [active, setActive] = useState(member?.active ?? true);
  const [password, setPassword] = useState('');
  const save = async () => {
    if (member) {
      await api('PATCH', `/users/${member.id}`, { name, ...(isMe ? {} : { role, active, ...(password ? { password } : {}) }) });
    } else {
      await api('POST', '/users', { name, username, role, password });
    }
    close();
  };
  return (
    <section className="panel">
      <h2>{member ? `${member.name}-এর তথ্য` : 'নতুন ইউজার'}</h2>
      <Form button={member ? 'সেভ করুন' : 'যোগ করুন'} onSubmit={save} extra={<button type="button" onClick={close}>বাতিল</button>}>
        <Field label="নাম" required value={name} onChange={setName} />
        {!member && <Field label="ইমেইল বা ইউজারনেম" hint="এটা দিয়ে লগইন করবেন" required value={username} onChange={setUsername} />}
        {!isMe && (
          <>
            <fieldset>
              <legend>রোল</legend>
              {(Object.keys(ROLE_NAME) as Role[]).map((r) => (
                <label key={r} className="choice">
                  <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
                  <span><strong>{ROLE_NAME[r]}</strong><small>{ROLE_HELP[r]}</small></span>
                </label>
              ))}
            </fieldset>
            <Field label={member ? 'নতুন অস্থায়ী পাসওয়ার্ড (না বদলালে খালি রাখুন)' : 'অস্থায়ী পাসওয়ার্ড'}
              hint="কমপক্ষে ১০ অক্ষর। প্রথম লগইনে উনি নিজের পাসওয়ার্ড দেবেন।"
              type="password" autoComplete="new-password" required={!member} value={password} onChange={setPassword} />
            {member && (
              <label className="choice">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span><strong>অ্যাকাউন্ট চালু</strong><small>বন্ধ করলে সাথে সাথে লগআউট হয়ে যাবে</small></span>
              </label>
            )}
          </>
        )}
      </Form>
    </section>
  );
}

type Business = Record<'businessName' | 'logo' | 'color' | 'phone' | 'address', string>;
export function BusinessPage({ refreshBrand }: { refreshBrand: () => Promise<void> }) {
  const { data, setData, error, reload } = useLoad<Business>('/settings/business');
  const [logoError, setLogoError] = useState('');
  if (!data) return <Loading error={error} retry={reload} />;
  const field = (key: keyof Business) => ({ value: data[key], onChange: (v: string) => setData({ ...data, [key]: v }) });
  const pickLogo = (file?: File) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setLogoError('PNG, JPG বা WebP ছবি দিন');
    if (file.size > 300 * 1024) return setLogoError('লোগো ৩০০ KB-এর কম হতে হবে');
    setLogoError('');
    const reader = new FileReader();
    reader.onload = () => setData((d) => d && { ...d, logo: String(reader.result) });
    reader.readAsDataURL(file);
  };
  return (
    <Page title="ব্যবসার তথ্য" intro="এই নাম, লোগো ও রং লগইন পেজ আর পুরো সিস্টেমে দেখাবে।">
      <Form button="সেভ করুন" onSubmit={async () => { await api('PUT', '/settings/business', data); await refreshBrand(); return 'সেভ হয়েছে'; }}>
        <Field label="ব্যবসার নাম" required {...field('businessName')} />
        <div className="field">
          <label htmlFor="logo">লোগো</label>
          <div className="logo-row">
            {data.logo && <img src={data.logo} alt="এখনকার লোগো" />}
            <input id="logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => pickLogo(e.target.files?.[0])} />
            {data.logo && <button type="button" onClick={() => setData({ ...data, logo: '' })}>লোগো সরান</button>}
          </div>
          {logoError && <p className="error" role="alert">{logoError}</p>}
        </div>
        <Field label="রং" type="color" {...field('color')} />
        <Field label="ফোন" {...field('phone')} />
        <Field label="ঠিকানা" rows={2} {...field('address')} />
      </Form>
    </Page>
  );
}

type SecretKey = 'aiKey' | 'metaAppSecret' | 'metaPageToken';
const MODEL_NAME: Record<string, string> = {
  'google/gemini-3.5-flash-lite': 'সাশ্রয়ী (Gemini 3.5 Flash Lite)',
  'google/gemini-3.8-flash': 'বেশি বুদ্ধিমান, খরচও বেশি (Gemini 3.8 Flash)',
  'google/gemini-2.5-flash-lite': 'সবচেয়ে কম খরচ, উত্তর একটু কম গোছানো (Gemini 2.5 Flash Lite)',
  demo: 'ডেমো মোড: key ছাড়া, শুধু এই কম্পিউটারে দেখার জন্য',
};
interface Connections {
  metaAppId: string; metaPageId: string; aiModel: string; usdRate: string; models: string[]; verifyToken: string; pageName: string;
  saved: Record<SecretKey, boolean>;
}
interface AiAccount { leftUsd: number | null; rate: number; expiresAt: number | null }
/** Shows that the key is there, and on request whether it works and how much money is left. */
function AiAccountBox({ saved }: { saved: boolean }) {
  const [info, setInfo] = useState<AiAccount | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  if (!saved) return <div className="ai-account off"><strong>○ OpenRouter যুক্ত নেই</strong><p>নিচের ঘরে key বসিয়ে সেভ করুন।</p></div>;
  const check = async () => {
    setBusy(true);
    setProblem('');
    try { setInfo(await api<AiAccount>('GET', '/settings/ai-account')); } catch (err) { setInfo(null); setProblem((err as Error).message); } finally { setBusy(false); }
  };
  const n = (v: number, digits: number) => v.toLocaleString('bn-BD', { maximumFractionDigits: digits });
  const days = info?.expiresAt ? Math.ceil((info.expiresAt - Date.now()) / 86_400_000) : null;
  return (
    <div className="ai-account">
      <div className="line"><strong>● OpenRouter-এর key সেভ করা আছে</strong><button type="button" onClick={check} disabled={busy}>{busy ? 'দেখছি…' : 'কাজ করছে কি না ও কত টাকা বাকি দেখুন'}</button></div>
      {info && <p role="status">key ঠিকমতো কাজ করছে। {info.leftUsd === null ? 'বাকি টাকা OpenRouter-এর সাইটে দেখুন।' : <>খরচ করা যাবে <b>${n(info.leftUsd, 2)}</b>, প্রায় <b>{n(info.leftUsd * info.rate, 0)} টাকা</b>।</>}</p>}
      {days !== null && <p className={days <= 30 ? 'alert' : ''}>এই key-এর মেয়াদ {new Date(info!.expiresAt!).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' })} পর্যন্ত। তার আগে নতুন key বসাবেন, না হলে AI উত্তর দেওয়া বন্ধ করবে।</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      <p className="muted small">রিচার্জ করতে: <a href="https://openrouter.ai/settings/credits" target="_blank" rel="noreferrer">openrouter.ai</a></p>
    </div>
  );
}
export function ConnectionsPage() {
  const { data, setData, error, reload } = useLoad<Connections>('/settings/connections');
  const [secrets, setSecrets] = useState<Partial<Record<SecretKey, string>>>({});
  if (!data) return <Loading error={error} retry={reload} />;
  const secret = (key: SecretKey, label: string) => {
    const removing = secrets[key] === '' && data.saved[key];
    return (
      <div className="secret">
        <Field label={label} type="password" autoComplete="new-password" value={secrets[key] ?? ''}
          hint={removing ? 'সেভ করলে মুছে যাবে।' : data.saved[key] ? 'সেভ করা আছে। বদলাতে চাইলে নতুনটা দিন।' : 'এখনো দেওয়া হয়নি।'}
          onChange={(v) => setSecrets(v ? { ...secrets, [key]: v } : { ...secrets, [key]: undefined })} />
        {data.saved[key] && (
          <button type="button" onClick={() => setSecrets({ ...secrets, [key]: removing ? undefined : '' })}>
            {removing ? 'রেখে দিন' : 'মুছে দিন'}
          </button>
        )}
      </div>
    );
  };
  return (
    <Page title="সংযোগ" intro="key ও টোকেন এনক্রিপ্ট করে রাখা হয়, সেভ করার পর আর দেখা যায় না।">
      <Form button="সেভ করুন" onSubmit={async () => {
        await api('PUT', '/settings/connections', { metaAppId: data.metaAppId, metaPageId: data.metaPageId, aiModel: data.aiModel, usdRate: data.usdRate, ...secrets });
        setSecrets({});
        await reload();
        return 'সেভ হয়েছে';
      }}>
        <h2>AI</h2>
        <AiAccountBox saved={data.saved.aiKey} />
        {secret('aiKey', 'OpenRouter API key')}
        <div className="field">
          <label htmlFor="model">AI মডেল</label>
          <select id="model" value={data.aiModel} onChange={(e) => setData({ ...data, aiModel: e.target.value })}>
            {data.models.map((m) => <option key={m} value={m}>{MODEL_NAME[m] ?? m}</option>)}
          </select>
        </div>
        <Field label="১ ডলার = কত টাকা" hint="শুধু খরচ টাকায় দেখানোর জন্য, ইংরেজি সংখ্যায়" value={data.usdRate} onChange={(v) => setData({ ...data, usdRate: v })} />
        <h2>Facebook</h2>
        <Field label="Meta App ID" value={data.metaAppId} onChange={(v) => setData({ ...data, metaAppId: v })} />
        {secret('metaAppSecret', 'Meta App Secret')}
        <Field label="Page ID" value={data.metaPageId} onChange={(v) => setData({ ...data, metaPageId: v })} />
        {secret('metaPageToken', 'Page Access Token')}
      </Form>
      <section className="panel connect">
        <h2>Page যুক্ত করা</h2>
        <p className="muted">Meta App-এর Webhook সেটিংসে এই দুইটা বসান। ঠিকানাটা https দিয়ে শুরু হতে হবে, তাই এটা সার্ভারে বসানোর পর করবেন।</p>
        <Copy label="Callback URL" value={`${location.origin}/webhook/facebook`} />
        <Copy label="Verify Token" value={data.verifyToken} />
        <Form button={data.pageName ? 'আবার যুক্ত করুন' : 'Page যুক্ত করুন'} onSubmit={async () => {
          const { name } = await api<{ name: string }>('POST', '/settings/connections/facebook');
          await reload();
          return `${name} যুক্ত হয়েছে`;
        }}>
          <p className="field">{data.pageName ? <>এখন যুক্ত আছে: <strong>{data.pageName}</strong></> : 'উপরের তথ্য সেভ করার পর নিচের বাটন চাপুন।'}</p>
        </Form>
      </section>
    </Page>
  );
}

interface Notifications {
  token: boolean; bot: string; chatId: string; chatTitle: string; error: { at: number; message: string } | null;
  notifyHuman: boolean; notifyComplaint: boolean; notifyReply: boolean;
}
const EVENTS: { key: 'notifyHuman' | 'notifyComplaint' | 'notifyReply'; label: string; hint: string }[] = [
  { key: 'notifyHuman', label: '🙋 মানুষ দরকার', hint: 'AI উত্তর জানে না, কাস্টমার মানুষ চান, দাম কমাতে চান, অর্ডার দিতে চান, বা কোনো সমস্যা হয়েছে' },
  { key: 'notifyComplaint', label: '⚠️ নতুন অভিযোগ', hint: 'কাস্টমার অখুশি বা কোনো সমস্যার কথা বলছেন' },
  { key: 'notifyReply', label: '🤖 AI-এর প্রতিটা উত্তর', hint: 'কাস্টমার কী লিখলেন আর AI কী বলল। মেসেজ বেশি এলে এটা বন্ধ রাখতে পারেন' },
];

export function NotificationsPage() {
  const { data, setData, error, reload } = useLoad<Notifications>('/settings/notifications');
  const [token, setToken] = useState('');
  const [chats, setChats] = useState<{ id: string; title: string }[] | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (!data) return <Loading error={error} retry={reload} />;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem('');
    setNote('');
    try { await work(); } catch (err) { setProblem((err as Error).message); } finally { setBusy(false); }
  };
  const find = () => run(async () => setChats(await api<{ id: string; title: string }[]>('POST', '/settings/notifications/find')));
  const choose = (c: { id: string; title: string }) => run(async () => {
    setData(await api<Notifications>('POST', '/settings/notifications/chat', { ...c, appUrl: location.origin }));
    setChats(null);
    setNote(`${c.title} গ্রুপে পরীক্ষার মেসেজ গেছে`);
  });
  return (
    <Page title="নোটিফিকেশন" intro="কাস্টমারের জন্য মানুষ দরকার হলে টিমের Telegram গ্রুপে সাথে সাথে মেসেজ যাবে। গ্রুপে যারা থাকবেন, সবাই ২৪ ঘণ্টা পাবেন।">
      <section className="panel howto">
        <h2>১. Telegram বট বানান</h2>
        <ol>
          <li>Telegram-এ <strong>@BotFather</strong> খুঁজে খুলুন, <code>/newbot</code> লিখুন।</li>
          <li>বটের একটা নাম দিন, তারপর ইউজারনেম দিন যেটা <code>bot</code> দিয়ে শেষ হয় (যেমন <code>extrain_alert_bot</code>)।</li>
          <li>BotFather একটা টোকেন দেবে। পুরোটা কপি করে নিচে বসান। টোকেনটা কাউকে দেবেন না।</li>
        </ol>
      </section>
      <Form button="সেভ করুন" onSubmit={async () => {
        setData(await api<Notifications>('PUT', '/settings/notifications', {
          ...(token ? { telegramToken: token } : {}), notifyHuman: data.notifyHuman, notifyComplaint: data.notifyComplaint, notifyReply: data.notifyReply,
        }));
        setToken('');
        return 'সেভ হয়েছে';
      }}>
        <Field label="বটের টোকেন" type="password" autoComplete="new-password" value={token} onChange={setToken}
          hint={data.token ? `সেভ করা আছে${data.bot ? ` (@${data.bot})` : ''}। বদলাতে চাইলে নতুনটা দিন।` : 'এখনো দেওয়া হয়নি।'} />
        <fieldset className="events">
          <legend>কখন মেসেজ যাবে</legend>
          {EVENTS.map((ev) => (
            <label key={ev.key} className="check">
              <input type="checkbox" checked={data[ev.key]} onChange={(e) => setData({ ...data, [ev.key]: e.target.checked })} />
              <span><strong>{ev.label}</strong><small>{ev.hint}</small></span>
            </label>
          ))}
        </fieldset>
      </Form>
      <section className="panel howto">
        <h2>২. টিমের গ্রুপ বেছে নিন</h2>
        {!data.token ? <p className="muted">আগে উপরে বটের টোকেন সেভ করুন।</p> : (
          <>
            <ol>
              <li>Telegram-এ টিমের সবাইকে নিয়ে একটা গ্রুপ খুলুন (আগে থেকে থাকলে সেটাই হবে)।</li>
              <li>গ্রুপে বটটাকে যোগ করুন{data.bot && <> (<strong>@{data.bot}</strong>)</>}, তারপর গ্রুপে <code>/start</code> লিখুন।</li>
              <li>নিচের বাটন চাপুন।</li>
            </ol>
            <p>{data.chatId ? <>এখন মেসেজ যাচ্ছে: <strong>{data.chatTitle}</strong></> : <span className="muted">এখনো কোনো গ্রুপ বাছা হয়নি, তাই মেসেজ যাচ্ছে না।</span>}</p>
            <div className="actions">
              <button type="button" className={data.chatId ? '' : 'primary'} disabled={busy} onClick={find}>{data.chatId ? 'গ্রুপ বদলান' : 'গ্রুপ খুঁজুন'}</button>
              {data.chatId && <button type="button" disabled={busy} onClick={() => run(async () => { await api('POST', '/settings/notifications/test'); await reload(); setNote('পরীক্ষার মেসেজ গেছে, Telegram দেখুন'); })}>পরীক্ষার মেসেজ পাঠান</button>}
            </div>
            {chats && (chats.length ? (
              <ul className="chat-choices">
                {chats.map((c) => <li key={c.id}><span>{c.title}</span><button type="button" className="primary" disabled={busy} onClick={() => choose(c)}>এটা বেছে নিন</button></li>)}
              </ul>
            ) : <p className="muted">কোনো গ্রুপ পাওয়া যায়নি। বটকে গ্রুপে যোগ করে গ্রুপে <code>/start</code> লিখুন, তারপর আবার খুঁজুন।</p>)}
          </>
        )}
        {note && <p className="ok" role="status">{note}</p>}
        {problem && <p className="error" role="alert">{problem}</p>}
        {data.error && <p className="error" role="alert">শেষ মেসেজটা যায়নি ({formatTime(data.error.at)}): {data.error.message}</p>}
        <p className="hint">Telegram-এ কাস্টমারের নাম আর তাঁর শেষ মেসেজের অংশ যাবে, তাই গ্রুপে শুধু নিজের টিমকে রাখুন।</p>
      </section>
    </Page>
  );
}

export function Copy({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy">
      <div><strong>{label}</strong><code>{value}</code></div>
      <button type="button" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? 'কপি হয়েছে' : 'কপি'}</button>
    </div>
  );
}

interface AuditRow { id: number; at: number; userName: string; action: string; detail: string }
export function AuditPage() {
  const { data, setData, error, reload } = useLoad<AuditRow[]>('/audit');
  const [end, setEnd] = useState(false);
  const [moreError, setMoreError] = useState('');
  if (!data) return <Loading error={error} retry={reload} />;
  const more = async () => {
    try {
      const rows = await api<AuditRow[]>('GET', `/audit?before=${data.at(-1)!.id}`);
      setData([...data, ...rows]);
      setEnd(rows.length < 50);
      setMoreError('');
    } catch (err) {
      setMoreError((err as Error).message);
    }
  };
  return (
    <Page title="হিস্ট্রি" intro="কে কখন কী বদলেছে।">
      <div className="table-wrap">
        <table>
          <thead><tr><th>সময়</th><th>কে</th><th>কী করেছেন</th><th>বিস্তারিত</th></tr></thead>
          <tbody>{data.map((r) => <tr key={r.id}><td>{formatTime(r.at)}</td><td>{r.userName}</td><td>{r.action}</td><td>{r.detail}</td></tr>)}</tbody>
        </table>
      </div>
      {data.length >= 50 && !end && <button onClick={more}>আরও দেখুন</button>}
      {moreError && <p className="error" role="alert">{moreError}</p>}
    </Page>
  );
}

export function PasswordForm({ done }: { done: () => Promise<void> | void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  return (
    <Form button="পাসওয়ার্ড বদলান" onSubmit={async () => {
      if (next !== again) throw new Error('নতুন পাসওয়ার্ড দুইবার একরকম হয়নি');
      await api('POST', '/me/password', { current, next });
      setCurrent(''); setNext(''); setAgain('');
      await done();
      return 'পাসওয়ার্ড বদলেছে';
    }}>
      <Field label="এখনকার পাসওয়ার্ড" type="password" autoComplete="current-password" required value={current} onChange={setCurrent} />
      <Field label="নতুন পাসওয়ার্ড" hint="কমপক্ষে ১০ অক্ষর" type="password" autoComplete="new-password" required value={next} onChange={setNext} />
      <Field label="নতুন পাসওয়ার্ড আবার দিন" type="password" autoComplete="new-password" required value={again} onChange={setAgain} />
    </Form>
  );
}

export const AccountPage = () => (
  <Page title="আমার পাসওয়ার্ড" intro="বদলালে অন্য সব ডিভাইস থেকে লগআউট হয়ে যাবে।"><PasswordForm done={() => {}} /></Page>
);
