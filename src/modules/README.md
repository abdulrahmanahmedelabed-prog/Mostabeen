# Modules

Every `*.js` file here is inlined into the app by `build.js`, in file-name order, just before the app boots.
A module registers itself with `addModule({...})` and must not touch the DOM while loading.

```js
(function(){
  addModule({
    id: 'models',            // unique; also the tab id (#tab-models, #p-models)
    label: 'النماذج',         // tab label; omit for a module without a tab
    mode: 'table',           // 'table' (default) or 'doc'
    after: 'rel',            // id of the tab this one follows
    render(){ return '<div class="sheet">…</div>'; },   // HTML string, called on every re-render
    click(t, e){ … return true; },    // t = closest button; return true when handled
    change(t, e){ … return true; },   // t = event target
    preprocess(rows, name){ return rows; },   // table mode: reshape raw rows (first row = headers) before typing
    onAnalyze(){ },          // after the core analysis ran (table mode)
    report(){ return ''; },  // optional HTML section for the report
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = { /* pure functions, for tests */ };
})();
```

Core globals a module may read: `S` (state: `S.cols`, `S.n`, `S.mode`), `A` (analysis results), `D`/`DA` (document and its analysis),
`ST` (statistics engine), `vals(col)`, `byType(...types)`, `esc`, `f`, `pf`, `pstr`, `pc`, `barList`, `pill`, `toast`, `saveFile(name, data, mime)`,
`loadTable(rows, name)`, `loadDoc(doc)`, `analyze()`, `analyzeDoc()`, `render()`, and `MB.lib(name)` for libraries bundled in vendor/ (never a CDN).

Rules: prefix every element id and data attribute with the module id; keep state inside the closure;
escape every file-derived string with `esc`; re-rendering replaces the DOM, so keep UI state in variables;
no network calls with user data; say plainly in the UI what a method cannot do.

Tests live in `tests/<module>.test.js`, run under Node with `require('./helpers')` and compare against reference values
computed with SciPy / statsmodels / numpy and stored in the test file.

## Offline rule

The app must analyse with no internet at all. Never load anything from a CDN or any other host at runtime.
Libraries live in `vendor/` and are loaded with `await MB.lib(name)` where name is one of
`xlsx mammoth pdf jszip docx pptx tesseract` (globals: `XLSX mammoth pdfjsLib JSZip docx PptxGenJS Tesseract`).
To add a library: put its browser build in `vendor/`, its licence in `vendor/LICENSES/`, and ask for an entry in `LIB`/`GLOBAL` in `src/app.html`.
OCR data: `vendor/tessdata/ara.traineddata.gz`, `vendor/tessdata/eng.traineddata.gz`; Tesseract worker `vendor/tesseract.worker.min.js`;
core `vendor/tesseract-core-simd-lstm.wasm.js` and `vendor/tesseract-core-lstm.wasm.js` (pass `corePath: 'vendor/'`, `langPath: 'vendor/tessdata'`, `gzip: true`).
The only feature allowed to use the network is fetching a web page the user typed (module `web`), and only after saying so.
Optional AI through `window.claude.use('sample')` exists only inside claude.ai; it must be opt-in, scrub personal data first, and the app must be complete without it.

## Core API (`MB`)

- `MB.parseFile(file)` → `{type:'table',rows,sheets?,name} | {type:'doc',doc,name} | {type:'image',file,name} | {type:'html',html,name} | {type:'zip',file,name} | {type:'other',reason,name}`.
  `file.relPath` (or `webkitRelativePath`) holds the path inside a dropped/picked folder. Document objects: `{name, kind:'Word'|'PDF'|'PowerPoint'|'نص', blocks:[{t:'h'|'p', level, text, page}], tables:[{rows, at}], images?:[{alt,src,page}], pages, meta, bytes?:Uint8Array (original file)}`; PDFs also carry `pdf` (the pdf.js document, for rendering pages to images).
