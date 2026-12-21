import { useState } from 'react';
import type { Me } from './api.ts';
import { CHANNEL_NAME, CHANNELS, ChannelSelect, ChannelTag, type ChannelKey, type LeadChannel } from './channels.tsx';
import { Loading, Page, useLoad } from './ui.tsx';

interface Report {
  from: number; to: number; hourly: boolean; full: boolean; demoChats: number;
  totals?: {
    newChats: number; activeChats: number; customerMessages: number; aiReplies: number; teamReplies: number;
    leads: number; quoted: number; won: number; aiOnly: number; handedOver: number;
  };
  cost?: { taka: number; calls: number };
  channel?: ChannelKey | null;
  channels?: { channel: LeadChannel; name: string; connected: boolean; chats: number; messages: number; aiReplies: number; teamReplies: number; leads: number; won: number }[];
  ai?: { replies: number; medianAnswerMs: number | null };
  team: { name: string; replies: number; chats: number; leads: number; won: number; medianAnswerMs: number | null }[];
  days?: { at: number; messages: number; chats: number; leads: number }[];
}

const RANGES = [['today', 'আজ'], ['7', '৭ দিন'], ['30', '৩০ দিন'], ['90', '৯০ দিন'], ['custom', 'তারিখ বাছুন']] as const;
const n = (v: number) => v.toLocaleString('bn-BD');
const pct = (part: number, whole: number) => (whole ? `${(Math.round((part / whole) * 1000) / 10).toLocaleString('bn-BD')}%` : '—');
const taka = (v: number) => `৳${v.toLocaleString('bn-BD', { maximumFractionDigits: v < 10 ? 2 : 0 })}`;
function duration(ms: number | null): string {
  if (ms === null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${n(s)} সেকেন্ড`;
  const m = Math.round(s / 60);
  if (m < 60) return `${n(m)} মিনিট`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${n(h)} ঘণ্টা ${n(m % 60)} মিনিট` : `${n(h)} ঘণ্টা`;
}
const dayLabel = (ms: number, hourly: boolean) => hourly
  ? new Date(ms).toLocaleTimeString('bn-BD', { hour: 'numeric', timeZone: 'Asia/Dhaka' })
  : new Date(ms).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
const isoDay = (ms: number) => new Date(ms + 6 * 3600_000).toISOString().slice(0, 10);

export function ReportPage({ me }: { me: Me }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('30');
  const [from, setFrom] = useState(isoDay(Date.now() - 6 * 24 * 3600_000));
  const [to, setTo] = useState(isoDay(Date.now()));
  const [demo, setDemo] = useState(false);
  const [channel, setChannel] = useState<ChannelKey | ''>('');
  const query = `range=${range}${range === 'custom' ? `&from=${from}&to=${to}` : ''}&demo=${demo ? 1 : 0}${channel ? `&channel=${channel}` : ''}`;
  const { data, error, reload } = useLoad<Report>(`/report?${query}`);
  const period = data ? `${new Date(data.from).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', timeZone: 'Asia/Dhaka' })} থেকে ${new Date(data.to - 1).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' })}` : '';

  return (
    <Page title="রিপোর্ট" intro={me.role === 'employee' ? 'বাছা সময়ে আপনার নিজের কাজের হিসাব।' : 'কোন মাধ্যম থেকে কত মেসেজ এল, কতজন আগ্রহী হলেন, কতজন অর্ডার করলেন, আর টিমের কে কতটা করলেন।'}>
      <div className="rp-filters" role="group" aria-label="সময়">
        <div className="filters">
          {RANGES.map(([key, label]) => <button key={key} aria-pressed={range === key} onClick={() => setRange(key)}>{label}</button>)}
        </div>
        {range === 'custom' && (
          <div className="rp-dates">
            <label>থেকে <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
            <label>পর্যন্ত <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        )}
        {me.role !== 'employee' && <ChannelSelect value={channel} onChange={setChannel} options={CHANNELS} />}
        {!!data?.demoChats && (
          <label className="check rp-demo"><input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} /><span>ডেমো চ্যাটও হিসাবে ধরুন</span></label>
        )}
      </div>
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          <p className="muted rp-period">{period}{channel && ` · শুধু ${CHANNEL_NAME[channel]}`}</p>
          {data.full && data.totals ? <Full data={data} pick={setChannel} /> : <Team data={data} own />}
        </>
      )}
    </Page>
  );
}

