import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, formatTime, ROLE_HOME, type Me } from './api.ts';
import { ChannelIcon } from './channels.tsx';
import { Field, Loading, Page, useLoad } from './ui.tsx';

type PostChannel = 'facebook' | 'instagram' | 'youtube';
const PLACES: PostChannel[] = ['facebook', 'instagram', 'youtube'];
const NAME: Record<PostChannel, string> = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube' };

interface Target {
  channel: PostChannel; status: string; url: string; error: string; publishedAt: number | null;
  views: number | null; likes: number | null; comments: number | null; shares: number | null; statsAt: number | null;
}
interface Post {
  id: number; createdAt: number; userName: string; text: string; link: string; title: string; privacy: string;
  publishAt: number; status: string; media: { url: string; kind: string } | null; targets: Target[];
}
interface Totals { channel: PostChannel; posts: number; views: number; likes: number; comments: number; shares: number }
interface Data { accounts: Record<PostChannel, string>; summary: { channels: Totals[]; waiting: number }; posts: Post[] }
interface Media { id: string; kind: 'image' | 'video'; mime: string; size: number; name: string }
interface Comment { author: string; text: string; at: number }

const n = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString('bn-BD'));
const STATUS: Record<string, [string, string]> = {
  scheduled: ['সময়ের অপেক্ষায়', 'wait'], publishing: ['পোস্ট হচ্ছে', 'wait'], done: ['প্রকাশিত', 'ok'], partial: ['কিছু জায়গায় হয়নি', 'warn'], failed: ['হয়নি', 'bad'],
  waiting: ['অপেক্ষায়', 'wait'], working: ['পোস্ট হচ্ছে', 'wait'],
};
const FILTERS = [['all', 'সব'], ['scheduled', 'সময়ের অপেক্ষায়'], ['done', 'প্রকাশিত'], ['failed', 'সমস্যা']] as const;
type Filter = (typeof FILTERS)[number][0];

