import React, { useLayoutEffect, useRef, useState } from 'react';
import { Flag, Layers, BookOpen } from 'lucide-react';
import type { Chapter, Character, Scene, StoryBibleEntry } from '../types';
import { chapterTimeline, chronologyTimeline, sceneDisplayTitle, storyChronologyPosition, timelineTitle } from '../utils/storyTimeline';
import { bibleKinds } from '../utils/storyBible';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import '../styles/story-planning.css';

const chapterDisplayTitle = (value: unknown) => decodeDisplayEntities(timelineTitle(value)).trim();

function chapterStatusLabel(status: Chapter['status']): string {
    switch (status) {
        case 'published': return 'Published';
        case 'scheduled': return 'Scheduled';
        case 'draft': return 'Private draft';
        default: return 'Status unavailable';
    }
}

function revealLabel(entry: StoryBibleEntry, chapter: Chapter | null): string {
    if (entry.visibility === 'PRIVATE') return 'Private Bible note';
    if (entry.visibility !== 'PUBLIC') return 'Reader visibility unavailable';
    if (!entry.revealChapterId) return 'Reader reveal';
    if (!chapter) return 'Hidden · chapter unavailable';
    if (chapter.status === 'published') return 'Reader reveal';
    if (chapter.status === 'draft' || chapter.status === 'scheduled') return 'Hidden · chapter not released';
    return 'Reader visibility unconfirmed · chapter status unavailable';
}

