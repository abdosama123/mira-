/**
 * .سيرفر — التحكم بحسابات رندار عبر الـ API (كله بالردود)
 * الحساب ← السيرفر ← تشغيل / إيقاف / حذف / إعادة نشر / المفاتيح (تعديل أو حذف أو إضافة)
 */
const axios = require('axios');

module.exports.config = {
    name: 'سيرفر', aliases: ['server', 'render'],
    description: 'التحكم بسيرفرات حسابات رندار ومفاتيحها بالردود',
    usage: 'سيرفر', category: 'admin', cooldown: 3, adminOnly: true
};

/* ═══════════ الإعدادات ═══════════
 * ضع مفاتيح رندار هنا (أضف أي عدد من الحسابات).
 * الأفضل وضعها في متغيرات الاستضافة RENDER_KEY_1 و RENDER_KEY_2 بدل كتابتها في الكود (حتى لا تظهر في GitHub).
 */
const ACCOUNTS = [
    { name: 'الامبراطور',  key: process.env.RENDER_KEY_1 || 'rnd_Nc0uVO3Vp3LRtumucvWpWuTZMxL1' },
    { name: 'تويكس', key: process.env.RENDER_KEY_2 || 'rnd_mXyRzgsI1SguFSYQThhMILovmdgR' }
].filter(a => a.key && !a.key.startsWith('ضع_'));

const TTL = 10 * 60 * 1000;
const CANCEL = ['الغاء', 'إلغاء', 'خروج', 'cancel'];
const HEAD = '☁️ ━━ سيرفرات رندار ━━ ☁️';
const sessions = new Map(); // "thread:user" → { mode, http, owner, services, svc, keys, key, at }

/* ═══════════ أدوات ═══════════ */
const makeHttp = key => axios.create({
    baseURL: 'https://api.render.com/v1', timeout: 25000,
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' }
});
const errText = e => String((e.response && e.response.data && (e.response.data.message || JSON.stringify(e.response.data))) || e.message).slice(0, 200);
const num = s => parseInt(String(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)), 10);
const mask = v => !v ? '(فارغ)' : v.length <= 4 ? '••••' : `${v.slice(0, 2)}••••${v.slice(-2)}`;

async function loadServices(h) {
    const { data } = await h.get('/services', { params: { limit: 50 } });
    return data.map(x => x.service);
}
async function loadKeys(h, id) {
    const { data } = await h.get(`/services/${id}/env-vars`, { params: { limit: 100 } });
    return data.map(x => x.envVar);
}
async function openAccount(s, acc) {
    s.http = makeHttp(acc.key);
    s.services = await loadServices(s.http);
    try {
        const { data } = await s.http.get('/owners', { params: { limit: 1 } });
        s.owner = data[0] && data[0].owner;
    } catch (e) { s.owner = null; }
    s.mode = 'services';
}

/* ═══════════ النصوص ═══════════ */
function servicesText(list, owner) {
    let t = `${HEAD}\n`;
    if (owner) t += `👤 الحساب: ${owner.name || '-'} (${owner.email || '-'})\n`;
    t += '\n';
    if (!list.length) return t + '⚠️ لا توجد سيرفرات في الحساب.\n🛑 للخروج: الغاء';
    list.forEach((s, i) => {
        t += `${i + 1}. ${s.suspended === 'suspended' ? '🔴' : '🟢'} ${s.name}\n    ↳ ${s.type}\n`;
    });
    return t + '\n↩️ رد برقم السيرفر\n🛑 للخروج: الغاء';
}
function serviceText(s) {
    return `${HEAD}\n\n📌 ${s.name}\n🆔 ${s.id}\n📦 النوع: ${s.type}\n` +
        `⚡ الحالة: ${s.suspended === 'suspended' ? '🔴 موقوف' : '🟢 يعمل'}\n` +
        (s.serviceDetails && s.serviceDetails.url ? `🌐 ${s.serviceDetails.url}\n` : '') +
        '\n1️⃣ تشغيل\n2️⃣ إيقاف\n3️⃣ حذف السيرفر\n4️⃣ المفاتيح (Environment)\n5️⃣ إعادة نشر\n0️⃣ رجوع\n\n↩️ رد برقم الخيار';
}
function keysText(s, keys) {
    let t = `${HEAD}\n\n🔑 مفاتيح ${s.name}\n\n`;
    if (!keys.length) t += '(لا توجد مفاتيح)\n';
    keys.forEach((k, i) => { t += `${i + 1}. ${k.key}\n    ↳ ${mask(k.value)}\n`; });
    return t + '\n↩️ رد برقم المفتاح لتعديله أو حذفه\n➕ اكتب: اضافة (لإضافة مفتاح أو أكثر)\n0️⃣ رجوع';
}

