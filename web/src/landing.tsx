import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './landing.css';
import icon from './icon.svg';
import logo from './logo.svg';
import { Mascot } from './mascot.tsx';
import { HeroMind, Net, Orb, Typing } from './orb.tsx';

export const PRODUCT = 'Extrain Agent';

interface Scene { title: string; colour: string; ask: string; time: string; voice?: boolean; reply: string; steps: [string, string, string]; team?: boolean }
const SCENES: Scene[] = [
  {
    title: 'বাংলিশ বোঝে', colour: 'teal', time: 'বিকাল ৪:১৫', ask: 'jamdani saree ache? dam koto?',
    reply: 'জি আছে। জামদানি শাড়ি ৪,৫০০ টাকা থেকে শুরু। কোন রং খুঁজছেন?',
    steps: ['বাংলিশ লেখা বুঝেছে', 'আপনার তথ্যে দাম পেয়েছে', 'বাংলায় উত্তর দিয়েছে'],
  },
  {
    title: 'দিন-রাত জেগে থাকে', colour: 'sky', time: 'রাত ২:৪০', ask: 'কাল কয়টায় খুলবেন?',
    reply: 'আমরা সকাল ১০টায় খুলি। আর কিছু জানতে চাইলে এখনই লিখতে পারেন।',
    steps: ['দোকান বন্ধ, তবু মেসেজ পড়েছে', 'খোলার সময় পেয়েছে', 'তখনই উত্তর দিয়েছে'],
  },
  {
    title: 'ভয়েস শুনে বোঝে', colour: 'violet', time: 'সকাল ১১:০৫', ask: 'ঢাকার বাইরে ডেলিভারি দেন?', voice: true,
    reply: 'জি, সারা দেশে ডেলিভারি দিই। ঢাকার বাইরে খরচ ১৩০ টাকা।',
    steps: ['ভয়েস শুনে লেখায় বদলেছে', 'ডেলিভারির খরচ পেয়েছে', 'বাংলায় উত্তর দিয়েছে'],
  },
  {
    title: 'বানিয়ে বলে না', colour: 'orange', time: 'দুপুর ১:৩০', ask: 'এটার রং কত বছর থাকবে?', team: true,
    reply: 'এটা আমার জানা নেই। আমাদের টিমের একজন আপনাকে জানাবেন।',
    steps: ['প্রশ্নটা বুঝেছে', 'আপনার তথ্যে খুঁজে পায়নি', 'টিমকে জানিয়েছে'],
  },
  {
    title: 'অভিযোগ ধরতে পারে', colour: 'pink', time: 'সন্ধ্যা ৬:২০', ask: 'ছেঁড়া শাড়ি পেয়েছি!', team: true,
    reply: 'খুবই দুঃখিত। আমাদের টিমের একজন বিষয়টা দেখবেন।',
    steps: ['কাস্টমার রেগে আছেন, বুঝেছে', 'অভিযোগের তালিকায় তুলেছে', 'নিজে থেমে টিমকে দিয়েছে'],
  },
  {
    title: 'অর্ডারের তথ্য নেয়', colour: 'green', time: 'রাত ৯:১০', ask: 'একটা নিতে চাই', team: true,
    reply: 'জি, আপনার নাম, ফোন নম্বর আর ঠিকানাটা দিন। টিম অর্ডার কনফার্ম করবে।',
    steps: ['কাস্টমার কিনতে চান, বুঝেছে', 'নাম, ফোন আর ঠিকানা চেয়েছে', 'কনফার্ম করবে আপনার টিম'],
  },
];

