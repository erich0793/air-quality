/* 測試共用的腳手架：本機靜態伺服器、找 Playwright、計分、來源 API 的模擬回應。

   只給 tests/ 用，不會進 index.html。模擬回應是合成的——驗證的是前端邏輯，
   **不等於驗證真實 API**（原則 5：合成資料只能出現在測試腳手架裡）。 */
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');      // repo 根目錄：index.html 與 data/ 都從這裡讀
const OUT  = path.join(ROOT, 'tests', 'out');          // 截圖放這裡（已列入 .gitignore）

/* 先用一般的 require；找不到再去 npm 的全域目錄找。都沒有就講清楚怎麼裝，不丟一串 stack trace。 */
function loadPlaywright(){
  if (process.env.PLAYWRIGHT) return require(process.env.PLAYWRIGHT);
  try { return require('playwright'); }
  catch (e){
    try {
      const g = require('child_process').execSync('npm root -g', {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim();
      return require(require.resolve('playwright', {paths: [g]}));
    } catch (e2){
      console.error('找不到 Playwright。先執行：npm i -g playwright && npx playwright install chromium\n' +
                    '（或用環境變數 PLAYWRIGHT 指到它的路徑）');
      process.exit(2);
    }
  }
}

/* 預設用 Playwright 自己管理的 Chromium；要用別的執行檔就設 CHROMIUM_PATH。 */
async function launch(){
  const {chromium} = loadPlaywright();
  return chromium.launch(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {});
}

const MIME = {'.html': 'text/html; charset=utf-8', '.json': 'application/json', '.csv': 'text/csv', '.js': 'text/javascript'};

/* 頁面要以 http 開，相對路徑的 data/ 才讀得到（file:// 下 fetch 會失敗）。
   埠號用 0 讓系統挑，測試可以平行跑；只綁 127.0.0.1，而且擋掉跳出 repo 的路徑。 */
function startServer(){
  return new Promise(resolve => {
    const server = http.createServer((q, s) => {
      let rel;
      try { rel = decodeURIComponent(new URL(q.url, 'http://x').pathname); }
      catch (e){ s.writeHead(400); s.end(); return; }
      const p = path.join(ROOT, rel === '/' ? 'index.html' : rel);
      if (!p.startsWith(ROOT + path.sep)){ s.writeHead(403); s.end(); return; }
      fs.readFile(p, (e, b) => {
        if (e){ s.writeHead(404); s.end('not found'); return; }
        s.writeHead(200, {'Content-Type': MIME[path.extname(p)] || 'application/octet-stream'});
        s.end(b);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({server, base: `http://127.0.0.1:${server.address().port}`}));
  });
}

/* 計分：每一項印 ok／NG，最後印「n/m 通過」（tests/run.sh 靠這一行彙總）。 */
function checker(){
  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond){ pass++; console.log('  ok  ' + msg); }
    else { fail++; console.log('  NG  ' + msg); }
  };
  const done = () => { console.log(`\n${pass}/${pass + fail} 通過`); return fail; };
  return {ok, done};
}

/* SensorThings API（微型感測器）的模擬回應。
   streams: [{id, name, unit, obs: [{ms, result}]}]——result 照來源的樣子給字串，空字串＝沒回報。
   觀測值的順序不重要：頁面取回之後自己會排序。 */
function staRoute({stationID, lon = 121.124306, lat = 25.062393, area = '一般社區', streams}){
  const byId = new Map(streams.map(s => [String(s.id), s.obs.slice().sort((a, b) => a.ms - b.ms)
    .map(o => ({phenomenonTime: new Date(o.ms).toISOString(), result: o.result}))]));
  return route => {
    const u = route.request().url();
    let body;
    if (/\/Things\?/.test(u)){
      body = {value: [{'@iot.id': 1, name: '智慧城鄉空品微型感測器-' + stationID,
        properties: {stationID, areaDescription: area},
        Locations: [{location: {type: 'Point', coordinates: [lon, lat]}}]}]};
    } else if (/Datastreams\?/.test(u)){
      body = {value: streams.map(s => ({'@iot.id': s.id, name: s.name, unitOfMeasurement: {symbol: s.unit}}))};
    } else if (/Observations/.test(u)){
      const m = u.match(/Datastreams\((\d+)\)/);
      const set = (m && byId.get(m[1])) || [];
      const q = new URL(u).searchParams;
      if (q.get('$top') === '1'){                       // probeRange()：問最舊／最新的一筆
        const asc = /asc/.test(decodeURIComponent(q.get('$orderby') || ''));
        body = {value: set.length ? [asc ? set[0] : set[set.length - 1]] : [], '@iot.count': set.length};
      } else {
        const skip = Number(q.get('$skip') || 0), top = Number(q.get('$top') || 100);
        body = {value: set.slice(skip, skip + top)};
        if (q.get('$count') === 'true') body['@iot.count'] = set.length;
      }
    } else {
      body = {value: []};
    }
    route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});
  };
}

/* 環境部開放資料的模擬回應：aqx_p_432 當測站清單，其餘（aqx_p_488）回歷史。最外層直接是陣列。 */
function moenvRoute({sites, history}){
  return route => {
    const u = route.request().url();
    const body = u.includes('aqx_p_432') ? sites : history;
    route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(body)});
  };
}

const BANQIAO = {sitename: '板橋', county: '新北市', siteid: '6', longitude: '121.458664', latitude: '25.012972'};

/* 台灣時間的「YYYY-MM-DD HH:00」——aqx_p_488 的 datacreationdate 格式（沒有時區標記）。 */
function moenvStamp(ms){
  const d = new Date(ms + 8*3600e3), p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:00`;
}

/* 加入一站：微型感測器分頁打編號，國家測站要先切到環境部分頁並填金鑰（合成的金鑰，請求會被攔下）。 */
async function addStation(page, {id, moenv = false}){
  const before = await page.$$eval('#stationList .st', s => s.length);
  if (moenv){ await page.click('#tabMoenv'); await page.fill('#moenvKey', 'TEST-KEY'); }
  await page.fill('#deviceInput', id);
  await page.click('#addBtn');
  await page.waitForFunction(n => document.querySelectorAll('#stationList .st').length === n + 1, before, {timeout: 30000});
}

async function loadAndWait(page, selector = '#charts svg'){
  await page.click('#loadBtn');
  await page.waitForFunction(sel => !document.getElementById('loadBtn').disabled
    && document.querySelectorAll(sel).length > 0, selector, {timeout: 120000});
  await page.waitForTimeout(300);
}

module.exports = {ROOT, OUT, loadPlaywright, launch, startServer, checker,
                  staRoute, moenvRoute, BANQIAO, moenvStamp, addStation, loadAndWait};
