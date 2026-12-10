# 測試

用 Playwright 在真的 Chromium 裡開 `index.html`，攔下對來源 API 的請求、換成模擬回應，
再檢查畫面與計算。**改了 `index.html` 之後請跑一次。**

```bash
tests/run.sh                 # 全部；只印失敗的項目與每個檔案的通過數
VERBOSE=1 tests/run.sh       # 每一項都印
SKIP_SIM=1 tests/run.sh      # 略過覆蓋率模擬（省約 30 秒）
node tests/profile.test.js   # 單跑一個
```

需要 Node 與 Playwright（`npm i -g playwright && npx playwright install chromium`）。
**repo 本身不加 `package.json`**——`index.html` 維持單檔、零依賴、不需要 build step；
測試的依賴只在跑測試的機器上。要用別的 Chromium 就設 `CHROMIUM_PATH`。
截圖會存到 `tests/out/`（已列入 `.gitignore`）。

## 這些測試證明什麼、不證明什麼

**模擬回應是合成的**，所以這裡驗證的是前端的邏輯與畫面，**不等於驗證真實 API**。
真實 API 的欄位、時間格式、保留期，只有在真的瀏覽器裡對真的來源跑過才算數
（見 `CLAUDE.md`「未驗證，需要實測確認」）。

例外是 `profile.test.js` 的微型感測器那一側：它讀的是 repo 裡**真實的** CSV
（`data/iot/13580653094/2026-11.csv`、`2026-12.csv`，區間 11-07～12-06，已經寫進 repo、不會再變），
並用 Node 另外獨立重算一次平日／假日的天數與 08 時的平均，跟頁面上的數字對照。

## 各檔案

| 檔案 | 驗證什麼 |
|---|---|
| `bootstrap.test.js` | `dayBlockBoot()`：點估計、固定種子、塊長規則、平日／假日、日曆缺天、缺值斷線不內插、台灣日界；`niceTicks()`；以及**覆蓋率模擬**——名目 95% 的區間實際涵蓋多少，並確認 UI 上寫的「30 天約 8 成」與模擬一致 |
| `profile.test.js` | 時段剖面與兩測點差異面板（30 天真實資料）、與 Node 獨立重算對照、CI 重畫不跳、指定單日時不畫假的區間、y 軸刻度、手機寬度沒有水平溢出、載入前提示不再叫人去已停更的 history 站 |
| `stale.test.js` | 來源「更新落後」時狀態列講明原因、不誤歸因成抓取失敗或感測器離線；狀態列的筆數算式對得起來 |
| `sim/block_length.js` | 不是通過／失敗的測試：不同塊長與天氣持續性下的覆蓋率表，是 `CLAUDE.md`「下一輪必修」第 2 項那張表的來源 |
| `helpers/harness.js` | 共用：本機伺服器（服務整個 repo）、找 Playwright、計分、STA 與環境部開放資料的模擬回應 |

## 已知的缺口

2026-09 以前有一套 154 項的回歸測試（金鑰儲存、記住的檢視、資料快取、來源掛掉時的訊息、
歷史檔抓取失敗的重試、檢視區間、指定日期、溯源面板、找附近的測站），
**只放在雲端容器的暫存區，容器回收時一起消失了**，沒有進 repo。
上面這些功能目前**沒有自動測試**；改到它們的時候要手動確認，最好順手補一個 `*.test.js`。
這個資料夾就是為了不再發生同樣的事。
