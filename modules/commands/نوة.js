/**
 * 🧪 .نوة — اردد على رسالة فيها كود أو ملف أو zip، فيجرّبه البوت في بيئة Docker معزولة ويخبرك بما حدث.
 *
 *   (رد على كود/ملف/zip)  .نوة          ← يفحص ويشغّل ويصحّح ويرسل التقرير
 *   (رد على كود)          .نوة py       ← لفرض اللغة: js أو py أو sh
 *   (رد على تقرير البوت)  لماذا فشل؟     ← يجيب عن أي شيء في الملف أو الاختبار أو التصحيح (بلا بادئة)
 *
 * كيف يعمل:
 *   1) يستخرج الملف (وzip بأمان: حد للعدد والحجم وبلا مسارات خطرة) إلى مجلد مؤقت.
 *   2) يحدّد اللغة ونقطة التشغيل (Node أو Python أو sh)، ويفحص الصياغة ثم يشغّله.
 *   3) إن فشل وكان مفتاح Groq موجودًا: يطلب من النموذج إصلاحه ويعيد الاختبار (حتى NOWA_MAX_FIX مرات).
 *   4) يرسل تقريرًا بالعربية + الملفات المصحّحة، ويحفظ ملخص الجلسة ليجيب عن ردودك.
 *
 * أماكن التشغيل (بالترتيب): مشغّل خارجي على Render ← Docker ← تشغيل محلي على جهاز البوت (NOWA_LOCAL=1) ← فحص ثابت فقط.
 *   • التشغيل المحلي: يشغّل الكود على جهاز البوت نفسه في مجلد مؤقت يُحذف بعده، ببيئة نظيفة (بلا متغيرات البيئة ولا المفاتيح)،
 *     مهلة صارمة وحدود للمعالج وحجم الملفات، وبقطع الإنترنت عن الكود إن سمح الجهاز بذلك (unshare). لا يوجد عزل للملفات:
 *     الكود يستطيع قراءة ملفات البوت (مثل جلسة واتساب)، لذا لا تختبر به إلا ملفاتك أنت، ولا تردّ به على ملفات غيرك.
 *   • الواجهة الويب: صفحة /nowa على رابط البوت (utils/nowaWeb.js) تحتاج NOWA_WEB_PASSWORD (أو PANEL_PASSWORD) بـ8 أحرف فأكثر.
 *   • المشغّل الخارجي: ضع NOWA_RUNNER_URL (رابط خدمة المشغّل) و NOWA_RUNNER_TOKEN (كلمة السر نفسها RUNNER_TOKEN هناك).
 *     يُنشر على حساب Render ثانٍ فارغ بلا أسرار (ملفا runner/server.js وDockerfile). الإنترنت فيه مفتوح للكود (لا يمكن قطعه على Render).
 *
 * الأمان (مهم):
 *   • الكود لا يُشغَّل أبدًا على جهاز البوت نفسه. التشغيل داخل Docker فقط: بلا إنترنت، ذاكرة ومعالج وعمليات محدودة،
 *     نظام ملفات للقراءة فقط، بلا صلاحيات، مستخدم غير root، مع مهلة صارمة.
 *   • الأمر للمطورين فقط (adminOnly).
 *   • إن لم يتوفر Docker يعمل «فحص ثابت» فقط (فحص الصياغة دون تشغيل الكود) + تحليل Groq، ويوضّح التقرير ذلك.
 *   • تثبيت الحزم (npm/pip) يتم في خطوة منفصلة بإنترنت لكن بلا تنفيذ سكربتات التثبيت (--ignore-scripts / ملفات wheel فقط)،
 *     ثم يُشغَّل الكود نفسه بلا إنترنت. عطّله بـ NOWA_INSTALL=0.
 *
 * متغيرات البيئة (كلها اختيارية):
 *   GROQ_API_KEY / GROQ_MODEL   للتصحيح والشرح والإجابة عن الأسئلة
 *   NOWA_LOCAL (0)              ضع 1 لتشغيل الكود على جهاز البوت نفسه (انظر التحذير أعلاه)
 *   NOWA_WEB_PASSWORD           كلمة سر واجهة /nowa (إن لم تُضبط تُستخدم PANEL_PASSWORD)
 *   NOWA_SESSION_MIN (180)      مدة بقاء ملخص الجلسة في الذاكرة للإجابة عن الأسئلة (بالدقائق)
 *   NOWA_RUNNER_URL / NOWA_RUNNER_TOKEN   المشغّل الخارجي على Render (اختياري)
 *   NOWA_MAX_MB (10)            أقصى حجم للملف المردود عليه
 *   NOWA_RUN_SEC (20)           مهلة تشغيل الكود
 *   NOWA_INSTALL_SEC (240)      مهلة تثبيت الحزم (المشاريع الكبيرة قد تحتاج 300+)
 *   NOWA_CTX_CHARS (9000)       حجم الكود المرسل إلى Groq في كل طلب؛ صغّره إن ظهر خطأ «Request too large»
 *   NOWA_MAX_FIX (3)            أقصى عدد محاولات تصحيح
 *   NOWA_INSTALL (1)            ضع 0 لمنع تثبيت الحزم
 *   NOWA_MEM (256m)             ذاكرة الحاوية
 *   NOWA_IMAGE_NODE (node:20-alpine) / NOWA_IMAGE_PY (python:3.12-alpine)   صور Docker
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile } = require('child_process');

module.exports.config = {
    name: 'نوة', aliases: ['جرب', 'sandbox', 'نوا'],
    description: 'يشغّل الكود أو الملف أو الـ zip المردود عليه في بيئة معزولة ويخبرك بالنتيجة',
    usage: 'نوة (بالرد على كود أو ملف أو zip) [js|py|sh]', category: 'admin', cooldown: 20, adminOnly: true
};

const num = (n, d) => Number(process.env[n]) || d;
const MAX_MB = num('NOWA_MAX_MB', 10), RUN_SEC = num('NOWA_RUN_SEC', 20), INSTALL_SEC = num('NOWA_INSTALL_SEC', 240), MAX_FIX = num('NOWA_MAX_FIX', 3);
const INSTALL = process.env.NOWA_INSTALL !== '0';
const MEM = process.env.NOWA_MEM || '256m';
const CTX_CHARS = Math.max(3000, num('NOWA_CTX_CHARS', 9000));          // حجم الكود المرسل إلى Groq (حدّه المجاني بالدقيقة صغير)
const IMG = { node: process.env.NOWA_IMAGE_NODE || 'node:20-alpine', py: process.env.NOWA_IMAGE_PY || 'python:3.12-alpine' };
IMG.sh = IMG.node;
const RUNNER_URL = String(process.env.NOWA_RUNNER_URL || '').trim().replace(/\/+$/, ''), RUNNER_TOKEN = String(process.env.NOWA_RUNNER_TOKEN || '').trim();
const REMOTE = !!(RUNNER_URL && RUNNER_TOKEN);
const LOCAL = process.env.NOWA_LOCAL === '1';
const MODE_NAME = { remote: 'مشغّل خارجي منفصل على Render', docker: 'Docker معزول', local: 'تشغيل محلي على جهاز البوت (عزل جزئي)', static: 'فحص ثابت بلا تشغيل' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';
const SESSION_TTL = Math.max(5, Number(process.env.NOWA_SESSION_MIN) || 180) * 60 * 1000;
const LANG_NAME = { node: 'Node.js', py: 'Python', sh: 'Shell' };

const clip = (s, n, tail) => { s = String(s || '').trim(); return s.length <= n ? s : (tail ? '…' + s.slice(-n) : s.slice(0, n) + '…'); };
const rnd = () => crypto.randomBytes(5).toString('hex');
/** مقتطف خطأ للتقرير: تتبّع Python سطره المهم في آخره، أما Node والبقية ففي أولها */
const errSnip = (t, n) => clip(t, n, /Traceback \(most recent call last\)/.test(String(t)));

