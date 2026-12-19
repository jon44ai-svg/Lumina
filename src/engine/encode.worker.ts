import { Mp3Encoder } from '@breezystack/lamejs';

interface EncodeRequest {
  type: 'encode'; id: string;
  left: Float32Array; right: Float32Array | null;
  sampleRateHz: number; bitrateKbps: number;
}
let cancelledId: string | null = null;

self.onmessage = async (event: MessageEvent<EncodeRequest | { type: 'cancel'; id: string }>) => {
  const msg = event.data;
  if (msg.type === 'cancel') { cancelledId = msg.id; return; }
  const { id, left, right, sampleRateHz, bitrateKbps } = msg;
  try {
    const channels = right ? 2 : 1;
    const encoder = new Mp3Encoder(channels, sampleRateHz, bitrateKbps);
    const parts: Uint8Array[] = [];
    const block = 1152 * 32;
    let lastProgressMs = 0;
    for (let offset = 0; offset < left.length; offset += block) {
      if (cancelledId === id) { cancelledId = null; self.postMessage({ type: 'cancelled', id }); return; }
      const end = Math.min(left.length, offset + block);
      const leftInt16 = toInt16(left, offset, end);
      const encoded = right ? encoder.encodeBuffer(leftInt16, toInt16(right, offset, end)) : encoder.encodeBuffer(leftInt16);
      if (encoded.length > 0) parts.push(encoded);
      const now = performance.now();
      if (now - lastProgressMs > 250) {
        lastProgressMs = now;
        self.postMessage({ type: 'progress', id, fraction: end / left.length });
        await new Promise((r) => setTimeout(r, 0)); // yield so cancel can land
      }
    }
    const tail = encoder.flush();
    if (tail.length > 0) parts.push(tail);
    const blob = new Blob(parts as BlobPart[], { type: 'audio/mpeg' });
    self.postMessage({ type: 'done', id, blob });
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : 'Encoder failed' });
  }
};

function toInt16(source: Float32Array, start: number, end: number): Int16Array {
  const out = new Int16Array(end - start);
  for (let i = start; i < end; i++) {
    const v = Math.max(-1, Math.min(1, source[i] ?? 0));
    out[i - start] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}
