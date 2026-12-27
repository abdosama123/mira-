/**
 * ◈ ───『 طبقة واتساب (Baileys) 』─── ◈
 * تربط البوت بواتساب (خاص + مجموعات) وتعرض كائن api بنفس شكل الذي كانت تستعمله الأوامر:
 *   sendMessage / unsendMessage / setMessageReaction / getUserInfo / getThreadInfo / getThreadList
 *   removeUserFromGroup / addUserToGroup / changeAdminStatus / setTitle / changeGroupImage ...
 * وتحوّل رسائل واتساب إلى event بنفس الشكل: { type, senderID, threadID, messageID, body, mentions, messageReply, attachments, isGroup }
 *
 * الربط: ضع رقمك في WA_PHONE (مثال 249912345678 بدون + ولا أصفار) فيظهر في السجل «كود الربط» تكتبه في
 *        واتساب ← الأجهزة المرتبطة ← ربط برقم الهاتف. بدون WA_PHONE يظهر QR في السجل.
 * الجلسة تُحفظ في مجلد wa-auth (أو WA_AUTH_DIR). راجع utils/waAuth.js لبقائها بعد إعادة النشر.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('./log');
const waAuth = require('./waAuth');

const AUTH_DIR = waAuth.AUTH_DIR;
const ALLOW_SELF = process.env.WA_ALLOW_SELF !== '0';   // رسائلك أنت من نفس الرقم المربوط تُعدّ أوامر (إن بدأت بالبادئة)
const MAX_TEXT = 4000;
const PORT = () => Number(process.env.PORT) || 3000;
// رقم البوت للربط بكود: أرقام فقط، بلا + ولا 00 في البداية (مثال 249912345678)
const phoneEnv = () => String(process.env.WA_PHONE || (global.config && global.config.WA_PHONE) || '').replace(/\D/g, '').replace(/^0+/, '');

let B = null;            // وحدة Baileys
let sock = null;
let botId = '';
let botJid = '';
let botLidUser = '';

const store = new Map();       // messageID ← رسالة كاملة (للاقتباس والحذف والتفاعل)
const sentIds = new Set();     // رسائل أرسلها البوت نفسه (لا نعالجها كأوامر)
const jidById = new Map();     // معرّف المستخدم ← JID الأصلي (للإرسال والمنشن)
const nameById = new Map();    // معرّف المستخدم ← الاسم الظاهر (pushName)
const lidToPn = new Map();     // معرّف LID ← رقم الهاتف
const metaCache = new Map();   // JID المجموعة ← { at, meta }
const thumbCache = new Map();  // معرّف المستخدم ← { at, url }
const mediaMap = new Map();    // معرّف الوسائط ← مرفق

const sleep = ms => new Promise(r => setTimeout(r, ms));
const userOf = jid => String(jid || '').split('@')[0].split(':')[0];
const isGroupJid = jid => String(jid || '').endsWith('@g.us');
const remember = (map, k, v, max) => { map.set(k, v); if (map.size > max) map.delete(map.keys().next().value); };
const rememberId = id => { sentIds.add(id); if (sentIds.size > 3000) sentIds.delete(sentIds.values().next().value); };

function silentLogger() {
    const l = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return l; } };
    return l;
}

async function loadBaileys() {
    if (B) return B;
    const mod = await import('@whiskeysockets/baileys');
    const d = mod.default;
    const pick = k => (mod[k] !== undefined ? mod[k] : (d && d[k]));
    B = {
        make: typeof d === 'function' ? d : (pick('makeWASocket') || (d && d.default)),
        useMultiFileAuthState: pick('useMultiFileAuthState'),
        DisconnectReason: pick('DisconnectReason') || { loggedOut: 401, connectionReplaced: 440, restartRequired: 515 },
        fetchLatestBaileysVersion: pick('fetchLatestBaileysVersion'),
        fetchLatestWaWebVersion: pick('fetchLatestWaWebVersion'),
        downloadMediaMessage: pick('downloadMediaMessage'),
        Browsers: pick('Browsers'),
        getAggregateVotesInPollMessage: pick('getAggregateVotesInPollMessage')
    };
    if (typeof B.make !== 'function' || typeof B.useMultiFileAuthState !== 'function') throw new Error('تعذّر تحميل مكتبة Baileys. نفّذ: npm install');
    return B;
}


/* ═══════════ نسخة واتساب ويب (حل خطأ 405) ═══════════
 * واتساب يرفض النسخة المضمنة في Baileys (405). نجلب النسخة الحالية مباشرة من web.whatsapp.com/sw.js،
 * وإن فشل نجرّب fetchLatestWaWebVersion، وإن فشل نستعمل آخر نسخة معروفة. */
