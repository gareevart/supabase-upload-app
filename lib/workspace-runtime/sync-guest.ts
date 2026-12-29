import {MAX_CODE_BYTES} from '../playground/input';
import {MAX_FILES, MAX_FOLDERS} from '../playground/workspace';
import {SYNC_EXCLUDED_NAMES, SYNC_EXCLUDED_SUFFIXES} from './sync';

export const SYNC_ROOT = '/home/sprite/workspace';

// Fixed program sent as a single argv item to python3 -I -c. All project data
// travels on stdin. Never interpret user-provided names as shell arguments.
// The lock serializes syncs. The shell can still change files, so compare
// again immediately before replacing or deleting each file. Exit 73 means
// conflict, 74 means the tree cannot be safely represented in the editor.
export const SYNC_GUEST = String.raw`
import sys, os, json, stat, fcntl, unicodedata
ROOT = sys.argv[1] if len(sys.argv) > 1 else '${SYNC_ROOT}'
LIMIT = ${MAX_CODE_BYTES}
MAX_FILES, MAX_FOLDERS = ${MAX_FILES}, ${MAX_FOLDERS}
DIR = object()
FLAGS = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
excluded = set(${JSON.stringify(SYNC_EXCLUDED_NAMES)})
suffixes = tuple(${JSON.stringify(SYNC_EXCLUDED_SUFFIXES)})

def ignored(name):
    n = unicodedata.normalize('NFC', name).lower()
    return n in excluded or n.startswith('.env.') or n.endswith(suffixes)

def check(ok, code=74):
    if not ok:
        sys.exit(code)

def validate(path):
    parts = path.split('/')
    check(len(parts) <= 10 and len(path.encode()) <= 240)
    for n in parts:
        check(n and n.strip() == n and not n.startswith('\ufeff') and not n.endswith('\ufeff'))
        check(n not in ('.','..') and not ignored(n))
        check(len(n.encode()) <= 100 and not any(
            c in '\\:"*?<>|' or unicodedata.category(c) in ('Cc','Cs') for c in n))

def root():
    fd = os.open('/', FLAGS)
    for n in ROOT.strip('/').split('/'):
        # The terminal creates this directory. Its disappearance is not
        # proof that every previously synchronized file was deleted.
        child = os.open(n, FLAGS, dir_fd=fd)
        os.close(fd)
        fd = child
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    return fd

def read(fd, name):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(name, flags, dir_fd=fd), 'rb') as file:
        info = os.fstat(file.fileno())
        check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= LIMIT)
        raw = file.read(info.st_size + 1)
        check(len(raw) == info.st_size, 73)
        check(b'\0' not in raw)
        return raw.decode(), info.st_mode & 0o777

def scan(fd, base=''):
    global total
    with os.scandir(fd) as entries:
        for i, entry in enumerate(entries):
            check(i < 2000)
            if ignored(entry.name):
                protected.add(base)
                continue
            name = entry.name
            path = base + '/' + name if base else name
            validate(path)
            if entry.is_dir(follow_symlinks=False):
                check(len(dirs) <= MAX_FOLDERS)  # includes root
                tree[path] = DIR
                dirs[path] = os.open(name, FLAGS, dir_fd=fd)
                scan(dirs[path], path)
            else:
                check(entry.is_file(follow_symlinks=False))
                check(len(modes) < MAX_FILES)
                tree[path], modes[path] = read(fd, name)
                total += len(tree[path].encode())
                check(total <= LIMIT)

def plan(changes):
    check(isinstance(changes, list) and len(changes) <= 400)
    seen = set()
    edits = {}
    for c in changes:
        path = c['path']
        validate(path)
        check(path not in seen)
        seen.add(path)
        if c['kind'] == 'folder':
            check(type(c['create']) is bool)
            old, new = (None, DIR) if c['create'] else (DIR, None)
        else:
            check(c['kind'] == 'file')
            old, new = c['before'], c['after']
            check(all(x is None or (isinstance(x, str) and '\0' not in x) for x in (old,new)))
        if tree.get(path) == new:
            continue
        check(tree.get(path) == old and path not in protected, 73)
        edits[path] = (old, new)
        if new is None:
            del tree[path]
        else:
            tree[path] = new
    return edits

def snapshot():
    files, folders, seen = [], [], set()
    size = 0
    for path, value in sorted(tree.items()):
        key = unicodedata.normalize('NFC',path).lower()
        check(key not in seen)
        seen.add(key)
        parent = path.rpartition('/')[0]
        check(not parent or tree.get(parent) is DIR, 73)
        if value is DIR:
            folders.append(path)
        else:
            files.append(dict(name=path, content=value))
            size += len(value.encode())
    check(len(files) <= MAX_FILES and len(folders) <= MAX_FOLDERS and size <= LIMIT)
    return json.dumps(dict(files=files, folders=folders, entry=files[0]['name'] if files else ''),
                      ensure_ascii=False, separators=(',',':')).encode()

def apply(edits):
    for path in sorted(edits):
        old, new = edits[path]
        parent, _, name = path.rpartition('/')
        fd = dirs[parent]
        if new is DIR:
            os.mkdir(name, 0o755, dir_fd=fd)
            dirs[path] = os.open(name, FLAGS, dir_fd=fd)
        elif new is not None:
            tmp = '.sync-' + os.urandom(16).hex()
            out = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd)
            try:
                with os.fdopen(out, 'wb') as file:
                    file.write(new.encode())
                    os.fchmod(file.fileno(), modes.get(path, 0o644))
                if old is None:
                    os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
                else:
                    check(read(fd, name)[0] == old, 73)
                    os.replace(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
                    tmp = None
            finally:
                if tmp:
                    os.unlink(tmp, dir_fd=fd)
    # Create destinations before removing sources. Never recursively delete.
    for path in sorted(edits, reverse=True):
        old, new = edits[path]
        if new is None:
            parent, _, name = path.rpartition('/')
            fd = dirs[parent]
            if old is DIR:
                os.rmdir(name, dir_fd=fd)
            else:
                check(read(fd, name)[0] == old, 73)
                os.unlink(name, dir_fd=fd)

try:
    changes = json.load(sys.stdin.buffer)['changes']
    dirs = {'': root()}
    tree, modes, protected, total = {}, {}, set(), 0
    scan(dirs[''])
    edits = plan(changes)
    result = snapshot()
    apply(edits)
    sys.stdout.buffer.write(result)
except (FileExistsError, FileNotFoundError, BlockingIOError):
    sys.exit(73)
except (OSError, ValueError, KeyError, TypeError, AttributeError):
    sys.exit(74)
`;
