/**
 * 📱 .تطبيق <اسم التطبيق أو اللعبة> — يحدّد التطبيق من متجر Google Play ثم يرسل ملف APK الموثوق من Aptoide.
 *   .تطبيق واتساب          ← يترجمه Groq إلى WhatsApp، يجد حزمته في Google Play، ثم يرسل ملفه
 *   .تطبيق ببجي 2          ← يرسل النتيجة رقم 2 من نتائج Google Play
 *
 * آلية التحديد:
 *   1) إن كُتب الاسم بالعربية يُترجم عبر Groq (متغير GROQ_API_KEY، واختياريًا GROQ_MODEL) إلى اسمه الرسمي في Google Play.
 *   2) يُبحث في Google Play ويؤخذ معرّف الحزمة (package) للنتيجة المطلوبة — هذا هو «التطبيق المقصود».
 *   3) يُجلب ملف نفس الحزمة تمامًا من Aptoide (الملفات المصنّفة «TRUSTED» فقط، فُحصت ضد البرمجيات الخبيثة).
 *   إن تعذّر الوصول إلى Google Play يعود البوت للبحث القديم بالاسم في Aptoide.
 * الحدود (متغيرات البيئة، كلها اختيارية):
 *   APK_MAX_MB      أقصى حجم يُرسل كملف (الافتراضي 1024 = 1 جيجا) — الأكبر يُرسل رابط تنزيله بدل الملف
 *   APK_CONFIRM_MB  ما فوق هذا الحجم (الافتراضي 100) يسأل البوت المستخدم «هل تريده؟» مع صورة التطبيق، وينتظر «نعم» أو «لا» دقيقتين
 *   APK_TRUSTED_ONLY  ضع 0 لقبول الملفات غير المصنّفة (غير مُوصى به)
 *   APK_TIMEOUT_MS  مهلة التنزيل (الافتراضي 5 دقائق)
 * ملاحظة: الألعاب الكبيرة تحتاج ملفات OBB إضافية وقد لا تعمل بملف APK وحده.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');

module.exports.config = {
    name: 'تطبيق', aliases: ['apk', 'لعبة', 'تطبيقات', 'app'],
    description: 'يبحث عن تطبيق أو لعبة ويرسل ملف APK',
    usage: 'تطبيق <الاسم> [رقم النتيجة]', category: 'media', cooldown: 25, adminOnly: false
};

const num = (n, d) => Number(process.env[n]) || d;
const MAX_MB = num('APK_MAX_MB', 1024), CONFIRM_MB = num('APK_CONFIRM_MB', 100), TIMEOUT = num('APK_TIMEOUT_MS', 20 * 60 * 1000);
const TRUSTED_ONLY = process.env.APK_TRUSTED_ONLY !== '0';
const SEARCH = 'https://ws75.aptoide.com/api/7/apps/search';
const MAX_PARALLEL = 2;
let running = 0;

const mb = b => (b / 1048576).toFixed(b >= 10485760 ? 0 : 1);
const okHost = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)aptoide\.com$/i.test(x.hostname); } catch (e) { return false; } };

const APT = 'https://ws75.aptoide.com/api/7';
const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' };

/** يحوّل سجل Aptoide إلى كائن موحّد */
function toApp(a) {
    if (!a) return null;
    const f = a.file || {};
    const rank = String((f.malware && f.malware.rank) || '').toUpperCase();
    return {
        name: String(a.name || a.package || '').trim(), pkg: a.package, url: f.path || f.path_alt || '',
        icon: a.icon || a.graphic || '', size: Number(f.filesize || a.size || 0), ver: f.vername || '', rank, store: (a.store && a.store.name) || ''
    };
}
const usable = a => a && a.name && a.url && okHost(a.url) && (!TRUSTED_ONLY || a.rank === 'TRUSTED');

