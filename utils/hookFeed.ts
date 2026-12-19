import { MAX_FAVORITE_GENRES } from './onboarding.ts';

export const hookGenreKey = (value: string) => value.trim().normalize('NFC').toLowerCase();

export function toggleTasteGenre(current: string[], genre: string, max = MAX_FAVORITE_GENRES): string[] {
    const key = hookGenreKey(genre);
    if (current.some(value => hookGenreKey(value) === key)) return current.filter(value => hookGenreKey(value) !== key);
    if (current.length >= max) return current;
    return [...current, genre];
}

export function appendSeenStory(current: string[], bookId: string, max = 60): string[] {
    const unique = current.filter(id => id !== bookId);
    return [...unique, bookId].slice(-Math.max(1, max));
}
