/** Read a saved biography as an inline suggestion without displaying markup. */
export function profilePreviewText(value: unknown): string {
    if (typeof value !== 'string') return '';
    const text = value
        .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<\/?(?:br|p|div|li|hr|h[1-6])\b[^<>]*>/gi, ' ')
        .replace(/<\/?[a-z][a-z0-9:-]*(?:\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>/gi, '');
    if (typeof document === 'undefined' || !/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(text)) {
        return text.replace(/\s+/gu, ' ').trim();
    }
    const decoder = document.createElement('textarea');
    // Escape the opening bracket before letting the browser decode entities.
    decoder.innerHTML = text.replaceAll('<', '&lt;');
    return decoder.value.replace(/\s+/gu, ' ').trim();
}

export const hasQuickRating = (rating: number) => Number.isFinite(rating) && rating >= 1 && rating <= 5;

const quickRatingFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 });

/** A rating just below the maximum must not appear to be a perfect score. */
export function quickRatingText(rating: number): string {
    const maximum = (5).toLocaleString();
    const score = rating < 5 && rating >= 4.995 ? `Almost ${maximum}` : quickRatingFormat.format(rating);
    return `${score} / ${maximum}`;
}