const FALLBACK_WA_VERSION = [2, 3000, 1052579624];
const cmpVer = (a, b) => { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] - b[i]; } return 0; };
async function getWaVersion() {
    try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 15000);
        const res = await fetch('https://web.whatsapp.com/sw.js', {
            signal: ctl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }
        });
        clearTimeout(t);
        const txt = await res.text();
        const m = txt.match(/client_revision\\?"?\s*[:=]\s*(\d+)/);
        if (m) { const v = [2, 3000, Number(m[1])]; log('نسخة واتساب من sw.js: ' + v.join('.'), 'warn'); return v; }
        log('لم أجد client_revision في sw.js (حالة ' + res.status + ')', 'warn');
    } catch (e) { log('فشل جلب sw.js: ' + (e && e.message || e), 'warn'); }
    try {
        if (B.fetchLatestWaWebVersion) {
            const r = await B.fetchLatestWaWebVersion({});
            if (r && r.version && r.isLatest !== false) { log('نسخة واتساب من Baileys: ' + r.version.join('.'), 'warn'); return r.version; }
            log('fetchLatestWaWebVersion فشل: ' + (r && r.error && (r.error.message || r.error) || 'غير معروف'), 'warn');
        }
    } catch (e) { log('فشل fetchLatestWaWebVersion: ' + (e && e.message || e), 'warn'); }
    log('أستعمل آخر نسخة معروفة: ' + FALLBACK_WA_VERSION.join('.'), 'warn');
    return FALLBACK_WA_VERSION;
}

/* ═══════════ المعرّفات ═══════════ */
const toJid = id => {
    const s = String(id || '');
    if (s.includes('@')) return s;
    return jidById.get(s) || `${s}@s.whatsapp.net`;
};

/** يحوّل JID إلى معرّف المستخدم (رقم الهاتف إن أمكن، وإلا LID) ويحفظ الـ JID الأصلي للإرسال */
async function resolveId(jid) {
    if (!jid) return '';
    jid = String(jid);
    const u = userOf(jid);
    if (botId && (u === botId || (botLidUser && u === botLidUser))) return botId;
    if (!/@lid$/.test(jid)) { jidById.set(u, jid.replace(/:\d+@/, '@')); return u; }
    let pn = lidToPn.get(u);
    if (!pn && sock) {
        try {
            const r = await sock.signalRepository.lidMapping.getPNForLID(jid);
            if (r) { pn = userOf(r); remember(lidToPn, u, pn, 5000); }
        } catch (e) { /* لا يوجد ربط */ }
    }
    const id = pn || u;
    jidById.set(id, jid);
    return id;
}

/* ═══════════ تحليل الرسائل الواردة ═══════════ */
function unwrap(m) {
    let c = m || {};
    for (let i = 0; i < 6; i++) {
        const inner = (c.ephemeralMessage && c.ephemeralMessage.message)
            || (c.viewOnceMessage && c.viewOnceMessage.message)
            || (c.viewOnceMessageV2 && c.viewOnceMessageV2.message)
            || (c.viewOnceMessageV2Extension && c.viewOnceMessageV2Extension.message)
            || (c.documentWithCaptionMessage && c.documentWithCaptionMessage.message)
            || (c.editedMessage && c.editedMessage.message);
        if (!inner) break;
        c = inner;
    }
    return c;
}

const MEDIA_KINDS = [['imageMessage', 'photo'], ['videoMessage', 'video'], ['audioMessage', 'audio'], ['stickerMessage', 'sticker'], ['documentMessage', 'file']];
const mediaKind = c => MEDIA_KINDS.find(([k]) => c && c[k]) || null;

function bodyOf(c) {
    if (!c) return '';
    return c.conversation
        || (c.extendedTextMessage && c.extendedTextMessage.text)
        || (c.imageMessage && c.imageMessage.caption)
        || (c.videoMessage && c.videoMessage.caption)
        || (c.documentMessage && c.documentMessage.caption)
        || (c.buttonsResponseMessage && c.buttonsResponseMessage.selectedDisplayText)
        || (c.listResponseMessage && c.listResponseMessage.title)
        || (c.templateButtonReplyMessage && c.templateButtonReplyMessage.selectedDisplayText)
        || (() => { try { const r = c.interactiveResponseMessage && c.interactiveResponseMessage.nativeFlowResponseMessage; return r ? String(JSON.parse(r.paramsJson).id || '') : ''; } catch (e) { return ''; } })()
        || '';
}

function contextOf(c) {
    if (!c) return null;
    for (const k of Object.keys(c)) {
        const v = c[k];
        if (v && typeof v === 'object' && v.contextInfo) return v.contextInfo;
    }
    return null;
}

async function download(fullMsg) {
    if (!sock || !B.downloadMediaMessage) throw new Error('الاتصال بواتساب غير جاهز');
    return B.downloadMediaMessage(fullMsg, 'buffer', {}, { logger: silentLogger(), reuploadRequest: sock.updateMediaMessage });
}

