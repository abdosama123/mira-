/**
 * 👋 ترحيب بالأعضاء الجدد: صورة البروفايل + رسالة ترحيب مميزة مع منشن.
 * الأمر (لأدمن المجموعة أو المطور):
 *   .ترحيب              ← يعرض الحالة
 *   .ترحيب تشغيل / ايقاف
 *   .ترحيب نص <النص>     ← نص مخصص. المتغيرات: {name} المنشن · {group} اسم المجموعة · {count} رقم العضو
 *   .ترحيب نص افتراضي    ← العودة للنص الأصلي
 *   .ترحيب تجربة         ← يجرّبه عليك الآن
 * الإعدادات تُحفظ في Heba_DB/welcome.json (تُرفع إلى GitHub مع باقي البيانات). الافتراضي: مفعّل في كل المجموعات.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'Heba_DB', 'welcome.json');
const MAX_BATCH = 5;            // أقصى عدد يُرحَّب بهم دفعة واحدة (حماية من السبام عند إضافة عشرات)
const GAP_MS = 2500;            // فاصل بين كل رسالة والتي تليها

const DEFAULT_TEXT = [
    '🎉 *أهلًا وسهلًا* 🎉',
    '',
    'يا مرحبا {name} 🌹',
    'نورتنا في «{group}»',
    '',
    '✦ أنت العضو رقم {count}',
    '✦ اكتب *.اوامر* لتتعرف على ما يقدّمه البوت',
    '✦ التزم بالاحترام واستمتع بوقتك 💫'
].join('\n');

let db = null;
function load() {
    if (db) return db;
    try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { db = {}; }
    if (!db || typeof db !== 'object') db = {};
    return db;
}
function save() {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        const tmp = `${FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(db));
        fs.renameSync(tmp, FILE);
    } catch (e) { console.error('welcome: تعذّر الحفظ:', e.message); }
}
const settings = tid => Object.assign({ on: true, text: '' }, load()[tid] || {});
const sleep = ms => new Promise(r => setTimeout(r, ms));

function render(text, group, count) {
    return String(text || DEFAULT_TEXT)
        .split('{group}').join(group || 'المجموعة')
        .split('{count}').join(String(count || ''))
        .split('{name}').join('{m}');          // {m} يُستبدل بالمنشن عند الإرسال
}

async function welcome(api, threadID, userID, info) {
    const s = settings(threadID);
    const group = (info && info.threadName) || '';
    const count = info && info.participantIDs ? info.participantIDs.length : '';
    let body = render(s.text, group, count);
    if (!body.includes('{m}')) body = '{m} ' + body;       // نضمن وجود المنشن دائمًا

    const msg = { body, mentions: [{ id: userID, tag: '{m}' }] };
    // صورة البروفايل (إن كانت خاصة أو غير موجودة نرسل نصًا فقط)
    try {
        const ui = await api.getUserInfo([userID]);
        const url = ui && ui[userID] && ui[userID].thumbSrc;
        if (url) {
            const buf = await require('../../utils/avatar').fetchAvatar(url, userID);
            if (buf) msg.attachment = buf;
        }
    } catch (e) { /* نرسل بلا صورة */ }
    return api.sendMessage(msg, threadID);
}

module.exports.config = {
    name: 'ترحيب', aliases: ['welcome', 'ترحيب'],
    description: 'ترحيب بالأعضاء الجدد بصورة البروفايل ورسالة مميزة (تشغيل/ايقاف/نص/تجربة)',
    usage: 'ترحيب [تشغيل|ايقاف|نص <النص>|تجربة]', category: 'admin', cooldown: 3, adminOnly: false
};

/** يُستدعى من main.js عند أحداث المجموعة */
module.exports.onEvent = async ({ api, event }) => {
    if (event.logMessageType !== 'log:subscribe') return;
    const threadID = event.threadID;
    if (!settings(threadID).on) return;
    const bot = String(api.getCurrentUserID ? api.getCurrentUserID() : '');
    const added = ((event.logMessageData && event.logMessageData.addedParticipants) || [])
        .map(p => String(p.userFbId)).filter(id => id && id !== bot).slice(0, MAX_BATCH);
    if (!added.length) return;
    let info = null;
    try { info = await api.getThreadInfo(threadID); } catch (e) { /* بلا اسم المجموعة */ }
    for (const id of added) {
        try { await welcome(api, threadID, id, info); }
        catch (e) { console.error('welcome: فشل الترحيب:', e && e.message || e); }
        if (added.length > 1) await sleep(GAP_MS);
    }
};

module.exports.run = async ({ api, event, args, helpers, deco, cfg }) => {
    const { threadID, senderID } = event;
    if (!event.isGroup) return helpers.reply(api, event, deco.reject('هذا الأمر للمجموعات فقط'));

    let allowed = cfg.isAdmin(String(senderID));
    if (!allowed) {
        try {
            const info = await api.getThreadInfo(threadID);
            allowed = (info.adminIDs || []).some(a => String(a.id) === String(senderID));
        } catch (e) { /* نرفض */ }
    }
    if (!allowed) return helpers.reply(api, event, deco.reject('هذا الأمر لمشرفي المجموعة فقط'));

    const sub = (args[0] || '').toLowerCase();
    load();
    const cur = settings(threadID);

    if (['تشغيل', 'on', 'فتح'].includes(sub)) {
        db[threadID] = { ...cur, on: true }; save();
        return helpers.reply(api, event, deco.success('تم تشغيل الترحيب بالأعضاء الجدد'));
    }
    if (['ايقاف', 'إيقاف', 'off', 'اغلاق', 'قفل'].includes(sub)) {
        db[threadID] = { ...cur, on: false }; save();
        return helpers.reply(api, event, deco.success('تم إيقاف الترحيب'));
    }
    if (sub === 'نص') {
        const text = args.slice(1).join(' ').trim();
        if (!text) return helpers.reply(api, event, deco.warning('اكتب النص بعد الأمر. المتغيرات: {name} {group} {count}\nأو اكتب «.ترحيب نص افتراضي»'));
        if (text.length > 600) return helpers.reply(api, event, deco.warning('النص طويل جدًا (الحد 600 حرف)'));
        db[threadID] = { ...cur, text: text === 'افتراضي' ? '' : text }; save();
        return helpers.reply(api, event, deco.success(text === 'افتراضي' ? 'عدنا للنص الافتراضي' : 'تم حفظ نص الترحيب. جرّبه بـ «.ترحيب تجربة»'));
    }
    if (sub === 'تجربة' || sub === 'test') {
        let info = null;
        try { info = await api.getThreadInfo(threadID); } catch (e) { /* تجاهل */ }
        return welcome(api, threadID, String(senderID), info);
    }
    return helpers.reply(api, event, deco.success(
        `الترحيب: ${cur.on ? 'مفعّل ✅' : 'متوقف ⛔'}\n` +
        'الأوامر:\n.ترحيب تشغيل\n.ترحيب ايقاف\n.ترحيب نص <النص>\n.ترحيب تجربة'));
};
