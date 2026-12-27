/**
 * 🏙️ لعبة مدينة (على طريقة SimCity) — كل شيء في ملف واحد، وتُلعب بالردود (أرقام) بدون بادئة.
 *
 * الأمر الوحيد:  .مدينة
 *   لاعب جديد: يكتب اسم مدينته، ثم القائمة الرئيسية وتردّ برقم الخيار:
 *     1 بناء   2 جمع الأرباح   3 ترقية   4 توسيع المساحة   5 تفاصيل المدينة   6 ترتيب   0 خروج
 *
 * ── كيف تعمل المدينة ──────────────────────────────────────────────
 * 🗺️ المساحة: كل مبنى يشغل قطعة أرض. للتوسع تدفع مبلغًا يزيد كل مرة.
 * 🏘️ السكن: لكل بيت/عمارة «سعة سكان» تزيد مع كل ترقية (هذا هو حد السكان).
 *      لا يمتلئ السكن كاملًا إلا إذا توفرت وظائف كافية وخدمات جيدة (مثل SimCity).
 * 👷 الوظائف: كل مصنع وشركة وخدمة توظّف ناس بمهنة معيّنة (عمال أو متخصصين).
 *      من لا يجد وظيفة لا يدفع ضرائب، والوظائف الشاغرة تُضعف الإنتاج.
 * 🎓 المتخصصون: تزيد نسبتهم كلما زادت سعة التعليم (مدارس وجامعات).
 * 🏥🎓🚌 الخدمات: الصحة والتعليم والمواصلات تحتاجها المدينة بحسب سكانها وترفع الرضا (الضرائب وامتلاء السكن).
 *      الخدمات لها صيانة تُخصم من الدخل. 🚒 الإطفاء و👮 الشرطة تقلل خسائر الحريق والسرقة.
 * ⚡💧 كل مبنى يستهلك كهرباء وماء، والنقص يخفّض الإنتاج.
 * 🏗️ شركة البناء تخفّض تكلفة البناء والترقية والتوسعة (حتى 40%).
 * 🔒 بعض المباني تحتاج مباني أخرى: مصنع السيارات يحتاج مصنع حديد، المصانع الإلكترونية تحتاج جامعة، وهكذا.
 *
 * الأرباح تتراكم مع الوقت (حتى 8 ساعات) ولو كنت غائبًا، وتجمعها من خيار «جمع». وقد يحدث حدث عشوائي عند الجمع.
 *
 * الحفظ: Heba_DB/city.json — تقدّم كل لاعب محفوظ (ويُرقّى تلقائيًا من النسخ القديمة).
 * الجلسة (القائمة الحالية) في الذاكرة فقط وتنتهي بعد خمول 15 دقيقة.
 */
const fs = require('fs');
const path = require('path');

/* ═══════════ الإعدادات ═══════════ */
const DATA_DIR = path.join(__dirname, '..', '..', 'Heba_DB');
const FILE = path.join(DATA_DIR, 'city.json');
const SESSION_TTL = Number(process.env.CITY_SESSION_TTL_MS) || 15 * 60 * 1000;
const MAX_HOURS = 8;            // أقصى تراكم للأرباح
const START_COINS = 800;
const START_LAND = 8;           // قطع الأرض الابتدائية
const EXPAND_PLOTS = 5;         // قطع الأرض لكل توسعة
const EXPAND_BASE = 800;        // سعر أول توسعة
const EXPAND_GROWTH = 1.35;     // كل توسعة أغلى بهذه النسبة
const MAX_LAND = 80;
const MAX_LEVEL = 10;
const TAX_PER_WORKER = 8;       // ضريبة كل موظف في الساعة (تتأثر بالرضا)
const EVENT_CHANCE = 0.3;
const MAX_DISCOUNT = 0.4;
const CANCEL = ['الغاء', 'إلغاء', 'خروج', 'stop'];
const HEAD = '◈ ───『 🏙️ مدينة 』─── ◈';

const CATS = [
    { id: 'home',    icon: '🏘️', name: 'سكن' },
    { id: 'eco',     icon: '🌾', name: 'اقتصاد وتجارة' },
    { id: 'factory', icon: '🏭', name: 'مصانع' },
    { id: 'company', icon: '🏢', name: 'شركات' },
    { id: 'service', icon: '🏥', name: 'خدمات' },
    { id: 'utility', icon: '⚡', name: 'مرافق' }
];

/**
 * cost: السعر الأساسي | income: دخل الساعة (× المستوى) | pw/wt: استهلاك كهرباء/ماء (يزيد 50% مع كل مستوى)
 * jobsL/jobsS: وظائف عمال/متخصصين (× المستوى) | prof: المهن | capBase/capPer: سعة السكن = base + per × المستوى
 * make: محطة تنتج 'pw' أو 'wt' بمقدار amount × المستوى | svc: خدمة (health/edu/trans) بمقدار svcAmount × المستوى
 * upkeep: صيانة بالساعة (× المستوى) | discount: تخفيض شركة البناء | cover: fire/police | req: مباني مطلوبة قبل البناء
 */
