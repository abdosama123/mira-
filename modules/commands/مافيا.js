/**
 * 🎩 مافيا — قصة عصابات مستمرة يولّدها الذكاء (Groq) مشهدًا بعد مشهد، تُلعب بالردود ويُحفظ تقدّمك.
 *
 *   .مافيا              أول مرة: يطلب اسمك. بعدها يبدأ حكايتك أو يكمل من آخر مشهد وصلت إليه
 *   (ردّ على رسالة المشهد برقم 1 أو 2 أو 3)   لاختيار قرارك
 *   .مافيا 1 / 2 / 3     بديل الرد بالكتابة
 *   .مافيا اسم <اسم>     تغيير اسمك في اللعبة
 *   .مافيا حالة          فصلك ولقبك وأفضل وصول
 *   .مافيا ترتيب         أفضل اللاعبين بأسمائهم
 *   .مافيا جديد تأكيد    التخلّي عن الحكاية الحالية والبدء من جديد
 *
 * الحساب سرّي: الصحة والمال والهيبة والملاحقة والمهارات تُحسب في الخلفية ولا تُعرض، وتظهر آثارها داخل القصة نفسها.
 *  - الذكاء يكتب القصة والخيارات فقط، أما النتائج فيحسمها البوت بنرد سرّي (الصعوبة + مهاراتك + ملاحقة الشرطة).
 *  - كل نجاح يكسبك شيئًا (غنيمة تظهر في القصة + مال وهيبة في الخلفية) حتى لو كان الخيار هروبًا.
 *  - فرص النجاح جيدة، لكن الفشل يكلّفك صحة ومالًا، وتراكم الملاحقة يؤدي إلى القبض عليك فتُسجن (ونصف مالك يُصادَر).
 *  - في السجن تستمر القصة: صفقات وعصابات وحراس، وبعض الخيارات محاولة هروب. تهرب فتخرج مطاردًا، أو تنهي محكوميتك فتخرج حرًّا.
 *  - الموت وحده ينهي الحكاية. كل فصل خامس «زعيم»: مواجهة أصعب.
 *
 * الحفظ: Heba_DB/mafia.json — بعد كل قرار تُحفظ الحكاية، فيكمل اللاعب من نفس المكان في أي وقت.
 * المتطلبات: متغيّر GROQ_API_KEY في الاستضافة (واختياريًا GROQ_MODEL).
 */
const fs = require('fs-extra');
const path = require('path');

/* ═══════════ الإعدادات ═══════════ */
const API = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const DATA_DIR = path.join(__dirname, '..', '..', 'Heba_DB');
const FILE = path.join(DATA_DIR, 'mafia.json');
const HEAD = '◈ ───『 🎩 مافيا 』─── ◈';
const MAX_HP = 100;
const STAT_BY_NAME = { 'قوة': 'str', 'دهاء': 'wit', 'نفوذ': 'inf' };
const RANKS = [[0, 'صعلوك'], [15, 'بلطجي'], [40, 'رجل عصابة'], [80, 'مُعلّم'], [140, 'قائد فرقة'], [230, 'عرّاب صغير'], [350, 'عرّاب']];

const busy = new Set();   // لاعبون ننتظر توليد مشهدهم الآن (يمنع الضغط المزدوج)

/* ═══════════ الحفظ ═══════════ */
fs.ensureDirSync(DATA_DIR);
function load() {
    try { if (fs.existsSync(FILE)) return fs.readJsonSync(FILE); } catch (e) { console.error('mafia: فشل قراءة الملف', e.message); }
    return {};
}
function saveAll(all) {
    try { fs.writeJsonSync(FILE, all, { spaces: 2 }); } catch (e) { console.error('mafia: فشل الحفظ', e.message); }
}
const getUser = id => load()[String(id)] || null;
function putUser(id, u) { const all = load(); all[String(id)] = u; saveAll(all); }
const blankUser = () => ({ name: null, runs: 0, best: { chapter: 0, respect: 0 }, run: null, awaitingName: null });

/* ═══════════ أدوات صغيرة ═══════════ */
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const rankOf = respect => RANKS.reduce((r, [min, name]) => (respect >= min ? name : r), RANKS[0][1]);
const isBoss = chapter => chapter > 0 && chapter % 5 === 0;
const normDigits = t => String(t || '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
const cleanName = t => String(t || '').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);

