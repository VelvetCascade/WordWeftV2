import { htmlToDOM, type DOMNode } from 'html-react-parser';

// Treat stored rich text as markup without dropping comparisons or other plain text.
export const hasManuscriptMarkup = (text: string) =>
    /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(text);

const blocks = new Set(['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'table', 'tr']);

function readableText(html: string, includeSceneBreaks: boolean): string {
    const read = (nodes: DOMNode[]): string => nodes.map(node => {
        if (node.type === 'text') return node.data;
        if (!('name' in node) || !('children' in node)) return '';
        if (['script', 'style', 'template'].includes(node.name)) return '';
        if (node.name === 'br') return '\n';
        if (node.name === 'hr') return includeSceneBreaks ? '\n\n* * *\n\n' : '\n\n';
        const text = read(node.children as DOMNode[]);
        if (node.name === 'li') return `${text}\n`;
        if (node.name === 'td' || node.name === 'th') return `${text}\t`;
        return blocks.has(node.name) ? `\n\n${text}\n\n` : text;
    }).join('');
    return read(htmlToDOM(html || '')).replace(/\u00a0/g, ' ').replace(/[\t ]+\n/g, '\n').replace(/\n[\t ]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function readableExportText(html: string, includeSceneBreaks: boolean, preserveCode = false): string {
    const normalize = (value: string) => value.replace(/\u00a0/g, ' ').replace(/[\t ]+\n/g, '\n').replace(/\n[\t ]+/g, '\n').replace(/\n{3,}/g, '\n\n');
    const pieces: string[] = [];
    let prose = '';
    const readCode = (nodes: DOMNode[]): string => nodes.map(node => {
        if (node.type === 'text') return node.data;
        if (!('name' in node) || !('children' in node) || ['script', 'style', 'template'].includes(node.name)) return '';
        return node.name === 'br' ? '\n' : readCode(node.children as DOMNode[]);
    }).join('');
    const includesList = (nodes: DOMNode[]): boolean => nodes.some(node =>
        'name' in node && 'children' in node && (node.name === 'ol' || node.name === 'ul' || includesList(node.children as DOMNode[])));
    const listInteger = (value?: string) => value && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
    const nestedListLines = (node: DOMNode, depth = 0): string[] | null => {
        if (!('name' in node) || !('children' in node)) return null;
        const bullet = node.name === 'ul' && node.attribs['data-type'] !== 'taskList';
        if (!bullet && (node.name !== 'ol' || (node.attribs.type && node.attribs.type !== '1'))) return null;
        const items = (node.children as DOMNode[]).filter(item => item.type !== 'text' || !!item.data.trim());
        const reversed = 'reversed' in node.attribs;
        let ordinal = listInteger(node.attribs.start) ?? (reversed ? items.length : 1);
        const lines: string[] = [];
        const indent = '  '.repeat(depth);
        for (const item of items) {
            if (!('name' in item) || item.name !== 'li' || !('children' in item)) return null;
            const [paragraph, ...sublists] = (item.children as DOMNode[]).filter(child => child.type !== 'text' || !!child.data.trim());
            if (!paragraph || !('name' in paragraph) || paragraph.name !== 'p' || !('children' in paragraph)) return null;
            const text = normalize(readCode(paragraph.children as DOMNode[])).trim();
            if (!text || text.includes('\n')) return null;
            ordinal = listInteger(item.attribs.value) ?? ordinal;
            lines.push(`${indent}${bullet ? '•' : `${ordinal}.`} ${text}`);
            for (const sublist of sublists) {
                const nested = nestedListLines(sublist, depth + 1);
                if (!nested) return null;
                lines.push(...nested);
            }
            ordinal += reversed ? -1 : 1;
        }
        return lines.length ? lines : null;
    };
    const walk = (nodes: DOMNode[], plainListMarkers = true) => {
        for (const node of nodes) {
            if (node.type === 'text') { prose += node.data; continue; }
            if (!('name' in node) || !('children' in node) || ['script', 'style', 'template'].includes(node.name)) continue;
            if (node.name === 'br') { prose += '\n'; continue; }
            if (node.name === 'hr') { prose += includeSceneBreaks ? '\n\n* * *\n\n' : '\n\n'; continue; }
            if (preserveCode && node.name === 'pre') {
                // Normalize prose on either side, but retain meaningful
                // indentation and blank lines within the preformatted block.
                const before = normalize(prose + '\n\n');
                pieces.push(pieces.length ? before : before.trimStart(), readCode(node.children as DOMNode[]));
                prose = '\n\n';
                continue;
            }
            const bulletList = node.name === 'ul' && node.attribs['data-type'] !== 'taskList';
            const decimalList = node.name === 'ol' && (!node.attribs.type || node.attribs.type === '1');
            const isNestedList = (bulletList || decimalList) && includesList(node.children as DOMNode[]);
            if (plainListMarkers && isNestedList) {
                const lines = nestedListLines(node);
                if (lines) {
                    const before = normalize(prose + '\n\n');
                    pieces.push(pieces.length ? before : before.trimStart(), lines.join('\n'));
                    prose = '\n\n';
                    continue;
                }
            }
            if (plainListMarkers && (bulletList || decimalList) && !isNestedList) {
                const items = node.children.filter(child => 'name' in child && child.name === 'li');
                const reversed = 'reversed' in node.attribs;
                let ordinal = listInteger(node.attribs.start) ?? (reversed ? items.length : 1);
                prose += '\n\n';
                for (const item of items) {
                    if (!('name' in item) || !('children' in item)) continue;
                    ordinal = listInteger(item.attribs.value) ?? ordinal;
                    prose += bulletList ? '• ' : `${ordinal}. `;
                    const [first, ...remaining] = item.children as DOMNode[];
                    if (first && 'name' in first && 'children' in first && first.name === 'p') walk(first.children as DOMNode[]);
                    else if (first) walk([first]);
                    walk(remaining);
                    prose += '\n';
                    ordinal += reversed ? -1 : 1;
                }
                prose += '\n\n';
                continue;
            }
            const block = blocks.has(node.name);
            if (block) prose += '\n\n';
            walk(node.children as DOMNode[], plainListMarkers && node.name !== 'ol' && node.name !== 'ul');
            if (node.name === 'li') prose += '\n';
            else if (node.name === 'td' || node.name === 'th') prose += '\t';
            else if (block) prose += '\n\n';
        }
    };
    walk(htmlToDOM(html || ''));
    const tail = normalize(prose);
    return pieces.length ? pieces.join('') + tail.trimEnd() : tail.trim();
}

/** Preserve prose boundaries when copying or exporting a manuscript as text. */
export function manuscriptPlainText(html: string, includeSceneBreaks = true): string {
    return readableText(html, includeSceneBreaks);
}

/** Preserve preformatted code when a writer copies or downloads plain text. */
export function manuscriptExportText(html: string): string {
    return /<(?:pre|ol|ul)(?:\s|>)/i.test(html) ? readableExportText(html, true, true) : readableText(html, true);
}

/** Count prose, not inline tags, annotation attributes, or scene-break decoration. */
export function manuscriptWordCount(html: string): number {
    const text = readableText(html, false);
    return text ? text.split(/\s+/u).filter(Boolean).length : 0;
}
