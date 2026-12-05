// Base64 helpers (previously supplied by the Hatch SDK's client
// helpers). Re-implemented locally: `btoa` over a binary string
// bounded 32 KB chunks, so no call-argument limit is hit on large
// files and a phone photo costs a few hundred calls, not millions.

/** Base64-encode raw bytes. */
export function bytesToBase64(bytes: Uint8Array): string {
  // `Uint8Array.prototype.toBase64` is ES2025; use it when the
  // engine has it, else fall back to `btoa` below.
  const maybe = bytes as Uint8Array & { toBase64?: () => string };
  if (typeof maybe.toBase64 === "function") return maybe.toBase64();
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Read a browser `File`/`Blob` into the `{ dataBase64, mimeType }`
 *  shape the upload actions accept. */
export async function fileToBase64(file: Blob): Promise<{
  dataBase64: string;
  mimeType: string;
}> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return { dataBase64: bytesToBase64(buf), mimeType: file.type };
}
