/**
 * .تحميل <رابط> — يحمّل الفيديو/الصوت/الصورة من أي رابط ويرسله
 * (انستغرام، تيك توك، فيسبوك، يوتيوب، تويتر، ساوندكلاود، وروابط الملفات المباشرة وغيرها مما يدعمه yt-dlp).
 * أو ردّ على رسالة تحتوي رابطًا بـ .تحميل
 * 🔗 تحميل مباشر: أرسل الرابط وحده (بلا أمر) فيحمّله البوت تلقائيًا (انستغرام، تيك توك، فيسبوك، يوتيوب، تويتر/X، بنترست، ريديت...)
 *   DL_AUTO=0         إيقاف التحميل المباشر بالرابط (يبقى الأمر يعمل)
 *   DL_AUTO_GROUPS=0  تعطيله في المجموعات فقط (يعمل في الخاص)
 *
 * الحدود (يمكن تغييرها بمتغيرات البيئة):
 *   DL_MAX_MB  الحجم الأقصى بالميجا (الافتراضي 100)
 *   DL_MAX_MIN المدة القصوى بالدقائق (الافتراضي 60)
 *   DL_TIMEOUT_MS مهلة التحميل (الافتراضي 10 دقائق)
 * إن فشل إرسال ملف أكبر من 25 ميجا (حد الإرسال الآمن) يعيد البوت التحميل بجودة أقل تلقائيًا.
 *
 * انستغرام وبعض المواقع تطلب تسجيل دخول: ضع كوكيز بصيغة Netscape في Heba_DB/ytdlp_cookies.txt
 * أو في متغير البيئة YTDLP_COOKIES.
 * الدمج (فيديو + صوت منفصلان) يستخدم ffmpeg من النظام أو من حزمة ffmpeg-static تلقائيًا،
 * ثم يُحوَّل أي ملف بترميز لا يدعمه واتساب (opus / vp9 / av1) إلى H.264 + AAC ليظهر الصوت كاملًا.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const { execFile } = require('child_process');

module.exports.config = {
    name: 'تحميل', aliases: ['download', 'dl', 'تنزيل', 'فيديو'],
    description: 'تحميل فيديو أو صوت أو صورة من أي رابط وإرساله',
    usage: 'تحميل <رابط>  (أو رد على رسالة فيها رابط)', category: 'media', cooldown: 20, adminOnly: false
};

const num = (name, def) => Number(process.env[name]) || def;
const MAX_MB = num('DL_MAX_MB', 100), MAX_MIN = num('DL_MAX_MIN', 60), TIMEOUT_MS = num('DL_TIMEOUT_MS', 10 * 60 * 1000);
const SAFE_MB = 25, MAX_PARALLEL = 2;
let running = 0;

let ffmpegBin = null;   // مسار ffmpeg (النظام أو ffmpeg-static) أو '' إن لم يوجد
const ffOk = bin => new Promise(r => execFile(bin, ['-version'], { timeout: 10000 }, e => r(!e)));
async function findFfmpeg() {
    if (ffmpegBin !== null) return ffmpegBin;
    const cands = ['ffmpeg'];
    try { const st = require('ffmpeg-static'); if (st) cands.push(st); } catch (e) { /* غير مثبّت */ }
    for (const c of cands) if (await ffOk(c)) return (ffmpegBin = c);
    return (ffmpegBin = '');
}
const hasFfmpeg = async () => !!(await findFfmpeg());