function attachmentsOf(fullMsg, c) {
    const mk = mediaKind(c);
    if (!mk) return [];
    const [k, type] = mk;
    const node = c[k] || {};
    const id = crypto.randomBytes(8).toString('hex');
    const att = {
        type, ID: id, mimetype: node.mimetype || '', filename: node.fileName || '',
        url: `http://127.0.0.1:${PORT()}/_wa_media/${id}`,          // يخدمه keepalive.js محليًا فقط
        getBuffer: () => download(fullMsg)
    };
    remember(mediaMap, id, att, 300);
    return [att];
}

/** يحوّل رسالة Baileys إلى event بشكل الأوامر. يرجع null للرسائل التي لا تهمنا. */
async function toEvent(m) {
    const key = m && m.key;
    if (!key || !m.message) return null;
    const chat = key.remoteJid;
    if (!chat || chat === 'status@broadcast' || /@(broadcast|newsletter)$/.test(chat)) return null;
    if (sentIds.has(key.id)) return null;

    const c = unwrap(m.message);
    const body = bodyOf(c);
    const ma = mediaKind(c);
    if (!body && !ma) return null;

    const isGroup = isGroupJid(chat);
    if (key.fromMe && !(ALLOW_SELF && body && body.startsWith((global.config && global.config.PREFIX) || '.'))) return null;

    let senderJid;
    if (key.fromMe) senderJid = botJid;
    else {
        const cands = (isGroup ? [key.participantPn, key.participantAlt, key.participant] : [key.remoteJidAlt, chat]).filter(Boolean);
        senderJid = cands.find(j => String(j).endsWith('@s.whatsapp.net')) || cands[0];
    }
    const senderID = await resolveId(senderJid);
    if (m.pushName && !key.fromMe) remember(nameById, senderID, m.pushName, 5000);
    remember(store, key.id, m, 800);

    const ctx = contextOf(c);
    const mentions = {};
    for (const j of (ctx && ctx.mentionedJid) || []) {
        const id = await resolveId(j);
        mentions[id] = nameById.get(id) || id;
    }

    const event = {
        type: 'message', senderID, threadID: chat, messageID: key.id, body: body || '', isGroup, mentions,
        attachments: attachmentsOf(m, c), timestamp: (Number(m.messageTimestamp) || Math.floor(Date.now() / 1000)) * 1000,
        participantIDs: [], _key: key
    };

    if (ctx && ctx.quotedMessage && ctx.stanzaId) {
        const qc = unwrap(ctx.quotedMessage);
        const qFull = { key: { remoteJid: chat, id: ctx.stanzaId, fromMe: false, participant: ctx.participant }, message: ctx.quotedMessage };
        event.type = 'message_reply';
        event.messageReply = {
            messageID: ctx.stanzaId, threadID: chat, body: bodyOf(qc),
            senderID: await resolveId(ctx.participant || (isGroup ? '' : chat)),
            attachments: attachmentsOf(qFull, qc), mentions: {}
        };
    }
    return event;
}

/* ═══════════ الإرسال ═══════════ */
function chunk(text) {
    const parts = [];
    let cur = '';
    for (const line of String(text).split('\n')) {
        let l = line;
        while (l.length > MAX_TEXT) {
            if (cur) { parts.push(cur); cur = ''; }
            parts.push(l.slice(0, MAX_TEXT));
            l = l.slice(MAX_TEXT);
        }
        if ((cur ? cur.length + 1 : 0) + l.length > MAX_TEXT) { parts.push(cur); cur = l; }
        else cur = cur ? cur + '\n' + l : l;
    }
    if (cur) parts.push(cur);
    return parts.length ? parts : [''];
}

async function readAll(s) {
    if (Buffer.isBuffer(s)) return s;
    if (typeof s === 'string') return fs.promises.readFile(s);
    const chunks = [];
    for await (const ch of s) chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    return Buffer.concat(chunks);
}

