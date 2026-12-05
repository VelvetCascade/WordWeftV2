export function authorRating(books: ReadonlyArray<{rating?: number; reviewsCount?: number}>) {
    const rated = books.filter(book => Number.isFinite(book.rating) && book.rating! > 0 && book.rating! <= 5 && Number.isFinite(book.reviewsCount) && book.reviewsCount! > 0);
    const reviews = rated.reduce((sum, book) => sum + book.reviewsCount!, 0);
    return { average: reviews ? rated.reduce((sum, book) => sum + book.rating! * book.reviewsCount!, 0) / reviews : null, reviews };
}
export function countLabel(count: number, singular: string, plural = `${singular}s`) {
    return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

/** Membership is stored as a calendar date, not a moment in the viewer's time zone. */
export function normalizeProfileJoinDate(raw: unknown): string | null {
    let date: string;
    if (Array.isArray(raw) && raw.length === 3 && raw.every(part => Number.isInteger(part))) {
        const [year, month, day] = raw;
        date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    } else if (typeof raw === 'string') {
        const value = raw.trim();
        const match = /^(\d{4}-\d{2}-\d{2})(?:T.+)?$/.exec(value);
        if (!match || (value.length > 10 && !Number.isFinite(Date.parse(value)))) return null;
        date = match[1];
    } else {
        return null;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const tick = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(tick.getTime()) && tick.toISOString().slice(0, 10) === date ? date : null;
}

export function profileJoinMonth(raw: unknown): string | null {
    const date = normalizeProfileJoinDate(raw);
    return date ? new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
        year: 'numeric', month: 'long', timeZone: 'UTC',
    }) : null;
}

const PROFILE_SOCIAL_HOSTS = {
    twitter: ['x.com', 'twitter.com'],
    instagram: ['instagram.com'],
    threads: ['threads.net', 'threads.com'],
};

export function profileOutboundLink(raw: unknown, platform?: keyof typeof PROFILE_SOCIAL_HOSTS): string | null {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return null;
    try {
        const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value.replace(/^\/\//, '')}`);
        if (!['https:', 'http:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password) return null;
        if (platform && !PROFILE_SOCIAL_HOSTS[platform].includes(url.hostname.replace(/^www\./, ''))) return null;
        return url.href;
    } catch {
        return null;
    }
}
