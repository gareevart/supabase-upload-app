# Workspace · Fly Sprites 2 pilot

This opt-in pilot binds one signed-in Supabase account to one
existing Sprite. The diagnostics and interactive shell have separate flags.
The server terminal syncs text files with the editor while connected.
Browser Linux and Vercel Sandbox retain their existing quotas. The owner can
also build a React project directly from the editor. There is
no public port or automatic provisioning.

## Setup

1. Use a dedicated, empty [Sprites 2](https://docs.fly.io/sprites/quickstart)
   VM with a durable disk, private URL and [automatic idle](https://docs.fly.io/sprites/concepts/lifecycle)
   enabled (10–60 seconds, default 30). Leave services empty or keep only the
   built-in authenticated HTTP route on port 8080 without a process or grants.
   Use the Fly API version `2026-12-01`.
   Record the Sprite name and ID. Recreating a Sprite requires rebinding it.
2. In Fly, set a [monthly spend limit](https://docs.fly.io/sprites/sprites-2/spend-limits)
   of at most $4 for this VM. The cap excludes cold storage and enforcement
   can lag. It cannot guarantee a zero bill for the organization. Configure
   the [outbound policy](https://docs.fly.io/sprites/sprites-2/egress-policies)
   below for package installs. For an offline shell use only the final
   deny rule. Empty rules allow internet access and fail the preflight.
3. Create a [token](https://docs.fly.io/sprites/sprites-2/scoped-tokens)
   restricted to the dedicated Sprite. The dashboard pilot uses the exact
   Sprite name with no expiry so subsequent sign-ins and deploys keep working.
   Verify its scope before storing it. Never use an unrestricted organization
   credential. Use write-only Vercel Secrets scoped to Production or a single trusted
   Preview branch. Never share these values with arbitrary branch previews.
   Redeploy after a change. Old deployments retain their credential until
   it expires or is revoked.

```json
{"rules":[
  {"domain":"registry.npmjs.org","action":"allow","methods":["GET","HEAD"]},
  {"domain":"pypi.org","action":"allow","methods":["GET","HEAD"]},
  {"domain":"files.pythonhosted.org","action":"allow","methods":["GET","HEAD"]},
  {"domain":"*","action":"deny"}
]}
```

| Variable | Value |
| --- | --- |
| `WORKSPACE_SPRITES_OWNER_ID` | Supabase user ID of the pilot owner |
| `WORKSPACE_SPRITE_NAME` | Lowercase Sprite name |
| `WORKSPACE_SPRITE_ID` | ID returned by Fly |
| `WORKSPACE_SPRITES_TOKEN` | Secret scoped token |
| `WORKSPACE_SPRITES` | `1` in a trusted Preview, `owner` in Production |
| `WORKSPACE_SPRITES_TERMINAL` | `1` to allow the owner to open a shell and build projects |

## Interactive terminal

Both environments require a signed-in owner. The Preview flag is ignored in
Production and vice versa. Keep the project backups for each environment
separate. The server disk belongs to the machine and is shared by all
deployments authorized for that machine. Avoid concurrent sessions.
The owner can execute arbitrary shell commands inside the dedicated Sprite.
Never share this machine with another customer or put credentials on its disk.

Open Workspace → Terminal → On server. The selector uses the existing
Terminal panel. It appears only after an owner-only capability check.
Selecting the server does not start it. **Connect to server** opens a new
metered Bash session. The project terminal stays mounted. Running a project
file returns to its own console. The shell uses HTTPS for npm and PyPI.
The network policy permits GET and HEAD on the three listed domains over
HTTP and HTTPS. It blocks other domains, including downloads from GitHub.
Use trusted packages. The allowlist does not validate install scripts.
Npm audit is off because it needs POST. Python packages install in the
user's persistent environment at `/home/sprite/.workspace-python`.

The browser makes a same-origin WebSocket request to
`/api/workspace-linux/sprites/terminal`. The Node.js route checks the
origin, owner and flags before upgrading. It checks the binding, disk,
budget and network policy before opening a [Fly exec session](https://docs.fly.io/sprites/api/2026-12-01/websockets/open-an-exec-session).
Credentials and the upstream session ID stay on the server. This requires
[Vercel Fluid compute](https://vercel.com/docs/functions/websockets).
A standalone Next.js dev server cannot perform the upgrade.

A shell session ends after 5 minutes without input or 60 minutes total.
Per-session limits are 1 MiB input and 8 MiB output. Resize events and
output do not extend idle time. Every 260 seconds the browser renews the
connection with a 20-second encrypted ticket and attaches to the same PTY
at its last output offset. It must pass authentication again. Limits carry
over. Network errors end the connection. Input is never replayed.
**Interrupt command** sends Ctrl+C to the foreground process in this
terminal. Applications can handle or ignore that signal.
Disconnect closes the shell connection. It does not guarantee that the
machine has stopped. Stop server affects all sessions on that machine.

## Project files

Only use a trusted project without embedded credentials. Connecting the
terminal also opts into two-way sync with `/home/sprite/workspace`. Text files
stay on the persistent disk after disconnection. Closing the connection
cancels pending browser requests. Wait for **Files synced** before leaving.
The editor checks for terminal changes every three seconds during a session.
Local edits trigger a check after 400 ms. File requests do not extend the
terminal idle deadline.

The same-origin owner-only POST at `/api/workspace-linux/sprites/sync`
checks the VM again before each operation and rejects a stopped machine.
A separate non-TTY exec runs the fixed Python 3 helper. Only stdin carries
project changes. The server validates the returned tree before forwarding it.
Limits are 100 files, 100 folders and 1 MiB of UTF-8 text in the editor.
Dependencies, build output, common image and font binaries, `.git`, `.env`
and private keys stay out of text sync. The preview can still bundle assets
from disk. This cannot detect secrets embedded in source. Other unsupported
binaries or links pause sync.

The first snapshot merges distinct paths without inferring deletions.
While connected, the common version stays in memory. Concurrent changes
to the same path pause sync. Keep a separate copy of the desired versions,
reconcile the originals and retry. A reconnect starts a fresh comparison.
Use caution with commands that edit files while a sync is in progress.
The helper checks prior contents before replacement, but shell processes
do not acquire the sync lock and a batch is not a filesystem transaction.

## Run a React project

Open a folder with an index.html and a package.json declaring React and
Vite. Select **Run project** in Files. No terminal or public port is needed.
The owner-only POST at `/api/workspace-linux/sprites/run` sends a filtered
snapshot of that project to a temporary directory. It can also pick up
local image and font files from matching directories on the machine. It
does not modify the terminal project. The build installs dependencies
with npm (lifecycle scripts disabled), reuses up to two dependency sets
keyed by manifest, lockfiles and Node version and runs a Vite build.
The guest command has a 120-second timeout. Only use trusted projects.
Vite config and plugins can run code on the machine.

The machine can idle after the build. An interactive copy stays in memory
in the Workspace tab, including after returning to the editor and after a
failed rebuild. **Refresh** builds the latest edits and resets app state on
success. Closing the preview, signing out or reloading drops the snapshot.
The same 2 MiB and offline restrictions as the terminal preview apply.

The owner can see the approximate monthly balance for this machine.
Metadata reads do not start it. The balance refreshes while visible and a
warning appears at 20% remaining. This is the machine cap before credits,
not the organization balance. Missing data is reported as unavailable.

## Preview a running Vite server

In an empty directory, run these commands once.

```sh
npm create vite@latest my-app -- --template react --no-interactive --no-immediate
cd my-app
npm install
npm run dev
```

Click **Preview** once Vite is listening on port 5173. Try the starter
counter. **Refresh** rebuilds from disk and resets app state. **Back to
terminal** returns to the same shell. After a server stop, a loaded preview remains interactive. To rebuild it,
use Files → Run project or restart Vite in the terminal. No public port or additional service is needed.

The owner-only POST to `/api/workspace-linux/sprites/preview` accepts only
an empty JSON object. It checks the running machine and matches the Vite
listener to a working directory under the workspace. A fixed guest helper
runs the project's Vite build in memory without writing dist. Project config
and plugins can execute inside the VM. Use trusted code. One HTML document
of at most 2 MiB is returned as private JSON. A sandboxed frame inside an
isolated wrapper renders it with inline scripts, styles and data assets.
It cannot use the Workspace origin. There is no proxy to arbitrary ports,
HMR, backend API forwarding or remote resource loading.

### Terminal smoke test

1. Check signed-out access and that a second account has no server selector.
   The owner should see only Files and Terminal in the primary navigation.
2. Check status before and after selecting On server. It must not wake the VM.
3. Connect. Run `pwd`, `node --version` and `stty size`. Resize, check
   `stty size` again and interrupt `sleep 10` with Ctrl+C.
4. Switch between the two consoles. Verify that each keeps its output and
   that the project budget and save status are hidden in the server view.
5. In a disposable project, wait for **Files synced**. Check an editor file
   with `cat`, then create a new text file in the shell and check Files.
   Edit that file in the editor and check the result with `cat`. Verify that
   `.env` and `node_modules` stay local. Try a concurrent edit and confirm
   that both versions survive and a retry requires explicit action.
6. Record `echo $$`, stay active across a connection renewal and confirm
   the same shell. Disconnect and verify the status independently.
7. Run a React project from Files with the machine stopped. Interact with
   it after auto-idle, edit and refresh. Repeat at mobile width.

## Diagnostic smoke test

Sign in on the selected deployment. In its browser console, use the
following helper. A status read does not wake the VM. Both `start` and
`probe` can start metered compute. Stop only the dedicated pilot VM.

```js
const pilot = async action => {
  const response = await fetch('/api/workspace-linux/sprites', action ? {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({action}),
  } : {cache: 'no-store'});
  return [response.status, await response.json()];
};
await pilot();
await pilot('start');
await pilot('probe'); // Node and npm version strings only
await pilot('stop');
await pilot();
```

Check for a stopped or suspended VM after cleanup. For 502 or 504, inspect
its status before retrying. A timed-out operation may have completed. A 409
means the binding or pilot requirements failed verification. A 429 means
the spending cap or a provider limit was reached. Check the Fly dashboard.
A second account should see 404. A signed-out request should return 401
when auth is available. An unconfigured deployment always returns 404.

To disable the pilot, stop the VM and verify its state, remove both flags and
the token from the selected environments, revoke the scoped token in Fly and redeploy. Disabling
the flag alone does not stop a VM or invalidate an earlier deployment's token.

## Offline checks

```sh
npm test -- --runInBand app/playground lib/workspace-runtime lib/playground app/api/playground app/api/workspace-linux app/auth/__tests__/withApiAuth.test.ts
```

The bridge test uses two local WebSockets. Fly responses are simulated.
No live credentials or VM are needed.