/* ═══════════════ مسارات وأسماء آمنة ═══════════════ */
/** يحوّل اسم مسار داخل الأرشيف إلى مسار نسبي آمن أو null إن كان خطرًا */
function safeRel(name) {
    let n = String(name || '').replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    if (!n || n.startsWith('/') || /^[a-zA-Z]:/.test(n)) return null;
    const parts = n.split('/').filter(p => p !== '' && p !== '.');
    if (!parts.length || parts.some(p => p === '..')) return null;
    if (parts[0] === '__MACOSX' || parts.includes('.git') || parts.includes('node_modules')) return null;
    const clean = parts.map(p => p.replace(/[^\p{L}\p{N}._\-+@ ]/gu, '_').slice(0, 100));
    if (clean.length > 12) return null;
    return clean.join('/');
}
const inside = (root, p) => { const r = path.resolve(root), t = path.resolve(p); return t === r || t.startsWith(r + path.sep); };

/* ═══════════════ فك zip بأمان (بلا مكتبات) ═══════════════ */
const ZIP_MAX_FILES = 400, ZIP_MAX_TOTAL = 30 * 1048576, ZIP_MAX_ENTRY = 8 * 1048576;
const isZip = b => Buffer.isBuffer(b) && b.length > 22 && b.readUInt32LE(0) === 0x04034b50;

/** يعيد قائمة { rel, data } بعد التحقق من المسارات والأحجام */
function readZip(buf) {
    let e = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('ملف zip تالف أو غير مدعوم');
    const n = buf.readUInt16LE(e + 10);
    let off = buf.readUInt32LE(e + 16);
    if (n > ZIP_MAX_FILES) throw new Error(`عدد الملفات داخل الـ zip كبير (${n}، الحد ${ZIP_MAX_FILES})`);
    const list = [];
    let total = 0;
    for (let k = 0; k < n; k++) {
        if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw new Error('فهرس الـ zip تالف');
        const flag = buf.readUInt16LE(off + 8), method = buf.readUInt16LE(off + 10);
        const csize = buf.readUInt32LE(off + 20), usize = buf.readUInt32LE(off + 24);
        const nlen = buf.readUInt16LE(off + 28), elen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
        const lho = buf.readUInt32LE(off + 42);
        const name = buf.slice(off + 46, off + 46 + nlen).toString('utf8');
        off += 46 + nlen + elen + clen;
        if (name.endsWith('/') || (flag & 1)) continue;                       // مجلد أو ملف مشفّر
        const rel = safeRel(name);
        if (!rel) continue;
        if (usize > ZIP_MAX_ENTRY) throw new Error(`الملف «${rel}» كبير جدًا داخل الـ zip`);
        total += usize;
        if (total > ZIP_MAX_TOTAL) throw new Error('حجم محتوى الـ zip بعد الفك كبير جدًا');
        if (lho + 30 > buf.length) continue;
        const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
        const raw = buf.slice(start, start + csize);
        let data;
        try {
            if (method === 0) data = raw;
            else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: usize + 1 });
            else continue;
        } catch (err) { continue; }                                            // بيانات تالفة أو تتجاوز الحجم المعلن
        if (data.length > usize) continue;
        list.push({ rel, data });
    }
    if (!list.length) throw new Error('لا توجد ملفات صالحة داخل الـ zip');
    // مجلد علوي واحد (مثل ملفات GitHub: Project-main/) نزيله
    const first = list[0].rel.split('/')[0];
    if (list.length > 1 && list.every(f => f.rel.includes('/') && f.rel.split('/')[0] === first)) list.forEach(f => { f.rel = f.rel.slice(first.length + 1); });
    return list;
}

function writeFiles(dir, list) {
    for (const f of list) {
        const p = path.join(dir, f.rel);
        if (!inside(dir, p)) continue;
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, f.data);
    }
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.npm-cache', '__pycache__', '.pydeps']);
function listFiles(dir) {
    const out = [];
    (function walk(d, rel) {
        let ents = [];
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
        for (const en of ents) {
            if (out.length >= 400) return;
            const r = rel ? rel + '/' + en.name : en.name;
            if (en.isDirectory()) { if (!SKIP_DIRS.has(en.name)) walk(path.join(d, en.name), r); }
            else if (en.isFile() && !/\.pyc$/.test(en.name)) out.push(r);
        }
    })(dir, '');
    return out.sort();
}

function chmodR(dir) {
    try { fs.chmodSync(dir, 0o777); } catch (e) { return; }
    for (const en of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(en.name) && en.name !== '__pycache__') continue;
        const p = path.join(dir, en.name);
        try { if (en.isDirectory()) chmodR(p); else if (en.isFile()) fs.chmodSync(p, 0o666); } catch (e) { /* تجاهل */ }
    }
}

const readText = (dir, rel, max = 200000) => {
    try {
        const b = fs.readFileSync(path.join(dir, rel));
        if (b.length > max || b.includes(0)) return null;
        return b.toString('utf8');
    } catch (e) { return null; }
};

/* ═══════════════ تحديد اللغة ونقطة التشغيل ═══════════════ */
const HINTS = { js: 'node', node: 'node', javascript: 'node', py: 'py', python: 'py', sh: 'sh', bash: 'sh', shell: 'sh' };
const EXT = { node: 'js', py: 'py', sh: 'sh' };

