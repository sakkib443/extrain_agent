import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ROLE_HOME, api, formatTime, type Me } from './api.ts';
import { Orb, Typing } from './orb.tsx';
import type { Status } from './pages.tsx';
import { CHANNEL_NAME, CHANNELS, ChannelSelect, ChannelTag, type ChannelKey } from './channels.tsx';
import { Loading, Page, useLoad } from './ui.tsx';

interface Message {
  id: number; sender: 'customer' | 'ai' | 'human'; kind: string; text: string; mediaText: string | null;
  at: number; status: 'sending' | 'sent' | 'failed' | 'unknown'; note: string; userName?: string; costTaka?: number | null;
}
interface Chat {
  id: number; channel: ChannelKey; contact: string; origin: string; name: string; lastMessageAt: number; lastCustomerAt: number; needsHuman: number; reason: string;
  createdAt: number; paused: number; complaint: string | null; lastText: string; lastSender: Message['sender'] | null; unread: number; demo: number; leadId: number | null; costTaka?: number;
}
const DAY = 24 * 60 * 60 * 1000;
/** In the list: only the time for today, only the date for older chats, so the name has room. */
const listTime = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString()
  ? new Date(ms).toLocaleTimeString('bn-BD', { hour: 'numeric', minute: '2-digit' })
  : new Date(ms).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' }));
/** Under one taka it is shown in poisha: 0.11 taka = 11 poisha. */
const money = (taka: number) => (taka < 1
  ? `${(taka * 100).toLocaleString('bn-BD', { maximumFractionDigits: 1 })} পয়সা`
  : `${taka.toLocaleString('bn-BD', { maximumFractionDigits: 2 })} টাকা`);
const SENDER = { customer: 'কাস্টমার', ai: 'AI', human: 'টিম' };
const Avatar = ({ chat }: { chat: Chat }) => <span className={`avatar c${chat.id % 6}`} aria-hidden="true">{chat.name ? [...chat.name][0] : chat.id}</span>;
const chatName = (c: Chat) => c.name || c.contact || `কাস্টমার #${c.id}`;
/** Facebook, Instagram and WhatsApp let a business write only within 24 hours of the customer's last message. */
const WINDOWED: ChannelKey[] = ['facebook', 'instagram', 'whatsapp'];

function Thread({ messages, waiting, empty, channel = 'facebook' }: { messages: Message[]; waiting?: boolean; empty: string; channel?: ChannelKey }) {
  const box = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [last, waiting]);
  return (
    <div className="thread" ref={box} role="log" tabIndex={0} aria-label="মেসেজ">
      {!messages.length && !waiting && <div className="hello"><div className="hello-orb"><Orb /></div><p>{empty}</p></div>}
      {messages.map((m) => (
        <div key={m.id} className={m.sender === 'customer' ? 'bubble' : m.sender === 'human' ? 'bubble ours team' : 'bubble ours'}>
          {m.text}{m.mediaText && `\n${m.mediaText}`}
          <small>{SENDER[m.sender]}{m.userName ? ` (${m.userName})` : m.sender === 'human' ? ` (${CHANNEL_NAME[channel]} থেকে)` : ''}, {formatTime(m.at)}</small>
          {typeof m.costTaka === 'number' && <small className="cost">{m.costTaka > 0 ? `খরচ ${money(m.costTaka)}` : 'খরচ নেই, AI লাগেনি'}</small>}
          {m.status === 'failed' && <small className="alert">পাঠানো যায়নি</small>}
          {m.status === 'unknown' && <small className="alert">পৌঁছেছে কি না নিশ্চিত নয়</small>}
          {m.note && <span className="flag">টিমকে জানাবে: {m.note}</span>}
        </div>
      ))}
      {waiting && <div className="bubble ours"><Typing /></div>}
    </div>
  );
}