/* ═══════════ الأمر ═══════════ */
module.exports.run = async ({ api, event, helpers }) => {
    const say = t => helpers.reply(api, event, t);
    if (!ACCOUNTS.length) return say('⚠️ ضع مفتاح رندار واحدًا على الأقل في ACCOUNTS (أو RENDER_KEY_1).');
    const key = `${event.threadID}:${event.senderID}`;
    const s = { at: Date.now() };
    sessions.set(key, s);
    try {
        if (ACCOUNTS.length === 1) {
            await openAccount(s, ACCOUNTS[0]);
            return say(servicesText(s.services, s.owner));
        }
        s.mode = 'accounts';
        return say(`${HEAD}\n\n` + ACCOUNTS.map((a, i) => `${i + 1}. 👤 ${a.name}`).join('\n') + '\n\n↩️ رد برقم الحساب\n🛑 للخروج: الغاء');
    } catch (e) {
        sessions.delete(key);
        return say(`❌ فشل الاتصال برندار: ${errText(e)}`);
    }
};

/* ═══════════ معالج الردود (يستدعيه main.js للرسائل بدون بادئة) ═══════════ */
module.exports.onMessage = async ({ api, event, helpers }) => {
    const key = `${event.threadID}:${event.senderID}`;
    const s = sessions.get(key);
    if (!s) return false;
    if (Date.now() - s.at > TTL) { sessions.delete(key); return false; }

    const raw = String(event.body || '').trim();
    const n = num(raw);
    const say = t => helpers.reply(api, event, t);
    s.at = Date.now();

    if (CANCEL.includes(raw)) {
        sessions.delete(key);
        await say('✅ تم الخروج من لوحة السيرفر.');
        return true;
    }

    try {
        /* ── اختيار الحساب ── */
        if (s.mode === 'accounts') {
            const acc = ACCOUNTS[n - 1];
            if (!acc) { await say('⚠️ رقم حساب غير صحيح.'); return true; }
            await openAccount(s, acc);
            await say(servicesText(s.services, s.owner));
            return true;
        }

        /* ── قائمة السيرفرات ── */
        if (s.mode === 'services') {
            const svc = s.services[n - 1];
            if (!svc) { await say('⚠️ رقم غير صحيح، اختر رقمًا من القائمة.'); return true; }
            s.svc = svc; s.mode = 'service';
            await say(serviceText(svc));
            return true;
        }

        /* ── خيارات السيرفر ── */
        if (s.mode === 'service') {
            const id = s.svc.id;
            if (n === 0) {
                s.services = await loadServices(s.http); s.mode = 'services';
                await say(servicesText(s.services, s.owner));
                return true;
            }
            if (n === 1 || n === 2) {
                await s.http.post(`/services/${id}/${n === 1 ? 'resume' : 'suspend'}`);
                s.svc.suspended = n === 1 ? 'not_suspended' : 'suspended';
                await say(`✅ ${n === 1 ? 'تم تشغيل' : 'تم إيقاف'} ${s.svc.name}\n\n` + serviceText(s.svc));
                return true;
            }
            if (n === 3) {
                s.mode = 'confirmDelService';
                await say(`⚠️ سيُحذف السيرفر «${s.svc.name}» نهائيًا ولا يمكن التراجع!\n(إن كان هذا سيرفر البوت نفسه سيتوقف البوت)\n\nللتأكيد اكتب: تأكيد\nللرجوع: 0`);
                return true;
            }
            if (n === 4) {
                s.keys = await loadKeys(s.http, id); s.mode = 'keys';
                await say(keysText(s.svc, s.keys));
                return true;
            }
            if (n === 5) {
                await s.http.post(`/services/${id}/deploys`, {});
                await say(`🚀 بدأت إعادة نشر ${s.svc.name}\n\n` + serviceText(s.svc));
                return true;
            }
            await say('⚠️ خيار غير صحيح (0 إلى 5).');
            return true;
        }

        /* ── تأكيد حذف السيرفر ── */
        if (s.mode === 'confirmDelService') {
            if (raw === 'تأكيد') {
                await s.http.delete(`/services/${s.svc.id}`);
                const name = s.svc.name;
                s.services = await loadServices(s.http); s.mode = 'services';
                await say(`🗑️ تم حذف السيرفر «${name}»\n\n` + servicesText(s.services, s.owner));
                return true;
            }
            s.mode = 'service';
            await say('↩️ تم إلغاء الحذف.\n\n' + serviceText(s.svc));
            return true;
        }

        /* ── قائمة المفاتيح ── */
        if (s.mode === 'keys') {
            if (n === 0) { s.mode = 'service'; await say(serviceText(s.svc)); return true; }
            if (raw === 'اضافة' || raw === 'إضافة' || raw === '+') {
                s.mode = 'addKeys';
                await say('➕ أرسل المفاتيح، كل مفتاح في سطر بهذه الصيغة:\n\nNAME1=value1\nNAME2=value2\n\n🛑 للإلغاء: الغاء');
                return true;
            }
            const k = s.keys[n - 1];
            if (!k) { await say('⚠️ رقم مفتاح غير صحيح.'); return true; }
            s.key = k; s.mode = 'key';
            await say(`${HEAD}\n\n🔑 ${k.key}\n↳ ${mask(k.value)}\n\nماذا تريد؟\n1️⃣ تعديل\n2️⃣ حذف\n0️⃣ رجوع`);
            return true;
        }

        /* ── خيارات المفتاح ── */
        if (s.mode === 'key') {
            if (n === 0) { s.mode = 'keys'; await say(keysText(s.svc, s.keys)); return true; }
            if (n === 1) {
                s.mode = 'editValue';
                await say(`✍️ اكتب القيمة الجديدة للمفتاح ${s.key.key}\n\n🛑 للإلغاء: الغاء`);
                return true;
            }
            if (n === 2) {
                s.mode = 'confirmDelKey';
                await say(`⚠️ حذف المفتاح ${s.key.key} ؟\nللتأكيد اكتب: تأكيد\nللرجوع: 0`);
                return true;
            }
            await say('⚠️ اختر 1 أو 2 أو 0.');
            return true;
        }

        /* ── القيمة الجديدة ── */
        if (s.mode === 'editValue') {
            await s.http.put(`/services/${s.svc.id}/env-vars/${encodeURIComponent(s.key.key)}`, { value: raw });
            s.keys = await loadKeys(s.http, s.svc.id); s.mode = 'keys';
            await say(`✅ تم حفظ قيمة ${s.key.key} في رندار.\n💡 إن لم يُعد رندار النشر تلقائيًا، ارجع واختر 5 (إعادة نشر).\n\n` + keysText(s.svc, s.keys));
            return true;
        }

        /* ── إضافة مفتاح أو أكثر ── */
        if (s.mode === 'addKeys') {
            const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            const items = [];
            for (const l of lines) {
                const i = l.indexOf('=');
                const k = i > 0 ? l.slice(0, i).trim() : '';
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) {
                    await say(`⚠️ سطر غير صحيح: ${l.slice(0, 40)}\nالصيغة: NAME=value (اسم بالإنجليزي بلا مسافات)`);
                    return true;
                }
                items.push({ key: k, value: l.slice(i + 1).trim() });
            }
            if (!items.length) { await say('⚠️ لم أجد أي مفتاح، اكتب NAME=value.'); return true; }

            const ok = [], fail = [];
            for (const it of items) {
                try {
                    await s.http.put(`/services/${s.svc.id}/env-vars/${encodeURIComponent(it.key)}`, { value: it.value });
                    ok.push(it.key);
                } catch (e) { fail.push(`${it.key} (${errText(e)})`); }
            }
            s.keys = await loadKeys(s.http, s.svc.id); s.mode = 'keys';
            await say(`${ok.length ? `✅ تم حفظ: ${ok.join('، ')}\n` : ''}${fail.length ? `❌ فشل: ${fail.join('، ')}\n` : ''}\n` + keysText(s.svc, s.keys));
            return true;
        }

        /* ── تأكيد حذف المفتاح ── */
        if (s.mode === 'confirmDelKey') {
            if (raw === 'تأكيد') {
                await s.http.delete(`/services/${s.svc.id}/env-vars/${encodeURIComponent(s.key.key)}`);
                s.keys = await loadKeys(s.http, s.svc.id); s.mode = 'keys';
                await say(`🗑️ تم حذف ${s.key.key}\n\n` + keysText(s.svc, s.keys));
                return true;
            }
            s.mode = 'keys';
            await say('↩️ تم إلغاء الحذف.\n\n' + keysText(s.svc, s.keys));
            return true;
        }
    } catch (e) {
        await say(`❌ رندار رفض الطلب: ${errText(e)}`);
        return true;
    }
    return false;
};
