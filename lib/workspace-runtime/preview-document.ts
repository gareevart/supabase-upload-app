export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;

// The host puts this before all guest-controlled markup. Keep the iframe
// sandbox opaque (allow-scripts only), even when this policy is present.
export const PREVIEW_PREFIX = '<!doctype html><meta charset="utf-8">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
  "script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; " +
  "font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; " +
  'base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer">';