/** نسبة النجاح السرّية (جيدة: صعوبة 50 ≈ 70%، وصعوبة 90 ≈ 38%) */
function chanceOf(run, choice) {
    if (choice.type === 'safe') return 90;
    const stat = run.stats[choice.stat] || 5;
    return clamp(Math.round(110 - choice.diff * 0.8 + (stat - 5) * 3 - Math.floor(run.heat / 15)), 20, 95);
}

/* ═══════════ الذكاء (Groq) ═══════════ */
async function askGroq(system, user) {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('ضع مفتاح Groq في متغيّر GROQ_API_KEY في الاستضافة');
    const model = MODEL();
    const body = {
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0.9,
        max_completion_tokens: 4500
    };
    if (/gpt-oss/i.test(model)) body.reasoning_effort = 'low';
    const res = await fetch(API, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || `HTTP ${res.status}`);
    return String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '').trim();
}

function parseJson(text) {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('رد غير صالح');
    return JSON.parse(text.slice(a, b + 1));
}

const SYSTEM = `أنت «راوي» لعبة قصصية عربية عن عالم العصابات والمافيا، بأسلوب نوار مشوّق: ظلال وخيانات ومؤامرات وقرارات صعبة.
القواعد:
- الأسلوب: جمل قصيرة جدًا (من 5 إلى 9 كلمات للجملة)، واضحة، تشرح ما حدث ومن فعل ماذا بوضوح. المشهد من 10 إلى 20 جملة قصيرة، يروي الأحداث بتسلسل: ماذا حدث، من ظهر، ماذا قيل، وما الخطر. بلا حشو وبلا تكرار.
- القصة مستمرة ومتماسكة: التزم بالملخص والغنائم السابقة (الأشخاص والأعداء والديون والتهديدات) وطوّرها، ولا تكرر المشاهد ولا الأسماء بلا سبب. استعمل اسم اللاعب في السرد والحوار باستمرار بدل أي لقب أو وصف عام.
- القصة تكبر وتتصاعد مع الفصول: خصوم أقوى، أسرار أعمق، ومدينة تتسع. كل مشهد يبني على ما قبله وينتهي بمأزق أو قرار عاجل.
- السجن جزء من القصة: إن أُخبرتَ أن اللاعب في السجن فاجعل المشاهد داخله (حراس، سجناء، عصابات السجن، صفقات، تهديدات)، ويمكنه محاولة الهروب أو إنهاء محكوميته ثم متابعة قصته خارجًا. الخيارات صعبة ولا يوجد خيار «صحيح» واضح؛ لكل خيار ثمن، والأعداء أذكياء، والخيانة واردة.
- عنف خفيف إلى متوسط دون وصف دموي، ودون محتوى جنسي، والعالم خيالي بالكامل.
- ستصلك نتيجة اختيار اللاعب (نجاح أو فشل). اكتبها في جملة أو جملتين قصيرتين. إن نجح فاجعله يكسب شيئًا ملموسًا (مال، سلاح، حليف، معلومة، سيارة، مفتاح...) حتى لو كان اختياره هروبًا أو تراجعًا، وسمّه في loot. إن فشل فاذكر ما خسره أو أصابه بوضوح. لا تذكر أرقامًا ولا نسبًا ولا اسم أي إحصائية.
- أخرج JSON فقط بلا أي نص خارجه وبلا علامات markdown، بالشكل:
{"outcome":"نتيجة الاختيار السابق (فارغ في الفصل الأول)",
 "loot":"اسم الغنيمة في 2-4 كلمات إن نجح الاختيار السابق، وإلا فارغ",
 "scene":"المشهد الجديد",
 "choices":[{"label":"وصف الخيار في جملة قصيرة جدًا","stat":"قوة|دهاء|نفوذ","type":"risk|safe","kind":"normal|escape","diff":عدد من 20 إلى 90}],
 "summary":"ملخص القصة كلها حتى الآن في 100 كلمة بحد أقصى مع الأسماء والتهديدات الجارية"}
- choices: ثلاثة خيارات بالضبط، وخيار واحد على الأكثر من نوع safe (حذر/هروب/تراجع/علاج)، والباقي risk بصعوبات متفاوتة.
- kind=escape فقط عندما يكون اللاعب في السجن ويكون الخيار محاولة هروب منه (خيار واحد على الأكثر، صعوبته 55 فأكثر)، وفي غير ذلك kind=normal.`;