const EXT_KIND = { jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', mp4: 'video', mkv: 'video', mov: 'video', webm: 'video', mp3: 'audio', m4a: 'audio', ogg: 'audio', wav: 'audio', opus: 'audio' };
const EXT_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg; codecs=opus', wav: 'audio/wav', opus: 'audio/ogg; codecs=opus', pdf: 'application/pdf', apk: 'application/vnd.android.package-archive', zip: 'application/zip' };

/** يعرف نوع الملف من بدايته (وإلا من امتداد اسمه) */
function sniff(buf, name) {
    const ascii = buf.subarray(0, 16).toString('latin1');
    if (buf[0] === 0xFF && buf[1] === 0xD8) return { kind: 'image', mime: 'image/jpeg' };
    if (ascii.startsWith('\x89PNG')) return { kind: 'image', mime: 'image/png' };
    if (ascii.startsWith('GIF8')) return { kind: 'image', mime: 'image/gif' };
    if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
    if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav' };
    if (ascii.slice(4, 8) === 'ftyp') {
        const e0 = path.extname(String(name || '')).slice(1).toLowerCase();   // m4a من يوتيوب قد يحمل علامة dash فلا نعدّه فيديو
        return ascii.slice(8, 12) === 'M4A ' || e0 === 'm4a' || e0 === 'aac' ? { kind: 'audio', mime: 'audio/mp4' } : { kind: 'video', mime: 'video/mp4' };
    }
    if (ascii.startsWith('OggS')) return { kind: 'audio', mime: 'audio/ogg; codecs=opus' };
    if (ascii.startsWith('ID3') || (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0)) return { kind: 'audio', mime: 'audio/mpeg' };
    if (ascii.startsWith('%PDF')) return { kind: 'document', mime: 'application/pdf' };
    const ext = path.extname(String(name || '')).slice(1).toLowerCase();
    return { kind: EXT_KIND[ext] || 'document', mime: EXT_MIME[ext] || 'application/octet-stream' };
}

async function sendRaw(jid, content, opts) {
    if (!sock) throw new Error('البوت غير متصل بواتساب الآن');
    const r = await sock.sendMessage(jid, content, opts);
    if (r && r.key && r.key.id) { rememberId(r.key.id); remember(store, r.key.id, r, 800); }
    return r;
}

async function sendButtons(threadID, text, buttons, replyID) {
    if (!sock) throw new Error('البوت غير متصل بواتساب الآن');
    const jid = String(threadID).includes('@') ? String(threadID) : toJid(threadID);
    const mod = await import('@whiskeysockets/baileys');
    const src = mod.generateWAMessageFromContent ? mod : (mod.default || {});
    const { generateWAMessageFromContent, proto } = src;
    if (!generateWAMessageFromContent || !proto) throw new Error('هذه النسخة من Baileys لا تدعم الأزرار');
    const quoted = replyID && store.get(String(replyID));
    const msg = generateWAMessageFromContent(jid, {
        viewOnceMessage: { message: {
            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
            interactiveMessage: proto.Message.InteractiveMessage.create({
                body: { text: String(text).slice(0, 1000) },
                footer: { text: 'kira-bot' },
                header: { title: '', hasMediaAttachment: false },
                nativeFlowMessage: {
                    buttons: buttons.slice(0, 3).map(b => ({
                        name: 'quick_reply',
                        buttonParamsJson: JSON.stringify({ display_text: String(b.text).slice(0, 25), id: String(b.id) })
                    }))
                }
            })
        } }
    }, quoted ? { quoted } : {});
    await sock.relayMessage(jid, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }]
    });
    rememberId(msg.key.id);
    remember(store, msg.key.id, msg, 800);
    return { messageID: msg.key.id, threadID: jid, timestamp: Date.now() };
}

