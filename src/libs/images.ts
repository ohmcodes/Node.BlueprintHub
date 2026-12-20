/** Decide the type from the bytes, never from the name or header the client sent. */
export function imageType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Limits for blueprint screenshots; the upload routes and both forms follow them. */
export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 1_000_000;
