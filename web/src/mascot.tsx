import { useEffect, useRef, useState } from 'react';

import { answer, type Answer } from './talk.ts';

/** The browser's own speech-to-text; TypeScript has no types for it, and some browsers do not have it. */
interface Ear { lang: string; start: () => void; abort: () => void; onresult: (e: { results: { transcript: string }[][] }) => void; onerror: (e: { error: string }) => void; onend: () => void }
const EarKind = (window as unknown as Record<string, (new () => Ear) | undefined>).SpeechRecognition ?? (window as unknown as Record<string, (new () => Ear) | undefined>).webkitSpeechRecognition;

const STAR = 'M0-15L4.400-5.500L14.500-4.600L6.800 2.200L9 12.100L0 6.900L-9 12.100L-6.800 2.200L-14.500-4.600L-4.400-5.500Z';
const HEART = 'M0 8C-13 0-7-12 0-5C7-12 13 0 0 8Z';

type Face = 'normal' | 'talk' | 'kiss' | 'happy' | 'wow' | 'laugh' | 'cry' | 'yawn' | 'sleep' | 'love' | 'wink';
type Act = '' | 'wave' | 'wand' | 'dance' | 'flip' | 'message';
interface Show { face: Face; act?: Act; say: string; ms: number }
/** Its acts, played one after another for as long as the page is open. */
const SHOWS: Show[] = [
  { face: 'happy', act: 'wave', say: '👋', ms: 2600 },
  { face: 'kiss', say: '😘', ms: 2600 },
  { face: 'wow', say: '😮', ms: 2200 },
  { face: 'happy', act: 'wand', say: '✨', ms: 3000 },
  { face: 'laugh', say: '😂', ms: 2400 },
  { face: 'happy', act: 'message', say: '✅', ms: 3000 },
  { face: 'yawn', say: '🥱', ms: 2600 },
  { face: 'sleep', say: '', ms: 3600 },
  { face: 'wow', act: 'flip', say: '😳', ms: 2400 },
  { face: 'happy', act: 'dance', say: '🎵', ms: 3200 },
  { face: 'cry', say: '😢', ms: 2800 },
  { face: 'love', say: '🥰', ms: 2800 },
  { face: 'wink', act: 'wave', say: '😉', ms: 2600 },
];

/** Little robot noises made in the browser: each row is [from Hz, to Hz, start second, length]. */
const NOISES: Partial<Record<Face, number[][]>> = {
  wow: [[380, 980, 0, 0.22], [980, 640, 0.22, 0.34]],
  laugh: [0, 1, 2, 3, 4].map((i) => [820 - i * 45, 560 - i * 35, i * 0.14, 0.1]),
  cry: [[720, 460, 0, 0.34], [640, 400, 0.42, 0.34], [560, 300, 0.84, 0.6]],
  happy: [[660, 700, 0, 0.1], [880, 930, 0.11, 0.1], [1180, 1320, 0.22, 0.24]],
  yawn: [[320, 620, 0, 0.6], [620, 230, 0.6, 0.9]],
  sleep: [[180, 260, 0, 0.7], [260, 170, 0.9, 0.7]],
  love: [[780, 790, 0, 0.18], [1040, 1060, 0.18, 0.4]],
  wink: [[900, 1500, 0, 0.14]],
  kiss: [[500, 1900, 0.35, 0.09], [1700, 700, 0.45, 0.07]],
};
function play(ctx: AudioContext, face: Face) {
  for (const [from, to, start, length] of NOISES[face] ?? []) {
    const tone = ctx.createOscillator(), loud = ctx.createGain(), at = ctx.currentTime + start;
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + length);
    loud.gain.setValueAtTime(0.0001, at);
    loud.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
    loud.gain.exponentialRampToValueAtTime(0.0001, at + length);
    tone.connect(loud).connect(ctx.destination);
    tone.start(at);
    tone.stop(at + length);
  }
}
const MUTE = 'mascot-muted';

