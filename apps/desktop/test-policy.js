const { decide } = require('./net-policy');
const t = (u, r, want) => { const d = decide(u, r).allow; if (d !== want) { console.error('FAIL', u, r); process.exitCode = 1; } };
t('file:///C:/app/www/app.html', 'mainFrame', true); t('data:image/png;base64,AA', 'image', true); t('blob:file:///x', 'xhr', true);
t('https://huggingface.co/m/resolve/main/x.onnx', 'xhr', true); t('https://example.com/', 'fetch', true);
t('https://tracker.example/p.gif', 'image', false); t('https://cdn.example/x.js', 'script', false);
t('https://example.com/', 'subFrame', false); t('https://example.com/', 'mainFrame', false); t('ftp://x/', 'xhr', false);
t('https://fonts.example/f.woff2', 'font', false); t('https://x/', 'ping', false);
console.log(process.exitCode ? 'policy tests failed' : 'policy tests passed');