const CHANNELS = [
  { name: 'Facebook', look: 'fb', icon: 'M13.874 23.500v-7.960h2.796l.532-3.470h-3.328V9.820c0-.949.465-1.874 1.956-1.874h1.513V4.996s-1.374-.235-2.686-.235c-2.741 0-4.533 1.662-4.533 4.669v2.640H7.078v3.470h3.047v7.960z' },
  { name: 'Instagram', look: 'ig', icon: 'M7.500 3h9A4.500 4.500 0 0121 7.500v9a4.500 4.500 0 01-4.500 4.500h-9A4.500 4.500 0 013 16.500v-9A4.500 4.500 0 017.500 3zM12 7.800a4.200 4.200 0 100 8.400 4.200 4.200 0 000-8.400zM17.200 6.800v.01' },
  { name: 'WhatsApp', look: 'wa', icon: 'M17.472 14.382c-.297-.149-1.758-.867-2.030-.967-.273-.099-.471-.148-.670.150-.197.297-.767.966-.940 1.164-.173.199-.347.223-.644.075-.297-.150-1.255-.463-2.390-1.475-.883-.788-1.480-1.761-1.653-2.059-.173-.297-.018-.458.130-.606.134-.133.298-.347.446-.520.149-.174.198-.298.298-.497.099-.198.050-.371-.025-.520-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.500-.669-.510-.173-.008-.371-.010-.570-.010-.198 0-.520.074-.792.372-.272.297-1.040 1.016-1.040 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.200 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.360.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.570-.347m-5.421 7.403h-.004a9.870 9.870 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.860 9.860 0 01-1.510-5.260c.001-5.450 4.436-9.884 9.888-9.884 2.640 0 5.122 1.030 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.450-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.050 0C5.495 0 .160 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.890-5.335 11.893-11.893a11.821 11.821 0 00-3.480-8.413z' },
  { name: 'YouTube', look: 'yt', icon: 'M5 5.500h14a3 3 0 013 3v7a3 3 0 01-3 3H5a3 3 0 01-3-3v-7a3 3 0 013-3zM10 9l5 3-5 3z' },
  { name: 'ওয়েবসাইট', look: 'web', icon: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3.300 9.500h17.400M3.300 14.500h17.400M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18' },
];
const POINTS = [
  { title: '২৪ ঘণ্টা সজাগ', colour: 'teal', icon: 'M20 14.500A8.500 8.500 0 119.500 4a6.800 6.800 0 0010.500 10.500zM17 3v4M15 5h4' },
  { title: 'সব কথা বোঝে', colour: 'violet', icon: 'M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM5.500 11a6.500 6.500 0 0013 0M12 17.500V21' },
  { title: 'আন্দাজে বলে না', colour: 'orange', icon: 'M12 3l7.500 3v5.500c0 4.500-3.200 7.800-7.500 9.500-4.300-1.700-7.500-5-7.500-9.500V6zM8.800 12l2.200 2.200 4.200-4.400' },
];

const CONTROL = [
  { title: 'আপনি লিখলে AI থেমে যায়', text: 'টিমের কেউ Page থেকে উত্তর দিলে ওই চ্যাটে AI ১২ ঘণ্টা চুপ থাকে। দুজনের কথা একসাথে যায় না।', colour: 'sky' },
  { title: 'যেকোনো চ্যাটে থামান', text: 'কোনো একজন কাস্টমারের সাথে নিজে কথা বলতে চাইলে শুধু ওই চ্যাটে AI বন্ধ করে দিন।', colour: 'violet' },
  { title: 'এক বাটনে চালু-বন্ধ', text: 'পুরো Page-এর অটো-রিপ্লাই যখন চান বন্ধ, যখন চান আবার চালু।', colour: 'teal' },
  { title: 'খরচ দেখা যায় টাকায়', text: '৩০ দিনে মোট কত গেল আর প্রতি উত্তরে গড়ে কত, ঢুকলেই সামনে থাকে।', colour: 'orange' },
];
const FEATURES = [
  { title: 'মেসেজ এলেই উত্তর', text: 'Facebook, Instagram, WhatsApp, YouTube আর ওয়েবসাইট, সব জায়গার মেসেজের উত্তর রাত-দিন। এখন Facebook চালু, বাকিগুলো শীঘ্রই।', colour: 'teal', icon: 'M4 5h16v11H9l-5 4zM13 7l-3 4h4l-3 4' },
  { title: 'ফলো-আপ মেসেজ', soon: true, text: 'কাস্টমার "পরে জানাব" বললে তারিখ সেট হয়ে থাকে। সেদিন চ্যাট পড়ে AI ঠিক মেসেজ দেয়। একসাথে সবাইকেও দেওয়া যায়।', colour: 'pink', icon: 'M20 11a8 8 0 10-2.300 6.300M20 5v6h-6M12 8v4l3 2' },
  { title: 'বাংলা, বাংলিশ আর ইংলিশ', text: 'কাস্টমার যে ভাষাতেই লিখুন, ভয়েস বা ছবি পাঠান, AI বুঝে নিয়ে বাংলায় উত্তর দেয়।', colour: 'violet', icon: POINTS[1].icon },
  { title: 'বুদ্ধি খাটিয়ে উত্তর দেয়', text: 'AI কথার মানে বুঝে সঠিক উত্তর দেয়। মানুষের দরকার মনে হলে টিমের কাছে পাঠিয়ে দেয়, আর নোটিফিকেশন যায়।', colour: 'orange', icon: POINTS[2].icon },
  { title: 'অর্ডারের তথ্য নিয়ে রাখে', text: 'কেউ কিনতে চাইলে নাম, ফোন, ঠিকানা বা আপনার ঠিক করা তথ্য চেয়ে নেয়। কনফার্ম করেন আপনি।', colour: 'green', icon: 'M6 8h12l1.500 12h-15zM9 8a3 3 0 016 0M9 14l2 2 4-4' },
  { title: 'অভিযোগ আলাদা তালিকায়', text: 'রাগ বা অভিযোগের মেসেজে AI নিজে থেমে যায়, আর বিষয়টা আপনার টিমের সামনে তুলে ধরে।', colour: 'pink', icon: 'M12 4l9 16H3zM12 10v4M12 17v.01' },
  { title: 'আগ্রহের রিপোর্ট আর অ্যানালিটিক্স', soon: true, text: 'কে কত % আগ্রহী AI নোট করে রাখে। কোন চ্যানেল থেকে কত মেসেজ, সেই রিপোর্টও পাবেন।', colour: 'sky', icon: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6' },
  { title: 'প্রতি মেসেজের খরচ টাকায়', text: 'যত মেসেজ, তত খরচ। প্রতি উত্তরে কত আর ৩০ দিনে মোট কত টাকা গেল, দেখতে পাবেন।', colour: 'teal', icon: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 7.500c2 0 2.500 1 2.500 2.500v5c0 2 3 2 4 0M8.500 11.500h6' },
  { title: 'আপনি লিখলে AI থেমে যায়', text: 'টিমের কেউ নিজে উত্তর দিলে ওই চ্যাটে AI ১২ ঘণ্টা চুপ থাকে।', colour: 'violet', icon: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20c0-4 3-6 6.500-6s6.500 2 6.500 6M17 8v7M21 8v7' },
];
const LEADS = [{ name: 'রুমা', level: 90, note: 'দাম আর ডেলিভারি জেনেছেন', colour: 'green' }, { name: 'সাকিব', level: 60, note: 'রং দেখতে চেয়েছেন', colour: 'orange' }, { name: 'তানিয়া', level: 25, note: 'শুধু দাম জেনেছেন', colour: 'pink' }];
const SHARES = [{ name: 'Facebook', part: 46, colour: 'sky' }, { name: 'WhatsApp', part: 24, colour: 'green' }, { name: 'Instagram', part: 15, colour: 'pink' }, { name: 'YouTube', part: 9, colour: 'orange' }, { name: 'ওয়েবসাইট', part: 6, colour: 'teal' }];
const bn = (n: number) => n.toLocaleString('bn-BD');
const STEPS = [
  { title: 'ব্যবসার কথা লিখুন', text: 'কী বিক্রি করেন, দাম কত, সাধারণ প্রশ্নের উত্তর, আর AI কী বলবে না। যেভাবে মুখে বলেন সেভাবেই।' },
  { title: 'Facebook Page যুক্ত করুন', text: 'আপনার Page আর AI অ্যাকাউন্ট যুক্ত করুন। key আর টোকেন এনক্রিপ্ট করে রাখা হয়।' },
  { title: 'পরীক্ষা করে চালু করুন', text: 'নিজে কয়েকটা প্রশ্ন করে দেখুন। ঠিক লাগলে অটো-রিপ্লাই চালু।' },
];
const OWN = [
  { title: 'আপনার নিজের সার্ভার', text: 'কাস্টমারের চ্যাট আর ব্যবসার তথ্য আপনার সিস্টেমেই জমা থাকে।' },
  { title: 'আপনার নিজের অ্যাকাউন্ট', text: 'Facebook App, Page আর AI অ্যাকাউন্ট আপনার নামে। AI-এর খরচ সরাসরি আপনার হিসাব থেকে।' },
  { title: 'আলাদা আলাদা লগইন', text: 'মালিক, অ্যাডমিন আর এমপ্লয়ি যার যতটুকু দরকার, ততটুকুই দেখে।' },
  { title: 'কে কী বদলাল, সব লেখা থাকে', text: 'তথ্য বা সেটিং কেউ বদলালে হিস্ট্রিতে নাম আর সময় থাকে।' },
];
const FAQ = [
  { q: 'AI কি ভুল দাম বলে দিতে পারে?', a: 'আপনার তথ্যে নেই এমন দাম, ফোন নম্বর বা লিংক AI লিখলে সিস্টেম সেটা আটকে টিমকে জানায়। তবু AI যন্ত্র, ভুল একেবারে হবে না বলা যায় না। তাই শুরুতে কয়েকদিন চ্যাটগুলো দেখে নিন।' },
  { q: 'যে প্রশ্নের উত্তর দেওয়া নেই, তখন কী হয়?', a: 'AI আন্দাজে কিছু বলে না। কাস্টমারকে জানায় যে টিমের একজন উত্তর দেবেন, আর আপনার চ্যাট মেনুতে সেটা চিহ্ন দিয়ে রাখে।' },
  { q: 'আমি নিজে উত্তর দিতে পারব?', a: 'হ্যাঁ। আগের মতোই Facebook-এর ইনবক্স থেকে লিখবেন। আপনি লিখলে ওই চ্যাটে AI ১২ ঘণ্টা চুপ থাকে।' },
  { q: 'খরচ কেমন?', a: 'AI-এর খরচ কতটা ব্যবহার হলো তার ওপর, আর সেটা আপনার AI অ্যাকাউন্ট থেকে যায়। প্রতি উত্তরে গড়ে কত টাকা লাগছে, সিস্টেমেই দেখতে পাবেন।' },
  { q: 'কোন কোন জায়গার মেসেজে কাজ করে?', a: 'এখন Facebook Page-এর মেসেজে কাজ করে। Instagram, WhatsApp, YouTube আর ওয়েবসাইট চ্যাট তৈরি হচ্ছে।' },
];

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ASK = 4, THINK = 12, WORD = 2;

/** Counts up while playing: first the AI thinks, then its reply arrives word by word. */
function usePlay(scene: { reply: string }, playing: boolean) {
  const words = scene.reply.split(' ');
  const end = ASK + THINK + words.length * WORD;
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (!playing) return;
    if (still()) return setBeat(end);
    setBeat(0);
    let b = 0;
    const timer = setInterval(() => { setBeat(++b); if (b >= end) clearInterval(timer); }, 80);
    return () => clearInterval(timer);
  }, [scene, playing, end]);
  const replying = ASK + THINK;
  return {
    asked: beat > 0,
    thinking: beat >= ASK && beat < replying + WORD,
    steps: [beat >= ASK + THINK / 2, beat >= replying, beat >= end],
    reply: words.slice(0, Math.max(0, Math.floor((beat - replying) / WORD))).join(' '),
    done: beat >= end,
  };
}

const Wave = () => (
  <span className="wave" aria-hidden="true">{[6, 13, 9, 18, 11, 16, 7, 14, 19, 10, 15, 6, 12, 8].map((h, i) => <i key={i} style={{ height: h, animationDelay: `${i * 70}ms` }} />)}</span>
);

function Talk({ scene, play }: { scene: Scene; play: ReturnType<typeof usePlay> }) {
  return (
    <>
      {play.asked && <p className="from">{scene.voice ? <><span className="voice"><Wave /> ০:১২</span><em>“{scene.ask}”</em></> : scene.ask}</p>}
      {play.thinking && <p className="to"><Typing /></p>}
      {play.reply && <p className="to">{play.reply}{!play.done && <i className="caret" />}</p>}
    </>
  );
}

function Console() {
  const [active, setActive] = useState(0);
  const [seen, setSeen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const scene = SCENES[active];
  const play = usePlay(scene, seen);
  useEffect(() => {
    const watch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); }, { threshold: 0.3 });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="console" ref={box}>
      <div className="picks" role="group" aria-label="পরিস্থিতি বাছুন">
        {SCENES.map((s, i) => <button key={s.title} className={s.colour} aria-pressed={i === active} onClick={() => setActive(i)}>{s.title}</button>)}
      </div>
      <div className="talk">
        <p className="talk-head"><span className="avatar orange" aria-hidden="true">ন</span><strong>নকশি ঘর</strong><span>উদাহরণ</span></p>
        <div className="talk-body" key={active}><time>{scene.time}</time><Talk scene={scene} play={play} /></div>
      </div>
      <div className={`mind ${scene.colour}`}>
        <div className="mind-orb"><Orb /></div>
        <h3>AI যা করল</h3>
        <ol>{scene.steps.map((s, i) => <li key={s} className={play.steps[i] ? (i === 2 && scene.team ? 'done team' : 'done') : ''}>{s}</li>)}</ol>
      </div>
    </div>
  );
}

/** A small working copy of the start page's switch, so visitors can try it. */
function ControlSample() {
  const [on, setOn] = useState(true);
  return (
    <div className="sample">
      <div className="sample-orb"><Orb awake={on} /></div>
      <strong>AI {on ? 'জেগে আছে' : 'ঘুমাচ্ছে'}</strong>
      <p>{on ? 'মেসেজ এলে নিজেই উত্তর দিচ্ছে' : 'এখন শুধু আপনার টিম উত্তর দেবে'}</p>
      <button className="toggle" role="switch" aria-checked={on} aria-label="অটো-রিপ্লাই" onClick={() => setOn(!on)} />
      <small>চেপে দেখুন</small>
    </div>
  );
}

const FEED = [
  { from: 0, ask: 'jamdani saree ache? dam koto?', reply: 'জি আছে। ৪,৫০০ টাকা থেকে শুরু।' },
  { from: 1, ask: 'এটার লাল রং হবে?', reply: 'জি, লাল আর মেরুন দুটোই আছে।' },
  { from: 2, ask: 'ঢাকার বাইরে ডেলিভারি দেন?', reply: 'জি, সারা দেশে দিই। খরচ ১৩০ টাকা।' },
  { from: 3, ask: 'রং কত বছর থাকবে?', reply: 'এটা আমার জানা নেই। আমাদের টিমের একজন জানাবেন।' },
];
const Channel = ({ of }: { of: number }) => <svg viewBox="0 0 24 24" role="img" aria-label={CHANNELS[of].name} className={CHANNELS[of].look}><path d={CHANNELS[of].icon} /></svg>;

const ARRIVE = 6, WRITE = 24, PRESS = 8;

/** One inbox for every channel: a message arrives, the AI writes its reply in the box below, presses send and it is posted. */
function LiveInbox() {
  const [n, setN] = useState(2);
  const [beat, setBeat] = useState(0);
  const now = FEED[n % FEED.length];
  const letters = Array.from(new Intl.Segmenter('bn').segment(now.reply), (s) => s.segment);
  const typed = WRITE + letters.length, end = typed + PRESS;
  useEffect(() => {
    if (still()) return setBeat(end);
    if (beat >= end) {
      const next = setTimeout(() => { setBeat(0); setN(n + 1); }, 2600);
      return () => clearTimeout(next);
    }
    const tick = setTimeout(() => setBeat(beat + 1), 55);
    return () => clearTimeout(tick);
  }, [beat, end, n]);
  const sent = beat >= end;
  const draft = sent ? '' : letters.slice(0, Math.max(0, beat - WRITE)).join('');
  return (
    <section className="live" aria-label="উদাহরণের চ্যাট">
      <p className="live-head"><img src={icon} alt="" /><span><strong>নকশি ঘর</strong>উদাহরণের চ্যাট</span></p>
      <div className="live-body">
        {[n - 2, n - 1, n].filter((k) => k >= 0).map((k) => {
          const talk = FEED[k % FEED.length], old = k < n;
          return (
            <div key={k}>
              {(old || beat >= ARRIVE) && <p className="from"><Channel of={talk.from} />{talk.ask}</p>}
              {(old || sent) && <p className="to">{talk.reply}</p>}
            </div>
          );
        })}
      </div>
      <div className="live-write" aria-hidden="true">
        <p>{draft ? <>{draft}<i className="caret" /></> : !sent && beat >= ARRIVE ? <Typing /> : <span>উত্তর লিখুন…</span>}</p>
        <span className={!sent && beat >= typed ? 'send press' : 'send'}><svg viewBox="0 0 24 24"><path d="M4 12l16-8-6 17-3-7zM11 14l9-10" /></svg></span>
      </div>
    </section>
  );
}

/** Login, and opening the first account, on a page of their own. */
export function LoginPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="hero door">
      <HeroMind />
      <Link to="/" className="door-logo"><img src={logo} alt={`${PRODUCT}, প্রথম পেজ`} /></Link>
      <div className="hero-login">
        <div className="orb-seat" />
        <section className="login-panel"><h1>{title}</h1>{children}</section>
      </div>
    </main>
  );
}

