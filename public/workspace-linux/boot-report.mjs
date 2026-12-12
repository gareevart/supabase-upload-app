const LOG_LIMIT = 64 * 1024;
const MIN_UPDATE_MS = 100;

// Keep boot output separate from the PTY. Only report data from this attempt;
// the journal never waits for the shell and never persists outside this tab.
export function createBootReport(emit) {
  const started = performance.now();
  let journal = '', truncated = false, timer, done = false;
  let lastDownload = -Infinity;
  let dirty = false;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (dirty) emit('boot-log', {text: journal, truncated});
    dirty = false;
  }
  function append(text) {
    if (done || !text) return;
    if (text.length > LOG_LIMIT) truncated = true;
    const plain = text.slice(-LOG_LIMIT)
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
    journal += plain;
    if (journal.length > LOG_LIMIT) {
      journal = journal.slice(-LOG_LIMIT);
      truncated = true;
    }
    dirty = true;
    if (timer === undefined) timer = setTimeout(flush, MIN_UPDATE_MS);
  }
  function step(name, bytes) {
    if (!done) emit('boot-stage', {step: name, ...bytes});
  }
  function onProgress(event) {
    if (event.stage === 'download') {
      const now = performance.now();
      if (event.done) {
        // The SDK signals "compile" before fetching a URL because compilation
        // streams alongside the download. Keep showing bytes until it ends.
        step('compile');
      } else if (now - lastDownload >= MIN_UPDATE_MS) {
        lastDownload = now;
        step('download', {loaded: event.loaded, total: event.total});
      }
    } else if (event.stage === 'memory') step('memory');
    else if (event.stage === 'instantiate' || event.stage === 'start') step('kernel');
  }
  function finish(error) {
    if (done) return;
    if (error !== undefined) append('\n' + String(error) + '\n');
    flush();
    done = true;
    if (error === undefined) emit('boot-duration', performance.now() - started);
  }

  return {step, onProgress, append, finish, get done() { return done; }};
}
