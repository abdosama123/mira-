/**
 * 🎉 فعاليات — ألعاب جماعية في المجموعة: تركيب الكلمات + تخمين شخصيات الأنمي
 *
 *   .فعاليات          يفتح باب الانضمام (تبدأ اللعبة تلقائيًا بعد 45 ثانية)
 *   .فعاليات بدء      بدء اللعبة فورًا (لصاحب الفعالية أو المطور)
 *   .فعاليات نقاط     عرض النقاط الحالية
 *   .فعاليات ايقاف    إنهاء الفعالية (لصاحبها أو المطور)
 *
 *   • للانضمام: الرد على أي رسالة من البوت في الفعالية بكلمة «انضمام»
 *   • للخروج:   الرد على أي رسالة من البوت بكلمة «خروج»
 *   • الجولات تتناوب عشوائيًا: 🔤 ركّب الكلمة  ·  🎌 من هذه الشخصية؟
 *   • أول من يجيب صح يأخذ نقطة، وتنتهي الفعالية عندما يصل أحد اللاعبين إلى 10 نقاط
 *   • الفائز يحصل أيضًا على مكافأة من رصيد البوت (REWARD أدناه)
 *
 * صور الأنمي من Jikan API (مجاني بلا مفتاح). لقبول الأسماء بالعربي ضع GROQ_API_KEY في الاستضافة
 * (نفس مفتاح أمر مافيا)، وبدونه تُقبل الأسماء بالإنجليزية فقط.
 */

const HEAD = '◈ ───『 🎉 فعاليات 』─── ◈';
const WIN_SCORE = 10;      // النقاط المطلوبة للفوز
const REWARD = 100;        // مكافأة الفائز من رصيد البوت
const MAX_IDLE = 3;        // جولات متتالية بلا إجابة ثم تنتهي الفعالية

let T = { lobby: 45000, scramble: 30000, anime: 40000, next: 4000 };   // بالمللي ثانية

const games = new Map();   // threadID → لعبة

/* ═══════════ أدوات ═══════════ */
const rnd = n => Math.floor(Math.random() * n);
const pick = arr => arr[rnd(arr.length)];
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** توحيد النص العربي/اللاتيني للمقارنة */
const norm = t => String(t || '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '');

const hasArabic = t => /[\u0600-\u06FF]/.test(String(t || ''));

function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[n];
}

/** هل الإجابة تطابق أحد الأجوبة المقبولة (مع تسامح خطأ حرف واحد للكلمات الطويلة) */
function matchAny(answer, accepted) {
    if (!answer) return false;
    for (const acc of accepted) {
        if (!acc) continue;
        if (answer === acc) return true;
        if (acc.length >= 5 && answer.length >= 4 && lev(answer, acc) <= 1) return true;
    }
    return false;
}

/* ═══════════ إرسال ═══════════ */
function send(api, game, msg, replyID) {
    return new Promise(resolve => {
        try {
            api.sendMessage(msg, game.threadID, (err, info) => {
                if (info && info.messageID) game.msgIds.add(String(info.messageID));
                resolve(info || null);
            }, replyID);
        } catch (e) { resolve(null); }
    });
}