export function TestPage({ me }: { me: Me }) {
  const { data, setData, error, reload } = useLoad<Message[]>('/test-chat');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!data) return <Loading error={error} retry={reload} />;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setProblem('');
    setText('');
    setData([...data, { id: -1, sender: 'customer', kind: 'text', text: question, mediaText: null, at: Date.now(), status: 'sent', note: '' }]);
    try {
      setData(await api<Message[]>('POST', '/test-chat', { text: question }));
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    setProblem('');
    try { await api('DELETE', '/test-chat'); await reload(); } catch (err) { setProblem((err as Error).message); }
  };
  return (
    <Page title="AI পরীক্ষা" intro="কাস্টমার সেজে লিখুন। Facebook-এ কিছু যাবে না। আসল AI-তে প্রতি উত্তরে সামান্য খরচ হয়, ডেমো মোডে কিছুই না।">
      <div className="tester">
        <Thread messages={data} waiting={busy} empty="যেমন লিখুন: website banate koto taka lage?" />
        <form className="compose" onSubmit={send}>
          <input aria-label="কাস্টমারের মেসেজ" placeholder="কাস্টমারের মতো লিখুন" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={busy}>পাঠান</button>
        </form>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="below">
        <button onClick={clear} disabled={busy || !data.length}>নতুন করে শুরু</button>
      <p className="muted">উত্তর ভুল হলে <Link to={`${ROLE_HOME[me.role]}/knowledge`}>AI-এর তথ্য</Link> পেজে ঠিকটা লিখুন{me.role === 'superadmin' && <>, অথবা <Link to={`${ROLE_HOME[me.role]}/connections`}>সংযোগ</Link> পেজে অন্য মডেল বেছে দেখুন</>}।</p>
      </div>
    </Page>
  );
}

const FILTERS = [['all', 'সব'], ['unread', 'না-পড়া'], ['human', 'মানুষ দরকার'], ['complaint', 'অভিযোগ'], ['paused', 'AI থেমে আছে']] as const;

