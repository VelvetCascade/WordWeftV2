import { contentWarningLabels } from '../seo/metadata.mjs';
import { htmlToDOM, type DOMNode } from 'html-react-parser';
import { decodeDisplayEntities } from './storyDisplayTitle.ts';

export interface ChapterSnapshot {
    title: string; content: string; contentWarnings?: readonly string[]; disclaimerNote?: string | null;
}
export const isReadableChapterSnapshot = (value: unknown): value is ChapterSnapshot => {
    if (!value || typeof value !== 'object') return false;
    const snapshot = value as Partial<ChapterSnapshot>;
    return typeof snapshot.title === 'string' && typeof snapshot.content === 'string'
        && (snapshot.contentWarnings == null || (Array.isArray(snapshot.contentWarnings) && snapshot.contentWarnings.every(warning => typeof warning === 'string')))
        && (snapshot.disclaimerNote == null || typeof snapshot.disclaimerNote === 'string');
};

type ManuscriptDirection = 'ltr' | 'rtl' | 'auto';
export interface ManuscriptLine { text: string; signature: string; annotations: string[]; direction?: ManuscriptDirection }
export interface DiffRow { kind: 'equal' | 'delete' | 'add'; line: ManuscriptLine; before?: number; after?: number }
export interface WordChange { text: string; changed: boolean }

const textBlocks = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'cite', 'summary', 'li', 'td', 'th']);
const ignored = new Set(['script', 'style', 'template']);
const aliases: Record<string, string> = { b: 'strong', i: 'em', strike: 's' };
const attributes = new Set(['href', 'src', 'alt', 'width', 'height', 'style', 'colspan', 'rowspan', 'start',
    'data-mood', 'data-footnote', 'data-spoiler', 'data-type', 'data-id', 'data-label', 'data-pullquote']);

const manuscriptDirection = (value: string | undefined): ManuscriptDirection | undefined => {
    const direction = value?.toLowerCase();
    return direction === 'ltr' || direction === 'rtl' || direction === 'auto' ? direction : undefined;
};
const directionLabel = (value: string | undefined): string | undefined => {
    switch (manuscriptDirection(value)) {
        case 'ltr': return 'Left-to-right text';
        case 'rtl': return 'Right-to-left text';
        case 'auto': return 'Automatic text direction';
    }
};

function signature(node: DOMNode): string {
    if (node.type === 'text') return node.data.replace(/\u00a0/g, ' ');
    if (!('name' in node) || !('children' in node) || ignored.has(node.name)) return '';
    const attrs = Object.entries(node.attribs).filter(([key]) => attributes.has(key));
    const direction = directionLabel(node.attribs.dir);
    if (direction) attrs.push(['dir', direction]);
    attrs.sort(([a], [b]) => a.localeCompare(b));
    if ('data-footnote' in node.attribs) return JSON.stringify(['footnote', node.attribs['data-footnote']]);
    if ((node.attribs.class || '').split(/\s+/).includes('spoiler-text') && !('data-spoiler' in node.attribs)) attrs.push(['data-spoiler', 'true']);
    // Editor-generated classes and paragraph IDs are not manuscript changes.
    return JSON.stringify([aliases[node.name] || node.name, attrs, node.children.map(signature)]);
}
function textOf(node: DOMNode): string {
    if (node.type === 'text') return node.data.replace(/\u00a0/g, ' ');
    if (!('name' in node) || !('children' in node) || ignored.has(node.name)) return '';
    if (node.name === 'br') return '\n';
    if (node.name === 'img') return `[Image: ${node.attribs.alt || 'Untitled'} · ${node.attribs.src || ''}]`;
    if ('data-footnote' in node.attribs) return `[Footnote: ${node.attribs['data-footnote']}]`;
    return node.children.map(textOf).join('');
}
const comparisonGraphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function graphemes(value: string): string[] {
    return comparisonGraphemes ? Array.from(comparisonGraphemes.segment(value), part => part.segment) : Array.from(value);
}

function descriptions(node: DOMNode, labels = new Set<string>()): string[] {
    if (!('name' in node) || !('children' in node)) return [...labels];
    const name = aliases[node.name] || node.name;
    const direction = directionLabel(node.attribs.dir);
    if (direction) labels.add(direction);
    const emphasis = ({ strong: 'Bold', em: 'Italic', u: 'Underline', s: 'Strikethrough' } as Record<string, string>)[name];
    if (emphasis) {
        const words = graphemes(textOf(node).replace(/\s+/gu, ' ').trim());
        const snippet = words.slice(0, 55).join('').trimEnd();
        labels.add(snippet ? `${emphasis}: “${snippet}${words.length > 55 ? '…' : ''}”` : emphasis);
    }
    if (name === 'a') labels.add(`Link: ${node.attribs.href || 'No destination'}`);
    if (name === 'code') labels.add('Code');
    if (/^h[1-6]$/.test(name)) labels.add(`Heading ${name.slice(1)}`);
    if (name === 'pre') labels.add('Code block');
    if (name === 'img') labels.add('Image');
    if ('data-spoiler' in node.attribs || (node.attribs.class || '').split(/\s+/).includes('spoiler-text')) labels.add('Spoiler');
    if ('data-footnote' in node.attribs) labels.add('Footnote');
    if (node.attribs['data-type'] === 'mention') labels.add('Character link');
    if (node.attribs.style) labels.add(`Style: ${node.attribs.style}`);
    (node.children as DOMNode[]).forEach(child => descriptions(child, labels));
    return [...labels];
}

