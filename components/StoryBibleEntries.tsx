import { revealDisclosureOpening } from '../utils/revealReaderBlock';
import React from 'react';
import { manuscriptPlainText } from '../utils/manuscriptText';
import type { Character, Chapter, StoryBibleEntry } from '../types';
import { bibleKinds } from '../utils/storyBible';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

export function storyBibleChapterLabel(chapter: Chapter, index: number, chapterOrderKnown = true) {
    const canonical = `Chapter ${index + 1}`;
    const fallback = `Chapter ${(index + 1).toLocaleString()}`;
    const title = typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '';
    if (!chapterOrderKnown) return title || 'Untitled chapter';
    return title && title !== canonical && title !== fallback ? `${fallback}: ${title}` : fallback;
}

export function storyBibleRevealStatusSuffix(status: Chapter['status']) {
    if (status === 'published') return '';
    return status === 'draft' || status === 'scheduled' ? ' · not released' : ' · release unknown';
}

function revealGateLabel(chapters: Chapter[], id: StoryBibleEntry['revealChapterId'], chapterOrderKnown: boolean) {
    if (!id) return 'No chapter gate';
    const index = chapters.findIndex(chapter => chapter.id === id);
    if (index < 0) return 'Reveal chapter unavailable';
    const chapter = chapters[index];
    return `After ${storyBibleChapterLabel(chapter, index, chapterOrderKnown)}${storyBibleRevealStatusSuffix(chapter.status)}`;
}

const revealDetailOpening = revealDisclosureOpening('.ww-bible-panel');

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

function ReaderBibleReveal({ title, detail, cast, isLong }: { title: string; detail: string; cast: React.ReactNode; isLong: boolean }) {
    const disclosure = React.useRef<HTMLDetailsElement>(null);
    const body = React.useRef<HTMLDivElement>(null);
    const [hasOverflow, setHasOverflow] = React.useState(false);
    React.useLayoutEffect(() => {
        const details = disclosure.current;
        const content = body.current;
        const summary = details?.querySelector('summary');
        const panel = details?.closest<HTMLElement>('.ww-bible-panel');
        const header = panel?.querySelector(':scope > header');
        if (!details || !content || !summary || !panel) return;
        const measure = () => {
            const stickyHeight = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
            setHasOverflow(details.open && summary.getBoundingClientRect().height + content.getBoundingClientRect().height + 12 > panel.clientHeight - stickyHeight);
        };
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        [content, summary, panel, ...(header ? [header] : [])].forEach(node => observer?.observe(node));
        details.addEventListener('toggle', measure);
        window.addEventListener('resize', measure);
        measure();
        return () => {
            observer?.disconnect();
            details.removeEventListener('toggle', measure);
            window.removeEventListener('resize', measure);
        };
    }, []);
    return <details ref={disclosure} onKeyDown={dismissDetailOnEscape}>
        <summary tabIndex={0} onClick={revealDetailOpening}><bdi>{title}</bdi> <span className="ww-bible-reveal-label">Reveal detail</span><span className="ww-bible-hide-label">Hide detail</span></summary>
        <div ref={body}><p dir="auto" className="[unicode-bidi:plaintext]">{detail}</p>{cast}</div>
        {(isLong || hasOverflow) && <button type="button" className="mt-2 min-h-11 rounded px-2 underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={() => { if (disclosure.current) hideRevealedDetail(disclosure.current); }}>Hide revealed detail</button>}
    </details>;
}

export const decodeStoryBibleText = (text: string) => /&(?:amp|quot|apos|lt|gt|nbsp|#(?:x[a-f0-9]+|[0-9]+));/i.test(text)
    ? manuscriptPlainText(text.replaceAll('<', '&lt;').replaceAll('>', '&gt;')) : text;
export const storyDetailTitle = (title: unknown) => typeof title === 'string' && title.trim() ? decodeStoryBibleText(title) || 'Untitled story detail' : 'Untitled story detail';

export const storyBibleCharacterName = (name: unknown): string => typeof name === 'string' ? decodeStoryBibleText(name).trim() : '';

export function StoryBibleEntries({ entries, characters = [], chapters = [], onEdit, onDelete, busy = false, showUnavailableCast = false, chapterOrderKnown = true, listRef }: {
    entries: StoryBibleEntry[]; listRef?: React.Ref<HTMLDivElement>; characters?: Character[]; chapters?: Chapter[]; showUnavailableCast?: boolean; chapterOrderKnown?: boolean;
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
        {entry.kind === 'SECRET' && !onEdit ? <ReaderBibleReveal
            title={typeof entry.title === "string" && entry.title.trim() ? decodeStoryBibleText(entry.title) || "Untitled reveal" : "Untitled reveal"}
            detail={readableDetail(entry.detail)} cast={linkedCast} isLong={typeof entry.detail === 'string' && entry.detail.length > 650} /> : <><h4 dir="auto" id={`${idPrefix}-${encodeURIComponent(entry.id)}`} data-story-bible-result={onEdit ? true : undefined} tabIndex={onEdit ? -1 : undefined} className={onEdit ? "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" : undefined}>{entryTitle}</h4>{typeof entry.detail === "string" && entry.detail.length > 650 && !onEdit ? <details onKeyDown={dismissDetailOnEscape}>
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
        {onEdit && <div className="ww-bible-entry-footer"><small>{entry.visibility === 'PRIVATE' ? 'Hidden from readers' : entry.visibility === 'PUBLIC' ? revealGateLabel(chapters, entry.revealChapterId, chapterOrderKnown) : 'Reader visibility unconfirmed'}</small><div><button type="button" data-story-bible-edit-id={entry.id} aria-describedby={`${idPrefix}-${encodeURIComponent(entry.id)}`} disabled={busy} onClick={event => onEdit(entry, event.currentTarget)}>Edit entry</button><button type="button" aria-describedby={`${idPrefix}-${encodeURIComponent(entry.id)}`} disabled={busy || !onDelete} onClick={() => onDelete?.(entry)}>Delete entry</button></div></div>}
    </article>; })}</div>;
}