/* ═══════════ جولة تركيب الكلمات ═══════════ */
const WORDS = [
    'اسد', 'نمر', 'فيل', 'زرافة', 'حصان', 'غزال', 'ثعلب', 'دلفين', 'تمساح', 'عصفور', 'ارنب', 'قنفذ', 'سلحفاة', 'بطريق', 'جمل', 'ذئب', 'نسر', 'بقرة', 'خروف', 'دجاجة',
    'تفاح', 'موز', 'برتقال', 'عنب', 'فراولة', 'مانجو', 'رمان', 'بطيخ', 'كمثرى', 'اناناس', 'خوخ', 'تين', 'ليمون', 'جوافة', 'شمام',
    'مدرسة', 'كتاب', 'قلم', 'هاتف', 'حاسوب', 'سيارة', 'طائرة', 'مفتاح', 'نافذة', 'ساعة', 'كرسي', 'طاولة', 'مظلة', 'مرآة', 'شاشة', 'سرير', 'باب', 'خزانة', 'مقص', 'دفتر',
    'سودان', 'مصر', 'قطر', 'عمان', 'بيروت', 'الخرطوم', 'مكة', 'القاهرة', 'الرياض', 'دمشق', 'بغداد', 'تونس', 'الجزائر', 'المغرب', 'اليمن', 'ليبيا',
    'نبات', 'شجرة', 'وردة', 'نهر', 'جبل', 'صحراء', 'بحر', 'سماء', 'قمر', 'شمس', 'نجمة', 'مطر', 'سحاب', 'رياح',
    'طبيب', 'مهندس', 'معلم', 'شرطي', 'طيار', 'بحار', 'نجار', 'حداد', 'فلاح', 'رسام', 'كاتب', 'صحفي',
    'برمجة', 'انترنت', 'تطبيق', 'واتساب', 'تلفاز', 'كاميرا', 'لعبة', 'فريق', 'ملعب', 'كرة'
].filter(w => Array.from(w).length >= 4);

function makeScramble() {
    const word = pick(WORDS);
    const letters = Array.from(word);
    let sh = letters.slice();
    for (let tries = 0; tries < 20; tries++) {
        sh = letters.slice();
        for (let i = sh.length - 1; i > 0; i--) { const j = rnd(i + 1); [sh[i], sh[j]] = [sh[j], sh[i]]; }
        if (sh.join('') !== word) break;
    }
    return {
        type: 'scramble', ms: T.scramble,
        accepted: [norm(word)],
        answerText: word,
        text: `🔤 فعالية: رتّب الحروف لتكوّن كلمة\n\n      ${sh.join('  ')}\n\n📏 عدد الحروف: ${letters.length}\n⚡ أول من يكتب الكلمة صحيحة يأخذ نقطة`
    };
}

/* ═══════════ جولة الأنمي ═══════════ */
const pageCache = new Map();

async function jget(url, ms = 15000) {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'Mozilla/5.0 (KiraBot)' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res;
}

async function topPage(page) {
    if (pageCache.has(page)) return pageCache.get(page);
    const res = await jget(`https://api.jikan.moe/v4/top/characters?page=${page}`);
    const data = await res.json();
    const list = (data.data || [])
        .map(c => ({ id: c.mal_id, name: String(c.name || ''), img: c.images && c.images.jpg && c.images.jpg.image_url }))
        .filter(c => c.name && c.img && !/questionmark|icon_missing/i.test(c.img));
    if (list.length) pageCache.set(page, list);
    return list;
}

/** كتابات عربية شائعة لاسم الشخصية (اختياري: يحتاج GROQ_API_KEY) */
async function arabicAliases(name) {
    const key = process.env.GROQ_API_KEY;
    if (!key) return [];
    try {
        const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
        const body = {
            model,
            messages: [
                { role: 'system', content: 'أجب بمصفوفة JSON فقط بلا أي نص آخر ولا علامات markdown.' },
                { role: 'user', content: `شخصية أنمي اسمها بالإنجليزية: "${name}". أعطني أشهر 5 كتابات عربية لاسمها كما يكتبها الجمهور العربي (الاسم الأول وحده، واللقب وحده، والاسم الكامل). مثال الشكل: ["لوفي","مونكي دي لوفي"]` }
            ],
            temperature: 0.2,
            max_completion_tokens: 300
        };
        if (/gpt-oss/i.test(model)) body.reasoning_effort = 'low';
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: AbortSignal.timeout(12000)
        });
        const data = await res.json();
        const txt = String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '');
        const a = txt.indexOf('['), b = txt.lastIndexOf(']');
        if (a < 0 || b <= a) return [];
        return JSON.parse(txt.slice(a, b + 1)).map(String).slice(0, 8);
    } catch (e) { return []; }
}

