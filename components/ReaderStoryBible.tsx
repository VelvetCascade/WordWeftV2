import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import * as api from '../api/client';
import type { StoryBibleEntry, Chapter, Character } from '../types';
import { usePlanningCollection } from '../hooks/usePlanningCollection';
import { PlanningLoadState } from './PlanningLoadState';
import { StoryBibleEntries } from './StoryBibleEntries';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import '../styles/story-planning.css';

export function ReaderStoryBible({ bookId, chapterId, characterId, characters, chapters = [], refreshKey = '' }: { bookId: string; chapterId?: string; characterId?: string; characters?: Character[]; chapters?: Chapter[]; refreshKey?: string }) {
    const collection = usePlanningCollection<StoryBibleEntry>(`${bookId}:${chapterId || ''}:${characterId || ''}:${refreshKey}`, useCallback(() => api.getStoryBibleEntries(bookId, { chapterId, characterId, readerView: true }), [bookId, chapterId, characterId, refreshKey]));
    const cast = usePlanningCollection<Character>(`${bookId}:${refreshKey}`, useCallback(() => characters ? Promise.resolve(characters) : api.getCharactersByBookId(bookId, chapterId), [bookId, chapterId, refreshKey, characters]));
    const retry = useRef<{ trigger: HTMLButtonElement; keyboard: boolean; started: boolean } | null>(null);
    const detailsHeading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        const pending = retry.current;
        if (!pending) return;
        if (collection.loading) {
            pending.started = true;
            return;
        }
        if (!pending.started) return;
        retry.current = null;
        if (!collection.loadError && pending.keyboard &&
            (document.activeElement === pending.trigger || document.activeElement === document.body)) {
            detailsHeading.current?.focus();
        }
    }, [collection.loading, collection.loadError]);
    return <section className="ww-bible-reader" aria-label="Known story details">
        <h3 ref={detailsHeading} tabIndex={-1} className="font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Story details</h3>
        <p className="ww-bible-help">Starting details and reveals from chapters you’ve completed. Future reveals stay hidden.</p>
        {collection.loading && <p role="status" className="ww-planning-load">Loading story details…</p>}
        {(collection.loadError || (collection.loading && retry.current)) && (
            <div className="ww-studio-alert ww-planning-load">
                {collection.loadError && <p role="alert">{collection.loadError}</p>}
                <button type="button" aria-disabled={collection.loading || undefined} onClick={event => {
                    if (collection.loading || retry.current) return;
                    retry.current = { trigger: event.currentTarget, keyboard: event.detail === 0, started: false };
                    collection.retry();
                }}>{collection.loading ? 'Retrying…' : 'Try again'}</button>
            </div>
        )}
        {!collection.loading && !collection.loadError && collection.data.length === 0 && <p className="ww-bible-help">No story details here yet. Public details appear when the writer adds them. Chapter reveals appear after you finish the relevant chapter.</p>}
        {!collection.loading && !collection.loadError && collection.data.length > 0 && <p role="status" className="ww-bible-help">{collection.data.length.toLocaleString()} {collection.data.length === 1 ? "story detail" : "story details"} available</p>}
        {cast.loading && <p role="status" className="ww-planning-load">Loading linked characters…</p>}
        {cast.loadError && <PlanningLoadState loading={false} error={cast.loadError} retry={cast.retry} label="character links" />}
        <StoryBibleEntries entries={collection.data} characters={cast.data} chapters={chapters} />
    </section>;
}
export function ReaderStoryBibleDialog({ onClose, isOpen, ...props }: React.ComponentProps<typeof ReaderStoryBible> & { isOpen: boolean; onClose: () => void }) {
    const ref = useDialog(isOpen, onClose);
    const present = usePresence(isOpen);
    if (!present) return null;
    const currentIndex = props.chapters?.findIndex(chapter => chapter.id === props.chapterId && chapter.status === "published") ?? -1;
    const current = currentIndex < 0 ? undefined : props.chapters?.[currentIndex];
    return <div className="ww-bible-overlay ww-presence" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined} onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}><div ref={ref} className="ww-bible-panel" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-bible-title" aria-describedby={current ? "reader-bible-scope" : undefined}><header><h2 id="reader-bible-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Story Bible</h2><button type="button" aria-label="Close Story Bible" onClick={onClose}><X size={20}/></button></header>{current && <p id="reader-bible-scope" className="ww-bible-help [overflow-wrap:anywhere]">For chapter: <bdi dir="auto">{current.title?.trim() || `Chapter ${(currentIndex + 1).toLocaleString()}`}</bdi></p>}<ReaderStoryBible {...props}/></div></div>;
}