- `MB.analyzeTableData(rows, name)` → `{S, A}` and `MB.analyzeDocData(doc)` → `{D, DA}`: full analysis without changing the page. `S.n === 0` means the rows were unusable.
- `MB.readFiles(fileList)`: what the upload buttons call. One table or document opens its own view; anything else goes to `MB.api.corpus.load(files)`.
- `MB.goTab(id)`, `MB.lib(name)`, `MB.quiet` (true while an isolated analysis runs: do not render or toast then).
- Modes: `S.mode` is `'table'`, `'doc'` or `'corpus'`. Modules with `mode:'corpus'` provide all tabs of the corpus view (the core has none).
- Hooks: `onAnalyze()` after a table analysis, `onAnalyzeDoc()` after `loadDoc`, `report()` is appended to the report of its mode.
  `onBoot()` runs once after every module has loaded, just before the sample data opens; `onRender()` runs after every `render()` and every tab switch (keep it cheap).
- Busy state: `busy(text)` also dispatches `document` event `mb-busy` with `detail` = the text (or null when done). `MB.readFiles(list)` returns a promise that resolves when loading (and, for several files, the corpus analysis) has finished.
- Large tables: `MB.analyzeTableDataAsync(rows, name)` → Promise of the same `{S, A}` as `MB.analyzeTableData`, computed in a worker of the core's pool (identical numbers). Prefer it for big or many tables; the synchronous call stays available.

## Shared contracts between modules

Publish with `MB.api.<name> = {...}` at load time. Call others defensively: `MB.api.score && MB.api.score.doc(snap)`.

```
Card  (MB.api.score.table({S,A}) | .doc({D,DA}) | .image(ImageInfo) | .web(Page) | .corpus([Card]) ; .render(card) -> HTML)
{ kind, name, overall: 0-100, grade: 'A'|'B'|'C'|'D'|'E', gradeLabel,
  dims: [{ id, name, score: 0-100|null, weight, standard, method, evidence: [string] }],
  strengths: [{ t, e, degree: 1-5 }], weaknesses: [{ t, e, severity: 1-5 }], gaps: [{ t, e, severity: 1-5 }],
  manipulation: [Flag], compliance: [{ standard, clause, t, status: 'pass'|'warn'|'fail'|'na', e }], summary: [string] }

Flag  (MB.api.integrity.table(snap) | .doc(snap) | .image(ImageInfo) | .corpus(items) -> { flags: [Flag], checks: [Check] })
{ id, t, e, severity: 1-5, category: 'fabrication'|'tampering'|'duplication'|'hidden-content'|'inconsistency'|'security', standard? }
Check { id, t, status: 'pass'|'warn'|'fail'|'na', e }

ImageInfo  (await MB.api.image.analyze(fileOrBlob, { name, ocr: true|false }) ; MB.api.image.render(info) -> HTML)
{ name, type, bytes, width, height, exif: {...}, gps: {lat,lon}|null, metrics: { sharpness, brightness, contrast, colorfulness, noise },
  phash: '16 hex', ela: { score, suspicious: bool }|null, ocr: { text, confidence, lang }|null, issues: [{ t, e, severity }] }

Page  (MB.api.web.fromHTML(html, url, name) -> a document object accepted by loadDoc/analyzeDocData, plus
{ web: { url, title, lang, description, links: [{href, text, internal}], images: [{src, alt}], scripts: [src], forms, headings, meta, trackers: [string], a11y: [Check], seo: [Check], privacy: [Check] } })
MB.api.web.prompt() opens the URL dialog; MB.api.web.crawl(url, opts) -> Promise<[Page]>.

MB.api.corpus.load(files) ; MB.api.corpus.loadItems([{ name, type:'table'|'doc'|'image', rows?|doc?|file? }])

SurveyDef  (MB.api.collect.getSurvey() / .setSurvey(def) / .open())
{ title, intro, questions: [{ id, type: 'consent'|'likert'|'single'|'multi'|'nps'|'number'|'short'|'long', text,
  family?: 'agree'|'satisfy'|'freq'|'quality', options?: [string], required: bool, section?: string,
  importance?: 1-5, severity?: 1-5, source?: { file, excerpt } }] }
```
