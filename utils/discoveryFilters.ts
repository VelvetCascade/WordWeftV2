export const SEARCH_QUERY_LIMIT = 200;
const searchSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
export const meetsMinimumSearchLength = (value: string) => {
    const text = value.trim();
    const characters = searchSegmenter ? searchSegmenter.segment(text) : text;
    const iterator = characters[Symbol.iterator]();
    return !iterator.next().done && !iterator.next().done;
};
export const canRunSearch = (query: string) => query.trim().length <= SEARCH_QUERY_LIMIT && meetsMinimumSearchLength(query);

export interface AvailableGenre { name: string; displayName?: string; bookCount: number; readCount: number }
const normalize = (value: string) => value.trim().toLocaleLowerCase();

export function availableGenreShortcuts(rows: AvailableGenre[], preferences: string[] = [], limit = 6): AvailableGenre[] {
    const favorites = new Set(preferences.map(normalize));
    return rows.filter(row => row.bookCount > 0 && row.name.trim()).slice().sort((a, b) =>
        Number(favorites.has(normalize(b.name))) - Number(favorites.has(normalize(a.name))) ||
        (b.bookCount * 100 + b.readCount) - (a.bookCount * 100 + a.readCount) || a.name.localeCompare(b.name)
    ).slice(0, limit);
}

export function searchGenreCatalog(catalog: string[], selected: string[], query: string, options?: { matchWordsInAnyOrder?: boolean; foldLatinAccents?: boolean; displayLabel?: (value: string) => string; identityKey?: (value: string) => string }): string[] {
    const labels = new Map<string, string>();
    const identity = options?.identityKey ?? normalize;
    [...selected, ...catalog].forEach(value => {
        const key = identity(value);
        if (key && !labels.has(key)) labels.set(key, value);
    });
    const normalizeMatch = (value: string) => {
        const lowered = normalize(value.replace(/[\u3000\uFF01-\uFF9F]+/gu, part => part.normalize('NFKC')));
        return options?.foldLatinAccents
            ? lowered.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
            : lowered.normalize('NFC');
    };
    const normalizedQuery = normalizeMatch(query);
    const words = normalizedQuery.split(/\s+/).filter(Boolean);
    const matches = (label: string) => options?.matchWordsInAnyOrder
        ? words.every(word => label.includes(word)) : label.includes(normalizedQuery);
    return [...labels.values()].filter(value => matches(normalizeMatch(value))
        || (!!options?.displayLabel && matches(normalizeMatch(options.displayLabel(value)))));
}

function editDistance(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
        previous = next;
    }
    return previous[b.length];
}

export function searchRecovery(query: string, rows: AvailableGenre[]): { genres: AvailableGenre[]; queries: string[] } {
    const value = normalize(query).slice(0, 200);
    const matches = (name: string) => {
        const label = normalize(name);
        return !!label && (label.includes(value) || value.includes(label) || (value.length >= 4 && editDistance(value, label) <= 2));
    };
    const relevant = rows.filter(row => row.bookCount > 0 && (
        matches(row.name) || (row.displayName !== undefined && matches(row.displayName))
    ));
    const genres = availableGenreShortcuts(relevant.length ? relevant : rows, [], 3);
    // Useful CJK search terms commonly consist of only two characters.
    const queries = [...new Set(value.split(/[^\p{L}\p{M}\p{N}\u200c\u200d]+/u).filter(word =>
        word !== value && /[\p{L}\p{N}]/u.test(word)
        && (word.length >= 3 || (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word)
            && meetsMinimumSearchLength(word)))))].slice(0, 3);
    return { genres, queries };
}
