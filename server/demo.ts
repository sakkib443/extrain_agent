import { HANDOVER_TEXT, type AiReply, type HistoryItem } from './ai.ts';
import { templatesOf, type Settings } from './settings.ts';

/**
 * Demo mode: answers without any AI account, by matching the customer's words against the
 * business information. It is only for trying the system on one's own computer: it never
 * answers real customers, and it is not offered on a server.
 */
export const DEMO_MODEL = 'demo';

/** Banglish and English words customers often use, mapped to the Bengali the information is written in. */
const SAME: Record<string, string[]> = {
  dam: ['দাম'], daam: ['দাম'], price: ['দাম'], koto: ['কত', 'দাম'], kto: ['কত', 'দাম'], taka: ['টাকা'], tk: ['টাকা'], cost: ['খরচ'],
  delivery: ['ডেলিভারি'], dalivery: ['ডেলিভারি'], charge: ['চার্জ', 'খরচ'], order: ['অর্ডার'],
  website: ['ওয়েবসাইট'], site: ['ওয়েবসাইট'], web: ['ওয়েবসাইট'], app: ['অ্যাপ'], design: ['ডিজাইন'], logo: ['লোগো'],
  din: ['দিন'], somoy: ['সময়'], time: ['সময়'], koydin: ['দিন'], lage: ['লাগে'], lagbe: ['লাগবে'],
  ache: ['আছে'], ase: ['আছে'], available: ['আছে'], stock: ['স্টক', 'আছে'],
  payment: ['পেমেন্ট'], bkash: ['বিকাশ'], nagad: ['নগদ'], cash: ['ক্যাশ'],
  address: ['ঠিকানা'], thikana: ['ঠিকানা'], location: ['ঠিকানা'], kothay: ['কোথায়'], office: ['অফিস'],
  phone: ['ফোন'], number: ['নম্বর', 'ফোন'], call: ['কল', 'ফোন'], whatsapp: ['হোয়াটসঅ্যাপ'],
  size: ['সাইজ'], color: ['রং'], rong: ['রং'], warranty: ['ওয়ারেন্টি'], guarantee: ['গ্যারান্টি'], return: ['ফেরত'],
  discount: ['ছাড়', 'ডিসকাউন্ট'], demo: ['ডেমো'], sample: ['ডেমো', 'নমুনা'], kaj: ['কাজ'], work: ['কাজ'], portfolio: ['কাজ', 'ডেমো'],
  ecommerce: ['কমার্স'], commerce: ['কমার্স'], shop: ['কমার্স', 'দোকান'], business: ['বিজনেস'], service: ['সার্ভিস'], domain: ['ডোমেইন'], hosting: ['হোস্টিং'], offer: ['অফার'], khola: ['খোলা'], open: ['খোলা'], bondho: ['বন্ধ'],
};
/** Words that say nothing about the topic. */
const EMPTY = new Set(['আমি', 'আমার', 'আপনি', 'আপনার', 'আপনাদের', 'কি', 'কী', 'এটা', 'ওটা', 'এর', 'আর', 'ও', 'না', 'হবে', 'করে', 'করতে', 'জন্য', 'একটা', 'ভাই', 'আপু',
  'ami', 'amar', 'apni', 'apnar', 'apnader', 'ki', 'eta', 'ar', 'na', 'hobe', 'kore', 'korte', 'jonno', 'ekta', 'vai', 'bhai', 'apu', 'the', 'is', 'a', 'of', 'to', 'please', 'plz']);

