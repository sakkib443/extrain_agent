import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ROLE_HOME, api, formatTime } from './api.ts';
import { CHANNEL_NAME, ChannelIcon, type ChannelKey } from './channels.tsx';
import { Copy } from './pages.tsx';
import { Field, Form, Loading, Page, useLoad } from './ui.tsx';

interface ChannelState { key: ChannelKey; name: string; account: string; ai: boolean }
interface Settings {
  channels: ChannelState[];
  whatsappPhoneId: string; whatsappBusinessId: string; youtubeClientId: string; siteOrigins: string; siteGreeting: string;
  saved: { whatsappToken: boolean; youtubeClientSecret: boolean };
  verifyToken: string; youtubeError: { at: number; message: string } | null;
}
const WHAT: Record<ChannelKey, string> = {
  facebook: 'Page-এর মেসেঞ্জারে আসা মেসেজ',
  instagram: 'Instagram-এর ডিরেক্ট মেসেজ',
  whatsapp: 'বিজনেস নম্বরে আসা WhatsApp মেসেজ',
  website: 'আপনার ওয়েবসাইটের চ্যাট বক্স',
  youtube: 'ভিডিওর নিচের কমেন্ট (উত্তর সবাই দেখে)',
};

export function ChannelsPage() {
  const { data, setData, error, reload } = useLoad<Settings>('/settings/channels');
  const [params, setParams] = useSearchParams();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Google sends the owner back here with ?youtube=ok or a problem.
  useEffect(() => {
    const result = params.get('youtube');
    if (!result) return;
    setNote(result === 'ok' ? { ok: true, text: 'YouTube চ্যানেল যুক্ত হয়েছে। এখন থেকে নতুন কমেন্ট ইনবক্সে আসবে।' } : { ok: false, text: result });
    setParams({}, { replace: true });
  }, [params, setParams]);
  if (!data) return <Loading error={error} retry={reload} />;
  const state = Object.fromEntries(data.channels.map((c) => [c.key, c])) as Record<ChannelKey, ChannelState>;
  const update = (channels: ChannelState[]) => setData({ ...data, channels });
  const toggleAi = async (key: ChannelKey) => {
    const on = data.channels.filter((c) => (c.key === key ? !c.ai : c.ai)).map((c) => c.key);
    try { update((await api<{ channels: ChannelState[] }>('PUT', '/settings/channels', { aiOn: on })).channels); } catch (err) { setNote({ ok: false, text: (err as Error).message }); }
  };
  const disconnect = async (key: 'instagram' | 'whatsapp' | 'youtube') => {
    if (!confirm(`${CHANNEL_NAME[key]} বিচ্ছিন্ন করবেন? এরপর সেখান থেকে মেসেজ আসবে না। আগের চ্যাট থেকে যাবে।`)) return;
    try { update((await api<{ channels: ChannelState[] }>('POST', `/settings/channels/${key}/disconnect`)).channels); } catch (err) { setNote({ ok: false, text: (err as Error).message }); }
  };
  const connected = data.channels.filter((c) => c.account).length;

  return (
    <Page title="মাধ্যম (Channels)" intro="কাস্টমার যেখান থেকেই লিখুক, সব মেসেজ এক ইনবক্সে আসে। প্রতিটা চ্যাট, মেসেজ আর লিডে লেখা থাকে কোন মাধ্যম থেকে এসেছে, আর কোন বিজ্ঞাপন, পেজ বা ভিডিও দেখে এসেছে।">
      {note && <p className={note.ok ? 'ok banner' : 'error banner'} role="status">{note.text}</p>}
      <h2 className="ch-count">{connected.toLocaleString('bn-BD')}/৫টা মাধ্যম যুক্ত আছে</h2>
      <ul className="ch-grid">
        {data.channels.map((c) => (
          <li key={c.key} className={`panel ch-card ch-${c.key}${c.account ? ' on' : ''}`}>
            <div className="ch-head">
              <span className="ch-badge"><ChannelIcon channel={c.key} /></span>
              <div><h3>{c.name}</h3><p className="muted">{WHAT[c.key]}</p></div>
            </div>
            <p className={c.account ? 'ch-state ok' : 'ch-state'}>
              {c.account ? <><span aria-hidden="true">●</span> যুক্ত: <strong>{c.account}</strong></> : <><span aria-hidden="true">○</span> এখনো যুক্ত নেই</>}
            </p>
            <label className="check">
              <input type="checkbox" checked={c.ai} onChange={() => toggleAi(c.key)} />
              <span>এখানে AI উত্তর দেবে{!c.ai && ' (বন্ধ: সব মেসেজ টিমের কাছে যাবে)'}</span>
            </label>
            <a className="ch-jump" href={`#setup-${c.key}`}>{c.account ? 'সেটিং দেখুন' : 'যুক্ত করুন'}</a>
          </li>
        ))}
      </ul>
      <p className="muted small">উপরের "AI উত্তর দেবে" ছাড়াও হোম পেজের অটো-রিপ্লাই সুইচ চালু থাকতে হবে। সব ধাপ বাংলায় লেখা আছে প্রজেক্টের guides ফোল্ডারে (channels-setup.md)।</p>

      <section className="panel ch-setup" id="setup-facebook">
        <h2><ChannelIcon channel="facebook" /> Facebook</h2>
        <p>Facebook Page, App Secret আর টোকেন <Link to={`${ROLE_HOME.superadmin}/connections`}>সংযোগ</Link> পেজে দেওয়া হয়। Instagram আর WhatsApp-ও একই Meta App দিয়ে চলে।</p>
        <p className="muted">Meta App-এর Webhook-এ Page, Instagram আর WhatsApp, তিনটাতেই এই একই ঠিকানা বসান:</p>
        <Copy label="Callback URL" value={`${location.origin}/webhook/facebook`} />
        <Copy label="Verify Token" value={data.verifyToken} />
      </section>

      <section className="panel ch-setup" id="setup-instagram">
        <h2><ChannelIcon channel="instagram" /> Instagram</h2>
        <ol className="howto">
          <li>Instagram অ্যাপে অ্যাকাউন্টটা Professional (Business) করুন, তারপর সেটিংসে গিয়ে আপনার Facebook Page-এর সাথে যুক্ত করুন।</li>
          <li>Instagram অ্যাপে: সেটিংস → Messages → Connected tools → "Allow access to messages" চালু করুন।</li>
          <li>Meta App-এ Instagram যোগ করে Webhook-এ <code>messages</code> চালু করুন, তারপর নিচের বাটন চাপুন।</li>
        </ol>
        <Form button={state.instagram.account ? 'আবার খুঁজুন' : 'Instagram যুক্ত করুন'} extra={state.instagram.account ? <button type="button" onClick={() => disconnect('instagram')}>বিচ্ছিন্ন করুন</button> : undefined}
          onSubmit={async () => { update((await api<{ channels: ChannelState[] }>('POST', '/settings/channels/instagram')).channels); return 'Instagram যুক্ত হয়েছে'; }}>
          <p className="field muted">Facebook Page যুক্ত থাকলে Page-এর সাথে লাগানো Instagram অ্যাকাউন্ট নিজেই খুঁজে নেবে।</p>
        </Form>
      </section>

      <WhatsAppSetup data={data} account={state.whatsapp.account} update={update} reload={reload} disconnect={() => disconnect('whatsapp')} />
      <WebsiteSetup data={data} on={!!state.website.account} update={update} reload={reload} />
      <YouTubeSetup data={data} account={state.youtube.account} reload={reload} disconnect={() => disconnect('youtube')} />
    </Page>
  );
}

