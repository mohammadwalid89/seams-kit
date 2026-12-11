#!/usr/bin/env bash
# product-lane stop cases, local Wrangler only (Queues, R2 multipart, mock model). One stack (ledger, frozen
# fault proxy, mock model, stream wrapper, Worker) per invocation; one JSONL + .exit per family (case x arm).
#   CASES="ai-mid-stream ..." ARMS="flag-only hand-written seams" RUNS=100 OUT=dir STACK=1 examples/product-lane/run-cases.sh
# Arm flag-only is the arm called platform-only in results/local-100 (renamed, same code).
# STACK lets several stacks run side by side (own ports, state and lock); give each its own CASES.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
out="${OUT:-$root/examples/product-lane/results/local}"
runs="${RUNS:-100}"
stack="${STACK:-0}"
cases=(q-mid-delivery q-retry r2-before-complete ai-mid-stream double-stop stop-before-start control-nostop control-r2-orphan control-unfenced-consumer q-effect-in-flight q-effect-past-bound r2-after-complete restart-mid-effect stop-during-create restart-past-bound)
arms=(flag-only hand-written seams)
if [[ -n ${CASES:-} ]]; then read -r -a cases <<<"$CASES"; fi
if [[ -n ${ARMS:-} ]]; then read -r -a arms <<<"$ARMS"; fi
scratch="$root/runs/product-lane-scratch-$stack"   # gitignored: Wrangler state, config, lock
mkdir -p "$out" "$scratch"
exec 9>"$scratch/run-cases.lock"
flock -n 9 || { echo "Stack $stack is already running" >&2; exit 1; }
export XDG_CONFIG_HOME="$scratch/config" WRANGLER_SEND_METRICS=false
mkdir -p "$XDG_CONFIG_HOME"
available=$(free -m | awk '/^Mem:/{print $7}')
[[ $available -ge 2000 ]] || { echo "Available memory is ${available} MB; need 2000 MB" >&2; exit 1; }

pids=()
mapfile -t ports < <(python3 - <<'PY'
import socket
s=[socket.socket() for _ in range(7)]
for x in s: x.bind(('127.0.0.1',0))
for x in s: print(x.getsockname()[1])
for x in s: x.close()
PY
)
wp=${ports[0]} jp=${ports[1]} pp=${ports[2]} xp=${ports[3]} mp=${ports[4]} sp=${ports[5]} ip=${ports[6]}
cleanup() {
  for pid in "${pids[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do for _ in {1..30}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep 0.2; done; kill -KILL -- "-$pid" 2>/dev/null || true; done
  rm -rf "$scratch/state-$stamp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready() { for _ in {1..120}; do curl --noproxy '*' --silent --fail --max-time 2 "$1" >/dev/null && return 0; sleep 0.5; done; echo "Not ready: $1" >&2; return 1; }

stamp=$(date -u +%Y%m%dT%H%M%SZ)-s$stack
setsid env JOB_PORT="$jp" JOB_LEDGER="$out/ledger-$stamp.jsonl" node packages/proof/lib/job-server.mjs >"$out/ledger-$stamp.log" 2>&1 & pids+=($!)
setsid env PROXY_PORT="$pp" UPSTREAM="http://127.0.0.1:$jp" node packages/proof/lib/faultproxy.mjs >"$out/proxy-$stamp.log" 2>&1 & pids+=($!)
setsid env MODEL_PORT="$mp" node examples/product-lane/test/mock-model.mjs >"$out/model-$stamp.log" 2>&1 & pids+=($!)
setsid env PROXY_PORT="$sp" UPSTREAM="http://127.0.0.1:$mp" node examples/product-lane/test/stream-proxy.mjs >"$out/stream-proxy-$stamp.log" 2>&1 & pids+=($!)
ready "http://127.0.0.1:$jp/jobs-all"
ready "http://127.0.0.1:$pp/_stats"
ready "http://127.0.0.1:$mp/_ready"
ready "http://127.0.0.1:$sp/_stream_stats"
setsid "$root/node_modules/.bin/wrangler" dev --config examples/product-lane/wrangler.jsonc --env test \
  --ip 127.0.0.1 --port "$wp" --inspector-port "$ip" --persist-to "$scratch/state-$stamp" \
  --var "JOB_SERVER:http://127.0.0.1:$pp" --var "MODEL_URL:http://127.0.0.1:$sp" --var "WITNESS_URL:http://127.0.0.1:$xp" \
  >"$out/worker-$stamp.log" 2>&1 & pids+=($!)
ready "http://127.0.0.1:$wp/llms.txt"

for case in "${cases[@]}"; do
  for arm in "${arms[@]}"; do
    fam="$case.$arm"
    [[ -e "$out/$fam.exit" ]] && continue
    file="$out/$fam.jsonl"
    for f in "$file" "$file.events.jsonl"; do [[ -e $f ]] && mv "$f" "$f.partial.$(date -u +%Y%m%dT%H%M%SZ)"; done
    code=0
    TARGET="http://127.0.0.1:$wp" JOB_URL="http://127.0.0.1:$jp" PROXY_URL="http://127.0.0.1:$pp" MODEL_LOG_URL="http://127.0.0.1:$mp" WITNESS_PORT="$xp" OUT="$file" CASE="$case" ARM="$arm" RUNS="$runs" \
      node examples/product-lane/test/run-cases.mjs >"$out/$fam.log" 2>&1 || code=$?
    printf '%s\n' "$code" >"$out/$fam.exit"
    echo "$fam exit $code"
  done
done