async function makeAnime() {
    try {
        const page = 1 + rnd(8);                       // أشهر 200 شخصية تقريبًا
        const list = await topPage(page);
        if (!list.length) return null;
        const c = pick(list);
        const [imgRes, aliases] = await Promise.all([jget(c.img), arabicAliases(c.name)]);
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (!buf.length) return null;

        const parts = c.name.split(',').map(s => s.trim()).filter(Boolean);
        const pretty = parts.slice().reverse().join(' ');
        const latin = x => String(x).toLowerCase().replace(/[^a-z]/g, '');
        const tokens = [...new Set(c.name.split(/[,\s]+/).map(latin).filter(t => t.length >= 3))];
        const fullA = latin(parts.join('')), fullB = latin(parts.slice().reverse().join(''));
        const accepted = [...tokens, fullA, fullB, ...aliases.map(norm)].filter(Boolean);
        const arAnswer = aliases[0] ? ` (${aliases[0]})` : '';
        return {
            type: 'anime', ms: T.anime, accepted,
            answerText: pretty + arAnswer,
            buffer: buf,
            text: `🎌 فعالية: من هذه الشخصية؟\n\n✍️ اكتب اسمها ${aliases.length ? 'بالعربي أو الإنجليزي' : 'بالإنجليزي'}\n⚡ أول من يجيب صح يأخذ نقطة`
        };
    } catch (e) {
        console.error('events: فشل جولة الأنمي:', e && e.message || e);
        return null;
    }
}

/* ═══════════ العرض ═══════════ */
const MEDALS = ['🥇', '🥈', '🥉'];

function board(game) {
    const rows = [...game.players.values()].sort((a, b) => b.score - a.score);
    if (!rows.length) return '— لا يوجد لاعبون —';
    return rows.map((p, i) => `${MEDALS[i] || '▫️'} ${p.name} — ${p.score}`).join('\n');
}

function lobbyList(game) {
    const names = [...game.players.values()].map(p => `• ${p.name}`);
    return `👥 المنضمون (${names.length}):\n${names.join('\n') || '—'}`;
}

/* ═══════════ مسار اللعبة ═══════════ */
const alive = game => games.get(game.threadID) === game;

function endGame(game) {
    clearTimeout(game.timer);
    game.round = null;
    games.delete(game.threadID);
}

async function startPlay(api, game) {
    if (!alive(game) || game.phase !== 'lobby') return;
    clearTimeout(game.timer);
    if (!game.players.size) { endGame(game); return send(api, game, `${HEAD}\n\n❌ أُلغيت الفعالية: لم ينضم أحد.`); }
    game.phase = 'play';
    await send(api, game, `${HEAD}\n\n🚀 بدأت الفعالية!\n${lobbyList(game)}\n\n🏁 الفائز أول من يجمع ${WIN_SCORE} نقاط\n🚪 للخروج: رد على رسالة البوت بـ «خروج»`);
    game.timer = setTimeout(() => startRound(api, game), 2500);
}

async function startRound(api, game) {
    if (!alive(game) || game.phase !== 'play') return;
    const token = ++game.token;
    let round = null;
    if (Math.random() < 0.5) round = await makeAnime();
    if (!round) round = makeScramble();
    if (!alive(game) || game.token !== token) return;     // أُوقفت الفعالية أثناء التجهيز

    round.done = false; round.token = token;
    game.round = round;
    game.roundNo++;
    const msg = round.buffer ? { body: `${HEAD}\n\n${round.text}`, attachment: [round.buffer] } : `${HEAD}\n\n${round.text}`;
    await send(api, game, msg);
    if (!alive(game) || game.token !== token) return;
    game.timer = setTimeout(() => roundTimeout(api, game, token), round.ms);
}

