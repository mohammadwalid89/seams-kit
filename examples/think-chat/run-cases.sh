#!/usr/bin/env bash
# Think 0.25.0 stop cases, local Wrangler only, mock model. One stack (ledger, fault proxy, Worker)
# for the whole run; one JSONL + .exit per family (case x arm). Fixed seeds and counts.
#   CASES="stream-mid ..." ARMS="think-native seams seams-pkg" RUNS=20 OUT=dir [SCRATCH=dir] examples/think-chat/run-cases.sh
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
out="${OUT:-$root/examples/think-chat/results/local}"
runs="${RUNS:-20}"
cases=(stream-mid stream-ignore-abort before-turn tool-continuation outside-job alarm workflow evict-rerun evict-during-stop pre-request double-stop control-nostop control-evict-rerun)
arms=(think-native seams)
if [[ -n ${CASES:-} ]]; then read -r -a cases <<<"$CASES"; fi
if [[ -n ${ARMS:-} ]]; then read -r -a arms <<<"$ARMS"; fi
scratch="${SCRATCH:-$root/runs/think-chat-scratch}"   # gitignored: Wrangler state, config, lock (SCRATCH= for parallel stacks)
mkdir -p "$out" "$scratch"
exec 9>"$scratch/run-cases.lock"
flock -n 9 || { echo "Another run-cases is active for $out" >&2; exit 1; }
export XDG_CONFIG_HOME="$scratch/config" WRANGLER_SEND_METRICS=false
mkdir -p "$XDG_CONFIG_HOME"
available=$(free -m | awk '/^Mem:/{print $7}')
[[ $available -ge 3000 ]] || { echo "Available memory is ${available} MB; need 3000 MB" >&2; exit 1; }

pids=()
ports=()
port_free() { ! (echo >"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
mapfile -t ports < <(python3 - <<'PY'
import socket
s=[socket.socket() for _ in range(4)]
for x in s: x.bind(('127.0.0.1',0))
for x in s: print(x.getsockname()[1])
for x in s: x.close()
PY
)
wp=${ports[0]} jp=${ports[1]} pp=${ports[2]} xp=${ports[3]}
cleanup() {
  for pid in "${pids[@]}"; do kill -- "-$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do for _ in {1..30}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep 0.2; done; kill -KILL -- "-$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready() { for _ in {1..120}; do curl --noproxy '*' --silent --fail --max-time 2 "$1" >/dev/null && return 0; sleep 0.5; done; echo "Not ready: $1" >&2; return 1; }

stamp=$(date -u +%Y%m%dT%H%M%SZ)
setsid env JOB_PORT="$jp" JOB_LEDGER="$out/ledger-$stamp.jsonl" node packages/proof/lib/job-server.mjs >"$out/ledger-$stamp.log" 2>&1 & pids+=($!)
setsid env PROXY_PORT="$pp" UPSTREAM="http://127.0.0.1:$jp" node packages/proof/lib/faultproxy.mjs >"$out/proxy-$stamp.log" 2>&1 & pids+=($!)
ready "http://127.0.0.1:$jp/jobs-all"
ready "http://127.0.0.1:$pp/_stats"
setsid "$root/node_modules/.bin/wrangler" dev --config examples/think-chat/wrangler.jsonc --env test \
  --ip 127.0.0.1 --port "$wp" --persist-to "$scratch/state-$stamp" \
  --var "JOB_SERVER:http://127.0.0.1:$pp" --var "WITNESS_URL:http://127.0.0.1:$xp" \
  >"$out/worker-$stamp.log" 2>&1 & pids+=($!)
ready "http://127.0.0.1:$wp/llms.txt"

for case in "${cases[@]}"; do
  for arm in "${arms[@]}"; do
    fam="$case.$arm"
    [[ -e "$out/$fam.exit" ]] && continue
    file="$out/$fam.jsonl"
    for f in "$file" "$file.events.jsonl"; do [[ -e $f ]] && mv "$f" "$f.partial.$(date -u +%Y%m%dT%H%M%SZ)"; done
    code=0
    TARGET="http://127.0.0.1:$wp" JOB_URL="http://127.0.0.1:$jp" WITNESS_PORT="$xp" OUT="$file" CASE="$case" ARM="$arm" RUNS="$runs" \
      node examples/think-chat/test/run-cases.mjs >"$out/$fam.log" 2>&1 || code=$?
    printf '%s\n' "$code" >"$out/$fam.exit"
    echo "$fam exit $code"
  done
done
node examples/think-chat/test/summarize.mjs "$out"
