import '../styles/account-v2.css';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Book, User } from '../types';
import { BookCard } from '../components/BookCard';
import { Footer } from '../components/Footer';
import {
    BookOpenIcon,
    ClockIcon,
    Cog6ToothIcon,
    DocumentPlusIcon,
    InstagramIcon,
    PlusIcon,
    ShareIcon,
    ThreadsIcon,
    TrophyIcon,
    TwitterIcon,
    UserGroupIcon,
} from '../components/icons/Icons';
import { AuthorShareModal } from '../components/AuthorShareModal';
import { ConnectionsModal } from '../components/ConnectionsModal';
import { ResilientImage } from '../components/ResilientImage';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { readOptionalValue } from '../utils/optionalStorage';
import { countLabel, profileSocialLink, profileWebsiteLink } from '../utils/profilePresentation';
import * as api from '../api/client';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { hasAuthorBioMarkup } from '../utils/authorBio';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

const StatCard: React.FC<{
    icon: React.ReactNode;
    value: string | number;
    label: string;
    subLabel?: string;
    onClick?: () => void;
    buttonRef?: React.Ref<HTMLButtonElement>;
}> = ({ icon, value, label, subLabel, onClick, buttonRef }) => {
    const content = (
        <>
            <div>
                <div className="mb-3 text-accent">{icon}</div>
                <p className="font-sans text-3xl font-bold tracking-tight text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{value}</p>
            </div>
            <div>
                <p className={`text-sm font-medium text-text-body dark:text-dark-text-body ${onClick ? 'underline underline-offset-2' : ''}`}>{label}</p>
                {subLabel && <small className="mt-1 block text-xs text-text-body dark:text-dark-text-body">{subLabel}</small>}
            </div>
        </>
    );
    const className = `ww-profile-stat-card h-full w-full rounded-2xl bg-background p-6 text-left dark:bg-dark-surface-alt ${onClick ? 'cursor-pointer transition-colors hover:bg-gray-100 dark:hover:bg-dark-surface' : ''}`;
    return onClick
        ? <button ref={buttonRef} type="button" aria-haspopup="dialog" className={className} onClick={onClick}>{content}</button>
        : <div className={className}>{content}</div>;
};

const profileCount = (value: unknown) => {
    const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
};
const profileCountLabel = (value: unknown) => profileCount(value)?.toLocaleString() ?? 'Unavailable';

const formatReadingTime = (value: unknown, totalWordsRead: unknown) => {
    const rawMinutes = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    if (typeof rawMinutes !== 'number' || !Number.isFinite(rawMinutes) || rawMinutes < 0 || rawMinutes > Number.MAX_SAFE_INTEGER) return 'Unavailable';
    // The profile API rounds down to whole minutes at 250 words per minute.
    const words = profileCount(totalWordsRead);
    const roundedShortRead = rawMinutes === 0 && words !== null && words > 0 && words < 250;
    if (roundedShortRead || (rawMinutes > 0 && rawMinutes < 1)) return `Less than ${(1).toLocaleString()} min`;
    const minutes = Math.floor(rawMinutes);
    if (minutes === 0) return `${(0).toLocaleString()}m`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours > 0 ? `${hours.toLocaleString()}h ${mins.toLocaleString()}m` : `${mins.toLocaleString()}m`;
};

