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