const COMPLAINT = /ভাঙা|ভাঙ্গা|নষ্ট|খারাপ|বাজে|প্রতারণা|প্রতারক|ঠকা|ফেরত চাই|টাকা ফেরত|রাগ|জঘন্য|ফালতু|kharap|baje|nosto|vanga|bhanga|fraud|refund|worst|batpar|faltu/i;
const IS_HUMAN = /(তুমি|আপনি|tumi|apni) (কি|কী|ki) (মানুষ|রোবট|বট|manush|robot|bot)|are you (a )?(human|bot|robot)/i;
const PERSON = /[0-9০-৯][0-9০-৯,]*\s*(টাকায়|টাকাতে|takay|takai|taka te)|ডিসকাউন্ট|ছাড় দে|ছাড় হবে|discount|offer den|কারো সাথে কথা|ম্যানেজার|কল দিন|ফোন দিন|অর্ডার কর|অর্ডার দিত|নিতে চাই|কিনতে চাই|কম হবে|কমানো|দামাদামি|বাতিল|manush|manager|call den|order kor|order dibo|order dite|nite chai|kinte chai|kom hobe|komano|cancel/i;
const GREETING = /^(হাই|হ্যালো|হেলো|আসসালামু|সালাম|শুভ|hi|hello|hey|salam|assalamu)/i;
const THANKS = /^(ধন্যবাদ|থ্যাংকস|ঠিক আছে|আচ্ছা|ওকে|ok|okay|thanks|thank you|tnx|thx|accha|achha|thik ache)[\s!.।]*$/i;
const RUDE = /শালা|কুত্তা|হারামি|বলদ|ফালতু লোক|বাটপার|stupid|idiot|fuck|shala|kutta|harami|boldo/i;
const SMALL_TALK = /কেমন আছ|কেমন আছেন|কি অবস্থা|কী অবস্থা|কি খবর|কী খবর|ভালো আছ|kemon ach|kmn ach|ki obo?st?ha|ki khobor|ki khbr|valo ach|bhalo ach|how are you/i;
const WANTS = /লাগবে|চাই|দরকার|বানাতে|বানিয়ে|করাতে|lagbe|chai|dorkar|banate|baniye|korate|need|want/i;
/** Everything a plain greeting may contain. */
const GREETING_WORDS = /আসসালামু আলাইকুম|আসসালামুআলাইকুম|আস্সালামু আলাইকুম|সালাম|হাই|হ্যালো|হেলো|শুভ সকাল|শুভ সন্ধ্যা|কেমন আছেন|কেমন আছো|কেমন আছিস|কি অবস্থা|কী অবস্থা|কি খবর|কী খবর|ভালো আছেন|ধন্যবাদ|থ্যাংকস|ঠিক আছে|আচ্ছা|ওকে|স্যার|ভাই|ভাইয়া|আপু|মামা|মামু|assalamu ?alaikum|assalamualaikum|salam|hi|hello|hey|kemon ach(en|o)|kmn ach(en|o)|ki obo?st?ha|ki khobor|valo achen|bhalo achen|how are you|thanks|thank you|ok|okay|thik ache|accha|achha|sir|vai|bhai|vaiya|apu|mama|mamu/giu;
const ASKS_PRICE = /দাম|কত|টাকা|খরচ|চার্জ|price|dam|daam|koto|kto|taka|cost|charge/i;

function words(text: string): string[] {
  const out: string[] = [];
  // Keyboards write য় and ড় in two different ways; NFC makes them the same.
  for (const w of text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (w.length < 2 || EMPTY.has(w)) continue;
    out.push(w, ...(SAME[w] ?? []));
  }
  return out;
}

/** Bengali adds endings to words (দামটা, ওয়েবসাইটের), so a shared start of three letters or more counts. */
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
/** Words in almost every question; they help a match but cannot make one alone. */
const COMMON = new Set(['কত', 'দাম', 'টাকা', 'খরচ', 'লাগে', 'লাগবে', 'দিন', 'সময়', 'আছে', 'দেন', 'করেন', 'হয়', 'কেমন', 'কীভাবে', 'কিভাবে',
  'koto', 'kto', 'dam', 'daam', 'price', 'taka', 'tk', 'cost', 'din', 'koydin', 'somoy', 'time', 'lage', 'lagbe', 'ache', 'ase', 'den', 'koren', 'kivabe', 'kemon']);
function score(question: string[], text: string): number {
  const target = words(text);
  return [...new Set(question.filter((q) => target.some((t) => alike(q, t))))].reduce((sum, q) => sum + (COMMON.has(q) ? 0.3 : 1), 0);
}

/** "প্রশ্ন: ... উত্তর: ..." pairs; an answer may run over several lines. Without that shape, every line is its own answer. */
function pairs(faq: string): { q: string; a: string }[] {
  const lines = faq.split('\n');
  const ASK = /^\s*(?:প্রশ্ন|Q|question)\s*[:：-]\s*(.*)$/i, ANSWER = /^\s*(?:উত্তর|A|answer)\s*[:：-]\s*(.*)$/i;
  if (!lines.some((l) => ASK.test(l))) return lines.map((l) => l.trim()).filter(Boolean).map((l) => ({ q: l, a: l }));
  const found: { q: string; a: string[] }[] = [];
  let q = '', inAnswer = false;
  for (const line of lines) {
    const ask = line.match(ASK), answer = line.match(ANSWER);
    if (ask) { q = ask[1]; inAnswer = false; }
    else if (answer && q) { found.push({ q, a: [answer[1]] }); inAnswer = true; }
    else if (inAnswer) found.at(-1)!.a.push(line.trimEnd());
  }
  return found.map((p) => ({ q: p.q, a: p.a.join('\n').trim() })).filter((p) => p.a);
}

const reply = (text: string, extra: Partial<AiReply> = {}): AiReply =>
  ({ reply: text, needsHuman: false, reason: '', complaint: '', media: [], costUsd: 0, ...extra });

