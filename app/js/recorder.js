// Captures gameplay from the player frame: the game's canvas plus its sound.
//  - Instant replay: always keeps the last N seconds, so you can clip something after it happened.
//  - Recording: a normal start/stop recording (up to 15 minutes).
// Instant replay runs two recorders that restart in turn, N seconds apart, so the older one always
// holds between N and 2N seconds. Clipping copies what that one has so far (without stopping it),
// and the Studio trims the copy to the last N seconds.
import { pickMime } from './clips.js';
import { fixDuration } from './webm.js';

const MAX_RECORDING = 15 * 60e3;
// Ceilings for the master recording. Browser recorders only spend bits when the picture changes,
// so simple Scratch scenes stay far below these; busy scenes keep their detail for the final export.
const REPLAY_BITRATE = 6e6;
const RECORD_BITRATE = 8e6;

export function captureStream(iframe, fps = 30) {
  const w = iframe.contentWindow;
  const doc = iframe.contentDocument;
  const canvas = doc?.querySelector('canvas');
  if (!canvas?.captureStream) return null;
  const stream = canvas.captureStream(fps);
  let audio = false;
  // Scratch / TurboWarp: tap the project's audio engine
  const ae = w.__scaffolding?.vm?.runtime?.audioEngine;
  if (ae?.audioContext && ae.inputNode) {
    try {
      const dest = ae.audioContext.createMediaStreamDestination();
      ae.inputNode.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      audio = true;
    } catch (e) { console.warn('No game audio in clips:', e); }
  }
  // Godot: the page's audio hook (godot.js) hands over each sound output as a MediaStream. Godot may
  // only start its sound after the first click, so mix those into a track that exists from the start.
  let dispose = () => {};
  const hub = !audio && w.__nexusAudio;
  if (hub) {
    try {
      const mix = new AudioContext();
      const dest = mix.createMediaStreamDestination();
      const add = (s) => { try { mix.createMediaStreamSource(s).connect(dest); } catch (e) { console.warn(e); } };
      hub.streams.forEach(add);
      hub.onStream = add;
      const wake = () => { if (mix.state === 'suspended') mix.resume().catch(() => {}); };
      wake();
      for (const t of [w, window]) { t.addEventListener('pointerdown', wake, true); t.addEventListener('keydown', wake, true); }
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      audio = true;
      dispose = () => { hub.onStream = null; mix.close().catch(() => {}); };
    } catch (e) { console.warn('No game audio in clips:', e); }
  }
  return { stream, audio, dispose };
}

class Take {
  constructor(stream, mimeType, bitrate) {
    this.chunks = [];
    this.startedAt = performance.now();
    this.rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.done = new Promise((r) => { this.rec.onstop = r; });
    this.rec.start(1000);
  }
  age() { return (performance.now() - this.startedAt) / 1000; }
  // Everything recorded so far, as a playable file, while the recorder keeps going.
  async snapshot() {
    const seconds = this.age();
    await new Promise((resolve) => {
      this.rec.addEventListener('dataavailable', resolve, { once: true });
      this.rec.requestData();
    });
    const blob = new Blob(this.chunks.slice(), { type: 'video/webm' });
    return { blob: await fixDuration(blob, seconds * 1000), duration: seconds };
  }
  async finish() {
    const seconds = this.age();
    if (this.rec.state !== 'inactive') this.rec.stop();
    await this.done;
    const blob = new Blob(this.chunks, { type: 'video/webm' });
    return { blob: await fixDuration(blob, seconds * 1000), duration: seconds };
  }
  discard() { this.rec.ondataavailable = null; if (this.rec.state !== 'inactive') this.rec.stop(); this.chunks = []; }
}

export class GameCapture {
  constructor(iframe, { replaySeconds = 30, replay = true, fps = 30 } = {}) {
    const cap = captureStream(iframe, fps);
    if (!cap) throw new Error('This game can’t be recorded.');
    this.stream = cap.stream;
    this.dispose = cap.dispose;
    this.mime = pickMime(cap.audio);
    this.replaySeconds = replaySeconds;
    this.slots = [null, null];
    this.recording = null;
    this.timer = null;
    if (replay) this.startReplay();
  }

  // ---- instant replay
  startReplay() {
    if (this.timer) return;
    const N = this.replaySeconds;
    this.slots[0] = new Take(this.stream, this.mime, REPLAY_BITRATE);
    this.timer = setInterval(() => {
      if (!this.slots[1]) {
        if (this.slots[0].age() >= N) this.slots[1] = new Take(this.stream, this.mime, REPLAY_BITRATE);
        return;
      }
      const older = this.older();
      if (this.slots[older].age() >= 2 * N) { this.slots[older].discard(); this.slots[older] = new Take(this.stream, this.mime, REPLAY_BITRATE); }
    }, 200);
  }
  get replayOn() { return !!this.timer; }
  older() { return this.slots[1] && this.slots[1].age() > this.slots[0].age() ? 1 : 0; }

  // Returns the last N seconds as { blob, duration, trimStart }.
  async clip() {
    if (!this.timer) throw new Error('Instant replay is off. Turn it on in Settings.');
    const out = await this.slots[this.older()].snapshot();
    return { ...out, trimStart: Math.max(0, out.duration - this.replaySeconds) };
  }

  // ---- manual recording
  startRecording() {
    if (this.recording) return;
    this.recording = new Take(this.stream, this.mime, RECORD_BITRATE);
    this.recordTimer = setTimeout(() => this.onLimit?.(), MAX_RECORDING);
  }
  async stopRecording() {
    const take = this.recording;
    if (!take) return null;
    this.recording = null;
    clearTimeout(this.recordTimer);
    return take.finish();
  }
  get recordingSeconds() { return this.recording ? this.recording.age() : 0; }

  destroy() {
    clearInterval(this.timer); this.timer = null;
    this.slots.forEach((s) => s?.discard());
    this.slots = [null, null];
    this.dispose?.();
  }
}
