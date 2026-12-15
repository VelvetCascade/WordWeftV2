import React from 'react';
import { manuscriptPlainText } from '../utils/manuscriptText';
import type { Character, Chapter, StoryBibleEntry } from '../types';
import { bibleKinds } from '../utils/storyBible';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

export function storyBibleChapterLabel(chapter: Chapter, index: number) {
    const canonical = `Chapter ${index + 1}`;
    const fallback = `Chapter ${(index + 1).toLocaleString()}`;
    const title = typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '';
    return title && title !== canonical && title !== fallback ? `${fallback}: ${title}` : fallback;
}

function revealGateLabel(chapters: Chapter[], id: StoryBibleEntry['revealChapterId']) {
    if (!id) return 'No chapter gate';
    const index = chapters.findIndex(chapter => chapter.id === id);
    if (index < 0) return 'Reveal chapter unavailable';
    const chapter = chapters[index];
    return `After ${storyBibleChapterLabel(chapter, index)}${chapter.status === 'published' ? '' : ' · not released'}`;
}

const revealDetailOpening = (event: React.MouseEvent<HTMLElement>) => {
    const summary = event.currentTarget;
    const details = summary.closest('details');
    if (event.detail !== 0 || document.activeElement !== summary || !details || details.open) return;
    requestAnimationFrame(() => {
        const paragraph = details.querySelector('p');
        if (!details.open || !paragraph || document.activeElement !== summary) return;
        const pane = summary.closest<HTMLElement>('.ww-bible-panel');
        if (!pane) return;
        const viewport = window.visualViewport;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
        const box = pane.getBoundingClientRect();
        const top = Math.max(viewportTop, box.top + pane.clientTop) + 8;
        const bottom = Math.min(viewportBottom, box.top + pane.clientTop + pane.clientHeight) - 8;
        const title = summary.getBoundingClientRect();
        const text = paragraph.getBoundingClientRect();
        const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight) || 20;
        const opening = Math.min(text.bottom, text.top + lineHeight * 2);
        const shift = title.top < top || opening - title.top > bottom - top
            ? title.top - top : Math.max(0, opening - bottom);
        if (shift) pane.scrollBy({ top: shift, behavior: 'instant' });
    });
};

const hideRevealedDetail = (details: HTMLDetailsElement) => {
    details.open = false;
    const summary = details.querySelector('summary');
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
};