/** البحث القديم بالاسم في Aptoide (احتياطي) */
async function search(q) {
    const r = await axios.get(SEARCH, { params: { query: q, limit: 10 }, timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' }, validateStatus: () => true });
    if (r.status !== 200) throw new Error(`خدمة البحث ردّت بالرمز ${r.status}`);
    const list = r.data && ((r.data.datalist && r.data.datalist.list) || (r.data.data && r.data.data.list)) || [];
    return list.map(toApp).filter(usable);
}

/** يجلب ملف حزمة محددة (package) من Aptoide؛ null إن لم تتوفر أو لم تكن موثوقة */
async function aptoideByPackage(pkg) {
    const urls = [`${APT}/app/getMeta/package_name=${pkg}`, `${APT}/getApp/package_name=${pkg}`, `${APT}/app/get/package_name=${pkg}`];
    for (const u of urls) {
        try {
            const r = await axios.get(u, { timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' }, validateStatus: () => true });
            if (r.status !== 200 || !r.data) continue;
            const d = r.data.data || (r.data.nodes && r.data.nodes.meta && r.data.nodes.meta.data) || null;
            const app = toApp(d);
            if (app && app.pkg === pkg && usable(app)) return app;
        } catch (e) { /* جرّب الرابط التالي */ }
    }
    try {   // احتياطي: بحث باسم الحزمة مع مطابقة تامة
        const r = await axios.get(SEARCH, { params: { query: pkg, limit: 10 }, timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' }, validateStatus: () => true });
        const list = r.status === 200 && r.data && ((r.data.datalist && r.data.datalist.list) || (r.data.data && r.data.data.list)) || [];
        const app = list.map(toApp).find(a => a && a.pkg === pkg && usable(a));
        if (app) return app;
    } catch (e) { /* لا شيء */ }
    return null;
}

/* ───── ترجمة الاسم العربي عبر Groq ───── */
const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';
const isArabic = t => /[\u0600-\u06FF]/.test(t);

/** يترجم اسم تطبيق/لعبة عربي إلى اسمه الرسمي في Google Play؛ يعيد الاسم الأصلي إن تعذّر */
async function translateName(q) {
    const key = process.env.GROQ_API_KEY;
    if (!key || !isArabic(q)) return { text: q, translated: false };
    try {
        const res = await fetch(GROQ_API, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
                messages: [
                    { role: 'system', content: 'أنت مساعد يحوّل اسم تطبيق أو لعبة مكتوب بالعربية (أو بنطق عربي) إلى اسمه الرسمي الإنجليزي كما يظهر في متجر Google Play، ليُستخدم في البحث. أمثلة: واتساب → WhatsApp، تيك توك → TikTok، ببجي → PUBG MOBILE، فري فاير → Free Fire، ماين كرافت → Minecraft. أجب بكائن JSON فقط: {"name": "الاسم الإنجليزي"}. إن كان الاسم غير مفهوم فأعد نفس النص.' },
                    { role: 'user', content: q }
                ],
                response_format: { type: 'json_object' },
                max_completion_tokens: 200,
                temperature: 0
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { text: q, translated: false };
        const raw = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
        const json = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
        const name = String(json.name || '').trim().replace(/^["'«»]+|["'«»]+$/g, '');
        if (name && name.length <= 80) return { text: name, translated: name.toLowerCase() !== q.toLowerCase() };
    } catch (e) { /* نكمل بالاسم الأصلي */ }
    return { text: q, translated: false };
}

/* ───── Google Play: تحديد التطبيق المقصود ───── */
const PKG_RE = /\/store\/apps\/details\?id=([A-Za-z][\w]*(?:\.[\w]+)+)/g;

/** يستخرج معرّفات الحزم من صفحة نتائج Google Play بترتيب ظهورها بلا تكرار */
function parsePlayPackages(html, max = 5) {
    const seen = [];
    let m;
    PKG_RE.lastIndex = 0;
    while ((m = PKG_RE.exec(String(html || '')))) { if (!seen.includes(m[1])) seen.push(m[1]); if (seen.length >= max) break; }
    return seen;
}
const decodeHtml = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** يستخرج اسم التطبيق من عنوان صفحته في Google Play */
function parsePlayTitle(html) {
    const m = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!m) return '';
    return decodeHtml(m[1]).replace(/\s*[-–—]\s*Apps on Google Play\s*$/i, '').replace(/\s*[-–—]\s*تطبيقات على Google Play\s*$/i, '').trim();
}

/** يبحث في Google Play؛ يعيد [{ pkg, title }] أو مصفوفة فارغة */
async function playSearch(q) {
    const r = await axios.get('https://play.google.com/store/search', {
        params: { q, c: 'apps', hl: 'en', gl: 'US' }, timeout: 15000, headers: { ...UA, 'Accept-Language': 'en-US,en;q=0.9' }, validateStatus: () => true
    });
    if (r.status !== 200) throw new Error(`Google Play ردّ بالرمز ${r.status}`);
    const pkgs = parsePlayPackages(r.data, 5);
    const titles = await Promise.all(pkgs.map(playTitle));
    return pkgs.map((pkg, i) => ({ pkg, title: titles[i] }));
}

const titleCache = new Map();
async function playTitle(pkg) {
    if (titleCache.has(pkg)) return titleCache.get(pkg);
    let t = '';
    try {
        const r = await axios.get('https://play.google.com/store/apps/details', { params: { id: pkg, hl: 'en', gl: 'US' }, timeout: 10000, headers: { ...UA, 'Accept-Language': 'en-US,en;q=0.9' }, validateStatus: () => true });
        if (r.status === 200) t = parsePlayTitle(r.data);
    } catch (e) { /* بلا عنوان */ }
    if (titleCache.size > 300) titleCache.clear();
    titleCache.set(pkg, t);
    return t;
}

/** صورة التطبيق (أيقونته) من Aptoide؛ null إن لم تتوفر */
async function fetchIcon(url) {
    if (!url || !okHost(url)) return null;
    try {
        const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 10000, maxContentLength: 5 * 1048576, validateStatus: () => true });
        return r.status === 200 && r.data && r.data.length > 200 ? Buffer.from(r.data) : null;
    } catch (e) { return null; }
}

async function fetchApk(url, limitBytes, file, askBytes) {
    const res = await axios.get(url, { responseType: 'stream', timeout: 30000, maxRedirects: 5, headers: { 'User-Agent': 'Mozilla/5.0' } });
    const len = Number(res.headers['content-length'] || 0);
    if (len && len > limitBytes) { res.data.destroy(); const e = new Error('big'); e.big = len; throw e; }
    if (len && askBytes && len > askBytes) { res.data.destroy(); const e = new Error('ask'); e.ask = len; throw e; }
    await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(file);
        let got = 0;
        const timer = setTimeout(() => { res.data.destroy(new Error('انتهت مهلة التنزيل')); }, TIMEOUT);
        res.data.on('data', c => { got += c.length; if (got > limitBytes) res.data.destroy(Object.assign(new Error('big'), { big: got })); });
        res.data.on('error', e => { clearTimeout(timer); out.destroy(); reject(e); });
        out.on('error', e => { clearTimeout(timer); reject(e); });
        out.on('finish', () => { clearTimeout(timer); resolve(); });
        res.data.pipe(out);
    });
}


/* ───── انتظار تأكيد المستخدم للملفات الكبيرة ───── */
const ASK_TTL = 2 * 60 * 1000;
const pending = new Map();                       // "المحادثة:المرسل" ← { app, info, more, expires }
const pkey = (tid, uid) => `${tid}:${uid}`;
const YES = /^(نعم|ايوه|ايوا|ايوة|أيوه|أيوة|اي|ايه|إي|اه|أه|بلى|اريده|أريده|تمام|اوك|اوكي|ok|okay|yes|y)$/i;
const NO = /^(لا|لأ|لاء|الغاء|إلغاء|كنسل|cancel|no|n)$/i;
const clean = t => String(t || '').trim().replace(/[.!؟?،,\s]+$/g, '').replace(/^[.!؟?،,\s]+/g, '');

/** يرسل ملف التطبيق (بعد التأكد من الحجم والتأكيد) */
async function deliver({ api, event, deco }, app, info, confirmed) {
    const reply = t => api.sendMessage(t, event.threadID, event.messageID);
    const limit = MAX_MB * 1048576;
    let tmp = null;
    running++;
    try {
        tmp = path.join(os.tmpdir(), `${(app.name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 40) || 'app')}.apk`);
        try { await fetchApk(app.url, limit, tmp, confirmed ? Infinity : CONFIRM_MB * 1048576); }
        catch (e) {
            if (e.ask) { askUser(api, event, app, info, e.ask); return; }          // حجمه غير معروف مسبقًا وتبيّن أنه كبير
            if (e.big) return reply(`${info}\n\n⚠️ حجمه ${mb(e.big)}MB وهو أكبر من الحد المسموح (${MAX_MB}MB).\n🔗 حمّله من هنا:\n${app.url}`);
            return reply(deco.errorBox('فشل تنزيل الملف: ' + (e.message || 'خطأ في الاتصال')));
        }
        const stream = fs.createReadStream(tmp);
        stream.on('error', () => {});
        await api.sendMessage({ body: `📦 ${app.name}${app.ver ? ' ' + app.ver : ''}`, attachment: stream }, event.threadID);
    } catch (e) {
        return reply(deco.errorBox('حدث خطأ: ' + (e.message || e)));
    } finally {
        running--;
        if (tmp) fs.unlink(tmp, () => {});
    }
}

/** يعرض صورة التطبيق وحجمه ويسأل: هل تريده؟ */
async function askUser(api, event, app, info, size) {
    pending.set(pkey(event.threadID, event.senderID), { app, info, size: size || app.size, expires: Date.now() + ASK_TTL });
    const q = `${info}\n\n⚠️ حجم هذا التطبيق كبير: *${mb(size || app.size)}MB*\nهل تريده؟ ردّ بـ *نعم* لأرسله لك، أو *لا* للإلغاء (ينتهي الطلب بعد دقيقتين).`;
    const icon = await fetchIcon(app.icon);
    if (icon) await api.sendMessage({ body: q, attachment: icon }, event.threadID, event.messageID);
    else await api.sendMessage(q, event.threadID, event.messageID);
}

/** رسائل عادية بلا بادئة: نلتقط «نعم/لا» لمن عنده طلب تأكيد معلّق */
module.exports.onMessage = async ctx => {
    const { api, event } = ctx;
    const key = pkey(event.threadID, event.senderID);
    const p = pending.get(key);
    if (!p) return false;
    if (p.expires < Date.now()) { pending.delete(key); return false; }
    const t = clean(event.body);
    if (NO.test(t)) { pending.delete(key); await api.sendMessage('👍 تم الإلغاء', event.threadID, event.messageID); return true; }
    if (!YES.test(t)) return false;
    if (running >= MAX_PARALLEL) { await api.sendMessage('البوت مشغول بتنزيلات أخرى، أعد كتابة «نعم» بعد قليل', event.threadID, event.messageID); return true; }
    pending.delete(key);
    await api.sendMessage(`⏳ جارٍ تحميل ${p.app.name} (${mb(p.size)}MB)... قد يستغرق عدة دقائق`, event.threadID, event.messageID);
    await deliver(ctx, p.app, p.info, true);
    return true;
};

module.exports.run = async ctx => {
    const { api, event, helpers, deco } = ctx;
    const args = ctx.args.slice();
    const reply = t => helpers.reply(api, event, t);
    let idx = 1;
    if (args.length > 1 && /^\d$/.test(args[args.length - 1])) idx = Number(args.pop());
    const q = args.join(' ').trim();
    if (!q) return reply(deco.warning('اكتب اسم التطبيق أو اللعبة.\nمثال: .تطبيق تيك توك\nلنتيجة أخرى: .تطبيق تيك توك 2'));
    if (running >= MAX_PARALLEL) return reply(deco.warning('البوت مشغول بتنزيلات أخرى، حاول بعد قليل'));
    pending.delete(pkey(event.threadID, event.senderID));      // طلب جديد يلغي أي سؤال معلّق

    // 1) ترجمة الاسم العربي (Groq) ثم 2) تحديد التطبيق المقصود من Google Play
    const tr = await translateName(q);
    let plays = [];
    try { plays = await playSearch(tr.text); } catch (e) { plays = []; }
    // إن لم تُعطِ الترجمة نتائج جرّب النص الأصلي
    if (!plays.length && tr.translated) { try { plays = await playSearch(q); } catch (e) { plays = []; } }

    let app = null, results = [], play = null;
    if (plays.length) {
        // 3) نفس الحزمة تمامًا من Aptoide (لا نستبدل التطبيق المقصود بتطبيق آخر)
        const start = Math.min(Math.max(idx, 1), plays.length) - 1;
        const want = plays[start];
        try { app = await aptoideByPackage(want.pkg); } catch (e) { app = null; }
        if (!app) return reply(deco.warning(`وجدت «${want.title || want.pkg}» في Google Play لكن ملفه الموثوق غير متوفر لدينا.\n🔗 https://play.google.com/store/apps/details?id=${want.pkg}`));
        play = want;
    } else {
        // Google Play غير متاح: نرجع للبحث القديم بالاسم في Aptoide
        try { results = await search(tr.text); if (!results.length && tr.translated) results = await search(q); }
        catch (e) { return reply(deco.errorBox('تعذّر البحث الآن: ' + (e.message || 'خطأ في الاتصال'))); }
        if (!results.length) return reply(deco.warning(`لم أجد «${q}» ضمن الملفات الموثوقة. جرّب اسمًا آخر (الإنجليزية تعطي نتائج أفضل).`));
        app = results[Math.min(Math.max(idx, 1), results.length) - 1];
    }

    const shownName = (play && play.title) || app.name;
    app = { ...app, name: shownName };
    const trLine = tr.translated ? `\n🔤 الترجمة: ${q} ← ${tr.text}` : '';
    const info = `📱 ${shownName}${app.ver ? `\n🔖 الإصدار: ${app.ver}` : ''}${app.size ? `\n📦 الحجم: ${mb(app.size)}MB` : ''}${play ? '\n🏪 تم تحديده من Google Play' : ''}\n🛡️ مفحوص من Aptoide${app.rank === 'TRUSTED' ? '' : ' (غير مصنّف)'}${trLine}`;

    let more = '';
    if (play && plays.length > 1) {
        const others = plays.map((p, i) => `${i + 1}. ${p.title || p.pkg}`).join('\n');
        more = `\n\nنتائج أخرى:\n${others}\nاكتب: .تطبيق ${q} <الرقم>`;
    } else if (!play && results.length > 1) {
        const others = results.slice(0, 5).map((a, i) => `${i + 1}. ${a.name}${a.size ? ` (${mb(a.size)}MB)` : ''}`).join('\n');
        more = `\n\nنتائج أخرى:\n${others}\nاكتب: .تطبيق ${q} <الرقم>`;
    }

    if (app.size && app.size > MAX_MB * 1048576) {
        const icon = await fetchIcon(app.icon);
        const t = `${info}\n\n⚠️ حجمه أكبر من ${MAX_MB}MB فلا أستطيع إرساله كملف.\n🔗 حمّله من هنا:\n${app.url}${more}`;
        return icon ? api.sendMessage({ body: t, attachment: icon }, event.threadID, event.messageID) : reply(t);
    }
    if (app.size && app.size > CONFIRM_MB * 1048576) return askUser(api, event, { ...app }, info + more, app.size);

    // حجم عادي: صورة التطبيق مع بياناته ثم الملف مباشرة
    const icon = await fetchIcon(app.icon);
    const head = `${info}${more}\n\n⏳ جارٍ إرسال الملف...`;
    if (icon) await api.sendMessage({ body: head, attachment: icon }, event.threadID, event.messageID);
    else await reply(head);
    return deliver(ctx, app, info, false);
};

// للاختبار فقط
module.exports._test = { parsePlayPackages, parsePlayTitle, isArabic, toApp };
