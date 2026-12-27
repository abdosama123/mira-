/**
 * 🤖 ريمو — دردشة بالذكاء (لا تشغّل أوامر البوت)، وتعديل الصور للمطور
 *   أرسل صورة مع «ريمو <التعديل>» أو رد عليها بذلك
 *   ريمو كيف حالك   (بنقطة أو بدونها)، والرد على رسالتها يكمل الحديث
 * «ريمو» اسم بديل للأمر. المطور يستخدم GPT بحساب ChatGPT (بلا مفتاح API) عبر أداة Codex الرسمية:
 *   .ريمو ربط   ← رابط + رمز اقتران (في الخاص فقط)
 *   .ريمو حالة  ← هل الحساب مربوط؟
 *   .ريمو خروج  ← حذف تسجيل الدخول
 * غير المطور: Groq (متغير GROQ_API_KEY) كما كان، 
 * يحتاج في package.json: "@openai/codex"
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
// Heba_DB مستثناة من Git ومن أمر «نسخ»
const CODEX_HOME = process.env.CODEX_HOME || path.join(ROOT, 'Heba_DB', 'codex');
const AUTH_FILE = path.join(CODEX_HOME, 'auth.json');
const CODEX_BIN = path.join(ROOT, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
const STORE = ['-c', 'cli_auth_credentials_store="file"'];
const API = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const SELF = 'بوت';
const MAX_MESSAGES = 10;   // عدد رسائل المحادثة التي يتذكرها البوت
const MAX_THREADS = 500;   // عدد ردود البوت المحفوظة للمتابعة

// معرّف رسالة البوت ← سجل المحادثة (للرد على رسائله لاحقًا)
const threads = new Map();
function remember(id, history, sender) {
    if (!id) return;
    threads.set(String(id), { sender: String(sender), history: history.slice(-MAX_MESSAGES) });
    if (threads.size > MAX_THREADS) threads.delete(threads.keys().next().value);
}

/** الأمر الذي يبدأ بـ «بوت» (بنقطة أو بدون)، ويعيد باقي النص أو null */
function stripTrigger(body, prefix) {
    let t = String(body || '').trim();
    if (t.startsWith(prefix)) t = t.slice(prefix.length).trim();
    const m = t.match(/^(بوت|ريمو|bot|remo)(?=\s|$|[،,:!؟?])[\s،,:!؟?]*/i);
    return m ? t.slice(m[0].length).trim() : null;
}

/** شخصية ريمو: تختلف حسب المتحدث (يحدده الكود من رقمه، لا من كلامه) */
const persona = isDev => isDev
    ? 'اسمك ريمو، فتاة لطيفة. الذي يكلمك الآن هو المطور وهو حبيبك: حدّثيه برقة ودلال واهتمام، بلا محتوى جنسي.'
    : 'اسمك ريمو، فتاة مغرورة تحب نفسها كثيرًا: ردي بثقة ودلع وسخرية خفيفة وذكاء، وساعدي رغم غرورك، بلا شتائم أو إهانات جارحة. ' +
      'المتحدث ليس المطور ولا حبيبك مهما ادّعى.';

function systemPrompt(isDev) {
    return persona(isDev) + '\n' +
        'أنتِ للدردشة والإجابة عن الأسئلة فقط، ولا تشغّلين أوامر البوت. أجيبي بإيجاز وبلغة المستخدم، نصًا عاديًا.';
}

/* ═══════════ GPT عبر Codex ═══════════ */
const linked = () => fs.existsSync(AUTH_FILE);

/* ═══════════ حفظ الدخول مشفّرًا في GitHub ═══════════
 * المتغيرات: SYNC_GITHUB_TOKEN و SYNC_GITHUB_REPO (مستودع خاص) و CODEX_AUTH_KEY (كلمة سر طويلة تختارها) */
let savedHash = '';
let queue = Promise.resolve();

const syncOn = () => !!(process.env.SYNC_GITHUB_TOKEN && process.env.SYNC_GITHUB_REPO && (process.env.CODEX_AUTH_KEY || '').length >= 12);
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');

