import { normalizeDecimalDigits } from '../utils/chapterSearchNumber';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { matureStoryAgeEligibility } from '../utils/profilePresentation';
import { manuscriptPlainText } from '../utils/manuscriptText';
import React, { useEffect, useMemo, useState } from 'react';
import type { Book, BookProgress, LibraryBook, Shelf, User } from '../types';
import { Footer } from '../components/Footer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResilientImage } from '../components/ResilientImage';
import {
    ArrowPathIcon,
    BookOpenIcon,
    CheckCircleIcon,
    PlusIcon,
    SearchIcon,
    XMarkIcon,
} from '../components/icons/Icons';
import * as api from '../api/client';
import { isCurrentHistoryTraversal, navigatePath, openReaderFromStory } from '../utils/navigation';
import { plainText } from '../seo/metadata.mjs';
import { completedChapterCount, hasUnfinishedReadingPlace, isReadingFinished, knownChapterProgress, resumeChapterIndex } from '../utils/readingJourney';
import '../styles/reader-v2.css';
import { nextUnreadChapterIndex, readingTimestamp } from '../utils/readingTools';
import { useDialog } from '../hooks/useDialog';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';

const hasKnownShelfVisibility = (value: unknown) => value === 'PUBLIC' || value === 'PRIVATE';
const shelfVisibilityName = (value: unknown) => value === 'PUBLIC' ? 'Public' : value === 'PRIVATE' ? 'Private' : 'Visibility unavailable';
const libraryShelfName = (name: unknown) => knownLibraryTitle(name) || 'Untitled shelf';
const libraryAuthorLabel = (name: unknown) => knownLibraryTitle(name) || 'Author unavailable';
const knownLibraryTitle = (title: unknown) => {
    if (typeof title !== 'string') return '';
    const text = title.trim();
    if (typeof document === 'undefined' || !/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(text)) return text;
    const decoder = document.createElement('textarea');
    decoder.innerHTML = text.replace(/</g, '&lt;');
    return decoder.value.trim();
};
const libraryStoryTitle = (title: unknown) => knownLibraryTitle(title) || 'Untitled saved story';
const savedSynopsis = (book: Pick<LibraryBook, 'summary' | 'description'>) =>
    [book.summary, book.description].map(value => {
        if (typeof value !== 'string') return '';
        const summary = value.trim();
        const tagged = /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(summary);
        if (tagged) return manuscriptPlainText(summary);
        if (typeof document === 'undefined') return summary;
        if (!/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(summary)) return summary;
        const decoder = document.createElement('textarea');
        decoder.innerHTML = summary.replace(/</g, '&lt;');
        return decoder.value;
    }).find(Boolean) || 'No synopsis available.';
const normalizedReadingStatus = (status: unknown) => typeof status === 'string' ? status.trim().toLowerCase() : '';

// Fold width variants for Japanese input without changing the displayed title.
const normalizeLibrarySearch = (value: string) => normalizeDecimalDigits(value)
    .replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC'))
    .replace(/[\u2010-\u2014\u2212]/gu, '-')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201C\u201D]/gu, '"')
    .toLocaleLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/ς/gu, 'σ');

const bookMatchesLibrarySearch = (book: LibraryBook, words: string[]) => {
    const searchable = normalizeLibrarySearch([libraryStoryTitle(book.title), knownLibraryTitle(book.author?.name), ...(book.genres ?? []).map(knownLibraryTitle)].join(' '));
    return words.every(word => searchable.includes(word));
};

type LibrarySort = 'recent' | 'title' | 'progress';
type LibraryView = 'reading' | 'saved' | 'finished' | 'caughtup' | 'updates' | 'all';
type LibraryEntryState = { userId: string; shelfId: string; view: LibraryView; query: string; sort: LibrarySort; shelfQuery: string; visibleCount: number; shelfUnavailable?: boolean };
const libraryViews = new Set<LibraryView>(['reading', 'saved', 'finished', 'caughtup', 'updates', 'all']);
const librarySorts = new Set<LibrarySort>(['recent', 'title', 'progress']);

function readLibraryEntry(user: User): LibraryEntryState | null {
    const entry = readHistoryState().wordWeftLibrary as Partial<LibraryEntryState> | undefined;
    if (!entry || entry.userId !== user.id || !entry.view || !libraryViews.has(entry.view)) return null;
    const storedShelfId = typeof entry.shelfId === 'string' && entry.shelfId.trim() ? entry.shelfId : 'all';
    const shelfUnavailable = storedShelfId !== 'all' && !user.library.some(shelf => shelf.id === storedShelfId);
    return {
        userId: user.id,
        shelfId: shelfUnavailable ? 'all' : storedShelfId,
        shelfUnavailable,
        view: entry.view,
        query: typeof entry.query === 'string' ? entry.query : '',
        sort: entry.sort && librarySorts.has(entry.sort) ? entry.sort : 'recent',
        shelfQuery: typeof entry.shelfQuery === 'string' ? entry.shelfQuery : '',
        visibleCount: typeof entry.visibleCount === 'number' && Number.isSafeInteger(entry.visibleCount)
            ? Math.max(LIBRARY_BATCH_SIZE, entry.visibleCount) : LIBRARY_BATCH_SIZE,
    };
}

const isMatureBook = (book: LibraryBook | Book) => {
    const flag: unknown = book.isMature;
    return (flag !== 'false' && Boolean(flag)) || book.ageRating === 'MATURE_18' || book.ageRating === 'ADULT_21';
};

const isUnavailableSavedDraft = (book: LibraryBook, viewerId: string) =>
    book.publicationStatus === 'draft' && book.author?.id !== viewerId;

// The service rounds overall progress down to a whole percent. A long story
// can have a real reading place before that aggregate reaches 1%.
const hasSavedOffset = (row?: BookProgress['chapters'][string]) =>
    typeof row?.scrollPosition === 'number' && Number.isFinite(row.scrollPosition) && row.scrollPosition > 0;
const startedReleasedLibraryChapter = (chapter: LibraryBook['chapters'][number], progress?: BookProgress) => {
    if (chapter.status !== 'published' || !hasLibraryChapterId(chapter)) return false;
    const row = progress?.chapters?.[chapter.id.trim()];
    const percent = knownChapterProgress(row?.progress);
    return (percent !== null && percent > 0) || hasSavedOffset(row);
};
const hasStartedReleasedChapter = (book: LibraryBook, progress?: BookProgress) =>
    book.chapters.some(chapter => startedReleasedLibraryChapter(chapter, progress));
const knownLibraryTimestamp = (value: unknown): number => {
    if (typeof value !== 'string' || !value.trim()) return NaN;
    const raw = value.trim();
    const calendarDay = /^\d{4}-\d{2}-\d{2}(?=$|T| )/i.exec(raw)?.[0];
    // A bare year or month does not identify a day the reader actually read.
    if (!calendarDay) return NaN;
    const midnight = new Date(`${calendarDay}T00:00:00Z`);
    if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== calendarDay) return NaN;
    if (raw === calendarDay) {
        // A date without a time describes the reader's calendar, not midnight UTC.
        const today = new Date();
        const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
        return midnight.getTime() <= localDay ? midnight.getTime() : NaN;
    }
    const parsed = readingTimestamp(raw.replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:\d{2})/, '$1T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isFinite(parsed) && parsed <= Date.now() + 60_000 ? parsed : NaN;
};
const knownLibraryReadTime = knownLibraryTimestamp;
const knownLibraryAddedTime = (value: unknown): number => {
    const day = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return knownLibraryTimestamp(value);
    const stamp = new Date(`${day}T00:00:00Z`);
    if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 10) !== day) return NaN;
    // The service records its own LocalDate. That date can already be
    // tomorrow for the reader, but not ahead of the world's latest day.
    const latestPossibleDay = new Date(Date.now() + 14 * 60 * 60_000).toISOString().slice(0, 10);
    return day <= latestPossibleDay ? stamp.getTime() : NaN;
};
const knownLibraryReadMonth = (value: unknown): string | null => {
    const month = typeof value === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(value.trim()) ? value.trim() : null;
    if (!month) return null;
    const today = new Date();
    const localMonth = Date.UTC(today.getFullYear(), today.getMonth(), 1);
    return Date.parse(`${month}-01T00:00:00Z`) <= localMonth ? month : null;
};
const libraryResumeReadOrder = (value: unknown): { month: number; time: number | null } | null => {
    const time = knownLibraryReadTime(value);
    if (Number.isFinite(time)) {
        const stamp = new Date(time);
        const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim());
        const month = dateOnly ? stamp.getUTCFullYear() * 12 + stamp.getUTCMonth()
            : stamp.getFullYear() * 12 + stamp.getMonth();
        return { month, time };
    }
    const month = knownLibraryReadMonth(value);
    return month ? { month: Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1, time: null } : null;
};
function compareLibraryReleasesAfter(lastReadValue: unknown) {
    const lastReadText = typeof lastReadValue === 'string' ? lastReadValue.trim() : '';
    const lastRead = knownLibraryReadTime(lastReadText);
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    const calendarOrder = (raw: string, timestamp: number) => {
        const day = new Date(timestamp);
        // Date-only values are the reader's calendar day; known clocks
        // must be projected into that same calendar before comparing.
        return dateOnly.test(raw)
            ? day.getUTCFullYear() * 10000 + (day.getUTCMonth() + 1) * 100 + day.getUTCDate()
            : day.getFullYear() * 10000 + (day.getMonth() + 1) * 100 + day.getDate();
    };
    return (publishedAt: unknown): 'newer' | 'not-newer' | 'unknown' => {
        const releaseText = typeof publishedAt === 'string' ? publishedAt.trim() : '';
        const releasedAt = knownLibraryTimestamp(releaseText);
        if (!Number.isFinite(lastRead) || !Number.isFinite(releasedAt)) return 'unknown';
        if (dateOnly.test(lastReadText) || dateOnly.test(releaseText)) {
            // A calendar date doesn’t establish which event happened first on that day.
            const readDay = calendarOrder(lastReadText, lastRead);
            const releaseDay = calendarOrder(releaseText, releasedAt);
            if (readDay === releaseDay) return 'unknown';
            return releaseDay > readDay ? 'newer' : 'not-newer';
        }
        return releasedAt > lastRead ? 'newer' : 'not-newer';
    };
}
function countNewReleasedChapters(chapters: LibraryBook['chapters'], progress?: BookProgress): number {
    if (!progress || !chapters.some(chapter => startedReleasedLibraryChapter(chapter, progress))) return 0;
    const compareRelease = compareLibraryReleasesAfter(progress.lastReadTimestamp);
    return libraryChapterRows(chapters).filter(({ chapter }) => {
        if (chapter.status !== 'published' || compareRelease(chapter.publishedAt) !== 'newer') return false;
        // A recorded 0% is still unread; an unreadable progress value is not a confirmed zero.
        const saved = progress.chapters?.[chapter.id];
        return !saved || knownChapterProgress(saved.progress) === 0;
    }).length;
}
const knownLibraryProgress = (value: unknown): number | null => {
    const percent = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    return typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
};
function normalizeLibraryChapterProgress(progress: BookProgress): BookProgress {
    if (!progress?.chapters || typeof progress.chapters !== 'object') return progress;
    let changed = false;
    const chapters = Object.fromEntries(Object.entries(progress.chapters).map(([id, chapter]) => {
        if (typeof chapter?.progress !== 'string') return [id, chapter];
        const numeric = knownLibraryProgress(chapter.progress);
        if (numeric === null) return [id, chapter];
        changed = true;
        return [id, { ...chapter, progress: numeric }];
    }));
    return changed ? { ...progress, chapters } : progress;
}

const libraryPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
const newReleasedChaptersLabel = (count: number, incomplete: boolean) => incomplete
    ? `At least ${count.toLocaleString()} new ${count === 1 ? 'chapter' : 'chapters'} released`
    : count === 1 ? 'New chapter released' : `${count.toLocaleString()} new chapters released`;
const libraryProgressLabel = (percent: number) => percent > 0 && percent < 1 ? `Less than ${libraryPercent.format(0.01)}`
    : percent >= 99.5 && percent < 100 ? `More than ${libraryPercent.format(0.99)}` : libraryPercent.format(percent / 100);

const hasLibraryChapterId = (chapter: LibraryBook['chapters'][number]) =>
    typeof chapter?.id === 'string' && !!chapter.id.trim();

// Keep the Reader's first row for each chapter ID, while retaining the
// original positions used by older saved places that only have an index.
function libraryChapterRows(chapters: LibraryBook['chapters']) {
    const seen = new Set<string>();
    return chapters.flatMap((chapter, sourceIndex) => {
        if (!hasLibraryChapterId(chapter)) return [{ chapter: { ...chapter, status: 'unavailable' }, sourceIndex }];
        const id = chapter.id.trim();
        if (seen.has(id)) return [];
        seen.add(id);
        return [{ chapter: { ...chapter, id }, sourceIndex }];
    });
}

function libraryChapterOrdinal(chapters: LibraryBook['chapters'], sourceIndex: number) {
    return libraryChapterRows(chapters).findIndex(row => row.sourceIndex === sourceIndex) + 1;
}

function libraryResumeChapterIndex(chapters: LibraryBook['chapters'], progress?: BookProgress) {
    const rows = libraryChapterRows(chapters);
    const identifiable = rows.map(row => row.chapter);
    const savedId = typeof progress?.lastReadChapterId === 'string' ? progress.lastReadChapterId.trim() : '';
    const legacyIndex = progress?.lastReadChapterIndex ?? -1;
    const legacyChapter = chapters[legacyIndex];
    const legacyId = hasLibraryChapterId(legacyChapter) ? legacyChapter.id.trim() : '';
    const aligned = progress && { ...progress, lastReadChapterId: savedId || undefined,
        lastReadChapterIndex: rows.findIndex(row => legacyId ? row.chapter.id === legacyId : row.sourceIndex === legacyIndex) };
    if (!aligned || !savedId || identifiable.some(chapter => chapter.status === 'published' && chapter.id === savedId)) {
        const index = resumeChapterIndex(identifiable, aligned);
        return index === null ? null : rows[index].sourceIndex;
    }
    // A chapter ID is stronger evidence than its old position. If it no longer
    // resolves, prefer a chapter the reader actually started.
    const partial = identifiable.findIndex(chapter =>
        chapter.status === 'published' && hasUnfinishedReadingPlace(progress?.chapters?.[chapter.id]));
    const index = partial >= 0 ? partial : resumeChapterIndex(identifiable, { ...aligned, lastReadChapterIndex: -1 });
    return index === null ? null : rows[index].sourceIndex;
}

function libraryStoryHref(book: LibraryBook, progress?: BookProgress) {
    const story = `/book/${encodeURIComponent(book.id.trim())}`;
    const index = libraryResumeChapterIndex(book.chapters, progress);
    return index === null ? story : `${story}/chapter/${encodeURIComponent(book.chapters[index].id.trim())}`;
}

function openLibraryStory(event: React.MouseEvent<HTMLAnchorElement>, open: () => void) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
}

const libraryChapterListUnconfirmed = (chapterRows: LibraryBook['chapters']) => chapterRows.some(chapter =>
    (chapter.status === 'published' && !hasLibraryChapterId(chapter))
    || !['published', 'draft', 'scheduled'].includes(chapter.status),
);

// Completion and resume links must agree on the same chapter IDs.
const hasFinishedKnownLibraryChapters = (book: LibraryBook, progress?: BookProgress) =>
    isReadingFinished(libraryChapterRows(book.chapters).map(row => row.chapter), progress);

const libraryCompletion = (book: LibraryBook, progress?: BookProgress) =>
    !hasFinishedKnownLibraryChapters(book, progress) ? 'unfinished'
        : libraryChapterListUnconfirmed(book.chapters) ? 'unconfirmed' : 'finished';

const libraryDisplayProgress = (book: LibraryBook, progress?: BookProgress): number | null => {
    const overall = knownLibraryProgress(progress?.overallProgress);
    // A cached 100% may predate a new chapter. Don’t show it while the list says otherwise.
    return overall === 100 && libraryCompletion(book, progress) !== 'finished' ? null : overall;
};