function guessLang(code) {
    if (/^#!.*\b(ba)?sh\b/m.test(code) || /^\s*(echo|cd|ls|apt|apt-get|chmod|mkdir|export)\s/m.test(code) && !/[;{}]\s*$/m.test(code)) return 'sh';
    if (/\b(const|let|var)\s+\w+|require\(|console\.|=>|module\.exports|import .* from ['"]/.test(code)) return 'node';
    if (/^\s*(def |class \w+.*:|import \w+|from \w+ import|print\()/m.test(code)) return 'py';
    return 'node';
}

/** يستخرج الكود من نص الرسالة (يدعم ``` ```) */
function codeFromBody(body, hint) {
    const text = String(body || '');
    const fence = text.match(/```([\w+-]*)\n?([\s\S]*?)```/);
    const code = (fence ? fence[2] : text).replace(/^\n+|\s+$/g, '');
    if (code.length < 3) return null;
    const lang = hint || HINTS[String((fence && fence[1]) || '').toLowerCase()] || guessLang(code);
    return { name: `snippet.${EXT[lang]}`, data: Buffer.from(code, 'utf8'), lang };
}

function detect(files, dir, hint) {
    const js = files.filter(f => /\.(c|m)?js$/.test(f));
    const py = files.filter(f => /\.py$/.test(f));
    const sh = files.filter(f => /\.sh$/.test(f));
    let lang = hint || null;
    if (!lang) {
        if (files.includes('package.json') || (js.length && js.length >= py.length)) lang = 'node';
        else if (py.length) lang = 'py';
        else if (sh.length) lang = 'sh';
    }
    if (!lang) return null;
    const pool = { node: js, py, sh }[lang];
    if (!pool.length) return null;
    const top = f => f.split('/').length;
    let entry = null;
    if (lang === 'node' && files.includes('package.json')) {
        try {
            const pj = JSON.parse(readText(dir, 'package.json') || '{}');
            const m = pj.scripts && pj.scripts.start && String(pj.scripts.start).match(/node\s+([^\s&;|]+)/);
            for (const c of [pj.main, m && m[1]]) { if (c) { const r = String(c).replace(/^\.\//, ''); if (pool.includes(r)) { entry = r; break; } } }
        } catch (e) { /* package.json تالف */ }
    }
    if (!entry) {
        const prefer = { node: ['index.js', 'main.js', 'start.js', 'app.js', 'bot.js', 'server.js'], py: ['main.py', 'app.py', 'bot.py', 'index.py', 'run.py'], sh: ['run.sh', 'start.sh', 'main.sh'] }[lang];
        entry = prefer.find(p => pool.includes(p)) || [...pool].sort((a, b) => top(a) - top(b) || a.length - b.length)[0];
    }
    return {
        lang, entry, checks: pool.slice(0, 60),
        needInstall: lang === 'node' ? files.includes('package.json') : lang === 'py' ? files.includes('requirements.txt') : false
    };
}

/* ═══════════════ Docker ═══════════════ */
function exec(cmd, args, timeoutMs) {
    return new Promise(resolve => {
        execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1048576, killSignal: 'SIGKILL', windowsHide: true }, (err, stdout, stderr) => {
            resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || ''), killed: !!(err && err.killed), missing: !!(err && err.code === 'ENOENT') });
        });
    });
}

let dockerState = null, dockerAt = 0;
async function dockerOk() {
    if (dockerState !== null && Date.now() - dockerAt < 60000) return dockerState;
    const r = await exec('docker', ['version', '--format', '{{.Server.Version}}'], 10000);
    dockerState = r.code === 0 && r.out.trim().length > 0;
    dockerAt = Date.now();
    return dockerState;
}

const pulled = new Set();
async function ensureImage(image) {
    if (pulled.has(image)) return true;
    const have = await exec('docker', ['image', 'inspect', image], 15000);
    if (have.code !== 0) {
        const pull = await exec('docker', ['pull', image], 5 * 60 * 1000);
        if (pull.code !== 0) return false;
    }
    pulled.add(image);
    return true;
}

/** يشغّل سكربت sh داخل حاوية معزولة. net=true فقط لخطوة تثبيت الحزم. */
async function dockerRun({ dir, image, script, args = [], net = false, sec, mem = MEM, env = [] }) {
    chmodR(dir);
    const name = 'nowa-' + rnd();
    const a = ['run', '--rm', '--name', name, '--network', net ? 'bridge' : 'none', '--memory', mem, '--memory-swap', mem, '--cpus', '1', '--pids-limit', '256',
        '--read-only', '--tmpfs', '/tmp:rw,exec,size=256m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '-u', '1000:1000',
        '-e', 'HOME=/tmp', '-e', 'CI=1'];
    for (const e of env) a.push('-e', e);
    a.push('-v', `${dir}:/work`, '-w', '/work', image, 'sh', '-c', script, 'sh', ...args);
    const r = await exec('docker', a, (sec + 15) * 1000);
    if (r.killed) await exec('docker', ['rm', '-f', name], 15000);
    return { ...r, out: clip(r.out + (r.err && r.code !== 0 ? '\n' + r.err : ''), 20000, true) };
}

const CHECK = {
    node: 'for f in "$@"; do o=$(node --check "$f" 2>&1) || { echo "### FAIL $f"; echo "$o"; }; done',
    py: 'for f in "$@"; do o=$(python -B -c "import sys; compile(open(sys.argv[1],encoding=\'utf-8\').read(), sys.argv[1], \'exec\')" "$f" 2>&1) || { echo "### FAIL $f"; echo "$o"; }; done',
    sh: 'for f in "$@"; do o=$(sh -n "$f" 2>&1) || { echo "### FAIL $f"; echo "$o"; }; done'
};
const RUNNER = {
    node: sec => `timeout -s KILL ${sec} node "$1" > /tmp/o 2>&1; rc=$?; head -c 20000 /tmp/o; echo; echo "### EXIT $rc"`,
    py: sec => `PYTHONPATH=/work/.pydeps PYTHONUNBUFFERED=1 timeout -s KILL ${sec} python -B "$1" > /tmp/o 2>&1; rc=$?; head -c 20000 /tmp/o; echo; echo "### EXIT $rc"`,
    sh: sec => `timeout -s KILL ${sec} sh "$1" > /tmp/o 2>&1; rc=$?; head -c 20000 /tmp/o; echo; echo "### EXIT $rc"`
};
const INSTALLER = {
    node: 'npm install --ignore-scripts --no-audit --no-fund --loglevel=error --cache /tmp/.npm 2>&1 | tail -c 4000',
    py: 'pip install --no-cache-dir --only-binary=:all: --target /work/.pydeps -r requirements.txt 2>&1 | tail -c 4000'
};

const ERR_RE = /(Error|Exception|Traceback|Cannot find module|ModuleNotFoundError|SyntaxError|UnhandledPromiseRejection|ENOENT|EADDRINUSE|not found)/;

/* ───── المشغّل الخارجي (Render) ───── */
const rhead = () => ({ Authorization: `Bearer ${RUNNER_TOKEN}`, 'Content-Type': 'application/json' });

/** يوقظ الخدمة (Render المجانية تنام) وينتظر جاهزيتها؛ يعيد null إن لم تستجب */
async function remoteWake(maxMs = 100000) {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
        try {
            const r = await fetch(RUNNER_URL + '/health', { signal: AbortSignal.timeout(15000) });
            if (r.ok) { const j = await r.json().catch(() => ({})); if (j && j.ok) return j; }
        } catch (e) { /* ما زالت تستيقظ */ }
        await sleep(4000);
    }
    return null;
}

async function attemptRemote(env) {
    const { work, pl } = env;
    const files = listFiles(work);
    const payload = [];
    let total = 0;
    for (const f of files) {
        const b = fs.readFileSync(path.join(work, f));
        total += b.length;
        if (total > 12 * 1048576) throw new Error('حجم الملفات كبير على المشغّل الخارجي (الحد 12MB)');
        payload.push({ path: f, b64: b.toString('base64') });
    }
    const body = JSON.stringify({ lang: pl.lang, entry: pl.entry, checks: pl.checks.filter(f => files.includes(f)), files: payload, install: INSTALL && pl.needInstall, runSec: RUN_SEC, installSec: INSTALL_SEC });
    let id = null;
    for (let i = 0; i < 12 && !id; i++) {
        const r = await fetch(RUNNER_URL + '/jobs', { method: 'POST', headers: rhead(), body, signal: AbortSignal.timeout(60000) });
        if (r.status === 202) id = (await r.json()).id;
        else if (r.status === 429) {
            const j = await r.json().catch(() => ({}));
            if (j && j.error === 'locked') throw new Error('المشغّل قفل الوصول مؤقتًا بسبب محاولات رمز خاطئة، تأكد من NOWA_RUNNER_TOKEN وانتظر 10 دقائق');
            await sleep(5000);                                              // المشغّل مشغول بمهمة أخرى
        }
        else if (r.status === 401) throw new Error('رمز المشغّل (NOWA_RUNNER_TOKEN) غير صحيح');
        else throw new Error(`المشغّل ردّ بالرمز ${r.status}`);
    }
    if (!id) throw new Error('المشغّل مشغول، حاول بعد قليل');
    const until = Date.now() + (INSTALL_SEC + RUN_SEC + 150) * 1000;
    while (Date.now() < until) {
        await sleep(3000);
        let r;
        try { r = await fetch(`${RUNNER_URL}/jobs/${id}`, { headers: rhead(), signal: AbortSignal.timeout(20000) }); } catch (e) { continue; }
        if (r.status === 404) throw new Error('فقد المشغّل المهمة (ربما أُعيد تشغيله)');
        if (!r.ok) continue;
        const j = await r.json().catch(() => ({}));
        if (j.state === 'done' && j.result) {
            const x = j.result;
            return { status: x.status || 'fail', install: String(x.install || ''), check: String(x.check || ''), run: String(x.run || ''), rc: x.rc === undefined ? null : x.rc };
        }
    }
    throw new Error('انتهى وقت انتظار نتيجة المشغّل');
}

/* ───── التشغيل المحلي على جهاز البوت (NOWA_LOCAL=1) ───── */
let netCut = null;
/** هل يمكن قطع الإنترنت عن الكود (مساحة أسماء مستخدم+شبكة)؟ */
async function netCutOk() {
    if (netCut !== null) return netCut;
    const r = await exec('unshare', ['-rn', 'true'], 5000);
    netCut = r.code === 0 && !r.missing;
    return netCut;
}
let pyBin = null;
async function pythonBin() {
    if (pyBin) return pyBin;
    for (const b of ['python3', 'python']) { const r = await exec(b, ['--version'], 5000); if (r.code === 0) { pyBin = b; return b; } }
    pyBin = 'python3';
    return pyBin;
}
/** يخفي قيم المتغيرات السرّية من أي نص يخرج في التقرير */
function redact(t) {
    let x = String(t || '');
    const vals = [];
    for (const [k, v] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET|PASS|COOKIE|SESSION|AUTH|CRED|PRIVATE|DATABASE|MONGO|REDIS|URL/i.test(k) && String(v).length >= 8) vals.push(String(v));
    vals.sort((a, b) => b.length - a.length);
    for (const v of vals) x = x.split(v).join('***');
    return x;
}

function localRun(cmd, args, { cwd, env, timeoutMs, cut }) {
    return new Promise(resolve => {
        const inner = cut ? ['unshare', ['-rn', '--', cmd, ...args]] : [cmd, args];
        const argv = ['-c', 'ulimit -t 120 2>/dev/null; ulimit -f 40960 2>/dev/null; exec "$0" "$@"', inner[0], ...inner[1]];
        let child;
        try { child = require('child_process').spawn('sh', argv, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
        catch (e) { return resolve({ code: -1, out: 'تعذّر التشغيل: ' + e.message, killed: false }); }
        let out = '', killed = false, done = false;
        const add = d => { out += d.toString('utf8'); if (out.length > 60000) out = out.slice(-40000); };
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        const timer = setTimeout(() => { killed = true; try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { try { child.kill('SIGKILL'); } catch (e2) { /* انتهى */ } } }, timeoutMs);
        const finish = code => {
            if (done) return; done = true; clearTimeout(timer);
            try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { /* لا عمليات متبقية */ }
            resolve({ code: killed || code === null ? 137 : code, out, killed });
        };
        child.on('error', e => { out += '\n' + e.message; finish(-1); });
        child.on('close', finish);
    });
}

async function attemptLocal(env, reinstall) {
    const { work, pl } = env;
    const root = path.dirname(work), home = path.join(root, 'home'), tmp = path.join(root, 'tmp');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(tmp, { recursive: true });
    const penv = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: home, TMPDIR: tmp, LANG: 'C.UTF-8', CI: '1', PYTHONPATH: path.join(work, '.pydeps'), npm_config_cache: path.join(home, '.npm') };
    const files = listFiles(work);
    const py = pl.lang === 'py' ? await pythonBin() : 'python3';
    const cut = await netCutOk();
    env.cut = cut;
    const res = { status: '', install: '', check: '', run: '', rc: null };

    if (reinstall && INSTALL && pl.needInstall) {                       // التثبيت يحتاج إنترنت، ويتم بلا تنفيذ سكربتات التثبيت
        const [c, a] = pl.lang === 'node'
            ? ['npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']]
            : [py, ['-m', 'pip', 'install', '--no-cache-dir', '--only-binary=:all:', '--target', path.join(work, '.pydeps'), '-r', 'requirements.txt']];
        const r = await localRun(c, a, { cwd: work, env: penv, timeoutMs: INSTALL_SEC * 1000, cut: false });
        res.install = r.killed ? `انتهت مهلة تثبيت الحزم (${INSTALL_SEC} ثانية). ارفع NOWA_INSTALL_SEC أو قلّل الاعتماديات.` : clip(redact(r.out), 1500, true);
        if (r.killed || r.code !== 0) { res.status = 'install'; res.rc = r.code; return res; }
    }

    let fails = '';
    for (const f of pl.checks.filter(x => files.includes(x))) {
        const [c, a] = { node: [process.execPath, ['--check', f]], py: [py, ['-B', '-c', "import sys; compile(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1], 'exec')", f]], sh: ['sh', ['-n', f]] }[pl.lang];
        const r = await localRun(c, a, { cwd: work, env: penv, timeoutMs: 20000, cut });
        if (r.code !== 0) fails += `### FAIL ${f}\n${clip(redact(r.out.split(work + path.sep).join('')), 1500)}\n`;
    }
    res.check = fails;
    if (fails) { res.status = 'syntax'; return res; }

    const [c, a] = { node: [process.execPath, ['--max-old-space-size=200', pl.entry]], py: [py, ['-B', '-u', pl.entry]], sh: ['sh', [pl.entry]] }[pl.lang];
    const r = await localRun(c, a, { cwd: work, env: penv, timeoutMs: RUN_SEC * 1000, cut });
    res.rc = r.killed ? 137 : r.code;
    res.run = redact(r.out.split(work + path.sep).join('')).trim();
    res.run = clip(res.run, 20000, true);
    if (res.rc === 0) res.status = 'ok';
    else if (res.rc === 137 && !ERR_RE.test(res.run)) res.status = 'running';
    else res.status = 'fail';
    return res;
}

/** محاولة واحدة: تثبيت (اختياري) ← فحص ← تشغيل. تعيد { status, install, check, run, rc } */
async function attempt(env, reinstall) {
    const { work, pl, docker } = env;
    if (env.mode === 'remote') return attemptRemote(env);
    if (env.mode === 'local') return attemptLocal(env, reinstall);
    const res = { status: '', install: '', check: '', run: '', rc: null };
    const files = listFiles(work);

    if (!docker) {                                              // فحص ثابت على الجهاز: يقرأ الصياغة فقط ولا ينفّذ الكود
        const bins = { node: [process.execPath, ['--check']], py: ['python3', ['-m', 'py_compile']], sh: ['sh', ['-n']] }[pl.lang];
        let fails = '';
        for (const f of pl.checks) {
            if (!files.includes(f)) continue;
            const r = await exec(bins[0], [...bins[1], path.join(work, f)], 15000);
            if (r.missing) { res.check = `تعذّر الفحص: الأداة ${bins[0]} غير متوفرة`; res.status = 'static_ok'; return res; }
            if (r.code !== 0) fails += `### FAIL ${f}\n${clip(String(r.err || r.out).split(work + path.sep).join(''), 1500)}\n`;
        }
        res.check = fails;
        res.status = fails ? 'syntax' : 'static_ok';
        return res;
    }

    const image = IMG[pl.lang];
    if (reinstall && INSTALL && pl.needInstall && INSTALLER[pl.lang]) {
        const r = await dockerRun({ dir: work, image, script: INSTALLER[pl.lang], net: true, sec: INSTALL_SEC, mem: '512m' });
        res.install = r.killed ? `انتهت مهلة تثبيت الحزم (${INSTALL_SEC} ثانية). ارفع NOWA_INSTALL_SEC أو قلّل الاعتماديات.` : clip(r.out, 1500, true);
        if (r.killed || r.code !== 0) { res.status = 'install'; res.rc = r.code; return res; }
    }
    const chk = await dockerRun({ dir: work, image, script: CHECK[pl.lang], args: pl.checks.filter(f => files.includes(f)), sec: 60 });
    res.check = /### FAIL/.test(chk.out) ? chk.out : '';
    if (res.check) { res.status = 'syntax'; return res; }

    const run = await dockerRun({ dir: work, image, script: RUNNER[pl.lang](RUN_SEC), args: [pl.entry], sec: RUN_SEC });
    const m = run.out.match(/### EXIT (\d+)\s*$/);
    res.rc = m ? Number(m[1]) : (run.killed ? 137 : run.code);
    res.run = run.out.replace(/\n?### EXIT \d+\s*$/, '').trim();
    if (res.rc === 0) res.status = 'ok';
    else if (res.rc === 137 && !ERR_RE.test(res.run)) res.status = 'running';
    else res.status = 'fail';
    return res;
}

/* ═══════════════ Groq ═══════════════ */
async function groq(messages, { json = false, tokens = 1500 } = {}) {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('NO_KEY');
    const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
    const body = { model, messages, max_completion_tokens: tokens };
    if (/gpt-oss/i.test(model)) body.reasoning_effort = 'low';          // يقلّل الحروف المستهلكة في التفكير
    if (json) body.response_format = { type: 'json_object' };
    const res = await fetch(GROQ_API, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || `HTTP ${res.status}`);
    return String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '').trim();
}

/** يرسل لـ Groq بحجم سياق مخفَّض تدريجيًا إن رفض الطلب لكبره (حدّ TPM)؛ build(ctxChars) تبني الرسائل */
async function groqSized(build, { json = false } = {}, plans) {
    let last;
    for (let i = 0; i < plans.length; i++) {
        try { return await groq(build(plans[i].ctx), { json, tokens: plans[i].tok }); }
        catch (e) {
            last = e;
            if (!/too large|tokens per minute|TPM|\b413\b|rate limit/i.test(String(e && e.message))) throw e;
            if (i < plans.length - 1) await sleep(1500);
        }
    }
    throw last;
}
/** رسالة مفهومة لخطأ Groq */
function groqErr(e) {
    const m = String(e && e.message || e);
    if (/too large|tokens per minute|TPM|rate limit/i.test(m)) return 'تجاوز حدّ Groq المجاني للطلبات بالدقيقة (حتى بعد تصغير الطلب). انتظر دقيقة، أو ضع GROQ_MODEL بنموذج حدّه أعلى مثل llama-3.3-70b-versatile، أو صغّر NOWA_CTX_CHARS.';
    return clip(m, 120);
}

/** يبني نصًا بشجرة الملفات ومحتوى الأهم منها ضمن ميزانية حروف */
function fileContext(files, getText, entry, hot, budget) {
    const tree = files.map(f => `- ${f}`).join('\n');
    const order = [];
    const add = f => { if (f && files.includes(f) && !order.includes(f)) order.push(f); };
    add(entry);
    for (const h of hot) add(h);
    ['package.json', 'requirements.txt'].forEach(add);
    [...files].sort((a, b) => (getText(a) || '').length - (getText(b) || '').length).forEach(add);
    let out = `شجرة الملفات:\n${tree}\n`, left = budget;
    for (const f of order) {
        const t = getText(f);
        if (t === null || t === undefined) continue;
        const piece = clip(t, Math.min(left, 14000));
        if (left < 400) break;
        out += `\n===== ${f} =====\n${piece}\n`;
        left -= piece.length;
    }
    return out;
}

/** الملفات المذكورة في نص (خطأ أو سؤال) */
function mentioned(text, files) {
    const t = String(text || '').toLowerCase();
    return files.filter(f => t.includes(f.toLowerCase()) || t.includes(path.basename(f).toLowerCase()));
}

async function askFix(env, entry, errText) {
    const files = listFiles(env.work);
    const system =
        'أنت مهندس برمجيات يصلح أخطاء كود جُرّب في بيئة معزولة. أجب بكائن JSON فقط: ' +
        '{"explanation": "شرح موجز بالعربية لسبب الخطأ وما غيّرته (جملتان إلى ثلاث)", "files": [{"path": "المسار النسبي كما في الشجرة", "content": "المحتوى الكامل الجديد للملف"}]}.\n' +
        'القواعد: أصلح ما يلزم فقط لينجح الفحص والتشغيل، وأعد المحتوى الكامل لكل ملف تعدّله (لا مقاطع). ' +
        'لا تلمس node_modules. إن كان الخطأ بسبب وحدة npm/pip ناقصة فعدّل package.json أو requirements.txt. ' +
        'إن كان سببه مفتاح/توكن/خدمة خارجية/إنترنت أو شيء لا يُصلح بتعديل الكود فأعد files فارغة واشرح ذلك. لا تخترع أسرارًا. ' +
        'تنبيه: التشغيل يستمر ' + RUN_SEC + ' ثانية فقط، فالبوتات والخوادم التي تبقى تعمل تُعدّ ناجحة ولا تحتاج تعديلًا.';
    const build = ctxChars => [
        { role: 'system', content: system },
        { role: 'user', content: `نقطة التشغيل: ${env.pl.entry} (${LANG_NAME[env.pl.lang]})\n\nمخرجات الاختبار/الخطأ:\n${clip(errText, 2500)}\n\n${fileContext(files, f => readText(env.work, f), env.pl.entry, mentioned(errText, files), ctxChars)}` }
    ];
    const raw = await groqSized(build, { json: true }, [{ ctx: CTX_CHARS, tok: 3500 }, { ctx: Math.floor(CTX_CHARS / 2), tok: 2000 }, { ctx: Math.floor(CTX_CHARS / 4), tok: 1500 }]);
    let j = {};
    try { j = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]); } catch (e) { return { explanation: 'تعذّر فهم ردّ النموذج على التصحيح', files: [] }; }
    const outFiles = [];
    let total = 0;
    for (const f of Array.isArray(j.files) ? j.files : []) {
        const rel = f && safeRel(f.path);
        const content = f && typeof f.content === 'string' ? f.content : null;
        if (!rel || content === null || content.length > 300000) continue;
        total += content.length;
        if (total > 600000) break;
        outFiles.push({ rel, content });
    }
    return { explanation: String(j.explanation || '').trim(), files: outFiles };
}

async function summarize(s, text) {
    const system = 'لخّص بالعربية لمستخدم واتساب في 3 إلى 5 أسطر قصيرة: ماذا حدث عند اختبار الملف، وما الخطأ إن وُجد وسببه المحتمل، وما الذي صُحّح، وهل يعمل الآن، وما الخطوة التالية إن لزم. بلا عناوين وبلا ماركداون ثقيل، ولا تخترع شيئًا غير موجود في السجل.';
    return groq([{ role: 'system', content: system }, { role: 'user', content: text }], { tokens: 700 });
}

/* ═══════════════ التقرير ═══════════════ */
const STATUS = {
    ok: '✅ انتهى بنجاح (رمز 0)',
    running: `✅ بدأ ويعمل — أوقفته بعد ${RUN_SEC} ثانية (طبيعي للبوتات والخوادم)`,
    fail: '❌ توقف بخطأ',
    syntax: '❌ خطأ في صياغة الكود',
    static_ok: '🔎 الصياغة سليمة (لم يُشغَّل الكود لأن Docker غير متاح)',
    install: '❌ تعذّر تثبيت الحزم (لم يُشغَّل الكود)',
    none: 'ℹ️ لم يُشغَّل الملف (لا توجد لغة مدعومة)'
};

function historyText(hist) {
    return hist.map(h => {
        const parts = [`المحاولة ${h.n}: ${STATUS[h.status] || h.status}${h.rc !== null && h.status === 'fail' ? ` (رمز ${h.rc})` : ''}`];
        if (h.install) parts.push(`تثبيت الحزم:\n${clip(h.install, 600, true)}`);
        if (h.check) parts.push(`فحص الصياغة:\n${clip(h.check, 800)}`);
        if (h.run) parts.push(`مخرجات التشغيل:\n${clip(h.run, 1200, true)}`);
        if (h.explain) parts.push(`التصحيح: ${h.explain}`);
        if (h.changed && h.changed.length) parts.push(`ملفات عُدّلت: ${h.changed.join('، ')}`);
        return parts.join('\n');
    }).join('\n\n');
}

function buildReport(s, summary) {
    const last = s.history[s.history.length - 1];
    const L = [];
    L.push(`🧪 *نتيجة الاختبار* — ${s.name}`);
    L.push(s.mode === 'remote' ? `☁️ مشغّل خارجي منفصل على Render (${RUN_SEC}ث • الإنترنت مفتوح للكود هناك، ولا أسرار فيه)`
        : s.mode === 'docker' ? `🐳 بيئة Docker معزولة (بلا إنترنت • ${MEM} • ${RUN_SEC}ث)`
        : s.mode === 'local' ? `⚠️ تشغيل على جهاز البوت نفسه (بيئة نظيفة • ${s.netCut ? 'بلا إنترنت' : 'الإنترنت مفتوح'} • ${RUN_SEC}ث) — اختبر ملفاتك أنت فقط`
        : '⚠️ فحص ثابت فقط: لم يُشغَّل الكود');
    if (s.note) L.push(s.note);
    L.push(s.pl ? `🧩 ${LANG_NAME[s.pl.lang]} • نقطة التشغيل: ${s.pl.entry}` : '🧩 لم أتعرّف على لغة قابلة للتشغيل (المدعوم: JS وPython وsh)');
    L.push('');
    for (const h of s.history) {
        L.push(`${s.history.length > 1 ? `${h.n}) ` : ''}${STATUS[h.status] || h.status}`);
        const err = h.check || (h.status === 'fail' ? h.run : '') || (h.status === 'install' ? h.install : '');
        if (err) L.push('```' + errSnip(err, 450) + '```');
        if (h.explain) L.push(`🔧 ${clip(h.explain, 300)}`);
    }
    if (last && last.run && last.status !== 'fail') L.push(`📤 آخر مخرجات:\n\`\`\`${clip(last.run, 450, true)}\`\`\``);
    if (summary) L.push(`\n💬 ${summary}`);
    if (s.changedFiles.length) L.push(`\n📎 ${s.changedFiles.length > 3 ? 'أرسلت أول 3 من ' : 'أرسلت '}الملفات المصحّحة (${s.changedFiles.length}): ${s.changedFiles.join('، ')}`);
    L.push('\n↩️ ردّ على هذه الرسالة لتسألني عن أي شيء في الملف أو الاختبار أو التصحيح.');
    return clip(L.join('\n'), 3800);
}