async function sendMessage(msg, threadID, replyID) {
    const jid = String(threadID).includes('@') ? String(threadID) : toJid(threadID);
    const opts = {};
    const q = replyID && store.get(String(replyID));
    if (q) opts.quoted = q;

    // استفتاء (يُستعمل كأزرار ضغط): { poll: { name, values: [...] } } — اختيار واحد
    if (msg && typeof msg === 'object' && msg.poll) {
        const p = msg.poll;
        const values = [...new Set((p.values || []).map(v => String(v).slice(0, 90)))].slice(0, 12);
        const r = await sendRaw(jid, { poll: { name: String(p.name || '🎮').slice(0, 250), values, selectableCount: 1 } }, {});
        return { messageID: r && r.key ? r.key.id : '', threadID: jid, timestamp: Date.now() };
    }

    let body = typeof msg === 'string' ? msg : String((msg && msg.body) || '');
    const mentionJids = [];
    if (msg && typeof msg === 'object' && Array.isArray(msg.mentions)) {
        for (const mn of msg.mentions) {
            if (!mn || !mn.id) continue;
            const mj = toJid(mn.id);
            mentionJids.push(mj);
            if (mn.tag && body.includes(mn.tag)) body = body.split(mn.tag).join('@' + userOf(mj));
        }
    }
    const mentionPart = mentionJids.length ? { mentions: mentionJids } : {};

    const atts = msg && typeof msg === 'object' && msg.attachment ? [].concat(msg.attachment) : [];
    let last = null;
    if (!atts.length) {
        for (const part of chunk(body)) { if (part !== '' || body === '') last = await sendRaw(jid, { text: part, ...mentionPart }, opts); }
    } else {
        let captionUsed = !body;
        for (const a of atts) {
            const name = a && a.path ? path.basename(String(a.path)) : '';
            // ملف كبير على القرص (مثل APK بمئات الميجابايت): لا نحمّله كله في الذاكرة، بل نمرّر مساره فتُرسله Baileys بالتدفق
            let big = null;
            if (a && typeof a.path === 'string' && !Buffer.isBuffer(a)) {
                try {
                    const st = fs.statSync(a.path);
                    if (st.isFile() && st.size > 20 * 1048576) {
                        const fd = fs.openSync(a.path, 'r'); const head = Buffer.alloc(16);
                        try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
                        const k = sniff(head, name);
                        if (k.kind === 'document') big = { content: { document: { url: a.path }, mimetype: k.mime, fileName: name || 'file' }, kind: k.kind };
                    }
                } catch (e) { big = null; }
            }
            if (big) {
                if (!captionUsed) { await sendRaw(jid, { text: body, ...mentionPart }, opts); captionUsed = true; }
                last = await sendRaw(jid, big.content, last ? {} : opts);
                if (a.destroy) try { a.destroy(); } catch (e) { /* تجاهل */ }
                continue;
            }
            const buf = await readAll(a);
            let info = sniff(buf, name);
            const ext0 = path.extname(name).slice(1).toLowerCase();
            if (msg && msg.asAudio && info.kind !== 'audio') info = { kind: 'audio', mime: ext0 === 'mp3' ? 'audio/mpeg' : /^(ogg|opus)$/.test(ext0) ? 'audio/ogg; codecs=opus' : 'audio/mp4' };   // يُرسل كملف صوتي لا فيديو
            if (msg && msg.asDocument) info = { kind: 'document', mime: EXT_MIME[ext0] || 'application/octet-stream' };
            if (msg && msg.asSticker) info = { kind: 'sticker', mime: 'image/webp' };
            let content;
            if (info.kind === 'image') content = { image: buf, mimetype: info.mime };
            else if (info.kind === 'video') content = { video: buf, mimetype: info.mime, ...(msg && msg.gif ? { gifPlayback: true } : {}) };   // msg.gif: يُعرض كـ GIF يعمل تلقائيًا
            else if (info.kind === 'audio') content = { audio: buf, mimetype: info.mime };
            else if (info.kind === 'sticker') content = { sticker: buf };
            else content = { document: buf, mimetype: info.mime, fileName: (msg && msg.fileName) || name || 'file' };
            if (!captionUsed && (info.kind === 'image' || info.kind === 'video')) { content.caption = body; Object.assign(content, mentionPart); captionUsed = true; }
            else if (!captionUsed) { await sendRaw(jid, { text: body, ...mentionPart }, opts); captionUsed = true; }
            last = await sendRaw(jid, content, last ? {} : opts);
        }
    }
    return { messageID: last && last.key ? last.key.id : '', threadID: jid, timestamp: Date.now() };
}

/* ═══════════ المجموعات والمستخدمون ═══════════ */
async function groupMeta(jid) {
    const hit = metaCache.get(jid);
    if (hit && Date.now() - hit.at < 45000) return hit.meta;
    const meta = await sock.groupMetadata(jid);
    remember(metaCache, jid, { at: Date.now(), meta }, 200);
    return meta;
}

async function participantId(p) {
    const pn = p.phoneNumber || (String(p.id || '').endsWith('@s.whatsapp.net') ? p.id : null) || p.jid;
    if (pn && String(pn).endsWith('@s.whatsapp.net')) { const id = userOf(pn); jidById.set(id, p.id || pn); if (/@lid$/.test(p.id || '')) remember(lidToPn, userOf(p.id), id, 5000); return id; }
    return resolveId(p.id);
}

async function getThreadInfo(threadID) {
    const jid = String(threadID);
    if (!isGroupJid(jid)) {
        const id = userOf(jid);
        return { threadID: jid, threadName: nameById.get(id) || id, isGroup: false, participantIDs: [id, botId], adminIDs: [], nicknames: {}, imageSrc: null, approvalMode: false };
    }
    const meta = await groupMeta(jid);
    const ids = [], admins = [];
    for (const p of meta.participants || []) {
        const id = await participantId(p);
        ids.push(id);
        if (p.admin === 'admin' || p.admin === 'superadmin') admins.push({ id });
    }
    return {
        threadID: jid, threadName: meta.subject || '', isGroup: true, participantIDs: ids, adminIDs: admins,
        nicknames: {}, imageSrc: null, approvalMode: !!meta.joinApprovalMode, description: meta.desc || '', owner: meta.owner ? userOf(meta.owner) : ''
    };
}

async function getThreadList(limit, ts, tags) {
    if (ts || (Array.isArray(tags) && tags.includes('ARCHIVED'))) return [];   // قائمة واحدة تكفي (لا أرشيف ولا صفحات في واتساب)
    const all = await sock.groupFetchAllParticipating();
    return Object.values(all || {}).map(g => ({
        threadID: g.id, name: g.subject || '', threadName: g.subject || '', isGroup: true, isSubscribed: true, folder: 'INBOX',
        participants: (g.participants || []).map(p => ({ userID: userOf(p.phoneNumber || p.id) })),
        participantIDs: (g.participants || []).map(p => userOf(p.phoneNumber || p.id)),
        snippet: '', timestamp: String(Date.now())
    }));
}

