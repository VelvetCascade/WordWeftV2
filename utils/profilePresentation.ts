export function authorRating(books: ReadonlyArray<{rating?: number; reviewsCount?: number}>) {
    const rated = books.filter(book => Number.isFinite(book.rating) && book.rating! > 0 && book.rating! <= 5 && Number.isFinite(book.reviewsCount) && book.reviewsCount! > 0);
    const reviews = rated.reduce((sum, book) => sum + book.reviewsCount!, 0);
    return { average: reviews ? rated.reduce((sum, book) => sum + book.rating! * book.reviewsCount!, 0) / reviews : null, reviews };
}
export function countLabel(count: number, singular: string, plural = `${singular}s`) {
    return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

export function profileWebsiteLink(value?: string | null) {
    const input = value?.trim();
    if (!input || /[\s\\]/.test(input) || input.startsWith('/')) return null;
    const hasHttpScheme = /^https?:\/\/[^/]/i.test(input);
    if (!hasHttpScheme && (/^[a-z][a-z\d+.-]*:\/\//i.test(input) || /^https?:/i.test(input))) return null;
    try {
        const url = new URL(hasHttpScheme ? input : 'https://' + input);
        if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
        return { href: url.href, label: input.replace(/^https?:\/\//i, '') };
    } catch {
        return null;
    }
}
