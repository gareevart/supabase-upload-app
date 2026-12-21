# Workspace Browser Linux pilot: Ubuntu

Opening Workspace automatically boots **Browser Linux** on the same
project shown in the editor. Cloud preview and the cloud runner
remain available. Production Browser Linux is off unless the server setting
`WORKSPACE_BROWSER_LINUX` is exactly `1`.

This is Ubuntu Base 24.04.5 LTS (Noble, ARM64) with a minimal Unkernel init, not
Ubuntu Desktop or a cloud VM. The build verifies Canonical's archive and
creates a labelled EROFS image. It keeps that image uncompressed for
compatibility with the kernel's EROFS implementation; HTTP range reads
let the browser load the blocks it needs. The official Node.js ARM64 archive
also has a pinned SHA-256 and downloads on demand.

## Try it

1. Open `/projects/workspace`. Ubuntu starts without a click. **Start Ubuntu**
   remains available after **Stop** or a failed boot. The current boot stage
   is shown above the terminal; **Details** opens the kernel and runtime log,
   including the latest failed attempt. The journal is not stored or uploaded.
   A new Workspace starts with an empty project; existing drafts are restored. Create the first file
   from the file tree or directly in the terminal.
2. Run `cat /etc/os-release` to see Ubuntu, or `apt --version`.
3. Select **Install Node.js and npm**, then try `node -v`, `npm -v` or
   `npm create @gravity-ui`. The first install downloads about 58 MB.
4. Run `pwd` (it should print `/workspace`), then
   `mkdir -p src/empty && printf 'hello\n' > src/demo.txt`. Open
   `src/demo.txt` in the editor. Edit it and read it from the shell with
   `cat src/demo.txt`. The upstream mount can cache metadata for about one second.
5. Rename or remove the file either in the terminal or in the editor. Hide
   the terminal without stopping Ubuntu; opening it again keeps the session.
   Reloading the same tab restores the Workspace text draft.

The project is mounted over Unkernel 9p. The editor is a text view of that
mount, not a second copy that must be synchronized manually. **Run** for
JavaScript, TypeScript and Python in Browser Linux uses the same Ubuntu
session and file; install the relevant interpreter in the guest first.
HTML previews still use the cloud runner.

The editor shows up to 100 text files and 100 folders, with a 1 MiB text
limit. Binary files, symlinks and generated folders such as `node_modules`
are accessible to Linux but not projected into the editor draft. Keep
important files in source control: only the editor draft is restored on
reopening the session. OS-level installs are stored on the separate Ubuntu
disk; the Ubuntu disk is separate from the old Alpine disk. Browser-local
data does not migrate between origins.

## Use production project files locally

Local development uses the separate `preview` project by default. To use the
same account project as production, add `WORKSPACE_PROJECT_ENV=production` to
`.env.local` and restart the development server. Edits and deletions in the
local Workspace then save to the production project too. Remove the setting or
set it to `preview` and restart to return to the separate local project. This
override applies only to local development, not hosted preview deployments.

The shell is root **inside the guest** so APT does not need sudo. APT can read
official Ubuntu ARM64 packages from the fixed Noble mirror; standard package
signature verification is still enabled. Browser requests use the Preview
session only for same-origin assets and the fixed Ubuntu endpoint. The
public npm endpoint never receives browser cookies or guest credentials.
No arbitrary TCP, private registries or guest port
publication are provided. Do not use the local disk for irreplaceable files.

Node 24.20 or later is required by the pinned Unkernel SDK. `npm run dev` and `npm run build` prepare the
assets; run `npm run workspace:linux:assets` first if invoking Next directly.
On Linux x64 the build uses a pinned Debian erofs-utils package when
`mkfs.erofs` is not installed. On other build hosts install erofs-utils first.
The guest SDK and kernel notices are copied from the pinned npm package.

## Test Workspace Linux

```sh
npm run workspace:linux:assets
node --test scripts/tests/workspace-linux-*.test.mjs
```

The Workspace toolbar and Explorer controls use native Gravity UI size `l`.
Explorer uses the native Normalized List size `xl` for its file and folder
rows. Keep component sizes and visual tokens at their defaults unless an
override is approved; adapt the surrounding layout instead.

## Try Codex in the Ubuntu terminal

Sign in to the Workspace site and import an OpenAI API key in **Profile → API
Keys** if you haven't done so. Then enter `codex` in Ubuntu. The command opens
Codex in `/workspace`, the same folder shown in the editor.

The first launch downloads the pinned ARM64 package from npm (about 152 MiB)
and installs Node.js if it is missing. It verifies the official archive checksum.
Nothing is installed when Ubuntu starts. Codex uses its bundled bubblewrap
sandbox with Workspace write access and asks for approval when it needs to
escalate. The temporary empty sandbox mountpoints are not shown in the editor.

Only local text coding tools are enabled. A loopback helper sends inference
over vsock to the signed-in Workspace server, which forwards streaming
Responses requests to OpenAI using your saved key. The key never enters Linux.
There is no general internet access or site-key fallback. Usage is billed to
the OpenAI project attached to your key, subject to that project's limits.
There is also a small per-instance burst guard on the Workspace server.

Enabled in Preview and local development. Production requires a separate
`WORKSPACE_CODEX=1` opt-in. The existing import-key table is used; no new
database migration is required.