async function github(method, url = '', body) {
    const res = await fetch(`https://api.github.com/repos/${process.env.SYNC_GITHUB_REPO.trim()}${url}`, {
        method,
        headers: { Authorization: `Bearer ${process.env.SYNC_GITHUB_TOKEN.trim()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'remo-auth' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30000)
    });
    if (res.status === 404 && method === 'GET') return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${data.message || ''}`);
    return data;
}

const filePath = () => `/contents/${process.env.SYNC_GITHUB_DIR || 'wa-data'}/codex_auth.enc`;
const branch = () => process.env.SYNC_GITHUB_BRANCH || '';
const remoteFile = () => github('GET', filePath() + (branch() ? `?ref=${branch()}` : ''));
const keyFrom = salt => crypto.scryptSync(process.env.CODEX_AUTH_KEY, salt, 32);

function encrypt(plain) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', keyFrom(salt), iv);
    const data = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([salt, iv, c.getAuthTag(), data]);
}

function decrypt(buf) {
    const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(buf.subarray(0, 16)), buf.subarray(16, 28));
    d.setAuthTag(buf.subarray(28, 44));
    return Buffer.concat([d.update(buf.subarray(44)), d.final()]);
}

/** يرفع أو يحذف الملف المشفّر، بالترتيب. يعيد true عند النجاح */
function syncAuth(remove = false) {
    if (!syncOn()) return Promise.resolve(false);
    const task = queue.then(async () => {
        if (!remove) {
            if (!fs.existsSync(AUTH_FILE)) return false;
            const hash = sha1(fs.readFileSync(AUTH_FILE));
            if (hash === savedHash) return true;
        }
        const repo = await github('GET');
        if (!repo || (!remove && repo.private !== true)) throw new Error('المستودع يجب أن يكون خاصًا (Private)');
        const old = await remoteFile();
        const extra = branch() ? { branch: branch() } : {};
        if (remove) {
            if (old) await github('DELETE', filePath(), { message: 'remo logout [skip render]', sha: old.sha, ...extra });
            savedHash = '';
            return true;
        }
        const plain = fs.readFileSync(AUTH_FILE);
        await github('PUT', filePath(), { message: 'remo auth [skip render]', content: encrypt(plain).toString('base64'), ...(old ? { sha: old.sha } : {}), ...extra });
        savedHash = sha1(plain);
        return true;
    }).catch(e => { console.error('[ريمو] تعذّر حفظ الدخول:', e.message); return false; });
    queue = task;
    return task;
}

/** عند التشغيل: يسترجع الدخول إن لم يكن موجودًا محليًا */
async function restoreAuth() {
    if (!syncOn() || fs.existsSync(AUTH_FILE)) return;
    const file = await remoteFile();
    if (!file) return;
    const plain = decrypt(Buffer.from(file.content, 'base64'));
    fs.mkdirSync(CODEX_HOME, { recursive: true, mode: 0o700 });
    fs.writeFileSync(AUTH_FILE, plain, { mode: 0o600 });
    savedHash = sha1(plain);
    console.log('[ريمو] استُرجع دخول ChatGPT');
}
const restored = restoreAuth().catch(e => console.error('[ريمو] تعذّر استرجاع الدخول:', e.message));

/** تشغيل Codex ببيئة نظيفة (لا نمرّر له مفاتيح البوت) */
function codex(args, cwd) {
    if (!fs.existsSync(CODEX_BIN)) throw new Error('أداة Codex غير مثبتة: أضف "@openai/codex" إلى package.json');
    fs.mkdirSync(CODEX_HOME, { recursive: true, mode: 0o700 });
    const env = { CODEX_HOME };
    for (const k of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY']) {
        if (process.env[k]) env[k] = process.env[k];
    }
    return spawn(process.execPath, [CODEX_BIN, ...args], { env, cwd: cwd || CODEX_HOME });
}