const greetingReply = (text: string, nudge: string) =>
  `${/সালাম|salam/i.test(text) ? 'ওয়ালাইকুম আসসালাম' : 'আসসালামু আলাইকুম'} স্যার, কেমন আছেন? ${nudge}`;
const smallTalkReply = (nudge: string) => `জি স্যার, আলহামদুলিল্লাহ ভালো আছি। আপনি কেমন আছেন? ${nudge}`;
const nudgeOf = (settings: Settings) => (settings.get('nudge') || 'আপনাকে কীভাবে সাহায্য করতে পারি?').normalize('NFC').replace(/^\s*স্যার,?\s*/, '');

/**
 * Greetings, "how are you" and thanks with nothing else in them are answered without the AI,
 * which costs nothing. Anything more goes to the AI.
 */
export function quickReply(settings: Settings, history: HistoryItem[]): AiReply | null {
  const lastAnswer = history.findLastIndex((h) => h.from !== 'customer');
  const fresh = history.slice(lastAnswer + 1).filter((h) => h.from === 'customer');
  if (!fresh.length || fresh.some((h) => h.media || h.text.endsWith('(not readable)'))) return null;
  const text = fresh.map((h) => h.text).join(' ').normalize('NFC').trim();
  const rest = text.replace(GREETING_WORDS, ' ').replace(/[\s,.!?।🙂😊👋❤️🥰]+/gu, '');
  if (rest) return null;
  if (THANKS.test(text)) return lastAnswer >= 0 ? reply('') : null;
  if (SMALL_TALK.test(text)) return reply(smallTalkReply(nudgeOf(settings)));
  if (GREETING.test(text)) return reply(greetingReply(text, nudgeOf(settings)));
  return null;
}

export function demoReply(settings: Settings, history: HistoryItem[]): AiReply {
  const lastAnswer = history.findLastIndex((h) => h.from !== 'customer');
  const fresh = history.slice(lastAnswer + 1).filter((h) => h.from === 'customer');
  const text = fresh.map((h) => h.text).join('\n').normalize('NFC').trim();
  const k = Object.fromEntries(Object.entries(settings.getMany(['businessName', 'services', 'faq', 'phone', 'address', 'nudge'])).map(([key, v]) => [key, v.normalize('NFC')])) as Record<'businessName' | 'services' | 'faq' | 'phone' | 'address' | 'nudge', string>;
  // The replies below already say স্যার once.
  const nudge = (k.nudge || 'আপনাকে কীভাবে সাহায্য করতে পারি?').replace(/^\s*স্যার,?\s*/, '');

  if (fresh.some((h) => h.media || h.text.endsWith('(not readable)'))) {
    return reply('দুঃখিত, ভয়েস বা ছবি এখন বুঝতে পারছি না। একটু লিখে জানাবেন?', { needsHuman: true, reason: 'ভয়েস বা ছবি পাঠিয়েছেন, ডেমো মোডে বোঝা যায় না' });
  }
  if (!text) return reply('');
  if (COMPLAINT.test(text)) {
    return reply('দুঃখিত, আপনার অসুবিধার জন্য। আমাদের টিমের একজন বিষয়টা দেখে আপনাকে জানাবেন।', { needsHuman: true, complaint: 'কাস্টমার অসন্তুষ্ট বা সমস্যার কথা বলেছেন', reason: 'কাস্টমার অভিযোগ করেছেন' });
  }
  if (IS_HUMAN.test(text)) return reply(`আমি ${k.businessName}-এর AI সহকারী। দরকার হলে আমাদের টিমের একজনও আপনার সাথে কথা বলবেন। কীভাবে সাহায্য করতে পারি?`);
  if (PERSON.test(text)) {
    return reply('জি, আমাদের টিমের একজন আপনার সাথে যোগাযোগ করবেন।', {
      needsHuman: true, reason: 'অর্ডার, দামাদামি বা মানুষের সাথে কথা বলতে চেয়েছেন',
      ...(/order|অর্ডার|টাকায়|ছাড়|ডিসকাউন্ট|discount/i.test(text) ? { lead: { need: text.slice(0, 120), budget: '' } } : {}),
    });
  }
  if (THANKS.test(text)) return reply('');
  if (SMALL_TALK.test(text)) return reply(smallTalkReply(nudge));

  const question = words(text);
  const answers = [...pairs(k.faq), ...templatesOf(settings).map((t) => ({ q: `${t.name} ${t.when}`, a: t.text.trim() }))];
  const best = answers.map((p) => ({ ...p, n: score(question, p.q) })).sort((a, b) => b.n - a.n)[0] ?? { a: '', n: 0 };
  const services = k.services.split('\n').map((l) => l.trim()).filter(Boolean);
  const priced = ASKS_PRICE.test(text) ? services.map((l) => ({ l, n: score(question, l) })).filter((s) => s.n >= 1) : [];
  const top = Math.max(0, ...priced.map((s) => s.n));
  if (top && top >= best.n) return reply(priced.filter((s) => s.n === top).slice(0, 4).map((s) => s.l).join('\n'));
  // Someone who wants a new job done is a lead: give the price if there is one, and bring in the team.
  const known = words([k.businessName, k.services, k.faq, settings.get('about'), ...answers.map((a) => a.q)].join('\n').normalize('NFC'));
  const onTopic = question.some((q) => !COMMON.has(q) && known.some((t) => alike(q, t)));
  if (onTopic && WANTS.test(text) && best.n < 2 && !ASKS_PRICE.test(text) && !/[?？]|কত|কবে|কীভাবে|কিভাবে|কী |কি |koto|kobe|koydin|kivabe|\bki\b/i.test(text) && !/ডেমো|demo|দেখতে|দেখান|dekh/i.test(text)) {
    const price = pairs(k.faq).find((p) => /দাম|খরচ/.test(p.q))?.a;
    return reply(`জি স্যার, আমাদের টিমের একজন আপনার সাথে কথা বলে বিস্তারিত জানাবেন।${price ? `\n${price}` : ''}`, { needsHuman: true, reason: `নতুন কাজে আগ্রহী: ${text.slice(0, 120)}`, lead: { need: text.slice(0, 120), budget: '' } });
  }
  // A question made only of everyday words ("koydin lagbe?") still has an answer when one fits.
  if (best.n >= 1 || (best.n > 0 && question.every((q) => COMMON.has(q)))) return reply(best.a);
  if (ASKS_PRICE.test(text) && services.length) return reply(services.slice(0, 4).join('\n'));
  if (/ঠিকানা|কোথায়|address|thikana|location|kothay/i.test(text) && k.address) return reply(`আমাদের ঠিকানা: ${k.address}`);
  if (/ফোন|নম্বর|phone|number|call/i.test(text) && k.phone) return reply(`আমাদের ফোন নম্বর: ${k.phone}`);
  if (GREETING.test(text) && question.length <= 3) return reply(greetingReply(text, nudge));

  // Not about the business at all: no need for the team, just bring the talk back.
  if (!onTopic) {
    const lead = RUDE.test(text) ? 'স্যার, আমরা সবসময় ভদ্রভাবে আপনার পাশে থাকতে চাই 🙂' : 'স্যার, এ বিষয়টা নিয়ে আমার তেমন জানা নেই 🙂';
    return reply(`${lead} ${nudge}`);
  }

  return reply(HANDOVER_TEXT, { needsHuman: true, reason: 'ডেমো মোডে "AI-এর তথ্য" থেকে উত্তর খুঁজে পাওয়া যায়নি' });
}