/* ═══════════════ الجلسات (للإجابة عن الردود) ═══════════════ */
const sessions = new Map();
function remember(id, s) {
    if (!id) return;
    sessions.set(String(id), s);
    while (sessions.size > 60) sessions.delete(sessions.keys().next().value);
}

/** يجيب عن سؤال حول جلسة اختبار (يرمي خطأ إن فشل Groq) */
async function answerQuestion(s, q) {
    const build = ctxChars => {
        const ctxText = fileContext(s.tree, f => s.files[f], s.entry, mentioned(q, s.tree), ctxChars);
        const system =
            'أنت مساعد يشرح نتيجة اختبار ملف/كود جُرّب في بيئة معزولة، ويجيب أسئلة المستخدم عنه. ' +
            'لديك أدناه: سجل المحاولات (التثبيت والفحص والتشغيل والتصحيحات) وشجرة الملفات ومحتواها (بعد التصحيح إن حصل). ' +
            'أجب بالعربية بإيجاز ودقة (رسالة واتساب)، واعتمد على السجل والمحتوى فقط ولا تخترع؛ إن لم تجد الجواب فيهما فقل ذلك. ' +
            'إن طلب المستخدم شرح كود فاشرح الجزء المطلوب، وإن سأل عن خطأ فاربطه بسطر أو ملف محدد إن أمكن. لا تدّعِ أنك شغّلت شيئًا لم يرد في السجل.\n\n' +
            `الملف: ${s.name}\nالبيئة: ${MODE_NAME[s.mode]}\n\n=== سجل الاختبار ===\n${clip(historyText(s.history), 3500)}\n\n${ctxText}`;
        return [{ role: 'system', content: system }, ...s.chat.slice(-6), { role: 'user', content: q }];
    };
    let ans = await groqSized(build, {}, [{ ctx: Math.round(CTX_CHARS * 1.2), tok: 1200 }, { ctx: Math.floor(CTX_CHARS / 2), tok: 900 }]);
    ans = clip(ans || 'لم أستطع صياغة جواب.', 3500);
    s.chat.push({ role: 'user', content: q }, { role: 'assistant', content: ans });
    s.expires = Date.now() + SESSION_TTL;
    return ans;
}