function describeRun(run, name) {
    const hints = [];
    if (run.hp <= 30) hints.push('اللاعب مصاب بشدة ويكاد ينهار: ألمح لجراحه بوضوح.');
    else if (run.hp <= 60) hints.push('اللاعب مصاب وتعب: ألمح لذلك.');
    if (run.jail) hints.push(`اللاعب سجين الآن (مضى ${run.jail.turns} فصول من محكوميته): اجعل المشهد داخل السجن.`);
    else if (run.heat >= 70) hints.push('الشرطة تضيّق الخناق عليه: اجعل المشهد مطاردة أو مداهمة أو فخًا من الشرطة.');
    else if (run.heat >= 45) hints.push('الشرطة بدأت تشتبه به: ألمح لذلك.');
    if (run.cash >= 3000) hints.push('معه مال وفير يجذب الأعداء والطامعين.');
    return `اسم اللاعب: ${name} — سمِّه باسمه هذا في السرد، وليناديه به الآخرون في الحوار. لا تستعمل ألقابًا مثل «صعلوك» أو «غريب» أو «الفتى» بدلًا من اسمه، حتى لو ورد لقب كهذا في الملخص (استبدله باسمه).
الفصل القادم: ${run.chapter}${isBoss(run.chapter) ? ' (فصل زعيم: مواجهة كبرى مع خصم قوي، وكل الخيارات من نوع risk وصعوبتها 70 فأكثر)' : ''}
مهاراته: قوة ${run.stats.str}، دهاء ${run.stats.wit}، نفوذ ${run.stats.inf} (لا تذكرها في النص)
${hints.join('\n')}
غنائمه حتى الآن: ${(run.loot || []).slice(-6).join('، ') || 'لا شيء'}
ملخص القصة حتى الآن: ${run.summary || 'لا شيء بعد — هذه بداية الحكاية: اللاعب غريب صغير يدخل عالم الجريمة في مدينة ساحلية.'}`;
}

function normalize(j, boss, jail) {
    const scene = String(j.scene || '').trim();
    let choices = Array.isArray(j.choices) ? j.choices : [];
    choices = choices.slice(0, 3).map(c => {
        const stat = STAT_BY_NAME[c.stat] || (['str', 'wit', 'inf'].includes(c.stat) ? c.stat : ['str', 'wit', 'inf'][rnd(0, 2)]);
        let type = c.type === 'safe' ? 'safe' : 'risk';
        if (boss) type = 'risk';
        let diff = clamp(parseInt(c.diff, 10) || 50, 20, 90);
        if (boss) diff = Math.max(diff, 70);
        const kind = jail && c.kind === 'escape' ? 'escape' : 'normal';
        if (kind === 'escape') { type = 'risk'; diff = Math.max(diff, 55); }
        return { label: String(c.label || '').trim().slice(0, 110), stat, type, kind, diff: type === 'safe' ? 15 : diff };
    }).filter(c => c.label);
    let safeSeen = false;
    for (const c of choices) { if (c.type === 'safe') { if (safeSeen) { c.type = 'risk'; c.diff = 40; } safeSeen = true; } }
    let escSeen = false;
    for (const c of choices) { if (c.kind === 'escape') { if (escSeen) c.kind = 'normal'; escSeen = true; } }
    if (scene.length < 40 || choices.length < 2) throw new Error('مشهد ناقص');
    return {
        outcome: String(j.outcome || '').trim().slice(0, 300),
        loot: String(j.loot || '').trim().slice(0, 40),
        scene: scene.slice(0, 2000),
        choices,
        summary: String(j.summary || '').trim().slice(0, 900)
    };
}

async function generate(run, name, extra) {
    const prompt = `${describeRun(run, name)}${extra ? '\n\n' + extra : '\n\nابدأ الحكاية: اكتب المشهد الأول.'}`;
    let last;
    for (let i = 0; i < 2; i++) {
        try { return normalize(parseJson(await askGroq(SYSTEM, prompt)), isBoss(run.chapter), !!run.jail); }
        catch (e) { last = e; }
    }
    throw last;
}

