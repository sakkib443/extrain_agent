# Extrain Agent

লাগবে: Node.js 24 বা নতুন।

```powershell
npm install
npm run build
npm start
```

প্রথমবার চালু হলে টার্মিনালে একটা সেটআপ লিংক দেখায়। সেটা খুলে সুপার অ্যাডমিন অ্যাকাউন্ট বানাতে হয়। নিজের কম্পিউটারে `.env`-এ `SETUP_WITHOUT_CODE=1` দিলে লিংক লাগে না, `/login` পেজেই অ্যাকাউন্ট খোলা যায়। সার্ভারে (production) এটা কাজ করে না।

- `npm test`: টেস্ট। `npm run typecheck`: টাইপ পরীক্ষা।
- সার্ভারে বসালে `.env.example` কপি করে `.env` বানান। https-এর পেছনে `NODE_ENV=production` আর `TRUST_PROXY=1` দিন।
- সব তথ্য `data/` ফোল্ডারে। ব্যাকআপে `app.db` আর `secret.key` দুটোই লাগবে, কারণ `secret.key` ছাড়া সেভ করা টোকেন পড়া যায় না। সার্ভার বন্ধ করে পুরো ফোল্ডার কপি করুন।
- `data/` আর `.env` কখনো GitHub-এ দেবেন না।

## Coolify-তে বসানো
1. রিপো থেকে অ্যাপ বানান, Build Pack: Dockerfile, Port: 4100
2. **Persistent Storage যোগ করুন, Destination Path `/data`।** এটা না দিলে প্রতি আপডেটে সব চ্যাট আর সেটিং মুছে যাবে
3. https ডোমেইন দিন, তারপর Deploy করুন
4. প্রথমবার Logs-এ `#setup=...` লেখা লিংক দেখাবে। `http://localhost:4100`-এর জায়গায় নিজের ডোমেইন বসিয়ে খুলুন, আর সুপার অ্যাডমিন অ্যাকাউন্ট বানান
