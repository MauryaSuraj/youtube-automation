import { promises as fs } from 'node:fs';
import { SeoData } from './publication.schema';
import { YoutubeVideo } from './youtube.service';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const CHUNK = 8 * 1024 * 1024;

export function validateUploadLocation(location: string) {
  const url = new URL(location);
  if (url.protocol !== 'https:' || !['www.googleapis.com','youtube.googleapis.com','upload.youtube.com'].includes(url.hostname) ||
      url.username || url.password || url.port || !url.pathname.startsWith('/upload/youtube/v3/videos')) {
    throw new Error('Unexpected YouTube resumable upload location');
  }
  return url.toString();
}

export function nextUploadOffset(range: string | null, size: number): number {
  if (!range) return 0;
  const parsed = /^bytes=0-(\d+)$/.exec(range);
  if (!parsed) throw new Error('Invalid YouTube upload range');
  const next = Number(parsed[1]) + 1;
  if (!Number.isSafeInteger(next) || next > size) throw new Error('Invalid YouTube upload offset');
  return next;
}

export async function uploadVideo(input: {
  file: string; token: string; metadata: SeoData; madeForKids: boolean; syntheticContent: boolean;
  publishAt?: Date; session?: string; persistSession: (location: string) => Promise<void>; heartbeat: () => Promise<void>;
}): Promise<YoutubeVideo> {
  const file = await fs.open(input.file, 'r');
  try {
    const { size } = await file.stat();
    if (size <= 0 || size > 2 * 1024 * 1024 * 1024) throw new Error('Video file must be 1 byte to 2 GiB');
    const authorization = { Authorization: 'Bearer ' + input.token };
    let session = input.session, offset = 0;
    if (!session) {
      const init = await fetch(UPLOAD, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { ...authorization, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size) },
        body: JSON.stringify({ snippet: input.metadata, status: { privacyStatus: 'private', selfDeclaredMadeForKids: input.madeForKids,
          containsSyntheticMedia: input.syntheticContent, ...(input.publishAt ? { publishAt: input.publishAt.toISOString() } : {}) } }) });
      if (!init.ok || !init.headers.get('location')) throw new Error('YouTube upload initialization failed (HTTP ' + init.status + ')');
      session = validateUploadLocation(init.headers.get('location')!);
      // Persist before sending a single video byte. A restart must never create a duplicate upload.
      await input.persistSession(session);
    } else {
      session = validateUploadLocation(session);
      const probe = await fetch(session, { method: 'PUT', redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { ...authorization, 'Content-Length': '0', 'Content-Range': 'bytes */' + size } });
      if (probe.status === 200 || probe.status === 201) return await probe.json() as YoutubeVideo;
      if (probe.status !== 308) throw new Error('YouTube upload session cannot be resumed (HTTP ' + probe.status + '); reconcile before retrying');
      offset = nextUploadOffset(probe.headers.get('range'), size);
    }
    while (offset < size) {
      await input.heartbeat();
      const length = Math.min(CHUNK, size - offset);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      if (bytesRead !== length) throw new Error('Video file changed during upload');
      const res = await fetch(session, { method: 'PUT', redirect: 'manual', signal: AbortSignal.timeout(180_000),
        headers: { ...authorization, 'Content-Type': 'video/mp4', 'Content-Length': String(length),
          'Content-Range': 'bytes ' + offset + '-' + (offset + length - 1) + '/' + size }, body: new Uint8Array(buffer) });
      if (res.status === 200 || res.status === 201) return await res.json() as YoutubeVideo;
      if (res.status !== 308) throw new Error('YouTube upload interrupted (HTTP ' + res.status + '); resume existing session');
      const next = nextUploadOffset(res.headers.get('range'), size);
      if (next <= offset || next > offset + length) throw new Error('Upload did not acknowledge a valid chunk');
      offset = next;
    }
    throw new Error('YouTube did not confirm a video ID; reconcile existing session');
  } finally { await file.close(); }
}