async function epilogue(run, name, why) {
    try {
        const t = await askGroq('أنت راوي قصة عصابات عربية. اكتب خاتمة حزينة مؤثرة لنهاية حكاية اللاعب في 3 جمل قصيرة فقط، بالعربية، دون دم مفصّل. أخرج النص فقط.',
            `${describeRun(run, name)}\nالنهاية: مات`);
        return t.slice(0, 500);
    } catch (e) {
        return 'سقطت في الأزقة التي صنعت فيها اسمك. وبقيت حكايتك همسًا بين الرجال.';
    }
}

/* ═══════════ العرض (بلا أرقام) ═══════════ */
function sceneText(run, prefix, name) {
    let t = `${HEAD}\n📖 الفصل ${run.chapter} • 👤 ${name || 'الغريب'}${run.jail ? ' • ⛓️ في السجن' : ''}\n\n`;
    if (prefix) t += `${prefix}\n\n`;
    t += `${run.scene.text}\n\n`;
    run.scene.choices.forEach((c, i) => {
        t += `[${i + 1}] ${c.label}\n`;
    });
    t += `\n↩️ ردّ على هذه الرسالة برقم الخيار\n💾 تقدّمك محفوظ تلقائيًا`;
    return t;
}

/** يرسل المشهد ويحفظ معرّف رسالته: الرد عليها هو طريقة اللعب */
async function showScene(api, event, helpers, uid, prefix) {
    const u = getUser(uid);
    const run = u.run;
    const info = await helpers.reply(api, event, sceneText(run, prefix, u.name));
    const id = info && info.messageID;
    if (id) {
        run.msgIds = [...(run.msgIds || []), String(id)].slice(-10);
        putUser(uid, u);
    }
}

const newRun = () => ({
    chapter: 1, hp: MAX_HP, cash: 300, respect: 0, heat: 0,
    stats: { str: 5, wit: 5, inf: 5 }, summary: '', loot: [], scene: null, over: false, msgIds: []
});

/* ═══════════ الاسم (أول مرة) ═══════════ */
async function askName(api, event, helpers, uid, retryNote) {
    const u = getUser(uid) || blankUser();
    const info = await helpers.reply(api, event,
        `${HEAD}\n\n🌃 مرحبًا بك في عالم المافيا.\n${retryNote ? retryNote + '\n\n' : '\n'}✍️ اكتب الاسم الذي تريد أن تُعرف به في اللعبة.\nسيُكمل القصة بك، وسيظهر اسمك في الترتيب.\n\n↩️ ردّ على هذه الرسالة باسمك (2 إلى 20 حرفًا)`);
    u.awaitingName = info && info.messageID ? String(info.messageID) : 'pending';
    putUser(uid, u);
}

/** يتحقق من الاسم ويحفظه. يرجع نصًا يوضح المشكلة إن لم يصلح */
function setName(uid, raw) {
    const name = cleanName(raw);
    if (name.length < 2) return { error: '⚠️ الاسم قصير أو غير صالح. استعمل حروفًا وأرقامًا فقط (2 إلى 20).' };
    const all = load();
    const taken = Object.entries(all).some(([id, x]) => id !== String(uid) && x.name && x.name.toLowerCase() === name.toLowerCase());
    if (taken) return { error: `⚠️ الاسم «${name}» مأخوذ. اختر اسمًا آخر.` };
    const u = all[String(uid)] || blankUser();
    u.name = name; u.awaitingName = null;
    all[String(uid)] = u; saveAll(all);
    return { name };
}

/* ═══════════ منطق اللعبة ═══════════ */
async function startRun(api, event, helpers, uid) {
    const u = getUser(uid) || blankUser();
    const name = u.name || 'الغريب';
    const run = newRun();
    await helpers.reply(api, event, `${HEAD}\n\n🎩 أهلًا ${name}.\nمدينة ساحلية لا تنام... وأنت ستصعد من الشوارع إلى القمة، أو تسقط.\n\n⏳ الراوي يكتب بداية حكايتك...`);
    const g = await generate(run, name);
    run.scene = { text: g.scene, choices: g.choices };
    run.summary = g.summary;
    u.run = run; u.runs = (u.runs || 0) + 1; u.updated = Date.now();
    if (!u.best || !u.best.chapter) u.best = { chapter: 1, respect: 0 };   // يظهر اسمه في الترتيب من أول لحظة
    putUser(uid, u);
    return showScene(api, event, helpers, uid);
}

