/* 時段剖面＋兩測點差異＋手機版面：整合測試。

   微型那一側用的是 repo 裡的**真實資料**（data/iot/13580653094 的 CSV，同源讀取）；
   API 只模擬回傳同一批真實值的最後 4 小時（與 CSV 重疊，去重後值不變）。
   國家測站（板橋）那一側是**合成的**——所以兩測點差異的數字本身沒有意義，只驗證計算與畫面。
   點估計另外用 Node 獨立重算一次對照，確認時區、分組、低樣本門檻都對。

   依賴的資料區間：2026-11-07 ～ 12-06（已經寫進 repo、不會再變）。
   截圖存到 tests/out/。 */
const fs = require('fs'), path = require('path');
const {ROOT, OUT, launch, startServer, checker, staRoute, moenvRoute, BANQIAO, moenvStamp,
       addStation, loadAndWait} = require('./helpers/harness');

const DEV = '13580653094';
const END = Date.UTC(2026, 11, 6, 16, 0, 0), START = END - 30*864e5;   // endDate 2026-12-06、30 天

// ---- 從真實 CSV 讀出區間內的分鐘值 ----
const rows = [];
for (const m of ['2026-11', '2026-12']){
  const lines = fs.readFileSync(path.join(ROOT, 'data', 'iot', DEV, `${m}.csv`), 'utf8').trim().split('\n');
  const head = lines[0].split(',');
  const iT = head.indexOf('time_utc'), iP = head.indexOf('PM2.5'), iR = head.indexOf('Relative humidity');
  for (const line of lines.slice(1)){
    const c = line.split(','), ms = Date.parse(c[iT]);
    if (ms >= START && ms <= END) rows.push({ms, pm: (c[iP] || '').trim(), rh: (c[iR] || '').trim()});
  }
}

// ---- Node 端獨立重算：小時平均（≥5 筆才算，同 lowN() 對每分鐘序列的門檻）→ 台灣日 × 小時 ----
const hourly = new Map();
for (const r of rows){
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(r.pm) || Number(r.pm) < 0) continue;
  const hk = Math.floor((r.ms + 8*3600e3)/3600e3);
  const c = hourly.get(hk) || {s: 0, n: 0}; c.s += Number(r.pm); c.n++; hourly.set(hk, c);
}
const days = {wd: new Set(), we: new Set()}, at8 = {wd: [], we: []};
for (const [hk, c] of hourly){
  if (c.n < 5) continue;
  const t = new Date(hk*3600e3), dow = t.getUTCDay(), g = (dow === 0 || dow === 6) ? 'we' : 'wd';
  days[g].add(t.toISOString().slice(0, 10));
  if (t.getUTCHours() === 8) at8[g].push(c.s/c.n);
}
const mean = a => a.reduce((x, y) => x + y, 0)/a.length;
const expect = {wdDays: days.wd.size, weDays: days.we.size, wd8: mean(at8.wd), we8: mean(at8.we)};

// ---- 模擬回應 ----
const last4h = rows.filter(r => r.ms > END - 4*3600e3);
const sta = stationID => staRoute({stationID, streams: [
  {id: 9667, name: 'PM2.5', unit: 'µg/m³', obs: last4h.filter(r => r.pm).map(r => ({ms: r.ms, result: r.pm}))},
  {id: 9668, name: 'Relative humidity', unit: '%', obs: last4h.filter(r => r.rh).map(r => ({ms: r.ms, result: r.rh}))}]});
const NAT = [];                                     // 板橋（合成）：每小時一筆，日變化＋日效應
for (let ms = START; ms < END; ms += 3600e3){
  const h = new Date(ms + 8*3600e3).getUTCHours(), day = Math.floor((ms - START)/864e5);
  NAT.push({...BANQIAO, datacreationdate: moenvStamp(ms),
    'pm2.5': String(Math.max(0, Math.round(8 + 3*Math.sin((h - 6)/24*2*Math.PI) + 4*Math.sin(day/3))))});
}
const moenv = moenvRoute({sites: [{...BANQIAO, 'pm2.5': '8', publishtime: '2026/12/06 23:00:00'}], history: NAT});