export const ProfilePage: React.FC<{ user: User; onOwnUnfollow?: (targetId: string) => void }> = ({ user, onOwnUnfollow }) => {
    const [portfolioSnapshot, setPortfolioSnapshot] = useState<{ ownerId: string; books: Book[] } | null>(null);
    const writtenBooks = portfolioSnapshot?.ownerId === user.id ? portfolioSnapshot.books : [];
    const [portfolioLoading, setPortfolioLoading] = useState(true);
    const readerLevel = typeof user.stats?.readerLevel === 'string' ? user.stats.readerLevel.trim() : '';
    const profileName = (typeof user.name === 'string' && decodeDisplayEntities(user.name).trim()) || 'Your profile';
    type ConnectionList = 'followers' | 'following';
    const resumeOwnConnectionVisit = useRef<{ targetId: string; query: string; keyboard: boolean } | undefined>(undefined);
    const [restoredConnections] = useState<ConnectionList | null>(() => {
        if (typeof window === 'undefined' || window.location.pathname !== '/profile' || !isCurrentHistoryTraversal()) return null;
        const saved = readHistoryState().wordWeftOwnConnections;
        if (saved?.viewerId !== user.id || (saved.list !== 'followers' && saved.list !== 'following')) return null;
        if (saved.visit && typeof saved.visit.targetId === 'string' && typeof saved.visit.query === 'string' && typeof saved.visit.keyboard === 'boolean') {
            resumeOwnConnectionVisit.current = saved.visit;
        }
        return saved.list;
    });
    const [connectionList, setConnectionList] = useState<{ viewerId: string; list: ConnectionList } | null>(
        () => restoredConnections ? { viewerId: user.id, list: restoredConnections } : null,
    );
    const connectionModalType = connectionList?.viewerId === user.id ? connectionList.list : null;
    const followersTrigger = useRef<HTMLButtonElement>(null);
    const followingTrigger = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        // Give the ordinary dialog focus trap a real return target on a newly restored page.
        if (restoredConnections && document.activeElement === document.body) {
            (restoredConnections === 'followers' ? followersTrigger : followingTrigger).current?.focus({ preventScroll: true });
        }
    }, [restoredConnections]);
    useEffect(() => {
        if (window.location.pathname === '/profile' && readHistoryState().wordWeftOwnConnections?.viewerId === user.id) {
            updateHistoryState({ wordWeftOwnConnections: undefined });
        }
    }, [user.id]);
    const setConnectionModalType = (list: ConnectionList | null) => setConnectionList(list ? { viewerId: user.id, list } : null);
    const publicPreviewLink = useRef<HTMLAnchorElement>(null);
    const profileVisibilityLink = useRef<HTMLAnchorElement>(null);
    const editProfileLink = useRef<HTMLAnchorElement>(null);
    const genreLinks = useRef<HTMLDivElement>(null);
    const openFavoriteGenre = (event: React.MouseEvent<HTMLAnchorElement>, genre: string) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const path = event.currentTarget.getAttribute('href');
        if (!path) return;
        event.preventDefault();
        const entryId = readHistoryState().wordWeftEntryId;
        if (entryId && event.detail === 0 && document.activeElement === event.currentTarget) {
            updateHistoryState({ wordWeftProfilePreviewReturn: { viewerId: user.id, entryId, genre } });
        }
        navigatePath(path);
    };
    useEffect(() => {
        if (window.location.pathname !== '/profile' || !isCurrentHistoryTraversal()) return;
        const history = readHistoryState();
        const saved = history.wordWeftProfilePreviewReturn;
        if (!saved || saved.viewerId !== user.id || saved.entryId !== history.wordWeftEntryId) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftProfilePreviewReturn: null });
            const link = typeof saved.genre === 'string'
                ? Array.from(genreLinks.current?.querySelectorAll<HTMLAnchorElement>('a[data-profile-genre]') ?? [])
                    .find(candidate => candidate.dataset.profileGenre === saved.genre)
                : saved.visibility === true ? profileVisibilityLink.current
                : saved.edit === true ? editProfileLink.current : publicPreviewLink.current;
            if (!link || document.activeElement !== document.body) return;
            link.focus({ preventScroll: true });
            const bounds = link.getBoundingClientRect();
            if (bounds.top < 96 || bounds.bottom > window.innerHeight - 56) {
                link.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [user.id]);
    const [isShareOpen, setIsShareOpen] = useState(false);
    const [profileLoadError, setProfileLoadError] = useState('');
    const [portfolioIncomplete, setPortfolioIncomplete] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const portfolioHeading = useRef<HTMLHeadingElement>(null);
    const portfolioRetryButton = useRef<HTMLButtonElement>(null);
    const ownPublishedGrid = useRef<HTMLDivElement>(null);
    const ownProfileHeading = useRef<HTMLHeadingElement>(null);
    const rememberOwnPublishedStory = (event: React.MouseEvent<HTMLDivElement>, shelfId?: string) => {
        if (event.defaultPrevented || event.button !== 0 || event.detail !== 0 || event.altKey || event.ctrlKey
            || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('h3 a[href^="/book/"]');
        const href = link?.getAttribute('href');
        const entryId = readHistoryState().wordWeftEntryId;
        if (!link || !href || !entryId || document.activeElement !== link) return;
        updateHistoryState({ wordWeftOwnPublishedReturn: { viewerId: user.id, entryId, href, shelfId } });
        flushHistoryState();
    };
    useEffect(() => {
        if (window.location.pathname !== '/profile' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftOwnPublishedReturn;
        if (!saved || saved.viewerId !== user.id || saved.entryId !== state.wordWeftEntryId || (portfolioLoading && typeof saved.shelfId !== 'string')) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftOwnPublishedReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active !== ownProfileHeading.current && active?.id !== 'main-content') return;
            const grid = typeof saved.shelfId === 'string'
                ? Array.from(readingHeading.current?.closest('section')?.querySelectorAll<HTMLDivElement>('[data-profile-shelf-grid]') ?? [])
                    .find(element => element.dataset.profileShelfGrid === saved.shelfId)
                : ownPublishedGrid.current;
            const target = Array.from(grid?.querySelectorAll<HTMLAnchorElement>('h3 a[href^="/book/"]') ?? [])
                .find(link => link.getAttribute('href') === saved.href) ?? (saved.shelfId !== undefined ? readingHeading.current : portfolioHeading.current);
            if (!target) return;
            target.focus({ preventScroll: true });
            const box = target.getBoundingClientRect();
            const top = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 68;
            const dock = document.querySelector('.v2-bottom-nav');
            const bottom = dock?.getClientRects().length ? dock.getBoundingClientRect().top : window.innerHeight;
            if (box.top < top || box.bottom > bottom) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [portfolioLoading, user.id]);
    const retryOwner = useRef<string | null>(null);
    const readingHeading = useRef<HTMLHeadingElement>(null);
    const readerRetryButton = useRef<HTMLButtonElement>(null);
    const readerRetryOwner = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (readerRetryOwner.current === null) return;
        if (readerRetryOwner.current !== user.id) { readerRetryOwner.current = null; return; }
        if (portfolioLoading) return;
        readerRetryOwner.current = null;
        if (document.activeElement !== readingHeading.current) return;
        const target = profileLoadError ? readerRetryButton.current : portfolioHeading.current;
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [portfolioLoading, profileLoadError, user.id]);
    useLayoutEffect(() => {
        if (retryOwner.current === null) return;
        if (retryOwner.current !== user.id) { retryOwner.current = null; return; }
        if (portfolioLoading) return;
        retryOwner.current = null;
        if (document.activeElement !== portfolioHeading.current) return;
        const target = (profileLoadError || portfolioIncomplete) ? portfolioRetryButton.current : portfolioHeading.current;
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [portfolioLoading, profileLoadError, portfolioIncomplete, user.id]);
    const retryPortfolio = (event: React.MouseEvent<HTMLButtonElement>) => {
        retryOwner.current = event.detail === 0 && document.activeElement === event.currentTarget ? user.id : null;
        if (retryOwner.current !== null) {
            portfolioHeading.current?.focus({ preventScroll: true });
            portfolioHeading.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
        setPortfolioLoading(true);
        setLoadAttempt(attempt => attempt + 1);
    };

    const [intent] = useState(() => readOptionalValue(`ww_userRole:${user.id}`));
    const hasPrivateDrafts = user.writtenBooks?.some(book => book?.publicationStatus === 'draft') ?? false;
    const isOutsideDiscovery = (book: Book) => (book as Book & { isDiscoverable?: unknown }).isDiscoverable === false;
    const expectedPortfolioStories = useMemo(() => (user.writtenBooks ?? [])
        .filter(book => book?.publicationStatus === 'published' && !isOutsideDiscovery(book)), [user.writtenBooks]);
    const knownPublishedIds = useMemo(() => expectedPortfolioStories
        .filter(book => typeof book.id === 'string' && book.id.trim())
        .map(book => book.id), [expectedPortfolioStories]);
    const hasKnownPublishedWork = expectedPortfolioStories.length > 0;
    const hasPublishedOutsidePortfolio = user.writtenBooks?.some(book =>
        book?.publicationStatus === 'published' && isOutsideDiscovery(book)) ?? false;
    const showKnownPortfolioRecovery = hasKnownPublishedWork && (portfolioLoading || !!profileLoadError);
    const writingProfile = writtenBooks.length > 0 || hasPrivateDrafts || hasPublishedOutsidePortfolio
        || showKnownPortfolioRecovery || intent === 'writer' || intent === 'both';
    const publicShelves = user.library.filter(shelf => shelf.visibility === 'PUBLIC').map(shelf => {
        const uniqueStories = new Map<string, { sourceId: string; story: Book }>();
        for (const book of shelf.books) {
            if (!book || book.publicationStatus !== 'published' || typeof book.id !== 'string') continue;
            const id = book.id.trim();
            if (!id) continue;
            const previous = uniqueStories.get(id);
            if (!previous || (previous.sourceId !== id && book.id === id)) {
                uniqueStories.set(id, { sourceId: book.id, story: book.id === id ? book : { ...book, id } });
            }
        }
        return {
            ...shelf,
            incompleteBooks: shelf.books.some(book => !book || typeof book.id !== 'string' || !book.id.trim()
                || book.publicationStatus !== 'published' && book.publicationStatus !== 'draft'),
            books: Array.from(uniqueStories.values(), item => item.story),
        };
    });
    const genreLabels = new Map<string, { value: string; label: string }>();
    if (Array.isArray(user.favoriteGenres)) for (const raw of user.favoriteGenres) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const label = decodeDisplayEntities(raw).trim();
        if (!label) continue;
        const key = label.normalize('NFC').toLocaleLowerCase();
        if (!genreLabels.has(key)) genreLabels.set(key, { value: raw, label });
    }
    const favoriteGenres = [...genreLabels.values()];
    const website = profileWebsiteLink(user.website);
    const rawBio = typeof user.bio === 'string' ? user.bio.trim() : '';
    const bio = hasAuthorBioMarkup(rawBio)
        ? manuscriptPlainText(rawBio) : decodeDisplayEntities(rawBio);
    const profileLocation = typeof user.location === 'string' ? decodeDisplayEntities(user.location).trim() : '';
    const twitterLink = profileSocialLink('twitter', user.socials?.twitter);
    const instagramLink = profileSocialLink('instagram', user.socials?.instagram);
    const threadsLink = profileSocialLink('threads', user.socials?.threads);
    const profileJoinDate = typeof user.joinDate === 'string' ? user.joinDate.trim() : '';
    const recordedJoinDay = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(profileJoinDate)?.[0];
    const recordedJoinDayUtc = recordedJoinDay ? new Date(`${recordedJoinDay}T00:00:00Z`) : null;
    // Reject impossible calendar days instead of letting the browser roll them into the next month.
    const validRecordedJoinDay = !recordedJoinDayUtc || (Number.isFinite(recordedJoinDayUtc.getTime())
        && recordedJoinDayUtc.toISOString().slice(0, 10) === recordedJoinDay);
    // A bare number is not a date; browsers may otherwise invent a month and year.
    const joinedAt = new Date(!validRecordedJoinDay || /^\d+$/.test(profileJoinDate) ? '' : profileJoinDate);
    // A saved month or day is a calendar value, not midnight in the viewer's time zone.
    const joinedDateIsCalendarDate = /^\d{4}-\d{2}(?:-\d{2})?$/.test(profileJoinDate);
    const joinedTimestamp = joinedAt.getTime();
    const today = new Date();
    // Compare date-only records with the viewer’s current calendar day, not UTC’s day.
    const latestJoin = joinedDateIsCalendarDate
        ? Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
        : today.getTime() + 60_000;
    const joinedDateLabel = profileJoinDate && Number.isFinite(joinedTimestamp) && joinedTimestamp <= latestJoin
        ? joinedAt.toLocaleDateString(undefined, { year: 'numeric', month: 'long', timeZone: joinedDateIsCalendarDate ? 'UTC' : undefined })
        : null;
    const joinedMonth = !joinedDateLabel ? null : joinedDateIsCalendarDate ? profileJoinDate.slice(0, 7)
        : `${String(joinedAt.getFullYear()).padStart(4, '0')}-${String(joinedAt.getMonth() + 1).padStart(2, '0')}`;

    useEffect(() => {
        let active = true;
        setPortfolioLoading(true);
        setProfileLoadError('');
        setPortfolioIncomplete(false);
        api.getBooksByAuthor(user.id)
            .then(books => {
                if (!active) return;
                const readable = [...new Map(books.filter(book => book && typeof book.id === 'string'
                    && book.id.trim() && book.publicationStatus === 'published' && !isOutsideDiscovery(book)).map(book => [book.id, book] as const)).values()];
                const statusConfirmed = new Set(books.filter(book => book && typeof book.id === 'string'
                    && (book.publicationStatus === 'published' || book.publicationStatus === 'draft')).map(book => book.id));
                const unreadableRow = books.some(book => !book || typeof book.id !== 'string' || !book.id.trim()
                    || (book.publicationStatus !== 'published' && book.publicationStatus !== 'draft'));
                const incomplete = unreadableRow || (hasKnownPublishedWork && knownPublishedIds.length === 0)
                    || knownPublishedIds.some(id => !statusConfirmed.has(id));
                if (!readable.length && incomplete) {
                    setProfileLoadError(unreadableRow ? 'WordWeft couldn’t confirm your published work from this list. Try loading it again.' : 'Your published stories are missing from this list. Try loading them again.');
                    return;
                }
                setPortfolioIncomplete(incomplete);
                setPortfolioSnapshot({ ownerId: user.id, books: readable });
            })
            .catch(() => {
                if (active) setProfileLoadError('Your published stories could not be loaded.');
            }).finally(() => { if (active) setPortfolioLoading(false); });
        return () => { active = false; };
    }, [user.id, loadAttempt, knownPublishedIds, hasKnownPublishedWork]);

    return (
        <div className="account-v2-profile ww-profile-page">
            <header className="ww-profile-hero relative overflow-hidden border-b border-gray-200/80 bg-white dark:border-dark-border dark:bg-dark-surface">
                <div className="ww-account-profile-banner"><img src="/design-v2/assets/met-45294.jpg" alt="" /></div>
                <div className="ww-profile-hero-inner container relative z-10 mx-auto px-6 py-12">
                    <span className="ww-page-eyebrow">Your profile</span>
                    <div className="ww-profile-identity mt-5 flex flex-col items-start gap-8 md:flex-row">
                        <div className="ww-profile-avatar relative shrink-0">
                            <ResilientImage src={user.avatarUrl} alt="" aria-hidden="true" fallbackLabel={profileName} className="h-32 w-32 rounded-3xl border-4 border-white object-cover shadow-lifted dark:border-dark-surface" />
                            {readerLevel && <div className="absolute -bottom-3 start-0 max-w-36 rounded-xl bg-white p-1.5 shadow-md dark:bg-dark-surface">
                                <bdi dir="auto" className="block rounded-lg bg-[#EAF1ED] px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-yellow-900 [overflow-wrap:anywhere]">{readerLevel}</bdi>
                            </div>}
                        </div>

                        <div className="ww-profile-info w-full flex-1">
                            <div className="flex flex-col gap-5 md:flex-row md:justify-between">
                                <div className="min-w-0">
                                    <h1 ref={ownProfileHeading} dir="auto" className="mb-2 break-words font-sans text-4xl font-extrabold text-text-rich dark:text-dark-text-rich">{profileName}</h1>
                                    <p dir="auto" className="max-w-2xl whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext] text-lg leading-relaxed text-text-body dark:text-dark-text-body">{bio || 'Tell readers what you write and what keeps you turning pages.'}</p>
                                    <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-gray-500 dark:text-gray-400">
                                        {joinedDateLabel && joinedMonth && <p>Joined <time dateTime={joinedMonth}>{joinedDateLabel}</time></p>}
                                        {profileLocation && <p className="min-w-0 max-w-full [overflow-wrap:anywhere]">Based in <bdi dir="auto">{profileLocation}</bdi></p>}
                                        {website && <a href={website.href} target="_blank" rel="noopener noreferrer" className="max-w-full break-all text-accent transition-colors hover:text-primary hover:underline dark:text-[var(--account-umber)] dark:hover:text-[var(--ww-brand-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[760px]:inline-block max-[760px]:min-h-11 max-[760px]:py-3">{website.label} <span className="whitespace-nowrap text-xs">(new tab)</span></a>}
                                    </div>
                                    <div className="mt-6 flex flex-wrap items-center gap-3">
                                        {twitterLink && <a href={twitterLink} target="_blank" rel="noreferrer" aria-label="Open X profile (new tab)" className="ww-profile-social"><TwitterIcon className="h-5 w-5" /></a>}
                                        {instagramLink && <a href={instagramLink} target="_blank" rel="noreferrer" aria-label="Open Instagram profile (new tab)" className="ww-profile-social"><InstagramIcon className="h-5 w-5" /></a>}
                                        {threadsLink && <a href={threadsLink} target="_blank" rel="noreferrer" aria-label="Open Threads profile (new tab)" className="ww-profile-social"><ThreadsIcon className="h-5 w-5" /></a>}
                                        {!!favoriteGenres.length && <div ref={genreLinks} className="ww-profile-genres flex min-w-0 max-w-full flex-wrap gap-2 border-l border-gray-200 pl-4 dark:border-dark-border">{favoriteGenres.map(genre => <a key={genre.label} data-profile-genre={genre.label} href={`/genre/${encodeURIComponent(genre.value)}`} onClick={event => openFavoriteGenre(event, genre.label)} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere] max-[640px]:inline-flex max-[640px]:min-h-11 max-[640px]:min-w-11 max-[640px]:items-center max-[640px]:justify-center rounded-md bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-700 hover:text-accent dark:bg-dark-surface-alt dark:text-gray-400"><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{genre.label}</bdi></a>)}</div>}
                                    </div>
                                </div>

                                <div className="ww-profile-actions flex shrink-0 gap-2 self-start">
                                    <a ref={editProfileLink} href="/edit-profile" onClick={event => {
                                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                        const entryId = readHistoryState().wordWeftEntryId;
                                        updateHistoryState({ wordWeftProfilePreviewReturn: event.detail === 0 && document.activeElement === event.currentTarget && entryId ? { viewerId: user.id, entryId, edit: true } : null });
                                    }} className="flex items-center gap-2 rounded-xl bg-gray-100 px-5 py-2.5 text-sm font-bold transition-colors hover:bg-gray-200 dark:bg-dark-surface-alt dark:hover:bg-dark-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><Cog6ToothIcon className="h-4 w-4" /> Edit profile</a>
                                    <button type="button" onClick={() => setIsShareOpen(true)} className="flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-bold text-white shadow-md transition-colors hover:bg-primary"><ShareIcon className="h-4 w-4" /> Share profile</button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="ww-profile-stats mt-12 grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-5">
                        <StatCard icon={<TrophyIcon className="h-6 w-6" />} value={readerLevel || 'Unavailable'} label="Reader rank" subLabel={readerLevel ? "Based on words read" : undefined} />
                        <StatCard icon={<ClockIcon className="h-6 w-6" />} value={formatReadingTime(user.stats?.readingTimeMinutes, user.stats?.totalWordsRead)} label="Estimated reading time" />
                        <StatCard icon={<DocumentPlusIcon className="h-6 w-6" />} value={profileCountLabel(user.stats?.totalWordsRead)} label="Words read" />
                        <StatCard icon={<UserGroupIcon className="h-6 w-6" />} value={profileCountLabel(user.followersCount)} label={profileCount(user.followersCount) === 1 ? "Follower" : "Followers"} buttonRef={followersTrigger} onClick={() => setConnectionModalType('followers')} />
                        <StatCard icon={<UserGroupIcon className="h-6 w-6" />} value={profileCountLabel(user.followingCount)} label="Following" buttonRef={followingTrigger} onClick={() => setConnectionModalType('following')} />
                    </div>
                </div>
            </header>

            {profileLoadError && !writingProfile && <div role="alert" className="container mx-auto mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/5 px-5 py-3 text-sm text-danger"><span id="your-profile-stories-error">{profileLoadError}</span><button ref={readerRetryButton} type="button" aria-describedby="your-profile-stories-error" className="inline-flex min-h-11 items-center rounded-md px-2 font-bold underline focus-visible:outline focus-visible:outline-2" onClick={event => {
                readerRetryOwner.current = event.detail === 0 && document.activeElement === event.currentTarget ? user.id : null;
                if (readerRetryOwner.current !== null) readingHeading.current?.focus();
                setLoadAttempt(attempt => attempt + 1);
            }}>Retry</button></div>}

            <div className="container mx-auto px-4 py-10 sm:px-6">
                <section aria-labelledby="reading-profile-heading" className="mb-10"><div className="ww-profile-section-head"><div><span>Your reading identity</span><h2 id="reading-profile-heading" ref={readingHeading} tabIndex={-1} className="focus-visible:!outline focus-visible:outline-2 focus-visible:outline-offset-2">Stories you choose to share</h2><p>Your reading history and chapter progress stay private. Visitors can see shelves you mark public and, if you turn on public reading statistics, totals like time spent reading.</p></div><a ref={publicPreviewLink} href={`/author/${encodeURIComponent(user.id)}?preview=shelves`} onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const entryId = readHistoryState().wordWeftEntryId;
                    updateHistoryState({ wordWeftProfilePreviewReturn: event.detail === 0 && document.activeElement === event.currentTarget && entryId ? { viewerId: user.id, entryId } : null });
                }} className="inline-flex min-h-11 items-center rounded font-semibold text-accent dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Preview public shelves →</a></div>{publicShelves.length ? publicShelves.map(shelf => <div key={shelf.id} className="mb-8"><h3 className="font-sans text-xl mb-4 break-words"><bdi dir="auto">{(typeof shelf.name === 'string' ? decodeDisplayEntities(shelf.name).trim() : '') || 'Untitled public shelf'}</bdi> · {countLabel(shelf.books.length, 'story', 'stories')}{shelf.incompleteBooks && ' shown'}</h3>{shelf.incompleteBooks && <p className="mb-3 text-sm">Some stories’ publication status couldn’t be confirmed, so they aren’t shown here.</p>}{shelf.books.length === 0 && !shelf.incompleteBooks && <p className="mb-3 text-sm text-text-body dark:text-dark-text-body">This shelf has no published stories to show. <a href="/library" className="inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Manage shelves in Library</a></p>}<div data-profile-shelf-grid={shelf.id} onClickCapture={event => rememberOwnPublishedStory(event, shelf.id)} className="ww-account-story-grid grid grid-cols-2 md:grid-cols-5 gap-6">{shelf.books.map(book => <BookCard key={book.id} book={book} mobileGenreBelowCover coverTabStop={false} onClick={() => { window.location.hash = `/book/${book.id}`; }} />)}</div></div>) : <div className="ww-profile-empty"><BookOpenIcon className="h-11 w-11" /><h3>Make your profile a little more you.</h3><p>In Library, open an existing custom shelf and choose Share on public profile under Shelf tools. Or choose Public when creating a new shelf.</p><a href="/library" className="ww-profile-action-link">Open your library</a></div>}<div className="mt-4 flex flex-wrap items-center gap-x-2 text-sm"><p>{user.publicReadingStats === true ? 'Your reading statistics are public.' : user.publicReadingStats === false ? 'Your reading statistics are private.' : 'WordWeft couldn’t confirm whether your reading statistics are public.'}</p><a ref={profileVisibilityLink} href="/edit-profile?section=security" onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const entryId = readHistoryState().wordWeftEntryId;
                    updateHistoryState({ wordWeftProfilePreviewReturn: event.detail === 0 && document.activeElement === event.currentTarget && entryId ? { viewerId: user.id, entryId, visibility: true } : null });
                }} className="inline-flex min-h-11 items-center rounded font-semibold text-accent dark:text-dark-text-rich underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Manage profile visibility</a></div></section>
                {writingProfile && <section aria-labelledby="portfolio-heading">
                    <div className="ww-profile-section-head">
                        <div><span>Written by you</span><h2 id="portfolio-heading" ref={portfolioHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your published work</h2><p>This is the work readers see when they visit your portfolio.</p></div>
                        <a href="/write/book/create" className="ww-profile-action-link"><PlusIcon className="h-4 w-4" /> New story</a>
                    </div>
                    {!portfolioLoading && !profileLoadError && portfolioIncomplete && <div className="ww-section-retry">
                        <p id="your-profile-portfolio-partial" role="status">Some of your published stories couldn’t be verified in this list. The stories that loaded are shown below.</p>
                        <button ref={portfolioRetryButton} type="button" aria-describedby="your-profile-portfolio-partial" className="v2-button secondary" onClick={retryPortfolio}>Retry published work</button>
                    </div>}
                    {portfolioLoading ? <p role="status" className="py-8 text-sm">{writtenBooks.length ? 'Checking for more published stories. Previously loaded stories are still shown below.' : 'Loading your published work…'}</p>
                    : profileLoadError ? <div role="alert" className="rounded-xl border border-danger/30 px-4 py-3 text-sm text-danger"><p id="your-profile-portfolio-error">{writtenBooks.length ? 'Couldn’t refresh your published stories. Previously loaded stories are still shown below.' : profileLoadError}</p><button ref={portfolioRetryButton} type="button" aria-describedby="your-profile-portfolio-error" className="min-h-11 font-bold underline" onClick={retryPortfolio}>Retry published work</button></div> : null}
                    {writtenBooks.length > 0 ? <div ref={ownPublishedGrid} onClickCapture={event => rememberOwnPublishedStory(event)} className="ww-account-story-grid grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">{writtenBooks.map(book => <BookCard key={book.id} book={book} mobileGenreBelowCover coverTabStop={false} onClick={() => { window.location.hash = `/book/${book.id}`; }} />)}</div> : portfolioLoading || profileLoadError ? null : hasPublishedOutsidePortfolio ? <div className="ww-profile-empty"><BookOpenIcon className="h-11 w-11" /><h3>No published stories are shown here.</h3><p>Some of your published work is outside this view. You can find all of your work in Studio.</p><a className="ww-profile-action-link" href="/write?view=stories">Open writer studio</a></div> : <div className="ww-profile-empty"><BookOpenIcon className="h-11 w-11" /><h3>{hasPrivateDrafts ? 'Your drafts are still private.' : 'Your portfolio is ready for its first story.'}</h3><p>{hasPrivateDrafts ? 'You can return to them in Studio. They won’t appear on your public profile until you publish.' : 'Publish a story and it will appear here automatically.'}</p><a className="ww-profile-action-link" href={hasPrivateDrafts ? "/write?view=stories" : "/write"}>{hasPrivateDrafts ? 'Find your drafts in Studio' : 'Open writer studio'}</a></div>}
                </section>}
            </div>

            <ConnectionsModal isOpen={!!connectionModalType} onClose={() => { resumeOwnConnectionVisit.current = undefined; setConnectionModalType(null); }} resumeVisit={resumeOwnConnectionVisit.current} title={connectionModalType === 'followers' ? 'Followers' : 'Following'} userId={user.id} viewerId={user.id} type={connectionModalType || 'followers'} reportedTotal={profileCount(connectionModalType === 'following' ? user.followingCount : user.followersCount)} onOwnUnfollow={onOwnUnfollow} onOpenProfile={visit => {
                if (connectionModalType && window.location.pathname === '/profile') {
                    updateHistoryState({ wordWeftOwnConnections: { viewerId: user.id, list: connectionModalType, visit } });
                }
            }} />
            <AuthorShareModal isOpen={isShareOpen} onClose={() => setIsShareOpen(false)} author={user} authorBooks={writtenBooks} authorBooksIncomplete={portfolioIncomplete} onRetryAuthorBooks={() => setLoadAttempt(value => value + 1)} authorBooksStatus={portfolioLoading ? 'loading' : profileLoadError ? 'error' : 'ready'} />
            <Footer />
        </div>
    );
};