module.exports.onMessage = async ctx => {
    const { api, event, cfg } = ctx;
    const rid = event.type === 'message_reply' && event.messageReply && event.messageReply.messageID;
    if (!rid) return false;
    const s = sessions.get(String(rid));
    if (!s) return false;
    if (s.expires < Date.now()) { sessions.delete(String(rid)); return false; }
    if (String(event.senderID) !== s.owner && !cfg.isAdmin(String(event.senderID))) return false;
    const q = String(event.body || '').trim();
    if (!q) return false;
    if (!process.env.GROQ_API_KEY) { await api.sendMessage('للإجابة عن أسئلتك أحتاج مفتاح Groq: ضعه في متغيّر GROQ_API_KEY في الاستضافة.', event.threadID, event.messageID); return true; }

    let ans;
    try { ans = await answerQuestion(s, q); }
    catch (e) { await api.sendMessage('تعذّر الحصول على الجواب الآن: ' + groqErr(e), event.threadID, event.messageID); return true; }
    const info = await api.sendMessage(ans, event.threadID, event.messageID);
    remember(info && info.messageID, s);          // الرد على هذا الجواب يكمل نفس المحادثة
    return true;
};

/* ═══════════════ الأمر ═══════════════ */
let busy = false;

async function cleanup(root, docker, work) {
    if (!root) return;
    try { fs.rmSync(root, { recursive: true, force: true }); return; } catch (e) { /* ملفات يملكها مستخدم الحاوية */ }
    if (docker && work) {
        await dockerRun({ dir: work, image: IMG.node, script: 'rm -rf /work/* /work/.[!.]* 2>/dev/null; true', sec: 30 }).catch(() => {});
    }
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { /* تجاهل */ }
}

