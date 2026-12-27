/**
 * 🎮 صفحة لعبة حجر ورقة مقص على الويب (الملف qrMaze.html): تُخدَّم على /qrmaze (يستدعيها utils/keepalive.js).
 * أمر «حجر qr» يرسل صورة QR تفتح هذه الصفحة عند مسحها.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'qrMaze.html');
let cache = null;

function handle(req, res) {
    try {
        if (!cache) cache = fs.readFileSync(FILE);
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            'X-Content-Type-Options': 'nosniff'
        });
        res.end(req.method === 'HEAD' ? undefined : cache);
    } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('تعذّر تحميل اللعبة');
    }
    return true;
}

module.exports = { handle };
