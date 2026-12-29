// A Workspace ZIP contains regular files and folders only. The central directory
// is checked before any content is inflated. File data is read on demand so
// excluded directories (e.g. node_modules) never need to be unpacked.
export type TransferItem = {path: string; size: number; read?: () => Promise<Uint8Array>};
const MAX_PACKED = 4 * 1024 ** 2;
const MAX_RECORDS = 4096;
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const invalid = (): never => { throw new Error('invalidArchive'); };
const tooLarge = (): never => { throw new Error('projectTooLarge'); };

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ -1) >>> 0;
}

// Never trust a compressed file's declared size. Limit both the input per
// transform and the cumulative output, including for forged size headers.
async function inflate(data: Uint8Array<ArrayBuffer>, expected: number) {
  let offset = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= data.length) return controller.close();
      controller.enqueue(data.subarray(offset, offset + 1024));
      offset += 1024;
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const result = new Uint8Array(expected);
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > expected) return tooLarge();
      result.set(value, size - value.length);
    }
    if (size !== expected) return invalid();
    return result;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function zipItems(source: File): Promise<TransferItem[]> {
  if (source.size > MAX_PACKED) return tooLarge();
  const bytes = new Uint8Array(await source.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const u16 = (pos: number) => view.getUint16(pos, true);
  const u32 = (pos: number) => view.getUint32(pos, true);
  const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  let end = bytes.length - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && !(u32(end) === END && end + 22 + u16(end + 20) === bytes.length)) end--;
  if (end < minimum || u32(end + 4) !== 0 || u16(end + 8) !== u16(end + 10)) return invalid();
  const count = u16(end + 10);
  const start = u32(end + 16);
  if (count > MAX_RECORDS) return tooLarge();
  if (start + u32(end + 12) !== end) return invalid();

  const items: TransferItem[] = [];
  let pos = start;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== CENTRAL || u16(pos + 34) !== 0) return invalid();
    const flags = u16(pos + 8);
    const method = u16(pos + 10);
    const crc = u32(pos + 16);
    const packed = u32(pos + 20);
    const size = u32(pos + 24);
    const length = u16(pos + 28);
    const mode = u32(pos + 38) >>> 28;
    const local = u32(pos + 42);
    const name = pos + 46;
    pos = name + length + u16(pos + 30) + u16(pos + 32);
    if (!length || pos > end || local + 30 > start || u32(local) !== LOCAL ||
        u16(local + 26) !== length || u16(local + 6) !== flags || u16(local + 8) !== method) return invalid();
    const offset = local + 30 + length + u16(local + 28);
    if (offset + packed > start || (method === 0 && size !== packed)) return invalid();
    if (!(flags & 8) && (u32(local + 14) !== crc || u32(local + 18) !== packed || u32(local + 22) !== size)) {
      return invalid();
    }
    const raw = text.decode(bytes.subarray(name, name + length));
    if (raw !== text.decode(bytes.subarray(local + 30, local + 30 + length))) return invalid();
    const directory = raw.endsWith('/');
    if ((flags & ~0x080e) || (method !== 0 && method !== 8) ||
        (mode && mode !== (directory ? 4 : 8))) throw new Error('unsupportedFiles');
    if (directory) {
      if (size) return invalid();
      items.push({path: raw.slice(0, -1), size});
    } else {
      items.push({path: raw, size, read: async () => {
        const data = bytes.subarray(offset, offset + packed);
        const content = method === 0 ? data : await inflate(data, size);
        if (crc32(content) !== crc) return invalid();
        return content;
      }});
    }
  }
  if (pos !== end) return invalid();
  return items;
}

// STORE keeps export fast for the at-most-1 MiB of text. UTF-8 path names,
// explicit directories, and CRCs make these standard ZIPs portable.
export function projectZip(entries: {path: string; content?: string}[]): Blob {
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  let centralSize = 0;
  for (const {path, content} of entries) {
    const directory = content === undefined;
    const name = encoder.encode(directory ? path + '/' : path);
    const data = encoder.encode(content ?? '');
    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, CENTRAL, true);
    record.setUint16(4, 20, true);
    record.setUint16(6, 20, true);
    record.setUint16(8, 0x800, true);
    record.setUint16(14, 33, true); // January 1, 1980 (minimum DOS date).
    record.setUint32(16, crc32(data), true);
    record.setUint32(20, data.length, true);
    record.setUint32(24, data.length, true);
    record.setUint16(28, name.length, true);
    record.setUint32(38, directory ? 16 : 0, true);
    record.setUint32(42, offset, true);
    const header = new DataView(record.buffer.slice(2, 32));
    header.setUint32(0, LOCAL, true);
    local.push(header, name, data);
    central.push(record, name);
    offset += header.byteLength + name.length + data.length;
    centralSize += record.byteLength + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], {type: 'application/zip'});
}