/** `home` is the visitor's own dashboard, when they are logged in. */
export function Landing({ home }: { home?: string }) {
  return (
    <div className="landing">
      <header className="bar">
        <img className="logo" src={logo} alt={PRODUCT} />
        <nav aria-label="পেজের অংশ">
          <a href="#features">ফিচার</a>
          <a href="#how">চালু করবেন যেভাবে</a>
          <a href="#control">নিয়ন্ত্রণ</a>
          <a href="#faq">প্রশ্নোত্তর</a>
          <Link className="go" to={home ?? '/login'}>{home ? 'ড্যাশবোর্ড' : 'লগইন'}</Link>
        </nav>
      </header>
      <div className="hero">
        <HeroMind />
        <div className="pitch">
          <p className="lead">আপনি ঘুমালেও বিজনেস চলবে অটোমেশনে</p>
          <h1>সব মেসেজ এখন এক জায়গায়, <span>অটোমেশনে</span></h1>
          <ul className="channels">
            {CHANNELS.map((c) => <li key={c.name} title={c.name}><svg viewBox="0 0 24 24" role="img" aria-label={c.name} className={c.look}><path d={c.icon} /></svg>{c.look !== 'fb' && <small>শীঘ্রই</small>}</li>)}
          </ul>
          <a className="cta" href="#features">AI কী পারে দেখুন</a>
          <ul className="points">
            {POINTS.map((p) => (
              <li key={p.title} className={p.colour}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p.icon} /></svg>
                <strong>{p.title}</strong>
              </li>
            ))}
          </ul>
        </div>
        <div className="hero-login">
          <div className="orb-seat" />
          <LiveInbox />
        </div>
      </div>

      <section className="band features" id="features" aria-labelledby="features-title">
        <Net />
        <p className="eyebrow">AI যা পারে</p>
        <h2 id="features-title">মেসেজ সামলাবে AI, আপনি সামলান ব্যবসা</h2>
        <p className="sub">একই প্রশ্নের উত্তর বারবার টাইপ করা, দেরিতে দেখে কাস্টমার হারানো, রাতে ফোন হাতে বসে থাকা। এই কাজগুলো Extrain Agent নিজে করে।</p>
        <ul className="cards">
          {FEATURES.map((f) => (
            <li key={f.title} className={f.colour}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={f.icon} /></svg>
              <h3>{f.title}</h3>
              {f.soon && <em className="soon">শীঘ্রই আসছে</em>}
              <p>{f.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="band sales" aria-labelledby="sales-title">
        <Net />
        <p className="eyebrow">শীঘ্রই আসছে</p>
        <h2 id="sales-title">মেসেজ থেকে বিক্রি পর্যন্ত</h2>
        <p className="sub">উত্তর দিয়েই কাজ শেষ নয়। কে কিনতে পারে, কাকে আবার মনে করিয়ে দিতে হবে, কোন চ্যানেল থেকে বেশি সাড়া আসছে, সেটাও AI দেখবে। এই অংশটা এখন তৈরি হচ্ছে।</p>
        <div className="plans">
          <article className="teal">
            <h3>ফলো-আপ মেসেজ</h3>
            <p>তারিখ ধরে ফলো-আপ। চ্যাট পড়ে প্রতিজনকে আলাদা মেসেজ।</p>
            <ol className="follow">
              <li><b>আজ</b><span>কাস্টমার: “পরে জানাব”</span></li>
              <li><b>সেট করা তারিখে, {bn(3)} দিন পর</b><span>AI: “আপু, লাল জামদানিটা এখনো আছে। রেখে দেব?”</span></li>
              <li><b>একসাথে সবাইকে</b><span>তারিখ বা তালিকা বেছে এক ক্লিকে ফলো-আপ</span></li>
            </ol>
          </article>
          <article className="violet">
            <h3>কার আগ্রহ কত %</h3>
            <p>প্রতিজনের আগ্রহ নোট থাকবে, আর তার রিপোর্ট পাবেন।</p>
            <ul className="meters">{LEADS.map((l) => <li key={l.name} className={l.colour}><span>{l.name}<b>{bn(l.level)}%</b></span><i style={{ width: `${l.level}%` }} /><small>{l.note}</small></li>)}</ul>
          </article>
          <article className="sky">
            <h3>চ্যানেল অনুযায়ী হিসাব</h3>
            <p>কোথা থেকে কত মেসেজ এল, এক নজরে অ্যানালিটিক্স।</p>
            <ul className="meters">{SHARES.map((s) => <li key={s.name} className={s.colour}><span>{s.name}<b>{bn(s.part)}%</b></span><i style={{ width: `${s.part * 2}%` }} /></li>)}</ul>
          </article>
        </div>
        <p className="note">উপরের নাম আর সংখ্যাগুলো বোঝানোর জন্য উদাহরণ।</p>
      </section>

      <section className="band" aria-labelledby="try-title">
        <Net />
        <p className="eyebrow">AI-কে কাজে দেখুন</p>
        <h2 id="try-title">কোন মেসেজে AI কী করে</h2>
        <p className="sub">একটা পরিস্থিতি বেছে নিন। উদাহরণ হিসেবে একটা শাড়ির দোকান।</p>
        <Console />
      </section>

      <section className="band how" id="how" aria-labelledby="how-title">
        <Net />
        <p className="eyebrow">শুরু করা</p>
        <h2 id="how-title">চালু করতে তিনটা কাজ</h2>
        <p className="sub">কোনো কোড লিখতে হয় না। কোনটা বাকি আছে, সিস্টেম নিজেই দেখিয়ে দেয়।</p>
        <ol className="steps">{STEPS.map((s, i) => <li key={s.title} className={`c${i}`}><b aria-hidden="true">{(i + 1).toLocaleString('bn-BD')}</b><h3>{s.title}</h3><p>{s.text}</p></li>)}</ol>
      </section>

      <section className="band control" id="control" aria-labelledby="control-title">
        <Net />
        <ControlSample />
        <div>
          <p className="eyebrow">নিয়ন্ত্রণ</p>
          <h2 id="control-title">হাল থাকে আপনার হাতে</h2>
          <dl>{CONTROL.map((c) => <div key={c.title} className={c.colour}><dt>{c.title}</dt><dd>{c.text}</dd></div>)}</dl>
        </div>
      </section>

      <section className="band own" aria-labelledby="own-title">
        <Net />
        <p className="eyebrow">নিরাপত্তা</p>
        <h2 id="own-title">আপনার ব্যবসার তথ্য আপনার কাছেই</h2>
        <p className="sub">প্রতিটা ব্যবসার জন্য আলাদা করে বসানো হয়। অন্য কারও সাথে এক সিস্টেমে মেশানো হয় না।</p>
        <ul className="owns">{OWN.map((o, i) => <li key={o.title} className={`c${i}`}><h3>{o.title}</h3><p>{o.text}</p></li>)}</ul>
        <p className="note">উত্তর লেখার জন্য মেসেজ আর আপনার দেওয়া তথ্য AI সেবার কাছে যায়।</p>
      </section>

      <section className="band faq" id="faq" aria-labelledby="faq-title">
        <Net />
        <p className="eyebrow">প্রশ্নোত্তর</p>
        <h2 id="faq-title">যা জানতে চাইতে পারেন</h2>
        <div>{FAQ.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
      </section>

      <section className="close" aria-labelledby="close-title">
        <Net />
        <h2 id="close-title">পরের মেসেজটার উত্তর AI দিক</h2>
        <p>তথ্য দিন, পরীক্ষা করুন, তারপর চালু করুন।</p>
        <Link to={home ?? '/login'}>{home ? 'ড্যাশবোর্ডে যান' : 'শুরু করুন'}</Link>
      </section>
      <Mascot />
      <footer><span>{PRODUCT}</span><span>Extrain Web-এর তৈরি</span></footer>
    </div>
  );
}
