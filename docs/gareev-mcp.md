# Gareev MCP over HTTPS

Connect to `https://gareev.work/mcp` using Streamable HTTP, OAuth 2.0 and automatic client registration. A signed-in Gareev account is sufficient. The client uses authorization code flow with PKCE S256 and no client secret.

## Reading published content

In Design Self Service, open **Settings → MCP → Add server → Gareev MCP**. In other clients, use the endpoint above, select OAuth, and leave authorization headers empty. Sign in to Gareev, verify the application or callback origin on the consent page, then allow reading. If signing up in a separate tab, complete email confirmation and return to the original sign-in window.

- `get_blog_posts` lists published titles, excerpts, links and slugs, with optional `limit` and `offset`.
- `get_blog_post` reads a published article by `slug`. For long articles, pass the returned `nextOffset` as `offset` until it is null.

Reader grants never include private posts, images, mailing lists, profiles, subscription information or writing. The public tools query the site as an anonymous Supabase reader, with an additional publication filter. Existing personal connections can be switched to this tool set by signing in again and saving the new tool selection.

## Client compatibility and consent

Registration accepts one exact HTTPS redirect URI, or a loopback HTTP URI for a local app. Redirect URIs cannot include credentials, fragments, or reserved OAuth response parameters. The server binds the URI to a signed client ID. Third-party clients appear by destination origin and always receive publication access. The two known clients have fixed names and exact callbacks. Only administrators using those clients may explicitly choose personal read-only access instead of the public tool set.

The scope is `mcp:read`. Readers use separate credentials and database records from personal grants. Codes expire in three minutes and are single use. Access tokens expire in ten minutes and refresh tokens rotate within a 30-day window. Revoke the current access or refresh token at the advertised revocation endpoint. A Supabase session is never shared with the MCP client.

Apply `migrations/20261212225000_gareev_mcp_readers.sql` before enabling reader access. Keep `migrations/20261204230000_gareev_mcp_oauth.sql` for personal grants. Run `node --import tsx --test scripts/test-gareev-mcp*.ts` for the protocol, tool, and credential tests.

## Administrator API keys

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
