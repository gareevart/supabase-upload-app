export const codexVersion = "0.177.4";
export const codexArchivePath = "/@openai/codex/-/codex-" + codexVersion + "-linux-arm64.tgz";

// Installed in /run of the Ubuntu guest. Project files and secret keys are not
// used for launcher configuration. The helper listens only on local loopback.
export const codexGuestBridge = String.raw`
const {createServer} = require('node:http');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const portFile = process.argv[2];
const maxBody = 512 * 1024;
const server = createServer(async (req, res) => {
  if (!((req.method === 'GET' && req.url === '/status') ||
    (req.method === 'POST' && req.url === '/v1/responses'))) { res.writeHead(404).end(); return; }
  const parts = [];
  let bytes = 0;
  try {
    if (Number(req.headers['content-length'] || 0) > maxBody) {
      res.writeHead(413).end(); return;
    }
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > maxBody) { res.writeHead(413).end(); return; }
      parts.push(chunk);
    }
  } catch { res.writeHead(400).end(); return; }
  const child = spawn('/usr/bin/kwbox', ['vsock', 'connect', '18737'], {stdio: ['pipe', 'pipe', 'ignore']});
  const unavailable = () => {
    if (!res.headersSent) {
      res.writeHead(502, {'Content-Type': 'application/json'});
      res.end('{"error":{"message":"Workspace Codex bridge unavailable."}}');
    } else if (!res.writableEnded) res.destroy();
  };
  child.once('error', unavailable);
  child.stdin.on('error', unavailable);
  child.stdin.end(JSON.stringify({method: req.method, path: req.url, body: Buffer.concat(parts).toString('utf8')}) + '\n');
  let head = Buffer.alloc(0);
  let opened = false;
  res.once('close', () => {if (!res.writableEnded) child.kill();});
  res.on('drain', () => child.stdout.resume());
  child.stdout.on('data', chunk => {
    if (!opened) {
      const end = chunk.indexOf(10);
      const headerPart = end < 0 ? chunk : chunk.subarray(0, end);
      if (head.length + headerPart.length > 1024) { child.kill(); unavailable(); return; }
      head = Buffer.concat([head, headerPart]);
      if (end < 0) return;
      let meta;
      try { meta = JSON.parse(head.toString('utf8')); } catch { child.kill(); unavailable(); return; }
      if (!Number.isInteger(meta.status) || meta.status < 200 || meta.status > 599) {
        child.kill(); unavailable(); return;
      }
      res.writeHead(meta.status, {'Content-Type': meta.type === 'text/event-stream' ? 'text/event-stream' : 'application/json',
        'Cache-Control': 'no-store'});
      opened = true;
      chunk = chunk.subarray(end + 1);
    }
    if (chunk.length && !res.write(chunk)) child.stdout.pause();
  });
  child.once('close', code => {
    if (code !== 0 || !opened) unavailable();
    else if (!res.writableEnded) res.end();
  });
});
server.requestTimeout = 30000;
server.maxConnections = 8;
server.listen(0, '127.0.0.1', () => fs.writeFileSync(portFile, String(server.address().port), {mode: 0o600}));
`;