const BUILDINGS = {
    house:       { cat: 'home', icon: '🏠', name: 'بيت', cost: 200, pw: 2, wt: 2, capBase: 3, capPer: 2 },
    apartment:   { cat: 'home', icon: '🏢', name: 'عمارة سكنية', cost: 1200, pw: 7, wt: 7, capBase: 10, capPer: 5 },

    farm:        { cat: 'eco', icon: '🌾', name: 'مزرعة', cost: 300, income: 45, pw: 1, wt: 3, jobsL: 6, prof: 'مزارعون' },
    shop:        { cat: 'eco', icon: '🏪', name: 'محل تجاري', cost: 600, income: 100, pw: 3, wt: 1, jobsL: 5, jobsS: 1, prof: 'بائعون ومحاسبو محلات' },

    iron:        { cat: 'factory', icon: '🔩', name: 'مصنع حديد', cost: 1500, income: 240, pw: 7, wt: 4, jobsL: 18, jobsS: 2, prof: 'عمال صهر ومهندسو معادن' },
    food:        { cat: 'factory', icon: '🥫', name: 'مصنع أغذية', cost: 1400, income: 210, pw: 5, wt: 6, jobsL: 16, jobsS: 2, prof: 'عمال تعليب وفنيو جودة' },
    textile:     { cat: 'factory', icon: '🧵', name: 'مصنع نسيج', cost: 1800, income: 280, pw: 6, wt: 5, jobsL: 20, jobsS: 4, prof: 'عمال نسيج وخياطون ومصممو أزياء' },
    cars:        { cat: 'factory', icon: '🚗', name: 'مصنع سيارات', cost: 4500, income: 700, pw: 12, wt: 8, jobsL: 30, jobsS: 20, prof: 'مهندسو ميكانيكا وعمال تجميع', req: { iron: 1 } },
    electronics: { cat: 'factory', icon: '📱', name: 'مصنع إلكترونيات', cost: 6000, income: 950, pw: 14, wt: 6, jobsL: 20, jobsS: 40, prof: 'مهندسو إلكترونيات وفنيون', req: { university: 1 } },

    build:       { cat: 'company', icon: '🏗️', name: 'شركة بناء', cost: 1200, pw: 4, wt: 2, jobsL: 6, jobsS: 6, prof: 'مهندسو مدني وبنّاؤون', discount: 0.05 },
    trade:       { cat: 'company', icon: '🚚', name: 'شركة تجارة وشحن', cost: 2000, income: 300, pw: 5, wt: 3, jobsL: 20, jobsS: 6, prof: 'سائقو شحن وموظفو مبيعات' },
    software:    { cat: 'company', icon: '💻', name: 'شركة برمجة', cost: 3000, income: 420, pw: 8, wt: 1, jobsL: 2, jobsS: 24, prof: 'مبرمجون ومصممون' },
    bank:        { cat: 'company', icon: '🏦', name: 'بنك', cost: 3500, income: 500, pw: 6, wt: 2, jobsL: 6, jobsS: 18, prof: 'محاسبون وموظفو بنك' },

    hospital:    { cat: 'service', icon: '🏥', name: 'مستشفى', cost: 2500, pw: 8, wt: 6, jobsL: 8, jobsS: 12, prof: 'أطباء وممرضون', svc: 'health', svcAmount: 120, upkeep: 60 },
    school:      { cat: 'service', icon: '🏫', name: 'مدرسة', cost: 1000, pw: 3, wt: 2, jobsL: 4, jobsS: 8, prof: 'معلمون', svc: 'edu', svcAmount: 40, upkeep: 30 },
    university:  { cat: 'service', icon: '🎓', name: 'جامعة', cost: 5000, pw: 10, wt: 6, jobsL: 10, jobsS: 20, prof: 'أساتذة وباحثون', svc: 'edu', svcAmount: 120, upkeep: 100, req: { school: 1 } },
    bus:         { cat: 'service', icon: '🚌', name: 'مواصلات (حافلات)', cost: 1500, pw: 2, wt: 1, jobsL: 10, prof: 'سائقو حافلات', svc: 'trans', svcAmount: 100, upkeep: 35 },
    metro:       { cat: 'service', icon: '🚇', name: 'مترو', cost: 6000, pw: 15, wt: 2, jobsL: 12, jobsS: 6, prof: 'سائقو قطارات وفنيون', svc: 'trans', svcAmount: 400, upkeep: 120, req: { bus: 1 } },
    fire:        { cat: 'service', icon: '🚒', name: 'محطة إطفاء', cost: 1200, pw: 2, wt: 3, jobsL: 4, jobsS: 4, prof: 'رجال إطفاء', cover: 'fire', upkeep: 40 },
    police:      { cat: 'service', icon: '👮', name: 'مركز شرطة', cost: 1200, pw: 3, wt: 1, jobsL: 4, jobsS: 4, prof: 'رجال أمن', cover: 'police', upkeep: 40 },

    power:       { cat: 'utility', icon: '⚡', name: 'محطة كهرباء', cost: 700, make: 'pw', amount: 40, wt: 2, jobsL: 2, jobsS: 1, prof: 'مهندسو طاقة وفنيون' },
    water:       { cat: 'utility', icon: '💧', name: 'محطة مياه', cost: 600, make: 'wt', amount: 40, pw: 3, jobsL: 2, jobsS: 1, prof: 'فنيو مياه' }
};
const ORDER = Object.keys(BUILDINGS);
const byCat = id => ORDER.filter(k => BUILDINGS[k].cat === id);
const SVC_LABEL = { health: '🏥 صحة', edu: '🎓 تعليم', trans: '🚌 مواصلات' };

