/**
 * 🎙️ تغيير صوت البوت في أمر «قولي» عبر ffmpeg (بدون أي مفتاح أو خدمة خارجية).
 * نوعان من الشخصيات:
 *  1) جاهزة/مخصصة بفلاتر ffmpeg (حدة وسرعة وتأثيرات) — محلية وبلا أي سيرفر إضافي.
 *  2) RVC: تحويل صوت حقيقي بنموذج .pth يعمل على سيرفر منفصل (rvc-python API).
 *     متغيرات البيئة: RVC_URL (مثل http://1.2.3.4:5050) ، RVC_TOKEN اختياري (Bearer)، RVC_TIMEOUT_MS اختياري.
 *     عند فشل السيرفر أو تأخره يُرسل الصوت الأصلي ولا يتعطل الأمر.
 * الإعداد يُحفظ في Heba_DB/voice.json (فيُزامَن مع GitHub تلقائيًا).
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DIR = path.join(__dirname, '..', 'Heba_DB');
const FILE = path.join(DIR, 'voice.json');

let FFMPEG = 'ffmpeg';
try { const p = require('ffmpeg-static'); if (p) FFMPEG = p; } catch (e) { /* نستخدم ffmpeg من النظام */ }

/** تغيير الحدة بمعامل f مع الحفاظ على السرعة (t = معامل السرعة). صوت قولي من Google بتردد 24000 */
const pitch = (f, t = 1) => `aresample=24000,asetrate=${Math.round(24000 * f)},aresample=44100,atempo=${(t / f).toFixed(4)}`;

const FX = {
    'صدى': 'aecho=0.8:0.7:50:0.3',
    'روبوت': "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75",
    'ثقيل': 'bass=g=8'
};

/** شخصيات جاهزة (غيّر أسماءها كما تحب، أو أضف شخصياتك بأمر: صوت ضبط) */
const PRESETS = {
    'طفل':    { desc: 'صوت طفل حاد',                 filter: pitch(1.35) },
    'كاواي':  { desc: 'ناعم وحاد وأسرع قليلًا',       filter: pitch(1.28, 1.08) },
    'بطل':    { desc: 'حماسي وسريع بحدة خفيفة',       filter: pitch(1.1, 1.12) + ',treble=g=3' },
    'غامض':   { desc: 'هادئ وخفيض مع صدى خفيف',       filter: pitch(0.88, 0.95) + ',' + FX['صدى'] },
    'شرير':   { desc: 'غليظ وبطيء مع صدى',            filter: pitch(0.74, 0.92) + ',bass=g=5,aecho=0.8:0.7:50:0.3' },
    'عملاق':  { desc: 'عميق جدًا وثقيل',              filter: pitch(0.62, 0.9) + ',bass=g=8' },
    'عجوز':   { desc: 'بطيء ومرتجف',                  filter: pitch(0.85, 0.85) + ',tremolo=f=5:d=0.25' },
    'سنجاب':  { desc: 'حاد جدًا وسريع',               filter: pitch(1.6, 1.2) },
    'روبوت':  { desc: 'صوت آلي',                      filter: FX['روبوت'] },
    'شبح':    { desc: 'صدى طويل مخيف',                filter: pitch(0.9) + ',aecho=0.8:0.9:70|140:0.5|0.3' }
};

