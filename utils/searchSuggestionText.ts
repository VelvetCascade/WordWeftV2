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