type SetupProps = { data: Settings; reload: () => Promise<void> };

function WhatsAppSetup({ data, account, update, reload, disconnect }: SetupProps & { account: string; update: (c: ChannelState[]) => void; disconnect: () => void }) {
  const [phoneId, setPhoneId] = useState(data.whatsappPhoneId);
  const [businessId, setBusinessId] = useState(data.whatsappBusinessId);
  const [token, setToken] = useState('');
  return (
    <section className="panel ch-setup" id="setup-whatsapp">
      <h2><ChannelIcon channel="whatsapp" /> WhatsApp</h2>
      <ol className="howto">
        <li>Meta App-এ WhatsApp যোগ করুন। একটা নম্বর লাগবে যেটা এখন সাধারণ WhatsApp-এ চালু নেই, অথবা পুরনোটা সরিয়ে আনতে হবে।</li>
        <li>WhatsApp → API Setup থেকে Phone number ID আর WhatsApp Business Account ID কপি করুন।</li>
        <li>Business Settings → System users থেকে স্থায়ী টোকেন বানান (whatsapp_business_messaging অনুমতিসহ)।</li>
        <li>Webhook-এ উপরের একই ঠিকানা দিয়ে <code>messages</code> চালু করুন।</li>
      </ol>
      <p className="muted small">কাস্টমার নিজে লিখলে ২৪ ঘণ্টার মধ্যে উত্তর দেওয়া এখন Meta-তে ফ্রি। ২৪ ঘণ্টা পার হলে আগে থেকে অনুমোদিত টেমপ্লেট ছাড়া মেসেজ যায় না, আর সেগুলোর খরচ আছে। ওই টেমপ্লেট এখনো এই সিস্টেমে নেই।</p>
      <Form button="সেভ করে যুক্ত করুন" extra={account ? <button type="button" onClick={disconnect}>বিচ্ছিন্ন করুন</button> : undefined} onSubmit={async () => {
        await api('PUT', '/settings/channels', { whatsappPhoneId: phoneId, whatsappBusinessId: businessId, ...(token ? { whatsappToken: token } : {}) });
        setToken('');
        try {
          update((await api<{ channels: ChannelState[] }>('POST', '/settings/channels/whatsapp')).channels);
        } finally { await reload(); }
        return 'WhatsApp যুক্ত হয়েছে';
      }}>
        <p className="field">{account ? <>এখন যুক্ত আছে: <strong>{account}</strong></> : 'এখনো যুক্ত নেই।'}</p>
        <Field label="Phone number ID" value={phoneId} onChange={setPhoneId} />
        <Field label="WhatsApp Business Account ID" hint="দিলে মেসেজ পাঠানোর অনুমতি নিজেই চালু করে নেবে" value={businessId} onChange={setBusinessId} />
        <Field label="স্থায়ী টোকেন" type="password" autoComplete="new-password" hint={data.saved.whatsappToken ? 'সেভ করা আছে। বদলাতে চাইলে নতুনটা দিন।' : 'এখনো দেওয়া হয়নি।'} value={token} onChange={setToken} />
      </Form>
    </section>
  );
}

