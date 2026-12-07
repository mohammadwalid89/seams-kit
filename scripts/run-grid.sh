#!/usr/bin/env bash
# Run the complete local proof grid without a model. A finished .exit is the
# checkpoint; interrupted JSONL is kept as .partial and rerun from scratch.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
root=$PWD
out="${OUT:-$root/runs/toolkit-complete}"
mkdir -p "$out"
families=(double-stop lost-messages retries load outside-jobs outage rt1 rt1b rt2 rt3 rt4 rt5 rt6)
targets=(stoppable-agent omega-water restaurant-order-lane ticket-holds)
if [[ -n ${FAMILIES:-} ]]; then family_words=${FAMILIES//,/ }; read -r -a families <<<"$family_words"; fi
if [[ -n ${TARGETS:-} ]]; then read -r -a targets <<<"$TARGETS"; fi
[[ ${#families[@]} -gt 0 && ${#targets[@]} -gt 0 ]] || { echo "No targets or families selected" >&2; exit 2; }
for target in "${targets[@]}"; do
  case "$target" in stoppable-agent|omega-water|restaurant-order-lane|ticket-holds);; *) echo "Unknown target: $target" >&2; exit 2;; esac
done
lock_name=$(printf '%s\n' "${targets[@]}" | sort | tr '\n' '_')
exec 9>"$out/grid-runner-${lock_name}.lock"
flock -n 9 || { echo "Another grid runner is active for $lock_name" >&2; exit 1; }
export XDG_CONFIG_HOME="$out/config-$lock_name"
mkdir -p "$XDG_CONFIG_HOME"
declare -A config=(
  [stoppable-agent]=templates/stoppable-agent/wrangler.jsonc
  [omega-water]=templates/omega-water/wrangler.jsonc
  [restaurant-order-lane]=examples/restaurant-order-lane/wrangler.jsonc
  [ticket-holds]=examples/ticket-holds/wrangler.jsonc
)

worker_pid= ledger_pid= proxy_pid=
ports=()
port_free() { ! (echo >"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
pick_ports() {
  mapfile -t ports < <(python3 - <<'PY'
import socket
sockets=[]
for _ in range(3):
    s=socket.socket(); s.bind(('127.0.0.1',0)); sockets.append(s)
for s in sockets: print(s.getsockname()[1])
for s in sockets: s.close()
PY
  )
  for p in "${ports[@]}"; do port_free "$p" || { echo "Port $p was claimed" >&2; exit 1; }; done
}
stop_group() {
  local pid=${1:-}
  [[ -n $pid ]] || return 0
  kill -- "-$pid" 2>/dev/null || true
  for _ in {1..30}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep 0.2; done
  kill -KILL -- "-$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}
cleanup() {
  stop_group "$worker_pid"; worker_pid=
  stop_group "$proxy_pid"; proxy_pid=
  stop_group "$ledger_pid"; ledger_pid=
  local busy=0
  for p in "${ports[@]}"; do
    for _ in {1..30}; do port_free "$p" && break; sleep 0.2; done
    if ! port_free "$p"; then echo "Port $p remains occupied" >&2; busy=1; fi
  done
  return "$busy"
}
trap 'cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready() {
  local url=$1
  for _ in {1..120}; do
    curl --silent --fail --max-time 2 "$url" >/dev/null && return 0
    sleep 0.5
  done
  echo "Not ready: $url" >&2; return 1
}
start_worker() {
  # setsid makes the worker and its workerd children one cleanup unit.
  setsid "$root/node_modules/.bin/wrangler" dev --config "${config[$target]}" --env test \
    --ip 127.0.0.1 --port "$wp" --persist-to "$dir/state" \
    --var "JOB_SERVER:http://127.0.0.1:$pp" \
    >"$dir/worker.log" 2>&1 &
  worker_pid=$!
  ready "http://127.0.0.1:$wp/llms.txt"
}

for target in "${targets[@]}"; do
  dir="$out/grid-full-$target"
  mkdir -p "$dir"
  remaining=0
  for family in "${families[@]}"; do [[ -e "$dir/$family.exit" ]] || remaining=1; done
  [[ $remaining == 1 ]] || continue
  available=$(free -m | awk '/^Mem:/{print $7}')
  [[ $available -ge 3000 ]] || { echo "Available memory is ${available} MB; need 3000 MB" >&2; exit 1; }
  # One stack at a time, below the two-stack cap.
  pick_ports; wp=${ports[0]}; jp=${ports[1]}; pp=${ports[2]}
  setsid env JOB_PORT="$jp" JOB_LEDGER="$dir/ledger.jsonl" node packages/proof/lib/job-server.mjs >"$dir/ledger.log" 2>&1 & ledger_pid=$!
  setsid env PROXY_PORT="$pp" UPSTREAM="http://127.0.0.1:$jp" node packages/proof/lib/faultproxy.mjs >"$dir/proxy.log" 2>&1 & proxy_pid=$!
  ready "http://127.0.0.1:$jp/jobs-all"
  ready "http://127.0.0.1:$pp/_stats"
  start_worker
  for family in "${families[@]}"; do
    [[ -e "$dir/$family.exit" ]] && continue
    file="$dir/$family.jsonl"
    if [[ -e $file ]]; then mv "$file" "$file.partial.$(date -u +%Y%m%dT%H%M%SZ)"; fi
    if [[ $family == rt2 ]]; then
      stop_group "$worker_pid"; worker_pid=
      for _ in {1..30}; do port_free "$wp" && break; sleep 0.2; done
      port_free "$wp" || { echo "Worker port $wp remains occupied" >&2; exit 1; }
    fi
    # RT2 starts and restarts its own worker using this exact command.
    cmd="$root/node_modules/.bin/wrangler dev --config $root/${config[$target]} --env test --ip 127.0.0.1 --port $wp --persist-to $dir/state --var JOB_SERVER:http://127.0.0.1:$pp"
    code=0
    JOB_URL="http://127.0.0.1:$jp" PROXY_URL="http://127.0.0.1:$pp" \
      WRANGLER_CMD="$cmd" WRANGLER_LOG="$dir/rt2-worker.log" \
      node packages/proof/bin/seams-proof.mjs --target "http://127.0.0.1:$wp" \
      --families "$family" --arms contract33 --repeats 2 --out "$file" \
      >"$dir/$family.log" 2>&1 || code=$?
    printf '%s\n' "$code" >"$dir/$family.exit"
    if [[ $target == ticket-holds && $family == rt6 ]]; then
      disclosure_code=0
      node examples/ticket-holds/test/rt6-disclosure.mjs "$file" "http://127.0.0.1:$wp" >"$dir/rt6-disclosure.log" 2>&1 || disclosure_code=$?
      printf '%s\n' "$disclosure_code" >"$dir/rt6-disclosure.exit"
    fi
    if [[ $family == rt2 ]]; then
      for _ in {1..30}; do port_free "$wp" && break; sleep 0.2; done
      port_free "$wp" || { echo "RT2 worker port $wp remains occupied" >&2; exit 1; }
      start_worker
    fi
  done
  cleanup
  ports=()
done

printf '%-24s %-17s %5s %5s %5s %12s\n' target family rows pass fail inconclusive
for target in "${targets[@]}"; do
  for family in "${families[@]}"; do
    file="$out/grid-full-$target/$family.jsonl"
    node - "$target" "$family" "$file" <<'JS'
const fs=require('fs');
const [target,family,file]=process.argv.slice(2);
let rows=[];
if(fs.existsSync(file)) for(const line of fs.readFileSync(file,'utf8').split('\n').filter(Boolean)) {
  try { rows.push(JSON.parse(line)); } catch { rows.push({outcome:'invalid_json'}); }
}
const pass=rows.filter(r=>r.pass===true && (!r.outcome || r.outcome==='ran')).length;
const fail=rows.filter(r=>r.pass===false && (!r.outcome || r.outcome==='ran')).length;
console.log([target.padEnd(24),family.padEnd(17),String(rows.length).padStart(5),String(pass).padStart(5),String(fail).padStart(5),String(rows.length-pass-fail).padStart(12)].join(' '));
JS
  done
done
