/**
 * 🔐 حفظ جلسة واتساب (مجلد wa-auth) لتبقى بعد إعادة النشر على Render المجاني
 * - الافتراضي: الجلسة محلية فقط (تضيع مع كل إعادة نشر فتربط من جديد).
 * - لتبقى: فعّل WA_AUTH_REPO_SYNC=1 مع إعداد cloudSync (SYNC_GITHUB_TOKEN / SYNC_GITHUB_REPO).
 *   تُجمَّع الجلسة في ملف واحد Heba_DB/wa_auth.json فيرفعه cloudSync إلى مستودعك.
 *   ⚠️ هذا الملف يعطي صاحبه التحكم بحساب واتساب: لا تفعّله إلا مع مستودع خاص (Private).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AUTH_DIR = process.env.WA_AUTH_DIR || path.join(ROOT, 'wa-auth');
const OUT = path.join(ROOT, 'Heba_DB', 'wa_auth.json');

const enabled = () => process.env.WA_AUTH_REPO_SYNC === '1';

function pack() {
    if (!fs.existsSync(AUTH_DIR)) return false;
    const files = {};
    for (const f of fs.readdirSync(AUTH_DIR)) {
        const p = path.join(AUTH_DIR, f);
        if (fs.statSync(p).isFile()) files[f] = fs.readFileSync(p).toString('base64');
    }
    if (!files['creds.json']) return false;
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const tmp = OUT + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), files }));
    fs.renameSync(tmp, OUT);
    return true;
}

/** عند البدء: إن لم توجد جلسة محلية وكان الملف المحفوظ موجودًا (نزّله cloudSync) نفكّه */
function restore() {
    if (!fs.existsSync(OUT) || fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) return false;
    const d = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    if (!d || !d.files || !d.files['creds.json']) return false;
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    for (const [name, b64] of Object.entries(d.files)) fs.writeFileSync(path.join(AUTH_DIR, path.basename(name)), Buffer.from(b64, 'base64'));
    return true;
}

/** يمسح الجلسة المحلية (والنسخة المحفوظة) — يُستعمل عند تسجيل الخروج من واتساب ليُطلب كود ربط جديد */
function wipe() {
    try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (e) { /* تجاهل */ }
    try { fs.rmSync(OUT, { force: true }); } catch (e) { /* تجاهل */ }
}

let timer = null;
function schedulePack() {
    if (!enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { try { pack(); } catch (e) { /* تجاهل */ } }, 8000);
    if (timer.unref) timer.unref();
}
function flushNow() { if (!enabled()) return; try { pack(); } catch (e) { /* تجاهل */ } }

module.exports = { AUTH_DIR, pack, restore, wipe, schedulePack, flushNow, enabled };