const EVENTS = [
    { text: '🎉 سوق مزدهر! زادت أرباحك 25%', delta: a => Math.round(a * 0.25) },
    { text: '🎁 تاجر كريم تبرّع لمدينتك', delta: a => Math.round(a * 0.15) + 50 },
    { text: '🔥 حريق في المدينة... خسرت 10% من الأرباح', delta: a => -Math.round(a * 0.10), kind: 'fire' },
    { text: '🦹 لصوص سرقوا جزءًا من الأرباح (15%)', delta: a => -Math.round(a * 0.15), kind: 'police' }
];

/* ═══════════ الحفظ ═══════════ */
fs.mkdirSync(DATA_DIR, { recursive: true });

/** يكمّل أي حقول ناقصة ويرقّي حفظ النسخ القديمة */
function migrate(c) {
    c.count = c.count || {};
    c.level = c.level || {};
    if (c.count.factory !== undefined) { // النسخة السابقة: «مصنع» صار «مصنع حديد»
        c.count.iron = (c.count.iron || 0) + c.count.factory;
        c.level.iron = Math.max(c.level.iron || 1, c.level.factory || 1);
        delete c.count.factory; delete c.level.factory;
    }
    if (c.land === undefined) {          // النسخة الأولى: بلا مساحة ولا محطات
        const used = ORDER.reduce((s, k) => s + (c.count[k] || 0), 0);
        c.count.power = c.count.power || 1;
        c.count.water = c.count.water || 1;
        c.land = Math.max(START_LAND, used + 2);
        c.expansions = 0;
    }
    for (const k of ORDER) {
        if (c.count[k] === undefined) c.count[k] = 0;
        if (c.level[k] === undefined) c.level[k] = 1;
    }
    if (c.expansions === undefined) c.expansions = 0;
    return c;
}

let db = {};
try {
    if (fs.existsSync(FILE)) db = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
} catch (e) { console.error('city: فشل قراءة الملف', e.message); db = {}; }
for (const id of Object.keys(db)) migrate(db[id]);

function save() {
    try {
        const tmp = FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
        fs.renameSync(tmp, FILE);
    } catch (e) { console.error('city: فشل الحفظ', e.message); }
}

/* ═══════════ المنطق ═══════════ */
const fmt = n => Number(n).toLocaleString('en-US');
const pct = x => `${Math.floor(x * 100)}%`;
const levelMult = lv => 1 + (lv - 1) * 0.5;

function newCity(name) {
    const c = {
        name, coins: START_COINS, lastCollect: Date.now(), created: Date.now(),
        land: START_LAND, expansions: 0, count: {}, level: {}
    };
    for (const k of ORDER) { c.count[k] = 0; c.level[k] = 1; }
    c.count.house = 1; c.count.power = 1; c.count.water = 1; // بداية جاهزة
    return c;
}

const usedPlots = c => ORDER.reduce((s, k) => s + c.count[k], 0);
const freePlots = c => c.land - usedPlots(c);

/** الكهرباء والماء: المستهلَك والمنتَج ونسبة الكفاية */
function utilities(c) {
    let pw = 0, wt = 0, ppw = 0, pwt = 0;
    for (const k of ORDER) {
        const b = BUILDINGS[k], n = c.count[k], lv = c.level[k];
        if (!n) continue;
        if (b.pw) pw += Math.ceil(b.pw * levelMult(lv)) * n;
        if (b.wt) wt += Math.ceil(b.wt * levelMult(lv)) * n;
        if (b.make === 'pw') ppw += b.amount * lv * n;
        if (b.make === 'wt') pwt += b.amount * lv * n;
    }
    const rp = pw ? Math.min(1, ppw / pw) : 1;
    const rw = wt ? Math.min(1, pwt / wt) : 1;
    return { pw, wt, ppw, pwt, rp, rw, eff: Math.min(rp, rw) };
}

/**
 * تحليل المدينة (قلب اللعبة):
 *  السكن ← سعة، الوظائف ← مصانع/شركات/خدمات، الخدمات ← رضا، ثم السكان الفعليون والموظفون والدخل.
 */
