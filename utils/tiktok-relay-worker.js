/**
 * وسيط تيك توك على Cloudflare Workers (مجاني) — يطلب من tikwm من شبكة Cloudflare بدل سيرفر البوت المحجوب.
 * المسارات (كلها تتطلب ?key=... إن عيّنت متغير KEY):
 *   /search?q=كلمة&cursor=0   ← بحث فيديوهات
 *   /resolve?url=رابط_تيك_توك  ← يعيد بيانات الفيديو (رابط التشغيل play)
 *   /dl?u=رابط_الفيديو_المباشر  ← يمرّر ملف الفيديو (للمضيفات المسموحة فقط)
 * ضع في Variables: KEY = كلمة سر طويلة من اختيارك.
 */
const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36';
const ALLOWED = /(^|\.)(tikwm\.com|tiktokcdn[a-z-]*\.com|tiktokv\.com|byteoversea\.com|ibytedtos\.com)$/i;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function tikwm(path, params) {
    const r = await fetch(`https://www.tikwm.com${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Cookie: 'current_language=en', 'User-Agent': UA },
        body: new URLSearchParams(params).toString()
    });
    return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

export default {
    async fetch(req, env) {
        const u = new URL(req.url);
        if (env.KEY && u.searchParams.get('key') !== env.KEY) return json({ code: -1, msg: 'forbidden' }, 403);

        if (u.pathname === '/search') {
            const q = (u.searchParams.get('q') || '').slice(0, 100);
            if (!q) return json({ code: -1, msg: 'missing q' }, 400);
            return tikwm('/api/feed/search', { keywords: q, count: '10', cursor: u.searchParams.get('cursor') || '0', HD: '1' });
        }
        if (u.pathname === '/resolve') {
            const target = u.searchParams.get('url') || '';
            if (!/^https?:\/\/([\w-]+\.)*tiktok\.com\//i.test(target)) return json({ code: -1, msg: 'bad url' }, 400);
            return tikwm('/api/', { url: target, hd: '1' });
        }
        if (u.pathname === '/dl') {
            let target;
            try { target = new URL(u.searchParams.get('u') || ''); } catch (e) { return json({ code: -1, msg: 'bad u' }, 400); }
            if (target.protocol !== 'https:' || !ALLOWED.test(target.hostname)) return json({ code: -1, msg: 'host not allowed' }, 400);
            const r = await fetch(target.toString(), { headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/' }, redirect: 'follow' });
            return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') || 'video/mp4' } });
        }
        return json({ code: -1, msg: 'not found' }, 404);
    }
};
