/** Opt-in BYOK transcription. Honest errors — never fabricates a transcript. */
export async function transcribe(
  blob: Blob,
  endpoint: string,
  apiKey: string,
  signal: AbortSignal,
): Promise<string> {
  const form = new FormData();
  form.append('file', blob, 'audio.mp3');
  form.append('model', 'nvidia/nemotron-speech-streaming-0.6b');
  form.append('language', 'en');
  const timeout = AbortSignal.timeout(10 * 60 * 1000);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    body: form,
    signal: AbortSignal.any([signal, timeout]),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error(`Transcription failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`);
  }
  const result = (await response.json()) as { text?: string; transcript?: string };
  const text = result.text ?? result.transcript;
  if (!text) throw new Error('Transcription service returned no text');
  return text;
}