async function choose(api, event, helpers, uid, n) {
    const u = getUser(uid);
    const run = u && u.run;
    if (!run || run.over) return helpers.reply(api, event, `${HEAD}\n\n⚠️ ليست لديك حكاية جارية.\n💡 اكتب .مافيا لتبدأ`);
    const choice = run.scene.choices[n - 1];
    if (!choice) return helpers.reply(api, event, `${HEAD}\n\n⚠️ اختيار غير صحيح (من 1 إلى ${run.scene.choices.length}).`);

    const name = u.name || 'الغريب';
    const boss = isBoss(run.chapter);
    const ok = rnd(1, 100) <= chanceOf(run, choice);

    // نحسب النتيجة على نسخة، ولا نثبّتها إلا بعد نجاح توليد المشهد التالي (فلا يضيع تقدّمك إن تعطّل الذكاء)
    const nx = JSON.parse(JSON.stringify(run));
    const parts = [];
    if (ok) {
        if (choice.type === 'safe') {
            nx.hp += 15; nx.heat -= 10; nx.cash += rnd(80, 200); nx.respect += 1;
        } else {
            nx.cash += 120 + choice.diff * 6 + rnd(0, 120) + (boss ? 800 : 0);
            nx.respect += 2 + Math.floor(choice.diff / 12) + (boss ? 15 : 0);
            nx.heat += choice.diff >= 50 ? 5 : 2;
            if (nx.stats[choice.stat] < 20 && Math.random() < 0.4) nx.stats[choice.stat]++;
        }
        parts.push('نجح');
    } else {
        nx.hp -= 12 + Math.floor(choice.diff / 4) + rnd(0, 10) + (boss ? 10 : 0);
        nx.heat += choice.type === 'safe' ? 3 : 10;
        nx.cash -= Math.min(nx.cash, 60 + rnd(0, 140));
        nx.respect = Math.max(0, nx.respect - 1);
        parts.push('فشل');
    }
    if (!ok && run.jail && choice.kind === 'escape') nx.hp -= 10;      // الحراس يعاقبون من يفشل في الهروب
    nx.hp = Math.min(nx.hp, MAX_HP);
    nx.heat = clamp(nx.heat, 0, 100);
    let transition = null;
    if (run.jail && nx.heat >= 100) { nx.hp -= 20; nx.heat = 50; transition = 'solitary'; }   // انفرادي

    // نهاية الحكاية: الموت وحده
    if (nx.hp <= 0) {
        nx.hp = 0;
        const text = await epilogue(nx, name, 'dead');
        nx.over = true; nx.overText = text;
        u.run = nx;
        if (nx.chapter > (u.best.chapter || 0) || (nx.chapter === u.best.chapter && nx.respect > (u.best.respect || 0))) u.best = { chapter: nx.chapter, respect: nx.respect };
        u.updated = Date.now();
        putUser(uid, u);
        return helpers.reply(api, event, `${HEAD}\n\n❌ فشلت.\n\n💀 سقطت\n\n${text}\n\n🏁 وصلت يا ${name} إلى الفصل ${nx.chapter}.\n\n💡 .مافيا جديد لتبدأ حكاية أخرى`);
    }

    // السجن: دخول، هروب، انتهاء محكوميته
    let note = '', story = '';
    if (run.jail) {
        nx.jail.turns += 1;
        if (ok && choice.kind === 'escape') {
            nx.jail = null; nx.heat = 60; transition = 'escaped';
            note = '🏃 هربت من السجن! الشرطة تطاردك الآن.';
            story = 'هرب اللاعب من السجن للتو والشرطة تطارده: اكتب مشهد الهروب ثم أول مشهد بعد الخروج.';
        } else if (nx.jail.turns >= 7) {
            nx.jail = null; nx.heat = 20; transition = 'released';
            note = '🔓 أنهيت محكوميتك وخرجت حرًّا.';
            story = 'انتهت محكومية اللاعب وخرج حرًّا من السجن: اكتب مشهد خروجه ثم أول مشهد بعد الحرية، وله حسابات يريد تصفيتها.';
        } else if (transition === 'solitary') {
            note = '⛓️ عوقبت بالحبس الانفرادي.';
            story = 'عوقب اللاعب بالحبس الانفرادي بسبب مخالفاته: اكتب مشهد الانفرادي ثم متابعة قصة السجن.';
        }
    } else if (nx.heat >= 100) {
        nx.jail = { turns: 0 }; nx.cash = Math.floor(nx.cash / 2); nx.heat = 30; transition = 'arrested';
        note = '🚔 قُبض عليك! صادروا نصف مالك وأُودعت السجن.';
        story = 'قبضت الشرطة على اللاعب للتو وأودعته السجن: اكتب مشهد القبض ثم دخوله زنزانته، وابدأ قصة السجن.';
    }

    nx.chapter += 1;
    const extra = `الاختيار السابق: «${choice.label}»${choice.type === 'safe' ? ' (هروب/حذر)' : ''}${choice.kind === 'escape' ? ' (محاولة هروب من السجن)' : ''}.
النتيجة: ${ok ? 'نجح' : 'فشل'}.
${story}
المشهد السابق كان: ${run.scene.text}
اكتب outcome لهذه النتيجة${ok ? '، وحدّد loot (غنيمة ملموسة)' : ''}، ثم المشهد الجديد.`;
    const g = await generate(nx, name, extra);   // إن فشل يُرمى الخطأ ولا يُحفظ شيء
    nx.scene = { text: g.scene, choices: g.choices };
    if (g.summary) nx.summary = g.summary;
    let lootLine = '';
    if (ok) {
        const loot = g.loot || ['صرّة مال', 'سلاح مخبّأ', 'حليف جديد', 'معلومة سرّية', 'مفتاح غامض'][rnd(0, 4)];
        nx.loot = [...(nx.loot || []), loot].slice(-12);
        lootLine = `\n🎁 غنيمتك: ${loot}`;
    }
    u.run = nx; u.updated = Date.now();
    if (nx.chapter > (u.best.chapter || 0)) u.best = { chapter: nx.chapter, respect: nx.respect };
    putUser(uid, u);
    const verdict = ok ? '✅ نجحت!' : '❌ فشلت!';
    const bossLine = boss && ok ? '\n🏆 هزمت زعيم الفصل!' : '';
    return showScene(api, event, helpers, uid, `${verdict}${g.outcome ? '\n' + g.outcome : ''}${lootLine}${bossLine}${note ? '\n\n' + note : ''}`);
}