/**
 * The logo's robot as a small cute helper. It keeps acting out feelings and tricks, watches the pointer, runs to where
 * the visitor clicks, and steps aside to the edge when the page is scrolled. Decoration only: clicks pass through it,
 * sound follows a click only, and it stands still for people who ask for less motion.
 */
export function Mascot() {
  const box = useRef<HTMLDivElement>(null);
  const trail = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const muted = useRef(false);
  const [quiet, setQuiet] = useState(() => localStorage.getItem(MUTE) === '1');
  useEffect(() => { muted.current = quiet; localStorage.setItem(MUTE, quiet ? '1' : '0'); }, [quiet]);
  const [chat, setChat] = useState<{ heard: string; reply: string } | null>(null);
  const [listening, setListening] = useState(false);
  const robot = useRef({ listen: () => {}, reply: (_: Answer) => {} });
  const ear = useRef<Ear | null>(null);
  function talk() {
    if (ear.current) return ear.current.abort();
    speechSynthesis?.cancel();
    if (!EarKind) return setChat({ heard: '', reply: 'এই ব্রাউজারে কথা শোনা যায় না। Chrome বা Edge দিয়ে খুলুন।' });
    const hearing = new EarKind();
    let got = false;
    hearing.lang = 'bn-BD';
    hearing.onresult = (e) => {
      got = true;
      const heard = e.results[0][0].transcript, back = answer(heard);
      setChat({ heard, reply: back.say });
      robot.current.reply(back);
    };
    hearing.onerror = (e) => {
      got = true;
      setChat({ heard: '', reply: e.error === 'not-allowed' ? 'মাইক ব্যবহারের অনুমতি দিন, তারপর আবার চাপুন।' : 'শুনতে পাইনি। আবার চাপ দিয়ে বলুন।' });
      robot.current.reply({ face: 'cry', say: '' });
    };
    hearing.onend = () => {
      ear.current = null;
      setListening(false);
      if (!got) { setChat(null); robot.current.reply({ face: 'happy', say: '' }); }
    };
    ear.current = hearing;
    setListening(true);
    setChat({ heard: '', reply: 'শুনছি… বলুন' });
    robot.current.listen();
    hearing.start();
  }
  useEffect(() => () => { ear.current?.abort(); speechSynthesis?.cancel(); }, []);
  useEffect(() => {
    const el = box.current!;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // It starts on the right.
    let x = innerWidth - 70, y = innerHeight - 10, tx = x, ty = y, speed = 0, clicked = false;
    let frame = 0, last = 0, since = 0, timer = 0, turn = 0, aside = false;
    let sound: AudioContext | null = null;
    const inX = (v: number) => Math.min(innerWidth - el.offsetWidth / 2 - 4, Math.max(el.offsetWidth / 2 + 4, v));
    const inY = (v: number) => Math.min(innerHeight - 6, Math.max(el.offsetHeight + 4, v));
    const place = () => {
      el.style.transform = `translate(${x - el.offsetWidth / 2}px, ${y - el.offsetHeight}px)`;
      // The words stay on the screen when it stands near an edge.
      el.dataset.edge = x < 150 ? 'left' : x > innerWidth - 150 ? 'right' : '';
    };
    const star = () => {
      const s = document.createElement('i');
      s.style.left = `${x + (Math.random() - 0.5) * el.offsetWidth * 0.8}px`;
      s.style.top = `${y - 14 - Math.random() * el.offsetHeight * 0.7}px`;
      s.style.color = ['#2fe0d2', '#ffa62b', '#a78bfa', '#ff7ab6'][Math.floor(Math.random() * 4)];
      s.onanimationend = () => s.remove();
      trail.current!.append(s);
    };
    const look = (face: Face, act: Act = '', say = '') => {
      el.dataset.face = face;
      el.dataset.act = act;
      el.dataset.say = say;
      bubble.current!.textContent = say;
    };
    /** Plays the next act, then waits a moment and carries on: another act, or now and then a stroll. */
    const perform = (loud: boolean) => {
      const show = SHOWS[turn++ % SHOWS.length];
      el.dataset.mood = 'idle';
      look(show.face, show.act, show.say);
      if (loud && sound && !muted.current) play(sound, show.face);
      if (show.act === 'wand' || show.face === 'wow') for (let i = 0; i < 14; i++) star();
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        look('normal');
        timer = window.setTimeout(() => {
          if (!aside && turn % 4 === 0) go(innerWidth * (0.75 + Math.random() * 0.25), innerHeight - 10, 170, false);
          else perform(false);
        }, 2500);
      }, show.ms);
    };
    const step = (now: number) => {
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now; since += seconds;
      const dx = tx - x, dy = ty - y, far = Math.hypot(dx, dy), move = speed * seconds;
      if (far <= move) { x = tx; y = ty; place(); perform(clicked); return; }
      x += (dx / far) * move; y += (dy / far) * move;
      place();
      if (since > (clicked ? 0.05 : 0.16)) { since = 0; star(); }
      frame = requestAnimationFrame(step);
    };
    const go = (toX: number, toY: number, pace: number, byClick: boolean) => {
      el.classList.toggle('aside', aside);
      tx = inX(toX); ty = inY(toY); speed = pace; clicked = byClick;
      el.dataset.mood = 'run';
      look('normal');
      el.style.setProperty('--face', tx < x ? '-1' : '1');
      clearTimeout(timer); cancelAnimationFrame(frame);
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    // `detail` is 0 for a click made with the keyboard, which has no place on the screen.
    const press = (e: MouseEvent) => {
      if (!e.detail || (e.target as Element).closest('.mascot-tools')) return;
      // Browsers allow sound only after the visitor has clicked.
      sound ??= new AudioContext();
      void sound.resume();
      aside = false;
      // A click on the robot itself asks for the next act instead of sending it anywhere.
      if (Math.hypot(e.clientX - x, e.clientY - (y - el.offsetHeight / 2)) < el.offsetHeight / 2) { cancelAnimationFrame(frame); perform(true); return; }
      go(e.clientX, e.clientY + el.offsetHeight / 2, 620, true);
    };
    const scroll = () => {
      if (aside) return;
      aside = true;
      go(innerWidth, innerHeight - 10, 260, false);
    };
    const watch = (e: PointerEvent) => {
      const dx = e.clientX - x, dy = e.clientY - (y - el.offsetHeight * 0.65), far = Math.hypot(dx, dy) || 1;
      el.style.setProperty('--lx', `${(dx / far) * 5 * Number(el.style.getPropertyValue('--face') || 1)}px`);
      el.style.setProperty('--ly', `${(dy / far) * 4}px`);
    };
    const hold = () => { clearTimeout(timer); cancelAnimationFrame(frame); el.dataset.mood = 'idle'; };
    const resume = (after: number) => { clearTimeout(timer); if (!calm) timer = window.setTimeout(() => perform(false), after); };
    robot.current = {
      listen: () => { hold(); look('wow', '', '👂'); },
      reply: ({ face, say }) => {
        hold();
        // Speaks only with a Bengali voice; without one the words are on screen and it makes its robot noise.
        const voice = say && !muted.current ? speechSynthesis?.getVoices().find((v) => v.lang.toLowerCase().startsWith('bn')) : undefined;
        const after = () => { look(face); resume(2600); };
        if (!voice) {
          if (say && !muted.current) { sound ??= new AudioContext(); play(sound, face); }
          return after();
        }
        const words = new SpeechSynthesisUtterance(say);
        words.voice = voice; words.lang = voice.lang; words.pitch = 1.4;
        words.onend = words.onerror = after;
        look('talk', 'wave', '💬');
        speechSynthesis.speak(words);
      },
    };
    const resize = () => { x = tx = inX(x); y = ty = inY(y); place(); };
    place();
    addEventListener('resize', resize);
    if (!calm) {
      addEventListener('click', press);
      addEventListener('scroll', scroll, { passive: true });
      addEventListener('pointermove', watch, { passive: true });
      perform(false);
    }
    return () => {
      cancelAnimationFrame(frame); clearTimeout(timer); void sound?.close();
      removeEventListener('click', press); removeEventListener('scroll', scroll); removeEventListener('pointermove', watch); removeEventListener('resize', resize);
    };
  }, []);

  return (
    <>
      <div aria-hidden="true">
        <div className="mascot-trail" ref={trail} />
        <div className="mascot" ref={box} data-mood="idle" data-face="normal" data-act="" data-say="">
          <div className="m-say" ref={bubble} />
          <svg viewBox="0 0 150 156">
            <ellipse className="m-shadow" cx="64" cy="149" rx="30" ry="4.500" />
            <g className="m-all">
              <g className="m-leg one"><path className="m-limb" d="M53 122v18" /><ellipse className="m-shoe" cx="49" cy="143" rx="11" ry="7" /></g>
              <g className="m-leg two"><path className="m-limb" d="M75 122v18" /><ellipse className="m-shoe" cx="79" cy="143" rx="11" ry="7" /></g>
              <g className="m-arm one"><path className="m-limb" d="M47 101Q35 105 31 115" /><circle className="m-hand" cx="30" cy="117" r="7" /></g>
              <rect className="m-body" x="42" y="88" width="44" height="40" rx="20" />
              <ellipse className="m-belly" cx="64" cy="110" rx="14" ry="12" />
              <g transform="translate(64 110)"><path className="m-heart" d={HEART} /></g>
              <g className="m-head">
                <path className="m-band" d="M24 50C20-4 108-4 104 50" />
                <ellipse className="m-skull" cx="64" cy="54" rx="41" ry="38" />
                <ellipse className="m-shine" cx="48" cy="28" rx="13" ry="6" transform="rotate(-28 48 28)" />
                <rect className="m-visor" x="31" y="39" width="66" height="42" rx="20" />
                <g className="m-look">
                  <g className="f-normal f-wow f-talk">
                    <g className="m-eyes">
                      <ellipse cx="49" cy="57" rx="8.500" ry="10.500" /><ellipse cx="79" cy="57" rx="8.500" ry="10.500" />
                      <g className="m-glints"><circle cx="52" cy="53" r="3.400" /><circle cx="82" cy="53" r="3.400" /><circle cx="46.500" cy="62" r="1.600" /><circle cx="76.500" cy="62" r="1.600" /></g>
                    </g>
                  </g>
                  <g className="f-wink f-kiss">
                    <ellipse className="m-eye" cx="49" cy="57" rx="8.500" ry="10.500" /><circle className="m-glint" cx="52" cy="53" r="3.400" />
                    <path className="m-line" d="M71 58q8-10 16 0" />
                  </g>
                  <path className="m-line f-normal f-wink" d="M57 70q7 7 14 0" />
                  <path className="m-open f-kiss" d="M60 68q9 0 5 5q4 5-5 5q4-5 0-10z" />
                  <ellipse className="m-open m-chat f-talk" cx="64" cy="72.500" rx="6" ry="6" />
                  <ellipse className="m-open f-wow" cx="64" cy="73.500" rx="5" ry="6" />
                  <path className="m-line f-happy" d="M41 60q8-13 16 0M71 60q8-13 16 0" />
                  <path className="m-open f-happy f-love" d="M55 68h18q-2 11-9 11t-9-11z" />
                  <path className="m-line f-laugh" d="M43 50l12 7-12 7M85 50l-12 7 12 7" />
                  <path className="m-open f-laugh m-chuckle" d="M52 67h24q-2 14-12 14t-12-14z" />
                  <path className="m-line f-cry" d="M41 55q8 8 16 0M71 55q8 8 16 0M56 76q8-8 16 0" />
                  <path className="m-tear f-cry" d="M49 63q6 9 0 12q-6-3 0-12z" /><path className="m-tear late f-cry" d="M79 63q6 9 0 12q-6-3 0-12z" />
                  <path className="m-line f-yawn f-sleep" d="M41 56q8 7 16 0M71 56q8 7 16 0" />
                  <ellipse className="m-open m-gape f-yawn" cx="64" cy="71" rx="8" ry="9" />
                  <ellipse className="m-open m-snore f-sleep" cx="64" cy="72" rx="3.500" ry="3.500" />
                  <g className="f-love"><g transform="translate(49 57)"><path className="m-love" d={HEART} /></g><g transform="translate(79 57)"><path className="m-love" d={HEART} /></g></g>
                </g>
                <ellipse className="m-blush" cx="38" cy="70" rx="6" ry="3.800" /><ellipse className="m-blush" cx="90" cy="70" rx="6" ry="3.800" />
                <rect className="m-ear" x="14" y="42" width="15" height="27" rx="7.500" /><circle className="m-dot" cx="21.500" cy="55.500" r="3.500" />
                <rect className="m-ear" x="99" y="42" width="15" height="27" rx="7.500" /><circle className="m-dot" cx="106.500" cy="55.500" r="3.500" />
              </g>
              <g className="m-arm two">
                <path className="m-limb" d="M81 101Q93 105 99 94" />
                <g className="a-wand">
                  <path className="m-stick" d="M97 101L124 68" />
                  <g transform="translate(129 60)"><circle className="m-halo" r="22" /><path className="m-star" d={STAR} /></g>
                </g>
                <circle className="m-hand" cx="100" cy="92" r="7" />
              </g>
              <g className="a-message"><g className="m-mail"><rect x="4" y="92" width="32" height="22" rx="4" /><path d="M5 95l15 11 15-11" /></g></g>
            </g>
            <g className="f-kiss m-kisses"><g transform="translate(64 74)"><path d={HEART} /></g><g transform="translate(64 74)"><path d={HEART} /></g><g transform="translate(64 74)"><path d={HEART} /></g></g>
            <g className="f-sleep m-zzz"><text x="104" y="34">z</text><text x="117" y="20">z</text><text x="132" y="5">Z</text></g>
            <g className="f-love m-hearts"><g transform="translate(14 30)"><path d={HEART} /></g><g transform="translate(122 22) scale(.8)"><path d={HEART} /></g><g transform="translate(134 66) scale(.6)"><path d={HEART} /></g></g>
          </svg>
        </div>
      </div>
      <div className="mascot-tools">
        {chat && (
          <div className="mascot-chat" role="status">
            {chat.heard && <p className="you">{chat.heard}</p>}
            <p>{chat.reply}</p>
            <button aria-label="বন্ধ করুন" onClick={() => { speechSynthesis?.cancel(); ear.current?.abort(); setChat(null); }}>×</button>
          </div>
        )}
        <button className={listening ? 'mascot-mic on' : 'mascot-mic'} aria-pressed={listening} onClick={talk}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM5.500 11a6.500 6.500 0 0013 0M12 17.500V21" /></svg>
          {listening ? 'শুনছি…' : 'কথা বলুন'}
        </button>
        <button className="mascot-sound" aria-pressed={!quiet} aria-label="রোবটের শব্দ" title={quiet ? 'শব্দ চালু করুন' : 'শব্দ বন্ধ করুন'} onClick={() => setQuiet(!quiet)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={quiet ? 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6' : 'M4 9h4l5-4v14l-5-4H4zM17 8.500a5 5 0 010 7M19.500 6a9 9 0 010 12'} /></svg>
        </button>
      </div>
    </>
  );
}
