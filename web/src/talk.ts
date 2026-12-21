/**
 * What the robot on the public page can answer by voice. Fixed answers, chosen by the words heard: nothing is sent to our
 * server or to an AI, so it costs nothing. Keep every answer true to what the page says.
 */
export interface Answer { say: string; face: 'happy' | 'laugh' | 'cry' | 'kiss' | 'love' | 'wow' }

const ANSWERS: (Answer & { words: RegExp })[] = [
  { words: /চুমু|চুম্মা|কিস|kiss/i, face: 'kiss', say: 'উম্মা! এই নিন একটা উড়ন্ত চুমু।' },
  { words: /ভালোবাস|ভালবাস|love/i, face: 'love', say: 'আমিও আপনাকে ভালোবাসি!' },
  { words: /হাস|জোক|কৌতুক/i, face: 'laugh', say: 'হা হা হা! রাত তিনটায় কাস্টমার লিখলেন, আছেন? আমি বললাম, আমি তো সবসময়ই আছি!' },
  { words: /কাঁদ|কান্না/i, face: 'cry', say: 'উঁ উঁ। মেসেজের উত্তর না পেয়ে কাস্টমার চলে গেলে আমার কান্না পায়।' },
  { words: /ফলো ?আপ|follow/i, face: 'happy', say: 'ফলো-আপ শীঘ্রই আসছে। তারিখ ঠিক করে রাখব, সেদিন চ্যাট পড়ে মেসেজ দেব।' },
  { words: /দাম|খরচ|টাকা|প্রাইস|price|cost/i, face: 'happy', say: 'খরচ হয় যত মেসেজ তত। প্রতি উত্তরে কত টাকা গেল, সিস্টেমেই দেখতে পাবেন।' },
  { words: /হোয়াটস|ইনস্টা|ইউটিউব|ওয়েবসাইট|চ্যানেল|ফেসবুক|whats|insta|youtube|facebook/i, face: 'happy', say: 'এখন ফেসবুক পেজের মেসেজের উত্তর দিই। হোয়াটসঅ্যাপ, ইনস্টাগ্রাম, ইউটিউব আর ওয়েবসাইট শীঘ্রই আসছে।' },
  { words: /ভাষা|ইংলিশ|ইংরেজি|বাংলিশ|english/i, face: 'happy', say: 'বাংলা, বাংলিশ আর ইংলিশ বুঝি। উত্তর দিই বাংলায়।' },
  { words: /চালু|শুরু|কিভাবে|কীভাবে|নিতে চাই|কিনতে/i, face: 'happy', say: 'তিনটা কাজ। ব্যবসার কথা লিখুন, ফেসবুক পেজ যুক্ত করুন, তারপর পরীক্ষা করে চালু করুন।' },
  { words: /ঘুম|রাত|২৪|চব্বিশ/i, face: 'wow', say: 'আমি ঘুমাই না! রাত-দিন যখনই মেসেজ আসুক, উত্তর দিই।' },
  { words: /কী কর|কি কর|কী পার|কি পার|ফিচার|কাজ/i, face: 'happy', say: 'মেসেজের উত্তর দিই, অর্ডারের তথ্য নিই, অভিযোগ ধরি, আর দরকার হলে আপনার টিমকে ডাকি।' },
  { words: /কে তুমি|তুমি কে|আপনি কে|নাম কি|নাম কী/i, face: 'happy', say: 'আমি এক্সট্রেইন এজেন্ট, আপনার ব্যবসার এ আই সহকারী।' },
  { words: /কেমন আছ/i, face: 'love', say: 'খুব ভালো আছি! আপনি কেমন আছেন?' },
  { words: /হ্যালো|হাই|সালাম|hello|hi\b/i, face: 'happy', say: 'ওয়ালাইকুম আসসালাম! বলুন, কী জানতে চান?' },
];
export const UNKNOWN: Answer = { face: 'wow', say: 'এটা আমি বুঝতে পারিনি। খরচ, ফলো-আপ, বা কীভাবে চালু করবেন, জিজ্ঞেস করুন।' };
export const answer = (heard: string): Answer => ANSWERS.find((a) => a.words.test(heard)) ?? UNKNOWN;
