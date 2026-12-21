import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_HOME, api, formatTime, type Me } from './api.ts';
import { CHANNEL_NAME, CHANNELS, ChannelSelect, ChannelTag, type LeadChannel } from './channels.tsx';
import { Loading, Page, useLoad } from './ui.tsx';

const LEAD_CHANNELS = [...CHANNELS, 'manual'] as const;

const STATUSES = [
  ['new', 'নতুন'], ['talking', 'কথা চলছে'], ['quoted', 'দাম জানানো হয়েছে'], ['won', 'অর্ডার হয়েছে'], ['lost', 'হয়নি'],
] as const;
type Status = (typeof STATUSES)[number][0];
const shortDate = (ms: number) => new Date(ms).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' });
const STATUS_NAME = Object.fromEntries(STATUSES) as Record<Status, string>;

interface Lead {
  id: number; chatId: number | null; name: string; phone: string; need: string; budget: string; staff: string; status: Status; note: string;
  source: 'ai' | 'team'; channel: LeadChannel; origin: string; createdAt: number; updatedAt: number; updatedBy: string; demo: number;
}
type Field = 'name' | 'phone' | 'need' | 'budget' | 'staff' | 'note';
const COLUMNS: { key: Field; label: string; wide?: boolean; placeholder: string }[] = [
  { key: 'name', label: 'নাম', placeholder: 'নাম' },
  { key: 'phone', label: 'ফোন', placeholder: '01...' },
  { key: 'need', label: 'কী চান', placeholder: 'যেমন: ই-কমার্স ওয়েবসাইট' },
  { key: 'budget', label: 'বাজেট', placeholder: 'যেমন: ১০,০০০' },
];

