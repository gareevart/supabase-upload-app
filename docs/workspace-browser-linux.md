# Workspace Browser Linux pilot

The Workspace terminal has a separate **Browser Linux** option in Preview and local
development. It does not replace the cloud runner or Linux terminal. Production is
off unless the server-side `WORKSPACE_BROWSER_LINUX` setting is exactly `1`.
Do not promote a test deployment over the live gareev.work alias.

Node 24 is required for development/build. `npm run dev` and `npm run build`
prepare the exact npm-pinned Unkernel bundle and a SHA-256-pinned Alpine image.
When invoking Next directly, run `npm run workspace:linux:assets` first.

1. Open `/projects/workspace`, select **Terminal → Browser Linux → Start Alpine**.
2. Select **Install Node.js and npm**, then run `node -v`, `npm -v` and
   `npm create @gravity-ui` in the terminal.
3. Create a text file in Alpine, stop the terminal, reload, reopen it and check
   that the file is still there. Also verify the cloud controls are unchanged.
4. Test on a physical iPhone with JSPI support before enabling production.

The SDK runs on a dedicated worker with one CPU and a local OPFS disk,
falling back to IndexedDB when OPFS is unavailable. The guest and editor
have separate file systems. The pilot does not expose arbitrary TCP or
publish guest ports. It reads public npm packages through a fixed HTTPS
target and signed Alpine packages through a fixed, read-only mirror route.
It has no access to the site's session, private package registries, or a
general network relay. Do not put secrets or irreplaceable files into the
pilot disk. Mobile tab suspension and clearing site data are still possible.

The distributable kernel and SDK have separate upstream license notices.
See https://github.com/pithings/unkernel/tree/b033dc7 and the matching npm
package. The distro image is not checked into this repository.
