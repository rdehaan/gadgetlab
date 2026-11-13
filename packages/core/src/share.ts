// Share links (spec §10, Sharing): the project text is deflate-compressed,
// base64url-encoded and carried in the URL fragment as `#p=<data>`.
// CompressionStream exists in browsers and in Node, so the codec lives here
// and is tested without a browser.

/** Above this many characters of data the app warns. */
export const SHARE_WARN_LENGTH = 8000;
/** Above this many characters of data the app refuses. */
export const SHARE_REFUSE_LENGTH = 100000;
/** A decoded project may not be larger than this many bytes. */
const MAX_DECODED_BYTES = 16 * 1024 * 1024;

export type ShareVerdict = 'ok' | 'warn' | 'refuse';

/** What the app does with share data of the given length. */
export function shareVerdict(length: number): ShareVerdict {
  if (length > SHARE_REFUSE_LENGTH) return 'refuse';
  return length > SHARE_WARN_LENGTH ? 'warn' : 'ok';
}

async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // The write settles only once the output is read; errors surface on the reader.
  void writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(data: string): Uint8Array {
  const s = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/** The value of `p` in a share link for this project text. */
export async function encodeShare(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  return toBase64Url(await pipe(bytes, new CompressionStream('deflate')));
}

/** The project text carried by the value of `p`. Throws if it is not valid share data. */
export async function decodeShare(data: string): Promise<string> {
  if (data.length > SHARE_REFUSE_LENGTH) {
    throw new Error(
      `this share link is too long (${data.length} characters; the limit is ${SHARE_REFUSE_LENGTH})`,
    );
  }
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(data)) throw new Error('bad characters');
    const bytes = await pipe(
      fromBase64Url(data),
      new DecompressionStream('deflate'),
      MAX_DECODED_BYTES,
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('this share link does not hold a project (the data after `p=` is damaged)');
  }
}
