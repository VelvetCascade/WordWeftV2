import type { BookProgress, Comment } from '../types';

export type DiscussionScope = 'all' | 'chapter' | 'passage';
export function discussionComments(comments: Comment[], scope: DiscussionScope, paragraphIndex: number | null = null) {
    if (scope === 'all') return comments;
    const byId = new Map(comments.map(comment => [comment.id, comment]));
    return comments.filter(comment => {
        let root = comment;
        const visited = new Set<string>();
        while (root.parentId && byId.has(root.parentId) && !visited.has(root.id)) {
            visited.add(root.id); root = byId.get(root.parentId)!;
        }
        return scope === 'chapter' ? root.paragraphIndex === null : paragraphIndex === null ? root.paragraphIndex !== null : root.paragraphIndex === paragraphIndex;
    });
}
export function nextUnreadChapterIndex(chapters: {id: string; status: string}[], progress?: BookProgress | null) {
    return chapters.findIndex(chapter => chapter.status === 'published' && (progress?.chapters?.[chapter.id]?.progress ?? 0) < 90);
}
export const readingTimestamp = (value: string) => Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`);
export function hasNewReleasedChapter(chapters: {id: string; status: string; publishedAt?: string | null}[], progress?: BookProgress | null) {
    return !!progress && Object.values(progress.chapters ?? {}).some(chapter => chapter.progress > 0)
        && chapters.some(chapter => chapter.status === 'published' && !progress.chapters?.[chapter.id] && !!chapter.publishedAt && !!progress.lastReadTimestamp && readingTimestamp(chapter.publishedAt) > readingTimestamp(progress.lastReadTimestamp));
}
export function normalizePassage(text: string) { return text.replace(/\s+/g, ' ').trim(); }
const passageSelector = 'p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre';
const separatedTags = new Set('address article aside blockquote br dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main nav ol p pre section table tbody td tfoot th thead tr ul'.split(' '));
// An internal delimiter cannot be produced by the HTML parser from author text.
export const HIDDEN_SPOILER_MARKER = '\u0000';
export type AuthoredPassage = { text: string; parentIndex: number; childRanges?: [number, number][]; tableCaption?: number; figureCaption?: number };
export function authoredPassages(html: string, hideSpoilers = false, includeCaptions = false, omitFootnoteMarkers = false): AuthoredPassage[] {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const blocks = Array.from(document.body.querySelectorAll(passageSelector));
    const indexes = new Map<Element, number>(blocks.map((block, index) => [block, index]));
    // Find-only entries follow numbered passages so bookmarks and comments
    // still refer to exactly the original passage indexes.
    const captionIndexes = new Map<Element, number>();
    const figureCaptionIndexes = new Map<Element, number>();
    if (includeCaptions) {
        document.body.querySelectorAll('table > caption').forEach((caption, index) => {
            if (!caption.querySelector(passageSelector) && !caption.parentElement?.closest(passageSelector)) {
                captionIndexes.set(caption, index);
            }
        });
        document.body.querySelectorAll('figure > figcaption').forEach((caption, index) => {
            if (!caption.querySelector(passageSelector) && !caption.parentElement?.closest(passageSelector)) {
                figureCaptionIndexes.set(caption, index);
            }
        });
    }
    return [...blocks, ...captionIndexes.keys(), ...figureCaptionIndexes.keys()].map(block => {
        const pieces: string[] = [];
        const rawChildRanges: [number, number][] = [];
        let length = 0;
        const append = (chunk: string) => { pieces.push(chunk); length += chunk.length; };
        const walk = (node: Node, insideChild: boolean) => {
            if (node.nodeType === 3) { append(node.textContent ?? ''); return; }
            if (node.nodeType !== 1) return;
            const element = node as Element;
            const tag = element.tagName.toLowerCase();
            if (hideSpoilers && tag === 'span' && (element.hasAttribute('data-spoiler') || element.classList.contains('spoiler-text'))) {
                append(` ${HIDDEN_SPOILER_MARKER} `); return;
            }
            if (tag === 'script' || tag === 'style') return;
            // A marker is a separate interactive note, not a character inside the prose phrase.
            if (omitFootnoteMarkers && tag === 'span' && element.hasAttribute('data-footnote')) return;
            const directPassage = element !== block && !insideChild && indexes.has(element);
            const start = length;
            const separate = separatedTags.has(tag);
            if (separate) append(' ');
            for (const child of node.childNodes) walk(child, insideChild || directPassage);
            if (separate) append(' ');
            if (directPassage) rawChildRanges.push([start, length]);
        };
        // Imported rich text can contain a numbered block or caption inside a spoiler.
        // Keep its index, but do not start extracting text beneath the concealment boundary.
        if (hideSpoilers && block.parentElement?.closest('span[data-spoiler], span.spoiler-text')) append(HIDDEN_SPOILER_MARKER);
        else walk(block, false);
        const raw = pieces.join('');
        const parent = block.parentElement?.closest(passageSelector);
        const passage: AuthoredPassage = { text: normalizePassage(raw), parentIndex: parent ? indexes.get(parent) ?? -1 : -1 };
        const tableCaption = captionIndexes.get(block);
        if (tableCaption !== undefined) passage.tableCaption = tableCaption;
        const figureCaption = figureCaptionIndexes.get(block);
        if (figureCaption !== undefined) passage.figureCaption = figureCaption;
        if (rawChildRanges.length) {
            // Each nested passage has a surrounding block separator. Track where its
            // words land after whitespace collapses, without losing its DOM position.
            const ranges: [number, number][] = [];
            let nested = 0, normalizedOffset = 0;
            for (const word of raw.matchAll(/\S+/gu)) {
                const position = word.index ?? 0;
                while (nested < rawChildRanges.length && rawChildRanges[nested][1] <= position) nested++;
                if (nested < rawChildRanges.length && rawChildRanges[nested][0] <= position) {
                    const end = normalizedOffset + word[0].length;
                    if (ranges[nested]) ranges[nested][1] = end;
                    else ranges[nested] = [normalizedOffset, end];
                }
                normalizedOffset += word[0].length + 1;
            }
            passage.childRanges = ranges.filter(Boolean);
        }
        return passage;
    });
}
export function authoredPassageTexts(html: string, hideSpoilers = false): string[] {
    return authoredPassages(html, hideSpoilers).map(passage => passage.text);
}
export function resolvePassageIndex(blocks: string[], index: number, quote: string): number | null {
    const normalized = normalizePassage(quote);
    if (!normalized) return null;
    if (normalizePassage(blocks[index] ?? '') === normalized) return index;
    const matches = blocks.map((text, i) => normalizePassage(text) === normalized ? i : -1).filter(i => i >= 0);
    // A changed passage must not silently reopen an unrelated place.
    return matches.length === 1 ? matches[0] : null;
}
export function privateCharacterPreview<T extends {description?: string; goal?: string; descriptionVisibility?: string; goalVisibility?: string}>(character: T): T {
    return { ...character, description: character.descriptionVisibility === 'PRIVATE' ? '' : character.description, goal: character.goalVisibility === 'PUBLIC' ? character.goal : '' };
}

const excerptSegments = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
export const readerPassageExcerpt = (quote: string, limit: number) => {
    if (quote.length <= limit) return quote;
    const boundary = excerptSegments?.segment(quote).containing(limit)?.index ?? limit;
    // Older browsers may not have grapheme segmentation. Don’t split a surrogate pair.
    const safeBoundary = /[\uD800-\uDBFF]/.test(quote.charAt(boundary - 1)) ? boundary - 1 : boundary;
    return `${quote.slice(0, safeBoundary)}…`;
};

