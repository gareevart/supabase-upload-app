// The browser already has the site's Supabase session cookie. Let the route
// verify and refresh it rather than trying to obtain a second client-side token.
export function playgroundFetch(
  path: '/api/playground' | '/api/playground/session' | `/api/playground?runId=${string}`,
  options: RequestInit,
): Promise<Response> {
  return fetch(path, { ...options, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store' });
}