function analyze(c) {
    const u = utilities(c);
    let capacity = 0, jobsL = 0, jobsS = 0, upkeep = 0, grossBase = 0;
    const svc = { health: 0, edu: 0, trans: 0 };
    for (const k of ORDER) {
        const n = c.count[k];
        if (!n) continue;
        const b = BUILDINGS[k], lv = c.level[k];
        if (b.capBase) capacity += n * (b.capBase + b.capPer * lv);
        jobsL += n * (b.jobsL || 0) * lv;
        jobsS += n * (b.jobsS || 0) * lv;
        if (b.income) grossBase += n * b.income * lv;
        if (b.svc) svc[b.svc] += n * b.svcAmount * lv;
        if (b.upkeep) upkeep += n * b.upkeep * lv;
    }
    // الخدمات تُقاس على السعة السكنية؛ المدن الصغيرة (أقل من 20) لا تحتاج خدمات
    const small = capacity < 20;
    const cov = (have, need) => (small || need <= 0) ? 1 : Math.min(1, have / need);
    const eduNeed = Math.floor(capacity * 0.25);
    const covH = cov(svc.health, capacity);
    const covE = cov(svc.edu, eduNeed);
    const covT = cov(svc.trans, Math.floor(capacity * 0.5));
    const S = (covH + covE + covT) / 3;                       // الرضا

    const jobsTotal = jobsL + jobsS;
    const jobScore = capacity ? Math.min(1, jobsTotal / (capacity * 0.6)) : 0;
    const occ = capacity ? Math.min(1, 0.35 + 0.35 * jobScore + 0.3 * S) : 0; // نسبة امتلاء السكن
    const pop = Math.floor(capacity * occ);

    const workforce = Math.floor(pop * 0.6);
    const eduRaw = eduNeed > 0 ? Math.min(1, svc.edu / eduNeed) : (svc.edu > 0 ? 1 : 0);
    const skilledShare = 0.1 + 0.5 * eduRaw;                  // نسبة المتخصصين
    const skilledW = Math.floor(workforce * skilledShare);
    const laborW = workforce - skilledW;
    const filledS = Math.min(skilledW, jobsS);
    const filledL = Math.min(laborW + (skilledW - filledS), jobsL); // المتخصص الفائض يعمل عاملًا
    const employed = filledS + filledL;
    const unemployed = Math.max(0, workforce - employed);
    const staffing = jobsTotal ? employed / jobsTotal : 1;

    const prodEff = u.eff * (0.3 + 0.7 * staffing);
    const tax = Math.floor(employed * TAX_PER_WORKER * (0.5 + 0.5 * S));
    const gross = Math.floor(grossBase * prodEff) + tax;
    const net = Math.max(0, gross - upkeep);
    return {
        u, capacity, pop, workforce, skilledW, laborW, jobsL, jobsS, jobsTotal, filledS, filledL,
        employed, unemployed, staffing, prodEff, grossBase, tax, gross, upkeep, net, svc,
        covH, covE, covT, S, skilledShare, small
    };
}

const discount = c => Math.min(MAX_DISCOUNT, c.count.build * c.level.build * BUILDINGS.build.discount);
const withDisc = (c, v) => Math.round(v * (1 - discount(c)));
const buildCost = (c, k) => withDisc(c, BUILDINGS[k].cost * (1 + c.count[k] * 0.15));
const upgradeCost = (c, k) => withDisc(c, BUILDINGS[k].cost * 3 * c.level[k]);
const expandCost = c => withDisc(c, EXPAND_BASE * Math.pow(EXPAND_GROWTH, c.expansions));

const ratePerHour = c => analyze(c).net;
const pending = c => {
    const hours = Math.min(MAX_HOURS, (Date.now() - c.lastCollect) / 3600000);
    return Math.floor(hours * ratePerHour(c));
};
/** يحوّل الأرباح المتراكمة للرصيد قبل أي تغيير يؤثر على الدخل (بناء/ترقية/توسعة) */
function settle(c) {
    const p = pending(c);
    c.coins += p;
    c.lastCollect = Date.now();
    return p;
}

function cover(c, type) {
    let v = 0;
    for (const k of ORDER) if (BUILDINGS[k].cover === type) v += c.count[k] * c.level[k] * 0.3;
    return Math.min(0.9, v);
}

const score = c => {
    const a = analyze(c);
    return a.pop * 10 + c.land * 20 + ORDER.reduce((s, k) => s + c.count[k] * 50 + (c.count[k] ? (c.level[k] - 1) * 150 : 0), 0);
};

/** أول متطلب ناقص لبناء المبنى (نص) أو null */
function missingReq(c, k) {
    const req = BUILDINGS[k].req;
    if (!req) return null;
    for (const r of Object.keys(req)) {
        if (c.count[r] < req[r]) return `${BUILDINGS[r].icon} ${BUILDINGS[r].name}`;
    }
    return null;
}

/* ═══════════ النصوص ═══════════ */
function featureLine(b, lv) {
    const p = [];
    if (b.capBase) p.push(`سعة سكن ${b.capBase + b.capPer * lv}`);
    if (b.income) p.push(`دخل ${fmt(b.income * lv)}/س`);
    if (b.make) p.push(`ينتج ${b.make === 'pw' ? '⚡' : '💧'}${b.amount * lv}`);
    if (b.svc) p.push(`${SVC_LABEL[b.svc]} +${b.svcAmount * lv}`);
    if (b.discount) p.push(`تخفيض ${Math.round(b.discount * lv * 100)}%`);
    if (b.cover) p.push(`يقلل خسائر ${b.cover === 'fire' ? 'الحريق' : 'السرقة'} ${Math.round(0.3 * lv * 100)}%`);
    return p.join(' | ');
}
function useLine(b, lv) {
    const p = [];
    if (b.pw) p.push(`⚡${Math.ceil(b.pw * levelMult(lv))}`);
    if (b.wt) p.push(`💧${Math.ceil(b.wt * levelMult(lv))}`);
    if (b.upkeep) p.push(`🛠️${b.upkeep * lv}/س`);
    return p.join(' ');
}
const jobsLine = (b, lv) => {
    const j = ((b.jobsL || 0) + (b.jobsS || 0)) * lv;
    return j ? `👷 ${j} وظيفة: ${b.prof}` : '';
};

