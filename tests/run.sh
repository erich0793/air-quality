#!/usr/bin/env bash
# 跑 tests/ 底下全部的 *.test.js，彙總通過數。任一個檔案失敗，離開碼就是 1。
#   tests/run.sh              只印 NG 與每個檔案的「n/m 通過」
#   VERBOSE=1 tests/run.sh    每一項都印
#   SKIP_SIM=1 tests/run.sh   略過 bootstrap 的覆蓋率模擬（約 30 秒）
set -u
cd "$(dirname "$0")/.."

total_pass=0; total=0; failed=()
for f in tests/*.test.js; do
  echo "════════ $f ════════"
  out=$(node "$f" 2>&1); code=$?
  if [ -n "${VERBOSE:-}" ]; then
    echo "$out"
  else
    # NG 的項目、彙總行、未預期的錯誤一定要印出來
    echo "$out" | grep -E "^\s+NG |^[0-9]+/[0-9]+ 通過$|Error|找不到 Playwright" || true
  fi
  line=$(echo "$out" | grep -E "^[0-9]+/[0-9]+ 通過$" | tail -1)
  if [ -n "$line" ]; then
    p=${line%%/*}; rest=${line#*/}; t=${rest%% *}
    total_pass=$((total_pass + p)); total=$((total + t))
  fi
  [ "$code" -ne 0 ] && failed+=("$f")
done

echo
echo "════════ 合計 ${total_pass}/${total} 通過 ════════"
if [ ${#failed[@]} -gt 0 ]; then
  echo "失敗的檔案：${failed[*]}"
  exit 1
fi
