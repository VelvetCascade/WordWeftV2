import React, { useEffect, useRef, useState } from 'react';
import { privateCharacterPreview } from '../utils/readingTools';
import type { Character, Chapter } from '../types';
import { XMarkIcon } from './icons/Icons';
import { ResilientImage } from './ResilientImage';
import { useDialog } from '../hooks/useDialog';
import { ReaderStoryBible } from './ReaderStoryBible';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { revealDisclosureOpening } from '../utils/revealReaderBlock';
import '../styles/character-preview.css';

const revealCharacterSpoilerOpening = revealDisclosureOpening('.ww-character-preview-panel');

interface CharacterPreviewProps {
    character: Character | null;
    isOpen: boolean;
    onClose: () => void;
    previewChapterId?: string;
    onPreviewChapterChange?: (chapterId: string) => void;
    chapters?: Chapter[];
    chapterRosterIncomplete?: boolean;
    characters?: Character[];
    parentCast?: React.ComponentProps<typeof ReaderStoryBible>['parentCast'];
    knownRevision?: string;
}

export const CharacterPreview: React.FC<CharacterPreviewProps> = ({ character, isOpen, onClose, previewChapterId, onPreviewChapterChange, chapters, chapterRosterIncomplete = false, characters, parentCast, knownRevision }) => {
    const publicCharacter = character ? privateCharacterPreview(character) : null;
    const dialogRef = useDialog(isOpen, onClose);
    const previewHeader = useRef<HTMLElement>(null);
    const identityHeading = useRef<HTMLHeadingElement>(null);
    const backdropPress = useRef(false);
    const [showStickyName, setShowStickyName] = useState(false);
    const spoilerDisclosure = useRef<HTMLDetailsElement>(null);
    const [spoilerNeedsEndControl, setSpoilerNeedsEndControl] = useState(false);
    useEffect(() => {
        const details = spoilerDisclosure.current;
        const panel = dialogRef.current;
        const header = previewHeader.current;
        const summary = details?.querySelector('summary');
        const note = details?.querySelector('p');
        if (!isOpen || !details || !panel || !header || !summary || !note) {
            setSpoilerNeedsEndControl(false);
            return;
        }
        const measure = () => setSpoilerNeedsEndControl(details.open
            && summary.offsetHeight + note.offsetHeight + 8 > panel.clientHeight - header.offsetHeight);
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        [panel, header, summary, note].forEach(element => resize?.observe(element));
        details.addEventListener('toggle', measure);
        window.addEventListener('resize', measure);
        measure();
        return () => {
            details.removeEventListener('toggle', measure);
            window.removeEventListener('resize', measure);
            resize?.disconnect();
        };
    }, [isOpen, character?.id, character?.spoilerDetails, previewChapterId, dialogRef]);
    useEffect(() => { setShowStickyName(false); }, [isOpen, character?.id]);
    const syncStickyName = () => {
        const heading = identityHeading.current;
        const header = previewHeader.current;
        if (heading && header) setShowStickyName(heading.getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom);
    };
    if (!isOpen || !publicCharacter) return null;
    character = publicCharacter;
    const displayRole = typeof character.role === 'string' ? decodeDisplayEntities(character.role).trim() : '';
    const displayName = (typeof character.name === 'string' && decodeDisplayEntities(character.name).trim()) || 'Unknown character';
    const hasText = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
    const hasBackground = hasText(character.description);
    const hasGoal = hasText(character.goal);
    const hasSpoiler = hasText(character.spoilerDetails);
    const released = (chapters ?? []).filter(chapter => chapter.status === 'published');
    const revealIndex = released.findIndex(chapter => chapter.id === character?.spoilerChapterId);
    const currentIndex = released.findIndex(chapter => chapter.id === previewChapterId);
    const spoilerPermitted = !character.spoilerChapterId || (revealIndex >= 0 && currentIndex >= revealIndex);
    const revealPosition = (chapters ?? []).findIndex(chapter => chapter.id === character.spoilerChapterId && chapter.status === 'published');
    const hideSpoiler = (details: HTMLDetailsElement) => {
        details.open = false;
        const summary = details.querySelector('summary');
        const panel = dialogRef.current;
        const header = previewHeader.current;
        if (!summary) return;
        summary.focus({ preventScroll: true });
        if (!panel || !header) return;
        const bounds = summary.getBoundingClientRect();
        const top = header.getBoundingClientRect().bottom + 8;
        const bottom = panel.getBoundingClientRect().bottom - 8;
        const shift = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    };
    return (
        <div className="ww-character-preview-overlay"
            onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }}
            onPointerCancel={() => { backdropPress.current = false; }}
            onClick={event => {
                const dismiss = backdropPress.current && event.target === event.currentTarget;
                backdropPress.current = false;
                if (dismiss) onClose();
            }}>
            <div className="ww-character-preview-panel" ref={dialogRef} onScroll={syncStickyName} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="character-preview-name">
                <header ref={previewHeader}><span className="min-w-0 truncate pe-2" aria-hidden={showStickyName || undefined}>{showStickyName ? <bdi dir="auto">{displayName}</bdi> : "Story guide"}</span><button type="button" onClick={onClose} className="shrink-0" aria-label="Close character guide"><XMarkIcon className="w-5 h-5" /></button></header>
                <div className="ww-character-preview-identity"><ResilientImage src={character.imageUrl} alt="" aria-hidden="true" fallbackLabel={displayName} className="ww-character-preview-avatar" /><div>{displayRole && <span><bdi dir="auto">{displayRole}</bdi></span>}<h2 ref={identityHeading} id="character-preview-name" dir="auto" tabIndex={-1} data-dialog-focus className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{displayName}</h2></div></div>
                {onPreviewChapterChange && released.some(chapter => typeof chapter.id === 'string' && chapter.id.trim()) && <section>
                    <label className="grid gap-2 text-sm font-semibold">Preview as a reader
                        <select className="min-h-11 min-w-0 rounded-md border border-current bg-transparent px-2 focus-visible:outline focus-visible:outline-2"
                            value={previewChapterId ?? ''} onChange={event => onPreviewChapterChange(event.currentTarget.value)}>
                            <option value="">Before the first chapter</option>
                            {(chapters ?? []).map((chapter, index) => chapter.status === 'published' && typeof chapter.id === 'string' && chapter.id.trim() ? <option key={chapter.id} value={chapter.id} dir="auto">
                                {!chapterRosterIncomplete && `Chapter ${(index + 1).toLocaleString()}: `}{(typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '') || 'Untitled chapter'}
                            </option> : null)}
                        </select>
                    </label>
                </section>}
                {hasBackground && <section><h3>Background</h3><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.description}</p></section>}
                {hasGoal && <section className="ww-character-preview-goal"><h3>Current goal</h3><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.goal}</p></section>}
                {hasSpoiler && spoilerPermitted ? <section><details ref={spoilerDisclosure} className="ww-character-preview-spoiler" onKeyDown={event => {
                    if (event.key !== 'Escape' || !event.currentTarget.open || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    event.stopPropagation();
                    hideSpoiler(event.currentTarget);
                }}><summary tabIndex={0} onClick={revealCharacterSpoilerOpening} className="min-h-11 cursor-pointer content-center rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"><span className="ww-character-preview-spoiler-show">Reveal spoiler details</span><span className="ww-character-preview-spoiler-hide">Hide spoiler details</span></summary><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.spoilerDetails}</p>{(spoilerNeedsEndControl || (typeof character.spoilerDetails === 'string' && character.spoilerDetails.length > 650)) &&
                    <button type="button" className="mt-2 min-h-11 rounded px-2 underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                        const details = event.currentTarget.closest('details');
                        if (details) hideSpoiler(details);
                    }}>Hide these spoiler details</button>}</details></section> : character.spoilerAvailable || hasSpoiler ? <section><p>{!chapterRosterIncomplete && revealIndex >= 0 && currentIndex >= 0 && revealPosition >= 0 && currentIndex < revealIndex
                    ? `More details become available in Chapter ${(revealPosition + 1).toLocaleString()}.`
                    : 'More details become available later in the story.'}</p></section> : null}
                <ReaderStoryBible key={character.id} bookId={character.bookId} chapterId={previewChapterId} characterId={character.id} characters={characters} parentCast={parentCast} chapters={chapters} refreshKey={knownRevision} />
                {!hasBackground && !hasGoal && <p className="ww-character-preview-empty">No initial background or goal has been shared for this character.</p>}
            </div>
        </div>
    );
};
