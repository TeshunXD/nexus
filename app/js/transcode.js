// Converts, trims and compresses clips with WebCodecs (hardware encoders where available) via Mediabunny.
// Default output: MP4 with H.264 video and AAC audio, which plays on every phone, browser, editor and
// social site. Encoding is quality-driven (constant quality, like FFmpeg's CRF) rather than a fixed
// bitrate, so simple scenes get small files and busy scenes keep their detail.
let lib = null;
async function mb() {
  if (!lib) {
    lib = (async () => {
      const m = await import('../vendor/mediabunny/mediabunny.min.js');
      if (!(await m.canEncodeAudio('aac').catch(() => false))) {
        try { (await import('../vendor/mediabunny/aac-encoder.min.js')).registerAacEncoder(); } catch (e) { console.warn('AAC encoder unavailable', e); }
      }
      return m;
    })();
  }
  return lib;
}

// format -> container + codec preference (first one this device can encode wins)
export const FORMATS = {
  mp4: { label: 'MP4 (H.264)', hint: 'Plays everywhere: phones, Discord, YouTube and video editors.', ext: 'mp4', mime: 'video/mp4', video: ['avc', 'hevc', 'av1', 'vp9'], audio: ['aac', 'opus'] },
  'mp4-av1': { label: 'MP4 (AV1)', hint: 'Smallest files at the same quality (often less than half the size of H.264). Plays in current browsers and Android; older iPhones can’t play it.', ext: 'mp4', mime: 'video/mp4', video: ['av1', 'avc', 'vp9'], audio: ['aac', 'opus'] },
  webm: { label: 'WebM (VP9)', hint: 'Open web format. Small, but many phones and editors can’t open it.', ext: 'webm', mime: 'video/webm', video: ['vp9', 'av1', 'vp8'], audio: ['opus'] },
};

// quality presets: constant-quality level and the largest picture we keep (shorter side)
export const QUALITIES = {
  best: { label: 'Best', hint: 'Looks like the original, up to 1080p.', quality: 0.82, maxShort: 1080, audio: 160000 },
  balanced: { label: 'Balanced', hint: 'Smaller files; the difference is hard to see.', quality: 0.65, maxShort: 1080, audio: 128000 },
  small: { label: 'Small', hint: 'Up to 720p for the smallest files.', quality: 0.45, maxShort: 720, audio: 96000 },
};

export async function available() {
  try { const m = await mb(); return typeof VideoEncoder !== 'undefined' && !!(await m.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'])); }
  catch { return false; }
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Convert `blob` (any WebM/MP4/MOV) to the chosen format.
 * Options: start/end (seconds, trim), format, quality, onProgress(0..1), signal (AbortSignal).
 * Resolves to { blob, codec, audioCodec, width, height }.
 */
export async function convert(blob, { start, end, format = 'mp4', quality = 'balanced', onProgress, signal } = {}) {
  const m = await mb();
  const fmt = FORMATS[format] || FORMATS.mp4;
  const q = QUALITIES[quality] || QUALITIES.balanced;
  const input = new m.Input({ source: new m.BlobSource(blob), formats: m.ALL_FORMATS });
  const vtrack = await input.getPrimaryVideoTrack();
  if (!vtrack) throw new Error('This file has no video.');
  let w = vtrack.displayWidth, h = vtrack.displayHeight;
  const short = Math.min(w, h);
  if (short > q.maxShort) { const k = q.maxShort / short; w *= k; h *= k; }
  w = even(w); h = even(h);
  const quality_ = new m.Quality({ quality: q.quality });
  const vcodec = await m.getFirstEncodableVideoCodec(fmt.video, { width: w, height: h, quality: quality_ });
  if (!vcodec) throw new Error('This device can’t encode video. Try a different format in Settings.');
  const acodec = await m.getFirstEncodableAudioCodec(fmt.audio, { numberOfChannels: 2, sampleRate: 48000 });
  const output = new m.Output({
    format: fmt.ext === 'mp4' ? new m.Mp4OutputFormat({ fastStart: 'in-memory' }) : new m.WebMOutputFormat(),
    target: new m.BufferTarget(),
  });
  const duration = await input.computeDuration().catch(() => null);
  const conversion = await m.Conversion.init({
    input, output,
    ...(start != null || end != null ? { trim: { start: Math.max(0, start || 0), ...(end != null ? { end } : {}) } } : {}),
    video: { codec: vcodec, width: w, height: h, fit: 'contain', quality: quality_, keyFrameInterval: 2, forceTranscode: true },
    audio: acodec ? { codec: acodec, quality: new m.Quality({ bitrate: q.audio }), numberOfChannels: 2, forceTranscode: true } : { discard: true },
  });
  if (!conversion.isValid) {
    const why = conversion.discardedTracks.map((t) => t.reason).join(', ');
    throw new Error(`Can’t convert this video${why ? ` (${why})` : ''}.`);
  }
  const span = (end ?? duration ?? 0) - (start || 0);
  conversion.onProgress = (p) => onProgress?.(Math.max(0, Math.min(1, p)));
  if (signal) signal.addEventListener('abort', () => conversion.cancel(), { once: true });
  try {
    await conversion.execute();
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw e;
  }
  onProgress?.(1);
  return { blob: new Blob([output.target.buffer], { type: fmt.mime }), codec: vcodec, audioCodec: acodec, width: w, height: h, duration: span };
}