export function LeadsPage({ me }: { me: Me }) {
  const [status, setStatus] = useState<Status | 'all'>('all');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<LeadChannel | ''>('');
  const query = `status=${status}&q=${encodeURIComponent(search)}${channel ? `&channel=${channel}` : ''}`;
  const { data, setData, error, reload } = useLoad<{ leads: Lead[]; counts: Record<Status | 'all', number> }>(`/leads?${query}`);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  if (!data) return <Loading error={error} retry={reload} />;
  const base = ROLE_HOME[me.role];

  const save = async (lead: Lead, change: Partial<Lead>) => {
    setProblem('');
    setData({ ...data, leads: data.leads.map((l) => (l.id === lead.id ? { ...l, ...change } : l)) });
    try {
      await api('PATCH', `/leads/${lead.id}`, change);
      setSaved(`${lead.name || 'লিড'}: সেভ হয়েছে`);
      if ('status' in change) await reload();
    } catch (err) {
      setProblem((err as Error).message);
      await reload();
    }
  };
  const add = async () => {
    setProblem('');
    try {
      await api('POST', '/leads', { name: 'নতুন লিড' });
      setStatus('all');
      setTyped('');
      await reload();
    } catch (err) { setProblem((err as Error).message); }
  };
  const remove = async (lead: Lead) => {
    if (!confirm(`"${lead.name || 'এই লিড'}" মুছে ফেলবেন? আর ফেরত আনা যাবে না।`)) return;
    try { await api('DELETE', `/leads/${lead.id}`); await reload(); } catch (err) { setProblem((err as Error).message); }
  };

  return (
    <Page title="লিড শিট" intro="যারা কিনতে আগ্রহী, তাঁদের তালিকা। Facebook, Instagram, WhatsApp, ওয়েবসাইট বা YouTube-এর চ্যাট থেকে AI নিজেই যোগ করে, আপনিও হাতে যোগ করতে পারেন। ঘরে ক্লিক করে লিখুন, বের হলেই সেভ হয়।">
      <div className="inbox-tools">
        <input type="search" className="search" aria-label="লিড খুঁজুন" placeholder="নাম, ফোন বা কী চান দিয়ে খুঁজুন" maxLength={100} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <ChannelSelect value={channel} onChange={setChannel} options={LEAD_CHANNELS} />
        <button className="primary" onClick={add}>নতুন লিড</button>
        <a className="button" href={`/api/leads.csv?${query}`} download>এক্সেলে ডাউনলোড</a>
      </div>
      <div className="filters">
        {([['all', 'সব'], ...STATUSES] as const).map(([key, label]) => (
          <button key={key} aria-pressed={status === key} onClick={() => setStatus(key)}>
            {label} <span className="n">{data.counts[key].toLocaleString('bn-BD')}</span>
          </button>
        ))}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <p className="sr" role="status">{saved}</p>
      {!data.leads.length
        ? <section className="panel"><p className="muted">{search ? `"${search}" দিয়ে কিছু পাওয়া যায়নি।` : status === 'all' ? channel ? `${CHANNEL_NAME[channel]} থেকে এখনো কোনো লিড নেই।` : 'এখনো কোনো লিড নেই। কাস্টমার কিনতে আগ্রহ দেখালে AI এখানে যোগ করবে। ইনবক্স থেকেও "লিড শিটে তুলুন" চাপতে পারেন।' : 'এই অবস্থায় কোনো লিড নেই।'}</p></section>
        : (
          <div className="table-wrap sheet">
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {COLUMNS.map((c) => <th key={c.key} scope="col">{c.label}</th>)}
                  <th scope="col" title="কোন মাধ্যম থেকে এসেছেন, আর কোন বিজ্ঞাপন, পেজ বা ভিডিও দেখে">কোথা থেকে</th>
                  <th scope="col">অবস্থা</th>
                  <th scope="col" title="ইনবক্স থেকে উত্তর দিলে নাম নিজে বসে। Facebook থেকে দিলে এখানে নিজে লিখুন">কে উত্তর দিয়েছেন</th>
                  <th scope="col">নোট</th>
                  <th scope="col"><span className="sr">কাজ</span></th>
                </tr>
              </thead>
              <tbody>
                {data.leads.map((lead, i) => (
                  <tr key={lead.id} className={`s-${lead.status}`}>
                    <td className="num">{(i + 1).toLocaleString('bn-BD')}</td>
                    {COLUMNS.map((c) => (
                      <td key={c.key} className={`c-${c.key}`}>
                        <Cell value={lead[c.key]} label={`${lead.name || 'লিড'}: ${c.label}`} placeholder={c.placeholder} onSave={(v) => save(lead, { [c.key]: v })} />
                      </td>
                    ))}
                    <td className="c-from">
                      <ChannelTag channel={lead.channel} />
                      {lead.origin && <small className="when" title={lead.origin}>{lead.origin}</small>}
                    </td>
                    <td>
                      <select aria-label={`${lead.name || 'লিড'}: অবস্থা`} className={`status s-${lead.status}`} value={lead.status} onChange={(e) => save(lead, { status: e.target.value as Status })}>
                        {STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                      <small className="when" title={formatTime(lead.updatedAt)}>{lead.updatedBy || (lead.source === 'ai' ? 'AI' : '')}, {shortDate(lead.updatedAt)}{lead.demo ? ' · ডেমো' : ''}</small>
                    </td>
                    <td className="c-staff"><Cell value={lead.staff} label={`${lead.name || 'লিড'}: কে উত্তর দিয়েছেন`} placeholder="যেমন: রহিম" onSave={(v) => save(lead, { staff: v })} /></td>
                    <td className="c-note"><Cell value={lead.note} label={`${lead.name || 'লিড'}: নোট`} placeholder="নোট" onSave={(v) => save(lead, { note: v })} /></td>
                    <td className="row-actions">
                      {lead.chatId !== null && <Link className="button" to={`${base}/chats?open=${lead.chatId}`}>চ্যাট</Link>}
                      {me.role !== 'employee' && <button onClick={() => remove(lead)} aria-label={`${lead.name || 'লিড'} মুছুন`}>মুছুন</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      <p className="muted small">মোট {data.counts.all.toLocaleString('bn-BD')}টা লিড। ডাউনলোড করা ফাইলে কাস্টমারের ফোন নম্বর থাকে, তাই সাবধানে রাখবেন। {STATUS_NAME.won} লিডগুলোর জন্য পরে অর্ডারের হিসাব যোগ হবে।</p>
    </Page>
  );
}

/** A spreadsheet cell: type freely, saved when you leave it or press Enter. */
function Cell({ value, label, placeholder, onSave }: { value: string; label: string; placeholder: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => { if (text.trim() !== value) onSave(text.trim()); };
  return (
    <input className="cell" aria-label={label} placeholder={placeholder} value={text} maxLength={2000}
      onChange={(e) => setText(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(value); setTimeout(() => e.currentTarget?.blur()); } }} />
  );
}
