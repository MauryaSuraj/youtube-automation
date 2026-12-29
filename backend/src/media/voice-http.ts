import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

type VoiceEngine = 'Indic Parler' | 'Piper';

export function voiceTimeoutMs(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1000 || value > 1_800_000) {
    throw new ServiceUnavailableException(name + ' must be an integer from 1000 to 1800000 milliseconds.');
  }
  return value;
}

// Keep the deadline active while reading the response body as well as its headers.
export async function voiceHttp<T>(engine: VoiceEngine, stage: 'health check' | 'synthesis', url: string,
  timeoutMs: number, read: (response: Response) => Promise<T>, init?: RequestInit): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal });
    return await read(response);
  } catch (error) {
    if (error instanceof ServiceUnavailableException || error instanceof ConflictException) throw error;
    const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
    if (signal.aborted || name === 'TimeoutError' || name === 'AbortError') {
      const action = stage === 'synthesis'
        ? 'Wait for the voice service to become idle before retrying. Try one short sentence and pause other heavy workloads.'
        : 'Check that the local voice container is running and has finished loading its model.';
      throw new ServiceUnavailableException(engine + ' ' + stage + ' timed out after ' + timeoutMs / 1000 + ' seconds. ' + action);
    }
    throw new ServiceUnavailableException(engine + ' ' + stage + ' failed. Check local voice service logs and container status.');
  }
}

export function requireVoiceAudio(response: Response, engine: VoiceEngine): void {
  if (response.status === 409) throw new ConflictException(engine + ' is already recording. Wait until the voice service is idle before retrying.');
  if (response.status === 503) throw new ServiceUnavailableException(engine + ' model is not ready. Wait for model loading or inspect the voice service logs.');
  if (response.status === 504) throw new ServiceUnavailableException(engine + ' reached its synthesis time limit. No partial recording was accepted. Try a shorter sentence.');
  if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/wav')) {
    throw new ServiceUnavailableException(engine + ' synthesis failed (HTTP ' + response.status + '). Check local voice service logs.');
  }
}