/* 刻度「整齊」的定義：同一張圖的刻度等距，步長是 1／2／2.5／5 × 10^k，而且每個刻度都是步長的整數倍 */
function niceAxis(labels){
  const v = labels.map(Number).sort((a, b) => a - b);
  if (v.length < 2 || v.some(Number.isNaN)) return false;
  const step = v[1] - v[0];
  if (!(step > 0) || v.some((x, i) => i && Math.abs(x - v[i - 1] - step) > step*1e-6)) return false;
  const m = step/Math.pow(10, Math.floor(Math.log10(step) + 1e-9));
  return [1, 2, 2.5, 5].some(k => Math.abs(m - k) < 1e-6) && v.every(x => Math.abs(x/step - Math.round(x/step)) < 1e-6);
}

(async () => {
  fs.mkdirSync(OUT, {recursive: true});
  const {server, base} = await startServer();
  const browser = await launch();
  const {ok, done} = checker();
  const errors = [];

  const ctx = await browser.newContext({viewport: {width: 1280, height: 1800}});
  await ctx.route('**://sta.*/**', sta(DEV));
  await ctx.route('**data.moenv.gov.tw**', moenv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base + '/index.html');

  ok(await page.$eval('#days', s => [...s.options].some(o => o.value === '30')), '天數選單有「30 天」');
  await page.fill('#endDate', '2026-12-06');
  await page.selectOption('#days', '30');
  await addStation(page, {id: DEV});

  // 載入前的提示：repo 已有歷史檔的裝置不該被警告「只保留 4 小時、要去 history 站下載」。
  // manifest 是背景讀的，等它讀到再看（讀到之前那一瞬間可能還是舊提示）。
  await page.waitForFunction(() => { try { return histManifest !== undefined; } catch (e){ return false; } }, null, {timeout: 10000});
  await page.waitForTimeout(100);
  const hint = await page.textContent('#loadHint');
  ok(!/只保留/.test(hint) && !/history\.colife/.test(hint), 'repo 有歷史檔的裝置，載入前不再被誤警告保留期不足');

  await addStation(page, {id: '板橋', moenv: true});
  const t0 = Date.now();
  await loadAndWait(page, '#profile svg');
  const loadMs = Date.now() - t0;

  console.log('\n[時段剖面]');
  const prof = await page.evaluate(() => {
    const box = document.getElementById('profile');
    return {svgs: box.querySelectorAll('svg[role="img"]').length, bands: box.querySelectorAll('.ciband').length,
            text: box.textContent.replace(/\s+/g, ' '),
            titles: [...box.querySelectorAll('title')].map(t => t.textContent),
            aria: [...box.querySelectorAll('svg[role="img"]')].map(s => s.getAttribute('aria-label'))};
  });
  ok(prof.svgs === 2, `兩站各一張剖面圖（${prof.svgs}）`);
  ok(prof.bands >= 2, `有 CI 陰影（${prof.bands} 塊）`);
  const m = prof.text.match(/平日（(\d+) 天）.*?假日（(\d+) 天/);
  ok(m && Number(m[1]) === expect.wdDays && Number(m[2]) === expect.weDays,
     `平日／假日天數與 Node 獨立重算一致（頁面 ${m && m[1]}／${m && m[2]}，Node ${expect.wdDays}／${expect.weDays}）`);
  ok(/CI 塊長 3 天/.test(prof.text), '30 天的區間塊長是 3 天，並標示在圖例');
  const at = lbl => { const t = prof.titles.find(x => x.startsWith(lbl + ' 08 時：')); return t ? Number(t.match(/：([-\d.]+)/)[1]) : NaN; };
  ok(Math.abs(at('平日') - expect.wd8) < 0.006, `平日 08 時的點估計與 Node 獨立重算一致（頁面 ${at('平日')}，Node ${expect.wd8.toFixed(3)}）`);
  ok(Math.abs(at('假日') - expect.we8) < 0.006, `假日 08 時的點估計與 Node 獨立重算一致（頁面 ${at('假日')}，Node ${expect.we8.toFixed(3)}）`);
  ok(prof.titles.some(t => /95% CI [\d.]+–[\d.]+/.test(t)), '滑過資料點會顯示該小時的 95% CI 與天數');
  ok(prof.aria.every(a => /最高在 \d+ 時/.test(a)), '每張圖都有給螢幕閱讀器的文字摘要');
  const axes = await page.$$eval('#profile svg[role="img"], #charts svg, #bias svg[role="img"]',
    // 只取純數字的標籤：Bland–Altman 的「平均差值 -0.6」「+1.96SD 8.0」也是右對齊的 axis-lbl，但那是參考線標註
    svgs => svgs.map(s => [...s.querySelectorAll('text.axis-lbl[text-anchor="end"]')].map(t => t.textContent.trim())
                               .filter(t => /^-?\d+(\.\d+)?$/.test(t)))
                .filter(a => a.length));
  const badAxes = axes.filter(a => !niceAxis(a));
  ok(axes.length >= 4 && !badAxes.length,
     `${axes.length} 張圖的 y 軸刻度都等距、落在 1／2／2.5／5 × 10^k（例：${axes[0] && axes[0].join(' ')}）` +
     (badAxes.length ? `；不整齊的：${badAxes.map(a => '[' + a.join(' | ') + ']').join(' ')}` : ''));

  console.log('\n[兩測點差異]');
  const bias = await page.evaluate(() => {
    const box = document.getElementById('bias'), t = box.textContent.replace(/\s+/g, ' ');
    const td = box.querySelector('table').querySelectorAll('tr')[1].querySelectorAll('td');
    // 舊做法的區間：同一批配對、把小時當獨立樣本
    const L = live().filter(d => d.param === 'PM2.5');
    const A = hourlyMap(L.find(d => d.station.src === 'iot')), B = hourlyMap(L.find(d => d.station.src === 'moenv'));
    const diffs = []; for (const [k, v] of A.map) if (B.map.has(k)) diffs.push(v - B.map.get(k));
    const st = describe(diffs), se = st.sd/Math.sqrt(st.n);
    return {t, ci: td[2].textContent.trim(), naiveW: 2*1.96*se, n: st.n,
            diffSvg: !!box.querySelector('svg[aria-label^="逐時差值"]')};
  });
  const ciM = bias.ci.match(/(-?[\d.]+) – (-?[\d.]+)/);
  ok(!!ciM, `平均差值 CI 有數字（${bias.ci}）`);
  const blockW = ciM ? Number(ciM[2]) - Number(ciM[1]) : NaN;
  ok(blockW > bias.naiveW*1.5,
     `區間寬度 ${blockW.toFixed(2)}，是舊做法（${bias.naiveW.toFixed(2)}，n=${bias.n} 小時）的 ${(blockW/bias.naiveW).toFixed(1)} 倍`);
  ok(/連續日 block bootstrap/.test(bias.t), '表頭標明 CI 的方法');
  ok(bias.diffSvg && /逐時差值（微型 − 國家）/.test(bias.t), '有逐時差值曲線（平日 vs 假日）');
  ok(/無差異/.test(bias.t), '差值圖有「無差異」參考線');
  ok(/約涵蓋 8 成/.test(bias.t), '說明區間仍偏窄，並給模擬的覆蓋率數字');
  ok(!/95% CI 仍以「小時」/.test(bias.t), '橘色框不再說 CI 是以小時當樣本（已修）');
  ok(/Krouwer/.test(bias.t) && /一致性界限與 Bland–Altman 圖不要用於結論/.test(bias.t), '橘色框仍列出 LoA 與 x 軸兩項未修');
  // 「不是儀器偏差（bias）」是刻意點名再否定，允許；其他地方不得把差值叫 bias（原則 3）
  ok(!/\bbias\b/i.test(bias.t.replace(/block bootstrap/g, '').replace(/不是儀器偏差（bias）/g, '')),
     '除了「不是儀器偏差（bias）」這句否定之外，沒有把差值叫 bias（原則 3）');

  console.log('\n[決定性與互動]');
  const again = await page.evaluate(() => { render();
    return document.querySelector('#bias table').querySelectorAll('tr')[1].querySelectorAll('td')[2].textContent.trim(); });
  ok(again === bias.ci, `重畫後 CI 一字不差（${again}）`);
  const rMs = await page.evaluate(() => { const t = performance.now(); render(); return performance.now() - t; });
  console.log(`      載入 30 天＋2 站：${loadMs} ms；單次 render()：${rMs.toFixed(0)} ms（headless 桌機，不代表手機）`);
  ok(rMs < 3000, `30 天的 render() 在 3 秒內（${rMs.toFixed(0)} ms）`);

  await page.click('#viewDayBtns button[data-day="2026-11-20"]');
  await page.waitForTimeout(200);
  ok(/只有一天，沒有跨日變異可估/.test(await page.textContent('#profile')),
     '指定單日時，剖面改為說明「只有一天」而不畫假的區間');
  await page.click('#viewBtns button[data-d="0"]');
  await page.waitForTimeout(200);
  ok(await page.$$eval('#profile svg[role="img"]', s => s.length) === 2, '切回「全部」後剖面恢復');

  console.log('\n[手機版面]');
  await page.setViewportSize({width: 430, height: 1800});
  await page.waitForTimeout(500);
  ok(await page.$eval('#profile svg[role="img"]', s => s.getAttribute('viewBox')) === '0 0 380 250', '窄螢幕改用小 viewBox');
  const ov = await page.evaluate(() => ({W: document.documentElement.clientWidth, scrollW: document.documentElement.scrollWidth}));
  ok(ov.scrollW <= ov.W + 1, `430px 寬時整頁沒有水平溢出（scrollWidth ${ov.scrollW}；表格改在面板內捲動）`);
  await page.locator('section.panel').filter({hasText: '時段剖面'}).first().screenshot({path: path.join(OUT, 'profile-mobile.png')});
  await page.setViewportSize({width: 1280, height: 1800});
  await page.waitForTimeout(500);
  await page.locator('section.panel').filter({hasText: '時段剖面'}).first().screenshot({path: path.join(OUT, 'profile.png')});
  await page.locator('section.panel').filter({hasText: '兩測點差異'}).first().screenshot({path: path.join(OUT, 'difference.png')});

  console.log('\n[沒有歷史檔的裝置]');
  const ctx2 = await browser.newContext();
  await ctx2.route('**://sta.*/**', sta('99999999'));
  const p2 = await ctx2.newPage();
  p2.on('pageerror', e => errors.push('p2 ' + e));
  await p2.goto(base + '/index.html');
  await p2.fill('#endDate', '2026-12-06');
  await p2.selectOption('#days', '7');
  await addStation(p2, {id: '99999999'});
  await p2.waitForFunction(() => /只保留/.test(document.getElementById('loadHint').textContent), null, {timeout: 10000}).catch(() => {});
  const h2 = await p2.textContent('#loadHint');
  ok(/只保留/.test(h2) && /api-append\.yml/.test(h2) && !/history\.colife/.test(h2),
     '提示保留期不足，並指向 api-append（不再叫人去已停更的 history 站）');

  ok(errors.length === 0, '沒有 JS 錯誤' + (errors.length ? '：' + errors.join(' | ') : ''));
  const failed = done();
  await browser.close(); server.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