/** يجري الاختبار والتصحيح والخلاصة على مجلد جاهز؛ يعيد { s: الجلسة, summary } */
async function pipeline({ work, name, hint, owner, st }) {
    const files0 = listFiles(work);
        /* 2) البيئة واللغة: مشغّل Render ← Docker ← فحص ثابت */
        let mode = 'static', note = '';
        if (REMOTE) {
            if (await remoteWake()) mode = 'remote';
            else note = '⚠️ تعذّر الوصول إلى المشغّل الخارجي (الرابط أو الخدمة متوقفة)، استخدمت البديل المتاح.';
        }
        if (mode !== 'remote') {
            st.docker = await dockerOk();
            if (st.docker) {
                const need = new Set([IMG.node]);
                const probe = detect(files0, work, hint);
                if (probe) need.add(IMG[probe.lang]);
                for (const img of need) if (!(await ensureImage(img))) { st.docker = false; break; }
            }
            mode = st.docker ? 'docker' : (LOCAL ? 'local' : 'static');
            if (mode === 'static' && !REMOTE) note = 'ℹ️ لتشغيل الكود فعليًا: ضع NOWA_LOCAL=1 (تشغيل على جهاز البوت) أو ثبّت Docker أو اضبط مشغّلًا خارجيًا.';
        }
        const pl = detect(files0, work, hint);
        const originals = {};
        for (const f of files0) { const t = readText(work, f); if (t !== null) originals[f] = t; }

        const s = {
            owner, name, mode, note, pl, entry: pl && pl.entry, history: [], chat: [], files: {}, tree: [], changedFiles: [],
            expires: Date.now() + SESSION_TTL
        };
        const hasKey = !!process.env.GROQ_API_KEY;
        const changed = new Set();

        /* 3) اختبار ← تصحيح ← إعادة */
        if (pl) {
            const env = { work, pl, docker: st.docker, mode };
            let reinstall = true, lastErr = '';
            for (let i = 0; i <= MAX_FIX; i++) {
                const r = await attempt(env, reinstall);
                s.netCut = env.cut;
                const h = { n: i + 1, ...r, explain: '', changed: [] };
                s.history.push(h);
                if (['ok', 'running', 'static_ok', 'install'].includes(r.status)) break;
                const errText = r.check || r.run || r.install;
                const sig = String(errText).replace(/\/tmp\/(job|nowa)-\w+\/w\//g, '');
                if (!hasKey || i === MAX_FIX || sig === lastErr) break;
                lastErr = sig;
                let fix;
                try { fix = await askFix(env, pl.entry, errText); } catch (e) { h.explain = 'تعذّر طلب التصحيح من Groq: ' + groqErr(e); break; }
                h.explain = fix.explanation;
                if (!fix.files.length) break;
                reinstall = false;
                for (const f of fix.files) {
                    const p = path.join(work, f.rel);
                    if (!inside(work, p)) continue;
                    fs.mkdirSync(path.dirname(p), { recursive: true });
                    fs.writeFileSync(p, f.content);
                    h.changed.push(f.rel);
                    changed.add(f.rel);
                    if (/^(package\.json|requirements\.txt)$/.test(f.rel)) reinstall = true;
                }
            }
        } else {
            s.history.push({ n: 1, status: 'none', install: '', check: '', run: '', rc: null, explain: '', changed: [] });
        }

        /* 4) لقطة للجلسة + الخلاصة + التقرير */
        const finalFiles = listFiles(work);
        let used = 0;
        for (const f of finalFiles) {
            const t = readText(work, f, 60000);
            if (t === null || used + t.length > 160000) continue;
            s.files[f] = t; used += t.length;
        }
        s.tree = finalFiles;
        s.changedFiles = [...changed].filter(f => s.files[f] !== undefined && s.files[f] !== originals[f]);

        let summary = '';
        if (hasKey) { try { summary = await summarize(s, `الملف: ${name}\nالبيئة: ${MODE_NAME[s.mode]}\n\n${historyText(s.history)}`); } catch (e) { summary = ''; } }

    return { s, summary };
}

module.exports.run = async ctx => {
    const { api, event, args, deco } = ctx;
    const reply = t => api.sendMessage(t, event.threadID, event.messageID);
    const mr = event.type === 'message_reply' && event.messageReply;
    if (!mr) return reply(deco.warning('اردد على رسالة فيها كود أو ملف أو zip ثم اكتب: .نوة\nلفرض اللغة: .نوة py (أو js أو sh)'));
    if (busy) return reply(deco.warning('البوت يختبر ملفًا آخر الآن، حاول بعد قليل'));
    const hint = args[0] ? HINTS[String(args[0]).toLowerCase()] : null;

    busy = true;
    let root = null, work = null;
    const st = { docker: false };
    try {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'nowa-'));
        work = path.join(root, 'w');
        fs.mkdirSync(work);

        /* 1) جلب المدخل: ملف مرفق أو نص كود */
        let name = '';
        const att = (mr.attachments || []).find(a => a && a.type === 'file');
        if ((mr.attachments || []).length && !att) return reply(deco.warning('الرسالة فيها صورة/فيديو/صوت فقط. اردد على كود أو ملف أو zip.'));
        if (att) {
            let buf;
            try { buf = await att.getBuffer(); } catch (e) { return reply(deco.errorBox('تعذّر تنزيل الملف من واتساب: ' + clip(e.message || e, 100))); }
            if (!buf || !buf.length) return reply(deco.warning('الملف فارغ'));
            if (buf.length > MAX_MB * 1048576) return reply(deco.warning(`الملف أكبر من ${MAX_MB}MB`));
            name = safeRel(att.filename || '') || 'file';
            if (isZip(buf) || /\.zip$/i.test(name)) {
                if (!isZip(buf)) return reply(deco.warning('هذا ليس ملف zip صالحًا (الصيغ الأخرى مثل rar وtar غير مدعومة).'));
                try { writeFiles(work, readZip(buf)); } catch (e) { return reply(deco.warning('تعذّر فك الـ zip: ' + clip(e.message || e, 150))); }
            } else {
                let fname = path.basename(name);
                if (!/\.(c|m)?js$|\.py$|\.sh$|\.json$/i.test(fname)) {
                    const t = buf.includes(0) ? null : buf.toString('utf8');
                    if (t) fname += '.' + EXT[hint || guessLang(t)];
                }
                writeFiles(work, [{ rel: fname, data: buf }]);
            }
        } else {
            const c = codeFromBody(mr.body, hint);
            if (!c) return reply(deco.warning('لم أجد كودًا في الرسالة التي رددت عليها.'));
            name = c.name;
            writeFiles(work, [{ rel: c.name, data: c.data }]);
        }

        const files0 = listFiles(work);
        if (!files0.length) return reply(deco.warning('لم أجد ملفات صالحة للاختبار.'));
        await reply(`⏳ جارٍ الاختبار (${files0.length} ملف)... قد يستغرق دقائق`);

        /* 2-4) الاختبار والتصحيح والخلاصة */
        const out = await pipeline({ work, name, hint, owner: String(event.senderID), st });
        const s = out.s;
        const info = await api.sendMessage(buildReport(s, clip(out.summary, 700)), event.threadID, event.messageID);
        remember(info && info.messageID, s);

        /* 5) الملفات المصحّحة */
        for (const f of s.changedFiles.slice(0, 3)) {
            const out = path.join(root, 'out-' + rnd() + '-' + path.basename(f));
            fs.writeFileSync(out, s.files[f]);
            const stream = fs.createReadStream(out);
            stream.on('error', () => {});
            const i2 = await api.sendMessage({ body: `📎 ${f} (بعد التصحيح)`, attachment: stream, fileName: path.basename(f) }, event.threadID, event.messageID);
            remember(i2 && i2.messageID, s);
        }
    } catch (e) {
        return reply(deco.errorBox('حدث خطأ أثناء الاختبار: ' + clip(e && e.message || e, 150)));
    } finally {
        busy = false;
        await cleanup(root, st.docker, work);
    }
};