function warnings(c, a) {
    const w = [];
    if (a.u.eff < 1) w.push(`⚠️ نقص كهرباء/ماء: الإنتاج ${pct(a.u.eff)}، ابنِ أو رقِّ المحطات.`);
    if (a.grossBase > 0 && a.jobsS - a.filledS >= 3) w.push(`⚠️ ${a.jobsS - a.filledS} وظيفة متخصصين شاغرة، ابنِ مدارس وجامعة.`);
    if (a.unemployed > 0) w.push(`⚠️ ${a.unemployed} عاطل بدون وظيفة، ابنِ مصانع أو شركات.`);
    else if (a.grossBase > 0 && a.staffing < 0.7) w.push(`⚠️ نقص عمال: الشركات تعمل بكفاءة ${pct(0.3 + 0.7 * a.staffing)}، ابنِ سكنًا أكثر.`);
    if (!a.small) {
        const low = [];
        if (a.covH < 1) low.push(`🏥 ${pct(a.covH)}`);
        if (a.covE < 1) low.push(`🎓 ${pct(a.covE)}`);
        if (a.covT < 1) low.push(`🚌 ${pct(a.covT)}`);
        if (low.length) w.push(`⚠️ خدمات ناقصة: ${low.join(' ')}`);
    }
    return w;
}

function shortStatus(c, a) {
    return `🗺️ المساحة: ${usedPlots(c)}/${c.land}\n⚡ الكهرباء: ${fmt(a.u.pw)} / ${fmt(a.u.ppw)}${a.u.rp < 1 ? ' ⚠️' : ''}\n💧 المياه: ${fmt(a.u.wt)} / ${fmt(a.u.pwt)}${a.u.rw < 1 ? ' ⚠️' : ''}`;
}

function mainText(c, note) {
    const a = analyze(c);
    let t = `${HEAD}\n\n`;
    if (note) t += `${note}\n\n`;
    t += `🏙️ مدينة: ${c.name}\n`;
    t += `💰 الرصيد: ${fmt(c.coins)}\n`;
    t += `📈 الدخل الصافي: ${fmt(a.net)} / ساعة${a.upkeep ? ` (صيانة ${fmt(a.upkeep)})` : ''}\n`;
    t += `📦 أرباح جاهزة: ${fmt(pending(c))}\n\n`;
    t += `👥 السكان: ${fmt(a.pop)} / ${fmt(a.capacity)}\n`;
    t += `💼 الوظائف: ${fmt(a.employed)} / ${fmt(a.jobsTotal)} | عاطلون: ${fmt(a.unemployed)}\n`;
    t += `${shortStatus(c, a)}\n`;
    t += `${SVC_LABEL.health} ${pct(a.covH)} | ${SVC_LABEL.edu} ${pct(a.covE)} | ${SVC_LABEL.trans} ${pct(a.covT)}\n`;
    if (discount(c) > 0) t += `🏗️ تخفيض التكاليف: ${pct(discount(c))}\n`;
    const w = warnings(c, a);
    if (w.length) t += `\n${w.join('\n')}\n`;
    t += `\n[1] 🏗️ بناء\n[2] 💰 جمع الأرباح\n[3] ⬆️ ترقية\n[4] 🗺️ توسيع المساحة\n[5] 📋 تفاصيل المدينة\n[6] 🏆 ترتيب المدن\n[0] 🛑 خروج\n\n💡 ردّ برقم الخيار`;
    return t;
}