async function roundTimeout(api, game, token) {
    if (!alive(game) || game.token !== token || !game.round || game.round.done) return;
    game.round.done = true;
    game.idle++;
    const answer = game.round.answerText;
    if (game.idle >= MAX_IDLE) {
        const text = `${HEAD}\n\n⏰ انتهى الوقت. الإجابة: ${answer}\n\n😴 انتهت الفعالية لعدم التفاعل.\n\n🏆 النقاط:\n${board(game)}`;
        endGame(game);
        return send(api, game, text);
    }
    await send(api, game, `${HEAD}\n\n⏰ انتهى الوقت! لم يجب أحد.\n✅ الإجابة: ${answer}`);
    if (alive(game)) game.timer = setTimeout(() => startRound(api, game), T.next);
}

async function winGame(api, game, uid, states) {
    const p = game.players.get(uid);
    try { const d = states.getData(uid); d.points += REWARD; states.saveData(uid, d); } catch (e) { /* تجاهل */ }
    const text = `${HEAD}\n\n🎉 انتهت الفعالية!\n👑 الفائز: ${p.name} بـ ${p.score} نقاط\n💰 مكافأته: +${REWARD} نقطة في رصيده\n\n🏆 النتيجة النهائية:\n${board(game)}`;
    endGame(game);
    return send(api, game, text);
}

/* ═══════════ استقبال الرسائل: إجابات + انضمام/خروج ═══════════ */
const JOIN = new Set(['انضمام', 'انضم', 'join']);
const LEAVE = new Set(['خروج', 'اخرج', 'انسحاب', 'leave']);

module.exports.onMessage = async ({ api, event, helpers, states }) => {
    const game = games.get(String(event.threadID));
    if (!game) return false;
    const uid = String(event.senderID);
    const body = String(event.body || '');

    // انضمام / خروج: بالرد على أي رسالة من رسائل البوت في هذه الفعالية
    if (event.type === 'message_reply' && event.messageReply && game.msgIds.has(String(event.messageReply.messageID))) {
        const w = norm(body);
        if (JOIN.has(w)) {
            if (game.players.has(uid)) { await send(api, game, '✅ أنت منضم بالفعل.', event.messageID); return true; }
            let name = 'لاعب';
            try { name = (await helpers.getName(api, uid)) || name; } catch (e) { /* تجاهل */ }
            if (!alive(game)) return true;
            game.players.set(uid, { name, score: 0 });
            await send(api, game, `✅ انضم ${name} إلى الفعالية\n\n${lobbyList(game)}`, event.messageID);
            return true;
        }
        if (LEAVE.has(w)) {
            const p = game.players.get(uid);
            if (!p) return true;
            game.players.delete(uid);
            if (game.phase === 'play' && game.players.size === 0) {
                endGame(game);
                await send(api, game, `${HEAD}\n\n🚪 خرج ${p.name}.\n❌ انتهت الفعالية: لم يتبقَّ لاعبون.`, event.messageID);
                return true;
            }
            await send(api, game, `🚪 خرج ${p.name} من الفعالية\n\n${lobbyList(game)}`, event.messageID);
            return true;
        }
    }

    // إجابة الجولة الحالية (رسالة عادية من لاعب منضم)
    const round = game.round;
    if (game.phase !== 'play' || !round || round.done) return false;
    const p = game.players.get(uid);
    if (!p) return false;
    const answer = norm(body);
    if (!answer || !matchAny(answer, round.accepted)) return false;

    round.done = true;                 // يمنع فوز لاعبين اثنين بنفس الجولة
    clearTimeout(game.timer);
    game.idle = 0;
    p.score++;
    if (p.score >= WIN_SCORE) {
        await send(api, game, `✅ ${p.name} أجاب صح! الإجابة: ${round.answerText}`, event.messageID);
        await winGame(api, game, uid, states);
        return true;
    }
    await send(api, game, `✅ ${p.name} أجاب صح! (+1)\n🎯 الإجابة: ${round.answerText}\n\n🏆 النقاط:\n${board(game)}`, event.messageID);
    if (alive(game)) game.timer = setTimeout(() => startRound(api, game), T.next);
    return true;
};