/* ───── نقاط دخول الواجهة الويب (تُستدعى من utils/nowaWeb.js) ───── */
const jsonStatus = h => ({
    n: h.n, status: h.status, label: STATUS[h.status] || h.status, rc: h.rc, install: clip(h.install, 1500, true), check: clip(h.check, 1500),
    run: clip(h.run, 4000, true), explain: h.explain || '', changed: h.changed || []
});

async function webTest(body) {
    if (busy) return { code: 429, obj: { error: 'busy' } };
    busy = true;
    let root = null, work = null, stage = 'input';
    const st = { docker: false };
    try {
        const hint = body.lang ? HINTS[String(body.lang).toLowerCase()] || null : null;
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'nowa-'));
        work = path.join(root, 'w');
        fs.mkdirSync(work);
        let name;
        if (body.b64) {
            const buf = Buffer.from(String(body.b64), 'base64');
            if (!buf.length) throw new Error('الملف فارغ');
            if (buf.length > MAX_MB * 1048576) throw new Error(`الملف أكبر من ${MAX_MB}MB`);
            name = safeRel(path.basename(String(body.name || 'file'))) || 'file';
            if (isZip(buf)) writeFiles(work, readZip(buf));
            else {
                let fname = name;
                if (!/\.(c|m)?js$|\.py$|\.sh$|\.json$/i.test(fname) && !buf.includes(0)) fname += '.' + EXT[hint || guessLang(buf.toString('utf8'))];
                writeFiles(work, [{ rel: fname, data: buf }]);
            }
        } else {
            const c = codeFromBody(body.code, hint);
            if (!c) throw new Error('لم يصلني ملف ولا كود');
            name = c.name;
            writeFiles(work, [{ rel: c.name, data: c.data }]);
        }
        if (!listFiles(work).length) throw new Error('لم أجد ملفات صالحة للاختبار');
        stage = 'run';
        const out = await pipeline({ work, name, hint, owner: 'web', st });
        const s = out.s, sid = rnd() + rnd();
        remember('web:' + sid, s);
        return {
            code: 200,
            obj: {
                sid, name, mode: s.mode, modeName: MODE_NAME[s.mode], netCut: !!s.netCut, note: s.note || '',
                lang: s.pl ? LANG_NAME[s.pl.lang] : '', entry: s.pl ? s.pl.entry : '', files: s.tree.length,
                history: s.history.map(jsonStatus), summary: clip(out.summary, 900),
                changed: s.changedFiles.slice(0, 5).map(f => ({ path: f, content: s.files[f] })),
                canAsk: !!process.env.GROQ_API_KEY
            }
        };
    } catch (e) {
        return { code: stage === 'input' ? 400 : 500, obj: { error: clip(e && e.message || e, 200) } };
    } finally {
        busy = false;
        await cleanup(root, st.docker, work);
    }
}

async function webAsk(sid, q) {
    const s = sessions.get('web:' + String(sid));
    if (!s || s.expires < Date.now()) return { code: 404, obj: { error: 'انتهت الجلسة، أعد الاختبار' } };
    if (!process.env.GROQ_API_KEY) return { code: 400, obj: { error: 'للإجابة عن الأسئلة ضع GROQ_API_KEY في الاستضافة' } };
    const text = String(q || '').trim();
    if (!text) return { code: 400, obj: { error: 'اكتب سؤالًا' } };
    try { return { code: 200, obj: { answer: await answerQuestion(s, clip(text, 1500)) } }; }
    catch (e) { return { code: 500, obj: { error: 'تعذّر الحصول على الجواب: ' + groqErr(e) } }; }
}
global.nowaEngine = { webTest, webAsk, isBusy: () => busy };

// للاختبار فقط
module.exports._test = { safeRel, readZip, isZip, codeFromBody, guessLang, detect, listFiles };
