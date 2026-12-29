# Workspace · Fly Sprites 2 pilot

This Preview-only diagnostic binds one signed-in Supabase account to one
existing Sprite. Browser Linux, the Vercel Sandbox terminal, Run, project
storage and their quotas are unchanged. The pilot has no UI, shell, file
sync, project upload, public port or automatic provisioning.

## Setup

1. Use a dedicated, empty [Sprites 2](https://docs.fly.io/sprites/quickstart)
   VM with a durable disk, private URL, no named services and automatic idle
   enabled (10–60 seconds, default 30). Use the Fly API version `2026-12-01`.
   Record the Sprite name and ID. Recreating a Sprite requires rebinding it.
2. In Fly, set a [monthly spend limit](https://docs.fly.io/sprites/sprites-2/spend-limits)
   of at most $4 for this VM. The cap excludes cold storage and enforcement
   can lag. It cannot guarantee a zero bill for the organization. Configure
   the [outbound policy](https://docs.fly.io/sprites/sprites-2/egress-policies)
   with exactly `{"rules":[{"domain":"*","action":"deny"}]}`. Empty rules
   allow internet access. The pilot never changes these settings.
3. Mint a short-lived [scoped token](https://docs.fly.io/sprites/sprites-2/scoped-tokens)
   for that Sprite with `read`, `start`, `stop` and `exec`. Keep the admin
   token out of the app. Set these **server-only** environment variables for
   the trusted Vercel Preview branch only, then redeploy that preview.

| Variable | Value |
| --- | --- |
| `WORKSPACE_SPRITES_OWNER_ID` | Supabase user ID of the pilot owner |
| `WORKSPACE_SPRITE_NAME` | Lowercase Sprite name |
| `WORKSPACE_SPRITE_ID` | ID returned by Fly |
| `WORKSPACE_SPRITES_TOKEN` | Secret scoped token |
| `WORKSPACE_SPRITES` | `1` to enable |

## Smoke test

Sign in on the selected Preview deployment. In its browser console, use the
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
when auth is available. Production always returns 404.

To disable the pilot, stop the VM and verify its state, remove the flag and
token from Preview, revoke the scoped token in Fly and redeploy. Disabling
the flag alone does not stop a VM or invalidate an earlier deployment's token.

## Offline checks

```sh
npm test -- --runInBand lib/workspace-runtime app/api/workspace-linux/sprites lib/playground app/api/playground app/api/workspace-linux app/auth/__tests__/withApiAuth.test.ts
```

These tests mock Fly and require no live credentials or VM.
