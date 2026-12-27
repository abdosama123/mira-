/**
 * .ملصق <اسم الشخصية> — يرسل 25 ملصقًا للشخصية المقصودة.
 * الاسم العربي يُترجم عبر Groq إلى اسمه الإنجليزي الرسمي، ثم تُجلب الصور وتُحوَّل إلى ستيكر 512×512.
 */
const crypto = require('crypto');
const { Readable } = require('stream');
const sharp = require('sharp');
const imageSearch = require('../../utils/imageSearch');

module.exports.config = {
    name: 'ملصق', aliases: ['ستيكر', 'ملصقات', 'sticker', 'stickers'],
    description: 'يرسل 25 ملصقًا للشخصية التي تحددها',
    usage: 'ملصق <اسم الشخصية>', category: 'media', cooldown: 60, adminOnly: false
};

const COUNT = 25;
let running = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isArabic = t => /[\u0600-\u06FF]/.test(t);
const BLOCKED = /(porn|porno|sex|xxx|nude|naked|nsfw|hentai|boobs|erotic|سكس|اباحي|إباحي|عاري|عارية|عاريه|جنس|نيك|بورن)/i;

/** يحوّل اسم الشخصية العربي إلى اسمها الإنجليزي الرسمي (مع العمل/المسلسل للدقة) */
async function toEnglish(q) {
    const key = process.env.GROQ_API_KEY;
    if (!key || !isArabic(q)) return q;
    try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
                messages: [
                    { role: 'system', content: 'يكتب المستخدم اسم شخصية (أنمي، كرتون، لعبة، فيلم، أو مشهور) بالعربية أو بنطق عربي. حوّله إلى اسمها الإنجليزي الرسمي مع اسم العمل إن كانت شخصية خيالية لتمييزها. أمثلة: ناروتو → Naruto Uzumaki, لوفي → Monkey D. Luffy, سبونج بوب → SpongeBob SquarePants. أجب بكائن JSON فقط: {"name": "..."}. إن لم تفهم الاسم فأعد النص كما هو.' },
                    { role: 'user', content: q }
                ],
                response_format: { type: 'json_object' },
                max_completion_tokens: 200,
                temperature: 0
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return q;
        const raw = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
        const json = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
        const name = String(json.name || '').trim();
        return name && name.length <= 80 ? name : q;
    } catch (e) { return q; }
}

const toSticker = buf => sharp(buf).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 80 }).toBuffer();

const sendSticker = (api, event, webp) => new Promise(resolve => {
    try { api.sendMessage({ attachment: [Readable.from([webp])], asSticker: true }, event.threadID, e => resolve(!e)); }
    catch (e) { resolve(false); }
});

module.exports.run = async ({ api, event, args, helpers, deco, cfg }) => {
    const reply = t => helpers.reply(api, event, t);
    const p = cfg.getPrefix();

    let q = args.join(' ').replace(/[\u0000-\u001f]/g, ' ').trim();
    if (!q && event.type === 'message_reply' && event.messageReply) q = String(event.messageReply.body || '').trim().slice(0, 60);
    if (!q) return reply(deco.warning(`اكتب اسم الشخصية\nمثال: ${p}ملصق ناروتو`));
    if (q.length > 60) return reply(deco.warning('الاسم طويل جدًا'));
    if (BLOCKED.test(q)) return reply(deco.reject('هذا الطلب غير مسموح'));
    if (running) return reply(deco.warning('البوت يرسل ملصقات الآن، انتظر حتى ينتهي'));

    running = true;
    try {
        await reply(deco.infoBox('🎭 الملصقات', `جاري تجهيز ${COUNT} ملصق لـ «${q}»...`));
        const name = await toEnglish(q);

        // جمع مرشحين من بحثين مختلفين بلا تكرار
        const seen = new Set(), cands = [];
        for (const query of [`${name} sticker png`, `${name} stickers transparent`]) {
            for (const c of await imageSearch.search(query)) {
                const k = c.url.split('?')[0];
                if (!seen.has(k)) { seen.add(k); cands.push(c); }
            }
        }
        if (!cands.length) return reply(deco.warning('لم أجد ملصقات لهذه الشخصية، جرّب اسمًا آخر'));

        const imgs = await imageSearch.pickImages(cands, COUNT + 10, { minSide: 150, minBytes: 1500, maxTries: 120 });
        if (!imgs.length) return reply(deco.errorBox('تعذّر تحميل الصور، جرّب شخصية أخرى'));

        let sent = 0;
        const hashes = new Set();
        for (const im of imgs) {
            if (sent >= COUNT) break;
            try {
                const h = crypto.createHash('sha1').update(im.buf).digest('hex');
                if (hashes.has(h)) continue;
                hashes.add(h);
                if (await sendSticker(api, event, await toSticker(im.buf))) { sent++; await sleep(700); }
            } catch (e) { /* صورة تالفة: نكمل */ }
        }
        if (!sent) return reply(deco.errorBox('تعذّر إرسال الملصقات، حاول لاحقًا'));
        if (sent < COUNT) await reply(deco.warning(`وجدت ${sent} ملصق فقط من ${COUNT}`));
    } catch (e) {
        await reply(deco.errorBox('حدث خطأ أثناء تجهيز الملصقات'));
    } finally { running = false; }
};
