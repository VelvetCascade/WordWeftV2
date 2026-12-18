// Bios are plain text unless they contain recognized legacy formatting. An arbitrary
// bracketed word can be literal notation, e.g. a writer's C++ <vector> example.
export const hasAuthorBioMarkup = (value: string) =>
    /<(?:!--[\s\S]*?--|\/?(?:p|div|br|strong|em|b|i|u|span|a|mark|small|s|code|script|style|h[1-6]|blockquote|pre|ul|ol|li|table|thead|tbody|tr|th|td|hr|img|figure|figcaption|section|article|details|summary|sub|sup|del|ins|font)(?=[\s/>])[^>]*)>/iu.test(value);

/** Display legacy rich biographies as plain, readable text. */
export function formatAuthorBio(bio: unknown): string {
    const rawAuthorBio = typeof bio === 'string' ? bio : '';
    const hasBioMarkup = hasAuthorBioMarkup(rawAuthorBio);
    const bioProse = hasBioMarkup ? rawAuthorBio.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/<br\b[^>]*>/gi, '\n')
        .replace(/<\/(?:p|div)\s*>/gi, '\n\n')
        .replace(/<(?:p|div)\b[^>]*>/gi, '')
        .replace(/<\/?(?:strong|em|b|i|u|span|a|mark|small|s|code)\b[^>]*>/giu, '').replace(/<[^>]*>/g, ' ') : rawAuthorBio;
    const decodeBioEntities = (text: string) => {
        if (typeof document === 'undefined' || !/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(text)) return text;
        const decoder = document.createElement('textarea');
        decoder.innerHTML = text.replace(/</g, '&lt;');
        return decoder.value;
    };
    return hasBioMarkup
        ? decodeBioEntities(bioProse).replace(/[^\S\r\n]+/g, ' ').replace(/ *\r?\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
        : decodeBioEntities(bioProse);
}
