// Copies apps/www and the generated icons into apps/desktop before electron-builder (run apps/stage.js and apps/icons.js first).
const fs = require('fs'), path = require('path'), A = path.join(__dirname, '..');
fs.rmSync(path.join(__dirname, 'www'), { recursive: true, force: true });
fs.cpSync(path.join(A, 'www'), path.join(__dirname, 'www'), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'build'), { recursive: true });
fs.copyFileSync(path.join(A, 'res', 'icon.ico'), path.join(__dirname, 'build', 'icon.ico'));
fs.copyFileSync(path.join(A, 'res', 'icon-512.png'), path.join(__dirname, 'build', 'icon.png'));
fs.copyFileSync(path.join(A, 'res', 'icon-512.png'), path.join(__dirname, 'icon.png'));
console.log('desktop app prepared');
