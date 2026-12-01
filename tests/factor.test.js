// Exploratory factor analysis (src/modules/21-factor.js) against numpy / scipy reference values.
// Reference: numpy.linalg.eigh (eigenvalues, PCA loadings), numpy KMO and Bartlett formulas (both confirmed with
// factor_analyzer 0.5: calculate_kmo, calculate_bartlett_sphericity), an SVD-based varimax in numpy (the module uses
// pairwise rotations, so this is an independent algorithm), iterated principal-axis factoring in numpy (SMC start, tol 1e-6),
// and a 4000-replication parallel-analysis simulation (n = 100, p = 6) for the seeded simulation in the module.
// Data: 60 cases x 7 five-point items generated from two factors. Run: node tests/factor.test.js
const { close, ok, done } = require('./helpers');
const F = require('../src/modules/21-factor.js');
const ref = {"X":[[4,4,5,3,3,4,4],[3,4,3,3,3,3,3],[2,1,2,2,2,3,2],[3,3,2,1,1,2,2],[4,3,4,2,3,4,5],[4,1,3,4,4,2,3],[5,2,4,4,2,3,2],[2,2,3,2,3,1,2],[4,4,3,4,3,3,4],[4,3,2,1,2,2,3],[5,4,5,3,2,5,3],[3,3,3,4,5,3,3],[3,3,3,2,2,2,2],[2,3,2,1,1,1,2],[4,4,4,4,3,3,3],[2,3,2,4,4,3,3],[2,2,2,4,4,3,2],[1,1,1,3,3,2,1],[3,2,2,3,4,4,3],[5,4,5,3,2,3,4],[5,4,2,3,4,3,3],[4,3,4,2,3,3,2],[2,2,1,1,1,2,1],[2,2,4,5,5,5,4],[2,4,3,3,3,2,3],[5,5,5,5,3,4,4],[2,3,4,3,3,4,2],[2,2,2,4,3,2,2],[4,1,1,3,4,3,2],[2,3,3,3,5,4,3],[2,3,2,1,2,1,2],[2,3,3,5,4,3,3],[2,2,3,3,3,2,4],[3,2,1,2,2,1,2],[2,2,3,3,2,2,2],[4,4,5,3,1,4,3],[3,4,3,3,3,5,4],[5,5,4,3,2,1,3],[3,3,4,4,4,4,3],[2,2,3,1,2,3,3],[4,4,3,4,4,3,5],[3,4,3,3,3,2,2],[3,3,2,2,3,1,2],[2,3,3,3,4,3,3],[4,4,4,4,3,4,4],[3,4,4,4,3,3,4],[4,2,3,3,3,3,4],[1,2,2,3,2,2,3],[5,3,5,4,4,4,4],[2,3,3,3,2,3,2],[3,2,2,3,3,4,3],[2,4,2,2,2,2,3],[3,3,3,2,2,3,3],[5,5,4,2,4,4,4],[4,4,5,2,3,3,3],[3,2,3,4,3,3,2],[3,3,5,3,3,3,3],[2,1,3,3,3,3,3],[4,3,3,3,3,3,2],[2,3,2,5,4,3,3]],"eig":[3.126145497271725,1.614321903200788,0.6078999311945806,0.5319609172378845,0.48631652639802603,0.35813423257577154,0.2752209921212248],"kmo":0.7493134543621781,"msa":[0.8372402674928785,0.7580457372361813,0.7372657393149729,0.6918408223131152,0.5871828347219785,0.792765570885492,0.8328526177379002],"chi":142.27105900072655,"df":21.0,"p":5.1041907959921494e-20,"pca_unrot":[[0.6452066560799449,-0.46332449199749165],[0.6047934608842024,-0.5418131246974851],[0.7865658181151625,-0.3128983198487119],[0.5756469520420949,0.6156578401123325],[0.4576548881948691,0.7544456599839213],[0.7404518003200833,0.24466224791175264],[0.7976883307314504,-0.01015146018388027]],"pca_vmax":[[0.7940970868612027,0.019262153907334382],[0.809166259802397,-0.06772411992889821],[0.8162057975654601,0.2244977523536777],[0.08817028752961686,0.8382302725886729],[-0.0896367023895759,0.8778391151811107],[0.4433065788748169,0.6415666460133276],[0.6425799819260493,0.4727585979724866]],"pca_vmax_raw":[[0.7943248879507749,-0.0030308936943646077],[0.8069469515680183,-0.09040580610682955],[0.8221846019328084,0.2015034122190261],[0.11165957013412856,0.8354257177538873],[-0.06496580858249286,0.8800089171550795],[0.46113683612469625,0.6288730416541873],[0.6555943395056862,0.45453909307901724]],"paf_iter":54,"paf_comm":[0.4687973054545773,0.48233159544427945,0.6709291891644991,0.5271705718732322,0.7250205421264566,0.4764371542040803,0.540198753472617],"paf_vmax":[[0.6830745079921301,0.04697363075052469],[0.6940751638492436,-0.024315887232939492],[0.7939120370850073,0.2015759572370496],[0.1332311743729338,0.7137366643576895],[-0.06318516156291834,0.8491337806757688],[0.43458064981043176,0.5362618884597553],[0.601643679463051,0.4221654135937459]],"pa95":[1.4873375696479458,1.269645258354565,1.1219736024845361,1.00200482155364,0.8984208123768147,0.7884221117966353],"pamean":[1.3411600033285358,1.1727461397819865,1.0463098775327546,0.9330082346654229,0.8173531384241471,0.6894226062671485]};
const X = ref.X, n = X.length, p = X[0].length;

