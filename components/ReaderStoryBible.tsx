import React, { useCallback, useId, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import * as api from '../api/client';
import type { StoryBibleEntry, Chapter, Character } from '../types';
import { usePlanningCollection } from '../hooks/usePlanningCollection';
import { StoryBibleEntries, storyBibleCharacterName } from './StoryBibleEntries';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import '../styles/story-planning.css';

type ParentCast = { loading: boolean; failed: boolean; partial: boolean; retry: () => void };

export function ReaderStoryBible({ bookId, chapterId, characterId, characters, parentCast, chapters = [], refreshKey = '' }: { bookId: string; chapterId?: string; characterId?: string; characters?: Character[]; parentCast?: ParentCast; chapters?: Chapter[]; refreshKey?: string }) {
    const collection = usePlanningCollection<StoryBibleEntry>(`${bookId}:${chapterId || ''}:${characterId || ''}:${refreshKey}`, useCallback(async () => {
        const entries = await api.getStoryBibleEntries(bookId, { chapterId, characterId, readerView: true });
        if (!Array.isArray(entries)) throw new Error('WordWeft couldn’t read the story details. Please try again.');
        return entries;
    }, [bookId, chapterId, characterId, refreshKey]));
    const cast = usePlanningCollection<Character>(`${bookId}:${refreshKey}`, useCallback(async () => {
        const entries = characters ?? await api.getCharactersByBookId(bookId, chapterId);
        if (!Array.isArray(entries)) throw new Error('WordWeft couldn’t read the linked characters. Please try again.');
        return entries;
    }, [bookId, chapterId, refreshKey, characters]));
    const retryMessageId = useId();
    const castRetryMessageId = useId();
    const castRetry = useRef<{ trigger: HTMLButtonElement; started: boolean } | null>(null);
    const retry = useRef<{ trigger: HTMLButtonElement; keyboard: boolean; started: boolean } | null>(null);
    const detailsHeading = useRef<HTMLHeadingElement>(null);
    const entries = Array.isArray(collection.data) ? collection.data : [];
    const privateIds = new Set(entries.filter(entry => entry?.visibility === 'PRIVATE' && typeof entry.id === 'string' && (typeof entry.bookId !== 'string' || !entry.bookId.trim() || entry.bookId.trim() === bookId)).map(entry => entry.id.trim()));
    const rawEntries = entries.filter(entry => entry?.visibility !== 'PRIVATE');

    const seenDetails = new Set<string>();
    const readableEntries = rawEntries.filter(entry => {
        if (!entry || (typeof entry.bookId === 'string' && entry.bookId.trim() && entry.bookId.trim() !== bookId) || entry.visibility !== 'PUBLIC' || typeof entry.id !== 'string' || !entry.id.trim() || privateIds.has(entry.id.trim()) || seenDetails.has(entry.id.trim())) return false;
        seenDetails.add(entry.id.trim());
        return true;
    });
    const currentCast = characters ?? cast.data;
    const castLoading = parentCast?.loading ?? cast.loading;
    const castFailure = parentCast
        ? parentCast.failed ? 'The linked characters couldn’t load. Try again.' : ''
        : cast.loadError;
    const localCast = currentCast.filter(character => character && typeof character.id === 'string' && character.id.trim()
        && storyBibleCharacterName(character.name)
        && (typeof character.bookId !== 'string' || !character.bookId.trim() || character.bookId.trim() === bookId));
    const partialCast = !!parentCast?.partial || localCast.length !== currentCast.length;
    const canRetryCast = !!parentCast || characters === undefined;
    const partialEntries = !Array.isArray(collection.data) || readableEntries.length !== rawEntries.length;
    useLayoutEffect(() => {
        const pending = retry.current;
        if (!pending) return;
        if (collection.loading) {
            pending.started = true;
            return;
        }
        if (!pending.started) return;
        retry.current = null;
        if (!collection.loadError && !partialEntries && pending.keyboard &&
            (document.activeElement === pending.trigger || document.activeElement === document.body)) {
            detailsHeading.current?.focus();
        }
    }, [collection.loading, collection.loadError, partialEntries]);
    useLayoutEffect(() => {
        const pending = castRetry.current;
        if (!pending) return;
        if (castLoading) { pending.started = true; return; }
        if (!pending.started) return;
        castRetry.current = null;
        if (!castFailure && !partialCast && (document.activeElement === pending.trigger || document.activeElement === document.body)) detailsHeading.current?.focus();
    }, [castLoading, castFailure, partialCast]);
    return <section className="ww-bible-reader" aria-label="Known story details">
        <h3 ref={detailsHeading} tabIndex={-1} className="font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Story details</h3>
        <p className="ww-bible-help">Starting details and reveals from chapters you’ve completed. Future reveals stay hidden.</p>
        {collection.loading && <p role="status" className="ww-planning-load">Loading story details…</p>}
        {(collection.loadError || partialEntries || (collection.loading && retry.current)) && (
            <div className="ww-studio-alert ww-planning-load">
                {collection.loadError && <p id={retryMessageId} role="alert" dir="auto" className="[overflow-wrap:anywhere]">{collection.loadError}</p>}
                {!collection.loading && !collection.loadError && partialEntries && <p id={retryMessageId} role="status">Some story details couldn’t be shown.</p>}
                <button type="button" className="ww-bible-retry rounded underline underline-offset-2 focus-visible:outline focus-visible:outline-2" aria-describedby={collection.loadError || (!collection.loading && partialEntries) ? retryMessageId : undefined} aria-disabled={collection.loading || undefined} onClick={event => {
                    if (collection.loading || retry.current) return;
                    retry.current = { trigger: event.currentTarget, keyboard: event.detail === 0, started: false };
                    collection.retry();
                }}>{collection.loading ? 'Retrying story details…' : 'Retry story details'}</button>
            </div>
        )}
        {!collection.loading && !collection.loadError && !partialEntries && readableEntries.length === 0 && <p className="ww-bible-help">No story details here yet. Public details appear when the writer adds them. Chapter reveals appear after you finish the relevant chapter.</p>}
        {readableEntries.length > 0 && <p role="status" className="ww-bible-help">
            {readableEntries.length.toLocaleString()} {readableEntries.length === 1 ? "story detail" : "story details"}
            {collection.loading || collection.loadError ? " from before the retry" : " available"}
        </p>}
        {castLoading && <p role="status" className="ww-planning-load">Loading linked characters…</p>}
        {(castFailure || !castLoading && partialCast || castLoading && (partialCast || castRetry.current)) && <div className="ww-studio-alert ww-planning-load">
            {castFailure ? <p id={castRetryMessageId} role="alert" dir="auto" className="[overflow-wrap:anywhere]">{castFailure}</p>
                : !castLoading && partialCast && <p id={castRetryMessageId} role="status">Some linked characters couldn’t be shown.</p>}
            {canRetryCast && <button type="button" className="ww-bible-retry rounded underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
                aria-describedby={castFailure || !castLoading && partialCast ? castRetryMessageId : undefined} aria-disabled={castLoading || undefined} aria-busy={castLoading || undefined} onClick={event => {
                    if (castLoading) return;
                    if (event.detail === 0) castRetry.current = { trigger: event.currentTarget, started: false };
                    if (parentCast) parentCast.retry(); else cast.retry();
                }}>{castLoading ? 'Retrying linked characters…' : 'Retry linked characters'}</button>}
        </div>}
        <StoryBibleEntries entries={readableEntries} characters={localCast} chapters={chapters} showUnavailableCast={!castLoading && !castFailure} />
    </section>;
}
export function ReaderStoryBibleDialog({ onClose, isOpen, storyTitle, chapterRosterIncomplete = false, ...props }: React.ComponentProps<typeof ReaderStoryBible> & { isOpen: boolean; storyTitle?: string; chapterRosterIncomplete?: boolean; onClose: () => void }) {
    const ref = useDialog(isOpen, onClose);
    const present = usePresence(isOpen);
    const backdropPress = useRef(false);
    if (!present) return null;
    const currentIndex = props.chapters?.findIndex(chapter => chapter.id === props.chapterId && chapter.status === "published") ?? -1;
    const current = currentIndex < 0 ? undefined : props.chapters?.[currentIndex];
    const chapterLabel = typeof current?.title === 'string' ? decodeDisplayEntities(current.title).trim() : '';
    return <div className="ww-bible-overlay ww-presence" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined} onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }} onPointerUp={event => { if (event.target !== event.currentTarget) backdropPress.current = false; }} onPointerCancel={() => { backdropPress.current = false; }} onClick={event => {
        const directBackdropPress = backdropPress.current;
        backdropPress.current = false;
        if (event.target === event.currentTarget && directBackdropPress) onClose();
    }}><div ref={ref} className="ww-bible-panel" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-bible-title" aria-describedby={[storyTitle && "reader-bible-story", current && "reader-bible-scope"].filter(Boolean).join(" ") || undefined}><header><h2 id="reader-bible-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Story Bible</h2><button type="button" aria-label="Close Story Bible" onClick={onClose}><X size={20}/></button></header>{storyTitle && <p id="reader-bible-story" className="ww-bible-help [overflow-wrap:anywhere]">Story: <bdi dir="auto">{storyTitle}</bdi></p>}{current && <p id="reader-bible-scope" className="ww-bible-help [overflow-wrap:anywhere]">For chapter: <bdi dir="auto">{chapterLabel || (chapterRosterIncomplete ? 'Untitled chapter' : `Chapter ${(currentIndex + 1).toLocaleString()}`)}</bdi></p>}<ReaderStoryBible {...props}/></div></div>;
}
