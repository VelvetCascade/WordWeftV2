import type { Book } from '../types';
import { publicBookTitle } from '../seo/metadata.mjs';

export const decodeDisplayEntities = (raw: string) => raw.replace(/&(amp|quot|apos|lt|gt|nbsp|#(?:[0-9]+|x[0-9a-f]+));/gi, (entity, code: string) => {
    const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' };
    const key = code.toLowerCase();
    if (key[0] !== '#') return entities[key] ?? entity;
    const point = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });

export const getStoryDisplayTitle = (book: Pick<Book, 'title'>) =>
    decodeDisplayEntities(publicBookTitle(book)).trim() || 'Untitled story';
