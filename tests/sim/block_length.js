/* 選 moving-block bootstrap 的塊長：不同天氣持續性（日效應 AR(1) 係數 φ）與區間長度下，
   名目 95% 區間的實際覆蓋率。這不是通過／失敗的測試，是 CLAUDE.md「下一輪必修」第 2 項
   那張表的來源——要改塊長規則之前，先改這裡重跑一次。

   設定：日效應 σ_day = 3、小時雜訊 σ = 1、真值 10；φ = 0.47 是 13580653094 實測日平均
   PM2.5 的 lag-1 自相關（2026-12-07 量測）。純 Node，不需要瀏覽器，約 15 秒。
   用法：node tests/sim/block_length.js */
function mulberry32(seed){ let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const U = mulberry32(777);
const norm = () => { let u = 0, v = 0; while (!u) u = U(); while (!v) v = U(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
const q = (a, p) => { const i = (a.length-1)*p, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi]-a[lo])*(i-lo); };

function mbbCI(days, L, B){                 // days: 日曆順序的陣列，每天 24 格
  const N = days.length, rnd = mulberry32(20260905), reps = new Float64Array(B);
  const nb = Math.ceil(N / L), starts = N - L + 1;
  for (let b = 0; b < B; b++){
    let S = 0, C = 0, taken = 0;
    for (let k = 0; k < nb && taken < N; k++){
      const s0 = Math.floor(rnd()*starts);
      for (let j = 0; j < L && taken < N; j++, taken++){
        const r = days[s0 + j]; for (let h = 0; h < 24; h++){ S += r[h]; C++; }
      }
    }
    reps[b] = S / C;
  }
  const a = Array.from(reps).sort((x,y) => x-y);
  return [q(a, .025), q(a, .975)];
}

const rows = [];
for (const D of [14, 30, 90]){
  for (const phi of [0, 0.47, 0.7]){
    const Ls = [1, 2, 3, 5, 7];
    const hit = Object.fromEntries(Ls.map(L => [L, 0]));
    const R = D === 90 ? 200 : 300;
    for (let k = 0; k < R; k++){
      const ds = []; let e = norm()*3;
      for (let d = 0; d < D; d++){
        if (d) e = phi*e + Math.sqrt(1 - phi*phi)*norm()*3;
        const r = new Float64Array(24); for (let h = 0; h < 24; h++) r[h] = 10 + e + norm(); ds.push(r);
      }
      for (const L of Ls){ if (L > D) continue; const [lo, hi] = mbbCI(ds, L, 1000); if (lo <= 10 && 10 <= hi) hit[L]++; }
    }
    rows.push({D, phi, ...Object.fromEntries(Ls.map(L => ['L' + L, (hit[L]/R*100).toFixed(0) + '%'])),
               'n^(1/3)': Math.round(Math.cbrt(D))});
  }
}
console.table(rows);
