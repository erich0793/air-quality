/* 來源「更新落後」的歸因（2026-09-06 使用者回報的情境）與狀態列的筆數算式。

   板橋那條線停在區間結束的好幾天以前，狀態列卻一個字都沒提——原本只檢查「回溯不夠久」，
   沒檢查「最新一筆」。這裡重現那個情境，確認現在會講明是「來源沒有更新」，
   而且不會誤歸因成抓取失敗或感測器離線。

   微型那一側用合成的 24 小時（每分鐘一筆），區間 2026-08-26 的 repo 歷史檔也會一起載入；
   國家測站只給到 08-26 04:00。全部是合成回應——驗證前端的歸因邏輯，不是真實 API。 */
const {launch, startServer, checker, staRoute, moenvRoute, BANQIAO, moenvStamp,
       addStation, loadAndWait} = require('./helpers/harness');

const END = Date.UTC(2026, 7, 26, 16, 0, 0);          // 台灣 08-27 00:00＝endDate 2026-08-26 的區間終點
const MICRO = [];
for (let i = 0; i < 24*60; i++)
  MICRO.push({ms: END - 24*3600e3 + i*60e3, result: (6 + 2*Math.sin(i/70)).toFixed(2)});
const NAT = [];                                        // 08-26 00:00～04:00，之後就沒了
for (let h = 0; h < 5; h++)
  NAT.push({...BANQIAO, 'pm2.5': (7 + 2*Math.cos(h/2)).toFixed(1), datacreationdate: moenvStamp(END - 24*3600e3 + h*3600e3)});

(async () => {
  const {server, base} = await startServer();
  const browser = await launch();
  const {ok, done} = checker();
  const errors = [];
  const ctx = await browser.newContext();
  await ctx.route('**://sta.*/**', staRoute({stationID: '13580653094', streams: [{id: 9667, name: 'PM2.5', unit: 'µg/m³', obs: MICRO}]}));
  await ctx.route('**data.moenv.gov.tw**', moenvRoute({sites: [{...BANQIAO, 'pm2.5': '8', publishtime: '2026/08/26 00:00:00'}], history: NAT}));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(base + '/index.html');
  await page.fill('#endDate', '2026-08-26');
  await page.selectOption('#days', '1');
  await addStation(page, {id: '13580653094'});
  await addStation(page, {id: '板橋', moenv: true});
  await loadAndWait(page);

  const st = (await page.textContent('#status')).replace(/\s+/g, ' ');
  console.log('\n狀態列：\n' + st + '\n');

  ok(/來源沒有更新/.test(st), '來源落後時講明是「來源沒有更新」');
  ok(/板橋/.test(st.split('來源沒有更新')[0].slice(-120)), '點名了是哪一站落後');
  ok(!/抓取失敗|感測器離線/.test(st.replace(/不是抓取失敗，也不是感測器離線/g, '')),
     '沒有把落後誤歸因成抓取失敗或感測器離線');
  ok(!/一般社區[^。]*來源沒有更新/.test(st), '資料到齊的微型感測器沒有被誤報成落後');
  ok(/診斷/.test(st), '開放資料這一站有給可以自己確認的做法');

  const m = st.match(/已載入 (\d+) 筆.*?微型感測器 (\d+) 筆＝repo 歷史檔 (\d+) ＋ API 即時 (\d+)/);
  ok(!!m, '狀態列寫出微型感測器小計');
  if (m){
    const [, tot, iot, hist, api] = m.map(Number);
    const d = st.match(/− 重疊 (\d+)/), dup = d ? Number(d[1]) : 0;
    ok(hist + api - dup === iot, `微型小計對得起來：${hist}＋${api}−${dup}＝${iot}`);
    ok(tot >= iot, `總數 ${tot} 不小於微型小計 ${iot}（國家測站的點不在那兩個桶子裡）`);
  }
  ok(errors.length === 0, '沒有 JS 錯誤' + (errors.length ? '：' + errors.join(' | ') : ''));

  const failed = done();
  await browser.close(); server.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