function detailsText(c) {
    const a = analyze(c);
    let t = `${HEAD}\n\n📋 تفاصيل ${c.name}\n\n`;
    t += `👥 السكان: ${fmt(a.pop)} من سعة ${fmt(a.capacity)}\n`;
    t += `👷 قوة العمل: ${fmt(a.workforce)} (🎓 متخصصون ${fmt(a.skilledW)} | 🔧 عمال ${fmt(a.laborW)})\n`;
    t += `🎓 نسبة المتخصصين: ${pct(a.skilledShare)}\n`;
    t += `💼 الوظائف: ${fmt(a.jobsTotal)} (عمال ${fmt(a.jobsL)} | متخصصون ${fmt(a.jobsS)})\n`;
    t += `✅ موظفون: ${fmt(a.employed)} | ❌ عاطلون: ${fmt(a.unemployed)} | 🪑 شواغر: ${fmt(Math.max(0, a.jobsTotal - a.employed))}\n\n`;
    t += `😊 الرضا: ${pct(a.S)}\n${SVC_LABEL.health} ${pct(a.covH)} | ${SVC_LABEL.edu} ${pct(a.covE)} | ${SVC_LABEL.trans} ${pct(a.covT)}\n\n`;
    t += `📈 دخل المباني: ${fmt(Math.floor(a.grossBase * a.prodEff))}\n💵 الضرائب: ${fmt(a.tax)}\n🛠️ الصيانة: ${fmt(a.upkeep)}\n✅ الصافي: ${fmt(a.net)} / ساعة\n`;
    t += `⚙️ كفاءة الإنتاج: ${pct(a.prodEff)}\n`;
    if (discount(c) > 0) t += `🏗️ تخفيض التكاليف: ${pct(discount(c))}\n`;
    const fc = cover(c, 'fire'), pc = cover(c, 'police');
    if (fc || pc) t += `🛡️ حماية: 🚒 ${pct(fc)} | 👮 ${pct(pc)}\n`;
    t += `\n🏙️ المباني:\n`;
    const owned = ORDER.filter(k => c.count[k] > 0);
    t += owned.length ? owned.map(k => `${BUILDINGS[k].icon} ${BUILDINGS[k].name} ×${c.count[k]} (م${c.level[k]})`).join('\n') : 'لا شيء';
    t += `\n\n[0] ↩️ رجوع`;
    return t;
}

function catText(c, note) {
    const a = analyze(c);
    let t = `${HEAD}\n\n🏗️ البناء — اختر القسم\n`;
    if (note) t += `\n${note}\n`;
    t += `\n💰 رصيدك: ${fmt(c.coins)}\n${shortStatus(c, a)}\n\n`;
    CATS.forEach((x, i) => { t += `[${i + 1}] ${x.icon} ${x.name}\n`; });
    t += `[0] ↩️ رجوع\n\n💡 ردّ برقم القسم`;
    return t;
}

function buildText(c, catId, note) {
    const cat = CATS.find(x => x.id === catId);
    const a = analyze(c);
    let t = `${HEAD}\n\n${cat.icon} ${cat.name}\n`;
    if (note) t += `\n${note}\n`;
    t += `\n💰 رصيدك: ${fmt(c.coins)}\n${shortStatus(c, a)}\n\n`;
    byCat(catId).forEach((k, i) => {
        const b = BUILDINGS[k];
        const req = missingReq(c, k);
        t += `[${i + 1}] ${b.icon} ${b.name} — ${fmt(buildCost(c, k))} 💰${req ? `\n      🔒 يتطلب: ${req}` : ''}\n`;
        const l2 = [useLine(b, 1), featureLine(b, 1)].filter(Boolean).join(' | ');
        if (l2) t += `      ${l2}\n`;
        const l3 = jobsLine(b, 1);
        if (l3) t += `      ${l3}\n`;
    });
    t += `[0] ↩️ رجوع\n\n💡 ردّ برقم المبنى`;
    return t;
}

function upgradeText(c, note, s) {
    const owned = ORDER.filter(k => c.count[k] > 0);
    if (s) s.map = owned;
    const a = analyze(c);
    let t = `${HEAD}\n\n⬆️ الترقية\n`;
    if (note) t += `\n${note}\n`;
    t += `\n💰 رصيدك: ${fmt(c.coins)}\n${shortStatus(c, a)}\n\n`;
    if (!owned.length) t += 'ما عندك مباني لترقيتها.\n';
    owned.forEach((k, i) => {
        const b = BUILDINGS[k], lv = c.level[k];
        if (lv >= MAX_LEVEL) { t += `[${i + 1}] ${b.icon} ${b.name} (م${lv}) — ✅ أقصى مستوى\n`; return; }
        t += `[${i + 1}] ${b.icon} ${b.name} ×${c.count[k]} (م${lv}) — ${fmt(upgradeCost(c, k))} 💰\n`;
        const l2 = [featureLine(b, lv + 1), useLine(b, lv + 1)].filter(Boolean).join(' | ');
        t += `      ← ${l2}\n`;
        const l3 = jobsLine(b, lv + 1);
        if (l3) t += `      ${l3}\n`;
    });
    t += `[0] ↩️ رجوع\n\n💡 ردّ برقم المبنى`;
    return t;
}

function expandText(c, note) {
    let t = `${HEAD}\n\n🗺️ توسيع المساحة\n`;
    if (note) t += `\n${note}\n`;
    t += `\n💰 رصيدك: ${fmt(c.coins)}\n🗺️ المساحة الحالية: ${c.land} (فاضي: ${freePlots(c)})\n`;
    if (c.land >= MAX_LAND) return t + `\n✅ مدينتك وصلت لأقصى مساحة (${MAX_LAND}).\n[0] ↩️ رجوع`;
    t += `\n➕ التوسعة: +${EXPAND_PLOTS} قطع أرض\n💵 السعر: ${fmt(expandCost(c))} 💰\n\n[1] ✅ تأكيد الشراء\n[0] ↩️ رجوع\n\n💡 ردّ برقم الخيار`;
    return t;
}

