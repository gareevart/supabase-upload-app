import {PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';

// The preview's own CSP limits subresources but does not stop it navigating
// itself. A trusted wrapper also enforces frame-src 'none' on those navigations.
// Only the nested opaque sandbox runs project scripts.
export function wrapPreview(html: string) {
  const source = html.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  return PREVIEW_PREFIX + '<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>' +
    '<iframe title="Vite" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="' + source + '"></iframe>';
}
