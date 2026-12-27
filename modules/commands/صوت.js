/**
 * .صوت — للمطور: يحدد شخصية صوت البوت في أمر «قولي».
 *   .صوت <أي اسم شخصية>         ← يقرّب صوت البوت من الشخصية (حتى لو ليست في القائمة)
 *   .صوت                        ← الشخصية الحالية
 *   .صوت قائمة                  ← الشخصيات المحفوظة
 *   .صوت اصلي                   ← الرجوع للصوت الأصلي
 *   .صوت ضبط <اسم> <حدة> <سرعة> [صدى|روبوت|ثقيل]   ← تعريف شخصية خاصة
 *   .صوت حذف <اسم>              ← حذف شخصية خاصة
 *   .صوت نماذج                  ← عرض نماذج RVC الموجودة على السيرفر
 *   .صوت نموذج <اسم> <نموذج>    ← ربط شخصية باسم نموذج RVC على السيرفر
 */
const voices = require('../../utils/voices');

module.exports.config = {
    name: 'صوت', aliases: ['voice', 'اصوات'],
    description: 'تحديد شخصية صوت البوت في أمر قولي (للمطور)',
    usage: 'صوت <اسم أي شخصية> | اصلي | قائمة', category: 'admin', cooldown: 0, adminOnly: true
};

const RESET = new Set(['اصلي', 'الأصلي', 'الاصلي', 'عادي', 'ايقاف', 'إيقاف', 'off']);