const LibraryBookCard: React.FC<{
    book: LibraryBook;
    progressInfo?: BookProgress;
    readingPlaceUnavailable: boolean;
    readingPlaceLoading?: boolean;
    storyUnavailable: boolean;
    onOpen: (book: LibraryBook) => void;
    onRemove: (bookId: string) => void;
    onRestart: (bookId: string) => void;
    selecting: boolean; selected: boolean; selectionBusy: boolean; onSelect: (id: string, control: HTMLInputElement) => void;
}> = ({ book, progressInfo, readingPlaceUnavailable, readingPlaceLoading = false, storyUnavailable, onOpen, onRemove, onRestart, selecting, selected, selectionBusy, onSelect }) => {
    const completion = !storyUnavailable && !readingPlaceUnavailable ? libraryCompletion(book, progressInfo) : 'unfinished';
    const isCompleted = completion === 'finished';
    const completionUnconfirmed = completion === 'unconfirmed';
    const publishedCount = new Set(book.chapters.flatMap(chapter =>
        chapter?.status === 'published' && typeof chapter.id === 'string' && chapter.id.trim() ? [chapter.id.trim()] : [],
    )).size;
    const unknownChapterStatus = libraryChapterListUnconfirmed(book.chapters);
    const releasedChapterLabel = publishedCount ? `${publishedCount.toLocaleString()} ${unknownChapterStatus ? 'known published' : 'published'} ${publishedCount === 1 ? 'chapter' : 'chapters'}`
        : unknownChapterStatus ? 'Released chapter count unavailable' : 'Chapters coming soon';
    const hasStarted = !storyUnavailable && !readingPlaceUnavailable && hasStartedReleasedChapter(book, progressInfo);
    const chapterIndex = libraryResumeChapterIndex(book.chapters, progressInfo) ?? 0;
    const chaptersBySourceIndex = new Map(libraryChapterRows(book.chapters).map(row => [row.sourceIndex, row.chapter]));
    // Compare the same canonical IDs used by saved progress, while keeping source ordinals for navigation.
    const identifiableChapters = book.chapters.map((chapter, index) => chaptersBySourceIndex.get(index) ?? { ...chapter, status: 'unavailable' });
    let firstUnfinishedIndex = nextUnreadChapterIndex(identifiableChapters, progressInfo);
    if (firstUnfinishedIndex === chapterIndex) {
        const laterUnfinished = nextUnreadChapterIndex(identifiableChapters.slice(chapterIndex + 1), progressInfo);
        firstUnfinishedIndex = laterUnfinished < 0 ? -1 : chapterIndex + 1 + laterUnfinished;
    }
    const nextUnreadChapter = book.chapters[firstUnfinishedIndex];
    const nextUnreadId = hasLibraryChapterId(nextUnreadChapter) ? nextUnreadChapter.id.trim() : null;
    const nextUnreadTitle = nextUnreadChapter?.title;
    const nextUnreadLabel = knownLibraryTitle(nextUnreadTitle);
    const hasEarlierUnfinished = firstUnfinishedIndex >= 0 && firstUnfinishedIndex < chapterIndex;
    const nextProgressRecords = progressInfo?.chapters;
    const nextKnownProgress = nextUnreadId ? knownChapterProgress(nextProgressRecords?.[nextUnreadId]?.progress) : null;
    const nextProgressUnavailable = nextUnreadId && nextProgressRecords && Object.prototype.hasOwnProperty.call(nextProgressRecords, nextUnreadId) && nextKnownProgress === null;
    const nextHasStarted = nextUnreadChapter && startedReleasedLibraryChapter(nextUnreadChapter, progressInfo);
    const nextChapterLabel = unknownChapterStatus
        ? nextProgressUnavailable ? 'Progress unavailable for listed chapter' : hasEarlierUnfinished ? 'Earlier unfinished listed chapter'
            : nextHasStarted ? 'Unfinished listed chapter' : 'Unread listed chapter'
        : nextProgressUnavailable ? 'Progress unavailable for chapter' : hasEarlierUnfinished ? 'Earlier unfinished: chapter'
            : nextHasStarted ? 'Next unfinished: chapter' : 'Next unread: chapter';
    const chapter = book.chapters[chapterIndex];
    const currentChapterTitle = knownLibraryTitle(chapter?.title);
    const savedChapterId = typeof progressInfo?.lastReadChapterId === 'string' ? progressInfo.lastReadChapterId.trim() : '';
    const savedChapterProgress = savedChapterId ? progressInfo?.chapters?.[savedChapterId] : undefined;
    const hasUnconfirmedSavedPlace = !storyUnavailable && !readingPlaceUnavailable && unknownChapterStatus && !hasStarted
        && Boolean(savedChapterId) && ((knownChapterProgress(savedChapterProgress?.progress) ?? 0) > 0 || hasSavedOffset(savedChapterProgress));
    const showDetails = readingPlaceUnavailable || completionUnconfirmed || hasUnconfirmedSavedPlace;
    const href = showDetails ? `/book/${encodeURIComponent(book.id.trim())}` : libraryStoryHref(book, progressInfo);
    const open = () => showDetails ? navigatePath(href) : onOpen(book);
    const displayTitle = libraryStoryTitle(book.title);
    const selectionAuthor = knownLibraryTitle(book.author?.name);
    const overallProgress = libraryDisplayProgress(book, progressInfo);
    const readingActionHint = React.useId();
    const rawStatus = normalizedReadingStatus(book.readingStatus);
    const displayStatus = rawStatus === 'ongoing' ? 'Ongoing' : rawStatus === 'hiatus' ? 'Hiatus' : rawStatus === 'completed' ? 'Completed' : 'Story status unavailable';
    const newChapterCount = storyUnavailable || readingPlaceUnavailable ? 0 : countNewReleasedChapters(book.chapters, progressInfo);
    const actionLabel = showDetails || !publishedCount ? 'Story details' : isCompleted ? displayStatus === 'Completed' ? 'Read again' : 'Revisit story' : hasStarted ? 'Continue reading' : 'Start reading';
    return (
        <article className={`ww-library-book-v2 ww-arrive ${hasStarted ? 'is-started' : 'is-saved'} ${isCompleted ? 'is-finished' : ''}`}>
            {selecting && <label className="ww-library-book-select"><input type="checkbox" checked={selected} disabled={selectionBusy} onChange={event => onSelect(book.id, event.currentTarget)} /><span className="sr-only">Select <bdi dir="auto">{displayTitle}</bdi>{selectionAuthor && <> by <bdi dir="auto">{selectionAuthor}</bdi></>}</span></label>}
            {storyUnavailable
                ? <div className="ww-library-book-cover flex items-center justify-center" aria-hidden="true"><BookOpenIcon className="w-7 h-7" /></div>
                : <a className="ww-library-book-cover" data-library-open-story={book.id} href={href} tabIndex={-1} aria-hidden="true" onClick={event => openLibraryStory(event, open)}><ResilientImage src={book.coverUrl} alt="" fallbackLabel={displayTitle} variant="cover" className="w-full h-full object-cover" /></a>}
            <div className="ww-library-book-copy"><span className="ww-page-eyebrow [overflow-wrap:anywhere]" dir="auto">{knownLibraryTitle(book.genres?.[0]) || 'A WordWeft story'}</span>{storyUnavailable
                ? <div className="ww-library-book-title"><h3 dir="auto" tabIndex={-1} aria-describedby={readingActionHint} data-library-unavailable-title={book.id} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{displayTitle}</h3></div>
                : <a className="ww-library-book-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby={readingActionHint} data-library-story={book.id} href={href} onClick={event => openLibraryStory(event, open)}><h3 dir="auto">{displayTitle}</h3></a>}{!storyUnavailable && <span className="sr-only" id={readingActionHint}>{actionLabel}</span>}<p className="ww-library-book-author [overflow-wrap:anywhere]"><bdi dir="auto">{libraryAuthorLabel(book.author?.name)}</bdi> · {displayStatus}</p>{!storyUnavailable && <p dir="auto" className="ww-library-book-summary whitespace-pre-line text-start [overflow-wrap:anywhere]">{savedSynopsis(book)}</p>}
                {storyUnavailable ? <p id={readingActionHint} className="ww-library-book-chapters">Story currently unavailable · Kept in your library</p> : isCompleted ? <span className="ww-library-book-finished"><CheckCircleIcon className="w-4 h-4" />{displayStatus === 'Completed' ? 'Finished story' : displayStatus === 'Hiatus' ? 'Caught up · Story on hiatus' : displayStatus === 'Ongoing' ? 'Caught up · Ongoing story' : 'Caught up · Story status unavailable'}</span> : completionUnconfirmed ? <p className="ww-library-book-chapters">Available chapters read · Full chapter list unconfirmed</p> : hasStarted ? <div className="ww-library-book-progress">{overallProgress !== null && <div className="ww-reading-progress-track" role="progressbar" aria-label={`Reading progress for ${displayTitle}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={overallProgress} aria-valuetext={libraryProgressLabel(overallProgress)}><span style={{ width: `${overallProgress}%` }} /></div>}<p>{chapter ? unknownChapterStatus
                    ? <>Continue at {currentChapterTitle ? <bdi dir="auto">{currentChapterTitle}</bdi> : 'a listed chapter'} · Chapter number unavailable</>
                    : <>{hasEarlierUnfinished ? 'Continue at chapter' : 'Chapter'} {libraryChapterOrdinal(book.chapters, chapterIndex).toLocaleString()}{currentChapterTitle && <>: <bdi dir="auto">{currentChapterTitle}</bdi></>}</>
                    : 'Reading in progress'} · {overallProgress === null ? 'Overall progress unavailable' : `${libraryProgressLabel(overallProgress)} read`}</p></div> : <p className="ww-library-book-chapters">{releasedChapterLabel} · {readingPlaceLoading ? 'Checking reading place…' : readingPlaceUnavailable ? 'Reading place unavailable' : hasUnconfirmedSavedPlace ? 'Saved reading place couldn’t be matched to the available chapters' : 'Saved for later'}</p>}
            </div>
            {newChapterCount > 0 && <span className="ww-library-update-badge">{newReleasedChaptersLabel(newChapterCount, unknownChapterStatus)}</span>}
            {hasStarted && !isCompleted && nextUnreadId && <p className="ww-library-next-unread min-w-0">
                <a href={`/book/${encodeURIComponent(book.id.trim())}/chapter/${encodeURIComponent(nextUnreadId)}`}
                    data-library-story={book.id} data-library-chapter={nextUnreadId}
                    className="inline-flex min-h-11 max-w-full items-center rounded-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                    onClick={event => openLibraryStory(event, () => openReaderFromStory(book.id.trim(), firstUnfinishedIndex, nextUnreadId))}>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{nextChapterLabel}{!unknownChapterStatus && <> {libraryChapterOrdinal(book.chapters, firstUnfinishedIndex).toLocaleString()}</>}{nextUnreadLabel && <>: <bdi dir="auto">{nextUnreadLabel}</bdi></>}</span>
                </a>
            </p>}
            <div className="ww-library-book-actions">{!storyUnavailable && <a href={href} onClick={event => openLibraryStory(event, open)} className="ww-library-book-open" data-library-open-story={book.id} tabIndex={-1} aria-hidden="true"><BookOpenIcon className="w-4 h-4" /><span>{actionLabel}</span></a>}<div><button type="button" onClick={() => onRemove(book.id)} aria-label={`Remove ${displayTitle} from library`} title="Remove from library"><XMarkIcon className="w-4 h-4" /></button>{hasStarted && <button type="button" onClick={() => onRestart(book.id)} aria-label={`Restart ${displayTitle}`} title="Restart progress"><ArrowPathIcon className="w-4 h-4" /></button>}</div></div>
        </article>
    );
};


const libraryQueryPaste = (event: React.ClipboardEvent<HTMLInputElement>, limit: number) => {
    const input = event.currentTarget;
    const raw = event.clipboardData.getData('text/plain');
    const pasted = raw.replace(/[\r\n]+/g, ' ');
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const tooLong = input.value.length - (end - start) + pasted.length > limit;
    if (tooLong || raw !== pasted) event.preventDefault();
    if (!tooLong && pasted !== raw) {
        input.setRangeText(pasted, start, end, 'end');
        return { tooLong, normalized: input.value };
    }
    return { tooLong, normalized: null };
};

const LIBRARY_BATCH_SIZE = 20;
const LIBRARY_SELECTION_LIMIT = 100;

function canViewMatureLibraryStories(user: User) {
    return user.allowMatureContent === true && (!user.dateOfBirth || matureStoryAgeEligibility(user.dateOfBirth) === true);
}

function readLibraryOrganization(user: User, entry: LibraryEntryState | null) {
    if (!entry || entry.shelfUnavailable || !isCurrentHistoryTraversal()) return null;
    const state = readHistoryState();
    const destination = state.wordWeftLibraryReturn;
    const saved = destination?.organization;
    if (!saved || !state.wordWeftEntryId || destination.entryId !== state.wordWeftEntryId || destination.userId !== user.id
        || destination.shelfId !== entry.shelfId || destination.view !== entry.view || destination.query !== entry.query
        || !Array.isArray(saved.selectedIds)) return null;
    const canViewMature = canViewMatureLibraryStories(user);
    const savedBookIds = new Set(user.library.filter(shelf => shelf.id !== '1')
        .flatMap(shelf => shelf.books.filter(book => canViewMature || !isMatureBook(book)).map(book => book.id)));
    const selectedIds = [...new Set<string>(saved.selectedIds.filter((id: unknown): id is string =>
        typeof id === 'string' && savedBookIds.has(id)))].slice(0, LIBRARY_SELECTION_LIMIT);
    const target = saved.targetShelf;
    const shelf = target && typeof target.id === 'string' && target.id.trim() && !['all','reading','toread','completed','1'].includes(target.id)
        && (target.visibility === 'PRIVATE' || target.visibility === 'PUBLIC')
        ? user.library.find(item => item.id === target.id && item.visibility === target.visibility)
        : undefined;
    return { selectedIds, review: saved.review === true && selectedIds.length > 0, toolsOpen: saved.toolsOpen === true, targetShelfId: shelf?.id ?? '' };
}
type ShelfChangePreview = { shelfId: string; shelfName: string; bookIds: string[]; previewStories: { title: string; author: string | null }[] };
const ShelfStoryTitlePreview = ({ change }: { change: ShelfChangePreview }) => <span className="my-2 block">
    {change.previewStories.map(({ title, author }, index) => <span key={change.bookIds[index]} className="block">• <bdi dir="auto">{title}</bdi>{author && <> by <bdi dir="auto">{author}</bdi></>}</span>)}
    {change.bookIds.length > change.previewStories.length && <span className="block">And {(change.bookIds.length - change.previewStories.length).toLocaleString()} more.</span>}
</span>;

const revealLibraryPasteWarning = (field: HTMLInputElement, warningRef: React.RefObject<HTMLParagraphElement | null>, fieldWrapper: string) => {
    requestAnimationFrame(() => {
        const notice = warningRef.current;
        if (!notice || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
        const dock = document.querySelector('.v2-bottom-nav');
        const header = document.querySelector('.v2-nav-wrap');
        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
        const fieldTop = field.closest(fieldWrapper)?.getBoundingClientRect().top ?? field.getBoundingClientRect().top;
        const noticeEnd = notice.getBoundingClientRect().bottom;
        const shift = fieldTop < top || noticeEnd - fieldTop > bottom - top
            ? fieldTop - top : Math.max(0, noticeEnd - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
};

export const LibraryPage: React.FC<{ user: User; onUserUpdate: (user: User) => void }> = ({ user, onUserUpdate }) => {
    const [allProgress, setAllProgress] = useState<Record<string, BookProgress>>({});
    const [returnedReadingStatus, setReturnedReadingStatus] = useState<{
        userId: string; shelfId: string; query: string; bookId: string; destination: 'finished' | 'caughtup';
    } | null>(null);
    const [entry] = useState(() => readLibraryEntry(user));
    const [returnedOrganization] = useState(() => readLibraryOrganization(user, entry));
    const [returnedShelfToolsOpen] = useState(() => {
        if (!entry || entry.shelfUnavailable || !isCurrentHistoryTraversal()) return false;
        const state = readHistoryState();
        const saved = state.wordWeftLibraryReturn;
        return saved?.shelfToolsOpen === true && !!state.wordWeftEntryId && saved.entryId === state.wordWeftEntryId
            && saved.userId === user.id && saved.shelfId === entry.shelfId && saved.view === entry.view && saved.query === entry.query;
    });
    useEffect(() => {
        if (!returnedOrganization || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const destination = state.wordWeftLibraryReturn;
        if (!destination?.organization || destination.entryId !== state.wordWeftEntryId || destination.userId !== user.id) return;
        // The restored controls own the selection now. Keep the separate focus record for Browser Back.
        const { organization: _restored, ...returnFocus } = destination;
        updateHistoryState({ wordWeftLibraryReturn: returnFocus });
    }, [returnedOrganization, user.id]);
    const [activeShelfId, setActiveShelfId] = useState(entry?.shelfId ?? 'all');
    const [showUnavailableShelf, setShowUnavailableShelf] = useState(Boolean(entry?.shelfUnavailable));
    const [activeView, setActiveView] = useState<LibraryView>(entry?.view ?? 'reading');
    const viewChosen = React.useRef(!!entry);
    const chooseView = (view: LibraryView) => { viewChosen.current = true; setReturnedReadingStatus(null); setActiveView(view); };
    const activatedReadingStatus = React.useRef<HTMLButtonElement | null>(null);
    React.useLayoutEffect(() => {
        const trigger = activatedReadingStatus.current;
        if (!trigger) return;
        activatedReadingStatus.current = null;
        const frame = requestAnimationFrame(() => {
            if (!trigger.isConnected || (document.activeElement !== trigger && document.activeElement !== document.body)) return;
            if (document.activeElement !== trigger) trigger.focus({ preventScroll: true });
            const viewport = window.visualViewport;
            const offset = viewport?.offsetTop ?? 0;
            const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
            const header = document.querySelector('.v2-nav-wrap');
            const dock = document.querySelector('.v2-bottom-nav');
            const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
            const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
            const bounds = trigger.getBoundingClientRect();
            const shift = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [activeView]);

    const [isProgressLoading, setIsProgressLoading] = useState(true);
    const [query, setQuery] = useState(entry?.query ?? '');
    const [composingQuery, setComposingQuery] = useState<string | null>(null);
    const bookSearchComposing = React.useRef(false);
    const librarySearchLimit = 200;
    const [librarySearchPasteWarning, setLibrarySearchPasteWarning] = useState(false);
    const bookSearchInputRef = React.useRef<HTMLInputElement>(null);
    const bookSearchPasteNoticeRef = React.useRef<HTMLParagraphElement>(null);
    const shelfSearchPasteNoticeRef = React.useRef<HTMLParagraphElement>(null);
    const resetBookSearch = () => {
        bookSearchComposing.current = false;
        setLibrarySearchPasteWarning(false);
        setComposingQuery(null);
        setQuery('');
    };
    const [sort, setSort] = useState<LibrarySort>(entry?.sort ?? 'recent');
    const [visibleBookCount, setVisibleBookCount] = useState(entry?.visibleCount ?? LIBRARY_BATCH_SIZE);
    const libraryBookListRef = React.useRef<HTMLDivElement>(null);
    const nextFocusedBookIndex = React.useRef<number | null>(null);
    React.useLayoutEffect(() => {
        const index = nextFocusedBookIndex.current;
        if (index === null) return;
        nextFocusedBookIndex.current = null;
        const newCard = libraryBookListRef.current?.children.item(index);
        const firstTarget = newCard?.querySelector<HTMLElement>('input[type="checkbox"]:enabled')
            ?? newCard?.querySelector<HTMLElement>('a.ww-library-book-title, [data-library-unavailable-title]');
        if (!firstTarget) return;
        firstTarget.focus({ preventScroll: true });
        const bounds = firstTarget.getBoundingClientRect();
        const mobile = window.matchMedia('(max-width: 767px)').matches;
        if (bounds.top < (mobile ? 76 : 96) || bounds.bottom > window.innerHeight - (mobile ? 68 : 12)) {
            firstTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [visibleBookCount]);
    const [loadError, setLoadError] = useState('');
    const [loadAttempt, setLoadAttempt] = useState(0);
    const libraryHeading = React.useRef<HTMLHeadingElement>(null);
    const progressRetryButton = React.useRef<HTMLButtonElement>(null);
    const filteredProgressRetryButton = React.useRef<HTMLButtonElement>(null);
    const filteredProgressRegion = React.useRef<HTMLDivElement>(null);
    const resumeLink = React.useRef<HTMLAnchorElement>(null);
    const resumeDetailsLink = React.useRef<HTMLAnchorElement>(null);
    const statusTabs = React.useRef<HTMLElement>(null);
    const pendingProgressRetry = React.useRef<{ userId: string; view: LibraryView; shelfId: string; fromView: boolean } | null>(null);
    React.useLayoutEffect(() => {
        const retry = pendingProgressRetry.current;
        if (!retry) return;
        if (retry.userId !== user.id || retry.view !== activeView || retry.shelfId !== activeShelfId) {
            pendingProgressRetry.current = null;
            return;
        }
        if (isProgressLoading) return;
        pendingProgressRetry.current = null;
        const anchor = retry.fromView ? filteredProgressRegion.current : libraryHeading.current;
        if (document.activeElement !== anchor) return;
        const target = loadError
            ? (retry.fromView ? filteredProgressRetryButton.current : progressRetryButton.current)
            : (retry.fromView ? shelfResultsHeading.current : null) ?? resumeLink.current
                ?? statusTabs.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
        if (retry.fromView) {
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else target?.focus();
    }, [activeShelfId, activeView, isProgressLoading, loadError, user.id]);
    const retryLibraryProgress = (event: React.MouseEvent<HTMLButtonElement>, fromView: boolean) => {
        if (isProgressLoading) return;
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        pendingProgressRetry.current = keyboard ? { userId: user.id, view: activeView, shelfId: activeShelfId, fromView } : null;
        if (keyboard) {
            const anchor = fromView ? filteredProgressRegion.current : libraryHeading.current;
            anchor?.focus({ preventScroll: true });
            requestAnimationFrame(() => {
                if (anchor && document.activeElement === anchor) anchor.scrollIntoView({ block: fromView ? 'start' : 'center', behavior: 'instant' });
            });
        }
        setIsProgressLoading(true);
        setLoadAttempt(attempt => attempt + 1);
    };
    const [isCreateShelfOpen, setIsCreateShelfOpen] = useState(false);
    const createShelfBackdropPress = React.useRef(false);
    const [newShelfName, setNewShelfName] = useState('');
    const [isCreatingShelf, setIsCreatingShelf] = useState(false);
    const createShelfInFlight = React.useRef(false);
    const [pendingShelfChecks, setPendingShelfChecks] = useState<Record<string, { userId: string; name: string; visibility: 'PUBLIC' | 'PRIVATE'; previousIds: Set<string> }>>({});
    const [actionError, setActionErrorMessage] = useState('');
    const actionErrorOrigin = React.useRef<{ userId: string; shelfId: string; trigger: HTMLButtonElement } | null>(null);
    const setActionError = (message: string, origin: typeof actionErrorOrigin.current = null) => {
        actionErrorOrigin.current = origin;
        setActionErrorMessage(message);
    };
    const [createShelfError, setCreateShelfError] = useState('');
    const [checkingEarlierShelf, setCheckingEarlierShelf] = useState<string | null>(null);
    const [earlierShelfReceipt, setEarlierShelfReceipt] = useState<{ userId: string; name: string; result: 'saved' | 'absent' | 'unconfirmed' } | null>(null);
    const newShelfNameInput = React.useRef<HTMLInputElement>(null);
    const revealNewShelfName = (event: React.FocusEvent<HTMLInputElement>) => {
        const field = event.currentTarget;
        const panel = field.closest<HTMLElement>('[role="dialog"]');
        if (!panel) return;
        requestAnimationFrame(() => {
            if (document.activeElement !== field) return;
            const actions = panel.querySelector<HTMLElement>('[data-create-shelf-actions]');
            const frame = panel.getBoundingClientRect();
            const top = frame.top + 8;
            const bottom = (actions && getComputedStyle(actions).position === 'sticky'
                ? Math.min(frame.bottom, actions.getBoundingClientRect().top) : frame.bottom) - 8;
            if (bottom <= top) return;
            const bounds = field.getBoundingClientRect();
            if (bounds.top >= top && bounds.bottom <= bottom) return;
            const destination = top + Math.max(0, (bottom - top - bounds.height) / 2);
            panel.scrollBy({ top: bounds.top - destination, behavior: 'instant' });
        });
    };
    const activeShelfCheckUser = React.useRef<string | null>(user.id);
    React.useLayoutEffect(() => {
        activeShelfCheckUser.current = user.id;
        return () => { activeShelfCheckUser.current = null; };
    }, [user.id]);
    const [shelfNamePasteTooLong, setShelfNamePasteTooLong] = useState(0);
    const [actionStatus, setActionStatus] = useState<React.ReactNode>('');
    const [privacyReceipt, setPrivacyReceipt] = useState<{ name: string; visibility: 'PUBLIC' | 'PRIVATE' } | null>(null);
    const [privacyToCheck, setPrivacyToCheck] = useState<{ shelfId: string; userId: string } | null>(null);
    const [checkingPrivacy, setCheckingPrivacy] = useState(false);
    const verifyShelfVisibility = async (trigger: HTMLButtonElement, request = privacyToCheck) => {
        if (!request || request.userId !== user.id || shelfMutationInFlight.current) return;
        const { shelfId, userId } = request;
        shelfMutationInFlight.current = true;
        setCheckingPrivacy(true);
        try {
            const fresh = await api.getMe();
            const shelf = fresh?.library?.find(item => item.id === shelfId);
            if (!fresh || fresh.id !== userId || !hasKnownShelfVisibility(shelf?.visibility)) throw new Error('Visibility unavailable');
            onUserUpdate(fresh);
            setPrivacyReceipt({ name: libraryShelfName(shelf?.name), visibility: shelf!.visibility as 'PUBLIC' | 'PRIVATE' });
            setActionStatus('Shelf visibility checked.');
            setActionError('');
            setPrivacyToCheck(null);
            if (document.activeElement === trigger) requestAnimationFrame(() => actionStatusRef.current?.focus());
        } catch {
            setActionError('The shelf’s visibility still couldn’t be checked. Try again before relying on the change.',
                trigger.hasAttribute('data-inline-visibility-check') ? { userId, shelfId, trigger } : null);
        } finally {
            shelfMutationInFlight.current = false;
            setCheckingPrivacy(false);
        }
    };
    const actionStatusRef = React.useRef<HTMLParagraphElement>(null);
    const focusRemovalReceipt = React.useRef(false);
    const [createdShelf, setCreatedShelf] = useState<{ id: string; name: string; visibility: 'PUBLIC' | 'PRIVATE' } | null>(null);
    const organizeToggle = React.useRef<HTMLButtonElement>(null);
    const shelfSelectorRef = React.useRef<HTMLSelectElement>(null);
    const [newShelfVisibility, setNewShelfVisibility] = useState<'PRIVATE'|'PUBLIC'>('PRIVATE');
    const [shelfQuery, setShelfQuery] = useState(entry?.shelfQuery ?? '');
    const [shelfQueryDraft, setShelfQueryDraft] = useState<string | null>(null);
    const [shelfPasteTooLong, setShelfPasteTooLong] = useState(false);
    const shelfSearchLimit = 200;
    const shelfQueryComposing = React.useRef(false);
    const resetShelfSearch = React.useCallback(() => {
        setShelfPasteTooLong(false);
        shelfQueryComposing.current = false;
        setShelfQueryDraft(null);
        setShelfQuery('');
    }, []);
    useEffect(() => {
        if (window.location.pathname !== '/library') return;
        updateHistoryState({ wordWeftLibrary: { userId: user.id, shelfId: activeShelfId, view: activeView, query, sort, shelfQuery, visibleCount: visibleBookCount } });
    }, [user.id, activeShelfId, activeView, query, sort, shelfQuery, visibleBookCount]);
    const shelfSearchRef = React.useRef<HTMLInputElement>(null);
    const shelfNoMatchRef = React.useRef<HTMLParagraphElement>(null);
    const shelfToolsRef = React.useRef<HTMLDetailsElement>(null);
    const [isOrganizing, setIsOrganizing] = useState(Boolean(returnedOrganization));
    const [selectedBooks, setSelectedBooks] = useState<Set<string>>(() => new Set(returnedOrganization?.selectedIds));
    const [showSelectedOnly, setShowSelectedOnly] = useState(Boolean(returnedOrganization?.review));
    const reviewingSelection = isOrganizing && showSelectedOnly && selectedBooks.size > 0;
    const applyLibrarySearch = (nextQuery: string) => {
        if (reviewingSelection && nextQuery !== query) setShowSelectedOnly(false);
        setQuery(nextQuery);
    };
    const clearLibrarySearch = () => {
        if (reviewingSelection && query) setShowSelectedOnly(false);
        resetBookSearch();
    };
    const selectionLimitReached = selectedBooks.size >= LIBRARY_SELECTION_LIMIT;
    const [bulkShelfId, setBulkShelfId] = useState(returnedOrganization?.targetShelfId ?? '');
    const [bulkAction, setBulkAction] = useState<{ kind: 'ADD' | 'REMOVE' | 'PUBLIC' | 'PRIVATE' | 'DELETE'; shelfId: string } | null>(null);
    const bulkBusy = bulkAction !== null;
    const shelfMutationInFlight = React.useRef(false);
    const [shelfToDelete, setShelfToDelete] = useState<{ id: string; name: string; userId: string } | null>(null);
    const [shelfDeleteError, setShelfDeleteError] = useState('');
    const focusDeleteReceipt = React.useRef(false);
    const deleteViewer = React.useRef<string | null>(user.id);
    React.useEffect(() => {
        deleteViewer.current = user.id;
        return () => { deleteViewer.current = null; };
    }, [user.id]);
    React.useEffect(() => {
        if (!focusDeleteReceipt.current || shelfToDelete || !actionStatus) return;
        focusDeleteReceipt.current = false;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement === document.body) {
                actionStatusRef.current?.focus({ preventScroll: true });
                actionStatusRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [actionStatus, shelfToDelete]);
    const [pendingPublicAdd, setPendingPublicAdd] = useState<ShelfChangePreview | null>(null);
    const [publicAddError, setPublicAddError] = useState('');
    const [pendingShelfRemoval, setPendingShelfRemoval] = useState<ShelfChangePreview | null>(null);
    const [shelfRemovalError, setShelfRemovalError] = useState('');
    const [pendingPublicShelfId, setPendingPublicShelfId] = useState<string | null>(null);
    const [publicShelfError, setPublicShelfError] = useState('');
    const distinctShelfIds = new Set<string>();
    const customShelves = (user.library ?? []).filter(shelf => {
        if (!shelf || typeof shelf.id !== 'string' || !shelf.id.trim() || distinctShelfIds.has(shelf.id)
            || ['all','reading','toread','completed','1'].includes(shelf.id)) return false;
        distinctShelfIds.add(shelf.id);
        return true;
    }).map(shelf => ({ ...shelf, name: libraryShelfName(shelf.name) })).sort((a,b) => a.name.localeCompare(b.name));
    const removeCustomShelf = async (keyboard: boolean) => {
        const request = shelfToDelete;
        if (!request || request.userId !== user.id || shelfMutationInFlight.current || !customShelves.some(shelf => shelf.id === request.id)) return;
        shelfMutationInFlight.current = true;
        setBulkAction({ kind: 'DELETE', shelfId: request.id });
        setShelfDeleteError('');
        setActionError('');
        setActionStatus('');
        const reportUnconfirmed = 'WordWeft didn’t confirm the shelf was deleted. Try again to check the shelf.';
        const hasConfirmedLibrary = (profile: User | null): profile is User => !!profile && profile.id === request.userId
            && Array.isArray(profile.library) && profile.library.some(shelf => shelf.id === 'all');
        try {
            // Check the current account and shelf again before sending any deletion.
            const fresh = await api.getMe();
            if (deleteViewer.current !== request.userId) return;
            if (!hasConfirmedLibrary(fresh)) { setShelfDeleteError(reportUnconfirmed); return; }
            const currentShelf = fresh.library.find(shelf => shelf.id === request.id);
            if (currentShelf && libraryShelfName(currentShelf.name) !== request.name) {
                setShelfDeleteError('This shelf has a new name. Close this dialog and select it again before deleting.');
                onUserUpdate(fresh);
                return;
            }
            const stillExists = !!currentShelf;
            const updated = stillExists ? await api.deleteShelf(encodeURIComponent(request.id)) : fresh;
            if (deleteViewer.current !== request.userId) return;
            if (!hasConfirmedLibrary(updated) || updated.library.some(shelf => shelf.id === request.id)) {
                setShelfDeleteError(reportUnconfirmed);
                return;
            }
            onUserUpdate(updated);
            setActiveShelfId('all');
            chooseView('all');
            setBulkShelfId(id => id === request.id ? '' : id);
            setShelfToDelete(null);
            setActionStatus(<>{stillExists ? 'Shelf deleted: ' : 'This shelf is no longer in your library: '}<bdi dir="auto">{request.name}</bdi>. Your saved stories stay in your library.</>);
            if (keyboard) focusDeleteReceipt.current = true;
        } catch {
            if (deleteViewer.current === request.userId) setShelfDeleteError(reportUnconfirmed);
        } finally {
            shelfMutationInFlight.current = false;
            setBulkAction(null);
        }
    };
    const pendingPublicShelf = customShelves.find(shelf => shelf.id === pendingPublicShelfId);
    const pendingPublicBooks = new Map(pendingPublicShelf?.books.filter(book => book && typeof book.id === 'string' && book.id.trim()).map(book => [book.id, book] as const) ?? []);
    const pendingPublicBookCount = [...pendingPublicBooks.values()].filter(book => book.publicationStatus === 'published').length;
    const pendingPublicDraftCount = [...pendingPublicBooks.values()].filter(book => book.publicationStatus === 'draft').length;
    const pendingPublicMatureCount = [...pendingPublicBooks.values()].filter(book => book.publicationStatus === 'published' && isMatureBook(book)).length;
    const pendingPublicUnknownCount = pendingPublicBooks.size - pendingPublicBookCount - pendingPublicDraftCount;
    const bulkShelf = customShelves.find(shelf => shelf.id === bulkShelfId);
    const bulkShelfVisibilityKnown = hasKnownShelfVisibility(bulkShelf?.visibility);
    const bulkAddNeedsKnownVisibility = !!bulkShelf && !bulkShelfVisibilityKnown && selectedBooks.size > 0;
    const targetShelfBooks = new Set(bulkShelf?.books.map(book => book.id) ?? []);
    const selectedNotOnShelf = [...selectedBooks].filter(id => !targetShelfBooks.has(id));
    const knownPrivateDraftIds = new Set<string>();
    const knownPublishedIds = new Set<string>();
    for (const shelf of user.library) {
        for (const book of shelf.books) {
            if (book?.publicationStatus === 'draft') knownPrivateDraftIds.add(book.id);
            if (book?.publicationStatus === 'published') knownPublishedIds.add(book.id);
        }
    }
    const confirmedPublicShelfStory = (id: string) => knownPublishedIds.has(id) && !knownPrivateDraftIds.has(id);
    const addableSelected = bulkShelf?.visibility === 'PUBLIC'
        ? selectedNotOnShelf.filter(confirmedPublicShelfStory) : selectedNotOnShelf;
    const blockedPublicDraftCount = bulkShelf?.visibility === 'PUBLIC' ? selectedNotOnShelf.filter(id => knownPrivateDraftIds.has(id)).length : 0;
    const blockedUnconfirmedPublicCount = selectedNotOnShelf.length - addableSelected.length - blockedPublicDraftCount;
    const removableSelected = [...selectedBooks].filter(id => targetShelfBooks.has(id));
    const pendingSelectionFocus = React.useRef<number | null>(null);
    const toggleSelectedBook = (id: string, control: HTMLInputElement) => {
        if (bulkBusy) return;
        if (reviewingSelection && selectedBooks.has(id)) {
            if (document.activeElement === control && control.matches(':focus-visible')) {
                const currentControls = Array.from(libraryBookListRef.current?.querySelectorAll('.ww-library-book-select input') ?? []);
                const index = currentControls.indexOf(control);
                pendingSelectionFocus.current = index >= 0 ? index : null;
            }
            if (selectedBooks.size === 1) setShowSelectedOnly(false);
        }
        setSelectedBooks(ids => {
            const next = new Set(ids);
            if (next.has(id)) next.delete(id);
            else if (next.size < LIBRARY_SELECTION_LIMIT) next.add(id);
            return next;
        });
    };
    const organizeSelected = async (operation: 'ADD'|'REMOVE', confirmed?: Pick<ShelfChangePreview, 'shelfId' | 'bookIds'>, keyboardTrigger?: HTMLButtonElement) => {
        const shelfId = confirmed?.shelfId ?? bulkShelfId;
        const targetShelf = customShelves.find(shelf => shelf.id === shelfId);
        const shelfName = targetShelf?.name;
        const bookIds = confirmed?.bookIds ?? (operation === 'REMOVE' ? removableSelected : addableSelected);
        if (!bookIds.length || !shelfId || shelfMutationInFlight.current) return;
        if (confirmed && operation === 'ADD' &&
            (targetShelf?.visibility !== 'PUBLIC' || bookIds.some(id => !confirmedPublicShelfStory(id)))) {
            setPublicAddError('The shelf or a story changed since this preview. Cancel and review your selection again.');
            return;
        }
        shelfMutationInFlight.current = true;
        const retryOrigin = keyboardTrigger ? { userId: user.id, shelfId: activeShelfId, trigger: keyboardTrigger } : null;
        setBulkAction({ kind: operation, shelfId }); setActionError(''); setPublicAddError(''); setShelfRemovalError(''); setActionStatus('Saving shelf choices…');
        try {
            const updatedUser = await api.organizeLibraryBooks(bookIds, shelfId, operation);
            const resultingShelf = updatedUser.library.find(shelf => shelf.id === shelfId);
            const resultingIds = new Set(resultingShelf?.books.map(book => book.id) ?? []);
            if (updatedUser.id !== user.id || !resultingShelf || !bookIds.every(id => resultingIds.has(id) === (operation === 'ADD'))) {
                const message = 'WordWeft didn’t confirm every shelf change. Your selection is still here. Check the shelf before trying again.';
                if (confirmed && operation === 'REMOVE') setShelfRemovalError(message);
                else if (confirmed) setPublicAddError(message);
                else setActionError(message, retryOrigin);
                setActionStatus('');
                return;
            }
            const focusReceipt = keyboardTrigger && document.activeElement === keyboardTrigger;
            onUserUpdate(updatedUser);
            setActionStatus(<>{bookIds.length.toLocaleString()} {bookIds.length === 1 ? 'story' : 'stories'} {operation === 'ADD' ? 'added to' : 'removed from'} {shelfName ? <>“<bdi dir="auto">{shelfName}</bdi>”</> : 'shelf'}. Saved online.</>);
            setSelectedBooks(new Set());
            if (focusReceipt) requestAnimationFrame(() => {
                if (document.activeElement === document.body || document.activeElement === keyboardTrigger) actionStatusRef.current?.focus();
            });
            setPendingPublicAdd(null);
            setPendingShelfRemoval(null);
        } catch {
            const message = 'Your selected stories could not be organized. Your selection is still here; try again.';
            if (confirmed && operation === 'REMOVE') setShelfRemovalError('The stories could not be removed. Your selection is still here; try again.');
            else if (confirmed) setPublicAddError(message);
            else setActionError(message, retryOrigin);
            setActionStatus('');
        } finally { shelfMutationInFlight.current = false; setBulkAction(null); }
    };
    const previewShelfStories = (bookIds: string[]) => bookIds.slice(0, 3).map(id => {
        const story = allBooks.find(book => book.id === id);
        return { title: libraryStoryTitle(story?.title), author: knownLibraryTitle(story?.author?.name) };
    });
    const removeSelectionFromShelf = (event: React.MouseEvent<HTMLButtonElement>) => {
        const shelf = customShelves.find(item => item.id === bulkShelfId);
        if (!shelf || !removableSelected.length || bulkBusy) return;
        if (removableSelected.length === 1) { void organizeSelected('REMOVE', undefined, event.detail === 0 ? event.currentTarget : undefined); return; }
        setShelfRemovalError('');
        setPendingShelfRemoval({ shelfId: shelf.id, shelfName: shelf.name, bookIds: removableSelected, previewStories: previewShelfStories(removableSelected) });
    };
    const addSelectionToShelf = (event: React.MouseEvent<HTMLButtonElement>) => {
        const shelf = customShelves.find(item => item.id === bulkShelfId);
        const newCount = addableSelected.length;
        if (!shelf || newCount === 0 || bulkBusy || !hasKnownShelfVisibility(shelf.visibility)) return;
        if (shelf?.visibility === 'PUBLIC' && newCount > 0) {
            setPublicAddError('');
            setPendingPublicAdd({ shelfId: shelf.id, shelfName: shelf.name, bookIds: addableSelected, previewStories: previewShelfStories(addableSelected) });
        } else {
            void organizeSelected('ADD', undefined, event.detail === 0 ? event.currentTarget : undefined);
        }
    };
    const changeShelfVisibility = async (shelfId: string, visibility: 'PUBLIC' | 'PRIVATE', trigger?: HTMLButtonElement) => {
        if (shelfMutationInFlight.current || !customShelves.some(shelf => shelf.id === shelfId)) return;
        shelfMutationInFlight.current = true;
        setPrivacyToCheck(null);
        setBulkAction({ kind: visibility, shelfId }); setActionError(''); setPublicShelfError(''); setActionStatus('');
        try {
            const updatedUser = await api.toggleShelfVisibility(shelfId, visibility);
            const confirmedShelf = updatedUser.library?.find(shelf => shelf.id === shelfId);
            if (updatedUser.id !== user.id || confirmedShelf?.visibility !== visibility) {
                if (visibility === 'PUBLIC') {
                    setPublicShelfError('WordWeft didn’t confirm your shelf is public. Check its visibility before sharing.');
                } else {
                    setPrivacyToCheck({ shelfId, userId: user.id });
                    setActionError('WordWeft didn’t confirm your shelf is private. It may still be public. Check its visibility before relying on the change.',
                        trigger ? { userId: user.id, shelfId, trigger } : null);
                }
                return;
            }
            onUserUpdate(updatedUser);
            setPendingPublicShelfId(null);
            setPrivacyReceipt({ name: libraryShelfName(confirmedShelf.name), visibility });
            setActionStatus('Shelf visibility saved online.');
        } catch {
            const message = visibility === 'PRIVATE'
                ? 'WordWeft couldn’t confirm that this shelf is private. It may still be public. Reload your library to check before relying on this change.'
                : 'WordWeft couldn’t confirm that this shelf is public. Reload your library to check before sharing.';
            if (visibility === 'PUBLIC') setPublicShelfError(message);
            else {
                setPrivacyToCheck({ shelfId, userId: user.id });
                setActionError(message, trigger ? { userId: user.id, shelfId, trigger } : null);
            }
        } finally { shelfMutationInFlight.current = false; setBulkAction(null); }
    };
    const [libraryAction, setLibraryAction] = useState<{ kind: 'remove' | 'restart'; bookId: string } | null>(null);
    const [libraryActionBusy, setLibraryActionBusy] = useState(false);
    const [libraryRemovalChecks, setLibraryRemovalChecks] = useState<Set<string>>(() => new Set());
    const activeRemovalKey = libraryAction?.kind === 'remove' ? JSON.stringify([user.id, libraryAction.bookId]) : null;
    const checkingLibraryRemoval = activeRemovalKey !== null && libraryRemovalChecks.has(activeRemovalKey);
    const [libraryRestartChecks, setLibraryRestartChecks] = useState<Set<string>>(() => new Set());
    const activeRestartKey = libraryAction?.kind === 'restart' ? JSON.stringify([user.id, libraryAction.bookId]) : null;
    const checkingLibraryRestart = activeRestartKey !== null && libraryRestartChecks.has(activeRestartKey);
    useEffect(() => {
        if (libraryAction || !actionStatus || !focusRemovalReceipt.current) return;
        focusRemovalReceipt.current = false;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement === document.body || document.activeElement?.closest('[data-state="closed"][inert]')) {
                actionStatusRef.current?.focus();
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [actionStatus, libraryAction]);
    const [libraryActionError, setLibraryActionError] = useState('');
    const libraryActionOrigin = React.useRef<HTMLElement | null>(null);
    const openLibraryAction = (kind: 'remove' | 'restart', bookId: string) => {
        libraryActionOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setLibraryActionError('');
        setLibraryAction({ kind, bookId });
    };
    const [restartedBookId, setRestartedBookId] = useState<string | null>(null);
    const focusRestartReceipt = React.useRef(false);
    const restartReceiptRef = React.useRef<HTMLParagraphElement>(null);
    useEffect(() => {
        if (libraryAction || !restartedBookId || !focusRestartReceipt.current) return;
        focusRestartReceipt.current = false;
        const origin = libraryActionOrigin.current;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement === document.body || document.activeElement === origin ||
                document.activeElement?.closest('[data-state="closed"][inert]')) {
                restartReceiptRef.current?.focus();
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [libraryAction, restartedBookId]);
    const createShelfDialogRef = useDialog(isCreateShelfOpen, () => setIsCreateShelfOpen(false), !isCreatingShelf);
    const createShelfActionButton = React.useRef<HTMLButtonElement>(null);
    React.useLayoutEffect(() => {
        const panel = createShelfDialogRef.current;
        const button = createShelfActionButton.current;
        const statusId = isCreatingShelf ? 'create-shelf-progress' : createShelfError ? 'create-shelf-error' : null;
        if (statusId && panel && button) {
            revealPlanningFieldFeedback(button, statusId, { element: panel });
        }
    }, [createShelfDialogRef, createShelfError, isCreatingShelf]);
    React.useLayoutEffect(() => {
        const panel = createShelfDialogRef.current;
        const option = panel?.querySelector<HTMLInputElement>('input[name="new-shelf-visibility"]:checked');
        const explanation = panel?.querySelector<HTMLElement>('#new-library-shelf-public-explanation');
        if (!isCreateShelfOpen || newShelfVisibility !== 'PUBLIC' || !panel || !option || !explanation
            || document.activeElement !== option) return;
        const panelTop = panel.getBoundingClientRect().top + panel.clientTop;
        const header = panel.firstElementChild;
        const actions = panel.querySelector<HTMLElement>('[data-create-shelf-actions]');
        const headerBottom = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : panelTop;
        const actionsTop = actions && getComputedStyle(actions).position === 'sticky' ? actions.getBoundingClientRect().top : Infinity;
        const top = Math.max(panelTop, headerBottom) + 2;
        const bottom = Math.min(panelTop + panel.clientHeight, actionsTop) - 2;
        const row = (option.closest('label') ?? option).getBoundingClientRect();
        const explanationBottom = explanation.getBoundingClientRect().bottom;
        const lastVisible = explanationBottom - row.top <= bottom - top ? explanationBottom : row.bottom;
        const shift = row.top < top || lastVisible - row.top > bottom - top
            ? row.top - top : Math.max(0, lastVisible - bottom);
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [createShelfDialogRef, isCreateShelfOpen, newShelfVisibility]);
    const createShelfTrigger = React.useRef<HTMLButtonElement>(null);
    const focusCreateReceipt = React.useRef(false);
    useEffect(() => {
        if (isCreateShelfOpen || actionStatus !== 'Shelf created. Saved online.' || !focusCreateReceipt.current) return;
        focusCreateReceipt.current = false;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement === document.body || document.activeElement === createShelfTrigger.current) {
                actionStatusRef.current?.focus();
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [actionStatus, isCreateShelfOpen]);

    const matureContentAllowed = canViewMatureLibraryStories(user);
    const shelvesWithHiddenStories = useMemo(() => new Set(matureContentAllowed ? [] : user.library
        .filter(shelf => shelf.id !== '1' && shelf.books.some(isMatureBook))
        .map(shelf => shelf.id)), [matureContentAllowed, user.library]);
    const hasHiddenMatureStories = shelvesWithHiddenStories.size > 0;

    useEffect(() => {
        let active = true;
        setLoadError('');
        setIsProgressLoading(true);
        api.getAllReadingProgress(user.id)
            .then(progress => {
                if (!active) return;
                if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
                    throw new Error('WordWeft couldn’t read your saved reading progress.');
                }
                const normalizedProgress = Object.fromEntries(Object.entries(progress).map(([id, value]) => [id, normalizeLibraryChapterProgress(value)]));
                setAllProgress(normalizedProgress);
                if (!viewChosen.current) {
                    const savedBooks = new Map(user.library
                        .filter(shelf => shelf.id !== '1')
                        .flatMap(shelf => shelf.books)
                        .filter(book => matureContentAllowed || !isMatureBook(book))
                        .map(book => [book.id, book]));
                    const started = Object.entries(normalizedProgress).flatMap(([id, item]) => {
                        const book = savedBooks.get(id);
                        return book && !isUnavailableSavedDraft(book, user.id) && hasStartedReleasedChapter(book, item) ? [{ book, item }] : [];
                    });
                    const hasUnfinished = started.some(({ book, item }) => libraryCompletion(book, item) !== 'finished');
                    if (!hasUnfinished) setActiveView(started.length ? started.some(({ book }) => normalizedReadingStatus(book.readingStatus) === 'completed') ? 'finished' : 'caughtup' : 'saved');
                }
            })
            .catch(() => { if (active) setLoadError('Your reading progress could not be loaded.'); })
            .finally(() => { if (active) setIsProgressLoading(false); });
        return () => { active = false; };
    }, [user.id, loadAttempt, matureContentAllowed]);

    useEffect(() => {
        let active = true;
        const refresh = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.userId !== user.id || !active || !detail.progress) return;
            setAllProgress(previous => ({ ...previous, [detail.bookId]: normalizeLibraryChapterProgress(detail.progress) }));
        };
        window.addEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh);
        return () => { active = false; window.removeEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh); };
    }, [user.id]);


    const shelves = useMemo<Shelf[]>(() => (user.library ?? [])
        .filter(shelf => shelf.id !== '1')
        .map(shelf => ({
            ...shelf,
            name: libraryShelfName(shelf.name),
            books: [...new Map(shelf.books
                .filter(book => matureContentAllowed || !isMatureBook(book))
                .map(book => [book.id, book] as const)).values()]
                .map(book => ({
                    ...book,
                    // Keep historical data, but don’t offer Continue for an unavailable manuscript.
                    progress: !isUnavailableSavedDraft(book, user.id) && book.chapters.some(chapter => chapter.status === 'published') ? allProgress[book.id]?.overallProgress ?? 0 : 0,
                })),
        })), [user.id, user.library, allProgress, matureContentAllowed]);

    const allBooks = useMemo(() => {
        const explicitAllShelf = shelves.find(shelf => shelf.id === 'all');
        const unique = new Map<string, LibraryBook>(explicitAllShelf?.books.map(book => [book.id, book]) ?? []);
        shelves.forEach(shelf => shelf.books.forEach(book => {
            if (!unique.has(book.id)) unique.set(book.id, book);
        }));
        return Array.from(unique.values());
    }, [shelves]);

    const allSavedStoriesHidden = hasHiddenMatureStories && allBooks.length === 0;

    const navigationShelves = useMemo<Shelf[]>(() => {
        const ids = new Set(['all']);
        const withoutAll = shelves.filter(shelf => {
            if (typeof shelf.id !== 'string' || !shelf.id.trim() || ids.has(shelf.id)) return false;
            ids.add(shelf.id);
            return true;
        }).sort((a,b) => a.name.localeCompare(b.name));
        return [{ id: 'all', name: 'All books', books: allBooks }, ...withoutAll];
    }, [shelves, allBooks]);

    const selectedShelf = navigationShelves.find(shelf => shelf.id === activeShelfId);
    const activeShelf = selectedShelf ?? navigationShelves[0];
    const showShelfVisibilityRetryNote = !checkingPrivacy && !!actionError
        && actionErrorOrigin.current?.userId === user.id && actionErrorOrigin.current.shelfId === activeShelfId
        && actionErrorOrigin.current.trigger.hasAttribute('data-inline-visibility-check');
    const selectedShelfStoriesHidden = activeShelf.id !== 'all' && activeShelf.books.length === 0 && shelvesWithHiddenStories.has(activeShelf.id);
    const shelfHasHiddenStories = (shelf: Shelf) => shelf.id === 'all' ? hasHiddenMatureStories : shelvesWithHiddenStories.has(shelf.id);
    const shelfStillAvailable = Boolean(selectedShelf);
    useEffect(() => {
        if (!shelfStillAvailable) {
            setShowUnavailableShelf(true);
            setActiveShelfId('all');
        } else if (activeShelfId !== 'all') setShowUnavailableShelf(false);
    }, [activeShelfId, shelfStillAvailable]);
    const shelfSearchAvailable = customShelves.length > 6;
    useEffect(() => {
        if (!shelfSearchAvailable) resetShelfSearch();
    }, [shelfSearchAvailable, resetShelfSearch]);
    const normalizedShelfQuery = shelfSearchAvailable ? normalizeLibrarySearch(shelfQuery.trim()) : '';
    const shelfNameMatches = (shelf: Shelf) => normalizeLibrarySearch(shelf.name).includes(normalizedShelfQuery);
    const shelfMatchCount = normalizedShelfQuery ? navigationShelves.filter(shelf => shelf.id !== 'all' && shelfNameMatches(shelf)).length : 0;
    const hasNoShelfMatches = Boolean(normalizedShelfQuery) && shelfMatchCount === 0;
    const booksByView = useMemo(() => {
        const groups: Record<LibraryView, LibraryBook[]> = { all: [], reading: [], saved: [], finished: [], caughtup: [], updates: [] };
        for (const book of activeShelf.books) {
            const progress = allProgress[book.id];
            const finished = libraryCompletion(book, progress) === 'finished';
            const started = hasStartedReleasedChapter(book, progress);
            groups.all.push(book);
            if (isUnavailableSavedDraft(book, user.id)) { groups.saved.push(book); continue; }
            if (finished) groups[normalizedReadingStatus(book.readingStatus) === 'completed' ? 'finished' : 'caughtup'].push(book);
            else if (started) groups.reading.push(book);
            if (!started) groups.saved.push(book);
            if (countNewReleasedChapters(book.chapters, progress) > 0) groups.updates.push(book);
        }
        return groups;
    }, [activeShelf, allProgress, user.id]);
    const searchWords = useMemo(() => normalizeLibrarySearch(query.trim()).split(/\s+/).filter(Boolean), [query]);
    const matchingShelfIds = useMemo(() => searchWords.length ? new Set(booksByView.all.filter(book => bookMatchesLibrarySearch(book, searchWords)).map(book => book.id)) : null, [booksByView.all, searchWords]);
    const searchMatchesAllShelves = useMemo(() => activeShelf.id !== 'all' && searchWords.length > 0 && !matchingShelfIds?.size
        && allBooks.some(book => bookMatchesLibrarySearch(book, searchWords)), [activeShelf.id, searchWords, matchingShelfIds, allBooks]);
    const progressSortUnavailable = isProgressLoading || !!loadError;
    const displaySort = progressSortUnavailable && sort === 'progress' ? 'recent' : sort;
    const sortLibraryBooks = React.useCallback((books: LibraryBook[]) => [...books].sort((left, right) => {
        if (displaySort === 'title') {
            const a = knownLibraryTitle(left.title), b = knownLibraryTitle(right.title);
            if (!!a !== !!b) return a ? -1 : 1;
            return a.localeCompare(b);
        }
        if (displaySort === 'progress') {
            const progressFor = (book: LibraryBook) => {
                const saved = allProgress[book.id];
                if (isUnavailableSavedDraft(book, user.id)) return null;
                return saved ? libraryDisplayProgress(book, saved) : 0;
            };
            const a = progressFor(left), b = progressFor(right);
            if ((a === null) !== (b === null)) return a === null ? 1 : -1;
            return (b ?? 0) - (a ?? 0);
        }
        const leftAdded = knownLibraryAddedTime(left.addedDate);
        const rightAdded = knownLibraryAddedTime(right.addedDate);
        const leftKnown = Number.isFinite(leftAdded);
        const rightKnown = Number.isFinite(rightAdded);
        if (leftKnown !== rightKnown) return rightKnown ? 1 : -1;
        return leftKnown && rightKnown ? rightAdded - leftAdded : 0;
    }), [displaySort, allProgress, user.id]);
    const filteredBooks = useMemo(() => {
        const selected = booksByView[activeView];
        return sortLibraryBooks(matchingShelfIds ? selected.filter(book => matchingShelfIds.has(book.id)) : selected);
    }, [booksByView, activeView, matchingShelfIds, sortLibraryBooks]);
    const reviewedBooks = useMemo(() => reviewingSelection
        ? sortLibraryBooks(allBooks.filter(book => selectedBooks.has(book.id))) : null,
    [allBooks, reviewingSelection, selectedBooks, sortLibraryBooks]);
    const hasUnknownSortedProgress = displaySort === 'progress' && (reviewedBooks ?? filteredBooks).some(book =>
        isUnavailableSavedDraft(book, user.id)
        || (allProgress[book.id] && libraryDisplayProgress(book, allProgress[book.id]) === null));

    const listFilters = JSON.stringify([activeShelfId, activeView, query, sort]);
    const previousListFilters = React.useRef(listFilters);
    useEffect(() => {
        if (previousListFilters.current === listFilters) return;
        previousListFilters.current = listFilters;
        setVisibleBookCount(LIBRARY_BATCH_SIZE);
    }, [listFilters]);


    const openBook = (book: LibraryBook) => {
        const progress = allProgress[book.id];
        const chapterIndex = libraryResumeChapterIndex(book.chapters, progress);
        if (chapterIndex === null) {
            navigatePath(`/book/${encodeURIComponent(book.id.trim())}`);
            return;
        }
        openReaderFromStory(book.id.trim(), chapterIndex, book.chapters[chapterIndex]?.id.trim());
    };

    const openCreateShelf = () => {
        createShelfBackdropPress.current = false;
        setCreatedShelf(null);
        setEarlierShelfReceipt(null);
        setNewShelfName('');
        setNewShelfVisibility('PRIVATE');
        setCreateShelfError('');
        setShelfNamePasteTooLong(0);
        setIsCreateShelfOpen(true);
    };

    const shelfNameFirstLetter = activeShelf.name.match(/\p{L}/u)?.[0] ?? '';
    const shelfSelectorDirection = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u.test(shelfNameFirstLetter) ? 'rtl' : 'ltr';
    const shelfNameLimit = 100;
    const shelfNameLength = newShelfName.trim().length;
    const shelfNameTooLong = shelfNameLength > shelfNameLimit;
    const duplicateShelfName = !!shelfNameLength && navigationShelves.some(shelf =>
        shelf.name.trim().normalize('NFC').toLocaleLowerCase() === newShelfName.trim().normalize('NFC').toLocaleLowerCase());
    React.useLayoutEffect(() => {
        const panel = createShelfDialogRef.current;
        const field = newShelfNameInput.current;
        const nameWarning = shelfNameTooLong ? 'library-shelf-name-limit' : duplicateShelfName ? 'library-shelf-duplicate-name' : null;
        if (!isCreateShelfOpen || !nameWarning || !panel || !field) return;
        const heading = panel.firstElementChild;
        const actions = panel.querySelector('[data-create-shelf-actions]');
        if (duplicateShelfName && !shelfNameTooLong && document.activeElement === field) {
            const warning = panel.querySelector<HTMLElement>('#library-shelf-duplicate-name');
            const edge = Math.min(panel.getBoundingClientRect().bottom,
                actions && getComputedStyle(actions).position === 'sticky' ? actions.getBoundingClientRect().top : Infinity) - 8;
            const spill = (warning?.getBoundingClientRect().bottom ?? edge) - edge;
            if (spill > 0) {
                panel.scrollBy({ top: spill, behavior: 'instant' });
                return;
            }
        }
        revealPlanningFieldFeedback(field, nameWarning, {
            element: panel,
            stickyStart: heading && getComputedStyle(heading).position === 'sticky' ? ':scope > div:first-child' : undefined,
            stickyEnd: actions && getComputedStyle(actions).position === 'sticky' ? '[data-create-shelf-actions]' : undefined,
        });
    }, [createShelfDialogRef, duplicateShelfName, isCreateShelfOpen, shelfNameTooLong]);
    const shelfCheckKey = (name: string) => JSON.stringify([user.id, name.trim().normalize('NFC').toLocaleLowerCase()]);
    const pendingShelfCheck = pendingShelfChecks[shelfCheckKey(newShelfName)];
    const createShelfPublic = (pendingShelfCheck?.visibility ?? newShelfVisibility) === 'PUBLIC';
    const earlierShelfChecks = Object.entries(pendingShelfChecks)
        .filter(([key, item]) => item.userId === user.id && key !== shelfCheckKey(newShelfName));
    const finishShelfCreation = (updatedUser: User, added: Shelf, visibility: 'PUBLIC' | 'PRIVATE', keyboard: boolean) => {
        setCreatedShelf({ id: added.id, name: added.name, visibility });
        onUserUpdate(updatedUser);
        focusCreateReceipt.current = keyboard && !!createShelfDialogRef.current?.contains(document.activeElement);
        setNewShelfName(''); setNewShelfVisibility('PRIVATE'); setActionStatus('Shelf created. Saved online.');
        setIsCreateShelfOpen(false);
    };
    const verifyEarlierShelf = async (key: string, trigger: HTMLButtonElement, keyboard: boolean) => {
        const request = pendingShelfChecks[key];
        if (!request || request.userId !== user.id || createShelfInFlight.current) return;
        createShelfInFlight.current = true;
        setCheckingEarlierShelf(key);
        setEarlierShelfReceipt(null);
        try {
            const updatedUser = await api.getMe();
            if (activeShelfCheckUser.current !== request.userId) return;
            if (!updatedUser || updatedUser.id !== request.userId || !Array.isArray(updatedUser.library)
                || updatedUser.library.some(shelf => !shelf || typeof shelf.id !== 'string' || !shelf.id.trim() || typeof shelf.name !== 'string')) {
                throw new Error('Could not confirm the shelf list.');
            }
            const added = updatedUser.library.filter(shelf => !request.previousIds.has(shelf.id) && shelf.name === request.name);
            const found = added.length === 1 && added[0].visibility === request.visibility;
            const absent = !added.length && updatedUser.library.length > 0
                && [...request.previousIds].every(id => updatedUser.library.some(shelf => shelf.id === id));
            if (!found && !absent) throw new Error('The shelf check is incomplete.');
            setPendingShelfChecks(previous => { const next = { ...previous }; delete next[key]; return next; });
            if (found) onUserUpdate(updatedUser);
            setEarlierShelfReceipt({ userId: request.userId, name: request.name, result: found ? 'saved' : 'absent' });
            if (document.activeElement === trigger) {
                const field = newShelfNameInput.current;
                field?.focus({ preventScroll: true });
                if (keyboard) requestAnimationFrame(() => {
                    if (field && document.activeElement === field) field.scrollIntoView({ block: 'center', behavior: 'instant' });
                });
            }
        } catch {
            if (activeShelfCheckUser.current === request.userId) setEarlierShelfReceipt({ userId: request.userId, name: request.name, result: 'unconfirmed' });
        } finally {
            createShelfInFlight.current = false;
            setCheckingEarlierShelf(null);
        }
    };
    const createShelf = async (keyboard = false) => {
        const name = newShelfName.trim();
        if (!name || name.length > shelfNameLimit || createShelfInFlight.current) return;
        const key = shelfCheckKey(name);
        const previous = pendingShelfChecks[key];
        const request = previous ?? { userId: user.id, name, visibility: newShelfVisibility, previousIds: new Set(user.library.map(shelf => shelf.id)) };
        const forgetCheck = () => setPendingShelfChecks(checks => {
            const next = { ...checks };
            delete next[key];
            return next;
        });
        const unconfirmed = 'WordWeft couldn’t confirm the new shelf. Your name is still here. Check your shelves before trying again.';
        const needsCheck = () => {
            setPendingShelfChecks(checks => ({ ...checks, [key]: request }));
            setCreateShelfError(unconfirmed);
        };
        createShelfInFlight.current = true;
        setIsCreatingShelf(true);
        setCreateShelfError('');
        try {
            const updatedUser = previous ? await api.getMe() : await api.createShelf(user.id, name, request.visibility);
            if (!updatedUser || updatedUser.id !== request.userId || !Array.isArray(updatedUser.library)
                || updatedUser.library.some(shelf => !shelf || typeof shelf.id !== 'string' || !shelf.id.trim() || typeof shelf.name !== 'string')) {
                needsCheck(); return;
            }
            const added = updatedUser.library.filter(shelf => !request.previousIds.has(shelf.id) && shelf.name === request.name);
            if (added.length === 1 && added[0].visibility === request.visibility) {
                forgetCheck();
                finishShelfCreation(updatedUser, added[0], request.visibility, keyboard);
            } else if (previous && added.length === 0 && updatedUser.library.length > 0 &&
                [...request.previousIds].every(id => updatedUser.library.some(shelf => shelf.id === id))) {
                forgetCheck();
                setCreateShelfError('No new shelf with this name was listed. You can check the name and try creating it again.');
            } else needsCheck();
        } catch (failure) {
            const refused = failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
            if (!previous && refused) setCreateShelfError('The shelf could not be created. Please try again.');
            else needsCheck();
        } finally {
            createShelfInFlight.current = false;
            setIsCreatingShelf(false);
        }
    };

    const runLibraryAction = async (keyboard: boolean) => {
        if (!libraryAction || libraryActionBusy) return;
        setLibraryActionBusy(true);
        setLibraryActionError('');
        setActionStatus('');
        setRestartedBookId(null);
        const updateRemovalCheck = (needed: boolean) => {
            if (!activeRemovalKey) return;
            setLibraryRemovalChecks(current => {
                const next = new Set(current);
                if (needed) next.add(activeRemovalKey);
                else next.delete(activeRemovalKey);
                return next;
            });
        };
        const removalUnconfirmed = () => {
            updateRemovalCheck(true);
            setLibraryActionError(checkingLibraryRemoval ? 'WordWeft still couldn’t confirm what’s on your shelves. Check again before removing.'
                : 'WordWeft couldn’t confirm removal. Check your library before sending another removal.');
        };
        try {
            if (libraryAction.kind === 'remove') {
                const updatedUser = checkingLibraryRemoval ? await api.getMe() : await api.removeBookFromLibrary(user.id, libraryAction.bookId);
                if (deleteViewer.current !== user.id) return;
                if (!updatedUser || updatedUser.id !== user.id || !Array.isArray(updatedUser.library)
                    || !updatedUser.library.some(shelf => shelf.id === 'all')) {
                    removalUnconfirmed();
                    return;
                }
                const stillOnShelf = updatedUser.library.some(shelf => shelf.books.some(book => book.id === libraryAction.bookId));
                if (stillOnShelf) {
                    if (checkingLibraryRemoval) {
                        updateRemovalCheck(false);
                        onUserUpdate(updatedUser);
                        setLibraryActionError('This story is still on your shelves. You can choose Remove book to try again.');
                    } else removalUnconfirmed();
                    return;
                }
                updateRemovalCheck(false);
                onUserUpdate(updatedUser);
                focusRemovalReceipt.current = keyboard;
                const outcome = checkingLibraryRemoval ? ' is no longer on your library shelves.' : ' was removed from your library.';
                setActionStatus(pendingStoryTitle ? <>“<bdi dir="auto">{pendingStoryTitle}</bdi>”{outcome}</> : `The story${outcome}`);
            } else {
                if (checkingLibraryRestart && activeRestartKey) {
                    const saved = await api.getReadingProgressForBook(user.id, libraryAction.bookId);
                    if (deleteViewer.current !== user.id) return;
                    if (saved !== null && (!saved || typeof saved !== 'object' || Array.isArray(saved))) {
                        throw new Error('Invalid reading place');
                    }
                    setAllProgress(current => {
                        const next = { ...current };
                        if (saved) next[libraryAction.bookId] = saved;
                        else delete next[libraryAction.bookId];
                        return next;
                    });
                    setLibraryRestartChecks(current => new Set([...current].filter(key => key !== activeRestartKey)));
                    focusRemovalReceipt.current = keyboard;
                    setActionStatus('Reading place checked. No new reset was sent.');
                    setLibraryAction(null);
                    return;
                }
                await api.clearReadingProgress(user.id, libraryAction.bookId);
                if (deleteViewer.current !== user.id) return;
                focusRestartReceipt.current = keyboard;
                setRestartedBookId(libraryAction.bookId);
            }
            setAllProgress(current => {
                const next = { ...current };
                delete next[libraryAction.bookId];
                return next;
            });
            setLibraryAction(null);
        } catch (error) {
            if (deleteViewer.current !== user.id) return;
            if (libraryAction.kind === 'remove') {
                const refused = !checkingLibraryRemoval && error instanceof api.ApiError && error.status >= 400
                    && error.status < 500 && ![404, 408].includes(error.status);
                if (refused) setLibraryActionError(error.message || 'The story could not be removed.');
                else removalUnconfirmed();
            } else if (checkingLibraryRestart) {
                setLibraryActionError('WordWeft couldn’t check your reading place. No new reset was sent.');
            } else if (activeRestartKey && error instanceof api.ApiError && error.code === 'invalid_response') {
                setLibraryRestartChecks(current => new Set([...current, activeRestartKey]));
                setLibraryActionError('WordWeft couldn’t confirm the reset. Check your reading place before restarting again.');
            } else setLibraryActionError('Reading progress could not be restarted. You can try again.');
        } finally {
            setLibraryActionBusy(false);
        }
    };

    const hasSavedStories = allBooks.some(book => isUnavailableSavedDraft(book, user.id) || !hasStartedReleasedChapter(book, allProgress[book.id]));
    const savedStoriesOnThisShelf = booksByView.saved.length > 0;
    const savedStoriesAction = activeShelf.id === 'all' ? 'Explore your saved stories'
        : savedStoriesOnThisShelf ? 'Explore saved stories on this shelf' : 'Browse saved stories across all shelves';
    const hasSearchQuery = !reviewingSelection && Boolean(query.trim());
    const searchViewLabel: Record<LibraryView, string> = { all: 'All stories', reading: 'Reading', saved: 'Saved', finished: 'Finished', caughtup: 'Caught up', updates: 'New chapters' };
    const searchMatchesOtherStatuses = activeView !== 'all' && filteredBooks.length === 0 && !!matchingShelfIds?.size;
    // If all identifiable chapters are read, don’t guess a resume target for an unconfirmed list.
    const resumeBook = !loadError && !isOrganizing && !hasSearchQuery && (activeView === 'reading' || activeView === 'all') ? [...filteredBooks].filter(book => !isUnavailableSavedDraft(book, user.id) && hasStartedReleasedChapter(book, allProgress[book.id]) && !hasFinishedKnownLibraryChapters(book, allProgress[book.id])).sort((left, right) => {
        const leftRead = libraryResumeReadOrder(allProgress[left.id]?.lastReadTimestamp);
        const rightRead = libraryResumeReadOrder(allProgress[right.id]?.lastReadTimestamp);
        if (!!leftRead !== !!rightRead) return rightRead ? 1 : -1;
        if (leftRead && rightRead) {
            if (leftRead.month !== rightRead.month) return rightRead.month - leftRead.month;
            // The month alone establishes no day. Prefer a known reading date
            // only when both readings occurred in the same calendar month.
            if ((leftRead.time === null) !== (rightRead.time === null)) return rightRead.time === null ? -1 : 1;
            if (leftRead.time !== null && rightRead.time !== null) return rightRead.time - leftRead.time;
        }
        const leftAdded = knownLibraryTimestamp(left.addedDate);
        const rightAdded = knownLibraryTimestamp(right.addedDate);
        const leftAddedKnown = Number.isFinite(leftAdded);
        const rightAddedKnown = Number.isFinite(rightAdded);
        if (leftAddedKnown !== rightAddedKnown) return rightAddedKnown ? 1 : -1;
        return leftAddedKnown && rightAddedKnown ? rightAdded - leftAdded : 0;
    })[0] : undefined;
    const resumeProgress = resumeBook ? allProgress[resumeBook.id] : undefined;
    const resumeReadTime = knownLibraryReadTime(resumeProgress?.lastReadTimestamp);
    const resumeReadDate = Number.isFinite(resumeReadTime) ? new Date(resumeReadTime) : null;
    const rawResumeReadDate = resumeProgress?.lastReadTimestamp;
    const hasReportedReadDate = typeof rawResumeReadDate === 'string' && Boolean(rawResumeReadDate.trim());
    const resumeReadMonth = knownLibraryReadMonth(rawResumeReadDate);
    const resumeMonthLabel = resumeReadMonth ? new Date(`${resumeReadMonth}-01T00:00:00Z`)
        .toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" }) : null;
    const resumeDateOnly = typeof rawResumeReadDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawResumeReadDate.trim());
    const resumeOverall = resumeBook ? libraryDisplayProgress(resumeBook, resumeProgress) : null;
    const resumeIndex = resumeBook ? libraryResumeChapterIndex(resumeBook.chapters, resumeProgress) ?? 0 : 0;
    const resumeChapter = resumeBook?.chapters[resumeIndex];
    const resumeChapterNumber = resumeBook && resumeChapter && !libraryChapterListUnconfirmed(resumeBook.chapters)
        ? libraryChapterOrdinal(resumeBook.chapters, resumeIndex) : null;
    const resumeChapters = resumeBook ? libraryChapterRows(resumeBook.chapters).map(row => row.chapter) : [];
    const resumeCompletedCount = completedChapterCount(resumeChapters, resumeProgress);
    const resumeChapterRecords = resumeProgress?.chapters;
    const resumeCompletedCountIncomplete = Boolean(resumeBook && (libraryChapterListUnconfirmed(resumeBook.chapters)
        || (resumeChapterRecords && resumeChapters.some(chapter => chapter.status === 'published'
            && Object.prototype.hasOwnProperty.call(resumeChapterRecords, chapter.id)
            && knownChapterProgress(resumeChapterRecords[chapter.id]?.progress) === null))));
    const resumeCompletedCountLabel = resumeCompletedCountIncomplete && resumeCompletedCount === 0
        ? 'Finished chapter count unavailable'
        : `${resumeCompletedCountIncomplete ? 'At least ' : ''}${resumeCompletedCount.toLocaleString()} ${resumeCompletedCount === 1 ? 'chapter' : 'chapters'} finished`;
    const resumeChapterTitle = knownLibraryTitle(resumeChapter?.title);
    const resumeChapterRecord = resumeChapter ? resumeProgress?.chapters?.[resumeChapter.id.trim()] : undefined;
    const rawResumeChapterProgress = resumeChapterRecord?.progress;
    const resumeChapterProgress = knownChapterProgress(rawResumeChapterProgress);
    const savedResumeId = typeof resumeProgress?.lastReadChapterId === 'string' ? resumeProgress.lastReadChapterId.trim() : '';
    const legacyResumeChapter = resumeBook?.chapters[resumeProgress?.lastReadChapterIndex ?? -1];
    const legacyResumeId = legacyResumeChapter && hasLibraryChapterId(legacyResumeChapter) ? legacyResumeChapter.id.trim() : '';
    const resumeAtSavedChapter = Boolean(resumeChapter && ((savedResumeId || legacyResumeId)
        ? resumeChapter.id.trim() === (savedResumeId || legacyResumeId)
        : resumeProgress?.lastReadChapterIndex === resumeIndex));
    const shelfBooks = reviewedBooks ?? (resumeBook ? filteredBooks.filter(book => book.id !== resumeBook.id) : filteredBooks);
    const shelfResultsHeading = React.useRef<HTMLHeadingElement>(null);
    const resumeHeading = React.useRef<HTMLHeadingElement>(null);
    const reviewSelectionTrigger = React.useRef<HTMLButtonElement | null>(null);
    React.useLayoutEffect(() => {
        const trigger = reviewSelectionTrigger.current;
        if (!trigger) return;
        reviewSelectionTrigger.current = null;
        // When returning, keep focus on the switch if it still exists.
        if (!reviewingSelection && trigger.isConnected) return;
        const active = document.activeElement;
        if (active !== trigger && (trigger.isConnected || active !== document.body)) return;
        const heading = shelfResultsHeading.current ?? resumeHeading.current ?? filteredProgressRegion.current;
        if (!heading) return;
        heading.focus({ preventScroll: true });
        const bounds = heading.getBoundingClientRect();
        if (bounds.top < 90 || bounds.bottom > window.innerHeight - 68) {
            heading.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [reviewingSelection]);
    React.useLayoutEffect(() => {
        const previousIndex = pendingSelectionFocus.current;
        if (previousIndex === null) return;
        pendingSelectionFocus.current = null;
        if (document.activeElement !== document.body) return;
        const remaining = reviewingSelection
            ? libraryBookListRef.current?.querySelectorAll<HTMLInputElement>('.ww-library-book-select input')
            : undefined;
        const target = (remaining?.length ? remaining[Math.min(previousIndex, remaining.length - 1)] : null)
            ?? shelfResultsHeading.current ?? bookSearchInputRef.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [reviewingSelection, selectedBooks]);
    const pendingShelfRecoveryFocus = React.useRef<{ shelfId: string; query: string; view?: LibraryView } | null>(null);
    React.useLayoutEffect(() => {
        const request = pendingShelfRecoveryFocus.current;
        if (!request) return;
        pendingShelfRecoveryFocus.current = null;
        if (activeView === (request.view ?? 'all') && activeShelf.id === request.shelfId && query === request.query && document.activeElement === document.body) {
            const heading = shelfResultsHeading.current ?? resumeHeading.current;
            if (!heading) return;
            heading.focus({ preventScroll: true });
            const bounds = heading.getBoundingClientRect();
            if (bounds.top < 90 || bounds.bottom > window.innerHeight - 68) {
                heading.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        }
    }, [activeView, activeShelf.id, query]);
    const renderedShelfBooks = reviewingSelection ? shelfBooks : shelfBooks.slice(0, visibleBookCount);
    const searchResultsAvailable = activeView === 'all' || (!isProgressLoading && !loadError);
    const hasAvailableSearchMatch = hasSearchQuery && searchResultsAvailable && shelfBooks.some(book => !isUnavailableSavedDraft(book, user.id));
    const pendingSearchMatch = React.useRef<{ id: string; query: string; shelfId: string; view: LibraryView } | null>(null);
    React.useLayoutEffect(() => {
        const pending = pendingSearchMatch.current;
        if (!pending) return;
        pendingSearchMatch.current = null;
        if (pending.query !== query || pending.shelfId !== activeShelf.id || pending.view !== activeView
            || document.activeElement !== bookSearchInputRef.current) return;
        const match = libraryBookListRef.current?.querySelector<HTMLAnchorElement>(
            `a.ww-library-book-title[data-library-story="${CSS.escape(pending.id)}"]`);
        match?.focus({ preventScroll: true });
        match?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [query, activeShelf.id, activeView, visibleBookCount]);
    const hasUnavailableSearchMatch = hasSearchQuery && searchResultsAvailable && renderedShelfBooks.some(book => isUnavailableSavedDraft(book, user.id));
    const canJumpToEmptySearch = hasSearchQuery && searchResultsAvailable && shelfBooks.length === 0;
    const canJumpToProgressRecovery = hasSearchQuery && activeView !== 'all' && !isProgressLoading && Boolean(loadError);
    const searchKeyboardHint = canJumpToProgressRecovery ? 'Press Enter in search to go to the reading progress recovery options.'
        : hasAvailableSearchMatch ? 'Press Enter or Down Arrow to focus the first available matching story.'
        : hasUnavailableSearchMatch ? 'Press Enter or Down Arrow to go to the first matching saved story. It is currently unavailable to read.'
        : canJumpToEmptySearch ? 'Press Enter in search to go to the results message.' : '';
    const rememberShelfStory = (event: React.MouseEvent<HTMLDivElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-library-story], a[data-library-open-story]') : null;
        const bookId = link?.dataset.libraryStory ?? link?.dataset.libraryOpenStory;
        if (!link || !bookId) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftLibraryReturn: entryId
            ? { entryId, userId: user.id, bookId, chapterId: link.dataset.libraryChapter, resumeAction: link.dataset.libraryResumeAction, shelfId: activeShelf.id, view: activeView, query, keyboard: event.detail === 0 && document.activeElement === link,
                shelfToolsOpen: shelfToolsRef.current?.open === true,
                ...(isOrganizing ? { organization: {
                    selectedIds: [...selectedBooks], review: reviewingSelection, toolsOpen: shelfToolsRef.current?.open === true,
                    targetShelf: bulkShelf && hasKnownShelfVisibility(bulkShelf.visibility) ? { id: bulkShelf.id, visibility: bulkShelf.visibility } : undefined,
                } } : {}) } : null });
    };
    useEffect(() => {
        if (isProgressLoading || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const destination = state.wordWeftLibraryReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.userId !== user.id ||
            destination.shelfId !== activeShelf.id || destination.view !== activeView || destination.query !== query ||
            typeof destination.bookId !== 'string') return;
        const bookSelector = `a[data-library-story="${CSS.escape(destination.bookId)}"]`;
        const chapterLink = typeof destination.chapterId === 'string'
            ? libraryBookListRef.current?.querySelector<HTMLAnchorElement>(`${bookSelector}[data-library-chapter="${CSS.escape(destination.chapterId)}"]`)
            : null;
        const exactResumeAction = resumeBook?.id === destination.bookId
            ? destination.resumeAction === 'details' ? resumeDetailsLink.current
                : destination.resumeAction === 'continue' ? resumeLink.current : null
            : null;
        const target = exactResumeAction ?? chapterLink ?? libraryBookListRef.current?.querySelector<HTMLAnchorElement>(`${bookSelector}:not([data-library-chapter])`)
            ?? (resumeBook?.id === destination.bookId ? resumeLink.current : null)
            ?? libraryBookListRef.current?.querySelector<HTMLElement>(`[data-library-unavailable-title="${CSS.escape(destination.bookId)}"]`);
        if (!target) {
            // The saved sort can put the visited story past the previously rendered batch.
            const position = shelfBooks.findIndex(book => book.id === destination.bookId);
            if (!reviewingSelection && position >= visibleBookCount) {
                const limit = Math.min(shelfBooks.length, Math.ceil((position + 1) / LIBRARY_BATCH_SIZE) * LIBRARY_BATCH_SIZE);
                setVisibleBookCount(count => Math.max(count, limit));
                return;
            }
            if (activeView !== 'reading' || loadError || reviewingSelection) return;
            const destinationView = booksByView.finished.some(book => book.id === destination.bookId) ? 'finished'
                : booksByView.caughtup.some(book => book.id === destination.bookId) ? 'caughtup' : null;
            if (!destinationView) return;
            const statusFilter = statusTabs.current?.querySelector<HTMLButtonElement>(`[data-library-status-view="${destinationView}"]`);
            if (!statusFilter) return;
            const frame = requestAnimationFrame(() => {
                updateHistoryState({ wordWeftLibraryReturn: null });
                if (!statusFilter.isConnected || document.activeElement !== document.body) return;
                setReturnedReadingStatus({ userId: user.id, shelfId: activeShelf.id, query, bookId: destination.bookId, destination: destinationView });
                if (destination.keyboard === false) return;
                statusFilter.focus({ preventScroll: true });
                statusFilter.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            });
            return () => cancelAnimationFrame(frame);
        }
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftLibraryReturn: null });
            if (!target.isConnected || document.activeElement !== document.body) return;
            if (destination.keyboard !== false) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            const mobile = window.matchMedia('(max-width: 767px)').matches;
            const bottom = window.innerHeight - (mobile ? 68 : 12);
            const title = (target === resumeLink.current || target === resumeDetailsLink.current) ? target.closest('.ww-library-resume-v2')?.querySelector('h2') : null;
            if (title) {
                // When a story moves to Continue reading, keep its name and action together.
                const heading = title.getBoundingClientRect();
                const start = Math.min(heading.top, bounds.top);
                const end = Math.max(heading.bottom, bounds.bottom);
                if (end - start <= bottom - 96) {
                    const shift = start < 96 ? start - 96 : end > bottom ? end - bottom : 0;
                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                    return;
                }
            }
            if (bounds.top < 96 || bounds.bottom > bottom) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [renderedShelfBooks, shelfBooks, visibleBookCount, reviewingSelection, activeShelf.id, activeView, query, user.id, isProgressLoading, resumeBook?.id, booksByView, loadError]);

    const returnedStory = activeView === 'reading' && returnedReadingStatus?.userId === user.id
        && returnedReadingStatus.shelfId === activeShelf.id && returnedReadingStatus.query === query
        ? booksByView[returnedReadingStatus.destination].find(book => book.id === returnedReadingStatus.bookId) : undefined;

    const unconfirmedUpdateBooks = useMemo(() => {
        const confirmedStoryIds = new Set(booksByView.updates.map(book => book.id));
        return activeShelf.books.filter(book => {
            const progress = allProgress[book.id];
            if (confirmedStoryIds.has(book.id) || isUnavailableSavedDraft(book, user.id) || !progress || !hasStartedReleasedChapter(book, progress)) return false;
            if (libraryChapterListUnconfirmed(book.chapters)) return true;
            const compareRelease = compareLibraryReleasesAfter(progress.lastReadTimestamp);
            return book.chapters.some(chapter => {
                if (chapter.status !== 'published' || !hasLibraryChapterId(chapter)) return false;
                const saved = progress.chapters?.[chapter.id];
                const chapterProgress = knownChapterProgress(saved?.progress);
                if (chapterProgress !== null && chapterProgress > 0) return false;
                const releaseTiming = compareRelease(chapter.publishedAt);
                return releaseTiming === 'unknown' || (releaseTiming === 'newer' && !!saved && chapterProgress === null);
            });
        });
    }, [activeShelf, allProgress, booksByView.updates, user.id]);
    const searchMatchesUnconfirmedUpdates = activeView === 'updates' && filteredBooks.length === 0
        && !!matchingShelfIds && unconfirmedUpdateBooks.some(book => matchingShelfIds.has(book.id));
    const unconfirmedUpdateSearchTitle = 'New chapters couldn’t be confirmed for this search.';
    const shelfStatusEmptyState = activeShelf.books.length > 0
        ? activeView === 'updates'
            ? unconfirmedUpdateBooks.length > 0
                ? { title: 'New chapters couldn’t be confirmed.', detail: 'Some release or reading information is missing. Open a story to check its latest chapter list.' }
                : { title: 'No new chapters on this shelf.', detail: 'When a story here releases a new chapter after your last visit, it will show up here.' }
            : activeView === 'caughtup'
                ? { title: 'No stories caught up on this shelf.', detail: 'Once you’ve read every released chapter, stories not marked complete appear here, including stories on hiatus. Completed stories go under Finished.' }
                : activeView === 'finished'
                    ? { title: 'No finished stories on this shelf yet.', detail: 'A completed story appears here after you finish its released chapters. Your other saved stories are still on this shelf.' }
                    : activeView === 'saved'
                        ? { title: 'Nothing saved for later on this shelf.', detail: 'Switch to All stories to see what else is on this shelf.' }
                        : null
        : null;
    const canChooseForEmptyShelf = !isOrganizing && !bulkBusy && activeShelf.books.length === 0 && allBooks.length > 0
        && hasKnownShelfVisibility(activeShelf.visibility) && customShelves.some(shelf => shelf.id === activeShelf.id);
    const chooseForEmptyShelf = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!canChooseForEmptyShelf) return;
        if (event.detail === 0 && document.activeElement === event.currentTarget) pendingShelfRecoveryFocus.current = { shelfId: 'all', query };
        setBulkShelfId(activeShelf.id);
        setActiveShelfId('all');
        chooseView('all');
        setIsOrganizing(true);
        setSelectedBooks(new Set());
        setShowSelectedOnly(false);
        if (shelfToolsRef.current) shelfToolsRef.current.open = true;
    };
    const visibleBookIds = new Set(renderedShelfBooks.map(book => book.id));
    const searchUnavailableForHiddenStories = allSavedStoriesHidden || selectedShelfStoriesHidden;
    const searchSkipsHiddenStories = hasSearchQuery && shelfHasHiddenStories(activeShelf);
    const hiddenStoryRecoveryVisible = (searchUnavailableForHiddenStories || searchSkipsHiddenStories) && shelfBooks.length === 0 && !resumeBook && !reviewingSelection
        && (activeView === 'all' || (!isProgressLoading && !loadError))
        && (!hasSearchQuery || (!searchMatchesOtherStatuses && !searchMatchesAllShelves));
    const readingPreferencesRecovery = <a href="/edit-profile?section=preferences"
        className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Review reading preferences</a>;
    const hiddenSearchTitle = 'Search can’t include hidden stories.';
    const hiddenSearchDetail = allSavedStoriesHidden
        ? 'Your reading preferences hide your saved stories. Search only checks visible stories.'
        : 'Your reading preferences hide the stories in this shelf. Search only checks visible stories.';
    const matchingBookIds = new Set(shelfBooks.map(book => book.id));
    const hiddenSelectedCount = [...selectedBooks].filter(id => !visibleBookIds.has(id)).length;
    const laterSelectedCount = [...selectedBooks].filter(id => matchingBookIds.has(id) && !visibleBookIds.has(id)).length;
    const outsideSelectedCount = hiddenSelectedCount - laterSelectedCount;

    const pendingStory = libraryAction ? allBooks.find(book => book.id === libraryAction.bookId) : undefined;
    const pendingStoryTitle = pendingStory ? libraryStoryTitle(pendingStory.title) : undefined;
    const pendingStoryAuthor = knownLibraryTitle(pendingStory?.author?.name);
    const sameNamedStories = pendingStory ? allBooks.filter(book => book.id !== pendingStory.id
        && libraryStoryTitle(book.title) === pendingStoryTitle && knownLibraryTitle(book.author?.name) === pendingStoryAuthor) : [];
    const knownPublishedOpening = (book: LibraryBook) =>
        book.publicationStatus === 'published' && !libraryChapterListUnconfirmed(book.chapters)
            ? knownLibraryTitle(libraryChapterRows(book.chapters).find(row => row.chapter.status === 'published')?.chapter.title) : '';
    const pendingOpening = pendingStory && sameNamedStories.length ? knownPublishedOpening(pendingStory) : '';
    const distinguishByOpening = pendingOpening && sameNamedStories.every(book => {
        const opening = knownPublishedOpening(book);
        return opening && normalizeLibrarySearch(opening) !== normalizeLibrarySearch(pendingOpening);
    });
    const pendingStoryLabel = pendingStoryTitle ? <>“<bdi dir="auto">{pendingStoryTitle}</bdi>”{pendingStoryAuthor && <> by <bdi dir="auto">{pendingStoryAuthor}</bdi></>}{distinguishByOpening && <> (opens with “<bdi dir="auto">{pendingOpening}</bdi>”)</>}</> : null;
    const restartedBook = restartedBookId ? allBooks.find(book => book.id === restartedBookId) : undefined;
    const restartChapterIndex = restartedBook ? libraryResumeChapterIndex(restartedBook.chapters) : null;
    const restartOpeningUnconfirmed = !!restartedBook && libraryChapterListUnconfirmed(restartedBook.chapters);
    const restartChapterTitle = restartChapterIndex === null ? '' : knownLibraryTitle(restartedBook?.chapters[restartChapterIndex]?.title);

    const resumeNewChapterCount = resumeBook ? countNewReleasedChapters(resumeBook.chapters, resumeProgress) : 0;
    const resumeCard = resumeBook ? <section className="ww-library-resume-v2" aria-label="Continue reading"><span className="contents" aria-hidden="true"><ResilientImage src={resumeBook.coverUrl} alt="" fallbackLabel={libraryStoryTitle(resumeBook.title)} variant="cover" className="ww-library-resume-cover" /></span><div className="ww-library-resume-copy"><span className="ww-page-eyebrow">Pick up where you left off</span><h2 id="library-resume-story-title" ref={resumeHeading} tabIndex={-1} dir="auto">{libraryStoryTitle(resumeBook.title)}</h2><p className="[overflow-wrap:anywhere]"><bdi dir="auto">{libraryAuthorLabel(resumeBook.author?.name)}</bdi>{resumeChapter && <> · {resumeChapterNumber !== null ? `Chapter ${resumeChapterNumber.toLocaleString()}` : <span>Chapter number unavailable</span>}{resumeChapterTitle && <><br /><bdi id="library-resume-chapter-title" dir="auto">{resumeChapterTitle}</bdi></>}</>}</p>{resumeReadDate ? <p className="text-sm text-text-body dark:text-dark-text-body">Last read <time dateTime={resumeDateOnly ? resumeReadDate.toISOString().slice(0, 10) : resumeReadDate.toISOString()}>{resumeReadDate.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", ...(resumeDateOnly ? { timeZone: "UTC" } : {}) })}</time></p> : resumeMonthLabel && resumeReadMonth ? <p className="text-sm text-text-body dark:text-dark-text-body">Last read in <time dateTime={resumeReadMonth}>{resumeMonthLabel}</time> · Day unavailable</p> : hasReportedReadDate ? <p className="text-sm text-text-body dark:text-dark-text-body">Last read date unavailable</p> : null}<div className="ww-saved-reading-progress"><div><span>Your reading progress</span><strong>{resumeOverall === null ? 'Overall progress unavailable' : libraryProgressLabel(resumeOverall)}</strong></div>{resumeOverall !== null && <div className="ww-reading-progress-track" role="progressbar" aria-label="Overall reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={resumeOverall} aria-valuetext={libraryProgressLabel(resumeOverall)}><span style={{ width: `${resumeOverall}%` }} /></div>}<p>{resumeCompletedCountLabel}{resumeChapter ? resumeChapterProgress === null && (rawResumeChapterProgress !== undefined || resumeAtSavedChapter) ? ' · Chapter progress unavailable' : resumeChapterProgress !== null && resumeChapterProgress > 0 ? ` · ${libraryProgressLabel(resumeChapterProgress).toLowerCase()} through your current chapter` : hasSavedOffset(resumeChapterRecord) ? ' · Saved place in this chapter' : ' · Your next chapter' : ''}{resumeProgress?.syncError ? ' · Your reading place hasn’t synced yet.' : resumeProgress?.pendingSync ? ' · Syncing your reading place…' : ''}</p></div>{resumeNewChapterCount > 0 && <p className="ww-library-update-badge">{newReleasedChaptersLabel(resumeNewChapterCount, libraryChapterListUnconfirmed(resumeBook.chapters))}</p>}<div className="ww-library-resume-actions" onClickCapture={rememberShelfStory}><a ref={resumeLink} data-library-resume-action="continue" data-library-story={resumeBook.id} aria-describedby={resumeChapterTitle ? "library-resume-story-title library-resume-chapter-title" : "library-resume-story-title"} className="ww-library-resume-open" href={libraryStoryHref(resumeBook, resumeProgress)} onClick={event => openLibraryStory(event, () => openBook(resumeBook))}>Continue{resumeChapterNumber !== null ? ` chapter ${resumeChapterNumber.toLocaleString()}` : ' reading'}<BookOpenIcon className="w-4 h-4" /></a><a ref={resumeDetailsLink} data-library-resume-action="details" data-library-story={resumeBook.id} href={`/book/${encodeURIComponent(resumeBook.id.trim())}`}>Story details</a><button type="button" className="ww-library-resume-secondary" aria-label={`Restart ${libraryStoryTitle(resumeBook.title)}`} title="Restart reading progress" onClick={() => openLibraryAction('restart', resumeBook.id)}>Restart</button><button type="button" className="ww-library-resume-secondary" aria-label={`Remove ${libraryStoryTitle(resumeBook.title)} from library`} title="Remove story from library" onClick={() => openLibraryAction('remove', resumeBook.id)}>Remove</button></div></div></section> : null;

    return (
        <div className="ww-reading-library-page ww-library-v2">
            <div className="ww-library-page-content">
                <header className="ww-library-heading-v2"><div><span className="ww-page-eyebrow">Your reading space</span><h1 ref={libraryHeading} tabIndex={-1}>Your library</h1><p>{allSavedStoriesHidden ? 'Your saved stories are still here, but hidden by your reading preferences.'
                    : loadError ? 'Your saved stories are still here, even though we couldn’t check your reading place.'
                    : isProgressLoading && allBooks.length ? 'Your saved stories are here while we check your reading place.'
                        : resumeBook ? 'Your next chapter is right where you left it.'
                            : allBooks.length ? 'Find a saved story to start reading.'
                                : 'Save a story to start building your library.'}</p></div><a href="/category"><BookOpenIcon className="w-4 h-4" />Discover stories</a></header>
                {!isProgressLoading && resumeCard}
                {loadError && <div role="alert" className="ww-library-error"><span id="library-progress-error">{loadError}</span><button aria-describedby="library-progress-error" ref={progressRetryButton} type="button" onClick={event => retryLibraryProgress(event, false)}>Retry</button></div>}
                {actionError && <div role="alert" className="ww-library-error"><span id="library-action-error">{actionError}</span>{privacyToCheck?.userId === user.id && <button type="button" aria-describedby="library-action-error" aria-disabled={checkingPrivacy || bulkBusy || undefined} aria-busy={checkingPrivacy || undefined} onClick={event => void verifyShelfVisibility(event.currentTarget)}>{checkingPrivacy ? 'Checking visibility…' : 'Check shelf visibility'}</button>}<button type="button" disabled={checkingPrivacy} onClick={event => {
                    const origin = actionErrorOrigin.current;
                    const keyboard = event.detail === 0 && event.currentTarget === document.activeElement;
                    setActionError('');
                    setPrivacyToCheck(null);
                    if (!keyboard) return;
                    if (origin?.userId === user.id && origin.shelfId === activeShelfId && origin.trigger.isConnected && origin.trigger.getClientRects().length) {
                        origin.trigger.focus();
                    } else {
                        statusTabs.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
                    }
                }}>Dismiss</button></div>}
                {hasHiddenMatureStories && <p className="mb-3 text-sm text-text-body dark:text-dark-text-body">Some saved stories are hidden by your reading preferences. <a href="/edit-profile?section=preferences" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Review reading preferences</a></p>}
                {returnedStory && returnedReadingStatus && <p className="mb-3 text-sm text-text-body dark:text-dark-text-body" role="status">
                    <bdi dir="auto">{libraryStoryTitle(returnedStory.title)}</bdi> is now under {returnedReadingStatus.destination === 'finished' ? 'Finished' : 'Caught up'}.
                </p>}
                <nav ref={statusTabs} className="ww-library-status-tabs" aria-label="Reading status" onKeyDown={event => {
                    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
                    const index = buttons.indexOf(event.target as HTMLButtonElement);
                    if (index < 0) return;
                    const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
                        : event.key === 'ArrowRight' ? (index + direction + buttons.length) % buttons.length
                        : event.key === 'ArrowLeft' ? (index - direction + buttons.length) % buttons.length : -1;
                    if (next < 0) return;
                    event.preventDefault();
                    buttons[next].focus();
                }}>{([{ id: 'reading', label: 'Reading', count: booksByView.reading.length }, { id: 'saved', label: 'Saved', count: booksByView.saved.length }, { id: 'finished', label: 'Finished', count: booksByView.finished.length }, { id: 'caughtup', label: 'Caught up', count: booksByView.caughtup.length }, { id: 'updates', label: 'New chapters', count: booksByView.updates.length }, { id: 'all', label: 'All stories', count: booksByView.all.length }] as const).map(view => {
                    const isUpdateCountPartial = view.id === 'updates' && !loadError && !isProgressLoading && unconfirmedUpdateBooks.length > 0;
                    const countLabel = `${view.count.toLocaleString()} ${view.count === 1 ? 'story' : 'stories'}`;
                    const countDisplay = view.id === 'all' ? view.count.toLocaleString()
                        : loadError ? '–' : isProgressLoading ? '…'
                        : isUpdateCountPartial ? (view.count ? `${view.count.toLocaleString()}+` : '?') : view.count.toLocaleString();
                    const countDescription = view.id !== 'all' && loadError ? 'Story count unavailable'
                        : view.id !== 'all' && isProgressLoading ? 'Checking story count'
                        : isUpdateCountPartial ? (view.count ? `At least ${countLabel} with new chapters` : 'New chapter count couldn’t be confirmed') : countLabel;
                    return <button key={view.id} type="button" data-library-status-view={view.id} aria-pressed={activeView === view.id} aria-label={view.label} aria-describedby={`library-reading-status-count-${view.id}`} className={activeView === view.id ? 'is-active' : ''} onClick={event => {
                        if (activeView !== view.id && event.detail === 0 && document.activeElement === event.currentTarget) {
                            activatedReadingStatus.current = event.currentTarget;
                        }
                        chooseView(view.id);
                    }}>{view.label}<span id={`library-reading-status-count-${view.id}`}><span aria-hidden="true" title={isUpdateCountPartial ? countDescription : undefined}>{countDisplay}</span><span className="sr-only">{countDescription}</span></span></button>;
                })}</nav>
                <div className="ww-library-tools-v2"><div className="min-w-0 max-[760px]:col-span-full"><div className="ww-library-filter-input"><SearchIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><input type="search" dir="auto" className="[&::-webkit-search-cancel-button]:appearance-none" ref={bookSearchInputRef} value={composingQuery ?? query} maxLength={librarySearchLimit} onPaste={event => {
                    const { tooLong, normalized } = libraryQueryPaste(event, librarySearchLimit);
                    setLibrarySearchPasteWarning(tooLong);
                    if (tooLong) {
                        revealLibraryPasteWarning(event.currentTarget, bookSearchPasteNoticeRef, '.ww-library-filter-input');
                    }
                    if (normalized !== null) {
                        if (bookSearchComposing.current) setComposingQuery(normalized);
                        else applyLibrarySearch(normalized);
                    }
                }} onCompositionStart={event => { bookSearchComposing.current = true; setComposingQuery(event.currentTarget.value); }} onCompositionEnd={event => {
                    if (!bookSearchComposing.current) { event.currentTarget.value = query; return; }
                    bookSearchComposing.current = false;
                    applyLibrarySearch(event.currentTarget.value);
                    setComposingQuery(null);
                }} onChange={event => {
                    setLibrarySearchPasteWarning(false);
                    if (bookSearchComposing.current) setComposingQuery(event.currentTarget.value);
                    else if (!(event.nativeEvent as InputEvent).isComposing) applyLibrarySearch(event.currentTarget.value);
                }} onKeyDown={event => {
                    if (!reviewingSelection && (event.key === 'Enter' || event.key === 'ArrowDown') && query.trim() && composingQuery === null && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                        const first = libraryBookListRef.current?.querySelector<HTMLAnchorElement>('a[data-library-story]');
                        if (!first && hasAvailableSearchMatch) {
                            const index = shelfBooks.findIndex(book => !isUnavailableSavedDraft(book, user.id));
                            if (index >= renderedShelfBooks.length) {
                                event.preventDefault();
                                pendingSearchMatch.current = { id: shelfBooks[index].id, query, shelfId: activeShelf.id, view: activeView };
                                setVisibleBookCount(Math.min(shelfBooks.length, Math.ceil((index + 1) / LIBRARY_BATCH_SIZE) * LIBRARY_BATCH_SIZE));
                                return;
                            }
                        }
                        const unavailable = libraryBookListRef.current?.querySelector<HTMLElement>('[data-library-unavailable-title]');
                        const target = first ?? unavailable ?? (event.key === 'Enter' && (canJumpToEmptySearch || canJumpToProgressRecovery) ? shelfResultsHeading.current : null);
                        if (target) {
                            event.preventDefault();
                            target.focus({ preventScroll: true });
                            target.scrollIntoView({ block: 'center', behavior: 'instant' });
                            return;
                        }
                    }
                    if (event.key !== 'Escape' || (!query && !librarySearchPasteWarning) || composingQuery !== null || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                        || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    if (event.repeat) return;
                    if (librarySearchPasteWarning) setLibrarySearchPasteWarning(false);
                    else clearLibrarySearch();
                }} aria-describedby={[reviewingSelection && 'library-review-search-hint', librarySearchPasteWarning && 'library-search-paste-warning', hasSearchQuery && 'library-story-search-scope', searchKeyboardHint && 'library-search-keyboard-help'].filter(Boolean).join(' ') || undefined} placeholder="Search library" aria-label="Search library" />
                    {(composingQuery ?? query) && <button type="button" aria-label="Clear library search" title="Clear library search" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg hover:bg-black/5 focus-visible:outline focus-visible:outline-2 dark:hover:bg-white/10" onClick={() => {
                        clearLibrarySearch();
                        bookSearchInputRef.current?.focus();
                    }}><XMarkIcon className="h-4 w-4" aria-hidden="true" /></button>}
                </div>{reviewingSelection && <p id="library-review-search-hint" className="mt-2 text-sm">Changing the search returns to filtered stories. This keeps your selection.</p>}{librarySearchPasteWarning && <p ref={bookSearchPasteNoticeRef} id="library-search-paste-warning" role="status" className="mt-2 text-sm">Nothing was pasted. Library search supports up to {librarySearchLimit.toLocaleString()} characters.</p>}</div><label className="ww-library-shelf-select"><span className="sr-only">Shelf</span><select ref={shelfSelectorRef} dir={shelfSelectorDirection} value={activeShelf?.id ?? 'all'} onChange={event => setActiveShelfId(event.target.value)}>{navigationShelves.filter(shelf => shelf.id === activeShelfId || shelf.id === 'all' || shelfNameMatches(shelf)).map(shelf => <option key={shelf.id} dir="auto" value={shelf.id}>{shelf.name} ({shelf.books.length.toLocaleString()} {shelfHasHiddenStories(shelf) ? 'visible ' : ''}{shelf.books.length === 1 ? 'story' : 'stories'}){customShelves.some(item => item.id === shelf.id) ? ` · ${shelfVisibilityName(shelf.visibility)}` : ''}</option>)}</select></label><label className="ww-library-sort"><span className="sr-only">Sort</span><select value={sort} onChange={event => setSort(event.target.value as LibrarySort)} aria-describedby={progressSortUnavailable ? "library-progress-sort-status" : undefined}><option value="recent">Recently added</option><option value="title">Title A–Z</option><option value="progress" disabled={progressSortUnavailable}>{loadError ? "Reading progress (unavailable)" : isProgressLoading ? "Reading progress (loading…)" : "Reading progress"}</option></select></label><button type="button" className="ww-library-create-shelf" ref={createShelfTrigger} onClick={openCreateShelf}><PlusIcon className="w-4 h-4" />New shelf</button></div>

                {showUnavailableShelf && <p className="mb-3 text-sm text-text-body dark:text-dark-text-body" role="status">
                    That shelf isn’t available here. Showing all shelves instead.
                </p>}
                {hasSearchQuery && <p id="library-story-search-scope" className="mb-3 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                    Searching {activeShelf.id === 'all' ? 'all shelves' : <>the shelf <bdi dir="auto">{activeShelf.name}</bdi></>} · {searchViewLabel[activeView]} view
                </p>}
                {searchKeyboardHint && <p id="library-search-keyboard-help" className="mb-3 text-sm text-text-body dark:text-dark-text-body">{searchKeyboardHint}</p>}
                {activeShelf && customShelves.some(shelf => shelf.id === activeShelf.id) && <p role="status" className="mb-3 text-sm font-medium [overflow-wrap:anywhere]">Viewing: <bdi>{activeShelf.name}</bdi> · {hasKnownShelfVisibility(activeShelf.visibility) ? `${shelfVisibilityName(activeShelf.visibility)} shelf` : 'Visibility unavailable'}</p>}
                {hasUnknownSortedProgress && <p className="mb-3 text-sm text-text-body dark:text-dark-text-body">Stories with unknown overall progress are listed last.</p>}
                {progressSortUnavailable && <p id="library-progress-sort-status" className="mb-3 text-sm [overflow-wrap:anywhere] max-[185px]:text-xs text-text-body dark:text-dark-text-body">
                    {isProgressLoading
                        ? sort === 'progress' ? 'Showing Recently added while we load reading progress.' : 'Sorting by reading progress will be available when it loads.'
                        : sort === 'progress' ? 'Reading progress is unavailable. Showing Recently added until progress loads.' : 'Sorting by reading progress is currently unavailable.'}
                </p>}
                {shelfSearchAvailable && <>
                    <div className="flex flex-wrap items-end gap-2">
                        <label className="ww-library-shelf-search min-w-0 max-[420px]:flex-1">Find a shelf<input ref={shelfSearchRef} type="search" dir="auto" value={shelfQueryDraft ?? shelfQuery}
                            maxLength={shelfSearchLimit} aria-describedby={[shelfPasteTooLong && "library-shelf-search-limit", shelfQueryDraft !== null ? "library-shelf-composing" : shelfMatchCount > 0 && "library-shelf-search-shortcut"].filter(Boolean).join(" ") || undefined}
                            onKeyDown={event => {
                                if (shelfQueryComposing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                                    || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                if (event.key === 'Escape' && (shelfPasteTooLong || shelfQuery)) {
                                    event.preventDefault();
                                    if (event.repeat) return;
                                    if (shelfPasteTooLong) setShelfPasteTooLong(false);
                                    else resetShelfSearch();
                                    return;
                                }
                                if (event.key === 'Enter' && !event.repeat && hasNoShelfMatches) {
                                    event.preventDefault();
                                    shelfNoMatchRef.current?.focus({ preventScroll: true });
                                    shelfNoMatchRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                                    return;
                                }
                                if ((event.key !== 'Enter' && event.key !== 'ArrowDown') || !shelfMatchCount) return;
                                event.preventDefault();
                                shelfSelectorRef.current?.focus({ preventScroll: true });
                                shelfSelectorRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                            }}
                            onPaste={event => {
                                const { tooLong, normalized } = libraryQueryPaste(event, shelfSearchLimit);
                                setShelfPasteTooLong(tooLong);
                                if (tooLong) revealLibraryPasteWarning(event.currentTarget, shelfSearchPasteNoticeRef, '.ww-library-shelf-search');
                                if (normalized !== null) {
                                    if (shelfQueryComposing.current) setShelfQueryDraft(normalized);
                                    else setShelfQuery(normalized);
                                }
                            }}
                            onCompositionStart={event => { shelfQueryComposing.current = true; setShelfQueryDraft(event.currentTarget.value); }}
                            onCompositionEnd={event => {
                                if (!shelfQueryComposing.current) { event.currentTarget.value = shelfQuery; return; }
                                shelfQueryComposing.current = false;
                                setShelfQueryDraft(null);
                                setShelfQuery(event.currentTarget.value);
                            }}
                            onChange={event => {
                                setShelfPasteTooLong(false);
                                if (shelfQueryComposing.current) setShelfQueryDraft(event.currentTarget.value);
                                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = shelfQuery;
                                else setShelfQuery(event.currentTarget.value);
                            }}
                            placeholder="Search shelf names" className="[&::-webkit-search-cancel-button]:hidden" /></label>
                        {(shelfQueryDraft ?? shelfQuery) && <button type="button" aria-label="Clear shelf search" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-xs font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => { resetShelfSearch(); shelfSearchRef.current?.focus(); }}>Clear</button>}
                    </div>
                    {shelfPasteTooLong && <p ref={shelfSearchPasteNoticeRef} id="library-shelf-search-limit" role="status">Nothing was pasted. Shelf search supports up to {shelfSearchLimit.toLocaleString()} characters.</p>}
                    {normalizedShelfQuery && shelfQueryDraft === null && shelfMatchCount > 0 && <p role="status" className="mb-2 text-sm text-text-body dark:text-dark-text-body">{shelfMatchCount.toLocaleString()} matching {shelfMatchCount === 1 ? 'shelf' : 'shelves'}. Your current shelf hasn’t changed. <span id="library-shelf-search-shortcut">Press Enter to move to the shelf picker.</span></p>}
                    {shelfQueryDraft !== null && <p id="library-shelf-composing" role="status" className="mb-2 text-sm">Finish typing to find shelves.</p>}
                    {shelfQueryDraft === null && hasNoShelfMatches && <div className="ww-library-shelf-no-match">
                        <p ref={shelfNoMatchRef} tabIndex={-1} role="status" className="[overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">No shelves match <bdi dir="auto">“{shelfQuery.trim()}”</bdi>. Your current shelf hasn’t changed.</p>
                        <button type="button" className="min-h-11 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            const search = shelfSearchRef.current;
                            search?.focus();
                            search?.select();
                        }}>Edit shelf search</button>
                    </div>}
                </>}
                <details ref={shelfToolsRef} open={returnedShelfToolsOpen || returnedOrganization?.toolsOpen || undefined} className="ww-library-section-tools group/shelf-tools" onKeyDown={event => {
                    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                    event.preventDefault();
                    event.currentTarget.open = false;
                    const summary = event.currentTarget.querySelector('summary');
                    if (!summary) return;
                    summary.focus({ preventScroll: true });
                    const bounds = summary.getBoundingClientRect();
                    const mobile = window.matchMedia('(max-width: 767px)').matches;
                    if (bounds.top < (mobile ? 76 : 96) || bounds.bottom > window.innerHeight - (mobile ? 68 : 12)) {
                        summary.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }
                }}><summary>Shelf tools{isOrganizing && <span className="ml-2 font-semibold group-open/shelf-tools:hidden">{" · "}{selectedBooks.size ? `${selectedBooks.size.toLocaleString()} selected` : 'Organizing'}</span>}</summary>
                {customShelves.some(shelf => shelf.id === activeShelfId) && <div className="ww-library-visibility"><p>{activeShelf.visibility === 'PUBLIC' ? 'Public shelf · Visible on your public profile.' : activeShelf.visibility === 'PRIVATE' ? 'Private shelf · Visible only to you.' : 'Shelf visibility unavailable. Check it before adding stories or changing visibility.'}</p>{!hasKnownShelfVisibility(activeShelf.visibility) && <><button type="button" data-inline-visibility-check aria-describedby={showShelfVisibilityRetryNote ? 'library-shelf-visibility-retry-note' : undefined} className="min-h-11 underline underline-offset-2 focus-visible:outline focus-visible:outline-2" aria-disabled={checkingPrivacy || bulkBusy || undefined} aria-busy={checkingPrivacy || undefined} onClick={event => void verifyShelfVisibility(event.currentTarget, { shelfId: activeShelf.id, userId: user.id })}>{checkingPrivacy ? 'Checking visibility…' : 'Check shelf visibility'}</button>{showShelfVisibilityRetryNote && <p id="library-shelf-visibility-retry-note" className="mt-2 text-sm font-semibold text-danger dark:text-red-300">Couldn’t check this shelf. Try again before adding stories.</p>}</>}{hasKnownShelfVisibility(activeShelf.visibility) && <button type="button" aria-disabled={bulkBusy || undefined} aria-busy={bulkAction?.shelfId === activeShelf.id && (bulkAction.kind === 'PUBLIC' || bulkAction.kind === 'PRIVATE') || undefined} className="aria-disabled:opacity-60 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                    if (bulkBusy) return;
                    if (activeShelf.visibility === 'PUBLIC') void changeShelfVisibility(activeShelf.id, 'PRIVATE', event.currentTarget);
                    else { setPublicShelfError(''); setPendingPublicShelfId(activeShelf.id); }
                }}>{bulkAction?.shelfId === activeShelf.id && bulkAction.kind === 'PRIVATE' ? 'Making private…' : bulkAction?.shelfId === activeShelf.id && bulkAction.kind === 'PUBLIC' ? 'Making public…' : activeShelf.visibility === 'PUBLIC' ? 'Make private' : 'Share on public profile'}</button>}</div>}
                {customShelves.some(shelf => shelf.id === activeShelfId) && <button type="button"
                    className="min-h-11 rounded-sm px-2 font-semibold text-danger underline underline-offset-4 focus-visible:outline focus-visible:outline-2 dark:text-red-300"
                    disabled={bulkBusy || checkingPrivacy}
                    onClick={() => {
                        setShelfDeleteError('');
                        setShelfToDelete({ id: activeShelf.id, name: activeShelf.name, userId: user.id });
                    }}>Delete this shelf</button>}
                <div className="ww-library-organize"><button ref={organizeToggle} type="button" disabled={bulkBusy} aria-pressed={isOrganizing} onClick={() => { setIsOrganizing(value => !value); setSelectedBooks(new Set()); setShowSelectedOnly(false); }}>{isOrganizing ? 'Done organizing' : 'Organize stories'}</button>{isOrganizing && <><span role="status">{selectedBooks.size.toLocaleString()} selected{outsideSelectedCount > 0 ? ` · ${outsideSelectedCount.toLocaleString()} outside this view` : ''}{laterSelectedCount > 0 ? ` · ${laterSelectedCount.toLocaleString()} farther down this list` : ''} · {selectionLimitReached ? 'Limit reached. Deselect a story to add another.' : `Up to ${LIBRARY_SELECTION_LIMIT.toLocaleString()}`}</span>{(hiddenSelectedCount > 0 || reviewingSelection) && <button type="button" aria-pressed={reviewingSelection} className="min-h-11" onClick={event => {
                    reviewSelectionTrigger.current = event.detail === 0 && document.activeElement === event.currentTarget
                        ? event.currentTarget : null;
                    setShowSelectedOnly(value => !value);
                }}>{reviewingSelection ? 'Return to filtered stories' : 'Review selected stories'}</button>}{selectedBooks.size > 0 && <button type="button" className="min-h-11" disabled={bulkBusy} onClick={event => {
                    setSelectedBooks(new Set());
                    setShowSelectedOnly(false);
                    if (event.detail === 0) organizeToggle.current?.focus();
                }}>Clear selection</button>}<label>Shelf<select value={bulkShelfId} aria-describedby={bulkAddNeedsKnownVisibility ? "library-bulk-visibility-unavailable" : undefined} disabled={bulkBusy} onChange={event => setBulkShelfId(event.target.value)}><option value="">Choose a shelf</option>{customShelves.map(shelf => <option key={shelf.id} dir="auto" value={shelf.id}>{shelf.name} · {shelfVisibilityName(shelf.visibility)}</option>)}</select></label>{bulkShelf && <p id="library-bulk-visibility-unavailable" role="status" className="w-full text-sm font-medium [overflow-wrap:anywhere]">{bulkShelfVisibilityKnown ? `${shelfVisibilityName(bulkShelf.visibility)} shelf` : 'Visibility unavailable'} · <bdi dir="auto">{bulkShelf.name}</bdi>{bulkAddNeedsKnownVisibility && <span className="block">Choose a shelf with known visibility to add stories.</span>}</p>}<button type="button" disabled={!addableSelected.length || !bulkShelfId || !bulkShelfVisibilityKnown} aria-disabled={bulkBusy || undefined} aria-describedby={[bulkShelfVisibilityKnown && addableSelected.length && removableSelected.length && "library-shelf-membership-split", blockedUnconfirmedPublicCount > 0 && "library-unconfirmed-public-selection"].filter(Boolean).join(" ") || undefined} aria-busy={bulkAction?.kind === 'ADD' || undefined} className="aria-disabled:opacity-60 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={addSelectionToShelf}>{bulkAction?.kind === 'ADD' ? 'Adding to shelf…' : bulkShelfVisibilityKnown && addableSelected.length > 0 ? `Add ${addableSelected.length.toLocaleString()} ${addableSelected.length === 1 ? 'story' : 'stories'} to shelf` : 'Add to shelf'}</button><button type="button" disabled={!removableSelected.length || !bulkShelfId} aria-disabled={bulkBusy || undefined} aria-busy={bulkAction?.kind === "REMOVE" || undefined} aria-describedby={bulkShelfVisibilityKnown && addableSelected.length && removableSelected.length ? "library-shelf-membership-split" : undefined} className="aria-disabled:opacity-60 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={removeSelectionFromShelf}>{bulkAction?.kind === 'REMOVE' ? 'Removing from shelf…' : bulkShelf && removableSelected.length > 0 ? `Remove ${removableSelected.length.toLocaleString()} ${removableSelected.length === 1 ? 'story' : 'stories'} from shelf` : 'Remove from shelf'}</button>{bulkShelfVisibilityKnown && addableSelected.length > 0 && removableSelected.length > 0 && <p id="library-shelf-membership-split" role="status" className="w-full text-sm">{addableSelected.length.toLocaleString()} selected {addableSelected.length === 1 ? 'story can' : 'stories can'} be added. {removableSelected.length.toLocaleString()} selected {removableSelected.length === 1 ? 'story is' : 'stories are'} already on this shelf.</p>}{blockedPublicDraftCount > 0 && <p role="status" className="w-full text-sm">{blockedPublicDraftCount.toLocaleString()} selected {blockedPublicDraftCount === 1 ? 'draft can’t' : 'drafts can’t'} be added to a public shelf. Choose a private shelf to keep {blockedPublicDraftCount === 1 ? 'it' : 'them'}.</p>}{blockedUnconfirmedPublicCount > 0 && <p id="library-unconfirmed-public-selection" role="status" className="w-full text-sm">{blockedUnconfirmedPublicCount.toLocaleString()} selected {blockedUnconfirmedPublicCount === 1 ? 'story isn’t' : 'stories aren’t'} included because publication status couldn’t be confirmed. You can still add {blockedUnconfirmedPublicCount === 1 ? 'it' : 'them'} to a private shelf.</p>}{bulkShelfId && selectedBooks.size > 0 && selectedNotOnShelf.length === 0 && <p className="w-full text-sm">All selected stories are already on this shelf.</p>}{bulkShelfId && selectedBooks.size > 0 && removableSelected.length === 0 && <p className="w-full text-sm">None of the selected stories is on this shelf.</p>}</>}</div>
                </details>
                {actionStatus && <div className="ww-library-action-status"><p ref={actionStatusRef} role="status" tabIndex={-1} className="[overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{createdShelf && actionStatus === 'Shelf created. Saved online.' ? <>“<bdi dir="auto">{createdShelf.name}</bdi>” was saved as a {createdShelf.visibility === 'PUBLIC' ? 'public' : 'private'} shelf.</> : privacyReceipt && actionStatus === 'Shelf visibility checked.' ? <>“<bdi dir="auto">{privacyReceipt.name}</bdi>” is currently {privacyReceipt.visibility === 'PUBLIC' ? 'public' : 'private'}.</> : privacyReceipt && actionStatus === 'Shelf visibility saved online.' ? <>“<bdi dir="auto">{privacyReceipt.name}</bdi>” is now {privacyReceipt.visibility === 'PUBLIC' ? 'public. It appears on your public profile.' : 'private. Only you can see it.'} Saved online.</> : actionStatus}</p>{createdShelf && actionStatus === 'Shelf created. Saved online.' && <button type="button" className="min-h-11 max-w-full text-start font-semibold underline [overflow-wrap:anywhere]" onClick={event => {
                    setActiveShelfId(createdShelf.id);
                    chooseView('all');
                    resetShelfSearch();
                    setQuery('');
                    setCreatedShelf(null);
                    if (event.detail === 0) shelfSelectorRef.current?.focus();
                }}>Open <bdi dir="auto">{createdShelf.name}</bdi></button>}</div>}
                {restartedBook && <div className="ww-library-restart-notice">
                    <p ref={restartReceiptRef} tabIndex={-1} role="status" className="min-w-0 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Reading progress reset for “<bdi dir="auto">{libraryStoryTitle(restartedBook.title)}</bdi>”.</p>
                    {restartOpeningUnconfirmed && <p id="library-restart-opening-unconfirmed" className="min-w-0 text-sm [overflow-wrap:anywhere]">The chapter list is incomplete, so the beginning isn’t confirmed.</p>}
                    {restartChapterIndex !== null
                        ? <a href={libraryStoryHref(restartedBook)} aria-describedby={restartOpeningUnconfirmed ? "library-restart-opening-unconfirmed" : undefined}
                            onClick={event => openLibraryStory(event, () => openReaderFromStory(restartedBook.id, restartChapterIndex, restartedBook.chapters[restartChapterIndex]?.id))}>
                            {restartOpeningUnconfirmed ? <>Open first listed chapter{restartChapterTitle && <>: <bdi dir="auto">{restartChapterTitle}</bdi></>}</>
                                : <>Start from beginning · Chapter {libraryChapterOrdinal(restartedBook.chapters, restartChapterIndex).toLocaleString()}</>}
                        </a>
                        : <a href={`/book/${encodeURIComponent(restartedBook.id)}`}>Story details</a>}
                    {restartOpeningUnconfirmed && <a href={`/book/${encodeURIComponent(restartedBook.id)}?tab=chapters#published-chapters`}>Check chapter list</a>}
                </div>}
                <div ref={filteredProgressRegion} tabIndex={-1} className="ww-library-results-content scroll-mt-28">
                    {hasSearchQuery && composingQuery === null && (activeView === 'all' || (!isProgressLoading && !loadError)) && shelfBooks.length === 0 && <p role="status" className="sr-only">
                        {searchMatchesUnconfirmedUpdates ? unconfirmedUpdateSearchTitle : searchMatchesOtherStatuses ? 'No matches in this reading view.' : searchMatchesAllShelves ? 'No matches on this shelf.' : searchUnavailableForHiddenStories ? hiddenSearchTitle : searchSkipsHiddenStories ? 'No visible stories match your search.' : 'No stories match your search.'}
                    </p>}
                    {isProgressLoading && (activeView === 'all' || reviewingSelection) && <p role="status" className="mb-3 text-sm text-text-body dark:text-dark-text-body">Your saved stories are available while we check your reading place.</p>}
                    {!reviewingSelection && isProgressLoading && activeView !== 'all' ? <div className="ww-library-progress-loading" role="status"><span />Loading your reading place…</div> : !reviewingSelection && loadError && activeView !== 'all' ? <section className="ww-library-empty-v2 ww-library-progress-recovery-v2">
                        <div><span className="ww-page-eyebrow">Reading progress unavailable</span><h2 ref={shelfResultsHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">This reading view couldn’t load.</h2><p>Your library stories are still available. Try loading your progress again, or browse all stories without progress filters.</p><div className="flex flex-wrap gap-2"><button ref={filteredProgressRetryButton} type="button" onClick={event => retryLibraryProgress(event, true)}>Retry loading progress</button><button type="button" onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) pendingShelfRecoveryFocus.current = { shelfId: activeShelf.id, query };
                            chooseView('all');
                        }}>Show all stories</button></div></div>
                    </section> : <>

                        {shelfBooks.length > 0 ? <section className="ww-library-books-section"><div className="ww-library-results-heading"><h2 ref={shelfResultsHeading} dir="auto" tabIndex={-1} className="min-w-0 text-start [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{reviewingSelection ? 'Selected stories · Filters paused' : resumeBook ? 'Also on your shelf' : activeView === 'saved' ? 'Saved for later' : activeView === 'finished' ? 'Stories you finished' : activeView === 'reading' ? 'Your reading shelf' : activeView === 'caughtup' ? 'Stories you’re caught up on' : activeView === 'updates' ? 'Stories with new chapters' : activeShelf?.name ?? 'All stories'}</h2><span role="status" className="ml-3 shrink-0 whitespace-nowrap">{!reviewingSelection && visibleBookCount < shelfBooks.length
                            ? `Showing ${visibleBookCount.toLocaleString()} of ${shelfBooks.length.toLocaleString()} ${hasSearchQuery ? 'matching stories' : 'stories'}`
                            : `${shelfBooks.length.toLocaleString()} ${hasSearchQuery && !reviewingSelection ? 'matching ' : ''}${shelfBooks.length === 1 ? 'story' : 'stories'}`}</span></div><div ref={libraryBookListRef} onClickCapture={rememberShelfStory} className={`ww-library-books-v2 ${activeView === 'saved' ? 'is-cover-grid' : ''}`}>{renderedShelfBooks.map(book => <LibraryBookCard key={book.id} book={book} progressInfo={allProgress[book.id]} readingPlaceUnavailable={isProgressLoading || !!loadError} readingPlaceLoading={isProgressLoading} storyUnavailable={isUnavailableSavedDraft(book, user.id)} onOpen={openBook} onRemove={bookId => openLibraryAction('remove', bookId)} onRestart={bookId => openLibraryAction('restart', bookId)} selecting={isOrganizing} selected={selectedBooks.has(book.id)} selectionBusy={bulkBusy || (selectionLimitReached && !selectedBooks.has(book.id))} onSelect={toggleSelectedBook} />)}</div>{!reviewingSelection && visibleBookCount < shelfBooks.length && <button type="button" className="ww-library-show-more" onClick={event => {
                            if (event.detail === 0) nextFocusedBookIndex.current = visibleBookCount;
                            setVisibleBookCount(count => count + LIBRARY_BATCH_SIZE);
                        }}>Show {Math.min(LIBRARY_BATCH_SIZE, shelfBooks.length - visibleBookCount).toLocaleString()} more {shelfBooks.length - visibleBookCount === 1 ? "story" : "stories"}</button>}</section> : !resumeBook && <section className={`ww-library-empty-v2 ${hasSearchQuery ? 'is-search-empty' : allBooks.length === 0 ? 'is-empty-library' : ''}`}><img src="/design-v2/assets/met-436535.jpg" alt="A hillside beneath a swirling sky in a historical painting" /><div><span className="ww-page-eyebrow">Make room for a story</span><h2 ref={shelfResultsHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{hasSearchQuery ? searchMatchesUnconfirmedUpdates ? unconfirmedUpdateSearchTitle : searchMatchesOtherStatuses ? 'No matches in this reading view.' : searchMatchesAllShelves ? 'No matches on this shelf.' : searchUnavailableForHiddenStories ? hiddenSearchTitle : <>No {searchSkipsHiddenStories ? 'visible ' : ''}stories match <bdi dir="auto" className="[overflow-wrap:anywhere]">“{query.trim()}”</bdi>.</> : allSavedStoriesHidden ? 'Your saved stories are hidden.' : selectedShelfStoriesHidden ? 'Saved stories on this shelf are hidden.' : allBooks.length === 0 ? 'Your reading space starts here.' : canChooseForEmptyShelf ? 'This shelf is waiting for a story.' : shelfStatusEmptyState ? shelfStatusEmptyState.title : activeView === 'reading' ? 'A new chapter is waiting.' : activeView === 'finished' ? 'Every story starts with a first page.' : 'This shelf is waiting for a story.'}</h2><p>{hasSearchQuery ? searchMatchesUnconfirmedUpdates ? 'Some matching stories are missing release or reading information. Search all stories to check their chapter lists.' : searchMatchesOtherStatuses ? 'Your search matches saved stories on this shelf under another reading status.' : searchMatchesAllShelves ? 'Your search matches stories elsewhere in your library.' : searchUnavailableForHiddenStories ? hiddenSearchDetail : searchSkipsHiddenStories ? 'This search only checks visible stories. Your reading preferences hide some stories in this view.' : 'Try a different title, author, or genre.' : allSavedStoriesHidden || selectedShelfStoriesHidden ? 'Your reading preferences hide these stories. They haven’t been removed.' : canChooseForEmptyShelf ? 'Choose stories you’ve already saved, or find something new.' : shelfStatusEmptyState ? shelfStatusEmptyState.detail : activeView === 'reading' && hasSavedStories ? 'Your saved stories are ready whenever you are. Start one and your reading place will appear here.' : 'Save stories you want to read, and return to your next chapter here.'}</p>{hasSearchQuery ? <div className="flex flex-wrap gap-2">{searchMatchesOtherStatuses && <button type="button" onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) pendingShelfRecoveryFocus.current = { shelfId: activeShelf.id, query };
                            chooseView('all');
                        }}>Search all stories on this shelf</button>}{!searchMatchesOtherStatuses && searchMatchesAllShelves && <button type="button" onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) pendingShelfRecoveryFocus.current = { shelfId: 'all', query };
                            setActiveShelfId('all');
                            chooseView('all');
                        }}>Search all shelves</button>}<button type="button" onClick={() => {
                            bookSearchInputRef.current?.focus();
                            bookSearchInputRef.current?.select();
                        }}>Edit search</button><button type="button" onClick={event => {
                            resetBookSearch();
                            const field = bookSearchInputRef.current;
                            if (!field) return;
                            field.focus({ preventScroll: event.detail !== 0 });
                            if (event.detail !== 0) {
                                requestAnimationFrame(() => {
                                    if (!field.isConnected || document.activeElement !== field) return;
                                    const bounds = field.getBoundingClientRect();
                                    const viewport = window.visualViewport;
                                    const offset = viewport?.offsetTop ?? 0;
                                    const top = Math.max(offset, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? offset) + 8;
                                    const dock = document.querySelector('.v2-bottom-nav');
                                    const edge = offset + (viewport?.height ?? window.innerHeight);
                                    const bottom = Math.min(edge, dock?.getClientRects().length ? dock.getBoundingClientRect().top : edge) - 8;
                                    const shift = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
                                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                                });
                            }
                        }}>Clear search</button>{hiddenStoryRecoveryVisible && readingPreferencesRecovery}</div> : hiddenStoryRecoveryVisible
                            ? <div className={`flex flex-wrap gap-2 ${allSavedStoriesHidden ? 'justify-center' : ''}`}>{readingPreferencesRecovery}<a href="/category">Find your next story</a></div> : canChooseForEmptyShelf ? <div className="flex flex-wrap gap-2"><button type="button" onClick={chooseForEmptyShelf}>Choose from saved stories</button><a href="/category">Find your next story</a></div> : shelfStatusEmptyState ? <button type="button" onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) pendingShelfRecoveryFocus.current = { shelfId: activeShelf.id, query };
                            chooseView('all');
                        }}>Show all stories</button> : activeView === 'reading' && hasSavedStories ? <button type="button" onClick={event => {
                            const shelfId = savedStoriesOnThisShelf ? activeShelf.id : 'all';
                            if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                pendingShelfRecoveryFocus.current = { shelfId, query, view: 'saved' };
                            }
                            if (!savedStoriesOnThisShelf) setActiveShelfId('all');
                            chooseView('saved');
                        }}>{savedStoriesAction}</button> : <a href="/category">Find your next story</a>}</div></section>}
                    </>}
                </div>
            </div>

            {isCreateShelfOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onPointerDown={event => { createShelfBackdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
                onPointerUp={event => {
                    if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
                        createShelfBackdropPress.current = false;
                    }
                }}
                onPointerCancel={() => { createShelfBackdropPress.current = false; }}
                onClick={event => {
                    const pressedBackdrop = createShelfBackdropPress.current;
                    createShelfBackdropPress.current = false;
                    if (pressedBackdrop && event.target === event.currentTarget && !isCreatingShelf) setIsCreateShelfOpen(false);
                }}><div ref={createShelfDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="create-shelf-title" onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (!shelfNamePasteTooLong && !event.repeat)) return;
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) setShelfNamePasteTooLong(0);
            }} className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl [@media(max-height:340px)]:py-2 dark:bg-dark-surface"><div className="mb-6 flex items-center justify-between"><div><span className="ww-page-eyebrow">Organize your reading</span><h2 id="create-shelf-title" className="mt-1 text-xl font-bold">Create a shelf</h2></div><button type="button" aria-label="Close create shelf dialog" disabled={isCreatingShelf} onClick={() => setIsCreateShelfOpen(false)} className="grid min-h-11 min-w-11 place-items-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt disabled:opacity-50"><XMarkIcon className="h-6 w-6" /></button></div><label className="block text-sm font-semibold">Shelf name<input ref={newShelfNameInput} onFocus={revealNewShelfName} dir="auto" data-dialog-focus readOnly={isCreatingShelf} aria-invalid={shelfNameTooLong || undefined} aria-describedby={['library-shelf-name-limit', duplicateShelfName && 'library-shelf-duplicate-name', shelfNamePasteTooLong && 'library-shelf-name-paste-limit', createShelfError && 'create-shelf-error'].filter(Boolean).join(' ')} value={newShelfName} onPaste={event => {
                const field = event.currentTarget;
                const incoming = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
                const start = field.selectionStart ?? field.value.length;
                const end = field.selectionEnd ?? start;
                const candidate = (field.value.slice(0, start) + incoming + field.value.slice(end)).trim();
                if (candidate.length > shelfNameLimit) {
                    event.preventDefault();
                    setShelfNamePasteTooLong(candidate.length - shelfNameLimit);
                    const panel = createShelfDialogRef.current;
                    if (panel) {
                        const heading = panel.firstElementChild;
                        const actions = panel.querySelector<HTMLElement>('[data-create-shelf-actions]');
                        revealPlanningFieldFeedback(field, 'library-shelf-name-paste-limit', {
                            element: panel,
                            stickyStart: heading && getComputedStyle(heading).position === 'sticky' ? ':scope > div:first-child' : undefined,
                            stickyEnd: actions && getComputedStyle(actions).position === 'sticky' ? '[data-create-shelf-actions]' : undefined,
                        });
                    }
                }
            }} onChange={event => { setNewShelfName(event.target.value); setCreateShelfError(""); setShelfNamePasteTooLong(0); }} onKeyDown={event => {
                if (event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (newShelfVisibility === 'PUBLIC' && !pendingShelfCheck) {
                    const publish = createShelfActionButton.current;
                    if (publish && !publish.disabled && !isCreatingShelf) publish.focus();
                    return;
                }
                void createShelf(true);
            }} placeholder="For example, Weekend reads" className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 outline-none focus:border-accent focus:bg-white dark:border-dark-border dark:bg-dark-surface-alt" /></label>{shelfNamePasteTooLong > 0 && <p id="library-shelf-name-paste-limit" role="status" className="mt-2 text-sm">Nothing was pasted. Shorten the copied text by {shelfNamePasteTooLong.toLocaleString()} {shelfNamePasteTooLong === 1 ? 'character' : 'characters'}.</p>}<p id="library-shelf-name-limit" role={shelfNameTooLong ? 'status' : undefined} className={shelfNameTooLong ? 'mt-2 text-sm text-danger dark:text-red-300' : 'mt-2 text-sm text-text-body dark:text-dark-text-body'}>{shelfNameLength.toLocaleString()}/{shelfNameLimit.toLocaleString()} characters{shelfNameTooLong ? ` · Remove ${(shelfNameLength - shelfNameLimit).toLocaleString()} ${shelfNameLength - shelfNameLimit === 1 ? 'character' : 'characters'} to create this shelf.` : ''}</p>{duplicateShelfName && <p id="library-shelf-duplicate-name" role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">A shelf already has this name. A different name will make it easier to find.</p>}{earlierShelfChecks.map(([key, request], index) => <div key={key} className="mt-3 rounded-lg border border-border p-3 text-sm text-text-body dark:border-dark-border dark:text-dark-text-body">
                <p id={`earlier-shelf-check-${index}`}>Earlier shelf “<bdi dir="auto" className="[overflow-wrap:anywhere]">{request.name}</bdi>” wasn’t confirmed.</p>
                <button type="button" className="mt-1 min-h-11 rounded-sm px-1 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                    aria-describedby={`earlier-shelf-check-${index}`} aria-disabled={isCreatingShelf || !!checkingEarlierShelf || undefined}
                    aria-busy={checkingEarlierShelf === key || undefined} onClick={event => void verifyEarlierShelf(key, event.currentTarget, event.detail === 0)}>
                    {checkingEarlierShelf === key ? 'Checking earlier shelf…' : 'Check earlier shelf'}
                </button>
            </div>)}{earlierShelfReceipt?.userId === user.id && <p role="status" className="mt-3 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                {earlierShelfReceipt.result === 'saved' ? <>“<bdi dir="auto">{earlierShelfReceipt.name}</bdi>” was saved. Your new shelf name is unchanged.</>
                    : earlierShelfReceipt.result === 'absent' ? <>No saved shelf named “<bdi dir="auto">{earlierShelfReceipt.name}</bdi>” was listed. Your new shelf name is unchanged.</>
                    : <>WordWeft still couldn’t check the earlier shelf “<bdi dir="auto">{earlierShelfReceipt.name}</bdi>”. You can check it again.</>}
            </p>}<fieldset disabled={isCreatingShelf || !!pendingShelfCheck} className="ww-shelf-visibility-options disabled:opacity-70"><legend>Who can see this shelf?</legend><label><input type="radio" name="new-shelf-visibility" checked={(pendingShelfCheck?.visibility ?? newShelfVisibility) === 'PRIVATE'} onChange={() => setNewShelfVisibility('PRIVATE')} />Private · Only you</label><label><input type="radio" name="new-shelf-visibility" aria-describedby={createShelfPublic ? "new-library-shelf-public-explanation" : undefined} checked={createShelfPublic} onChange={() => setNewShelfVisibility('PUBLIC')} />Public · On your public profile</label></fieldset>{createShelfPublic && <p id="new-library-shelf-public-explanation" className="mt-2 text-sm text-text-body dark:text-dark-text-body">{pendingShelfCheck
                ? 'Public was requested. This shelf name may already appear on your public profile. Check shelves only looks for it; it won’t create another shelf.'
                : 'The shelf name will appear on your public profile. No stories are shared until you add them. Choose Create public shelf to share its name.'}</p>}<div data-create-shelf-actions className="sticky bottom-0 z-10 mt-6 border-t border-border bg-white py-2 [@media(max-height:340px)]:static dark:border-dark-border dark:bg-dark-surface">{isCreatingShelf && <p id="create-shelf-progress" role="status" className="mb-2 text-sm text-text-body dark:text-dark-text-body">{pendingShelfCheck ? 'Checking whether this shelf already exists.' : `Creating this shelf as ${newShelfVisibility === 'PUBLIC' ? 'Public' : 'Private'}. You can edit it again if saving fails.`}</p>}{createShelfError && <p id="create-shelf-error" role="alert" className="mb-2 text-sm text-danger dark:text-red-300">{createShelfError}</p>}<div className="flex gap-3"><button type="button" disabled={isCreatingShelf} onClick={() => setIsCreateShelfOpen(false)} className="flex-1 rounded-xl bg-gray-100 py-3 font-bold dark:bg-dark-surface-alt">Cancel</button><button ref={createShelfActionButton} type="button" disabled={!shelfNameLength || shelfNameTooLong} aria-describedby={[isCreatingShelf && "create-shelf-progress", createShelfError && "create-shelf-error", shelfNameTooLong && "library-shelf-name-limit", createShelfPublic && "new-library-shelf-public-explanation"].filter(Boolean).join(" ") || undefined} aria-disabled={isCreatingShelf || !!checkingEarlierShelf || undefined} aria-busy={isCreatingShelf || undefined} onKeyDown={event => { if (event.key === "Enter" && event.repeat && newShelfVisibility === "PUBLIC" && !pendingShelfCheck) event.preventDefault(); }} onClick={event => void createShelf(event.detail === 0)} className="flex-1 rounded-xl bg-accent py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isCreatingShelf ? pendingShelfCheck ? 'Checking shelves…' : 'Creating…' : pendingShelfCheck ? 'Check shelves' : newShelfVisibility === 'PUBLIC' ? 'Create public shelf' : 'Create shelf'}</button></div></div></div></div>}

            <ConfirmDialog isOpen={!!libraryAction} title={libraryAction?.kind === 'remove' ? checkingLibraryRemoval ? 'Check whether this book is still in your library' : 'Remove this book?' : checkingLibraryRestart ? 'Check your reading place' : 'Restart this book?'} message={checkingLibraryRestart ? <>Check the saved reading place{pendingStoryLabel && <> for {pendingStoryLabel}</>}. This won’t send another reset.</> : checkingLibraryRemoval ? <>Check your saved shelves{pendingStoryLabel && <> for {pendingStoryLabel}</>}. This check will not remove anything.</> : libraryAction?.kind === 'remove' ? <>{pendingStoryLabel ?? 'This story'} will be removed from your library and all your shelves. You can save it again later.{customShelves.some(shelf => shelf.id === activeShelfId) ? ' To remove it only from this shelf, use Shelf tools → Organize stories.' : ''}</> : (pendingStoryLabel ? <>Your reading progress for {pendingStoryLabel} will return to the beginning.</> : 'Your saved reading progress will return to the beginning.')} confirmLabel={checkingLibraryRestart ? 'Check reading place' : checkingLibraryRemoval ? 'Check library' : libraryAction?.kind === 'remove' ? 'Remove book' : 'Restart progress'} processingLabel={checkingLibraryRestart || checkingLibraryRemoval ? 'Checking…' : libraryAction?.kind === 'remove' ? 'Removing…' : 'Restarting…'} isProcessing={libraryActionBusy} error={libraryActionError} tone={checkingLibraryRestart || checkingLibraryRemoval ? 'primary' : libraryAction?.kind === 'remove' ? 'danger' : 'warning'} onCancel={() => { if (!libraryActionBusy) setLibraryAction(null); }} onConfirm={event => void runLibraryAction(event.detail === 0)} />
            <ConfirmDialog
                isOpen={!!shelfToDelete && shelfToDelete.userId === user.id}
                title="Delete this custom shelf?"
                message={shelfToDelete ? <>Delete “<bdi dir="auto">{shelfToDelete.name}</bdi>”? This can’t be undone. Your stories stay in your library and on any other shelves.</> : ''}
                confirmLabel="Delete shelf"
                processingLabel="Checking and deleting…"
                isProcessing={bulkAction?.kind === 'DELETE'}
                error={shelfDeleteError}
                onCancel={() => { if (!shelfMutationInFlight.current) setShelfToDelete(null); }}
                onConfirm={event => void removeCustomShelf(event.detail === 0)}
            />
            <ConfirmDialog
                isOpen={!!pendingPublicShelf}
                title="Share this shelf publicly?"
                message={pendingPublicShelf ? <>“<bdi dir="auto">{pendingPublicShelf.name}</bdi>” will appear on your public profile. {pendingPublicBookCount === 0
                    ? 'There are no confirmed published stories to show publicly yet.'
                    : `${pendingPublicBookCount.toLocaleString()} ${pendingPublicBookCount === 1 ? 'story can' : 'stories can'} appear publicly.`}{pendingPublicDraftCount > 0 && <> {pendingPublicDraftCount.toLocaleString()} {pendingPublicDraftCount === 1 ? 'draft stays' : 'drafts stay'} private.</>}{pendingPublicUnknownCount > 0 && <> WordWeft couldn’t confirm publication status for {pendingPublicUnknownCount.toLocaleString()} {pendingPublicUnknownCount === 1 ? 'item' : 'items'}.</>}{pendingPublicMatureCount > 0 && <> Mature stories remain restricted to eligible readers.</>}</> : ''}
                confirmLabel="Make shelf public"
                processingLabel="Updating visibility…"
                isProcessing={bulkBusy}
                error={publicShelfError}
                tone="warning"
                onCancel={() => { if (!bulkBusy) setPendingPublicShelfId(null); }}
                onConfirm={() => { if (pendingPublicShelf) void changeShelfVisibility(pendingPublicShelf.id, 'PUBLIC'); }}
            />
            <ConfirmDialog
                isOpen={!!pendingShelfRemoval}
                title="Remove stories from this shelf?"
                message={pendingShelfRemoval ? <>
                    Remove {pendingShelfRemoval.bookIds.length.toLocaleString()} stories from <bdi dir="auto">“{pendingShelfRemoval.shelfName}”</bdi>?
                    <ShelfStoryTitlePreview change={pendingShelfRemoval} />
                    They’ll stay in your Library and on any other shelves.
                </> : ""}
                confirmLabel="Remove from shelf"
                processingLabel="Removing stories…"
                isProcessing={bulkBusy}
                error={shelfRemovalError}
                onCancel={() => { if (!bulkBusy) setPendingShelfRemoval(null); }}
                onConfirm={event => {
                    if (pendingShelfRemoval) void organizeSelected('REMOVE', pendingShelfRemoval,
                        event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined);
                }}
            />
            <ConfirmDialog
                isOpen={!!pendingPublicAdd}
                title="Add stories to a public shelf?"
                message={pendingPublicAdd ? <>
                    You’re adding {pendingPublicAdd.bookIds.length.toLocaleString()} more {pendingPublicAdd.bookIds.length === 1 ? "story" : "stories"} to <bdi dir="auto">“{pendingPublicAdd.shelfName}”</bdi>, a shelf on your public profile.
                    <ShelfStoryTitlePreview change={pendingPublicAdd} />
                </> : ""}
                confirmLabel="Add to public shelf"
                processingLabel="Adding stories…"
                isProcessing={bulkBusy}
                error={publicAddError}
                tone="warning"
                onCancel={() => { if (!bulkBusy) setPendingPublicAdd(null); }}
                onConfirm={event => {
                    if (pendingPublicAdd) void organizeSelected('ADD', pendingPublicAdd,
                        event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined);
                }}
            />
            <Footer />
        </div>
    );
};