export function ChatsPage({ me }: { me: Me }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [channel, setChannel] = useState<ChannelKey | ''>('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  // ?open=12 opens that chat, e.g. from the lead sheet.
  const [params] = useSearchParams();
  const [openId, setOpenId] = useState<number | null>(Number(params.get('open')) || null);
  const { data, error, reload } = useLoad<Chat[]>(`/chats?filter=${filter}&q=${encodeURIComponent(search)}${channel ? `&channel=${channel}` : ''}`);
  const manages = me.role !== 'employee';
  const { data: status, reload: reloadStatus } = useLoad<Status | null>(manages ? '/status' : null);
  const [problem, setProblem] = useState('');
  const demo = async (method: 'POST' | 'DELETE') => {
    setProblem('');
    try { await api(method, '/demo-chats'); setOpenId(null); await Promise.all([reload(), reloadStatus()]); } catch (err) { setProblem((err as Error).message); }
  };
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    const timer = setInterval(reload, 8_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!data) return <Loading error={error} retry={reload} />;
  const nothing = search ? `"${search}" দিয়ে কিছু পাওয়া যায়নি।` : channel && filter === 'all' ? `${CHANNEL_NAME[channel]} থেকে এখনো কোনো মেসেজ আসেনি।` : filter === 'all' ? 'এখনো কোনো মেসেজ আসেনি। Channels পেজে মাধ্যম যুক্ত করে অটো-রিপ্লাই চালু করলে এখানে সব চ্যাট দেখা যাবে।' : 'এখানে এখন কিছু নেই।';
  return (
    <Page title="ইনবক্স" intro="Facebook, Instagram, WhatsApp, ওয়েবসাইট আর YouTube-এর সব মেসেজ এক জায়গায়। এখান থেকেই উত্তর দিন, উত্তর যাবে যেখান থেকে মেসেজ এসেছে সেখানে। আপনি লিখলে ওই চ্যাটে AI ১২ ঘণ্টা চুপ থাকবে।">
      <div className={openId === null ? 'inbox-top' : 'inbox-top chat-open'}>
      <div className="inbox-tools">
        <div className="search-row">
          <input type="search" className="search" aria-label="নাম, নম্বর বা মেসেজ দিয়ে খুঁজুন" placeholder="নাম, নম্বর বা মেসেজ দিয়ে খুঁজুন" maxLength={100} value={typed} onChange={(e) => setTyped(e.target.value)} />
          <ChannelSelect value={channel} onChange={setChannel} options={CHANNELS} />
        </div>
        <div className="filters">
          {FILTERS.map(([key, label]) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
      </div>
      {status?.demoAllowed && (
        <div className="demo-bar">
          <span className="muted">{status.demoChats ? `${status.demoChats.toLocaleString('bn-BD')}টা ডেমো চ্যাট আছে। এগুলো নকল কাস্টমার, উত্তর দিলেও কারও কাছে কিছু যায় না।` : 'Facebook ছাড়াই ইনবক্সটা দেখতে নকল কাস্টমারের চ্যাট যোগ করুন।'}</span>
          <button onClick={() => demo('POST')}>{status.demoChats ? 'ডেমো চ্যাট নতুন করে দিন' : 'ডেমো চ্যাট যোগ করুন'}</button>
          {!!status.demoChats && <button onClick={() => demo('DELETE')}>ডেমো চ্যাট মুছুন</button>}
        </div>
      )}
      </div>
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      {!data.length && openId === null
        ? <section className="panel"><p className="muted">{nothing}</p></section>
        : (
          <div className={openId === null ? 'inbox' : 'inbox open'}>
            <ul className="chat-list">
              {!data.length && <li className="muted none">{nothing}</li>}
              {data.map((c) => (
                <li key={c.id} className={c.unread ? 'unread' : undefined}>
                  <button aria-current={c.id === openId} onClick={() => setOpenId(c.id)}>
                    <Avatar chat={c} />
                    <span className="top"><strong><ChannelTag channel={c.channel} short /><span className="nm">{chatName(c)}</span>{!!c.unread && <span className="dot" aria-label="না-পড়া" />}</strong><time title={formatTime(c.lastMessageAt)}>{listTime(c.lastMessageAt)}</time></span>
                    <span className="last">{c.lastSender && c.lastSender !== 'customer' && `${SENDER[c.lastSender]}: `}{c.lastText}</span>
                    <Flags chat={c} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="chat-pane">
              {openId === null
                ? <p className="muted">পড়তে বা উত্তর দিতে বাম পাশ থেকে একটা চ্যাট বাছুন।</p>
                : <ChatView key={openId} id={openId} base={ROLE_HOME[me.role]} changed={reload} back={() => setOpenId(null)} />}
            </div>
          </div>
        )}
    </Page>
  );
}

function Flags({ chat }: { chat: Chat }) {
  return (
    <>
      {!!chat.demo && <span className="flag quiet">ডেমো</span>}
      {chat.complaint && <span className="flag bad">অভিযোগ: {chat.complaint}</span>}
      {!!chat.needsHuman && chat.reason !== chat.complaint && <span className="flag">মানুষ দরকার: {chat.reason}</span>}
      {!!chat.paused && <span className="flag quiet">AI থেমে আছে</span>}
    </>
  );
}

function ChatView({ id, base, back, changed }: { id: number; base: string; back: () => void; changed: () => void }) {
  const { data: messages, setData: setMessages, error, reload } = useLoad<Message[]>(`/chats/${id}/messages`);
  const { data: chat, reload: reloadChat } = useLoad<Chat>(`/chats/${id}`);
  const [problem, setProblem] = useState('');
  const refresh = useCallback(() => Promise.all([reload(), reloadChat()]), [reload, reloadChat]);
  useEffect(() => {
    const timer = setInterval(refresh, 5_000);
    return () => clearInterval(timer);
  }, [refresh]);
  // Opening a chat, or a new message in the open chat, counts as read.
  const unread = !!chat?.unread;
  useEffect(() => {
    if (unread) void api('POST', `/chats/${id}/read`).then(() => { void reloadChat(); changed(); }, () => {});
  }, [unread, id, reloadChat, changed]);
  if (!messages || !chat) return <Loading error={error} retry={refresh} />;
  const act = async (action: string) => {
    setProblem('');
    try { await api('POST', `/chats/${id}/action`, { action }); } catch (err) { setProblem((err as Error).message); }
    await refresh();
    changed();
  };
  const closed = !chat.demo && WINDOWED.includes(chat.channel) && chat.lastCustomerAt < Date.now() - DAY;
  return (
    <>
      <div className="pane-head">
        <button className="back" onClick={back}>সব চ্যাট</button>
        <Avatar chat={chat} />
        <div className="chat-who">
          <h2>{chatName(chat)}</h2>
          <p className="source"><ChannelTag channel={chat.channel} />{chat.contact && chat.contact !== chat.name && <span>{chat.contact}</span>}{chat.origin && <span>{chat.origin}</span>}<span>প্রথম মেসেজ {formatTime(chat.createdAt)}</span>{!!chat.costTaka && <span>এই চ্যাটে AI-এর মোট খরচ {money(chat.costTaka)}</span>}</p>
        </div>
        {chat.complaint && <button className="primary" onClick={() => act('resolve')}>অভিযোগ সমাধান হয়েছে</button>}
        {!!chat.needsHuman && !chat.complaint && <button className="primary" onClick={() => act('handled')}>দেখা হয়েছে</button>}
        {chat.leadId ? <Link className="button" to={`${base}/leads`}>লিড শিটে আছে</Link> : <button onClick={async () => {
          setProblem('');
          try { await api('POST', '/leads', { chatId: id }); await reloadChat(); } catch (err) { setProblem((err as Error).message); }
        }}>লিড শিটে তুলুন</button>}
        {!chat.complaint && <button title={chat.paused ? 'পরের মেসেজ থেকে AI উত্তর দেবে' : undefined} onClick={() => act(chat.paused ? 'resume' : 'pause')}>{chat.paused ? 'AI আবার চালু করুন' : 'AI থামান'}</button>}
        {(chat.complaint || !!chat.needsHuman || !!chat.paused || !!chat.demo) && <div className="flags"><Flags chat={chat} /></div>}
        {problem && <p className="error" role="alert">{problem}</p>}
      </div>
      <Thread messages={messages} empty="" channel={chat.channel} />
      {chat.channel === 'youtube' && !closed && <p className="closed muted">এটা YouTube কমেন্ট। আপনার উত্তর ভিডিওর নিচে সবাই দেখতে পাবে, তাই ফোন নম্বর বা ঠিকানা এখানে লিখবেন না।</p>}
      {closed
        ? <p className="closed muted">কাস্টমারের শেষ মেসেজের পর ২৪ ঘণ্টা পার হয়ে গেছে, তাই {CHANNEL_NAME[chat.channel]} এখন মেসেজ পাঠাতে দেয় না। কাস্টমার আবার লিখলে উত্তর দিতে পারবেন।</p>
        : <Composer id={id} sent={(list) => { setMessages(list); void reloadChat(); changed(); }} />}
    </>
  );
}

interface Template { name: string; text: string }

function Composer({ id, sent }: { id: number; sent: (messages: Message[]) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [picking, setPicking] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setProblem('');
    try {
      sent(await api<Message[]>('POST', `/chats/${id}/reply`, { text: message }));
      setText('');
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  };
  const openTemplates = async () => {
    setPicking(!picking);
    if (!templates) {
      try { setTemplates(await api<Template[]>('GET', '/templates')); } catch (err) { setProblem((err as Error).message); }
    }
  };
  const use = (t: Template) => {
    setText((now) => (now.trim() ? `${now.trimEnd()}\n\n${t.text}` : t.text));
    setPicking(false);
    box.current?.focus();
  };
  return (
    <form className="composer" onSubmit={send}>
      {picking && (
        <div className="template-pick" role="listbox" aria-label="টেমপ্লেট">
          {!templates ? <p className="muted">লোড হচ্ছে...</p> : !templates.length ? <p className="muted">কোনো টেমপ্লেট নেই। "AI-এর তথ্য" পেজে যোগ করা যায়।</p>
            : templates.map((t) => <button type="button" role="option" aria-selected={false} key={t.name} onClick={() => use(t)}><strong>{t.name}</strong><span>{t.text}</span></button>)}
        </div>
      )}
      <div className="compose-row">
        <button type="button" onClick={openTemplates} aria-expanded={picking}>টেমপ্লেট</button>
        <textarea ref={box} rows={2} aria-label="উত্তর লিখুন" placeholder="উত্তর লিখুন... (Enter চাপলে যাবে, নতুন লাইনের জন্য Shift+Enter)" maxLength={5000} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <button className="primary" disabled={busy || !text.trim()}>{busy ? 'যাচ্ছে...' : 'পাঠান'}</button>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </form>
  );
}
