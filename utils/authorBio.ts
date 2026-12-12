/** Display legacy rich biographies as plain, readable text. */
export function formatAuthorBio(bio: unknown): string {
    const rawAuthorBio = typeof bio === 'string' ? bio : '';
    const hasBioMarkup = /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(rawAuthorBio);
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
