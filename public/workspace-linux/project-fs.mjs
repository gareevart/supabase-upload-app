// The 9p mount is the filesystem. The editor only projects text files from it;
// generated, binary and symlink entries remain usable from Linux.
const excluded = new Set(['.git', 'node_modules', '.next', '.cache', '__pycache__', 'coverage', 'dist']);
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const encoder = new TextEncoder();
const maxBytes = 1024 * 1024;
const maxEntries = 100;

export function validProjectPath(path) {
  return typeof path === 'string' && path.length <= 240 && encoder.encode(path).length <= 240 &&
    path.split('/').length <= 10 && path.split('/').every(part =>
      part && part === part.trim() && part !== '.' && part !== '..' &&
      !/[\\/:"*?<>|\p{Cc}\p{Cs}]/u.test(part) && encoder.encode(part).length <= 100);
}

export function createProjectFs(MemoryFs, seed) {
  // The Workspace PTY runs as guest UID 0. MemoryFs defaults to UID 1000,
  // which is unmapped inside its Codex user namespace. Give new Workspace
  // inodes the guest owner, without broadening modes or changing other mounts.
  class WorkspaceFs extends MemoryFs {
    constructor() {
      super();
      this.assignGuestOwner('/');
    }
    assignGuestOwner(path) {
      this.setattr(path, {uid: 0, gid: 0});
    }
    create(path, mode) {
      const file = super.create(path, mode);
      this.assignGuestOwner(path);
      return file;
    }
    mkdir(path, mode) {
      super.mkdir(path, mode);
      this.assignGuestOwner(path);
    }
    mkdirp(path, options) {
      let current = '';
      for (const part of path.split('/').filter(Boolean)) {
        current += '/' + part;
        if (!this.stat(current)) this.mkdir(current, options?.mode ?? 0o755);
      }
      return super.mkdirp(path, options);
    }
    writeFile(path, content, options) {
      const before = this.stat(path);
      super.writeFile(path, content, options);
      if (before?.type !== 'file') this.assignGuestOwner(path);
    }
  }
  const fs = new WorkspaceFs();
  for (const path of seed.folders) {
    if (validProjectPath(path)) fs.mkdirp('/' + path);
  }
  for (const {name, content} of seed.files) {
    if (validProjectPath(name) && typeof content === 'string') fs.writeFile('/' + name, content);
  }
  return fs;
}

export function projectSnapshot(fs, known = {files: [], folders: []}, internalEmptyRoots = new Map()) {
  const files = [], folders = [];
  const visible = new Set([...known.folders, ...known.files.map(({name}) => name), ...(known.hidden ?? [])]);
  // Keep track of previously editable paths now occupied by binary data or
  // links. Sync must not interpret an omitted path as a confirmed deletion.
  const hidden = [];
  function hide(path) {
    if (visible.has(path)) hidden.push(path);
  }
  const seen = new Set();
  let remaining = maxBytes;
  let limited = false;
  function visit(dir) {
    const sorted = fs.readdir('/' + dir).map(({name, type}) => ({name, type, path: dir ? dir + '/' + name : name}));
    sorted.sort((a, b) => Number(visible.has(b.path)) - Number(visible.has(a.path)) || a.path.localeCompare(b.path));
    for (const {name, type, path} of sorted) {
      if (!validProjectPath(path) || (excluded.has(name) && !visible.has(path))) continue;
      if (!dir && type === 'dir' && internalEmptyRoots.has(path) &&
        fs.getattr('/' + path).ino === internalEmptyRoots.get(path) && !fs.readdir('/' + path).length) continue;
      const key = path.normalize('NFC').toLowerCase();
      if (seen.has(key)) { limited = true; continue; }
      if (type === 'dir') {
        if (folders.length >= maxEntries) { limited = true; continue; }
        seen.add(key);
        folders.push(path);
        visit(path);
      } else if (type === 'file') {
        const size = Number(fs.getattr('/' + path).size);
        if (files.length >= maxEntries || size > remaining) { limited = true; continue; }
        const bytes = fs.readFile('/' + path);
        if (bytes.includes(0)) { hide(path); continue; }
        let content;
        try { content = decoder.decode(bytes); } catch { hide(path); continue; }
        remaining -= bytes.byteLength;
        seen.add(key);
        files.push({name: path, content});
      } else hide(path);
    }
  }
  visit('');
  return {files, folders, limited, ...(hidden.length ? {hidden} : {})};
}

export function editProject(fs, edit) {
  if (!validProjectPath(edit.path)) throw new Error('Invalid project path');
  const source = '/' + edit.path;
  const existing = fs.stat(source);
  const parent = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
  function checkDestination(path, from) {
    const dir = parent(path);
    const key = path.slice(path.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
    if (fs.readdir(dir).some(({name}) =>
      (dir === '/' ? '/' + name : dir + '/' + name) !== from && name.normalize('NFC').toLowerCase() === key)) {
      throw new Error('Target already exists');
    }
  }
  function guardFile() {
    if (existing?.type !== 'file' || Number(existing.size) > maxBytes ||
        decoder.decode(fs.readFile(source)) !== edit.before) throw new Error('File changed in Linux');
  }
  switch (edit.kind) {
    case 'write':
      if (typeof edit.content !== 'string' || encoder.encode(edit.content).length > maxBytes) throw new Error('File is too large');
      if (edit.before === null) checkDestination(source);
      else guardFile();
      if (!existing) { fs.writeFile(source, edit.content); break; }
      // Replace the inode atomically: Unkernel's 9p client can otherwise
      // re-use stale cached bytes after a host-side edit changes file size.
      {
        const temp = parent(source).replace(/\/$/, '') + '/.workspace-' + crypto.randomUUID();
        fs.writeFile(temp, edit.content, {mode: existing.mode});
        try { fs.rename(temp, source); }
        finally { fs.rm(temp, {force: true}); }
      }
      break;
    case 'mkdir':
      checkDestination(source);
      fs.mkdir(source, 0o755);
      break;
    case 'rename':
      if (!validProjectPath(edit.to)) throw new Error('Invalid destination');
      if (source === '/' + edit.to) break;
      if (existing?.type !== (edit.directory ? 'dir' : 'file')) throw new Error('Source no longer exists');
      if (!edit.directory) guardFile();
      checkDestination('/' + edit.to, source);
      fs.rename(source, '/' + edit.to);
      break;
    case 'remove':
      if (edit.directory) {
        if (existing?.type !== 'dir') throw new Error('Folder no longer exists');
        // Only remove the entries the user could see when confirming deletion.
        const entries = [];
        function collect(path) {
          for (const child of fs.readdir(path)) {
            const next = path + '/' + child.name;
            if (!edit.expected.includes(next.slice(1))) throw new Error('Folder contains additional Linux files');
            if (child.type === 'dir') collect(next);
            else if (child.type !== 'file' || Number(fs.getattr(next).size) > maxBytes ||
              decoder.decode(fs.readFile(next)) !== edit.contents[next.slice(1)]) throw new Error('Folder changed in Linux');
            entries.push({path: next, directory: child.type === 'dir'});
          }
        }
        collect(source);
        for (const {path, directory} of entries) fs.remove(path, directory);
      } else guardFile();
      // MemoryFs.rm is silent. Use the mount operation so onChange schedules
      // an account backup even when the last file was just removed.
      fs.remove(source, edit.directory);
      break;
    default:
      throw new Error('Unknown project edit');
  }
}


// Codex bind-mounts these reserved locations read-only. bubblewrap cannot
// create a missing target inside the 9p mount after it enters its namespace.
// Provide only missing, empty mountpoints for the lifetime of one Codex run.
export function codexSandboxRoots(fs) {
  const owned = new Map();
  let busy = false;
  function release() {
    for (const [name, inode] of owned) {
      const path = '/' + name;
      const current = fs.stat(path);
      if (current?.type === 'dir' && current.ino === inode && !fs.readdir(path).length) {
        fs.remove(path, true);
      }
    }
    owned.clear();
    busy = false;
  }
  return {
    owned,
    acquire() {
      if (busy) return false;
      busy = true;
      try {
        for (const name of ['.git', '.agents', '.codex', '.aws']) {
          const path = '/' + name;
          if (fs.stat(path)) continue;
          fs.mkdir(path, 0o755);
          owned.set(name, fs.getattr(path).ino);
        }
        return true;
      } catch {
        release();
        return false;
      }
    },
    release,
  };
}
