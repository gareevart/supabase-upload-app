# Gareev MCP over HTTPS

Endpoint: `https://gareev.work/mcp` (stateless Streamable HTTP; no legacy SSE or OAuth discovery).

1. Sign in as a Gareev administrator. In **Profile → API keys**, create a dedicated key named exactly **Gareev MCP**.
2. Store the value as a secret named `GAREEV_MCP_API_KEY` in your local client environment. Do not put it in chat, a URL, or source control. Delete/revoke the key in Profile when you stop using it.
3. In a client that supports Streamable HTTP with a custom Bearer token, use the endpoint above and set `Authorization: Bearer <key>`. For Codex:

   ```toml
   [mcp_servers.gareev]
   url = "https://gareev.work/mcp"
   bearer_token_env_var = "GAREEV_MCP_API_KEY"
   ```

For a personal Claude connector, choose **No sign in** and add the **x-api-key** header to **Request headers**. Use the raw key (starting with `sk_`), without `Bearer`. Send only one credential header. Do not add an administrator key to a shared workspace.

Anonymous requests, another browser origin, non-admin accounts, and other API-key names are denied. Tools are read-only except draft creation; drafts cannot be published and mail cannot be sent. Subscriber tools omit addresses and consent tokens. Private posts, broadcasts, images and groups are restricted to the authenticated owner. The old stdio client is not changed.

Local transport and authorization contract tests: `node --import tsx --test scripts/test-gareev-mcp.ts`.

## Sign in from Claude without an API key

OAuth is served at **https://gareev.work/mcp** (without www). In Claude, set **Sign-in method: OAuth** and **OAuth client: Automatic registration (DCR)**. Do not add an Authorization or x-api-key header. Sign in to your existing Gareev administrator account and review the permissions before approving. If Claude cannot edit the previous key-based connector, remove it and add it with the same URL.

OAuth grants only `mcp:read`: list your posts and drafts, broadcast metadata, groups, and images. It cannot publish or create drafts, email subscribers, or query account-wide data. CLI credentials still expose the existing API-key tool set on both supported hosts.

In Design Self Service, add a custom server at **https://gareev.work/mcp** in Settings → MCP. Choose OAuth 2.0 and sign in. The editor registers a public client automatically. Review the read-only permissions for Design Self Service before proceeding.

The authorization server binds each client to exactly one preconfigured redirect URI (Claude or Design Self Service), issues one-use codes with PKCE S256, has ten-minute access tokens and a 30-day refresh window, rotates refresh tokens, and verifies the administrator role on exchanges and tool requests. Each token is valid only for the canonical MCP endpoint. Its revocation endpoint accepts the current refresh or access token. The existing Supabase login is used only to confirm the browser identity; Supabase session tokens are never passed to either client.

Deploy the additive migration `migrations/20261204230000_gareev_mcp_oauth.sql` before moving the alias. No Supabase OAuth-server toggle or app-registration credentials are required. The DCR metadata intentionally advertises automatic registration rather than Claude's published client identity. Run the contract and API-key regressions with `node --import tsx --test scripts/test-gareev-mcp*.ts`.
