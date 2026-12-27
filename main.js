/**
 * ◈ ───『 المشغّل الرئيسي لبوت كيرا (واتساب) 』─── ◈
 * يتصل بواتساب عبر Baileys (خاص + مجموعات) ويحمّل الأوامر من modules/commands
 */
// 🇸🇩 توقيت السودان (UTC+2) لكل العملية: السجلات والأوقات المعروضة. غيّره بمتغير TZ إن أردت
process.env.TZ = process.env.TZ || 'Africa/Khartoum';

const fs = require('fs-extra');
const path = require('path');
const log = (() => {
    // يطبع الأخطاء التي تصل ككائن (بدل [object Object]) ليظهر السبب الحقيقي في السجل
    const raw = require('./utils/log');
    const txt = m => {
        if (typeof m === 'string') return m;
        if (m instanceof Error) return m.message;
        try { return JSON.stringify(m, (k, v) => (v instanceof Error ? v.message : v)).slice(0, 400); } catch (e) { return String(m); }
    };
    const wrapped = Object.assign((m, ...rest) => raw(txt(m), ...rest), raw);
    try { require.cache[require.resolve('./utils/log')].exports = wrapped; } catch (e) { /* تجاهل */ }
    return wrapped;
})();

const config = require('./config.json');
// أرقام المطورين: من ADMIN_NUMBERS (مفصولة بفاصلة) وتُضاف إلى ADMINBOT في config.json. الصيغة: رقم دولي بلا + (مثال 249912345678)
const extraAdmins = (process.env.ADMIN_NUMBERS || '').split(',').map(x => x.replace(/\D/g, '')).filter(Boolean);
config.ADMINBOT = [...new Set([...(config.ADMINBOT || []).map(x => String(x).replace(/\D/g, '')).filter(Boolean), ...extraAdmins])];
global.config = config;
global.client = { api: null, commands: new Map(), aliases: new Map(), cooldowns: new Map(), startedAt: Date.now() };
global.data = { threadData: new Map() };
global.language = {
    utils: { throwError: '⚠️ استخدام غير صحيح للأمر. اكتب %1اوامر %2 لمعرفة طريقة الاستخدام.' }
};
global.getText = (mod, key, ...args) => {
    let text = (global.language[mod] && global.language[mod][key]) || key;
    args.forEach((a, i) => { text = text.split('%' + (i + 1)).join(a); });
    return text;
};

const utils = require('./utils');
const cfg = require('./utils/config');
const deco = require('./utils/decorations');
const states = require('./utils/db/states');
const users = require('./utils/db/users');
const helpers = require('./utils/helpers');
const power = require('./utils/power');
const panel = require('./utils/panel'); // لوحة التحكم الويب (لا تعمل إلا مع PANEL_PASSWORD)

process.on('unhandledRejection', e => log(String(e && e.stack || e), 'error'));
process.on('uncaughtException', e => log(String(e && e.stack || e), 'error'));

/* ─────────── تحميل الأوامر ─────────── */
function loadCommands() {
    const dir = path.join(__dirname, 'modules', 'commands');
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
        try {
            const cmd = require(path.join(dir, file));
            if (!cmd.config || !cmd.config.name || typeof cmd.run !== 'function') {
                throw new Error('الملف ينقصه config.name أو دالة run');
            }
            const name = cmd.config.name.toLowerCase();
            if (global.client.commands.has(name)) throw new Error('اسم الأمر مكرر');
            global.client.commands.set(name, cmd);
            for (const a of cmd.config.aliases || []) global.client.aliases.set(a.toLowerCase(), name);
            log.loader(`تم تحميل الأمر: ${name}`);
        } catch (e) {
            log.loader(`فشل تحميل ${file}: ${e.message}`, 'error');
        }
    }
    log.loader(`إجمالي الأوامر: ${global.client.commands.size}`);
}

/* ─────────── معالجة الرسائل ─────────── */
const xpCooldown = new Map();

/** يسجّل المستخدم في Heba_DB/users.json (بدون نص الرسائل) ويجلب اسمه مرة واحدة أسبوعيًا */
function recordUser(api, senderID, threadID) {
    try {
        users.touch(senderID, threadID);
        if (users.needsName(senderID)) {
            helpers.getName(api, String(senderID))
                .then(name => { if (name && !/^مستخدم \d{4}$/.test(name)) users.setName(senderID, name); })
                .catch(() => {});
        }
    } catch (e) {
        log('تعذر تسجيل المستخدم: ' + e.message, 'warn');
    }
}

/** الأوامر التي تصدّر onMessage تستقبل الرسائل العادية (بلا بادئة)، وإن أعادت true توقفنا */
async function runMessageHooks(ctx) {
    for (const cmd of global.client.commands.values()) {
        if (typeof cmd.onMessage !== 'function') continue;
        try {
            if (await cmd.onMessage(ctx)) return true;
        } catch (e) {
            log(`خطأ في معالج الرسائل (${cmd.config.name}): ${e && e.stack || e}`, 'error');
        }
    }
    return false;
}

