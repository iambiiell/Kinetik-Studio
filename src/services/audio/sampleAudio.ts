/**
 * Gera pequenos arquivos WAV em memória (PCM 16-bit mono) para que
 * os players de áudio de referência e de cena funcionem imediatamente
 * sem depender de URLs externas quebradas.
 */
const urlCache = new Map<string, string>();

export function getOrCreateDemoAudioUrl(
  key: string,
  baseFreqHz: number,
  durationSec = 4
): string {
  const existing = urlCache.get(key);
  if (existing) return existing;

  if (typeof window === 'undefined' || typeof Blob === 'undefined') {
    return '';
  }

  const sampleRate = 22050;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Cabeçalho RIFF/WAVE
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // Acorde ambiente sutil que simula uma amostra de referência limpa
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const fadeIn = Math.min(1, t / 0.25);
    const fadeOut = Math.min(1, (durationSec - t) / 0.4);
    const env = fadeIn * fadeOut;
    const cadence = 0.72 + 0.28 * Math.sin(2 * Math.PI * 1.8 * t);
    const wave =
      0.5 * Math.sin(2 * Math.PI * baseFreqHz * t) +
      0.28 * Math.sin(2 * Math.PI * (baseFreqHz * 1.25) * t) +
      0.18 * Math.sin(2 * Math.PI * (baseFreqHz * 1.5) * t);
    const sample = Math.max(-1, Math.min(1, wave * env * cadence * 0.16));
    view.setInt16(44 + i * 2, sample * 0x7fff, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const objectUrl = URL.createObjectURL(blob);
  urlCache.set(key, objectUrl);
  return objectUrl;
}

function encodeAudioBufferToWav(buffer: AudioBuffer, gain: number): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = buffer.getChannelData(ch)[i] * gain;
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Recorta um áudio de referência e ajusta o volume em memória gerando um novo WAV reproduzível.
 */
export async function trimAudioToWav(
  sourceUrl: string,
  startSec: number,
  endSec: number,
  gainPercent: number
): Promise<{ url: string; durationSec: number }> {
  const response = await fetch(sourceUrl);
  const rawBytes = await response.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(rawBytes);
    const total = decoded.duration;
    const safeStart = Math.max(0, Math.min(total - 0.2, startSec));
    const safeEnd = Math.max(safeStart + 0.2, Math.min(total, endSec));
    const startSample = Math.floor(safeStart * decoded.sampleRate);
    const endSample = Math.min(decoded.length, Math.floor(safeEnd * decoded.sampleRate));
    const frameCount = Math.max(1, endSample - startSample);

    const sliced = ctx.createBuffer(decoded.numberOfChannels, frameCount, decoded.sampleRate);
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const srcData = decoded.getChannelData(ch);
      sliced.getChannelData(ch).set(srcData.subarray(startSample, endSample));
    }

    const gainFactor = Math.max(0.1, Math.min(2, gainPercent / 100));
    const blob = encodeAudioBufferToWav(sliced, gainFactor);
    return {
      url: URL.createObjectURL(blob),
      durationSec: Number((frameCount / decoded.sampleRate).toFixed(1)),
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}