/** Sample customers for trying the chat screens. Every name says it is a demo. */
export const DEMO_CHATS: { name: string; minutesAgo: number; origin?: string; turns: ({ text: string; kind?: 'audio' } | { team: string })[] }[] = [
  { name: 'রাকিব হাসান (ডেমো)', minutesAgo: 6, origin: 'বিজ্ঞাপন: ওয়েবসাইট অফার', turns: [{ text: 'আসসালামু আলাইকুম' }, { text: 'dam koto?' }] },
  { name: 'নুসরাত জাহান (ডেমো)', minutesAgo: 18, turns: [{ text: 'ঢাকার বাইরে ডেলিভারি দেন?' }, { text: 'ধন্যবাদ' }] },
  { name: 'তানভীর আহমেদ (ডেমো)', minutesAgo: 35, turns: [{ text: 'ভাই যেটা পেলাম সেটা পুরো খারাপ, টাকা ফেরত চাই!' }] },
  { name: 'সাদিয়া ইসলাম (ডেমো)', minutesAgo: 52, origin: 'পেজ: /pricing', turns: [{ text: 'আমি অর্ডার করতে চাই, কীভাবে করব?' }] },
  { name: 'মাহমুদুল হক (ডেমো)', minutesAgo: 75, turns: [{ text: '', kind: 'audio' }] },
  { name: 'ফারহানা আক্তার (ডেমো)', minutesAgo: 140, origin: 'ভিডিও: ই-কমার্স ওয়েবসাইট কীভাবে বানাবেন', turns: [{ text: 'আপনাদের অফিস কয়টায় খোলে?' }, { team: 'সকাল ১০টা থেকে রাত ৮টা পর্যন্ত খোলা থাকে।' }, { text: 'আচ্ছা ঠিক আছে' }] },
];