/* ═══════════ الأمر ═══════════ */
module.exports.config = {
    name: 'فعاليات', aliases: ['events', 'فعالية', 'event'],
    description: 'فعاليات جماعية: تركيب كلمات وتخمين شخصيات أنمي، والفائز أول من يصل 10 نقاط',
    usage: 'فعاليات [بدء | نقاط | ايقاف]', category: 'games', cooldown: 3, adminOnly: false
};

module.exports.run = async ({ api, event, args, helpers, deco, cfg }) => {
    const threadID = String(event.threadID);
    const uid = String(event.senderID);
    const sub = norm(args[0] || '');
    const prefix = cfg.getPrefix();
    let game = games.get(threadID);
    const canManage = g => g && (g.starterID === uid || cfg.isAdmin(uid));

    if (['ايقاف', 'انهاء', 'stop', 'الغاء'].includes(sub)) {
        if (!game) return helpers.reply(api, event, deco.errorBox('لا توجد فعالية جارية'));
        if (!canManage(game)) return helpers.reply(api, event, deco.errorBox('الإيقاف لصاحب الفعالية أو المطور فقط'));
        const text = `${HEAD}\n\n🛑 أُوقفت الفعالية.\n\n🏆 النقاط:\n${board(game)}`;
        endGame(game);
        return helpers.reply(api, event, text);
    }

    if (['نقاط', 'ترتيب', 'score', 'top'].includes(sub)) {
        if (!game) return helpers.reply(api, event, deco.errorBox(`لا توجد فعالية جارية. اكتب ${prefix}فعاليات`));
        return helpers.reply(api, event, `${HEAD}\n\n🏆 النقاط (الهدف ${WIN_SCORE}):\n${board(game)}`);
    }

    if (['بدء', 'ابدا', 'start'].includes(sub)) {
        if (!game) return helpers.reply(api, event, deco.errorBox(`لا توجد فعالية. اكتب ${prefix}فعاليات أولًا`));
        if (game.phase !== 'lobby') return helpers.reply(api, event, deco.errorBox('الفعالية بدأت بالفعل'));
        if (!canManage(game)) return helpers.reply(api, event, deco.errorBox('البدء لصاحب الفعالية أو المطور فقط'));
        return startPlay(api, game);
    }

    if (game) return helpers.reply(api, event, deco.errorBox(`هناك فعالية ${game.phase === 'lobby' ? 'تنتظر المنضمين' : 'جارية'} الآن. ${prefix}فعاليات نقاط لعرض النقاط`));

    // فتح فعالية جديدة: صاحبها منضم تلقائيًا
    let name = 'لاعب';
    try { name = (await helpers.getName(api, uid)) || name; } catch (e) { /* تجاهل */ }
    game = { threadID, starterID: uid, phase: 'lobby', players: new Map(), msgIds: new Set(), round: null, timer: null, token: 0, idle: 0, roundNo: 0 };
    game.players.set(uid, { name, score: 0 });
    games.set(threadID, game);

    await send(api, game,
        `${HEAD}\n\n🎮 الأنواع: 🔤 تركيب الكلمات · 🎌 تخمين شخصية الأنمي\n🏁 الفائز أول من يجمع ${WIN_SCORE} نقاط\n\n📩 للانضمام: ردّ على هذه الرسالة بكلمة «انضمام»\n🚪 للخروج: ردّ بكلمة «خروج»\n⏳ تبدأ بعد ${Math.round(T.lobby / 1000)} ثانية (أو ${prefix}فعاليات بدء)\n\n${lobbyList(game)}`,
        event.messageID);
    game.timer = setTimeout(() => startPlay(api, game), T.lobby);
};

// للاختبار فقط
module.exports._t = { games, norm, matchAny, makeScramble, setTimes: o => { T = { ...T, ...o }; }, WORDS, startPlay };