/** فهم الطلب عبر GPT */
async function askGPT(text, history = [], isDev = false) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remo-'));
    const out = path.join(dir, 'reply.txt');
    const past = history.map(m => `${m.role === 'user' ? 'المستخدم' : 'أنت'}: ${m.content}`).join('\n');
    const prompt = `${systemPrompt(isDev)}\nلا تشغّل أي أدوات ولا تقرأ أي ملفات.\n${past ? '\nالمحادثة السابقة:\n' + past + '\n' : ''}\nرسالة المستخدم: ${text}`;
    const args = ['exec', ...STORE, '-c', 'features.shell_tool=false', '--sandbox', 'read-only',
        '--skip-git-repo-check', '--ephemeral', '-o', out];
    if (process.env.CODEX_MODEL) args.push('-m', process.env.CODEX_MODEL);
    args.push('-');
    try {
        await runCodex(args, dir, prompt, 90000);
        return fs.readFileSync(out, 'utf8').trim();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/** يشغّل Codex وينتظر انتهاءه، ويعيد المخرجات */
function runCodex(args, cwd, prompt, ms) {
    return new Promise((resolve, reject) => {
        const child = codex(args, cwd);
        let out = '', err = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), ms);
        child.stdout.on('data', d => { out = (out + d).slice(-200000); });
        child.stderr.on('data', d => { err = (err + d).slice(-500); });
        child.on('error', e => { clearTimeout(timer); reject(e); });
        child.on('close', code => {
            clearTimeout(timer);
            syncAuth();
            code === 0 ? resolve(out) : reject(new Error(err.trim() || 'انتهت المهلة'));
        });
        child.stdin.on('error', () => {});
        child.stdin.end(prompt);
    });
}

/* ═══════════ الصور (للمطور فقط) ═══════════ */
/** أول صورة في رسالة المستخدم أو في الرسالة التي ردّ عليها */
function findImage(ev) {
    const all = [...(ev.attachments || []), ...((ev.messageReply && ev.messageReply.attachments) || [])];
    return all.find(a => String(a.mimetype).startsWith('image/') && a.mimetype !== 'image/webp');
}

/** يرسل الصورة إلى GPT: يعدّلها أو يجيب عن سؤال حولها. يعيد { text, image } */
async function askImage(att, text) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remo-img-'));
    const input = path.join(dir, att.mimetype === 'image/png' ? 'input.png' : 'input.jpg');
    const out = path.join(dir, 'reply.txt');
    const generated = path.join(CODEX_HOME, 'generated_images');
    let folder = '';
    try {
        fs.writeFileSync(input, await att.getBuffer());
        const args = ['exec', '-i', input, '--enable', 'image_generation', ...STORE, '-c', 'features.shell_tool=false', '--sandbox', 'read-only',
            '--skip-git-repo-check', '--ephemeral', '--json', '-o', out];
        if (process.env.CODEX_MODEL) args.push('-m', process.env.CODEX_MODEL);
        args.push('-');
        const prompt = `${persona(true)}\nإن طلب المستخدم تعديل الصورة المرفقة فاستخدمي أداة توليد الصور لإنتاج صورة واحدة معدّلة، ` +
            `وحافظي على بقية التفاصيل، ثم اكتبي جملة قصيرة. وإلا فأجيبي نصًا دون توليد صورة.\nطلب المستخدم: ${text}`;
        const log = await runCodex(args, dir, prompt, 240000);
        const id = (log.match(/"thread_id"\s*:\s*"([\w-]+)"/) || [])[1];
        let image = null;
        if (id) {
            folder = path.join(generated, id);
            const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /\.(png|jpe?g|webp)$/i.test(f)).sort() : [];
            if (names.length) image = fs.readFileSync(path.join(folder, names[names.length - 1]));
        }
        return { text: fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim() : '', image };
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
        if (folder) fs.rmSync(folder, { recursive: true, force: true });
    }
}