function rankText(uid) {
    const all = Object.entries(db).map(([id, c]) => ({ id, name: c.name, s: score(c), pop: analyze(c).pop })).sort((a, b) => b.s - a.s);
    const medals = ['🥇', '🥈', '🥉'];
    let t = `${HEAD}\n\n🏆 أقوى المدن\n\n`;
    all.slice(0, 10).forEach((x, i) => { t += `${medals[i] || `${i + 1}.`} ${x.name} — ${fmt(x.s)} نقطة (👥 ${fmt(x.pop)})\n`; });
    const pos = all.findIndex(x => x.id === uid);
    if (pos >= 10) t += `\n📍 ترتيبك: ${pos + 1} — ${fmt(all[pos].s)} نقطة`;
    return t;
}

/* ═══════════ الجلسات ═══════════ */
const sessions = new Map(); // "thread:user" → { mode: name|main|cat|build|upgrade|expand|details, cat, map, at }

/* ═══════════ الأمر ═══════════ */
module.exports.config = {
    name: 'مدينة', aliases: ['city'],
    description: 'لعبة مدينة على طريقة SimCity: سكن ووظائف ومصانع وشركات وخدمات وكهرباء وماء (كلها بالردود)',
    usage: 'مدينة', category: 'games', cooldown: 3, adminOnly: false
};

module.exports.run = async ({ api, event, helpers }) => {
    const uid = String(event.senderID);
    const key = `${event.threadID}:${uid}`;
    const c = db[uid];
    if (!c) {
        sessions.set(key, { mode: 'name', at: Date.now() });
        return helpers.reply(api, event, `${HEAD}\n\n👋 أهلًا بك مدير جديد!\n\n✍️ اكتب الآن اسم مدينتك (من 2 إلى 20 حرف)\n\n🛑 للإلغاء: الغاء`);
    }
    sessions.set(key, { mode: 'main', at: Date.now() });
    return helpers.reply(api, event, mainText(c));
};