/** يقرأ ترميز الفيديو/الصوت من ffmpeg -i (بدون ffprobe) */
function probe(bin, file) {
    return new Promise(resolve => execFile(bin, ['-hide_banner', '-i', file], { timeout: 30000, maxBuffer: 2 * 1024 * 1024 }, (err, so, se) => {
        const t = String(se || '') + String(so || '');
        const v = (t.match(/Stream #[^\n]*: Video: (\w+)/) || [])[1] || null;
        const a = (t.match(/Stream #[^\n]*: Audio: (\w+)/) || [])[1] || null;
        resolve({ v, a });
    }));
}

/** واتساب يشغّل الصوت فقط إن كان AAC/MP3 والفيديو H.264؛ نصلح أي ملف بغير ذلك (opus / vp9 / av1 ...) */
async function ensureWhatsappPlayable(file) {
    const bin = await findFfmpeg();
    if (!bin || !/\.(mp4|mkv|webm|mov)$/i.test(file)) return file;
    const { v, a } = await probe(bin, file);
    if (!v) return file;                          // ليس فيديو (صوت فقط مثلًا)
    const vOk = v === 'h264', aOk = !a || a === 'aac' || a === 'mp3';
    if (vOk && aOk && /\.mp4$/i.test(file)) return file;
    const out = file.replace(/\.\w+$/, '') + '.wa.mp4';
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-map', '0:a:0?',
        ...(vOk ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p']),
        ...(a ? (a === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2']) : []),
        '-movflags', '+faststart', out];
    const ok = await new Promise(r => execFile(bin, args, { timeout: TIMEOUT_MS }, e => r(!e)));
    if (ok && fs.existsSync(out) && fs.statSync(out).size > 0) { try { fs.unlinkSync(file); } catch (e) { /* تجاهل */ } return out; }
    try { fs.unlinkSync(out); } catch (e) { /* تجاهل */ }
    return file;
}

/** من الأفضل للأقل: دمج فيديو+صوت (إن وُجد ffmpeg) ثم ملف واحد جاهز، وأخيرًا أي صيغة متاحة (صوت، فيديو بصيغة أخرى...) */
function formatFor(limitMB, merge) {
    const L = `${limitMB}M`, f = [];
    if (merge) for (const h of [1080, 720, 480]) f.push(
        `bv*[height<=${h}][vcodec^=avc1][filesize<${L}]+ba[ext=m4a]`, `bv*[height<=${h}][vcodec^=avc1][filesize_approx<${L}]+ba[ext=m4a]`,
        `bv*[height<=${h}][filesize<${L}]+ba`, `bv*[height<=${h}][filesize_approx<${L}]+ba`);
    for (const h of [1080, 720]) f.push(`b[ext=mp4][height<=${h}][filesize<${L}]`, `b[ext=mp4][height<=${h}][filesize_approx<${L}]`);
    f.push('b[ext=mp4][height<=480]', '18', 'b[height<=480]', 'b[height<=360]', 'b', 'w');
    return f.join('/');
}

/** كوكيز اختيارية لـ yt-dlp (انستغرام وغيره) */
function cookiesArg() {
    try {
        let file = path.join(__dirname, '..', '..', 'Heba_DB', 'ytdlp_cookies.txt');
        if (process.env.YTDLP_COOKIES) {
            file = path.join(os.tmpdir(), 'kira-ytdlp-cookies.txt');
            fs.writeFileSync(file, process.env.YTDLP_COOKIES.replace(/\\n/g, '\n'), { mode: 0o600 });
        }
        return fs.existsSync(file) ? ['--cookies', file] : [];
    } catch (e) { return []; }
}

const extractUrl = text => { const m = String(text || '').match(/https?:\/\/[^\s<>"']+/i); return m ? m[0].replace(/[)\].,،]+$/, '') : null; };

/** يمنع الروابط المحلية/الداخلية (حماية من SSRF) */
function isSafeUrl(u) {
    let url; try { url = new URL(u); } catch (e) { return false; }
    if (!/^https?:$/.test(url.protocol)) return false;
    const h = url.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '[::1]' || h.includes(':')) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
        const [a, b] = h.split('.').map(Number);
        if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return false;
    }
    return true;
}

const runYtdlp = (bin, args) => new Promise(resolve => {
    execFile(bin, args, { timeout: TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C.UTF-8' } },
        (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});

function friendlyError(stderr, timedOut) {
    const s = stderr.toLowerCase();
    if (timedOut) return 'انتهت مهلة التحميل، جرّب فيديو أقصر';
    if (s.includes('unsupported url')) return 'هذا الرابط غير مدعوم أو لا يحتوي فيديو';
    if (s.includes('sign in') || s.includes('login') || s.includes('private') || s.includes('cookies')) return 'الفيديو خاص أو يتطلب تسجيل دخول';
    if (s.includes('video unavailable') || s.includes('not available') || s.includes('removed')) return 'الفيديو غير متاح أو حُذف';
    if (s.includes('does not pass filter')) return `الفيديو أطول من ${MAX_MIN} دقيقة`;
    if (s.includes('http error 429') || s.includes('too many requests')) return 'الموقع يحدّ الطلبات الآن، حاول لاحقًا';
    if (s.includes('no video') || s.includes('there is no video')) return 'لا يوجد فيديو في هذا المنشور';
    return 'تعذّر تحميل الملف من هذا الرابط (إن كان انستغرام فقد يحتاج كوكيز)';
}

const MB = 1024 * 1024;
const IMG_URL = /\.(jpe?g|png|gif|webp)(\?|#|$)/i;
const listFiles = id => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith(`kira-dl-${id}.`) && !f.endsWith('.part')).map(f => path.join(os.tmpdir(), f));
const cleanup = id => { try { for (const f of fs.readdirSync(os.tmpdir())) if (f.startsWith(`kira-dl-${id}.`)) fs.unlinkSync(path.join(os.tmpdir(), f)); } catch (e) { /* تجاهل */ } };

/** رابط صورة مباشر: ننزّله بلا yt-dlp */
async function fetchImage(url, prefix) {
    const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: SAFE_MB * MB, maxRedirects: 5 });
    const ext = (new URL(url).pathname.match(/\.(jpe?g|png|gif|webp)$/i) || [, 'jpg'])[1].toLowerCase();
    const file = `${prefix}.${ext}`;
    fs.writeFileSync(file, Buffer.from(res.data));
    return file;
}

const send = (api, event, body, file) => new Promise(resolve => {
    const stream = fs.createReadStream(file);
    stream.on('error', () => {}); // لا نُسقط البوت إن حُذف الملف أثناء القراءة
    try { api.sendMessage({ body, attachment: stream }, event.threadID, e => resolve(!e), event.messageID); }
    catch (e) { resolve(false); }
});

module.exports.run = async ({ api, event, args, helpers, deco, cfg }) => {
    const p = cfg.getPrefix();
    const url = extractUrl(args.join(' ')) || (event.type === 'message_reply' && event.messageReply ? extractUrl(event.messageReply.body) : null);
    if (!url) return helpers.reply(api, event, deco.warning(`أرسل أي رابط بعد الأمر أو ردّ على رسالة فيها رابط\nمثال: ${p}تحميل https://www.instagram.com/reel/...`));
    return download({ api, event, helpers, deco }, url, false);
};

/* ═══════════ التحميل المباشر بمجرد إرسال الرابط (بلا أمر) ═══════════ */
const AUTO_ON = process.env.DL_AUTO !== '0';
const AUTO_GROUPS = process.env.DL_AUTO_GROUPS !== '0';
// مواقع الفيديو المعروفة + روابط ملفات الفيديو/الصوت المباشرة؛ أي رابط عادي آخر يُتجاهل حتى لا يزعج المحادثات
const AUTO_HOSTS = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|fb\.watch|fb\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|pinterest\.[a-z.]+|pin\.it|reddit\.com|redd\.it|threads\.net|snapchat\.com|vimeo\.com|dailymotion\.com|soundcloud\.com|likee\.video|capcut\.com|streamable\.com|twitch\.tv)$/i;
const AUTO_FILE = /\.(mp4|mov|webm|mkv|mp3|m4a|ogg|wav)(\?|#|$)/i;
const autoSeen = new Map();   // مرسل ← وقت آخر تحميل تلقائي (مهلة 20 ثانية لكل مستخدم)

function autoWanted(url) {
    try { const u = new URL(url); return AUTO_HOSTS.test(u.hostname) || AUTO_FILE.test(u.pathname + u.search); } catch (e) { return false; }
}

/** رسالة عادية (بلا بادئة) فيها رابط → تحميل مباشر */
module.exports.onMessage = async ({ api, event, helpers, deco }) => {
    if (!AUTO_ON) return false;
    const body = String(event.body || '');
    if (!body || event.isGroup && !AUTO_GROUPS) return false;
    const url = extractUrl(body);
    if (!url || !autoWanted(url) || !isSafeUrl(url)) return false;
    // نتجاهل الرسائل الطويلة التي يكون الرابط فيها جزءًا من كلام (مثل نقاش)
    if (body.replace(url, '').trim().length > 60) return false;
    const now = Date.now(), uid = String(event.senderID);
    if (now - (autoSeen.get(uid) || 0) < 20000) return false;
    if (running >= MAX_PARALLEL) return false;
    autoSeen.set(uid, now);
    if (autoSeen.size > 500) autoSeen.delete(autoSeen.keys().next().value);
    // لا ننتظر انتهاء التحميل حتى لا نعطّل معالجة بقية الرسائل
    download({ api, event, helpers, deco }, url, true).catch(e => console.error('download auto:', e && e.message));
    return true;
};

async function download({ api, event, helpers, deco }, url, auto) {
    // في التحميل المباشر داخل المجموعات نسكت عن التحذيرات والأخطاء حتى لا نملأ المحادثة
    const quiet = auto && event.isGroup;
    const reply = t => (quiet && !/^⏳|جاري التحميل/.test(String(t)) ? Promise.resolve(null) : helpers.reply(api, event, t));
    if (!isSafeUrl(url)) return reply(deco.warning('هذا الرابط غير مسموح'));
    if (running >= MAX_PARALLEL) return reply(deco.warning('البوت مشغول بتحميلات أخرى، حاول بعد قليل'));

    running++;
    const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const prefix = path.join(os.tmpdir(), `kira-dl-${id}`);
    let wait = null;
    const dropWait = () => { if (wait && wait.messageID && typeof api.unsendMessage === 'function') api.unsendMessage(String(wait.messageID), () => {}); };
    try {
        wait = await reply(deco.infoBox('⏳ التحميل', 'جاري التحميل... قد يستغرق بضع دقائق للفيديوهات الطويلة'));

        // صورة مباشرة
        let direct = null;
        try { direct = IMG_URL.test(new URL(url).pathname + new URL(url).search) ? await fetchImage(url, prefix) : null; } catch (e) { direct = null; }
        if (direct) {
            const ok = await send(api, event, '🖼️ تم التحميل', direct);
            if (ok) dropWait(); else await reply(deco.errorBox('تعذّر إرسال الصورة'));
            return;
        }

        let bin;
        try { bin = await require('../../utils/ytdlp').ensure(); }
        catch (e) { return reply(deco.errorBox('تعذّر تجهيز أداة التحميل على الخادم، حاول لاحقًا')); }
        const merge = await hasFfmpeg();
        const ffArg = ffmpegBin && ffmpegBin !== 'ffmpeg' ? ['--ffmpeg-location', ffmpegBin] : [];
        const cookies = cookiesArg();

        const limits = MAX_MB > SAFE_MB ? [MAX_MB, SAFE_MB] : [MAX_MB];
        for (let i = 0; i < limits.length; i++) {
            const limit = limits[i], last = i === limits.length - 1;
            cleanup(id);
            const { err, stdout, stderr } = await runYtdlp(bin, [
                '--no-playlist', '--no-warnings', '--restrict-filenames', '--socket-timeout', '30',
                '--max-filesize', `${limit}M`, '--match-filter', `!is_live & duration<=?${MAX_MIN * 60}`,
                '-f', formatFor(limit, merge), '-S', 'vcodec:h264,acodec:aac', ...(merge ? ['--merge-output-format', 'mp4'] : []), ...ffArg, ...cookies,
                '-o', `${prefix}.%(ext)s`, '--print', '%(title).70s', '--no-simulate',
                '--', url
            ]);
            let file = listFiles(id)[0] || null;
            if (file) file = await ensureWhatsappPlayable(file);   // يضمن أن الصوت يعمل في واتساب

            if (!file) {
                if (!err && /larger than max-filesize|too large/i.test(stderr + stdout)) return reply(deco.warning(`الملف أكبر من ${limit} ميجا`));
                return reply(deco.errorBox(err ? friendlyError(stderr, err.killed) : `الملف أكبر من ${limit} ميجا أو لا يمكن تحميله`));
            }
            const size = fs.statSync(file).size;
            if (size > limit * MB) return reply(deco.warning(`الملف أكبر من ${limit} ميجا`));

            const title = stdout.split('\n').map(s => s.trim()).filter(Boolean)[0] || 'تم التحميل';
            if (await send(api, event, `🎬 ${title}`, file)) { dropWait(); return; }

            // فشل الإرسال: إن كان الملف أكبر من حد الإرسال الآمن نعيد بجودة أقل، وإلا نبلّغ
            if (size > SAFE_MB * MB && !last) continue;
            return reply(deco.errorBox(size > SAFE_MB * MB
                ? `تعذّر إرسال الملف (${Math.round(size / MB)} ميجا) لأن واتساب رفضه`
                : 'تعذّر إرسال الملف (ربما بصيغة غير مدعومة)'));
        }
    } finally {
        running--;
        cleanup(id);
    }
}
