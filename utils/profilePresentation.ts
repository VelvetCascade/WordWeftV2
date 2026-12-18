export function authorRating(books: ReadonlyArray<{rating?: number; reviewsCount?: number}>) {
    const reviewed = books.filter(book => Number.isSafeInteger(book.reviewsCount) && book.reviewsCount! > 0);
    const rated = reviewed.filter(book => Number.isFinite(book.rating) && book.rating! >= 1 && book.rating! <= 5);
    const reviews = reviewed.reduce((sum, book) => sum + book.reviewsCount!, 0);
    const reviewsWithScores = rated.reduce((sum, book) => sum + book.reviewsCount!, 0);
    return { average: reviewsWithScores ? rated.reduce((sum, book) => sum + book.rating! * book.reviewsCount!, 0) / reviewsWithScores : null, reviews };
}
export function countLabel(count: number, singular: string, plural = `${singular}s`) {
    return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

export function profileWebsiteLink(value?: unknown) {
    const input = typeof value === 'string' ? value.trim() : '';
    if (!input || /[\s\\]/.test(input) || input.startsWith('/')) return null;
    const hasHttpScheme = /^https?:\/\/[^/]/i.test(input);
    if (!hasHttpScheme && (/^[a-z][a-z\d+.-]*:\/\//i.test(input) || /^https?:/i.test(input))) return null;
    try {
        const url = new URL(hasHttpScheme ? input : 'https://' + input);
        if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
        // URL accepts empty DNS labels, but a profile link cannot reach such a hostname.
        // A single final dot is the valid fully-qualified form and is kept.
        if (url.hostname.startsWith('.') || url.hostname.includes('..')) return null;
        return { href: url.href, label: input.replace(/^https?:\/\//i, '') };
    } catch {
        return null;
    }
}

export type ProfileSocialNetwork = 'twitter' | 'instagram' | 'threads';
const profileSocialPatterns: Record<ProfileSocialNetwork, RegExp> = {
    twitter: /^https?:\/\/(www\.)?(twitter|x)\.com\/[a-zA-Z0-9_]{1,15}\/?$/i,
    instagram: /^https?:\/\/(www\.)?instagram\.com\/[a-zA-Z0-9_.]+\/?$/i,
    threads: /^https?:\/\/(www\.)?threads\.(?:com|net)\/@[a-zA-Z0-9_.]+\/?$/i,
};

export function profileSocialLink(network: ProfileSocialNetwork, value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const link = value.trim();
    // Instagram copies can include sharing metadata. Validate and publish only the profile URL.
    const candidate = network === 'instagram' ? link.split(/[?#]/, 1)[0] : link;
    return profileSocialPatterns[network].test(candidate) ? candidate : null;
}

export const summarizeStoryCount = (books: ReadonlyArray<{ viewCount?: unknown; likesCount?: unknown }>, key: 'viewCount' | 'likesCount') => {
    let total = 0;
    let reported = 0;
    for (const book of books) {
        const raw = book[key];
        const count = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) continue;
        total += count;
        reported++;
    }
    return {
        value: reported && Number.isSafeInteger(total) ? total.toLocaleString() : 'Unavailable',
        partial: reported > 0 && reported < books.length,
    };
};


// A profile birthday is a calendar date, not a UTC instant to convert to local time.
export const matureStoryAgeEligibility = (value: string, today = new Date()) => {
  const birthday = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null;
  if (!birthday || !Number.isFinite(birthday.getTime()) || birthday.toISOString().slice(0, 10) !== value) return null;
  const years = today.getFullYear() - birthday.getUTCFullYear();
  const birthdayNotReached = today.getMonth() < birthday.getUTCMonth() ||
    (today.getMonth() === birthday.getUTCMonth() && today.getDate() < birthday.getUTCDate());
  return years - Number(birthdayNotReached) >= 18;
};
