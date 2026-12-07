# Workspace Browser Linux pilot: Ubuntu

The Workspace terminal provides a separate **Browser Linux** mode in Vercel
Preview and local development. The cloud runner and cloud terminal are
unchanged. Production is off unless the server setting
`WORKSPACE_BROWSER_LINUX` is exactly `1`.

This is Ubuntu Base 24.04.5 LTS (Noble, ARM64) with a minimal Unkernel init, not
Ubuntu Desktop or a cloud VM. The build verifies Canonical's archive and
creates a labelled EROFS image. It keeps that image uncompressed for
compatibility with the kernel's EROFS implementation; HTTP range reads
let the browser load the blocks it needs. The official Node.js ARM64 archive
also has a pinned SHA-256 and downloads on demand.

## Try it

1. Open `/projects/workspace`, choose **Terminal → Browser Linux → Start Ubuntu**.
2. Run `cat /etc/os-release` to see Ubuntu, or `apt --version`.
3. Select **Install Node.js and npm**, then try `node -v`, `npm -v` or
   `npm create @gravity-ui`. The first install downloads about 58 MB.
4. Create a file inside the terminal, stop it, reload the same URL and check
   the file. The Ubuntu disk is separate from the old Alpine disk; changing
   deployments does not migrate browser-local data between origins.

The shell is root **inside the guest** so APT does not need sudo. APT can read
official Ubuntu ARM64 packages from the fixed Noble mirror; standard package
signature verification is still enabled. Browser requests use the Preview
session only for same-origin assets and the fixed Ubuntu endpoint. The
public npm endpoint never receives browser cookies or guest credentials.
No arbitrary TCP, private registries, project file sync or guest port
publication are provided. Do not use the local disk for irreplaceable files.

Node 24 is required to build. `npm run dev` and `npm run build` prepare the
assets; run `npm run workspace:linux:assets` first if invoking Next directly.
On Linux x64 the build uses a pinned Debian erofs-utils package when
`mkfs.erofs` is not installed. On other build hosts install erofs-utils first.
The guest SDK and kernel notices are copied from the pinned npm package.
