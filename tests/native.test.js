// Native bridge (src/modules/05-native.js): file-name cleaning, byte conversion, Android save + share, back-button routing.
const { ok, done } = require('./helpers');
const N = require('../src/modules/05-native.js');
(async () => {
  ok('safe name keeps Arabic', N.safeName('تقرير مستبين.docx') === 'تقرير مستبين.docx');
  ok('safe name strips paths', N.safeName('../../a/b:c.csv') === 'a-b-c.csv');
  ok('safe name adds txt', N.safeName('x.exe') === 'x.exe.txt');
  ok('safe name empty', N.safeName('') === 'mostabeen-file.txt');
  ok('bytes from string utf8', (await N.toBytes('ب')).length === 2);
  ok('bytes from ArrayBuffer', (await N.toBytes(new Uint8Array([1, 2, 3]).buffer)).length === 3);
  ok('bytes from Blob', (await N.toBytes(new Blob([new Uint8Array(5)]))).length === 5);
  ok('bytes from view', (await N.toBytes(new DataView(new ArrayBuffer(4)))).length === 4);
  const big = new Uint8Array(100000).map((_, i) => i * 7);
  ok('base64 matches Buffer', N.b64(big) === Buffer.from(big).toString('base64'));
  // back button
  ok('back from corpus file', N.backTarget({ corpusBack: true, history: ['a', 'b'] }) === 'corpus');
  ok('back from doc sub-view', N.backTarget({ docBack: true, history: [] }) === 'doc');
  const r = N.backTarget({ history: ['sum', 'rel', 'rel'], tabs: ['sum', 'rel'] });
  ok('back to previous tab', r.tab === 'sum' && r.keep === 1);
  ok('previous tab must still exist', N.backTarget({ history: ['gone', 'rel'], tabs: ['rel'] }) === 'exit');
  ok('exit at start', N.backTarget({ history: [] }) === 'exit');
  // Android save with mocked Capacitor plugins
  const calls = [], toasts = [];
  global.toast = m => toasts.push(m);
  global.window = { Capacitor: { getPlatform: () => 'android', Plugins: {
    Filesystem: { writeFile: async o => { calls.push(['write', o]); if (o.directory === 'DOCUMENTS' && global.failDocs) throw new Error('denied'); return { uri: 'file:///x/' + o.path }; } },
    Share: { share: async o => { calls.push(['share', o]); } } } } };
  await N.nativeSave('تقرير.html', '<p>مرحبا</p>');
  ok('writes to Documents/Mostabeen', calls[0][0] === 'write' && calls[0][1].directory === 'DOCUMENTS' && calls[0][1].path === 'Mostabeen/تقرير.html' && calls[0][1].recursive);
  ok('base64 payload', Buffer.from(calls[0][1].data, 'base64').toString() === '<p>مرحبا</p>');
  ok('opens share sheet with the file', calls[1][0] === 'share' && calls[1][1].files[0] === 'file:///x/Mostabeen/تقرير.html');
  ok('Arabic toast', /حُفظ/.test(toasts[0]) && /المستندات/.test(toasts[0]));
  calls.length = 0; toasts.length = 0; global.failDocs = true;
  await N.nativeSave('a.xlsx', new Blob([new Uint8Array([80, 75])]));
  ok('falls back to app storage', calls[1][1].directory === 'CACHE' && /ذاكرة التطبيق/.test(toasts[0]));
  done();
})();