const MODEL_RE = /^[\w.-]{1,60}$/;
let state = { active: null, custom: {} };
function load() {
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        const custom = {};
        if (d && d.custom && typeof d.custom === 'object') {
            for (const [n, v] of Object.entries(d.custom)) {
                if (v && typeof v.rvc === 'string' && MODEL_RE.test(v.rvc)) custom[n] = { rvc: v.rvc };
                else if (v && Number.isFinite(v.pitch) && Number.isFinite(v.speed)) custom[n] = { pitch: v.pitch, speed: v.speed, fx: FX[v.fx] ? v.fx : '' };
            }
        }
        state = { active: typeof d.active === 'string' ? d.active : null, custom };
    } catch (e) { if (e.code !== 'ENOENT') console.error('voices: تعذر قراءة الملف:', e.message); }
}
function save() {
    try {
        fs.mkdirSync(DIR, { recursive: true });
        const tmp = `${FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, FILE);
        return true;
    } catch (e) { console.error('voices: تعذر الحفظ:', e.message); return false; }
}
load();

const customFilter = c => pitch(c.pitch, c.speed) + (c.fx ? ',' + FX[c.fx] : '');
const has = name => Object.prototype.hasOwnProperty.call(PRESETS, name) || Object.prototype.hasOwnProperty.call(state.custom, name);
const filterOf = name => PRESETS[name] ? PRESETS[name].filter : (state.custom[name] && !state.custom[name].rvc ? customFilter(state.custom[name]) : null);
const rvcModelOf = name => (state.custom[name] && state.custom[name].rvc) || null;

const active = () => (state.active && has(state.active) ? state.active : null);
function setActive(name) { if (name && !has(name)) return false; state.active = name || null; return save(); }

/** يعرّف شخصية خاصة: حدة 0.5–1.8، سرعة 0.7–1.5 (ونسبة السرعة/الحدة بين 0.5 و2)، وتأثير اختياري */
function define(name, p, s, fx = '') {
    if (PRESETS[name]) return { ok: false, error: 'هذا اسم شخصية جاهزة، اختر اسمًا آخر' };
    if (!/^.{1,30}$/.test(name)) return { ok: false, error: 'الاسم بحد أقصى 30 حرفًا' };
    if (!(p >= 0.5 && p <= 1.8)) return { ok: false, error: 'الحدة بين 0.5 و1.8' };
    if (!(s >= 0.7 && s <= 1.5)) return { ok: false, error: 'السرعة بين 0.7 و1.5' };
    if (s / p < 0.5 || s / p > 2) return { ok: false, error: 'هذه التركيبة بين الحدة والسرعة غير مدعومة، قرّب القيمتين من بعضهما' };
    if (fx && !FX[fx]) return { ok: false, error: `التأثير غير معروف (المتاح: ${Object.keys(FX).join('، ')})` };
    state.custom[name] = { pitch: p, speed: s, fx };
    save();
    return { ok: true };
}
/** يربط اسم شخصية في البوت بنموذج RVC موجود على السيرفر (اسم مجلده داخل rvc_models) */
function defineRvc(name, model) {
    if (PRESETS[name]) return { ok: false, error: 'هذا اسم شخصية جاهزة، اختر اسمًا آخر' };
    if (!/^.{1,30}$/.test(name)) return { ok: false, error: 'الاسم بحد أقصى 30 حرفًا' };
    if (!MODEL_RE.test(model)) return { ok: false, error: 'اسم النموذج: حروف إنجليزية وأرقام و - _ . فقط' };
    state.custom[name] = { rvc: model };
    save();
    return { ok: true };
}
function remove(name) {
    if (!state.custom[name]) return false;
    delete state.custom[name];
    if (state.active === name) state.active = null;
    return save();
}

const list = () => ({
    presets: Object.entries(PRESETS).map(([name, v]) => ({ name, desc: v.desc })),
    custom: Object.entries(state.custom).map(([name, v]) => ({ name, desc: v.rvc ? `RVC • ${v.rvc}` : `حدة ${v.pitch} • سرعة ${v.speed}${v.fx ? ' • ' + v.fx : ''}` })),
    active: active()
});

const run = (args, timeout = 30000) => new Promise((resolve, reject) => {
    execFile(FFMPEG, args, { timeout }, e => (e ? reject(e) : resolve()));
});

/* ───── RVC (سيرفر rvc-python) ───── */
const rvcBase = () => String(process.env.RVC_URL || '').trim().replace(/\/+$/, '');
const rvcConfigured = () => !!rvcBase();
const rvcHeaders = json => Object.assign(
    json ? { 'Content-Type': 'application/json' } : {},
    process.env.RVC_TOKEN ? { Authorization: `Bearer ${process.env.RVC_TOKEN}` } : {}
);
let loadedModel = null;
let queue = Promise.resolve(); // تحويل واحد في كل مرة (تبديل النموذج على السيرفر مشترك)

async function rvcModels() {
    const r = await fetch(`${rvcBase()}/models`, { headers: rvcHeaders(), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const arr = Array.isArray(d) ? d : (d && (d.models || d.data)) || [];
    return arr.map(x => (typeof x === 'string' ? x : x && x.name)).filter(Boolean);
}
async function rvcLoad(model) {
    const r = await fetch(`${rvcBase()}/models/${encodeURIComponent(model)}`, { method: 'POST', headers: rvcHeaders(), signal: AbortSignal.timeout(90000) });
    if (!r.ok) throw new Error(`تحميل النموذج HTTP ${r.status}`);
    loadedModel = model;
}
async function rvcConvert(wav) {
    const r = await fetch(`${rvcBase()}/convert`, {
        method: 'POST', headers: rvcHeaders(true),
        body: JSON.stringify({ audio_data: wav.toString('base64') }),
        signal: AbortSignal.timeout(Number(process.env.RVC_TIMEOUT_MS) || 120000)
    });
    if (!r.ok) throw new Error(`التحويل HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
}

async function applyRvc(inPath, model) {
    const base = inPath.replace(/\.mp3$/i, '');
    const wavIn = `${base}_rvcin.wav`, wavOut = `${base}_rvcout.wav`, out = `${base}_fx.mp3`;
    try {
        await run(['-y', '-i', inPath, '-ar', '44100', '-ac', '1', wavIn]);
        const input = fs.readFileSync(wavIn);
        const job = queue.then(async () => {
            if (loadedModel !== model) await rvcLoad(model);
            try { return await rvcConvert(input); }
            catch (e) { loadedModel = null; await rvcLoad(model); return rvcConvert(input); } // السيرفر ربما أُعيد تشغيله
        });
        queue = job.catch(() => {});
        fs.writeFileSync(wavOut, await job);
        await run(['-y', '-i', wavOut, '-c:a', 'libmp3lame', '-q:a', '4', out]);
        return fs.existsSync(out) ? out : null;
    } catch (e) {
        console.error('voices: فشل RVC:', e.message);
        return null;
    } finally {
        for (const f of [wavIn, wavOut]) { try { fs.unlinkSync(f); } catch (_) {} }
    }
}

/**
 * يطبّق الشخصية الفعّالة على ملف mp3 ويرجع مسار الملف الجديد،
 * أو null إن لم تُفعَّل شخصية أو فشل ffmpeg/RVC (فيُرسل الصوت الأصلي بدل أن يتعطل الأمر).
 */
async function apply(inPath) {
    const name = active();
    if (!name) return null;
    const model = rvcModelOf(name);
    if (model) return rvcConfigured() ? applyRvc(inPath, model) : null;
    const filter = filterOf(name);
    if (!filter) return null;
    const out = inPath.replace(/\.mp3$/i, '') + '_fx.mp3';
    try {
        await run(['-y', '-i', inPath, '-af', filter, '-c:a', 'libmp3lame', '-q:a', '4', out]);
        return fs.existsSync(out) ? out : null;
    } catch (e) {
        console.error('voices: فشل ffmpeg:', String(e.message).split('\n')[0]);
        return null;
    }
}

/**
 * شخصية غير معروفة: يسأل Groq عن «طابع» صوتها (حدة/سرعة/تأثير) ليقرّب البوت صوته منها.
 * يرجع { known, english, pitch, speed, fx } أو { error: 'no_key' | 'fail' }.
 */
async function suggest(name) {
    const key = process.env.GROQ_API_KEY;
    if (!key) return { error: 'no_key' };
    try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
                messages: [
                    { role: 'system', content: 'يكتب المستخدم اسم شخصية (أنمي، كرتون، لعبة، فيلم، أو مشهور) بأي لغة. حدّد كيف يُعدَّل صوت قارئ نصوص محايد ليقترب من طابع صوت هذه الشخصية: pitch من 0.6 إلى 1.6 (أقل من 1 للأصوات الغليظة أو الكبيرة أو الشريرة، وأكثر من 1 للأصوات الحادة أو الطفولية)، speed من 0.8 إلى 1.3 (أسرع للحماسية، أبطأ للهادئة أو العجوز)، fx واحد من: "" أو "صدى" أو "روبوت" أو "ثقيل" (روبوت للشخصيات الآلية، ثقيل للأصوات العميقة القوية، صدى للغامضة أو المخيفة). أجب بكائن JSON فقط: {"known": true, "english": "الاسم الإنجليزي الرسمي", "pitch": 1.0, "speed": 1.0, "fx": ""}. إن لم تتعرف على الشخصية فاجعل known=false.' },
                    { role: 'user', content: name }
                ],
                response_format: { type: 'json_object' },
                max_completion_tokens: 200,
                temperature: 0
            }),
            signal: AbortSignal.timeout(15000)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { error: 'fail' };
        const raw = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
        const j = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
        const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
        const pitchV = Math.round(clamp(j.pitch, 0.6, 1.6, 1) * 100) / 100;
        let speedV = Math.round(clamp(j.speed, 0.8, 1.3, 1) * 100) / 100;
        speedV = Math.min(pitchV * 2, Math.max(pitchV * 0.5, speedV)); // شرط atempo
        speedV = Math.round(Math.min(1.5, Math.max(0.7, speedV)) * 100) / 100;
        return {
            known: j.known === true,
            english: String(j.english || '').slice(0, 80),
            pitch: pitchV, speed: speedV,
            fx: FX[j.fx] ? j.fx : ''
        };
    } catch (e) { return { error: 'fail' }; }
}

module.exports = { suggest, apply, active, setActive, define, defineRvc, remove, list, has, rvcModels, rvcConfigured, FX_NAMES: Object.keys(FX) };