async function guard(api, event, helpers, uid, fn) {
    if (busy.has(uid)) return helpers.reply(api, event, `${HEAD}\n\n⏳ الراوي يكتب مشهدك... انتظر لحظة.`);
    busy.add(uid);
    try { return await fn(); }
    catch (e) {
        const msg = /GROQ_API_KEY/.test(e.message) ? e.message : 'تعذّر على الراوي كتابة المشهد الآن. حالتك محفوظة، أعد المحاولة بعد قليل.';
        return helpers.reply(api, event, `${HEAD}\n\n⚠️ ${msg}`);
    } finally { busy.delete(uid); }
}

/* ═══════════ الأمر ═══════════ */
module.exports.config = {
    name: 'مافيا', aliases: ['mafia'],
    description: 'قصة عصابات مستمرة يولّدها الذكاء، تُلعب بالردود ويُحفظ تقدّمك',
    usage: 'مافيا | مافيا 1 | مافيا اسم <اسم> | مافيا حالة | مافيا ترتيب | مافيا جديد تأكيد', category: 'games', cooldown: 2, adminOnly: false
};

module.exports.run = async ({ api, event, args, helpers }) => {
    const uid = String(event.senderID);
    const sub = normDigits(args[0]);

    // لاعب جديد (بلا اسم): نطلب اسمه أولًا
    const u0 = getUser(uid);
    if (!u0 || !u0.name) {
        if (['اسم', 'name'].includes(sub) && args[1]) {
            const r = setName(uid, args.slice(1).join(' '));
            if (r.error) return helpers.reply(api, event, `${HEAD}\n\n${r.error}`);
            return guard(api, event, helpers, uid, () => startRun(api, event, helpers, uid));
        }
        return askName(api, event, helpers, uid);
    }

    if (/^[1-3]$/.test(sub)) return guard(api, event, helpers, uid, () => choose(api, event, helpers, uid, parseInt(sub, 10)));

    if (['اسم', 'name'].includes(sub)) {
        if (!args[1]) return helpers.reply(api, event, `${HEAD}\n\nاسمك الحالي: ${u0.name}\n💡 لتغييره: .مافيا اسم <الاسم الجديد>`);
        const r = setName(uid, args.slice(1).join(' '));
        return helpers.reply(api, event, `${HEAD}\n\n${r.error || `✅ صار اسمك في اللعبة: ${r.name}`}`);
    }

    if (['حالة', 'حالتي', 'status'].includes(sub)) {
        let t = `${HEAD}\n\n👤 ${u0.name}\n🏁 أفضل وصول: الفصل ${u0.best.chapter}\n🎮 عدد الحكايات: ${u0.runs}`;
        if (u0.run && !u0.run.over) t += `\n\n📌 حكايتك الحالية: الفصل ${u0.run.chapter}${u0.run.jail ? ' • ⛓️ في السجن' : ''}\n🎁 غنائمك: ${(u0.run.loot || []).slice(-5).join('، ') || 'لا شيء بعد'}\n\n💡 .مافيا لتكمل من مشهدك`;
        return helpers.reply(api, event, t);
    }

    if (['ترتيب', 'top'].includes(sub)) {
        const all = Object.values(load()).filter(x => x.name && x.best && x.best.chapter > 0)
            .sort((a, b) => b.best.chapter - a.best.chapter || b.best.respect - a.best.respect).slice(0, 5);
        if (!all.length) return helpers.reply(api, event, `${HEAD}\n\n📭 لا أحد لعب بعد.`);
        const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
        return helpers.reply(api, event, `${HEAD}\n\n🏆 أقوى العصابات:\n\n` + all.map((x, i) => `${medals[i]} ${x.name} — الفصل ${x.best.chapter}`).join('\n'));
    }

    if (['جديد', 'new'].includes(sub)) {
        const active = u0.run && !u0.run.over;
        if (active && String(args[1] || '') !== 'تأكيد') {
            return helpers.reply(api, event, `${HEAD}\n\n⚠️ حكايتك الحالية (الفصل ${u0.run.chapter}) ستضيع.\n💡 للتأكيد اكتب: .مافيا جديد تأكيد`);
        }
        return guard(api, event, helpers, uid, () => startRun(api, event, helpers, uid));
    }

    // حكاية جارية: نكمل من نفس المشهد (برسالة جديدة يُرَدّ عليها)
    if (u0.run && !u0.run.over && u0.run.scene) return showScene(api, event, helpers, uid, '📖 أكملنا من حيث توقفت...');
    if (u0.run && u0.run.over) {
        return helpers.reply(api, event, `${HEAD}\n\n${u0.run.overText || 'انتهت حكايتك السابقة.'}\n\n🏁 آخر وصول: الفصل ${u0.run.chapter}\n\n💡 .مافيا جديد لتبدأ حكاية أخرى`);
    }
    return guard(api, event, helpers, uid, () => startRun(api, event, helpers, uid));
};