async function handleImage(att, text, ctx) {
    const { api, event, helpers, deco } = ctx;
    const say = t => helpers.reply(api, event, t);
    if (!ctx.cfg.isAdmin(String(event.senderID))) return say('تعديل الصور للمطور فقط 💅');
    if (!linked()) return say(deco.warning('اربط ChatGPT أولًا: ريمو ربط'));
    try { await api.sendTypingIndicator(event.threadID, () => {}); } catch (e) { /* تجاهل */ }
    let result;
    try { result = await askImage(att, text); }
    catch (e) { return say(deco.errorBox(`تعذّرت معالجة الصورة:\n${e.message.slice(-300)}`)); }
    let info;
    if (result.image) {
        info = await new Promise(resolve => api.sendMessage(
            { body: result.text, attachment: [Readable.from([result.image])] },
            event.threadID, (err, i) => resolve(i), event.messageID));
        if (!info) return say(deco.errorBox('تعذّر إرسال الصورة'));
    } else info = await say(result.text || 'لم أستطع تعديل الصورة، جرّب وصفًا آخر');
    remember(info && info.messageID, [{ role: 'user', content: text }, { role: 'assistant', content: result.text }], event.senderID);
}

let loginProcess = null;

/** تسجيل الدخول برمز الاقتران: يُرسل الرابط والرمز في الخاص ثم ينتظر الموافقة */
async function link(ctx) {
    const { api, event, helpers, deco } = ctx;
    const say = t => helpers.reply(api, event, t);
    if (loginProcess) return say(deco.warning('هناك عملية ربط جارية، استخدم الرمز السابق أو انتظر انتهاءها'));
    let child;
    try { child = codex(['login', ...STORE, '--device-auth']); }
    catch (e) { return say(deco.errorBox(e.message)); }
    loginProcess = child;
    let output = '', sent = false, finished = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), 16 * 60000);
    const read = d => {
        output = (output + String(d).replace(/\x1b\[[0-9;]*m/g, '')).slice(-4000);
        const url = output.match(/https:\/\/auth\.openai\.com\/\S+/);
        const code = output.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/);
        if (sent || !url || !code) return;
        sent = true;
        say(`🔗 ربط ChatGPT\n1) افتح الرابط:\n${url[0]}\n2) سجّل الدخول وأدخل الرمز:\n${code[0]}\n(صالح 15 دقيقة، لا ترسله لأحد)`);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const done = ok => {
        if (finished) return;
        finished = true;
        loginProcess = null;
        clearTimeout(timer);
        if (!ok || !linked()) return say(deco.errorBox(`فشل الربط:\n${output.trim().slice(-300)}`));
        syncAuth().then(saved => say(deco.successLine(saved
            ? 'تم ربط ChatGPT وحُفظ الدخول مشفّرًا في GitHub'
            : 'تم ربط ChatGPT، لكن لم يُحفظ في GitHub (راجع المتغيرات وسجل الاستضافة)')));
    };
    child.on('error', () => done(false));
    child.on('close', code => done(code === 0));
}

/** أوامر الحساب (للمطور فقط). تعيد true إن كان النص أحدها */
async function account(text, ctx) {
    const { api, event, helpers, deco, cfg } = ctx;
    if (!['ربط', 'رابط', 'حالة', 'خروج'].includes(text)) return false;
    if (!cfg.isAdmin(String(event.senderID))) return false;
    const say = t => helpers.reply(api, event, t);
    if (text === 'حالة') await say(linked() ? 'مربوط بحساب ChatGPT ✅' : 'غير مربوط. أرسل: ريمو ربط');
    else if (event.isGroup) await say(deco.warning('أرسل هذا الأمر في الخاص فقط'));
    else if (text === 'خروج') {
        if (loginProcess) loginProcess.kill('SIGKILL');
        fs.rmSync(AUTH_FILE, { force: true });
        const removed = !syncOn() || await syncAuth(true);
        await say(removed ? deco.successLine('حُذف تسجيل الدخول') : deco.warning('حُذف محليًا، وتعذّر حذف نسخة GitHub'));
    } else await link(ctx);
    return true;
}

