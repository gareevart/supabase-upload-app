// Archive the mounted project, not the Ubuntu system disk. Include entries
// hidden from the editor (binary files and symlinks), but not package installs.
const encoder = new TextEncoder();
const MAX_RAW = 16 * 1024 ** 2;
const MAX_ARCHIVE = 2 * 1024 ** 2;
const MAX_ENTRIES = 50_000;
const dropped = new Set(['node_modules', '__pycache__', '.pnpm-store', '.next', '.cache', '.turbo', '.git', 'coverage', 'dist']);
export function isDependencyPath(path) {
  const parts = path.split('/');
  return parts.some(part => dropped.has(part)) || /(?:^|\/)\.yarn\/(?:cache|unplugged)(?:\/|$)/.test(path);
}
export function isGeneratedProjectPath(fs, path) {
  if (isDependencyPath(path)) return true;
  let current = '';
  const parts = path.split('/');
  for (const dir of parts) {
    if (!dir) continue;
    current += '/' + dir;
    if (fs.stat(current + '/pyvenv.cfg')?.type === 'file') return true;
  }
  return false;
}
const pathOK = path => typeof path === 'string' && path.length < 4096 &&
  path.split('/').every(segment => segment && segment !== '.' && segment !== '..' && !segment.includes('\0'));

function encode64(bytes) {
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
const decode64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

async function collect(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
      length += value.length;
      if (length > limit) throw new RangeError('Workspace archive too large');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function archiveProject(fs, internalEmptyRoots, projection) {
  const entries = [];
  const textPaths = new Set(projection?.files.map(file => file.name));
  const knownFolders = new Set(projection?.folders);
  let size = 0;
  const stack = [''];
  while (stack.length) {
    const dir = stack.pop();
    for (const {name, type, ino} of fs.readdir('/' + dir)) {
      const path = dir ? dir + '/' + name : name;
      const absolute = '/' + path;
      if (isDependencyPath(path) || (type === 'dir' && fs.stat(absolute + '/pyvenv.cfg')?.type === 'file')) continue;
      if (!dir && type === 'dir' && internalEmptyRoots?.get(path) === ino && !fs.readdir(absolute).length) continue;
      if (!pathOK(path) || entries.length >= MAX_ENTRIES) throw new RangeError('Workspace archive too large');
      const attr = fs.getattr(absolute);
      let data = null;
      if (type === 'dir') {
        stack.push(path);
        if (knownFolders.has(path) && (attr.mode & 0o1777) === 0o755) continue;
      }
      else if (type === 'symlink') data = fs.readlink(absolute);
      else if (type === 'file') {
        if (textPaths.has(path)) {
          if ((attr.mode & 0o1777) !== 0o644) entries.push([path, 'mode', attr.mode & 0o1777, null]);
          continue;
        }
        size += Math.ceil(Number(attr.size) / 3) * 4;
        if (size > MAX_RAW) throw new RangeError('Workspace archive too large');
        data = encode64(fs.readFile(absolute));
      } else throw new Error('Unsupported filesystem entry');
      size += encoder.encode(path).length + (type === 'symlink' ? encoder.encode(data).length : 0) + 40;
      if (size > MAX_RAW) throw new RangeError('Workspace archive too large');
      // Do not re-create setuid or setgid payloads from a backup.
      entries.push([path, type, attr.mode & 0o1777, data]);
    }
  }
  if (!entries.length) return null;
  const stream = new Blob([JSON.stringify(entries)]).stream().pipeThrough(new CompressionStream('gzip'));
  return encode64(await collect(stream, MAX_ARCHIVE));
}

export async function restoreProject(fs, value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_ARCHIVE / 3) * 4) throw new Error('Invalid archive');
  const stream = new Blob([decode64(value)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const entries = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(await collect(stream, MAX_RAW)));
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) throw new Error('Invalid archive');

  const seen = new Set();
  for (const record of entries) {
    if (!Array.isArray(record) || record.length !== 4) throw new Error('Invalid archive entry');
    const [path, type, mode, data] = record;
    if (!pathOK(path) || isDependencyPath(path) || seen.has(path) || !Number.isInteger(mode) || mode < 0 || mode > 0o1777 ||
        (type === 'dir' || type === 'mode' ? data !== null :
          !['file', 'symlink'].includes(type) || typeof data !== 'string')) {
      throw new Error('Invalid archive entry');
    }
    seen.add(path);
  }
  for (const [path, type, mode, data] of entries) {
    const absolute = '/' + path;
    const existing = fs.stat(absolute);
    const parent = absolute.slice(0, absolute.lastIndexOf('/')) || '/';
    if (fs.stat(parent)?.type !== 'dir') throw new Error('Invalid archive parent');
    if (type === 'dir') {
      if (!existing) fs.mkdir(absolute, mode);
      else if (existing.type === 'dir') fs.setattr(absolute, {mode});
      else throw new Error('Archive path collision');
    }
    if (type === 'file') {
      if (existing) throw new Error('Archive path collision');
      fs.writeFile(absolute, decode64(data), {mode});
    }
    if (type === 'mode') {
      if (existing?.type !== 'file') throw new Error('Archive path collision');
      fs.setattr(absolute, {mode});
    }
  }
  // Create links last; never traverse a symlink while extracting files.
  for (const [path, type, , data] of entries) {
    if (type === 'symlink') {
      const absolute = '/' + path;
      if (fs.stat(absolute) || fs.stat(absolute.slice(0, absolute.lastIndexOf('/')) || '/')?.type !== 'dir') {
        throw new Error('Archive path collision');
      }
      fs.symlink(absolute, data);
    }
  }
}