const R = F.corr(X), eig = F.jacobi(R);
eig.values.forEach((v, i) => close('eigenvalue ' + i, v, ref.eig[i], 1e-9));
// eigenvectors: R v = lambda v, unit length
eig.vectors.forEach((v, j) => { let err = 0, len = 0; for (let i = 0; i < p; i++){ let s = 0; for (let k = 0; k < p; k++) s += R[i][k] * v[k]; err = Math.max(err, Math.abs(s - eig.values[j] * v[i])); len += v[i] * v[i]; } ok('eigenvector ' + j, err < 1e-9 && Math.abs(len - 1) < 1e-9); });

const inv = F.invert(R); let idErr = 0;
for (let i = 0; i < p; i++) for (let j = 0; j < p; j++){ let s = 0; for (let k = 0; k < p; k++) s += R[i][k] * inv[k][j]; idErr = Math.max(idErr, Math.abs(s - (i === j))); }
ok('inverse', idErr < 1e-9);
ok('singular matrix -> null', F.invert([[1, 1, .5], [1, 1, .5], [.5, .5, 1]]) === null);

const k = F.kmo(R); close('KMO', k.overall, ref.kmo, 1e-9); k.msa.forEach((v, i) => close('MSA ' + i, v, ref.msa[i], 1e-9));
const b = F.bartlett(eig.values, n); close('Bartlett chi2', b.chi2, ref.chi, 1e-9); close('Bartlett df', b.df, ref.df); ok('Bartlett p', b.p < 1e-15 && b.p >= 0);
const b3 = F.bartlett([1.2, 1.0, 0.8], 30); close('Bartlett p (small)', b3.p, 0.7749025030745096, 1e-9);   // scipy chi2.sf(1.1089975178, 3)
ok('Bartlett singular', F.bartlett([2, 1, 0], 30).singular === true);

const same = (name, got, want, tol) => got.forEach((r, i) => r.forEach((v, j) => close(`${name} [${i}][${j}]`, v, want[i][j], tol)));
const pcaL = F.pca(R, 2, eig).loadings;
same('PCA unrotated', F.tidy(pcaL), ref.pca_unrot, 1e-8);
same('PCA varimax (Kaiser)', F.tidy(F.varimax(pcaL)), ref.pca_vmax, 1e-6);
same('PCA varimax (raw)', F.tidy(F.varimax(pcaL, false)), ref.pca_vmax_raw, 1e-6);
// rotation keeps communalities
F.communalities(F.varimax(pcaL)).forEach((h, i) => close('communality kept ' + i, h, F.communalities(pcaL)[i], 1e-10));

const pf = F.paf(R, 2);
ok('PAF converged', pf.converged && pf.iter === ref.paf_iter);
F.communalities(pf.loadings).forEach((h, i) => close('PAF communality ' + i, h, ref.paf_comm[i], 1e-6));
same('PAF varimax', F.tidy(F.varimax(pf.loadings)), ref.paf_vmax, 1e-5);

// parallel analysis: deterministic, and close to a large numpy simulation
const pa = F.parallel(100, 6, 400, 12345), pa2 = F.parallel(100, 6, 400, 12345);
ok('parallel is reproducible', pa.threshold.every((v, i) => v === pa2.threshold[i]));
ok('seed matters', F.parallel(100, 6, 50, 1).threshold[0] !== F.parallel(100, 6, 50, 2).threshold[0]);
pa.threshold.forEach((v, i) => close('parallel p95 ' + i, v, ref.pa95[i], 0.03));
pa.mean.forEach((v, i) => close('parallel mean ' + i, v, ref.pamean[i], 0.015));
const g = F.rng(99); let s1 = 0, s2 = 0; for (let i = 0; i < 200000; i++){ const z = g.normal(); s1 += z; s2 += z * z; }
close('normal mean', s1 / 200000, 0, 0.01); close('normal variance', s2 / 200000, 1, 0.01);
ok('countParallel stops at first failure', F.countParallel([3, 1.1, 1.3], [1.5, 1.2, 1.1]) === 1);

// full pipeline
const res = F.efa(X, { method: 'paf', nf: 'pa' });
ok('factor counts', res.nKaiser === 2 && res.nParallel === 2 && res.k === 2);
same('efa loadings', res.loadings, ref.paf_vmax, 1e-5);
close('cumulative variance', res.cumul[1], ref.paf_comm.reduce((a, c) => a + c, 0) / p, 1e-6);
ok('primary factors', res.primary.join('') === '0001110');
ok('cross-loadings flagged', res.cross.join(',') === '5,6' && res.heywood.length === 0);
const al = F.factorAlphas(X, res);
close('alpha factor 1', al[0].alpha, ST.alpha(X.map(r => [0, 1, 2, 6].map(i => r[i]))), 1e-12);
close('alpha factor 2', al[1].alpha, ST.alpha(X.map(r => [3, 4, 5].map(i => r[i]))), 1e-12);
// a reversed item gives the same alpha once it is flipped back
const Xr = X.map(r => r.map((v, j) => j === 1 ? 6 - v : v)), rr = F.efa(Xr, { method: 'paf', nf: 2 }), ar = F.factorAlphas(Xr, rr);
ok('reversed item detected', ar[0].reversed.join() === '1'); close('alpha with reversed item', ar[0].alpha, al[0].alpha, 1e-9);
const one = F.efa(X, { method: 'pca', nf: 1 });
ok('one factor: no rotation', one.k === 1 && !one.rotated); close('one factor variance', one.prop[0], ref.eig[0] / p, 1e-9);
done();
