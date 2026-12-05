import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { chapterPath } from '../seo/metadata.mjs';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { completedChapterCount, hasStartedReading, isReadingFinished, parseReadingTimestamp, resumeChapterIndex } from '../utils/readingJourney';
import '../styles/reader-v2.css';
import { hasNewReleasedChapter, nextUnreadChapterIndex } from '../utils/readingTools';
import { useDialog } from '../hooks/useDialog';

type LibrarySort = 'recent' | 'title' | 'progress';
type LibraryView = 'reading' | 'saved' | 'finished' | 'caughtup' | 'updates' | 'all';

const libraryActivityTime = (book: LibraryBook, progress?: BookProgress) => {
    const activity = parseReadingTimestamp(progress?.lastReadTimestamp);
    if (Number.isFinite(activity)) return activity;
    const added = parseReadingTimestamp(book.addedDate);
    return Number.isFinite(added) ? added : 0;
};

const readingProgressLabel = (value: number) => value < 1 ? '<1%' : `${Math.round(value)}%`;

const isMatureBook = (book: LibraryBook | Book) => (
    !!(book.isMature || book.ageRating === 'MATURE_18' || book.ageRating === 'ADULT_21')
);

const libraryReadingHref = (book: LibraryBook, index: number | null) => {
    if (index === null) return `/book/${encodeURIComponent(book.id)}`;
    const chapterId = book.chapters[index]?.id;
    return chapterId ? chapterPath(book.id, chapterId) : `/read/book/${encodeURIComponent(book.id)}/chapter/${index}`;
};

const LibraryBookCard: React.FC<{
    book: LibraryBook;
    progressInfo?: BookProgress;
    onRemove: (bookId: string) => void;
    onRestart: (bookId: string) => void;
    selecting: boolean; selected: boolean; onSelect: (id: string) => void;
}> = ({ book, progressInfo, onRemove, onRestart, selecting, selected, onSelect }) => {
    const isCompleted = isReadingFinished(book.chapters, progressInfo);
    const resumeIndex = resumeChapterIndex(book.chapters, progressInfo);
    const hasStarted = hasStartedReading(book.chapters, progressInfo);
    const chapterIndex = resumeIndex ?? 0;
    const chapter = book.chapters[chapterIndex];
    const href = libraryReadingHref(book, resumeIndex);
    const actionLabel = resumeIndex === null ? 'Story details'
        : isCompleted ? book.readingStatus === 'Completed' ? 'Read again' : 'Revisit story'
        : hasStarted ? 'Continue reading' : 'Start reading';
    return (
        <article className={`ww-library-book-v2 ww-arrive ${hasStarted ? 'is-started' : 'is-saved'} ${isCompleted ? 'is-finished' : ''}`}>
            {selecting && <label className="ww-library-book-select"><input type="checkbox" checked={selected} onChange={() => onSelect(book.id)} /><span className="sr-only">Select {book.title}</span></label>}
            <a className="ww-library-book-cover" href={href} aria-label={`${actionLabel}: ${book.title}`}><ResilientImage src={book.coverUrl} alt={book.title} fallbackLabel={book.title} variant="cover" className="w-full h-full object-cover" /></a>
            <div className="ww-library-book-copy"><span className="ww-page-eyebrow">{book.genres[0] || 'A WordWeft story'}</span><a className="ww-library-book-title" href={href}><h3>{book.title}</h3></a><p className="ww-library-book-author">{book.author.name} · {book.readingStatus}</p><p className="ww-library-book-summary">{book.summary || book.description}</p>
                {isCompleted ? <span className="ww-library-book-finished"><CheckCircleIcon className="w-4 h-4" />{book.readingStatus === 'Completed' ? 'Finished story' : 'Caught up · Ongoing story'}</span> : hasStarted ? <div className="ww-library-book-progress"><div className="ww-reading-progress-track"><span style={{ width: `${Math.min(100, book.progress)}%` }} /></div><p>{chapter ? `Chapter ${chapterIndex + 1}: ${chapter.title}` : 'Reading in progress'} · {readingProgressLabel(book.progress)} read</p></div> : <p className="ww-library-book-chapters">{book.chapters.filter(chapter => chapter.status === 'published').length} published {book.chapters.filter(chapter => chapter.status === 'published').length === 1 ? 'chapter' : 'chapters'} · Saved for later</p>}
            </div>
            {hasNewReleasedChapter(book.chapters, progressInfo) && <span className="ww-library-update-badge">New chapter released</span>}
            {hasStarted && !isCompleted && <p className="ww-library-next-unread">Next unread: chapter {nextUnreadChapterIndex(book.chapters, progressInfo) + 1}</p>}
            <div className="ww-library-book-actions"><a href={href} className="ww-library-book-open" aria-label={`${actionLabel}: ${book.title}`}><BookOpenIcon className="w-4 h-4" /><span>{actionLabel}</span></a><div><button type="button" onClick={() => onRemove(book.id)} aria-label={`Remove ${book.title} from library`} title="Remove from library"><XMarkIcon className="w-4 h-4" /></button>{hasStarted && <button type="button" onClick={() => onRestart(book.id)} aria-label={`Restart ${book.title}`} title="Restart progress"><ArrowPathIcon className="w-4 h-4" /></button>}</div></div>
        </article>
    );
};