function WebsiteSetup({ data, on, update, reload }: SetupProps & { on: boolean; update: (c: ChannelState[]) => void }) {
  const [origins, setOrigins] = useState(data.siteOrigins.split(' ').filter(Boolean).join('\n'));
  const [greeting, setGreeting] = useState(data.siteGreeting);
  const [enabled, setEnabled] = useState(on);
  const snippet = `<script src="${location.origin}/widget.js" async></script>`;
  return (
    <section className="panel ch-setup" id="setup-website">
      <h2><ChannelIcon channel="website" /> ওয়েবসাইটের চ্যাট বক্স</h2>
      <p>ওয়েবসাইটের ডান কোনায় একটা চ্যাট বাটন আসবে। ভিজিটর লিখলে AI উত্তর দেবে, দরকারে টিম ইনবক্স থেকে উত্তর দেবে। ভিজিটর কোন পেজ থেকে লিখেছেন সেটাও দেখা যাবে।</p>
      <Form button="সেভ করুন" onSubmit={async () => {
        update((await api<{ channels: ChannelState[] }>('PUT', '/settings/channels', { siteOn: enabled, siteOrigins: origins, siteGreeting: greeting })).channels);
        await reload();
        return 'সেভ হয়েছে';
      }}>
        <label className="check field"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /><span>চ্যাট বক্স চালু রাখুন</span></label>
        <Field label="কোন কোন ওয়েবসাইটে বসবে" rows={2} hint="প্রতি লাইনে একটা ঠিকানা, যেমন https://extrainweb.com। শুধু এই সাইটগুলো থেকেই চ্যাট চলবে" placeholder="https://extrainweb.com" value={origins} onChange={setOrigins} />
        <Field label="প্রথম মেসেজ" hint="চ্যাট খুললেই ভিজিটর এটা দেখবেন" value={greeting} onChange={setGreeting} />
      </Form>
      <p className="muted">ওয়েবসাইটের প্রতিটা পেজে <code>&lt;/body&gt;</code>-এর ঠিক আগে এই একটা লাইন বসান:</p>
      <Copy label="চ্যাট বক্সের কোড" value={snippet} />
      <p className="muted small">বসানোর আগে দেখে নিতে চাইলে: <a href="/widget-test" target="_blank" rel="noreferrer">পরীক্ষার পেজ খুলুন</a> (চ্যাট বক্স চালু থাকতে হবে)।</p>
    </section>
  );
}

