/** @jest-environment node */
import { playgroundFetch } from '../request';

it('sends the direct same-origin session cookie for a run, with no extra bearer lookup', async () => {
  const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
  try {
    const options = { method: 'POST', body: '{"mode":"files"}' };
    await playgroundFetch('/api/playground', options);
    expect(spy).toHaveBeenCalledWith('/api/playground', {
      ...options, credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
    });
  } finally {
    spy.mockRestore();
  }
});