module.exports.run = async ({ api, event, args, helpers, deco, cfg }) => {
    const reply = t => helpers.reply(api, event, t);
    const p = cfg.getPrefix();
    const sub = (args[0] || '').trim();

    if (!sub) {
        const { active } = voices.list();
        return reply(deco.infoBox('🎙️ صوت البوت', `الحالي: ${active || 'الأصلي'}\n\nاكتب اسم أي شخصية:\n${p}صوت ناروتو\n\nللرجوع للأصلي: ${p}صوت اصلي\nللقائمة: ${p}صوت قائمة`));
    }

    if (sub === 'قائمة') {
        const { presets, custom, active } = voices.list();
        const fmt = l => l.map(v => `• ${v.name} — ${v.desc}`).join('\n');
        let t = `🎙️ الحالي: ${active || 'الأصلي'}\n\n${fmt(presets)}`;
        if (custom.length) t += `\n\n⭐ المحفوظة:\n${fmt(custom)}`;
        t += `\n\nشخصية يدوية: ${p}صوت ضبط <اسم> <حدة> <سرعة> [${voices.FX_NAMES.join('|')}]\nRVC: ${p}صوت نماذج  •  ${p}صوت نموذج <اسم> <نموذج>`;
        return reply(deco.infoBox('🎙️ أصوات البوت', t));
    }

    if (RESET.has(sub)) {
        voices.setActive(null);
        return reply(deco.success('رجع صوت البوت للأصلي'));
    }

    if (sub === 'ضبط') {
        const [name, ps, ss, fx = ''] = args.slice(1);
        if (!name || !ps || !ss) return reply(deco.warning(`الصيغة: ${p}صوت ضبط <اسم> <حدة 0.5-1.8> <سرعة 0.7-1.5> [${voices.FX_NAMES.join('|')}]\nمثال: ${p}صوت ضبط ساسكي 0.9 1.05 صدى`));
        const r = voices.define(name, parseFloat(ps), parseFloat(ss), fx);
        if (!r.ok) return reply(deco.errorBox(r.error));
        return reply(deco.success(`تم حفظ الشخصية «${name}»\nفعّلها بـ ${p}صوت ${name}`));
    }

    if (sub === 'نماذج') {
        if (!voices.rvcConfigured()) return reply(deco.warning('سيرفر RVC غير مضبوط. أضف المتغير RVC_URL (مثل http://عنوان-السيرفر:5050) ثم أعد تشغيل البوت'));
        try {
            const models = await voices.rvcModels();
            if (!models.length) return reply(deco.warning('السيرفر يعمل لكن لا توجد نماذج. ضع كل نموذج في مجلد داخل rvc_models'));
            return reply(deco.infoBox('🧠 نماذج RVC', models.map(m => `• ${m}`).join('\n') + `\n\nللربط: ${p}صوت نموذج <اسم الشخصية> <اسم النموذج>`));
        } catch (e) { return reply(deco.errorBox(`تعذّر الاتصال بسيرفر RVC: ${e.message}`)); }
    }

    if (sub === 'نموذج') {
        const [name, model] = args.slice(1);
        if (!name || !model) return reply(deco.warning(`الصيغة: ${p}صوت نموذج <اسم الشخصية> <اسم النموذج>\nمثال: ${p}صوت نموذج ناروتو naruto`));
        if (!voices.rvcConfigured()) return reply(deco.warning('سيرفر RVC غير مضبوط. أضف المتغير RVC_URL ثم أعد تشغيل البوت'));
        let note = '';
        try {
            const models = await voices.rvcModels();
            if (!models.includes(model)) return reply(deco.errorBox(`النموذج «${model}» غير موجود على السيرفر\nالموجود: ${models.join('، ') || 'لا شيء'}`));
        } catch (e) { note = '\n(تعذّر التحقق من السيرفر الآن، تأكد من اسم النموذج)'; }
        const r = voices.defineRvc(name, model);
        if (!r.ok) return reply(deco.errorBox(r.error));
        return reply(deco.success(`تم ربط «${name}» بنموذج RVC «${model}»\nفعّلها بـ ${p}صوت ${name}${note}`));
    }

    if (sub === 'حذف') {
        const name = args[1];
        if (!name) return reply(deco.warning(`الصيغة: ${p}صوت حذف <اسم>`));
        if (!voices.remove(name)) return reply(deco.errorBox('لا توجد شخصية خاصة بهذا الاسم (الجاهزة لا تُحذف)'));
        return reply(deco.success(`تم حذف الشخصية «${name}»`));
    }

    // اسم شخصية (معروفة أو لا): إن كانت محفوظة نفعّلها، وإلا نبحث لها عن نموذج RVC أو نقرّب صوتها
    const name = args.join(' ').trim().slice(0, 30);
    if (voices.has(name)) {
        voices.setActive(name);
        return reply(deco.success(`صار صوت البوت في قولي: ${name}\nجرّب: ${p}قولي مرحبا`));
    }

    const s = await voices.suggest(name);
    if (s.error === 'no_key') return reply(deco.warning('لتحديد صوت أي شخصية أضف المتغير GROQ_API_KEY في Render، أو استخدم الضبط اليدوي:\n' + `${p}صوت ضبط <اسم> <حدة> <سرعة>`));
    if (s.error) return reply(deco.errorBox('تعذّر تحليل الشخصية الآن، حاول لاحقًا'));
    if (!s.known) return reply(deco.warning(`ما تعرفت على «${name}»\nجرّب كتابة اسمها بالإنجليزي، أو استخدم الضبط اليدوي:\n${p}صوت ضبط <اسم> <حدة> <سرعة>`));

    // 1) نموذج RVC بنفس اسم الشخصية على السيرفر؟
    if (voices.rvcConfigured()) {
        try {
            const norm = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
            const targets = [norm(s.english), norm(name)].filter(t => t.length >= 3);
            const model = (await voices.rvcModels()).find(m => { const n = norm(m); return n.length >= 3 && targets.some(t => n.includes(t) || t.includes(n)); });
            if (model && voices.defineRvc(name, model).ok) {
                voices.setActive(name);
                return reply(deco.success(`صار صوت البوت في قولي: ${name}\n(صوت RVC حقيقي — النموذج ${model})\nجرّب: ${p}قولي مرحبا`));
            }
        } catch (e) { /* السيرفر غير متاح: نكمل بالتقريب */ }
    }

    // 2) تقريب بفلاتر ffmpeg حسب طابع الشخصية
    const r = voices.define(name, s.pitch, s.speed, s.fx);
    if (!r.ok) return reply(deco.errorBox(r.error));
    voices.setActive(name);
    return reply(deco.success(`صار صوت البوت في قولي: ${name}\n(تقريب لطابع صوتها: حدة ${s.pitch} • سرعة ${s.speed}${s.fx ? ' • ' + s.fx : ''})\nللصوت الحقيقي أضف نموذج RVC لها: ${p}صوت نماذج\nجرّب: ${p}قولي مرحبا`));
};