/** الأوامر التي تصدّر onPollVote تستقبل ضغطات الاستفتاءات (أزرار اللعبة داخل واتساب) */
async function runPollHooks(api, event) {
    if (power.isOff(event.threadID)) return;
    if (panel.isBanned(event.senderID) && !cfg.isAdmin(String(event.senderID))) return;
    for (const cmd of global.client.commands.values()) {
        if (typeof cmd.onPollVote !== 'function') continue;
        try { if (await cmd.onPollVote({ api, event, helpers, states, deco, cfg, utils })) return; }
        catch (e) { log(`خطأ في معالج الاستفتاء (${cmd.config.name}): ${e && e.stack || e}`, 'error'); }
    }
}

/** الأوامر التي تصدّر onEvent تستقبل أحداث المجموعة (تغيير الاسم/الكنية/الصورة...) */
async function runEventHooks(api, event) {
    if (power.isOff(event.threadID)) return;          // البوت موقوف في هذه المجموعة
    const ctx = { api, event, helpers, states, deco, cfg, utils };
    for (const cmd of global.client.commands.values()) {
        if (typeof cmd.onEvent !== 'function') continue;
        try { await cmd.onEvent(ctx); }
        catch (e) { log(`خطأ في معالج الأحداث (${cmd.config.name}): ${e && e.stack || e}`, 'error'); }
    }
}

async function handleMessage(api, event) {
    const { senderID, threadID, messageID, body } = event;
    if (!body) return;

    // موقوف في هذه المجموعة؟ لا نرد على أحد، إلا أمر ايقاف/تشغيل من المطور ليتمكن من إعادة التشغيل
    if (power.isOff(threadID) && !power.isPowerCommand(body, cfg.getPrefix(), cfg.isAdmin(String(senderID)))) return;

    if (panel.isBanned(senderID) && !cfg.isAdmin(String(senderID))) return; // محظور من لوحة التحكم

    recordUser(api, senderID, threadID);
    panel.noteMessage(threadID);

    // خبرة على الرسائل العادية (مرة كل 30 ثانية لكل مستخدم)
    const now = Date.now();
    if (now - (xpCooldown.get(senderID) || 0) > 30000) {
        xpCooldown.set(senderID, now);
        helpers.addXP(senderID, 5 + Math.floor(Math.random() * 11)); // يُسجَّل المستوى بصمت بدون إرسال رسالة
    }

    const prefix = cfg.getPrefix();
    // جلسة سونار مفتوحة؟ كل رسالة تذهب للجلسة حتى لو بدأت بالبادئة (مثل اسم الملف .gitignore أو كود CSS)
    const sonar = global.client.commands.get('سونار');
    const inSonar = !!(sonar && typeof sonar.hasSession === 'function' && sonar.hasSession(threadID, senderID));
    if (inSonar || !body.startsWith(prefix)) {
        const handled = await runMessageHooks({ api, event, helpers, states, deco, cfg, utils }); // رسائل عادية (مثل ردود لعبة الوظائف)
        if (handled || !body.startsWith(prefix)) return;
        // لم يلتقطها أحد وهي تبدأ بالبادئة (مثل .سونار لإعادة التشغيل): نكمل كأمر عادي
    }

    const args = body.slice(prefix.length).trim().split(/\s+/);
    const input = (args.shift() || '').toLowerCase();
    if (!input) return;

    const { commands, aliases, cooldowns } = global.client;
    const cmd = commands.get(input) || commands.get(aliases.get(input));
    if (!cmd) return;
    if (panel.isDisabled(cmd.config.name)) return; // عطّلته لوحة التحكم

    const isAdmin = cfg.isAdmin(String(senderID));
    if (cmd.config.adminOnly && !isAdmin) {
        return helpers.reply(api, event, deco.reject('هذا الأمر للمطور فقط'));
    }

    const cdSeconds = cmd.config.cooldown || 0;
    if (cdSeconds && !isAdmin) {
        const key = `${cmd.config.name}:${senderID}`;
        const left = (cooldowns.get(key) || 0) + cdSeconds * 1000 - now;
        if (left > 0) {
            return helpers.reply(api, event, deco.warning(`انتظر ${Math.ceil(left / 1000)} ثانية`));
        }
        cooldowns.set(key, now);
    }

    try {
        log(`${cmd.config.name} ← ${senderID}`, 'CMD');
        panel.noteCommand(cmd.config.name, threadID, senderID);
        await cmd.run({ api, event, args, helpers, states, deco, cfg, utils });
    } catch (e) {
        log(`خطأ في الأمر ${cmd.config.name}: ${e && e.stack || e}`, 'error');
        helpers.reply(api, event, deco.errorBox('حدث خطأ أثناء تنفيذ الأمر'));
    }
}

/* ─────────── التشغيل ─────────── */
function start() {
    loadCommands();
    if (!config.ADMINBOT.length) log('لم يُحدَّد رقم مطور: ضع ADMIN_NUMBERS في الاستضافة أو ADMINBOT في config.json، وإلا لن تعمل أوامر المطور. أرسل «.ايدي» للبوت لمعرفة معرّفك.', 'warn');

    const wa = require('./utils/wa');
    setInterval(() => {}, 1 << 30); // يمنع انتهاء العملية بصمت
    wa.start({
        onMessage: (api, event) => handleMessage(api, event),
        onEvent: (api, event) => runEventHooks(api, event),
        onPollVote: (api, event) => runPollHooks(api, event)
    }).catch(e => { log('تعذّر بدء واتساب: ' + (e && e.stack || e), 'error'); });
}

start();
