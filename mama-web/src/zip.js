// Small ZIP reader with hard limits (no third-party dependency).
// Uses the runtime's DecompressionStream and counts REAL output bytes, not the sizes the ZIP claims.
export class ZipError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const bad = () => new ZipError("That ZIP file could not be opened.");

async function inflate(data, limit) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new ZipError("Uncompressed website is too large.", 413); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

export async function readZip(buf, { maxFiles, maxBytes }) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let end = buf.length - 22;
  const stop = Math.max(0, end - 65535);
  while (end >= stop && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop || end < 0) throw bad();
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError("ZIP64 archives are not supported.");
  if (count > maxFiles * 2) throw new ZipError(`ZIP may contain at most ${maxFiles} files.`);

  const files = [];
  const seen = new Set();
  let total = 0;
  try {
    for (let i = 0; i < count; i++) {
      if (v.getUint32(at, true) !== 0x02014b50) throw bad();
      const flags = v.getUint16(at + 8, true);
      const method = v.getUint16(at + 10, true);
      const packed = v.getUint32(at + 20, true);
      const nameLen = v.getUint16(at + 28, true);
      const skip = v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      const local = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(buf.subarray(at + 46, at + 46 + nameLen));
      at += 46 + nameLen + skip;
      if (name.endsWith("/")) continue;
      if (flags & 1) throw new ZipError("Password-protected ZIPs are not supported.");
      if (seen.has(name)) throw new ZipError("ZIP contains duplicate files.");
      seen.add(name);
      if (files.length >= maxFiles) throw new ZipError(`ZIP may contain at most ${maxFiles} files.`);
      if (v.getUint32(local, true) !== 0x04034b50) throw bad();
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      if (start + packed > buf.length) throw bad();
      const raw = buf.subarray(start, start + packed);
      let data;
      if (method === 0) data = raw;
      else if (method === 8) data = await inflate(raw, maxBytes - total);
      else throw new ZipError("Unsupported ZIP compression method.");
      total += data.byteLength;
      if (total > maxBytes) throw new ZipError("Uncompressed website is too large.", 413);
      files.push([name, data]);
    }
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw bad();
  }
  return files;
}
