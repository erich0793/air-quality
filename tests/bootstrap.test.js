/* moving-block bootstrap（以連續日曆日為塊）：單元檢查＋覆蓋率模擬。

   呼叫的是頁面裡真正的 dayBlockBoot()／dayRows()／profileSvg()，不是另寫一份實作。
   全部是合成資料——驗證的是統計方法本身，不是真實 API。
   覆蓋率模擬約 30 秒；只想快速檢查邏輯時設 SKIP_SIM=1。

   模擬的設定（日效應 AR(1)，σ_day = 3、小時雜訊 σ = 1，真值 10）與 φ = 0.47
   都來自 CLAUDE.md「下一輪必修」第 2 項：φ 是 13580653094 實測日平均 PM2.5 的 lag-1 自相關。 */
const {launch, startServer, checker} = require('./helpers/harness');

(async () => {
  const {server, base} = await startServer();
  const browser = await launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base + '/index.html');
  const {ok, done} = checker();
  const skipSim = !!process.env.SKIP_SIM;

  const r = await page.evaluate(skipSim => {
    const U = mulberry32(12345);
    const norm = () => { let u = 0, v = 0; while (!u) u = U(); while (!v) v = U(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
    // 從 2026-11-02（週一）起連續 n 天，每天 24 格
    const mkRows = (vals, start = Date.UTC(2026, 10, 2)) => vals.map((v, i) => {
      const t = new Date(start + i*864e5), wd = t.getUTCDay();
      return {dk: t.toISOString().slice(0, 10), weekend: wd === 0 || wd === 6, v};
    });
    const out = {};

    // ---- 1. 點估計、決定性、塊長 ----
    const vals = [];
    for (let d = 0; d < 10; d++){ const row = new Float64Array(24); for (let h = 0; h < 24; h++) row[h] = 10 + d + h/10; vals.push(row); }
    const rows = mkRows(vals);
    const a = dayBlockBoot(rows), a2 = dayBlockBoot(rows);
    out.det = a.lo.every((v, i) => v === a2.lo[i]) && a.overall.lo === a2.overall.lo;
    out.est8 = a.est[8]; out.est8want = 10 + 4.5 + 0.8;
    let S = 0; for (const row of vals) for (const v of row) S += v;
    out.overall = a.overall.est; out.overallWant = S/240;
    out.ciContains = a.lo.every((v, i) => v <= a.est[i] && a.est[i] <= a.hi[i]);
    out.L10 = a.L; out.N10 = a.N;
    out.L30 = dayBlockBoot(mkRows(Array.from({length: 30}, () => new Float64Array(24).fill(1)))).L;
    out.L90 = dayBlockBoot(mkRows(Array.from({length: 90}, () => new Float64Array(24).fill(1)))).L;

    // ---- 2. 平日／假日：點估計只用被選到的天 ----
    const wk = dayBlockBoot(rows, x => !x.weekend), we = dayBlockBoot(rows, x => x.weekend);
    out.wkD = wk.D; out.weD = we.D; out.weBooted = we.booted;
    const weVals = rows.filter(x => x.weekend).map(x => x.v[0]);
    out.weEst0 = we.est[0]; out.weEst0want = weVals.reduce((x, y) => x + y, 0)/weVals.length;

    // ---- 3. 日曆上有缺天：塊仍以日曆日計，缺的天是空格 ----
    const g = dayBlockBoot(rows.filter((_, i) => i !== 4 && i !== 5));
    out.gapN = g.N; out.gapD = g.D;

    // ---- 4. 缺的小時：點估計 NaN，圖上斷線 ----
    const hb = dayBlockBoot(mkRows(vals.map(row => { const x = Float64Array.from(row); x[5] = NaN; x[6] = NaN; return x; })));
    out.holeNaN = Number.isNaN(hb.est[5]) && Number.isNaN(hb.est[6]);
    const svg = profileSvg([{label: '平日', color: '#123456', dash: '', ...hb}], {aria: 't'});
    out.pathSegs = (svg.match(/<path d="[^"]*"/g) || []).map(p => (p.match(/M/g) || []).length).reduce((x, y) => x + y, 0);
    out.polys = (svg.match(/class="ciband"/g) || []).length;

    // ---- 5. dayRows：依台灣日分列、排序 ----
    const m = new Map(), t0 = Date.UTC(2026, 10, 6, 16, 0, 0);      // 台灣 11-07（週六）00:00
    for (let i = 71; i >= 0; i--) m.set(t0 + i*3600e3, i);          // 故意倒序放入
    const dr = dayRows(m);
    out.rowsSorted = dr.map(x => x.dk).join(',');
    out.rowsWeekend = dr.filter(x => x.weekend).length;
    out.firstCell = dr[0].v[0];

    // ---- 6. 天數不足 ----
    const few = dayBlockBoot(rows.slice(0, 2));
    out.fewOk = few.booted === false && few.lo.every(Number.isNaN) && Number.isFinite(few.est[0]);

    // ---- 7. y 軸刻度 ----
    out.ticks = [[0, 15], [0, 10], [0, 6], [-11.9, 7.3]].map(([lo, hi]) => niceTicks(lo, hi).map(t => t.txt).join(' '));

    // ---- 8. 覆蓋率模擬 ----
    if (skipSim) return out;
    const sim = (nRep, D, phi) => {
      let hit = 0, hit8 = 0, hitWe = 0, naive = 0;
      for (let k = 0; k < nRep; k++){
        const vs = []; let e = norm()*3;
        for (let d = 0; d < D; d++){
          if (d) e = phi*e + Math.sqrt(1 - phi*phi)*norm()*3;
          const row = new Float64Array(24); for (let h = 0; h < 24; h++) row[h] = 10 + e + norm(); vs.push(row);
        }
        const rr = mkRows(vs), bb = dayBlockBoot(rr), bw = dayBlockBoot(rr, x => x.weekend);
        if (bb.overall.lo <= 10 && 10 <= bb.overall.hi) hit++;
        if (bb.lo[8] <= 10 && 10 <= bb.hi[8]) hit8++;
        if (bw.booted && bw.overall.lo <= 10 && 10 <= bw.overall.hi) hitWe++;
        const flat = []; for (const row of vs) for (const v of row) flat.push(v);
        const st = describe(flat), se = st.sd/Math.sqrt(st.n);           // 舊做法：小時當獨立樣本
        if (st.mean - 1.96*se <= 10 && 10 <= st.mean + 1.96*se) naive++;
      }
      return {all: hit/nRep, h8: hit8/nRep, we: hitWe/nRep, naive: naive/nRep};
    };
    const t = performance.now();
    out.sim = {'30 天 φ=0': sim(300, 30, 0), '30 天 φ=0.47': sim(300, 30, 0.47),
               '90 天 φ=0': sim(200, 90, 0), '90 天 φ=0.47': sim(200, 90, 0.47)};
    out.simMs = Math.round(performance.now() - t);
    return out;
  }, skipSim);

  console.log('\n[1] 點估計、決定性、塊長');
  ok(r.det, '同一份資料重算兩次，CI 一模一樣（固定種子）');
  ok(Math.abs(r.est8 - r.est8want) < 1e-9, `每小時點估計＝各天該小時的平均（${r.est8}）`);
  ok(Math.abs(r.overall - r.overallWant) < 1e-9, '整段點估計＝所有格的平均');
  ok(r.ciContains, '每小時的 CI 都包住點估計');
  ok(r.L10 === 2 && r.N10 === 10, `10 天 → 塊長 ${r.L10}（∛10 ≈ 2.2）`);
  ok(r.L30 === 3 && r.L90 === 4, `30 天 → 塊長 ${r.L30}；90 天 → 塊長 ${r.L90}`);

  console.log('\n[2] 平日／假日');
  ok(r.wkD === 8 && r.weD === 2, `11-02（一）～11-11：平日 ${r.wkD} 天、假日 ${r.weD} 天`);
  ok(r.weBooted === false, '假日只有 2 天時不估 CI');
  ok(Math.abs(r.weEst0 - r.weEst0want) < 1e-9, '假日的點估計只用假日那幾天');

  console.log('\n[3] 日曆缺天');
  ok(r.gapN === 10 && r.gapD === 8, `日曆 ${r.gapN} 天、有資料 ${r.gapD} 天（缺的天是空格，不補）`);

  console.log('\n[4] 缺值不內插');
  ok(r.holeNaN, '所有天都缺的小時，點估計是 NaN');
  ok(r.pathSegs === 2, `線在缺口處斷開：${r.pathSegs} 段`);
  ok(r.polys === 2, `CI 帶在缺口處斷開：${r.polys} 塊`);

  console.log('\n[5] 依台灣日分列');
  ok(r.rowsSorted === '2026-11-07,2026-11-08,2026-11-09', `倒序放入也依日期排序：${r.rowsSorted}`);
  ok(r.rowsWeekend === 2, '11-07 六、11-08 日標為假日');
  ok(r.firstCell === 0, '台灣 00 時落在第 0 格（UTC+8 換算正確）');

  console.log('\n[6] 天數不足');
  ok(r.fewOk, '只有 2 天：不估 CI，點估計照給');

  console.log('\n[7] y 軸刻度');
  ok(r.ticks[0] === '0 5 10 15', `上限 15 → ${r.ticks[0]}（不再是 3.8／7.5／11.3）`);
  ok(r.ticks[1] === '0.0 2.5 5.0 7.5 10.0', `上限 10 → ${r.ticks[1]}`);
  ok(r.ticks[2] === '0 2 4 6', `上限 6 → ${r.ticks[2]}`);
  ok(r.ticks[3] === '-10 -5 0 5', `差值圖 −11.9～7.3 → ${r.ticks[3]}`);

  if (r.sim){
    console.log(`\n[8] 覆蓋率模擬（名目 95%；耗時 ${r.simMs} ms）`);
    const f = x => (x*100).toFixed(0) + '%';
    for (const [k, v] of Object.entries(r.sim))
      console.log(`      ${k.padEnd(12)} 整段 ${f(v.all)}  08 時 ${f(v.h8)}  假日 ${f(v.we)}  ｜舊做法 ${f(v.naive)}`);
    const s = r.sim;
    ok(s['30 天 φ=0'].all >= 0.82, '天與天獨立、30 天：覆蓋率 ≥ 82%');
    ok(s['30 天 φ=0.47'].all > s['30 天 φ=0.47'].naive + 0.3, '實測持續性下，比舊做法高出 30 個百分點以上');
    ok(s['90 天 φ=0.47'].all > s['30 天 φ=0.47'].all, '天數越多越接近名目值');
    ok(s['30 天 φ=0.47'].all >= 0.72 && s['30 天 φ=0.47'].all <= 0.88,
       '30 天、φ=0.47 的覆蓋率落在 UI 所寫「約 8 成」附近（72%～88%）');
  } else {
    console.log('\n[8] 覆蓋率模擬：SKIP_SIM=1，略過');
  }
  ok(errors.length === 0, '沒有 JS 錯誤' + (errors.length ? '：' + errors.join(' | ') : ''));

  const failed = done();
  await browser.close(); server.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
