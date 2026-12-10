// Browsers' MediaRecorder writes WebM files without a duration, so players show no length
// and seeking is unreliable. This patches a Duration element into the file's Segment Info.
const ID_SEGMENT = 0x18538067, ID_INFO = 0x1549a966, ID_DURATION = 0x4489, ID_TIMESCALE = 0x2ad7b1, ID_CLUSTER = 0x1f43b675;

function vint(b, pos, isId) {
  const first = b[pos];
  if (first === undefined) throw new Error('eof');
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8) throw new Error('bad vint');
  let val = isId ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) { val = val * 256 + b[pos + i]; if (b[pos + i] !== 0xff) allOnes = false; }
  return { val, len, unknown: !isId && allOnes };
}
function sizeBytes(n, width) { // EBML size with a fixed width
  const out = new Uint8Array(width);
  let v = n;
  for (let i = width - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  out[0] |= 0x80 >> (width - 1);
  return out;
}
const idBytes = (id) => { const a = []; let v = id; while (v) { a.unshift(v & 0xff); v = Math.floor(v / 256); } return a; };

export async function fixDuration(blob, durationMs) {
  if (!blob || !(durationMs > 0)) return blob;
  try {
    const headLen = Math.min(blob.size, 256 * 1024);
    const b = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
    let pos = 0;
    const ebml = vint(b, pos, true); pos += ebml.len;
    const ebmlSize = vint(b, pos); pos += ebmlSize.len + ebmlSize.val;
    const seg = vint(b, pos, true);
    if (seg.val !== ID_SEGMENT) return blob;
    const segSizePos = pos + seg.len;
    const segSize = vint(b, segSizePos);
    pos = segSizePos + segSize.len;
    while (pos < b.length - 8) {
      const id = vint(b, pos, true), size = vint(b, pos + id.len);
      const dataStart = pos + id.len + size.len;
      if (id.val === ID_CLUSTER || size.unknown) return blob;
      if (id.val === ID_INFO) {
        const dataEnd = dataStart + size.val;
        if (dataEnd > b.length) return blob;
        let scale = 1e6, p = dataStart, durPos = -1, durLen = 0;
        while (p < dataEnd) {
          const cid = vint(b, p, true), cs = vint(b, p + cid.len);
          const cd = p + cid.len + cs.len;
          if (cid.val === ID_TIMESCALE) { scale = 0; for (let i = 0; i < cs.val; i++) scale = scale * 256 + b[cd + i]; }
          if (cid.val === ID_DURATION) { durPos = cd; durLen = cs.val; }
          p = cd + cs.val;
        }
        const value = (durationMs * 1e6) / (scale || 1e6);
        if (durPos >= 0) { // already has one: overwrite in place
          const dv = new DataView(b.buffer, durPos, durLen);
          if (durLen === 8) dv.setFloat64(0, value); else if (durLen === 4) dv.setFloat32(0, value); else return blob;
          return new Blob([b, blob.slice(headLen)], { type: blob.type });
        }
        const dur = new Uint8Array(11);
        dur.set([0x44, 0x89, 0x88]);
        new DataView(dur.buffer).setFloat64(3, value);
        const infoHead = new Uint8Array([...idBytes(ID_INFO), ...sizeBytes(size.val + 11, 8)]);
        const delta = infoHead.length + size.val + 11 - (dataEnd - pos);
        const before = b.slice(0, pos);
        if (!segSize.unknown) before.set(sizeBytes(segSize.val + delta, segSize.len), segSizePos);
        return new Blob([before, infoHead, b.slice(dataStart, dataEnd), dur, b.slice(dataEnd), blob.slice(headLen)], { type: blob.type });
      }
      pos = dataStart + size.val;
    }
  } catch (e) { console.warn('fixDuration', e); }
  return blob;
}
