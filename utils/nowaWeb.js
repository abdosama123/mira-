/**
 * 🌐 واجهة أمر «نوة» على الويب — صفحة /nowa على رابط البوت نفسه.
 * ترفع ملفًا أو zip أو تلصق كودًا، فيُختبر بنفس محرك أمر نوة (فحص ← تشغيل ← تصحيح بـ Groq ← خلاصة)،
 * ثم تستطيع سؤال البوت عن الملف والاختبار والتصحيح.
 *
 * التفعيل: ضع NOWA_WEB_PASSWORD (8 أحرف فأكثر) في الاستضافة، أو يُستخدم PANEL_PASSWORD إن وُجد. بدونه تبقى الواجهة معطّلة.
 * لا تخزين دائم: الملفات تُكتب في مجلد مؤقت أثناء الاختبار ثم يُحذف، ولا يُحفظ شيء على القرص؛ ملخص الجلسة (نص) يبقى في الذاكرة
 * فقط لتجيب عن أسئلتك (NOWA_SESSION_MIN دقيقة، الافتراضي 180) ويضيع عند إعادة تشغيل البوت.
 * أين يُشغَّل الكود؟ يحدده أمر نوة (مشغّل خارجي ← Docker ← NOWA_LOCAL=1 على جهاز البوت ← فحص ثابت). راجع تحذيرات نوة.js.
 *
 * المسارات:  GET /nowa (الصفحة)  •  POST /nowa/api/test  •  GET /nowa/api/jobs/:id  •  POST /nowa/api/ask
 * وتُربط في utils/keepalive.js.
 */
const crypto = require('crypto');

const PASSWORD = String(process.env.NOWA_WEB_PASSWORD || process.env.PANEL_PASSWORD || '');
const ENABLED = PASSWORD.length >= 8;
if (!ENABLED) console.log('nowaWeb: واجهة /nowa معطّلة (ضع NOWA_WEB_PASSWORD بـ8 أحرف فأكثر لتفعيلها)');

const MAX_BODY = 20 * 1048576;

const PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>نوة — اختبار الأكواد</title>
<style>
:root{--bg:#f6f7f9;--fg:#15171a;--card:#fff;--bd:#d9dde3;--mut:#5b6470;--acc:#2563eb;--ok:#15803d;--bad:#b91c1c;--warn:#a16207;--code:#eef0f3}
@media(prefers-color-scheme:dark){:root{--bg:#0f1115;--fg:#e8eaee;--card:#171a20;--bd:#2a2f38;--mut:#9aa3af;--acc:#60a5fa;--ok:#4ade80;--bad:#f87171;--warn:#fbbf24;--code:#0b0d11}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;line-height:1.6}
main{max-width:720px;margin:0 auto;padding:16px}h1{font-size:1.4rem;margin:8px 0}p.n{color:var(--mut);margin:0 0 14px;font-size:.92rem}
.card{background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:14px;margin-bottom:14px}
label{display:block;font-weight:600;margin:10px 0 4px;font-size:.92rem}
input[type=password],input[type=file],input[type=text],select,textarea{width:100%;padding:10px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--fg);font:inherit}
textarea{min-height:130px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88rem;direction:ltr;text-align:left}
.row{display:flex;gap:10px;align-items:center;margin-top:10px}.row input{width:auto}
button{width:100%;margin-top:14px;padding:12px;border:0;border-radius:10px;background:var(--acc);color:#fff;font:inherit;font-weight:700;cursor:pointer}
button.sm{width:auto;padding:8px 14px;margin:6px 0 0}button:disabled{opacity:.55;cursor:default}
.st{font-weight:700;margin:12px 0 4px}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
pre{background:var(--code);border:1px solid var(--bd);border-radius:8px;padding:10px;overflow:auto;max-height:300px;direction:ltr;text-align:left;font-size:.82rem;white-space:pre-wrap;word-break:break-word;margin:6px 0 10px}
h3{font-size:.95rem;margin:10px 0 0}.meta{color:var(--mut);font-size:.88rem;margin:2px 0}
.ans{background:var(--code);border:1px solid var(--bd);border-radius:8px;padding:10px;margin-top:10px;white-space:pre-wrap}
a.dl{display:inline-block;margin:4px 0 0 8px;color:var(--acc)}
</style></head><body><main>
<h1>🧪 نوة — اختبار الأكواد</h1>
<p class="n">ارفع ملفًا أو zip أو ألصق كودًا، فيُفحص ويُشغَّل ويُصحَّح إن لزم، ثم تسأل البوت عن أي شيء فيه. الملفات تُحذف بعد الاختبار ولا تُحفظ.</p>
<div class="card">
<label for="tk">كلمة السر</label><input id="tk" type="password" autocomplete="current-password">
<label for="fl">ملف أو zip</label><input id="fl" type="file">
<label for="cd">أو الصق الكود هنا</label><textarea id="cd" spellcheck="false" placeholder="console.log('hello')"></textarea>
<label for="lg">اللغة</label><select id="lg"><option value="">تلقائي</option><option value="js">Node.js</option><option value="py">Python</option><option value="sh">sh</option></select>
<button id="go">اختبر</button>
</div>
<div class="card" id="out" hidden></div>
<div class="card" id="qa" hidden>
<label for="q">اسأل عن الملف أو الاختبار أو التصحيح</label><input id="q" type="text" placeholder="مثال: لماذا فشلت المحاولة الأولى؟">
<button class="sm" id="ask">اسأل</button><div id="ans"></div>
</div>
<script>
var $=function(i){return document.getElementById(i)},sid=null;
$('tk').value=sessionStorage.getItem('nowa_tk')||'';
function esc(t){var d=document.createElement('div');d.textContent=t==null?'':String(t);return d.innerHTML}
function b64(buf){var s='',a=new Uint8Array(buf);for(var i=0;i<a.length;i+=32768)s+=String.fromCharCode.apply(null,a.subarray(i,i+32768));return btoa(s)}
function api(path,body){var o={headers:{'Authorization':'Bearer '+$('tk').value.trim(),'Content-Type':'application/json'}};if(body){o.method='POST';o.body=JSON.stringify(body)}return fetch(path,o)}
function sleep(ms){return new Promise(function(r){setTimeout(r,ms)})}
function show(h){var o=$('out');o.hidden=false;o.innerHTML=h}
function block(t,x){return x?'<h3>'+t+'</h3><pre>'+esc(x)+'</pre>':''}
function cls(s){return s==='ok'||s==='running'?'ok':(s==='fail'||s==='syntax'?'bad':'warn')}
function render(r){
  var h='<p class="meta">'+esc(r.name)+' • '+esc(r.lang||'—')+(r.entry?' • '+esc(r.entry):'')+' • '+r.files+' ملف</p><p class="meta">'+esc(r.modeName)+(r.mode==='local'?(r.netCut?' • بلا إنترنت':' • ⚠️ الإنترنت مفتوح'):'')+'</p>';
  if(r.note)h+='<p class="meta warn">'+esc(r.note)+'</p>';
  r.history.forEach(function(x){
    h+='<p class="st '+cls(x.status)+'">'+(r.history.length>1?x.n+') ':'')+esc(x.label)+(x.rc!==null&&x.status==='fail'?' (رمز '+x.rc+')':'')+'</p>'+block('تثبيت الحزم',x.install)+block('فحص الصياغة',x.check)+block('مخرجات التشغيل',x.run);
    if(x.explain)h+='<p class="meta">🔧 '+esc(x.explain)+'</p>';
  });
  if(r.summary)h+='<h3>💬 الخلاصة</h3><div class="ans">'+esc(r.summary)+'</div>';
  if(r.changed&&r.changed.length){h+='<h3>📎 الملفات المصحّحة</h3><div id="dl"></div>'}
  h+='<p class="meta">🗑️ حُذفت الملفات المؤقتة بعد الاختبار.</p>';
  show(h);
  if(r.changed&&r.changed.length){var d=$('dl');r.changed.forEach(function(f){var a=document.createElement('a');a.className='dl';a.textContent=f.path;a.download=f.path.split('/').pop();a.href=URL.createObjectURL(new Blob([f.content],{type:'text/plain'}));d.appendChild(a)})}
  sid=r.sid;$('qa').hidden=!r.canAsk;$('ans').innerHTML='';
}
$('go').onclick=async function(){
  var btn=$('go'),f=$('fl').files[0],code=$('cd').value;
  if(!$('tk').value.trim()){show('<p class="st bad">اكتب كلمة السر</p>');return}
  if(!f&&!code.trim()){show('<p class="st bad">اختر ملفًا أو الصق كودًا</p>');return}
  sessionStorage.setItem('nowa_tk',$('tk').value.trim());$('qa').hidden=true;
  btn.disabled=true;show('<p class="st">⏳ جارٍ الاختبار... قد يستغرق دقائق</p>');
  try{
    var body={lang:$('lg').value};
    if(f){if(f.size>14*1048576)throw new Error('الملف أكبر من 14MB');body.name=f.name;body.b64=b64(await f.arrayBuffer())}else body.code=code;
    var r=await api('/nowa/api/test',body),j=await r.json().catch(function(){return{}});
    if(r.status===401)throw new Error('كلمة السر غير صحيحة');
    if(r.status===429)throw new Error(j.error==='locked'?'محاولات خاطئة كثيرة، انتظر 10 دقائق':'البوت يختبر ملفًا آخر الآن، حاول بعد قليل');
    if(r.status!==202)throw new Error(j.error||('خطأ '+r.status));
    var t0=Date.now();
    while(Date.now()-t0<900000){
      await sleep(2500);
      var rr=await api('/nowa/api/jobs/'+j.id);if(!rr.ok)continue;
      var jj=await rr.json();
      if(jj.state==='done'){if(jj.error)throw new Error(jj.error);render(jj.result);btn.disabled=false;return}
    }
    throw new Error('انتهى وقت انتظار النتيجة');
  }catch(e){show('<p class="st bad">'+esc(e.message||e)+'</p>')}
  btn.disabled=false;
};
$('ask').onclick=async function(){
  var q=$('q').value.trim();if(!q||!sid)return;
  var b=$('ask');b.disabled=true;$('ans').innerHTML='<p class="meta">⏳ ...</p>';
  try{var r=await api('/nowa/api/ask',{sid:sid,q:q}),j=await r.json().catch(function(){return{}});
    $('ans').innerHTML=r.ok?'<div class="ans">'+esc(j.answer)+'</div>':'<p class="st bad">'+esc(j.error||('خطأ '+r.status))+'</p>';
    if(r.ok)$('q').value='';
  }catch(e){$('ans').innerHTML='<p class="st bad">'+esc(e.message||e)+'</p>'}
  b.disabled=false;
};
</script></main></body></html>`;

/* ───── أدوات ───── */
const send = (res, code, obj) => {
    const b = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b), 'Cache-Control': 'no-store' });
    res.end(b);
};
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

/* قفل بعد 10 محاولات كلمة سر خاطئة لكل عنوان كل 10 دقائق */
const fails = new Map();
function authed(req) {
    const ip = ipOf(req), now = Date.now(), f = fails.get(ip);
    const recent = f && now - f.t < 10 * 60 * 1000 ? f.n : 0;
    if (recent >= 10) return 'locked';
    const m = String(req.headers.authorization || '').match(/^Bearer (.+)$/);
    const a = Buffer.from(m ? m[1] : ''), b = Buffer.from(PASSWORD);
    const ok = !!m && a.length === b.length && crypto.timingSafeEqual(a, b);
    if (ok) fails.delete(ip); else fails.set(ip, { n: recent + 1, t: now });
    return ok;
}
function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = []; let n = 0;
        req.on('data', c => { n += c.length; if (n > MAX_BODY) { reject(new Error('big')); req.destroy(); return; } chunks.push(c); });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

/* المهام: تُنفَّذ في الخلفية ويستعلم عنها المتصفح (يتجنب مهلة الاتصال الطويل على Render) */
const jobs = new Map();
function startJob(body) {
    const engine = global.nowaEngine;
    if (!engine) return { code: 503, obj: { error: 'أمر نوة غير محمّل في البوت' } };
    if (engine.isBusy()) return { code: 429, obj: { error: 'busy' } };
    const job = { id: crypto.randomBytes(8).toString('hex'), created: Date.now(), state: 'running', result: null, error: '' };
    jobs.set(job.id, job);
    engine.webTest(body)
        .then(r => { if (r.code === 200) job.result = r.obj; else job.error = (r.obj && r.obj.error) || 'فشل الاختبار'; })
        .catch(e => { job.error = String(e && e.message || e).slice(0, 200); })
        .finally(() => { job.state = 'done'; setTimeout(() => jobs.delete(job.id), 10 * 60 * 1000).unref(); });
    return { code: 202, obj: { id: job.id } };
}

/** يعيد true إن عالج الطلب */
function handle(req, res) {
    const p = String(req.url || '').split('?')[0].replace(/\/+$/, '') || '/';
    if (p !== '/nowa' && !p.startsWith('/nowa/')) return false;
    if (!ENABLED) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('واجهة نوة معطّلة'); return true; }

    if (req.method === 'GET' && p === '/nowa') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
        res.end(PAGE);
        return true;
    }
    (async () => {
        try {
            const a = authed(req);
            if (a === 'locked') return send(res, 429, { error: 'locked' });
            if (!a) return send(res, 401, { error: 'unauthorized' });

            if (req.method === 'POST' && p === '/nowa/api/test') {
                let body;
                try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'طلب غير صالح' }); }
                const r = startJob(body || {});
                return send(res, r.code, r.obj);
            }
            const m = p.match(/^\/nowa\/api\/jobs\/([a-f0-9]{16})$/);
            if (req.method === 'GET' && m) {
                const j = jobs.get(m[1]);
                if (!j) return send(res, 404, { error: 'not found' });
                return send(res, 200, { state: j.state, result: j.result, error: j.error });
            }
            if (req.method === 'POST' && p === '/nowa/api/ask') {
                let body;
                try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'طلب غير صالح' }); }
                const engine = global.nowaEngine;
                if (!engine) return send(res, 503, { error: 'أمر نوة غير محمّل' });
                const r = await engine.webAsk(body && body.sid, body && body.q);
                return send(res, r.code, r.obj);
            }
            send(res, 404, { error: 'not found' });
        } catch (e) {
            try { send(res, 500, { error: 'server' }); } catch (e2) { /* انقطع الاتصال */ }
        }
    })();
    return true;
}

module.exports = { handle, enabled: ENABLED };