const dismissDetailOnEscape = (event: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (!event.currentTarget.open || event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    hideRevealedDetail(event.currentTarget);
};

const decodeStoryBibleText = (text: string) => /&(?:amp|quot|apos|lt|gt|nbsp|#(?:x[a-f0-9]+|[0-9]+));/i.test(text)
    ? manuscriptPlainText(text.replaceAll('<', '&lt;').replaceAll('>', '&gt;')) : text;
const storyDetailTitle = (title: unknown) => typeof title === 'string' && title.trim() ? decodeStoryBibleText(title) || 'Untitled story detail' : 'Untitled story detail';

export const storyBibleCharacterName = (name: unknown): string => typeof name === 'string' ? decodeStoryBibleText(name).trim() : '';

export function StoryBibleEntries({ entries, characters = [], chapters = [], onEdit, onDelete, busy = false, showUnavailableCast = false, listRef }: {
    entries: StoryBibleEntry[]; listRef?: React.Ref<HTMLDivElement>; characters?: Character[]; chapters?: Chapter[]; showUnavailableCast?: boolean;
    onEdit?: (entry: StoryBibleEntry, source: HTMLButtonElement) => void; onDelete?: (entry: StoryBibleEntry) => void; busy?: boolean;
}) {
    const idPrefix = React.useId();
    const linkedCharacterName = (id: string) => {
        const name = Array.isArray(characters) ? characters.find(character => character?.id === id)?.name : undefined;
        return storyBibleCharacterName(name) || 'Character unavailable';
    };
    const readableDetail = (detail: unknown) => typeof detail === "string" && detail.trim() ? decodeStoryBibleText(detail) || "Detail text unavailable." : "Detail text unavailable.";
    return <div ref={listRef} className="ww-bible-entries">{entries.map(entry => {
        const entryTitle = storyDetailTitle(entry.title);
        const linkedIds = Array.isArray(entry.characterIds) ? [...new Set(entry.characterIds.flatMap(id => typeof id === 'string' && id.trim() ? [id.trim()] : []))] : [];
        const linkedCast = ((Array.isArray(characters) && characters.length > 0) || showUnavailableCast) && linkedIds.length > 0 && <p className="ww-bible-linked-cast"><span className="mr-1 font-semibold">Characters:</span>{linkedIds.map((id, index) => <React.Fragment key={`${id}:${index}`}>{index > 0 && ' · '}<bdi dir="auto">{linkedCharacterName(id)}</bdi></React.Fragment>)}</p>;
        return <article key={entry.id} className="ww-bible-entry ww-arrive-quiet">
        <div className="ww-bible-entry-meta"><span>{typeof bibleKinds[entry.kind] === 'string' ? bibleKinds[entry.kind] : 'Story detail'}</span>{onEdit && <span>{entry.visibility === 'PRIVATE' ? 'Private plan' : entry.visibility === 'PUBLIC' ? entry.revealChapterId ? 'Chapter reveal' : 'Public from the start' : 'Visibility unavailable'}</span>}</div>
        {entry.kind === 'SECRET' && !onEdit ? <details onKeyDown={dismissDetailOnEscape}><summary tabIndex={0} onClick={revealDetailOpening}><bdi>{typeof entry.title === "string" && entry.title.trim() ? decodeStoryBibleText(entry.title) || "Untitled reveal" : "Untitled reveal"}</bdi> <span className="ww-bible-reveal-label">Reveal detail</span><span className="ww-bible-hide-label">Hide detail</span></summary><p dir="auto" className="[unicode-bidi:plaintext]">{readableDetail(entry.detail)}</p>{linkedCast}{typeof entry.detail === 'string' && entry.detail.length > 650 && <button type="button" className="mt-2 min-h-11 rounded px-2 underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={event => {
                const details = event.currentTarget.closest('details');
                if (details) hideRevealedDetail(details);
            }}>Hide revealed detail</button>}</details> : <><h4 dir="auto" id={`${idPrefix}-${encodeURIComponent(entry.id)}`} data-story-bible-result={onEdit ? true : undefined} tabIndex={onEdit ? -1 : undefined} className={onEdit ? "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" : undefined}>{entryTitle}</h4>{typeof entry.detail === "string" && entry.detail.length > 650 && !onEdit ? <details onKeyDown={dismissDetailOnEscape}>
            <summary onClick={revealDetailOpening}><span className="ww-bible-reveal-label">Read full detail</span><span className="ww-bible-reveal-label sr-only"> for <bdi>{entryTitle}</bdi></span><span className="ww-bible-hide-label">Show less</span><span className="ww-bible-hide-label sr-only"> of <bdi>{entryTitle}</bdi></span></summary>
            <p dir="auto" className="[unicode-bidi:plaintext]">{readableDetail(entry.detail)}</p>
            <button type="button" className="mt-2 rounded px-1 underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                onClick={event => {
                    const details = event.currentTarget.closest('details');
                    if (!details) return;
                    details.open = false;
                    const summary = details.querySelector('summary');
                    summary?.focus({ preventScroll: true });
                    summary?.scrollIntoView({ block: 'center' });
                }}>Show less</button>
        </details> : <p dir="auto" className="[unicode-bidi:plaintext]">{readableDetail(entry.detail)}</p>}</>}
        {(entry.kind !== "SECRET" || onEdit) && linkedCast}
        {onEdit && <div className="ww-bible-entry-footer"><small>{revealGateLabel(chapters, entry.revealChapterId)}</small><div><button type="button" aria-describedby={`${idPrefix}-${encodeURIComponent(entry.id)}`} disabled={busy} onClick={event => onEdit(entry, event.currentTarget)}>Edit entry</button><button type="button" aria-describedby={`${idPrefix}-${encodeURIComponent(entry.id)}`} disabled={busy || !onDelete} onClick={() => onDelete?.(entry)}>Delete entry</button></div></div>}
    </article>; })}</div>;
}