function YouTubeSetup({ data, account, reload, disconnect }: SetupProps & { account: string; disconnect: () => void }) {
  const [clientId, setClientId] = useState(data.youtubeClientId);
  const [secret, setSecret] = useState('');
  return (
    <section className="panel ch-setup" id="setup-youtube">
      <h2><ChannelIcon channel="youtube" /> YouTube</h2>
      <p>চ্যানেলের ভিডিওতে নতুন কমেন্ট এলে ৫ মিনিটের মধ্যে ইনবক্সে আসবে, AI কমেন্টের নিচে উত্তর দেবে। YouTube-এ কোনো ইনবক্স মেসেজ নেই, তাই উত্তর সবাই দেখতে পায়। AI এখানে ফোন নম্বর চায় না, বরং ইনবক্সে বা WhatsApp-এ লিখতে বলে। যুক্ত করার আগের পুরনো কমেন্টে উত্তর দেবে না।</p>
      <ol className="howto">
        <li>console.cloud.google.com-এ একটা প্রজেক্ট খুলে "YouTube Data API v3" চালু করুন।</li>
        <li>OAuth consent screen পূরণ করে Credentials → OAuth client ID → Web application বানান।</li>
        <li>Authorized redirect URI-তে নিচের ঠিকানাটা বসান, তারপর Client ID আর Client Secret এখানে দিন।</li>
      </ol>
      <Copy label="Redirect URI" value={`${location.origin}/api/youtube/callback`} />
      <Form button="সেভ করুন" onSubmit={async () => {
        await api('PUT', '/settings/channels', { youtubeClientId: clientId, ...(secret ? { youtubeClientSecret: secret } : {}) });
        setSecret('');
        await reload();
        return 'সেভ হয়েছে। এবার "Google দিয়ে যুক্ত করুন" চাপুন';
      }}>
        <Field label="Client ID" placeholder="....apps.googleusercontent.com" value={clientId} onChange={setClientId} />
        <Field label="Client Secret" type="password" autoComplete="new-password" hint={data.saved.youtubeClientSecret ? 'সেভ করা আছে। বদলাতে চাইলে নতুনটা দিন।' : 'এখনো দেওয়া হয়নি।'} value={secret} onChange={setSecret} />
      </Form>
      <div className="actions">
        {data.youtubeClientId && data.saved.youtubeClientSecret
          ? <a className="button primary" href="/api/youtube/start">{account ? 'অন্য চ্যানেল যুক্ত করুন' : 'Google দিয়ে যুক্ত করুন'}</a>
          : <span className="muted">Client ID আর Secret সেভ করার পর যুক্ত করা যাবে।</span>}
        {account && <button type="button" onClick={disconnect}>বিচ্ছিন্ন করুন</button>}
        {account && <span>যুক্ত আছে: <strong>{account}</strong></span>}
      </div>
      {data.youtubeError && <p className="error">শেষ সমস্যা ({formatTime(data.youtubeError.at)}): {data.youtubeError.message}</p>}
    </section>
  );
}