/** Paragraphs act as stable lines, independent of viewport wrapping. Never render manuscript HTML in a diff. */
export function manuscriptLines(html: string): ManuscriptLine[] {
    const lines: ManuscriptLine[] = [];
    const visit = (nodes: DOMNode[], context: string[] = [], inheritedDirection?: ManuscriptDirection) => {
        for (const node of nodes) {
            if (node.type === 'text') {
                if (node.data.trim()) lines.push({ text: node.data, signature: JSON.stringify([context, node.data]), annotations: context, direction: inheritedDirection });
                continue;
            }
            if (!('name' in node) || !('children' in node) || ignored.has(node.name)) continue;
            const next = [...context];
            const direction = manuscriptDirection(node.attribs.dir) ?? inheritedDirection;
            const label = directionLabel(node.attribs.dir);
            if (label) next.push(label);
            if (node.attribs['data-mood']) next.push(`Atmosphere: ${node.attribs['data-mood']}`);
            if (node.name === 'blockquote') next.push('data-pullquote' in node.attribs ? 'Pull quote' : 'Quotation');
            if (node.name === 'details') next.push('Expandable section');
            if (node.name === 'ul') next.push('Bullet list');
            if (node.name === 'ol') {
                const orderedMarkers: Record<string, string> = { A: 'Uppercase letters', a: 'Lowercase letters', I: 'Uppercase Roman numerals', i: 'Lowercase Roman numerals' };
                const markerType = node.attribs.type;
                const markerLabel = Object.hasOwn(orderedMarkers, markerType) ? ` · ${orderedMarkers[markerType]}` : '';
                next.push(`Numbered list${markerLabel}${Object.hasOwn(node.attribs, 'reversed') ? ' · descending' : ''}${node.attribs.start ? ` · starts at ${node.attribs.start}` : ''}`);
            }
            if (node.name === 'table') next.push('Table');
            if (node.name === 'th') next.push('Table heading');
            // The editor stores resized columns on each cell, even when the overall table width is unchanged.
            if (node.name === 'td' || node.name === 'th') {
                const widths = node.attribs.colwidth?.split(',').map(width => /^\d+$/u.test(width.trim()) ? Number(width) : NaN);
                if (widths?.every(Number.isSafeInteger) && widths.some(width => width > 0)) {
                    next.push(`Column ${widths.length === 1 ? 'width' : 'widths'}: ${widths.map(width => width > 0 ? `${width.toLocaleString()} px` : 'automatic').join(', ')}`);
                }
            }
            if (node.attribs.colspan || node.attribs.rowspan) next.push(`Cell: ${node.attribs.colspan || 1} columns × ${node.attribs.rowspan || 1} rows`);
            if (!textBlocks.has(node.name) && node.attribs.style) next.push(`Style: ${node.attribs.style}`);
            const nestedBlocks = node.children.some(child => 'name' in child && (textBlocks.has(child.name) || ['ul', 'ol'].includes(child.name)));
            if ((textBlocks.has(node.name) && !nestedBlocks) || node.name === 'hr' || node.name === 'img') {
                lines.push({ text: node.name === 'hr' ? '* * *' : textOf(node),
                    signature: JSON.stringify([next, signature(node)]), annotations: [...new Set([...next, ...descriptions(node)])], direction });
            } else visit(node.children as DOMNode[], next, direction);
        }
    };
    visit(htmlToDOM(html || ''));
    return lines;
}