function Full({ data, pick }: { data: Report; pick: (c: ChannelKey | '') => void }) {
  const t = data.totals!;
  return (
    <>
      <div className="rp-tiles">
        <Tile value={n(t.newChats)} label="নতুন চ্যাট" note={`${n(t.activeChats)}টা চ্যাটে কথা হয়েছে`} />
        <Tile value={n(t.customerMessages)} label="কাস্টমারের মেসেজ" note={`AI ${n(t.aiReplies)} · টিম ${n(t.teamReplies)}টা উত্তর`} />
        <Tile value={n(t.leads)} label="আগ্রহী (লিড)" note={`চ্যাটের ${pct(t.leads, t.newChats)}`} />
        <Tile value={n(t.won)} label="অর্ডার" note={`লিডের ${pct(t.won, t.leads)}`} />
        <Tile value={pct(t.won, t.newChats)} label="কনভার্সন" note="নতুন চ্যাট থেকে অর্ডার" accent />
        <Tile value={taka(data.cost!.taka)} label="AI-এর খরচ" note={data.cost!.calls ? `${n(data.cost!.calls)}টা উত্তরে, গড়ে ${taka(data.cost!.taka / data.cost!.calls)}` : 'এই সময়ে খরচ হয়নি'} />
      </div>

      <div className="rp-grid">
        <section className="panel rp-card">
          <h2>বিক্রির ধাপ</h2>
          <p className="muted">এই সময়ে আসা চ্যাট থেকে কতজন কোন পর্যন্ত এগোলেন</p>
          <Funnel steps={[['নতুন চ্যাট', t.newChats], ['আগ্রহী (লিড)', t.leads], ['দাম জানানো হয়েছে', t.quoted], ['অর্ডার হয়েছে', t.won]]} />
        </section>
        <section className="panel rp-card">
          <h2>AI কতটা সামলাল</h2>
          <p className="muted">যেসব চ্যাটে কাস্টমার লিখেছেন</p>
          <Split a={['AI নিজেই সামলেছে', t.aiOnly]} b={['টিমের কাছে গেছে', t.activeChats - t.aiOnly]} />
          <dl className="rp-facts">
            <div><dt>AI-এর উত্তর</dt><dd>{n(data.ai!.replies)}টা</dd></div>
            <div><dt>AI উত্তর দেয় গড়ে</dt><dd>{duration(data.ai!.medianAnswerMs)}-এ</dd></div>
            <div><dt>AI টিমকে ডেকেছে</dt><dd>{n(t.handedOver)}টা চ্যাটে</dd></div>
          </dl>
        </section>
      </div>

      <section className="panel rp-card rp-wide">
        <Trend days={data.days!} hourly={data.hourly} />
      </section>

      <section className="rp-section">
        <h2>মাধ্যম অনুযায়ী</h2>
        <div className="table-wrap">
          <table className="rp-channels">
            <thead><tr><th scope="col">মাধ্যম</th><th scope="col">নতুন চ্যাট</th><th scope="col">কাস্টমারের মেসেজ</th><th scope="col">AI-এর উত্তর</th><th scope="col">টিমের উত্তর</th><th scope="col">লিড</th><th scope="col">অর্ডার</th><th scope="col">কনভার্সন</th></tr></thead>
            <tbody>
              {data.channels!.map((c) => (
                <tr key={c.channel} className={c.connected || c.chats || c.leads ? undefined : 'off'}>
                  <th scope="row">
                    {c.channel === 'manual' || data.channel
                      ? <ChannelTag channel={c.channel} />
                      : <button className="rp-pick" onClick={() => pick(c.channel as ChannelKey)} title={`শুধু ${c.name}-এর হিসাব দেখুন`}><ChannelTag channel={c.channel} /></button>}
                    {!c.connected && <small className="muted"> যুক্ত নেই</small>}
                  </th>
                  <td><span className="rp-inline"><span className="rp-bar" style={{ width: `${(c.chats / Math.max(1, ...data.channels!.map((x) => x.chats))) * 100}%` }} /></span>{n(c.chats)}</td>
                  <td>{n(c.messages)}</td><td>{n(c.aiReplies)}</td><td>{n(c.teamReplies)}</td><td>{n(c.leads)}</td><td>{n(c.won)}</td><td>{c.chats ? pct(c.won, c.chats) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">মাধ্যমের নামে চাপ দিলে পুরো রিপোর্ট শুধু সেই মাধ্যমের হয়ে যায়। কোনো চ্যাট কোন বিজ্ঞাপন, পেজ বা ভিডিও থেকে এসেছে, সেটা ইনবক্স আর লিড শিটে দেখা যায়।</p>
      </section>

      <Team data={data} />
    </>
  );
}

function Tile({ value, label, note, accent }: { value: string; label: string; note: string; accent?: boolean }) {
  return <div className={accent ? 'rp-tile accent' : 'rp-tile'}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>;
}

/** Each step's bar is its share of the first step. */
function Funnel({ steps }: { steps: [string, number][] }) {
  const top = steps[0][1];
  return (
    <ol className="rp-funnel">
      {steps.map(([label, value], i) => (
        <li key={label}>
          <span className="rp-label">{label}</span>
          <span className="rp-track" aria-hidden="true"><span className="rp-bar" style={{ width: `${top ? Math.max((value / top) * 100, value ? 1.5 : 0) : 0}%` }} /></span>
          <span className="rp-value"><strong>{n(value)}</strong>{i > 0 && !!steps[i - 1][1] && <small>{pct(value, steps[i - 1][1])} এগিয়েছে</small>}</span>
        </li>
      ))}
    </ol>
  );
}

function Split({ a, b }: { a: [string, number]; b: [string, number] }) {
  const total = a[1] + b[1];
  if (!total) return <p className="muted">এই সময়ে কোনো কাস্টমার লেখেননি।</p>;
  return (
    <>
      <div className="rp-split" role="img" aria-label={`${a[0]} ${n(a[1])}, ${b[0]} ${n(b[1])}`}>
        {!!a[1] && <span className="rp-bar" style={{ flexGrow: a[1] }} />}
        {!!b[1] && <span className="rp-bar other" style={{ flexGrow: b[1] }} />}
      </div>
      <ul className="rp-legend">
        <li><i className="rp-key" />{a[0]}: <strong>{n(a[1])}</strong> ({pct(a[1], total)})</li>
        <li><i className="rp-key other" />{b[0]}: <strong>{n(b[1])}</strong> ({pct(b[1], total)})</li>
      </ul>
    </>
  );
}

const METRICS = [['messages', 'কাস্টমারের মেসেজ'], ['chats', 'নতুন চ্যাট'], ['leads', 'নতুন লিড']] as const;

/** One measure at a time, so there is one scale; hovering a bar shows all three for that day. */
function Trend({ days, hourly }: { days: NonNullable<Report['days']>; hourly: boolean }) {
  const [metric, setMetric] = useState<(typeof METRICS)[number][0]>('messages');
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...days.map((d) => d[metric]));
  const ticks = [max, Math.round(max / 2), 0].filter((v, i, list) => list.indexOf(v) === i);
  const every = Math.ceil(days.length / 10);
  const shown = hover === null ? null : days[hover];
  return (
    <>
      <div className="rp-head">
        <h2>{hourly ? 'ঘণ্টা ধরে' : 'দিন ধরে'}</h2>
        <div className="filters rp-metrics">
          {METRICS.map(([key, label]) => <button key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{label}</button>)}
        </div>
        <button className="rp-link" onClick={() => setTable(!table)}>{table ? 'গ্রাফ দেখুন' : 'সংখ্যায় দেখুন'}</button>
      </div>
      {table ? (
        <div className="table-wrap rp-table">
          <table>
            <thead><tr><th scope="col">{hourly ? 'সময়' : 'দিন'}</th>{METRICS.map(([k, l]) => <th key={k} scope="col">{l}</th>)}</tr></thead>
            <tbody>{days.map((d) => <tr key={d.at}><th scope="row">{dayLabel(d.at, hourly)}</th><td>{n(d.messages)}</td><td>{n(d.chats)}</td><td>{n(d.leads)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="rp-chart" onMouseLeave={() => setHover(null)}>
          <div className="rp-y" aria-hidden="true">{ticks.map((v) => <span key={v} style={{ bottom: `${(v / max) * 100}%` }}>{n(v)}</span>)}</div>
          <div className="rp-plot">
            {ticks.map((v) => <span key={v} className="rp-grid-line" style={{ bottom: `${(v / max) * 100}%` }} />)}
            <div className="rp-cols" role="list" aria-label={METRICS.find(([k]) => k === metric)![1]}>
              {days.map((d, i) => (
                <div key={d.at} role="listitem" className={hover === i ? 'rp-col on' : 'rp-col'} tabIndex={0}
                  aria-label={`${dayLabel(d.at, hourly)}: ${n(d[metric])}`}
                  onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                  <span className="rp-bar" style={{ height: `${(d[metric] / max) * 100}%` }} />
                </div>
              ))}
            </div>
            {shown && (
              <div className={hover! > days.length / 2 ? 'rp-tip flip' : 'rp-tip'} style={{ left: `${((hover! + 0.5) / days.length) * 100}%` }} role="status">
                <strong>{dayLabel(shown.at, hourly)}</strong>
                {METRICS.map(([k, l]) => <span key={k} className={k === metric ? 'on' : undefined}>{l}: {n(shown[k])}</span>)}
              </div>
            )}
          </div>
          <div className="rp-x" aria-hidden="true">
            {days.map((d, i) => <span key={d.at}>{i % every === 0 ? dayLabel(d.at, hourly) : ''}</span>)}
          </div>
        </div>
      )}
    </>
  );
}

function Team({ data, own }: { data: Report; own?: boolean }) {
  if (own) {
    const me = data.team[0];
    if (!me) return <section className="panel"><p className="muted">এই সময়ে আপনার কোনো কাজের হিসাব নেই।</p></section>;
    return (
      <div className="rp-tiles">
        <Tile value={n(me.replies)} label="আপনার উত্তর" note={`${n(me.chats)}টা চ্যাটে`} />
        <Tile value={n(me.leads)} label="সামলানো লিড" note="যেসব লিডে আপনার নাম আছে" />
        <Tile value={n(me.won)} label="আপনার আনা অর্ডার" note="লিড শিটে আপনি অর্ডার করেছেন" accent />
        <Tile value={duration(me.medianAnswerMs)} label="উত্তর দেন গড়ে" note="কাস্টমার লেখার পর" />
      </div>
    );
  }
  const most = Math.max(1, ...data.team.map((p) => p.replies));
  return (
    <section className="rp-section">
      <h2>টিমের হিসাব</h2>
      <div className="table-wrap">
        <table className="rp-team">
          <thead><tr><th scope="col">নাম</th><th scope="col">উত্তর</th><th scope="col">চ্যাট</th><th scope="col">সামলানো লিড</th><th scope="col">অর্ডার</th><th scope="col">উত্তর দেন গড়ে</th></tr></thead>
          <tbody>
            {data.team.map((p) => (
              <tr key={p.name}>
                <th scope="row">{p.name}</th>
                <td><span className="rp-inline"><span className="rp-bar" style={{ width: `${(p.replies / most) * 100}%` }} /></span>{n(p.replies)}</td>
                <td>{n(p.chats)}</td><td>{n(p.leads)}</td><td>{n(p.won)}</td><td>{duration(p.medianAnswerMs)}</td>
              </tr>
            ))}
            {!data.team.length && <tr><td colSpan={6} className="muted">এই সময়ে টিমের কেউ উত্তর দেননি।</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted small">উত্তরের হিসাব ইনবক্স থেকে দেওয়া উত্তর ধরে। Facebook অ্যাপ থেকে দেওয়া উত্তরে নাম থাকে না। অর্ডার গোনা হয় যিনি লিড শিটে অবস্থা "অর্ডার হয়েছে" করেছেন তাঁর নামে। "গড়ে" মানে মাঝামাঝি সময়, একটা-দুটো দেরির জন্য বদলায় না।</p>
    </section>
  );
}