/* ═══════════ الردود (يستدعيها main.js): كتابة الاسم، واختيار الرقم ═══════════ */
module.exports.onMessage = async ({ api, event, helpers }) => {
    if (event.type !== 'message_reply' || !event.messageReply || !event.messageReply.messageID) return false;
    const uid = String(event.senderID);
    const u = getUser(uid);                       // نقرأ حكاية من يردّ فقط: لا يتدخّل غيره في لعبتك
    if (!u) return false;
    const rid = String(event.messageReply.messageID);

    // 1) ردّ على رسالة «اكتب اسمك»
    if (u.awaitingName && u.awaitingName === rid) {
        const r = setName(uid, event.body);
        if (r.error) { await askName(api, event, helpers, uid, r.error); return true; }
        await guard(api, event, helpers, uid, () => startRun(api, event, helpers, uid));
        return true;
    }

    // 2) ردّ برقم على رسالة مشهد
    const input = normDigits(event.body);
    if (!/^[1-3]$/.test(input)) return false;
    const ids = u.run && u.run.msgIds;
    if (!ids || !ids.length || !ids.includes(rid)) return false;   // ليس ردًّا على مشهد من لعبته

    if (u.run.over) { await helpers.reply(api, event, `${HEAD}\n\n💀 انتهت هذه الحكاية.\n💡 .مافيا جديد لتبدأ حكاية أخرى`); return true; }
    if (rid !== ids[ids.length - 1]) { await helpers.reply(api, event, `${HEAD}\n\n⚠️ هذا مشهد قديم. ردّ على آخر مشهد، أو اكتب .مافيا ليُرسَل لك من جديد.`); return true; }
    await guard(api, event, helpers, uid, () => choose(api, event, helpers, uid, parseInt(input, 10)));
    return true;
};
