export type ReaderTextAnchor = { node: Text; offset: number; top: number };

function textRectAt(node: Text, offset: number): DOMRect | null {
    if (offset >= node.length) return null;
    const range = node.ownerDocument.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    const rect = range.getBoundingClientRect();
    return rect.height > 0 ? rect : null;
}

/** Find a rendered character on or just below the reading line, not just the paragraph’s upper edge. */
export function captureReaderTextAnchor(paragraph: HTMLElement, readingLine: number): ReaderTextAnchor | null {
    const walker = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (!node.length || !node.data.trim()) continue;
        const range = node.ownerDocument.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (box.height === 0 || box.bottom <= readingLine) continue;
        let start = 0;
        let end = node.length - 1;
        while (start < end) {
            const middle = Math.floor((start + end) / 2);
            const char = textRectAt(node, middle);
            if (!char || char.bottom <= readingLine) start = middle + 1;
            else end = middle;
        }
        const char = textRectAt(node, start);
        if (char) return { node, offset: start, top: char.top };
    }
    return null;
}

export function currentReaderTextTop(anchor: ReaderTextAnchor): number | null {
    return anchor.node.isConnected ? textRectAt(anchor.node, anchor.offset)?.top ?? null : null;
}

/** Store only offsets, never the chapter’s text, in a browser history entry. */
export function readerTextOffset(paragraph: HTMLElement, anchor: ReaderTextAnchor): number | null {
    if (!paragraph.contains(anchor.node)) return null;
    const range = paragraph.ownerDocument.createRange();
    range.setStart(paragraph, 0);
    range.setEnd(anchor.node, anchor.offset);
    return range.toString().length;
}

export function readerTextRectAtOffset(paragraph: HTMLElement, offset: number): DOMRect | null {
    if (!Number.isSafeInteger(offset) || offset < 0) return null;
    const walker = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (offset < node.length) return textRectAt(node, offset);
        offset -= node.length;
    }
    return null;
}

export function readerTextTopAtOffset(paragraph: HTMLElement, offset: number): number | null {
    return readerTextRectAtOffset(paragraph, offset)?.top ?? null;
}