export const LibraryPage: React.FC<{ user: User; onUserUpdate: (user: User) => void }> = ({ user, onUserUpdate }) => {
    const [allProgress, setAllProgress] = useState<Record<string, BookProgress>>({});
    const [savedView] = useState(() => {
        const saved = readHistoryState().wordWeftLibrary;
        if (saved?.userId !== user.id) return null;
        const view: LibraryView = ['reading', 'saved', 'finished', 'caughtup', 'updates', 'all'].includes(saved.view)
            ? saved.view : 'reading';
        const sort: LibrarySort = ['recent', 'title', 'progress'].includes(saved.sort) ? saved.sort : 'recent';
        return {
            view, sort,
            shelfId: typeof saved.shelfId === 'string' ? saved.shelfId : 'all',
            query: typeof saved.query === 'string' ? saved.query.slice(0, 200) : '',
            visible: Number.isInteger(saved.visible) ? Math.max(20, Math.min(500, saved.visible)) : 20,
        };
    });
    const libraryPath = useRef(window.location.href);
    const [activeShelfId, setActiveShelfId] = useState(savedView?.shelfId ?? 'all');
    const [activeView, setActiveView] = useState<LibraryView>(savedView?.view ?? 'reading');
    const initializedViewFor = useRef<string | null>(savedView ? user.id : null);
    const selectView = (view: LibraryView) => {
        initializedViewFor.current = user.id;
        setActiveView(view);
    };
    const [isProgressLoading, setIsProgressLoading] = useState(true);
    const [query, setQuery] = useState(savedView?.query ?? '');
    const [sort, setSort] = useState<LibrarySort>(savedView?.sort ?? 'recent');
    const [visibleBookCount, setVisibleBookCount] = useState(savedView?.visible ?? 20);
    const filterKey = JSON.stringify([activeShelfId, activeView, query, sort]);
    const previousFilter = useRef(filterKey);
    const [loadError, setLoadError] = useState('');
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [isCreateShelfOpen, setIsCreateShelfOpen] = useState(false);
    const [newShelfName, setNewShelfName] = useState('');
    const [isCreatingShelf, setIsCreatingShelf] = useState(false);
    const [createShelfError, setCreateShelfError] = useState('');
    const [actionError, setActionError] = useState('');
    const [actionStatus, setActionStatus] = useState('');
    const [newShelfVisibility, setNewShelfVisibility] = useState<'PRIVATE'|'PUBLIC'>('PRIVATE');
    const [shelfQuery, setShelfQuery] = useState('');
    const [isOrganizing, setIsOrganizing] = useState(false);
    const [selectedBooks, setSelectedBooks] = useState<Set<string>>(new Set());
    const [bulkShelfId, setBulkShelfId] = useState('');
    const [bulkBusy, setBulkBusy] = useState(false);
    const customShelves = (user.library ?? []).filter(shelf => !['all','reading','toread','completed','1'].includes(shelf.id) && shelf.name !== 'My List').sort((a,b) => a.name.localeCompare(b.name));
    const toggleSelectedBook = (id: string) => setSelectedBooks(ids => { const next = new Set(ids); if (next.has(id)) next.delete(id); else if (next.size < 100) next.add(id); return next; });
    const organizeSelected = async (operation: 'ADD'|'REMOVE') => {
        if (!selectedBooks.size || !bulkShelfId || bulkBusy) return;
        setBulkBusy(true); setActionError(''); setActionStatus('Saving shelf choices…');
        try { onUserUpdate(await api.organizeLibraryBooks([...selectedBooks], bulkShelfId, operation)); setActionStatus(`${selectedBooks.size} ${selectedBooks.size === 1 ? 'story' : 'stories'} organized. Saved online.`); setSelectedBooks(new Set()); }
        catch { setActionError('Your selected stories could not be organized. Your selection is still here; try again.'); setActionStatus(''); }
        finally { setBulkBusy(false); }
    };
    const changeShelfVisibility = async () => {
        if (!activeShelf || bulkBusy) return;
        setBulkBusy(true); setActionError('');
        try { onUserUpdate(await api.toggleShelfVisibility(activeShelf.id, activeShelf.visibility === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC')); setActionStatus('Shelf visibility saved online.'); }
        catch { setActionError('Shelf visibility could not be changed. Your existing privacy choice remains in place.'); }
        finally { setBulkBusy(false); }
    };
    const [libraryAction, setLibraryAction] = useState<{ kind: 'remove' | 'restart'; bookId: string } | null>(null);
    const [libraryActionBusy, setLibraryActionBusy] = useState(false);
    const [libraryActionError, setLibraryActionError] = useState('');
    const openLibraryAction = (kind: 'remove' | 'restart', bookId: string) => {
        setLibraryActionError('');
        setLibraryAction({ kind, bookId });
    };
    const openCreateShelf = () => {
        setCreateShelfError('');
        setIsCreateShelfOpen(true);
    };
    const closeCreateShelf = () => {
        if (!isCreatingShelf) setIsCreateShelfOpen(false);
    };
    const createShelfDialogRef = useDialog(isCreateShelfOpen, closeCreateShelf, !isCreatingShelf);

    useEffect(() => {
        let active = true;
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 8000);
        setLoadError('');
        setIsProgressLoading(true);
        const books = (user.library ?? []).flatMap(shelf => shelf.books);
        const applyInitialView = (progress: Record<string, BookProgress>, online: boolean) => {
            if (initializedViewFor.current === user.id) return;
            const started = books.filter(book => hasStartedReading(book.chapters, progress[book.id]));
            if (!online && !started.length) return;
            if (online) initializedViewFor.current = user.id;
            if (started.some(book => !isReadingFinished(book.chapters, progress[book.id]))) setActiveView('reading');
            else if (started.some(book => book.readingStatus === 'Completed')) setActiveView('finished');
            else setActiveView(started.length ? 'caughtup' : 'saved');
        };
        api.getAllReadingProgress(user.id, controller.signal)
            .then(progress => {
                if (!active) return;
                setAllProgress(progress);
                applyInitialView(progress, true);
            })
            .catch(() => {
                if (!active) return;
                const cached = api.getCachedLibraryReadingProgress(user.id, books.map(book => book.id));
                if (Object.keys(cached).length) {
                    setAllProgress(previous => ({ ...previous, ...cached }));
                    applyInitialView(cached, false);
                    setLoadError('Your reading progress could not be loaded. Showing positions saved on this device.');
                } else {
                    setLoadError('Your reading progress could not be loaded.');
                }
            })
            .finally(() => {
                window.clearTimeout(timeout);
                if (active) setIsProgressLoading(false);
            });
        return () => {
            active = false;
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [user.id, loadAttempt]);

    useEffect(() => {
        let active = true;
        const refresh = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.userId !== user.id || !active || !detail.progress) return;
            setAllProgress(previous => ({ ...previous, [detail.bookId]: detail.progress }));
        };
        window.addEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh);
        return () => { active = false; window.removeEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh); };
    }, [user.id]);


    const matureContentAllowed = useMemo(() => {
        if (!user.allowMatureContent) return false;
        if (!user.dateOfBirth) return true;
        const birthday = new Date(user.dateOfBirth);
        const now = new Date();
        let age = now.getFullYear() - birthday.getFullYear();
        if (now < new Date(now.getFullYear(), birthday.getMonth(), birthday.getDate())) age--;
        return age >= 18;
    }, [user.allowMatureContent, user.dateOfBirth]);

    const shelves = useMemo<Shelf[]>(() => (user.library ?? [])
        .filter(shelf => shelf.id !== '1' && shelf.name !== 'My List')
        .map(shelf => ({
            ...shelf,
            books: shelf.books
                .filter(book => matureContentAllowed || !isMatureBook(book))
                .map(book => ({ ...book, progress: allProgress[book.id]?.overallProgress ?? 0 })),
        })), [user.library, allProgress, matureContentAllowed]);

    const allBooks = useMemo(() => {
        const explicitAllShelf = shelves.find(shelf => shelf.id === 'all');
        if (explicitAllShelf) return [...explicitAllShelf.books];
        const unique = new Map<string, LibraryBook>();
        shelves.forEach(shelf => shelf.books.forEach(book => unique.set(book.id, book)));
        return Array.from(unique.values());
    }, [shelves]);

    const navigationShelves = useMemo<Shelf[]>(() => {
        const withoutAll = shelves.filter(shelf => shelf.id !== 'all').sort((a,b) => a.name.localeCompare(b.name));
        return [{ id: 'all', name: 'All books', books: allBooks }, ...withoutAll];
    }, [shelves, allBooks]);

    const activeShelf = navigationShelves.find(shelf => shelf.id === activeShelfId) ?? navigationShelves[0];
    const filteredBooks = useMemo(() => {
        const normalizedQuery = query.trim().toLocaleLowerCase();
        const selected = (activeShelf?.books ?? []).filter(book => activeView === 'all' || (activeView === 'updates' ? hasNewReleasedChapter(book.chapters, allProgress[book.id]) : activeView === 'caughtup' ? book.readingStatus !== 'Completed' && isReadingFinished(book.chapters, allProgress[book.id]) : activeView === 'finished' ? book.readingStatus === 'Completed' && isReadingFinished(book.chapters, allProgress[book.id]) : activeView === 'reading' ? hasStartedReading(book.chapters, allProgress[book.id]) && !isReadingFinished(book.chapters, allProgress[book.id]) : !hasStartedReading(book.chapters, allProgress[book.id])));
        const filtered = normalizedQuery
            ? selected.filter(book => [book.title, book.author.name, ...(book.genres ?? [])].join(' ').toLocaleLowerCase().includes(normalizedQuery))
            : selected;
        return [...filtered].sort((left, right) => {
            if (sort === 'title') return left.title.localeCompare(right.title);
            if (sort === 'progress') return right.progress - left.progress;
            return libraryActivityTime(right) - libraryActivityTime(left);
        });
    }, [activeShelf, activeView, query, sort, allProgress]);

    useEffect(() => {
        if (previousFilter.current === filterKey) return;
        previousFilter.current = filterKey;
        setVisibleBookCount(20);
    }, [filterKey]);

    useEffect(() => {
        if (window.location.href !== libraryPath.current || initializedViewFor.current !== user.id) return;
        updateHistoryState({ wordWeftLibrary: { userId: user.id, shelfId: activeShelfId, view: activeView, query, sort, visible: visibleBookCount } });
    }, [user.id, activeShelfId, activeView, query, sort, visibleBookCount, isProgressLoading]);

    const inProgressCount = allBooks.filter(book => hasStartedReading(book.chapters, allProgress[book.id]) && !isReadingFinished(book.chapters, allProgress[book.id])).length;
    const completedCount = allBooks.filter(book => book.readingStatus === 'Completed' && isReadingFinished(book.chapters, allProgress[book.id])).length;
    const caughtUpCount = allBooks.filter(book => book.readingStatus !== 'Completed' && isReadingFinished(book.chapters, allProgress[book.id])).length;
    const updatesCount = allBooks.filter(book => hasNewReleasedChapter(book.chapters, allProgress[book.id])).length;

    const createShelf = async () => {
        const name = newShelfName.trim();
        if (!name || isCreatingShelf) return;
        setIsCreatingShelf(true);
        setCreateShelfError('');
        try {
            const updatedUser = await api.createShelf(user.id, name, newShelfVisibility);
            onUserUpdate(updatedUser);
            setNewShelfName(''); setNewShelfVisibility('PRIVATE'); setActionStatus('Shelf created. Saved online.');
            setIsCreateShelfOpen(false);
        } catch {
            setCreateShelfError('The shelf could not be created. Please try again.');
        } finally {
            setIsCreatingShelf(false);
        }
    };

    const runLibraryAction = async () => {
        if (!libraryAction || libraryActionBusy) return;
        setLibraryActionBusy(true);
        setLibraryActionError('');
        try {
            if (libraryAction.kind === 'remove') {
                onUserUpdate(await api.removeBookFromLibrary(user.id, libraryAction.bookId));
            } else {
                await api.clearReadingProgress(user.id, libraryAction.bookId);
            }
            setAllProgress(current => {
                const next = { ...current };
                delete next[libraryAction.bookId];
                return next;
            });
            setLibraryAction(null);
        } catch {
            setLibraryActionError(libraryAction.kind === 'remove' ? 'The book could not be removed. Try again.' : 'Reading progress could not be restarted. Try again.');
        } finally {
            setLibraryActionBusy(false);
        }
    };

    const savedCount = allBooks.filter(book => !hasStartedReading(book.chapters, allProgress[book.id])).length;
    const resumeBook = !isOrganizing && !query && (activeView === 'reading' || activeView === 'all') ? [...filteredBooks].filter(book => hasStartedReading(book.chapters, allProgress[book.id]) && !isReadingFinished(book.chapters, allProgress[book.id])).sort((left,right) => libraryActivityTime(right, allProgress[right.id]) - libraryActivityTime(left, allProgress[left.id]))[0] : undefined;
    const resumeProgress = resumeBook ? allProgress[resumeBook.id] : undefined;
    const resumeIndex = resumeBook ? resumeChapterIndex(resumeBook.chapters, resumeProgress) ?? 0 : 0;
    const resumeChapter = resumeBook?.chapters[resumeIndex];
    const shelfBooks = resumeBook ? filteredBooks.filter(book => book.id !== resumeBook.id) : filteredBooks;

    const resumeCard = resumeBook ? <section className="ww-library-resume-v2" aria-label="Continue reading"><ResilientImage src={resumeBook.coverUrl} alt={resumeBook.title} fallbackLabel={resumeBook.title} variant="cover" className="ww-library-resume-cover" /><div className="ww-library-resume-copy"><span className="ww-page-eyebrow">Pick up where you left off</span><h2>{resumeBook.title}</h2><p>{resumeBook.author.name}{resumeChapter && <> · Chapter {resumeIndex + 1}<br />{resumeChapter.title}</>}</p><div className="ww-saved-reading-progress"><div><span>Your reading progress</span><strong>{readingProgressLabel(resumeBook.progress)}</strong></div><div className="ww-reading-progress-track"><span style={{ width: `${Math.min(100, resumeBook.progress)}%` }} /></div><p>{completedChapterCount(resumeBook.chapters, resumeProgress)} {completedChapterCount(resumeBook.chapters, resumeProgress) === 1 ? 'chapter' : 'chapters'} finished · Your next chapter{resumeChapter ? ` · ${Math.round(resumeProgress?.chapters?.[resumeChapter.id]?.progress ?? 0)}% through this chapter` : ''}{resumeProgress?.pendingSync ? ' · Saved on this device; sync pending' : ''}</p></div>{hasNewReleasedChapter(resumeBook.chapters, resumeProgress) && <p className="ww-library-update-badge">New chapter released</p>}<div className="ww-library-resume-actions"><a className="ww-library-resume-primary" href={libraryReadingHref(resumeBook, resumeChapter ? resumeIndex : null)}>Continue{resumeChapter ? ` chapter ${resumeIndex + 1}` : ' reading'}<BookOpenIcon className="w-4 h-4" /></a><a href={`/book/${encodeURIComponent(resumeBook.id)}`}>Story details</a><button type="button" className="ww-library-resume-secondary" aria-label={`Restart ${resumeBook.title}`} title="Restart reading progress" onClick={() => openLibraryAction('restart', resumeBook.id)}>Restart</button><button type="button" className="ww-library-resume-secondary" aria-label={`Remove ${resumeBook.title} from library`} title="Remove story from library" onClick={() => openLibraryAction('remove', resumeBook.id)}>Remove</button></div></div></section> : null;

    return (
        <div className="ww-reading-library-page ww-library-v2">
            <div className="ww-library-page-content">
                <header className="ww-library-heading-v2"><div><span className="ww-page-eyebrow">Your reading space</span><h1>Your library</h1><p>Your next chapter is right where you left it.</p></div><a href="/category"><BookOpenIcon className="w-4 h-4" />Discover stories</a></header>
                {!isProgressLoading && resumeCard}
                {loadError && <div role="alert" className="ww-library-error"><span>{loadError}</span><button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry</button></div>}
                {!isCreateShelfOpen && actionError && <div role="alert" className="ww-library-error"><span>{actionError}</span><button type="button" onClick={() => setActionError('')}>Dismiss</button></div>}
                <nav className="ww-library-status-tabs" aria-label="Reading status">{([{ id: 'reading', label: 'Reading', count: inProgressCount }, { id: 'saved', label: 'Saved', count: savedCount }, { id: 'finished', label: 'Finished', count: completedCount }, { id: 'caughtup', label: 'Caught up', count: caughtUpCount }, { id: 'updates', label: 'New chapters', count: updatesCount }, { id: 'all', label: 'All stories', count: allBooks.length }] as const).map(view => <button key={view.id} type="button" aria-pressed={activeView === view.id} className={activeView === view.id ? 'is-active' : ''} onClick={() => selectView(view.id)}>{view.label}<span>{isProgressLoading ? '…' : view.count}</span></button>)}</nav>
                <div className="ww-library-tools-v2"><label className="ww-library-filter-input"><SearchIcon className="w-4 h-4" /><span className="sr-only">Search your library</span><input value={query} onChange={event => setQuery(event.target.value)} maxLength={200} placeholder="Search your library" /></label><label className="ww-library-shelf-select"><span className="sr-only">Shelf</span><select value={activeShelf?.id ?? 'all'} onChange={event => setActiveShelfId(event.target.value)}>{navigationShelves.filter(shelf => shelf.id === activeShelfId || shelf.id === 'all' || shelf.name.toLocaleLowerCase().includes(shelfQuery.toLocaleLowerCase())).map(shelf => <option key={shelf.id} value={shelf.id}>{shelf.name} ({shelf.books.length}){customShelves.some(item => item.id === shelf.id) ? shelf.visibility === 'PUBLIC' ? ' · Public' : ' · Private' : ''}</option>)}</select></label><label className="ww-library-sort"><span className="sr-only">Sort</span><select value={sort} onChange={event => setSort(event.target.value as LibrarySort)}><option value="recent">Recently added</option><option value="title">Title A–Z</option><option value="progress">Reading progress</option></select></label><button type="button" className="ww-library-create-shelf" onClick={openCreateShelf}><PlusIcon className="w-4 h-4" />New shelf</button></div>
                {customShelves.length > 6 && <label className="ww-library-shelf-search">Find a shelf<input type="search" value={shelfQuery} onChange={event => setShelfQuery(event.target.value)} placeholder="Search shelf names" /></label>}
                <details className="ww-library-section-tools"><summary>Shelf tools</summary>
                {customShelves.some(shelf => shelf.id === activeShelfId) && <div className="ww-library-visibility"><p>{activeShelf.visibility === 'PUBLIC' ? 'Public shelf · Visible on your public profile.' : 'Private shelf · Visible only to you.'}</p><button type="button" disabled={bulkBusy} onClick={changeShelfVisibility}>{activeShelf.visibility === 'PUBLIC' ? 'Make private' : 'Share on public profile'}</button></div>}
                <div className="ww-library-organize"><button type="button" disabled={bulkBusy} aria-pressed={isOrganizing} onClick={() => { setIsOrganizing(value => !value); setSelectedBooks(new Set()); }}>{isOrganizing ? 'Done organizing' : 'Organize stories'}</button>{isOrganizing && <><span>{selectedBooks.size} selected · Up to 100</span><label>Shelf<select value={bulkShelfId} onChange={event => setBulkShelfId(event.target.value)}><option value="">Choose a shelf</option>{customShelves.map(shelf => <option key={shelf.id} value={shelf.id}>{shelf.name} · {shelf.visibility === 'PUBLIC' ? 'Public' : 'Private'}</option>)}</select></label><button type="button" disabled={!selectedBooks.size || !bulkShelfId || bulkBusy} onClick={() => organizeSelected('ADD')}>{bulkBusy ? 'Saving…' : 'Add to shelf'}</button><button type="button" disabled={!selectedBooks.size || !bulkShelfId || bulkBusy} onClick={() => organizeSelected('REMOVE')}>Remove from shelf</button></>}</div>
                </details>
                {actionStatus && <p className="ww-library-action-status" role="status">{actionStatus}</p>}
                <main>
                    {isProgressLoading ? <div className="ww-library-progress-loading" role="status"><span />Loading your reading place…</div> : <>

                        {shelfBooks.length > 0 ? <section className="ww-library-books-section"><div className="ww-library-results-heading"><h2>{resumeBook ? 'Also on your shelf' : activeView === 'saved' ? 'Saved for later' : activeView === 'finished' ? 'Stories you finished' : activeView === 'reading' ? 'Your reading shelf' : activeShelf?.name ?? 'All stories'}</h2><span>{shelfBooks.length} {shelfBooks.length === 1 ? 'story' : 'stories'}</span></div><div className={`ww-library-books-v2 ${activeView === 'saved' ? 'is-cover-grid' : ''}`}>{shelfBooks.slice(0, visibleBookCount).map(book => <LibraryBookCard key={book.id} book={book} progressInfo={allProgress[book.id]} onRemove={bookId => openLibraryAction('remove', bookId)} onRestart={bookId => openLibraryAction('restart', bookId)} selecting={isOrganizing} selected={selectedBooks.has(book.id)} onSelect={toggleSelectedBook} />)}</div>{visibleBookCount < shelfBooks.length && <button type="button" className="ww-library-show-more" onClick={() => setVisibleBookCount(count => count + 20)}>Show 20 more</button>}</section> : !resumeBook && <section className={`ww-library-empty-v2 ${allBooks.length === 0 ? 'is-empty-library' : ''}`}><img src="/design-v2/assets/met-436535.jpg" alt="A hillside beneath a swirling sky in a historical painting" /><div><span className="ww-page-eyebrow">Make room for a story</span><h2>{query ? 'No stories match your search.' : allBooks.length === 0 ? 'Your reading space starts here.' : activeView === 'reading' ? 'A new chapter is waiting.' : activeView === 'finished' ? 'Every story starts with a first page.' : 'This shelf is waiting for a story.'}</h2><p>{query ? 'Try a different title, author, or genre.' : activeView === 'reading' && savedCount > 0 ? 'Your saved stories are ready whenever you are. Start one and your reading place will appear here.' : 'Save stories you want to read, and return to your next chapter here.'}</p>{query ? <button type="button" onClick={() => setQuery('')}>Clear search</button> : activeView === 'reading' && savedCount > 0 ? <button type="button" onClick={() => selectView('saved')}>Explore your saved stories</button> : <a href="/category">Find your next story</a>}</div></section>}
                    </>}
                </main>
            </div>

            {isCreateShelfOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) closeCreateShelf(); }}><div ref={createShelfDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="create-shelf-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-dark-surface"><div className="mb-6 flex items-center justify-between"><div><span className="ww-page-eyebrow">Organize your reading</span><h2 id="create-shelf-title" className="mt-1 text-xl font-bold">Create a shelf</h2></div><button type="button" aria-label="Close create shelf dialog" disabled={isCreatingShelf} onClick={closeCreateShelf} className="grid min-h-11 min-w-11 place-items-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt"><XMarkIcon className="h-6 w-6" /></button></div><label className="block text-sm font-semibold">Shelf name<input autoFocus maxLength={60} disabled={isCreatingShelf} value={newShelfName} onChange={event => setNewShelfName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void createShelf(); }} placeholder="For example, Weekend reads" className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 outline-none focus:border-accent focus:bg-white dark:border-dark-border dark:bg-dark-surface-alt" /></label><fieldset className="ww-shelf-visibility-options" disabled={isCreatingShelf}><legend>Who can see this shelf?</legend><label><input type="radio" name="new-shelf-visibility" checked={newShelfVisibility === 'PRIVATE'} onChange={() => setNewShelfVisibility('PRIVATE')} />Private · Only you</label><label><input type="radio" name="new-shelf-visibility" checked={newShelfVisibility === 'PUBLIC'} onChange={() => setNewShelfVisibility('PUBLIC')} />Public · On your public profile</label></fieldset>{createShelfError && <p role="alert">{createShelfError}</p>}<div className="mt-6 flex gap-3"><button type="button" disabled={isCreatingShelf} onClick={closeCreateShelf} className="flex-1 rounded-xl bg-gray-100 py-3 font-bold dark:bg-dark-surface-alt">Cancel</button><button type="button" disabled={!newShelfName.trim() || isCreatingShelf} onClick={() => void createShelf()} className="flex-1 rounded-xl bg-accent py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{isCreatingShelf ? 'Creating…' : 'Create shelf'}</button></div></div></div>}

            <ConfirmDialog isOpen={!!libraryAction} error={libraryActionError} title={libraryAction?.kind === 'remove' ? 'Remove this book?' : 'Restart this book?'} message={libraryAction?.kind === 'remove' ? 'This removes the story from your library. You can save it again later.' : 'Your saved reading progress will return to the beginning.'} confirmLabel={libraryAction?.kind === 'remove' ? 'Remove book' : 'Restart progress'} processingLabel={libraryAction?.kind === 'remove' ? 'Removing…' : 'Restarting…'} isProcessing={libraryActionBusy} tone={libraryAction?.kind === 'remove' ? 'danger' : 'warning'} onCancel={() => { if (!libraryActionBusy) setLibraryAction(null); }} onConfirm={() => void runLibraryAction()} />
            <Footer />
        </div>
    );
};
