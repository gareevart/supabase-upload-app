# Workspace shared-file preview

1. Sign in to the preview deployment and open Workspace in two browser contexts
   with the same account. Preview projects are stored separately from production.
2. Create a small text file, wait for **Saved to account**, and open the same file
   in both contexts. If the second context was open before creation, reload once.
3. Choose **Edit together** in both contexts. Type in both editors, then
   disconnect one context, edit in both contexts, and reconnect it.
4. Return to Terminal and read the file from `/workspace`. The guest is not restarted.

## Boundaries

- The first preview supports one shared text file per account at a time. It does
  not include invitations, agent identity, live cursors, or live tree operations.
- CodeMirror uses a Yjs document. The server commits merged edits with the same
  revision guard as saves from the ordinary editor. A private Supabase Realtime
  WebSocket sends revision notifications only; the client fetches the missing
  edits over HTTPS, including on reconnection. No timer polls a healthy socket.
- A terminal write to the same file or a conflicting ordinary workspace save
  stops the collaborative session rather than overwriting either copy. An
  unsent editor draft can be downloaded. An offline queue is also kept in the
  current tab's session storage within browser limits.
- The database stores the latest workspace and one bounded collaborative
  document, not a row per keystroke. Installed dependencies and generated files
  are not added to the shared file.
- Production does not expose this feature unless `WORKSPACE_COLLABORATION=1`.