/* ═══════════ معالج الردود (يستدعيه main.js للرسائل بدون بادئة) ═══════════ */
module.exports.onMessage = async ({ api, event, helpers }) => {
    const uid = String(event.senderID);
    const key = `${event.threadID}:${uid}`;
    const s = sessions.get(key);
    if (!s) return false;
    if (Date.now() - s.at > SESSION_TTL) { sessions.delete(key); return false; }

    const input = String(event.body || '').trim();
    const say = text => helpers.reply(api, event, text);
    const touch = () => { s.at = Date.now(); };

    if (CANCEL.includes(input)) {
        sessions.delete(key);
        await say(`${HEAD}\n\n✅ تم الخروج. مدينتك محفوظة، اكتب .مدينة للعودة.`);
        return true;
    }

    /* ── إدخال اسم المدينة ── */
    if (s.mode === 'name') {
        const name = input.replace(/\s+/g, ' ');
        if (name.length < 2 || name.length > 20) {
            touch();
            await say(`${HEAD}\n\n⚠️ الاسم لازم يكون من 2 إلى 20 حرف، جرّب مرة ثانية.`);
            return true;
        }
        db[uid] = newCity(name);
        save();
        s.mode = 'main'; touch();
        await say(mainText(db[uid], `🎉 تم تأسيس مدينة «${name}»!\nبدأت بـ ${fmt(START_COINS)} 💰 وبيت ومحطة كهرباء ومحطة مياه على ${START_LAND} قطع أرض.\n💡 السكان يحتاجون وظائف، فابنِ مزرعة، وراقب الكهرباء والماء.`));
        return true;
    }

    if (!/^\d{1,2}$/.test(input)) return false; // كلام عادي: نتجاهله

    const c = db[uid];
    if (!c) { sessions.delete(key); return false; }
    const n = parseInt(input, 10);
    touch();

    /* ── القائمة الرئيسية ── */
    if (s.mode === 'main') {
        if (n === 0) { sessions.delete(key); await say(`${HEAD}\n\n✅ تم الخروج. مدينتك محفوظة، اكتب .مدينة للعودة.`); return true; }
        if (n === 1) { s.mode = 'cat'; await say(catText(c)); return true; }
        if (n === 3) { s.mode = 'upgrade'; await say(upgradeText(c, null, s)); return true; }
        if (n === 4) { s.mode = 'expand'; await say(expandText(c)); return true; }
        if (n === 5) { s.mode = 'details'; await say(detailsText(c)); return true; }
        if (n === 6) { await say(rankText(uid) + '\n\n' + mainText(c)); return true; }
        if (n === 2) {
            const amount = pending(c);
            if (amount < 1) {
                const note = ratePerHour(c) === 0 ? '⚠️ ما عندك دخل بعد، ابنِ مزرعة أو محلًا وتأكد من وجود سكان.' : '⏳ ما في أرباح جاهزة الآن، ارجع بعد شوي.';
                await say(mainText(c, note));
                return true;
            }
            let total = amount;
            let note = `💰 جمعت ${fmt(amount)} من الأرباح.`;
            if (Math.random() < EVENT_CHANCE) {
                const ev = EVENTS[Math.floor(Math.random() * EVENTS.length)];
                let d = ev.delta(amount);
                let extra = '';
                if (d < 0 && ev.kind) {
                    const cv = cover(c, ev.kind);
                    if (cv > 0) { d = Math.round(d * (1 - cv)); extra = `\n${ev.kind === 'fire' ? '🚒' : '👮'} الخدمات قللت الخسارة ${pct(cv)}`; }
                }
                total = Math.max(0, amount + d);
                note = `${ev.text}${extra}\n💰 صافي ما جمعته: ${fmt(total)} (${d >= 0 ? '+' : ''}${fmt(d)})`;
            }
            c.coins += total;
            c.lastCollect = Date.now();
            save();
            await say(mainText(c, note));
            return true;
        }
        await say(mainText(c, '⚠️ اختيار غير صحيح.'));
        return true;
    }

    /* ── تفاصيل المدينة ── */
    if (s.mode === 'details') {
        if (n === 0) { s.mode = 'main'; await say(mainText(c)); return true; }
        await say(detailsText(c));
        return true;
    }

    /* ── أقسام البناء ── */
    if (s.mode === 'cat') {
        if (n === 0) { s.mode = 'main'; await say(mainText(c)); return true; }
        const cat = CATS[n - 1];
        if (!cat) { await say(catText(c, '⚠️ اختيار غير صحيح.')); return true; }
        s.cat = cat.id; s.mode = 'build';
        await say(buildText(c, s.cat));
        return true;
    }

    /* ── قائمة البناء داخل القسم ── */
    if (s.mode === 'build') {
        if (n === 0) { s.mode = 'cat'; await say(catText(c)); return true; }
        const k = byCat(s.cat)[n - 1];
        if (!k) { await say(buildText(c, s.cat, '⚠️ اختيار غير صحيح.')); return true; }
        const req = missingReq(c, k);
        if (req) { await say(buildText(c, s.cat, `🔒 ${BUILDINGS[k].name} يتطلب أن تبني أولًا: ${req}`)); return true; }
        if (freePlots(c) < 1) {
            await say(buildText(c, s.cat, '⚠️ ما عندك قطعة أرض فاضية! وسّع المساحة من القائمة الرئيسية (4).'));
            return true;
        }
        const cost = buildCost(c, k);
        if (c.coins < cost) {
            await say(buildText(c, s.cat, `⚠️ رصيدك ما يكفي، تحتاج ${fmt(cost)} 💰.`));
            return true;
        }
        const p = settle(c);
        c.coins -= cost;
        c.count[k]++;
        save();
        await say(buildText(c, s.cat, `✅ بنيت ${BUILDINGS[k].icon} ${BUILDINGS[k].name} بـ ${fmt(cost)} 💰${p ? `\n💰 تم جمع ${fmt(p)} أرباح معلّقة تلقائيًا` : ''}`));
        return true;
    }

    /* ── قائمة الترقية ── */
    if (s.mode === 'upgrade') {
        if (n === 0) { s.mode = 'main'; await say(mainText(c)); return true; }
        const k = (s.map || [])[n - 1];
        if (!k) { await say(upgradeText(c, '⚠️ اختيار غير صحيح.', s)); return true; }
        if (!c.count[k]) { await say(upgradeText(c, `⚠️ ما عندك ${BUILDINGS[k].name}.`, s)); return true; }
        if (c.level[k] >= MAX_LEVEL) { await say(upgradeText(c, '⚠️ وصل لأقصى مستوى.', s)); return true; }
        const cost = upgradeCost(c, k);
        if (c.coins < cost) { await say(upgradeText(c, `⚠️ رصيدك ما يكفي، تحتاج ${fmt(cost)} 💰.`, s)); return true; }
        const p = settle(c);
        c.coins -= cost;
        c.level[k]++;
        save();
        const b = BUILDINGS[k];
        const gain = b.capBase ? `\n🏘️ سعة السكن صارت ${b.capBase + b.capPer * c.level[k]} لكل ${b.name}` : '';
        await say(upgradeText(c, `✅ رقّيت ${b.icon} ${b.name} إلى مستوى ${c.level[k]}${gain}${p ? `\n💰 تم جمع ${fmt(p)} أرباح معلّقة تلقائيًا` : ''}`, s));
        return true;
    }

    /* ── توسيع المساحة ── */
    if (s.mode === 'expand') {
        if (n === 0) { s.mode = 'main'; await say(mainText(c)); return true; }
        if (n !== 1 || c.land >= MAX_LAND) { await say(expandText(c, '⚠️ اختيار غير صحيح.')); return true; }
        const cost = expandCost(c);
        if (c.coins < cost) { await say(expandText(c, `⚠️ رصيدك ما يكفي، تحتاج ${fmt(cost)} 💰.`)); return true; }
        const p = settle(c);
        c.coins -= cost;
        c.land = Math.min(MAX_LAND, c.land + EXPAND_PLOTS);
        c.expansions++;
        save();
        await say(expandText(c, `✅ وسّعت مدينتك +${EXPAND_PLOTS} قطع أرض بـ ${fmt(cost)} 💰${p ? `\n💰 تم جمع ${fmt(p)} أرباح معلّقة تلقائيًا` : ''}`));
        return true;
    }

    return false;
};