export function PostsPage({ me }: { me: Me }) {
  const [filter, setFilter] = useState<Filter>('all');
  const { data, error, reload } = useLoad<Data>(`/posts?filter=${filter}`);
  // While something is going out, or numbers are being fetched, the page asks again by itself.
  const busy = !!data?.posts.some((p) => p.status === 'publishing' || (p.status === 'scheduled' && p.publishAt < Date.now() + 60_000));
  useEffect(() => {
    const timer = setInterval(() => void reload(), busy ? 5_000 : 60_000);
    return () => clearInterval(timer);
  }, [busy, reload]);
  if (!data) return <Loading error={error} retry={reload} />;
  const total = (key: 'posts' | 'views' | 'likes' | 'comments') => data.summary.channels.reduce((s, c) => s + c[key], 0);
  return (
    <Page title="পোস্ট" intro="একবার লিখে Facebook, Instagram আর YouTube-এ একসাথে পোস্ট করুন, এখনই বা পরে। প্রতিটা পোস্টের ভিউ, লাইক আর কমেন্ট এখানেই দেখুন।">
      <div className="post-accounts">
        {PLACES.map((c) => (
          <div key={c} className={`post-account ch-${c}${data.accounts[c] ? '' : ' off'}`}>
            <ChannelIcon channel={c} />
            <div><strong>{NAME[c]}</strong><span>{data.accounts[c] || 'যুক্ত নেই'}</span></div>
            {!data.accounts[c] && me.role === 'superadmin' && <Link to={`${ROLE_HOME.superadmin}/channels`}>যুক্ত করুন</Link>}
          </div>
        ))}
      </div>

      <div className="stats">
        <div><strong>{n(total('posts'))}</strong><span>পোস্ট, শেষ ৩০ দিনে</span></div>
        <div><strong>{n(total('views'))}</strong><span>ভিউ</span></div>
        <div><strong>{n(total('likes'))}</strong><span>লাইক ও রিঅ্যাকশন</span></div>
        <div><strong>{n(total('comments'))}</strong><span>কমেন্ট</span></div>
      </div>

      <Composer accounts={data.accounts} done={reload} />

      {data.summary.channels.length > 0 && (
        <section className="panel post-breakdown">
          <h2>কোথায় কেমন চলছে <small>শেষ ৩০ দিন</small></h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>জায়গা</th><th>পোস্ট</th><th>ভিউ</th><th>লাইক</th><th>কমেন্ট</th><th>শেয়ার</th></tr></thead>
              <tbody>{data.summary.channels.map((c) => (
                <tr key={c.channel}><td><span className={`ch-tag ch-${c.channel}`}><ChannelIcon channel={c.channel} />{NAME[c.channel]}</span></td><td>{n(c.posts)}</td><td>{n(c.views)}</td><td>{n(c.likes)}</td><td>{n(c.comments)}</td><td>{c.channel === 'facebook' ? n(c.shares) : '–'}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}

      <section className="post-list" aria-labelledby="post-list-title">
        <div className="post-list-head">
          <h2 id="post-list-title">সব পোস্ট</h2>
          <div className="filters" role="group" aria-label="পোস্ট বাছুন">
            {FILTERS.map(([key, label]) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}{key === 'scheduled' && data.summary.waiting > 0 && <span className="n">{n(data.summary.waiting)}</span>}</button>)}
          </div>
        </div>
        {data.posts.length === 0
          ? <p className="muted post-empty">{filter === 'all' ? 'এখনো কোনো পোস্ট নেই। উপরে লিখে প্রথম পোস্টটা দিন।' : 'এখানে কোনো পোস্ট নেই।'}</p>
          : data.posts.map((p) => <PostCard key={p.id} post={p} changed={reload} />)}
      </section>
    </Page>
  );
}

/** Sends the file as it is, and reports how much has gone, since videos can be large. */
function uploadFile(file: File, progress: (share: number) => void): Promise<Media> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/media?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('x-app', '1');
    xhr.setRequestHeader('content-type', file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    xhr.onload = () => {
      const data = (() => { try { return JSON.parse(xhr.responseText); } catch { return null; } })();
      if (xhr.status === 200 && data?.id) resolve(data);
      else reject(new Error(data?.error ?? 'ফাইল আপলোড হয়নি, আবার চেষ্টা করুন'));
    };
    xhr.onerror = () => reject(new Error('সার্ভারের সাথে যোগাযোগ হচ্ছে না'));
    xhr.send(file);
  });
}

const localInput = (ms: number) => {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

function Composer({ accounts, done }: { accounts: Record<PostChannel, string>; done: () => Promise<void> }) {
  const [places, setPlaces] = useState<PostChannel[]>(() => PLACES.filter((c) => accounts[c] && c !== 'youtube'));
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [media, setMedia] = useState<(Media & { preview: string }) | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => localInput(Date.now() + 60 * 60_000));
  const [privacy, setPrivacy] = useState('public');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const has = (c: PostChannel) => places.includes(c);
  const toggle = (c: PostChannel) => setPlaces(has(c) ? places.filter((x) => x !== c) : [...places, c]);

  // What each chosen place still needs, said before anything is sent.
  const needs: string[] = [];
  if (has('instagram') && !media) needs.push('Instagram-এ ছবি বা ভিডিও লাগবে');
  if (has('instagram') && media?.kind === 'image' && media.mime !== 'image/jpeg') needs.push('Instagram শুধু JPG ছবি নেয়');
  if (has('instagram') && text.length > 2200) needs.push('Instagram-এ লেখা ২২০০ অক্ষরের মধ্যে রাখুন');
  if (has('youtube') && media?.kind !== 'video') needs.push('YouTube-এ ভিডিও লাগবে');
  if (has('youtube') && !title.trim()) needs.push('YouTube ভিডিওর শিরোনাম দিন');
  if (has('facebook') && !text.trim() && !link && !media) needs.push('Facebook-এ কিছু লিখুন বা ছবি-ভিডিও দিন');

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    setProgress(0);
    try {
      const saved = await uploadFile(file, setProgress);
      if (media) URL.revokeObjectURL(media.preview);
      setMedia({ ...saved, preview: URL.createObjectURL(file) });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setProgress(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  const clearMedia = () => { if (media) URL.revokeObjectURL(media.preview); setMedia(null); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const publishAt = later ? new Date(when).getTime() : null;
      if (later && !(publishAt! > Date.now())) throw new Error('সামনের কোনো সময় দিন');
      await api('POST', '/posts', { text, link: has('facebook') ? link : '', title: has('youtube') ? title : '', mediaId: media?.id ?? null, channels: places, publishAt, privacy });
      setText(''); setTitle(''); setLink(''); clearMedia(); setLater(false);
      setMessage({ ok: true, text: later ? 'সময় ঠিক হয়েছে, তখন নিজে থেকেই পোস্ট হবে' : 'পোস্ট হচ্ছে, নিচে দেখুন' });
      await done();
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel composer" onSubmit={submit}>
      <h2>নতুন পোস্ট</h2>
      <fieldset className="post-places">
        <legend>কোথায় পোস্ট হবে</legend>
        {PLACES.map((c) => (
          <button type="button" key={c} className={`post-place ch-${c}`} aria-pressed={has(c)} disabled={!accounts[c]} onClick={() => toggle(c)}>
            <ChannelIcon channel={c} /><span><strong>{NAME[c]}</strong><small>{accounts[c] || 'যুক্ত নেই'}</small></span>
            <span className="tick" aria-hidden="true">{has(c) ? '✓' : ''}</span>
          </button>
        ))}
      </fieldset>

      {has('youtube') && <Field label="YouTube ভিডিওর শিরোনাম" required value={title} onChange={setTitle} placeholder="যেমন: মাত্র ৫ দিনে ই-কমার্স ওয়েবসাইট" />}
      <div className="field">
        <label htmlFor={`${id}-text`}>{has('youtube') && places.length === 1 ? 'ভিডিওর বিবরণ' : 'লেখা'}</label>
        <textarea id={`${id}-text`} rows={6} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} placeholder="কী জানাতে চান লিখুন। YouTube-এ এটা বিবরণ হিসেবে যাবে।" />
        <p className={`post-count${has('instagram') && text.length > 2200 ? ' over' : ''}`}>{text.length.toLocaleString('bn-BD')}{has('instagram') ? ' / ২২০০' : ''} অক্ষর</p>
      </div>
      {has('facebook') && <Field label="লিংক (ইচ্ছা হলে)" hint="শুধু Facebook-এ লিংকের ছবিসহ দেখাবে। ছবি বা ভিডিও দিলে লিংকটা লেখার সাথে যাবে না" type="url" value={link} onChange={setLink} placeholder="https://www.extrainweb.com" />}

      <div className="field">
        <span className="label">ছবি বা ভিডিও</span>
        {media ? (
          <div className="post-media">
            {media.kind === 'image' ? <img src={media.preview} alt="" /> : <video src={media.preview} controls preload="metadata" />}
            <div><strong>{media.name}</strong><span className="muted">{(media.size / 1024 / 1024).toLocaleString('bn-BD', { maximumFractionDigits: 1 })} MB</span>
              <button type="button" onClick={clearMedia}>সরিয়ে দিন</button></div>
          </div>
        ) : (
          <label className={`post-drop${progress !== null ? ' busy' : ''}`}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime" disabled={progress !== null} onChange={(e) => void pick(e.target.files?.[0])} />
            {progress !== null
              ? <><span>আপলোড হচ্ছে… {Math.round(progress * 100).toLocaleString('bn-BD')}%</span><span className="bar"><span style={{ width: `${progress * 100}%` }} /></span></>
              : <><strong>ফাইল বেছে নিন</strong><span>অথবা এখানে টেনে আনুন। JPG, PNG ছবি বা MP4 ভিডিও, ৩০০ MB পর্যন্ত</span></>}
          </label>
        )}
      </div>

      <div className="post-when">
        <fieldset>
          <legend>কখন</legend>
          <label><input type="radio" name={`${id}-when`} checked={!later} onChange={() => setLater(false)} /> এখনই</label>
          <label><input type="radio" name={`${id}-when`} checked={later} onChange={() => setLater(true)} /> সময় ঠিক করে</label>
        </fieldset>
        {later && <div className="field"><label htmlFor={`${id}-at`}>তারিখ ও সময়</label><input id={`${id}-at`} type="datetime-local" value={when} min={localInput(Date.now())} onChange={(e) => setWhen(e.target.value)} /></div>}
        {has('youtube') && (
          <div className="field"><label htmlFor={`${id}-privacy`}>YouTube-এ কে দেখবে</label>
            <select id={`${id}-privacy`} value={privacy} onChange={(e) => setPrivacy(e.target.value)}>
              <option value="public">সবাই</option><option value="unlisted">লিংক যার কাছে আছে</option><option value="private">শুধু আমি</option>
            </select></div>
        )}
      </div>

      {needs.length > 0 && places.length > 0 && <ul className="post-needs">{needs.map((x) => <li key={x}>{x}</li>)}</ul>}
      <div className="actions">
        <button className="primary" disabled={busy || progress !== null || !places.length || needs.length > 0}>{busy ? 'অপেক্ষা করুন...' : later ? 'সময় ঠিক করুন' : 'পোস্ট করুন'}</button>
        <span role="status" className={message?.ok ? 'ok' : 'error'}>{message?.text}</span>
      </div>
    </form>
  );
}

function PostCard({ post, changed }: { post: Post; changed: () => Promise<void> }) {
  const [problem, setProblem] = useState('');
  const [working, setWorking] = useState(false);
  const [open, setOpen] = useState<PostChannel | null>(null);
  const [status, kind] = STATUS[post.status] ?? [post.status, ''];
  const done = post.targets.filter((t) => t.status === 'done');
  const act = async (fn: () => Promise<unknown>) => {
    setWorking(true);
    setProblem('');
    try { await fn(); await changed(); } catch (err) { setProblem((err as Error).message); } finally { setWorking(false); }
  };
  const waiting = post.status === 'scheduled' || post.status === 'publishing';
  return (
    <article className="post-card">
      <div className="post-thumb">
        {post.media?.kind === 'image' && <img src={post.media.url} alt="" loading="lazy" />}
        {post.media?.kind === 'video' && <video src={post.media.url} preload="metadata" muted />}
        {!post.media && <span aria-hidden="true">Aa</span>}
      </div>
      <div className="post-body">
        <div className="post-meta">
          <span className={`post-status ${kind}`}>{status}</span>
          <span>{waiting && post.status === 'scheduled' ? `পোস্ট হবে ${formatTime(post.publishAt)}` : formatTime(post.publishAt)}</span>
          <span>{post.userName}</span>
        </div>
        {post.title && <h3>{post.title}</h3>}
        {post.text ? <p className="post-text">{post.text}</p> : !post.title && <p className="muted">লেখা ছাড়া</p>}
        {post.link && <p className="post-link"><a href={post.link} target="_blank" rel="noreferrer">{post.link}</a></p>}

        <ul className="post-targets">
          {post.targets.map((t) => {
            const [label, cls] = STATUS[t.status] ?? [t.status, ''];
            return (
              <li key={t.channel}>
                <span className={`ch-tag ch-${t.channel}`}><ChannelIcon channel={t.channel} />{NAME[t.channel]}</span>
                {t.status === 'done' ? (
                  <span className="post-numbers">
                    <span title="ভিউ"><b>{n(t.views)}</b> ভিউ</span>
                    <span title="লাইক ও রিঅ্যাকশন"><b>{n(t.likes)}</b> লাইক</span>
                    <span title="কমেন্ট"><b>{n(t.comments)}</b> কমেন্ট</span>
                    {t.channel === 'facebook' && <span title="শেয়ার"><b>{n(t.shares)}</b> শেয়ার</span>}
                    {t.url && <a href={t.url} target="_blank" rel="noreferrer">খুলুন ↗</a>}
                  </span>
                ) : <span className={`post-status ${cls}`}>{label}</span>}
                {t.error && <span className="error">{t.error}</span>}
              </li>
            );
          })}
        </ul>

        <div className="post-actions">
          {done.length > 0 && <button disabled={working} onClick={() => act(() => api('POST', `/posts/${post.id}/stats`))}>সংখ্যা হালনাগাদ</button>}
          {done.map((t) => <button key={t.channel} aria-expanded={open === t.channel} onClick={() => setOpen(open === t.channel ? null : t.channel)}>{NAME[t.channel]}-এর কমেন্ট</button>)}
          {post.targets.some((t) => t.status === 'failed') && post.status !== 'publishing' && <button disabled={working} onClick={() => act(() => api('POST', `/posts/${post.id}/retry`))}>আবার চেষ্টা করুন</button>}
          {post.status !== 'publishing' && (
            <button className="quiet" disabled={working} onClick={() => {
              const ask = post.status === 'scheduled' ? 'পোস্টটা বাতিল করবেন?' : 'তালিকা থেকে সরাবেন? Facebook, Instagram বা YouTube থেকে মুছবে না।';
              if (confirm(ask)) void act(() => api('DELETE', `/posts/${post.id}`));
            }}>{post.status === 'scheduled' ? 'বাতিল করুন' : 'তালিকা থেকে সরান'}</button>
          )}
          {done.some((t) => t.statsAt) && <span className="muted small">সংখ্যা {formatTime(Math.max(...done.map((t) => t.statsAt ?? 0)))}-এর</span>}
        </div>
        {problem && <p className="error" role="alert">{problem}</p>}
        {open && <Comments postId={post.id} channel={open} />}
      </div>
    </article>
  );
}

function Comments({ postId, channel }: { postId: number; channel: PostChannel }) {
  const { data, error, reload } = useLoad<Comment[]>(`/posts/${postId}/comments?channel=${channel}`);
  return (
    <div className="post-comments">
      <h4>{NAME[channel]}-এর কমেন্ট</h4>
      {!data ? <Loading error={error} retry={reload} />
        : data.length === 0 ? <p className="muted">এখনো কোনো কমেন্ট নেই।</p>
        : <ul>{data.map((c, i) => <li key={i}><strong>{c.author}</strong><span className="muted"> · {formatTime(c.at)}</span><p>{c.text}</p></li>)}</ul>}
    </div>
  );
}
