import { createHash, randomUUID } from 'node:crypto';
import { fail } from './domain.js';

export function validateDocument(input) {
  if (!input || typeof input.entryId !== 'string' || !/^[\w-]{8,100}$/.test(input.entryId)) fail('紐付ける記録を選んでください。');
  if (typeof input.base64 !== 'string' || input.base64.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)) fail('原本は3MB以内で選んでください。');
  const bytes = Buffer.from(input.base64, 'base64');
  if (!bytes.length || bytes.length > 3 * 1024 * 1024 || bytes.toString('base64') !== input.base64) fail('原本を読み取れませんでした。');
  const mime = bytes.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
    : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : '';
  if (!mime) fail('PDF・JPEG・PNGの原本を選んでください。');
  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/jpeg' ? 'jpg' : 'png';
  const base = String(input.name || '原本').replace(/[^\p{L}\p{N} _.-]/gu, '_').replace(/\.[^.]*$/, '').slice(0, 80) || '原本';
  return { id: randomUUID(), entryId: input.entryId, name: base + '.' + ext, mime,
    data: input.base64, digest: createHash('sha256').update(bytes).digest('hex') };
}