async function thumbOf(id) {
    const hit = thumbCache.get(id);
    if (hit && Date.now() - hit.at < (hit.url ? 6 : 0.17) * 3600 * 1000) return hit.url;
    let url = null;
    try { url = await Promise.race([sock.profilePictureUrl(toJid(id), 'image'), sleep(5000).then(() => null)]) || null; } catch (e) { url = null; }
    remember(thumbCache, id, { at: Date.now(), url }, 500);
    return url;
}

async function getUserInfo(ids) {
    const list = [].concat(ids).map(String);
    const out = {};
    for (const id of list) {
        const name = nameById.get(id) || '';
        out[id] = { name, firstName: name, vanity: '', thumbSrc: list.length <= 3 ? await thumbOf(id) : null, profileUrl: `https://wa.me/${id}`, gender: 0, type: 'user', isFriend: false };
    }
    return out;
}

async function groupAction(userIDs, threadID, action) {
    const jids = [].concat(userIDs).map(toJid);
    const res = await sock.groupParticipantsUpdate(String(threadID), jids, action);
    metaCache.delete(String(threadID));
    const bad = (res || []).find(r => r && r.status && String(r.status) !== '200');
    if (bad) throw new Error(bad.status === '403' ? 'خصوصية الشخص تمنع إضافته (أرسل له رابط المجموعة)' : `تعذّر التنفيذ (${bad.status})`);
    return {};
}

async function removeUserFromGroup(userID, threadID) {
    if (String(userID) === botId) { await sock.groupLeave(String(threadID)); return {}; }
    return groupAction(userID, threadID, 'remove');
}
const addUserToGroup = (userID, threadID) => groupAction(userID, threadID, 'add');
const changeAdminStatus = (threadID, adminID, flag) => groupAction(adminID, threadID, flag ? 'promote' : 'demote');
async function setTitle(title, threadID) { await sock.groupUpdateSubject(String(threadID), String(title)); metaCache.delete(String(threadID)); return {}; }
async function changeGroupImage(stream, threadID) { await sock.updateProfilePicture(String(threadID), await readAll(stream)); return {}; }

async function unsendMessage(messageID) {
    const m = store.get(String(messageID));
    if (!m) throw new Error('الرسالة غير موجودة في الذاكرة');
    await sock.sendMessage(m.key.remoteJid, { delete: m.key });
    return {};
}

async function setMessageReaction(emoji, messageID) {
    const m = store.get(String(messageID));
    if (!m) throw new Error('الرسالة غير موجودة في الذاكرة');
    await sock.sendMessage(m.key.remoteJid, { react: { text: String(emoji || ''), key: m.key } });
    return {};
}

/** يجعل الدالة تقبل callback أخيرًا (على طريقة fca) أو ترجع Promise */
function cbify(fn) {
    return function (...args) {
        let idx = -1;
        for (let i = args.length - 1; i >= 0; i--) if (typeof args[i] === 'function') { idx = i; break; }
        const cb = idx >= 0 ? args.splice(idx, 1)[0] : null;
        const p = Promise.resolve().then(() => fn(...args));
        if (!cb) return p;
        p.then(r => cb(null, r), e => cb(e instanceof Error ? e : new Error(String(e))));
        return undefined;
    };
}

function createApi() {
    return {
        setOptions() {},
        getAppState: () => [],
        getCurrentUserID: () => botId,
        sendMessage: cbify(sendMessage),
        sendButtons: cbify(sendButtons),
        unsendMessage: cbify(unsendMessage),
        setMessageReaction: cbify(setMessageReaction),
        getUserInfo: cbify(getUserInfo),
        getThreadInfo: cbify(getThreadInfo),
        getThreadList: cbify(getThreadList),
        removeUserFromGroup: cbify(removeUserFromGroup),
        addUserToGroup: cbify(addUserToGroup),
        changeAdminStatus: cbify(changeAdminStatus),
        setTitle: cbify(setTitle),
        changeGroupImage: cbify(changeGroupImage),
        changeNickname: cbify(async () => ({})),                         // واتساب لا يدعم الكنيات
        getThreadPictures: cbify(async () => { throw new Error('غير مدعوم في واتساب'); }),
        getThreadHistory: cbify(async () => []),
        deleteThread: cbify(async threadID => { if (isGroupJid(threadID)) await sock.groupLeave(String(threadID)); return {}; }),
        markAsRead: cbify(async threadID => { const last = [...store.values()].reverse().find(m => m.key.remoteJid === String(threadID) && !m.key.fromMe); if (last) await sock.readMessages([last.key]); return {}; }),
        sendTypingIndicator: cbify(async threadID => { await sock.sendPresenceUpdate('composing', String(threadID)); return {}; })
    };
}