export function StoryTimeline({ scenes, chapters, characters, characterChoiceDetails, entries, onEdit, onAdd, busy, chapterOrderKnown = true, chapterMapControls, filteredChapterIds, castStatus, hasPositionedMoments }: {
    scenes: Scene[]; chapters: Chapter[]; characters: Character[]; characterChoiceDetails: ReadonlyMap<string, string>; entries: StoryBibleEntry[];
    chapterOrderKnown?: boolean; chapterMapControls?: React.ReactNode; filteredChapterIds?: Set<string>; hasPositionedMoments: boolean; castStatus?: 'loading' | 'failed'; onEdit: (scene: Scene) => void; onAdd: (chapterId?: string) => void; busy: boolean;
}) {
    const entryScope = () => window.location.pathname + window.location.search;
    const [order, setOrder] = useState<'chapters' | 'chronology'>(() => {
        const saved = readHistoryState().wordWeftTimelineOrder;
        return saved?.path === entryScope() && saved.mode === 'chronology' ? 'chronology' : 'chapters';
    });
    const chooseOrder = (mode: typeof order) => {
        setOrder(mode);
        updateHistoryState({ wordWeftTimelineOrder: { path: entryScope(), mode } });
    };
    const timelineRef = useRef<HTMLElement>(null);
    const restoredReveal = useRef(false);
    useLayoutEffect(() => {
        if (restoredReveal.current || order !== 'chapters' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const last = state.wordWeftTimelineRevealFocus;
        if (last?.path !== entryScope() || last.entryId !== state.wordWeftEntryId || typeof last.id !== 'string') return;
        const link = Array.from(timelineRef.current?.querySelectorAll<HTMLAnchorElement>('[data-timeline-reveal-id]') ?? [])
            .find(anchor => anchor.dataset.timelineRevealId === last.id);
        if (!link) return;
        const frame = requestAnimationFrame(() => {
            restoredReveal.current = true;
            updateHistoryState({ wordWeftTimelineRevealFocus: undefined });
            const active = document.activeElement;
            if (!link.isConnected || (active !== document.body && active !== link && active?.id !== 'main-content')) return;
            if (last.keyboard) link.focus({ preventScroll: true });
            const bounds = link.getBoundingClientRect();
            const heading = link.closest('.ww-timeline-reveal')?.querySelector('h6')?.getBoundingClientRect();
            const top = Math.min(bounds.top, heading?.top ?? bounds.top);
            const bottom = Math.max(bounds.bottom, heading?.bottom ?? bounds.bottom);
            const safeBottom = window.innerHeight - 68;
            if (bottom - top <= safeBottom - 96) {
                const shift = top < 96 ? top - 96 : bottom > safeBottom ? bottom - safeBottom : 0;
                if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
            } else if (bounds.top < 96 || bounds.bottom > safeBottom) {
                link.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [entries, order]);
    const rememberRevealFocus = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        if (entryId) updateHistoryState({ wordWeftTimelineRevealFocus: {
            path: entryScope(), id, entryId, keyboard: event.detail === 0 && event.currentTarget === document.activeElement,
        } });
    };
    const chronology = chronologyTimeline(scenes);
    const linkedChapterLabels = new Map(chapters.map((chapter, index) => [
        chapter.id, chapterDisplayTitle(chapter.title) || (chapterOrderKnown ? `Chapter ${(index + 1).toLocaleString()} (untitled)` : 'Untitled chapter'),
    ]));
    const card = (scene: Scene) => {
        const kind = scene.kind === 'EVENT' ? 'event' : 'scene';
        const title = sceneDisplayTitle(scene.title) || (kind === 'event' ? 'Untitled event' : 'Untitled scene');
        const position = storyChronologyPosition(scene.chronologyOrder);
        const context = [scene.time, scene.setting].map(sceneDisplayTitle).filter(Boolean);
        return <article className="ww-timeline-card ww-arrive-quiet" key={scene.id}>
            <div className="ww-timeline-card-kicker">{scene.kind === 'EVENT' ? <Flag size={15} /> : <Layers size={15} />}<span>{scene.kind === 'EVENT' ? 'Important event' : 'Scene'}{order === 'chronology' && scene.chronologyOrder != null ? ` · ${position === null ? 'Position unavailable' : position.toLocaleString()}` : ''}</span></div>
            <h4 dir="auto" data-scene-search-match tabIndex={-1} className="text-start focus-visible:outline focus-visible:outline-2">{title}</h4><p className="ww-timeline-context">{context.length
                ? context.map((label, index) => <React.Fragment key={index}>{index > 0 && ' · '}<bdi dir="auto">{label}</bdi></React.Fragment>)
                : 'Time and setting not set'}</p>
            {scene.description && <p dir="auto" className="text-start [unicode-bidi:plaintext]">{scene.description}</p>}{scene.characterIds?.length > 0 && <p className="ww-bible-linked-cast">{scene.characterIds.map((id, index) => <React.Fragment key={`${id}:${index}`}>
                {index > 0 && ' · '}<bdi dir="auto" className="[overflow-wrap:anywhere]">{characters.find(character => character.id === id)?.name
                    || (castStatus === 'loading' ? 'Loading character name…' : castStatus === 'failed' ? 'Character name not loaded' : 'Character unavailable')}{characterChoiceDetails.has(id) && <> (<bdi dir="auto">{characterChoiceDetails.get(id)}</bdi>)</>}</bdi>
            </React.Fragment>)}</p>}
            {(order === 'chronology' || !scene.chapterId || !linkedChapterLabels.has(scene.chapterId)) && <small dir="auto">{scene.chapterId ? (linkedChapterLabels.get(scene.chapterId) ?? 'Linked chapter unavailable') : 'No chapter linked'}</small>}
            <button type="button" aria-label={`Edit ${kind}: ${title}`} disabled={busy} onClick={() => onEdit(scene)}>Edit {kind}</button>
        </article>;
    };
    return <section ref={timelineRef} className="ww-story-timeline" aria-label="Story timeline"><div className="ww-timeline-heading"><div><h4>Your story, connected.</h4><p>Private planning. Scene placement never changes chapter publication or manuscript order.</p></div><div className="ww-plan-segmented" role="group" aria-label="Timeline order"><button aria-pressed={order === 'chapters'} onClick={() => chooseOrder('chapters')}>Chapter map</button><button aria-pressed={order === 'chronology'} onClick={() => chooseOrder('chronology')}>Story chronology</button></div></div>
        {order === 'chapters' ? <>{chapterMapControls}{!chapterOrderKnown && <p className="ww-planning-help" role="status">Chapter order unavailable</p>}<div className="ww-timeline-chapters">{chapterTimeline(scenes, chapters, entries).filter(group => group.chapter || group.scenes.length || group.entries.length).map(group => <section key={group.id} className="ww-timeline-chapter"><header><span className="ww-timeline-number" aria-hidden="true">{chapterOrderKnown && group.index >= 0 ? (group.index + 1).toLocaleString() : '—'}</span><div><h5 dir="auto">{chapterDisplayTitle(group.title) || 'Untitled chapter'}</h5><small>{group.chapter ? `${chapterStatusLabel(group.chapter.status)} · ` : ''}{group.scenes.length.toLocaleString()} {group.scenes.length === 1 ? 'moment' : 'moments'} · {group.entries.length.toLocaleString()} Bible {group.entries.length === 1 ? 'entry' : 'entries'}</small></div>{group.id!=='initial'&&<button type="button" disabled={busy} aria-label={group.chapter
            ? `Add scene to ${chapterOrderKnown && group.index >= 0 ? `Chapter ${(group.index + 1).toLocaleString()}: ` : ''}${chapterDisplayTitle(group.title) || 'Untitled chapter'}`
            : undefined} onClick={() => onAdd(group.chapter?.id)}>{group.chapter ? 'Add scene' : 'Add unlinked scene'}</button>}</header><div className="ww-timeline-moments">{group.scenes.map(card)}{group.entries.map(entry => <article key={entry.id} className="ww-timeline-reveal"><BookOpen size={16} /><div><span>{revealLabel(entry, group.chapter)} · {typeof bibleKinds[entry.kind] === 'string' ? bibleKinds[entry.kind] : 'Story detail'}</span><h6 dir="auto" data-timeline-reveal-heading tabIndex={-1} className="focus-visible:outline focus-visible:outline-2">{decodeDisplayEntities(timelineTitle(entry.title)).trim() || 'Untitled story detail'}</h6></div><a data-timeline-reveal-id={entry.id} onClick={event => rememberRevealFocus(event, entry.id)} href={`/write/book/${encodeURIComponent(entry.bookId)}/manage?tab=bible&entry=${encodeURIComponent(entry.id)}`}>Open entry</a></article>)}{!group.scenes.length && !group.entries.length && <p className="ww-timeline-empty">{filteredChapterIds?.has(group.id) ? 'No moments in this chapter match the filters.' : 'No moments planned for this chapter yet.'}</p>}</div></section>)}</div></> : <>
            <p className="ww-bible-help">Ordered by each scene’s story time position. Use negative positions for earlier events, or the same position for simultaneous moments. Reader reveals stay on the chapter map.</p><div className="ww-timeline-chronology">{chronology.ordered.map(card)}</div>{!chronology.ordered.length && <p className="ww-timeline-empty">{hasPositionedMoments ? "No positioned moments match these filters." : "Set a story time position on a scene or event to place it here."}</p>}{chronology.unplaced.length > 0 && <section className="ww-timeline-unplaced"><h5>Not placed in story time</h5><p className="ww-bible-help">These moments remain in your plan. Edit one to set its position.</p><div className="ww-timeline-chronology">{chronology.unplaced.map(card)}</div></section>}
        </>}
    </section>;
}