type Operation<T> = { kind: DiffRow['kind']; value: T };
/** Bounded LCS: trim stable ends first; cap work for unusually large rewrites. */
function compare<T>(before: T[], after: T[], key: (value: T) => string): { operations: Operation<T>[]; simplified: boolean } {
    let start = 0, tail = 0;
    while (start < before.length && start < after.length && key(before[start]) === key(after[start])) start++;
    while (tail < before.length - start && tail < after.length - start && key(before[before.length - 1 - tail]) === key(after[after.length - 1 - tail])) tail++;
    const a = before.slice(start, before.length - tail), b = after.slice(start, after.length - tail);
    const operations: Operation<T>[] = before.slice(0, start).map(value => ({ kind: 'equal', value }));
    const simplified = a.length * b.length > 1_000_000;
    if (simplified || !a.length || !b.length) {
        operations.push(...a.map(value => ({ kind: 'delete' as const, value })), ...b.map(value => ({ kind: 'add' as const, value })));
    } else {
        const width = b.length + 1, matrix = new Uint32Array((a.length + 1) * width);
        const ak = a.map(key), bk = b.map(key);
        for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
            matrix[i * width + j] = ak[i] === bk[j] ? matrix[(i + 1) * width + j + 1] + 1 : Math.max(matrix[(i + 1) * width + j], matrix[i * width + j + 1]);
        }
        let i = 0, j = 0;
        while (i < a.length || j < b.length) {
            if (i < a.length && j < b.length && ak[i] === bk[j]) { operations.push({ kind: 'equal', value: a[i++] }); j++; }
            else if (i < a.length && (j === b.length || matrix[(i + 1) * width + j] >= matrix[i * width + j + 1])) operations.push({ kind: 'delete', value: a[i++] });
            else operations.push({ kind: 'add', value: b[j++] });
        }
    }
    operations.push(...before.slice(before.length - tail).map(value => ({ kind: 'equal' as const, value })));
    return { operations, simplified };
}

export function chapterDiff(before: string, after: string): { rows: DiffRow[]; added: number; deleted: number; simplified: boolean } {
    const result = compare(manuscriptLines(before), manuscriptLines(after), line => line.signature);
    let oldLine = 0, newLine = 0, added = 0, deleted = 0;
    const rows = result.operations.map(({ kind, value: line }) => {
        const row: DiffRow = { kind, line };
        if (kind !== 'add') row.before = ++oldLine;
        if (kind !== 'delete') row.after = ++newLine;
        if (kind === 'add') added++;
        if (kind === 'delete') deleted++;
        return row;
    });
    return { rows, added, deleted, simplified: result.simplified };
}

export function changedWords(before: string, after: string): { before: WordChange[]; after: WordChange[] } {
    const tokens = (text: string) => {
        const result: string[] = [];
        let previousKind: 'space' | 'word' | 'symbol' | undefined;
        for (const unit of graphemes(text)) {
            const kind = /^\s+$/u.test(unit) ? 'space' : /^[\p{L}\p{N}\p{M}_]+$/u.test(unit) ? 'word' : 'symbol';
            if (kind !== 'symbol' && kind === previousKind) result[result.length - 1] += unit;
            else result.push(unit);
            previousKind = kind;
        }
        return result;
    };
    const result = compare(tokens(before), tokens(after), value => value);
    return { before: result.operations.filter(op => op.kind !== 'add').map(op => ({ text: op.value, changed: op.kind === 'delete' })),
        after: result.operations.filter(op => op.kind !== 'delete').map(op => ({ text: op.value, changed: op.kind === 'add' })) };
}

export type DiffGroup = { kind: 'lines'; rows: DiffRow[] } | { kind: 'context'; rows: DiffRow[] };
export function diffGroups(rows: DiffRow[], context = 2): DiffGroup[] {
    const visible = rows.map((row, index) => row.kind !== 'equal' || rows.slice(Math.max(0, index - context), index + context + 1).some(item => item.kind !== 'equal'));
    const groups: DiffGroup[] = [];
    rows.forEach((row, index) => {
        const kind = visible[index] ? 'lines' : 'context';
        if (groups.at(-1)?.kind !== kind) groups.push({ kind, rows: [] });
        groups.at(-1)!.rows.push(row);
    });
    return groups;
}

export function chapterMetadataChanges(before: ChapterSnapshot, after: ChapterSnapshot) {
    const warnings = (values?: readonly string[]) => [...new Set((values || []).map(value => value.trim()).filter(Boolean))].sort().map(value => Object.hasOwn(contentWarningLabels, value)
        ? contentWarningLabels[value as keyof typeof contentWarningLabels]
        : value.replaceAll('_', ' ').toLowerCase()).join(', ') || 'None';
    // Compare what readers see, not two historical storage forms of the same title.
    const displayedTitle = (title: string) => decodeDisplayEntities(title).trim() || 'Untitled chapter';
    return [
        { label: 'Title', before: displayedTitle(before.title), after: displayedTitle(after.title) },
        { label: 'Content warnings', before: warnings(before.contentWarnings), after: warnings(after.contentWarnings) },
        { label: 'Author note', before: before.disclaimerNote?.trim() ? before.disclaimerNote : 'None', after: after.disclaimerNote?.trim() ? after.disclaimerNote : 'None' },
    ].filter(change => change.before !== change.after);
}