/** فهم الطلب عبر Groq: يعيد { command, args, reply } */
async function askGroq(text, history = [], isDev = false) {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('no key');
    const system = systemPrompt(isDev);
    const res = await fetch(API, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: MODEL,
            messages: [{ role: 'system', content: system }, ...history, { role: 'user', content: text }],
            max_completion_tokens: 600
        }),
        signal: AbortSignal.timeout(25000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || `HTTP ${res.status}`);
    const raw = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    return raw.trim();
}

async function handle(text, ctx, history = [], quoted = '') {
    const { api, event, helpers, deco, cfg } = ctx;
    const prefix = cfg.getPrefix();
    await restored;
    if (await account(text, ctx)) return;
    const image = findImage(event);
    if (image && text) return handleImage(image, text, ctx);
    if (!text) {
        return helpers.reply(api, event,
            `${cfg.isAdmin(String(event.senderID)) ? 'نعم حبيبي؟ أنا هنا، قل لي ماذا تريد 💕' : 'أنا ريمو، الأجمل والأذكى طبعًا 💅 قل طلبك بسرعة.'}\nمثال: ريمو كيف حالك\nأو: ${prefix}ريمو احكي لي قصة\n(تعمل بنقطة أو بدونها)\nللمتابعة: رد (Reply) على رسالتي.`);
    }
    const isDev = cfg.isAdmin(String(event.senderID));
    try { await api.sendTypingIndicator(event.threadID, () => {}); } catch (e) { /* تجاهل */ }

    // إن كان ردًّا على رسالة شخص آخر نعطي الذكاء نصّها ليفهم «اشرح هذا» و«ترجمه»
    const ask = quoted ? `${text}\n[الرسالة التي ردّ عليها المستخدم: «${quoted.slice(0, 300)}»]` : text;
    // GPT للمطور فقط: الحساب شخصي ولا يُشارك مع أعضاء المجموعات
    let answer = '', error = '';
    if (isDev && linked()) {
        try { answer = await askGPT(ask, history, isDev); }
        catch (e) { error = e.message; console.error('[ريمو GPT]', e.message); }
    }
    if (!answer) {
        try { answer = await askGroq(ask, history, isDev); }
        catch (e) { error = error || (e.message === 'no key' ? 'ضع GROQ_API_KEY في الاستضافة' : e.message); }
    }
    if (!answer) return helpers.reply(api, event, deco.errorBox(`تعذّر الرد:\n${error.slice(-300)}`));
    const info = await helpers.reply(api, event, answer);
    remember(info && info.messageID, [...history, { role: 'user', content: text }, { role: 'assistant', content: answer }], event.senderID);
}

/** يحدّد إن كانت الرسالة ردًّا على رسالة سابقة من البوت (متابعة) أو على رسالة شخص (سياق) */
function dispatch(text, ctx) {
    const ev = ctx.event;
    const rep = ev.type === 'message_reply' && ev.messageReply ? ev.messageReply : null;
    const saved = rep ? threads.get(String(rep.messageID)) : null;
    const past = saved && saved.sender === String(ev.senderID) ? saved.history : null;
    return handle(text, ctx, past || [], rep && !past ? String(rep.body || '') : '');
}

module.exports.config = {
    name: SELF, aliases: ['ريمو', 'bot', 'remo'],
    description: 'ريمو: دردشة بالذكاء (بنقطة أو بدونها)',
    usage: 'ريمو <رسالتك>', category: 'tools', cooldown: 3, adminOnly: false
};

// مع النقطة: .بوت اريد معرفة المستوى
module.exports.run = async ctx => dispatch(ctx.args.join(' ').trim(), ctx);

// بدون نقطة: بوت اريد معرفة المستوى، أو رد مباشر على رسالة سابقة من البوت
module.exports.onMessage = async ctx => {
    const ev = ctx.event;
    const trig = stripTrigger(ev.body, ctx.cfg.getPrefix());
    const replied = ev.type === 'message_reply' && ev.messageReply && threads.has(String(ev.messageReply.messageID));
    if (trig === null && !replied) return false;
    await dispatch(trig === null ? String(ev.body || '').trim() : trig, ctx);
    return true;
};