/* ═══════════ الاتصال ═══════════ */
function printQR(qr) {
    try { require('qrcode-terminal').generate(qr, { small: true }); }
    catch (e) { log('رمز QR (انسخه وحوّله إلى صورة): ' + qr, 'warn'); }
}

let started = false;
async function start({ onMessage, onEvent, onPollVote }) {
    if (started) throw new Error('البوت يعمل بالفعل');
    started = true;
    await loadBaileys();
    const api = createApi();
    let delay = 3000;

    async function open() {
        try { waAuth.restore(); } catch (e) { log('تعذّر استرجاع جلسة واتساب المحفوظة: ' + e.message, 'warn'); }
        fs.mkdirSync(AUTH_DIR, { recursive: true });
        const { state, saveCreds } = await B.useMultiFileAuthState(AUTH_DIR);
        let version;
        version = await getWaVersion();
        try { log('نسخة Baileys: ' + require('./../node_modules/@whiskeysockets/baileys/package.json').version, 'warn'); } catch (e) { /* تجاهل */ }

        log.loader('جارٍ تسجيل الدخول إلى واتساب...');
        const s = B.make({
            ...(version ? { version } : {}),
            auth: state, logger: silentLogger(),
            browser: B.Browsers && B.Browsers.ubuntu ? B.Browsers.ubuntu('Chrome') : ['Kira Bot', 'Chrome', '1.0'],
            markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
            getMessage: async key => { const m = store.get(key.id); return m ? m.message : undefined; }
        });
        sock = s;
        let codeAsked = false;

        s.ev.on('creds.update', () => { Promise.resolve(saveCreds()).catch(() => {}); waAuth.schedulePack(); });

        s.ev.on('connection.update', async u => {
            if (s !== sock) return;
            const { connection, lastDisconnect, qr } = u;
            if (qr && !s.authState.creds.registered) {
                const phone = phoneEnv();
                if (phone && !codeAsked) {
                    codeAsked = true;
                    if (phone.length < 10 || phone.length > 15) log(`WA_PHONE يبدو غير صحيح (${phone}). الصيغة الصحيحة: رمز الدولة + الرقم بلا + ولا أصفار، مثال 249912345678`, 'warn');
                    try {
                        await sleep(1500);   // نترك الاتصال يستقر قبل طلب الكود
                        const code = await s.requestPairingCode(phone);
                        log(`كود الربط للرقم ${phone}: ${String(code).replace(/(.{4})(.+)/, '$1-$2')}  ← واتساب > الأجهزة المرتبطة > ربط جهاز > الربط برقم الهاتف بدلًا من ذلك (الكود صالح دقيقتين تقريبًا)`, 'warn');
                    }
                    catch (e) { codeAsked = false; log('تعذّر طلب كود الربط: ' + (e && e.message || e), 'error'); }
                } else if (!phone) {
                    log('WA_PHONE غير مضبوط، لذلك يظهر QR بدل كود الربط. ضع رقمك في متغير البيئة WA_PHONE (مثال 249912345678) ثم أعد التشغيل. أو امسح الـ QR:', 'warn');
                    printQR(qr);
                }
            }
            if (connection === 'open') {
                delay = 3000;
                botJid = String(s.user.id).replace(/:\d+@/, '@');
                botId = userOf(s.user.id);
                botLidUser = s.user.lid ? userOf(s.user.lid) : '';
                global.client.api = api;
                global.client.connectedAt = Date.now();
                global.client.logins = (global.client.logins || 0) + 1;
                log.loader(`تم تسجيل الدخول: ${botId} — بانتظار الرسائل...`);
                try { waAuth.flushNow(); } catch (e) { /* تجاهل */ }
            }
            if (connection === 'close') {
                const err = lastDisconnect && lastDisconnect.error;
                const code = err && err.output && err.output.statusCode;
                const DR = B.DisconnectReason;
                log(`انقطع الاتصال: ${(err && err.message) || 'غير معروف'} (${code || '-'})`, 'warn');
                if (code === DR.loggedOut) {
                    log('تم تسجيل الخروج من واتساب (أُزيل الجهاز المرتبط أو رُفضت الجلسة). سأمسح الجلسة القديمة وأطلب ربطًا جديدًا...', 'error');
                    try { waAuth.wipe(); } catch (e) { /* تجاهل */ }
                    delay = 3000;
                    await sleep(3000);
                    open().catch(e => { log('فشل إعادة الاتصال: ' + (e && e.message || e), 'error'); });
                    return;
                }
                if (code === DR.connectionReplaced) {
                    log('فُتحت جلسة أخرى بنفس الحساب فتوقفت هذه. شغّل نسخة واحدة فقط من البوت.', 'error');
                    started = false; return;
                }
                const wait = code === DR.restartRequired ? 500 : delay;
                delay = Math.min(delay * 2, 60000);
                await sleep(wait);
                open().catch(e => { log('فشل إعادة الاتصال: ' + (e && e.message || e), 'error'); });
            }
        });

        s.ev.on('messages.upsert', async ({ messages, type }) => {
            if (type !== 'notify' && type !== 'append') return;
            for (const m of messages || []) {
                try {
                    if (type === 'append' && !(m.key && m.key.fromMe)) continue;   // سجل قديم: نتجاهله
                    const ev = await toEvent(m);
                    if (ev) await onMessage(api, ev);
                } catch (e) { log('خطأ في معالجة رسالة واتساب: ' + (e && e.stack || e), 'error'); }
            }
        });

        // أصوات الاستفتاءات (ضغطة على خيار): نحوّل كل صوت إلى حدث poll_vote
        const seenVotes = new Set();
        s.ev.on('messages.update', async updates => {
            if (typeof onPollVote !== 'function' || !B.getAggregateVotesInPollMessage) return;
            for (const u of updates || []) {
                try {
                    const pus = u && u.update && u.update.pollUpdates;
                    if (!pus || !pus.length) continue;
                    const creation = store.get(u.key.id);
                    if (!creation || !creation.message) continue;
                    for (const pu of pus) {
                        const dedup = `${u.key.id}:${pu.pollUpdateMessageKey && pu.pollUpdateMessageKey.id}`;
                        if (seenVotes.has(dedup)) continue;
                        seenVotes.add(dedup); if (seenVotes.size > 2000) seenVotes.delete(seenVotes.values().next().value);
                        const agg = B.getAggregateVotesInPollMessage({ message: creation.message, pollUpdates: [pu] }, botJid);
                        const idx = (agg || []).findIndex(o => o.voters && o.voters.length);
                        if (idx < 0) continue;                       // أُلغي التصويت
                        const voter = agg[idx].voters[0];
                        const senderID = await resolveId(voter);
                        if (senderID === botId) continue;
                        const chat = u.key.remoteJid;
                        await onPollVote(api, { type: 'poll_vote', senderID, threadID: chat, messageID: u.key.id, optionIndex: idx, optionName: agg[idx].name, isGroup: isGroupJid(chat), body: '' });
                    }
                } catch (e) { log('خطأ في معالجة صوت استفتاء: ' + (e && e.message || e), 'warn'); }
            }
        });

        s.ev.on('contacts.upsert', cs => { for (const c of cs || []) { const n = c.notify || c.name; if (n && c.id) remember(nameById, userOf(c.phoneNumber || c.id), n, 5000); } });
        s.ev.on('lid-mapping.update', mp => { try { for (const [lid, pn] of Object.entries(mp || {})) remember(lidToPn, userOf(lid), userOf(pn), 5000); } catch (e) { /* تجاهل */ } });

        s.ev.on('group-participants.update', async u => {
            try {
                metaCache.delete(u.id);
                if (typeof onEvent !== 'function') return;
                const ids = [];
                for (const p of u.participants || []) ids.push(await resolveId(typeof p === 'string' ? p : (p.phoneNumber || p.id)));
                const typeMap = { add: 'log:subscribe', remove: 'log:unsubscribe', promote: 'log:thread-admins', demote: 'log:thread-admins' };
                await onEvent(api, {
                    type: 'event', threadID: u.id, logMessageType: typeMap[u.action] || 'log:unknown', author: await resolveId(u.author),
                    logMessageData: { addedParticipants: u.action === 'add' ? ids.map(id => ({ userFbId: id })) : [], leftParticipantFbId: u.action === 'remove' ? ids[0] : undefined, TARGET_ID: ids[0], ADMIN_EVENT: u.action },
                    participantIDs: ids
                });
            } catch (e) { log('خطأ في حدث المجموعة: ' + (e && e.message || e), 'warn'); }
        });
    }

    await open();
    return api;
}

/** يخدم وسائط الرسائل الواردة (صور/فيديو...) للأوامر عبر رابط محلي. يُستدعى من keepalive.js */
function serveMedia(req, res) {
    const ra = (req.socket && req.socket.remoteAddress) || '';
    if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ra)) { res.writeHead(403); return res.end(); }
    const att = mediaMap.get(String(req.url || '').split('?')[0].split('/').pop());
    if (!att) { res.writeHead(404); return res.end(); }
    att.getBuffer()
        .then(buf => { res.writeHead(200, { 'Content-Type': att.mimetype || 'application/octet-stream', 'Content-Length': buf.length }); res.end(buf); })
        .catch(() => { res.writeHead(500); res.end(); });
}

module.exports = { start, serveMedia, createApi, _t: { toEvent, sniff, chunk, unwrap, bodyOf, resolveId, _set: o => { if (o.botId !== undefined) botId = o.botId; if (o.botJid !== undefined) botJid = o.botJid; if (o.sock !== undefined) sock = o.sock; if (o.B !== undefined) B = o.B; }, sendMessage, getThreadInfo, getUserInfo, store } };