export const codexGuestLauncher = String.raw`#!/bin/bash
set -euo pipefail
version=${codexVersion}
arch=aarch64-unknown-linux-musl
data="$HOME/.local/share/gareev-workspace-codex"
dest="$data/$version"
tmp=$(mktemp -d)
pid=
prepared=0
cleanup() {
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  if [ "$prepared" -eq 1 ]; then
    printf '{"method":"POST","path":"/release"}\n' | /usr/bin/kwbox vsock connect 18737 >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
# Check the signed-in profile before downloading anything or starting a model.
printf '{"method":"GET","path":"/status"}\n' | /usr/bin/kwbox vsock connect 18737 > "$tmp/status" || true
if ! grep -q '^{"status":200,' "$tmp/status"; then
  status_body=$(sed -n '2p' "$tmp/status")
  if [ -n "$status_body" ]; then
    printf '%s\n' "$status_body" >&2
  else
    echo 'Codex could not check your Workspace session. Sign in and reload Workspace.' >&2
  fi
  exit 1
fi
model=$(sed -nE '2s/^\{"model":"([a-z0-9-]{1,64})"\}$/\1/p' "$tmp/status")
if [ -z "$model" ]; then
  echo 'Workspace did not return a Codex model. Reload Workspace and try again.' >&2
  exit 1
fi
# Luna's bundled profile requires Code Mode, which this narrow relay does
# not support. Use the same API model with Codex's direct local tools.
(
  umask 077
  cat > "$tmp/models.json" <<EOF
{
  "models": [
    {
      "slug": "$model",
      "display_name": "GPT-6 Luna",
      "default_reasoning_level": "low",
      "supported_reasoning_levels": [
        {
          "effort": "low",
          "description": "Light reasoning"
        },
        {
          "effort": "medium",
          "description": "Balanced reasoning"
        }
      ],
      "shell_type": "unified_exec",
      "visibility": "list",
      "supported_in_api": true,
      "priority": 0,
      "support_verbosity": false,
      "apply_patch_tool_type": "freeform",
      "truncation_policy": {
        "mode": "bytes",
        "limit": 12000
      },
      "experimental_supported_tools": [],
      "input_modalities": [
        "text"
      ],
      "include_apps_usage_instructions": false,
      "tool_mode": "direct",
      "use_responses_lite": false,
      "model_messages": {
        "instructions_template": "You are a coding assistant in Workspace. Inspect and edit the current project using local tools. Preserve existing user changes and verify your work."
      }
    }
  ]
}
EOF
)
if [ ! -x "$dest/bin/codex" ]; then
  mkdir -p "$data"
  free=$(df -Pk "$data" | awk 'NR==2 {print $4}')
  if [ -z "$free" ] || [ "$free" -lt 480000 ]; then
    echo 'The Ubuntu disk needs about 470 MiB free to install Codex.' >&2
    exit 1
  fi
  echo 'Downloading Codex for Linux ARM64 (about 152 MiB)…'
  # Keep the temporary archive on the same persistent disk, not in guest RAM.
  installDir=$(mktemp -d "$data/.install-XXXXXX")
  trap 'rm -rf "$installDir"; cleanup' EXIT
  archive="$installDir/codex.tgz"
  /run/kw-lower/bin/busybox wget -q -O "$archive" "http://npm.workspace.test${codexArchivePath}"
  printf '%s  %s\n' 'be39e4a4f7b466c4118094a29f782343ba719305f08cd2a5e890959dad5a013bab7a5cfbe9ece4b511af8e191963e4fc18afdb1ac8c588181502d397b759ccd5' "$archive" | sha512sum -c -
  mkdir "$installDir/binroot"
  tar -xzf "$archive" --strip-components=3 -C "$installDir/binroot" \
    "package/vendor/$arch/bin/codex" "package/vendor/$arch/codex-path/rg" "package/vendor/$arch/codex-resources/bwrap"
  rm "$archive"
  mv -T "$installDir/binroot" "$dest"
  rm -rf "$installDir"
  trap cleanup EXIT
fi
if [ ! -x /usr/local/bin/node ]; then
  echo 'Installing Node.js for the local Codex connection…'
  /bin/sh /run/gareev-workspace-install-node.sh
fi
/usr/local/bin/node /run/gareev-workspace-codex-bridge.cjs "$tmp/port" &
pid=$!
for i in $(seq 1 100); do
  [ -s "$tmp/port" ] && break
  kill -0 "$pid" 2>/dev/null || exit 1
  sleep 0.1
done
[ -s "$tmp/port" ] || { echo 'Local Codex bridge did not start.' >&2; exit 1; }
port=$(cat "$tmp/port")
export CODEX_HOME="$HOME/.config/gareev-workspace-codex"
mkdir -p "$CODEX_HOME"
printf '{"method":"POST","path":"/prepare"}\n' | /usr/bin/kwbox vsock connect 18737 >"$tmp/prepare" || true
if ! grep -q '^{"status":200,' "$tmp/prepare"; then
  echo 'Close the other Codex session before starting a new one.' >&2
  exit 1
fi
prepared=1
cd /workspace
"$dest/bin/codex" --sandbox workspace-write --ask-for-approval on-request \
  -c "model=\"$model\"" -c 'model_provider="workspace"' -c 'web_search="disabled"' \
  -c 'features.incremental_tools=false' -c 'features.incremental_tools_legacy=false' \
  -c "model_catalog_json=\"$tmp/models.json\"" \
  -c check_for_update_on_startup=false \
  -c 'model_providers.workspace.name="Workspace"' -c 'model_providers.workspace.wire_api="responses"' \
  -c 'model_providers.workspace.supports_websockets=false' \
  -c 'model_providers.workspace.requires_openai_auth=false' \
  -c "model_providers.workspace.base_url=\"http://127.0.0.1:$port/v1\"" "$@"
`;

export const codexShellRc = String.raw`
codex() { /bin/bash /run/gareev-workspace-codex.sh "$@"; }
`;

