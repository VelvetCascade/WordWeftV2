import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookMarked, BookOpen, CalendarDays, Check, CircleHelp, Clock, Send, Target } from 'lucide-react';
import type { Book, GenreEvent, ReadingChallenge, User } from '../types';
import * as api from '../api/client';
import { Footer } from '../components/Footer';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import '../styles/support-v2.css';

const estimatedMinutesGuidance = 'Finish chapters to earn estimated reading minutes. WordWeft estimates from words in finished chapters, not time on the page.';

const isChallengeCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const revealRefreshedHeading = (heading: HTMLHeadingElement | null, trigger: HTMLButtonElement | null) => {
    if (!heading || !trigger || document.activeElement !== trigger) return;
    heading.focus({ preventScroll: true });
    requestAnimationFrame(() => {
        if (document.activeElement !== heading || !heading.isConnected) return;
        const bounds = heading.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
};
const normalizeChallengeCount = (value: unknown): number | null => {
    const parsed = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    return isChallengeCount(parsed) ? parsed : null;
};
const challengePercentFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });
const challengePercentLabel = (percent: number) => percent > 0 && percent < 0.01 ? `Less than ${challengePercentFormat.format(0.0001)}`
    : percent > 99 && percent < 100 ? `More than ${challengePercentFormat.format(0.99)}` : challengePercentFormat.format(percent / 100);
const confirmedChallengeMembership = (value: unknown) => value === true || value === 'true';
const confirmedChallengeNonMembership = (value: unknown) => value === false || value === 'false';
const hasCompletedChallenge = (challenge: ReadingChallenge) => confirmedChallengeMembership(challenge.completed);
const hasJoinedChallenge = (challenge: ReadingChallenge) => confirmedChallengeMembership(challenge.joined) || hasCompletedChallenge(challenge);
const challengeProgressLabel = (challenge: ReadingChallenge, showsPercentage: boolean) => {
    const unit = challenge.metric === 'minutes' ? 'estimated reading minute'
        : challenge.metric === 'chapters' ? 'chapter' : challenge.metric === 'books' ? 'book' : null;
    const quantity = (value: number) => unit
        ? `${value.toLocaleString()} ${value === 1 ? unit : unit + 's'}`
        : `${value.toLocaleString()} · Unit unavailable`;
    const goal = isChallengeCount(challenge.target) && challenge.target > 0 ? quantity(challenge.target) : null;
    if (!hasJoinedChallenge(challenge)) return goal ? `Goal: ${goal}` : 'Goal unavailable';
    if (!isChallengeCount(challenge.progress)) {
        const missing = showsPercentage ? 'Exact amount' : 'Progress';
        return goal ? `${missing} unavailable · Goal: ${goal}` : `${missing} and goal unavailable`;
    }
    return goal ? `${challenge.progress.toLocaleString()} of ${goal}` : `${quantity(challenge.progress)} · Goal unavailable`;
};

type DisplayEventTiming = GenreEvent['timing'] | 'unknown';
const eventFloatingDate = (value: string) => {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/u);
    return match?.[1] ?? null;
};
const parseEventTime = (value: unknown, allowDateOnly = false): number => {
    const { releaseCalendarDate, nextReleaseTime } = storyReleasePresentation(value);
    return allowDateOnly && releaseCalendarDate ? releaseCalendarDate.getTime() : nextReleaseTime;
};
const eventTimingAt = (event: GenreEvent, now: number): DisplayEventTiming => {
    if (event.timing !== 'active' && event.timing !== 'ended' && event.timing !== 'upcoming') return 'unknown';
    const start = storyReleasePresentation(event.startAt), end = storyReleasePresentation(event.endAt);
    const starts = start.nextReleaseTime, ends = end.nextReleaseTime;
    if (Number.isFinite(starts) && Number.isFinite(ends) && ends < starts) return 'unknown';
    // Calendar dates can establish order without inventing a time zone or time of day.
    if (start.releaseCalendarDate && end.releaseCalendarDate && end.releaseCalendarDate < start.releaseCalendarDate) return 'unknown';
    const startMonth = eventMonthKey(event.startAt), endMonth = eventMonthKey(event.endAt);
    if (startMonth && endMonth && endMonth < startMonth) return 'unknown';
    // Date- and month-only cutoffs are certain only once they have passed in every time zone.
    const confirmedCutoff = Number.isFinite(ends) ? ends : eventCalendarEnd(event.endAt);
    if (Boolean(startMonth) !== Boolean(endMonth)) {
        // Mixed precision can still prove an inversion. Allow any time zone:
        // a calendar opening may start at midnight UTC+14; calendar cutoff is already UTC−12.
        const earliestOpening = Number.isFinite(starts) ? starts : (startMonth
            ? Date.parse(`${startMonth}-01T00:00:00Z`) : start.releaseCalendarDate?.getTime() ?? NaN) - 14 * 3_600_000;
        if (Number.isFinite(earliestOpening) && Number.isFinite(confirmedCutoff) && confirmedCutoff < earliestOpening) return 'unknown';
    }
    if (event.timing === 'ended' || Number.isFinite(confirmedCutoff) && now >= confirmedCutoff) return 'ended';
    const earliestStart = earliestEventStart(event.startAt);
    if (event.timing === 'upcoming' || Number.isFinite(earliestStart) && now < earliestStart) return 'upcoming';
    return 'active';
};

const openingKey = (event: GenreEvent) => JSON.stringify([event.id, event.startAt]);

const eventMonthKey = (value: unknown) =>
    typeof value === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(value.trim()) ? value.trim() : null;
const earliestEventStart = (value: unknown) => {
    const { releaseCalendarDate, nextReleaseTime } = storyReleasePresentation(value);
    if (Number.isFinite(nextReleaseTime)) return nextReleaseTime;
    const month = eventMonthKey(value);
    const calendarStart = month ? Date.parse(`${month}-01T00:00:00Z`) : releaseCalendarDate?.getTime() ?? NaN;
    // Even the first time zone reaches a recorded date or month only at UTC+14.
    return calendarStart - 14 * 3_600_000;
};

const eventOpeningCheckTime = (value: unknown) => {
    const exact = parseEventTime(value);
    // A calendar opening might begin at midnight in UTC−12, 26 hours after UTC+14.
    // Refresh the server status once the date has begun everywhere; do not infer an opening.
    return Number.isFinite(exact) ? exact : earliestEventStart(value) + 26 * 3_600_000;
};

const eventMonthEnd = (month: string | null) => {
    if (!month) return NaN;
    const nextMonth = new Date(`${month}-01T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    // Wait for the planned month to finish even in UTC−12.
    return nextMonth.getTime() + 12 * 3_600_000;
};

const eventCalendarEnd = (value: unknown) => {
    const month = eventMonthKey(value);
    if (month) return eventMonthEnd(month);
    const { releaseCalendarDate } = storyReleasePresentation(value);
    // A date without a time zone has ended only after it ends in UTC−12.
    return releaseCalendarDate ? releaseCalendarDate.getTime() + 36 * 3_600_000 : NaN;
};

const eventDateLabel = (event: GenreEvent, timing: DisplayEventTiming, now: number, deadlineOnly = false) => {
    if (timing === 'unknown') return 'Schedule unavailable';
    const ended = timing === 'ended';
    const starting = timing === 'upcoming' && !deadlineOnly;
    const recorded = starting ? event.startAt : event.endAt;
    const calendarMonth = eventMonthKey(recorded);
    if (calendarMonth) {
        const month = new Date(`${calendarMonth}-01T00:00:00Z`);
        // Avoid presenting a future planned cutoff as the date an early close occurred.
        if (ended && now < eventMonthEnd(calendarMonth)) return 'Ended';
        return <>{ended ? 'Ended · Scheduled closing month:' : starting ? 'Scheduled start month:' : 'Scheduled closing month:'} <time dateTime={calendarMonth}>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</time> · Day unavailable</>;
    }
    const dateOnly = typeof recorded === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(recorded.trim());
    const floatingDate = typeof recorded === 'string' ? eventFloatingDate(recorded.trim()) : null;
    const timestamp = parseEventTime(recorded, true);
    const date = Number.isFinite(timestamp) ? new Date(timestamp) : null;
    if (ended && (!date || !Number.isFinite(date.getTime()) || date.getTime() > now)) return 'Ended';
    if (!date || !Number.isFinite(date.getTime())) return starting ? 'Start date unavailable' : 'Closing date unavailable';
    if (ended && (dateOnly || floatingDate) && now < eventCalendarEnd(recorded)) return 'Ended';
    if (dateOnly || floatingDate) return <>{starting ? 'Scheduled start date:' : ended ? 'Ended · Scheduled closing date:' : 'Closing date:'} <time dateTime={date.toISOString().slice(0, 10)}>{date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</time> · {floatingDate ? 'Time zone not specified' : 'Time not specified'}</>;
    return <>{ended ? 'Ended · Scheduled cutoff:' : starting ? date.getTime() <= now ? 'Scheduled start was' : 'Starts' : deadlineOnly ? 'Submission deadline:' : 'Open until'} <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, {
        month: 'short', day: 'numeric', year: date.getFullYear() !== new Date(now).getFullYear() ? 'numeric' : undefined,
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })}</time></>;
};

const readGrowthProse = (value: unknown) => {
    if (typeof value !== 'string') return '';
    const prompt = value.trim();
    return /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(prompt) ? manuscriptPlainText(prompt) : decodeDisplayEntities(prompt);
};

const hasEventStoryId = (story: GenreEvent['stories'][number]) =>
    Boolean(story && typeof story.bookId === 'string' && story.bookId.trim());

const cleanEventStoryId = (story: GenreEvent['stories'][number]) => ({ ...story, bookId: story.bookId.trim() });
type ReadableGenreEvent = GenreEvent & { storyListIncomplete?: boolean };
const knownEventStories = (event: ReadableGenreEvent): GenreEvent['stories'] | null =>
    !event.storyListIncomplete && Array.isArray(event.stories) && event.stories.every(hasEventStoryId) ? event.stories.map(cleanEventStoryId) : null;

const decodeGrowthLabel = (value: unknown): string =>
    typeof value === 'string' ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : '';

const displayEventStoryTitle = (value: unknown) =>
    decodeGrowthLabel(value) || 'Untitled story';

const eventStoryTitleKey = (value: string) => value.trim().normalize('NFC').toLowerCase();
const eventStoryLabels = (books: Book[]) => {
    const groups = new Map<string, Book[]>();
    for (const book of books) {
        const key = eventStoryTitleKey(displayEventStoryTitle(book.title));
        groups.set(key, [...(groups.get(key) ?? []), book]);
    }
    const labels = new Map<string, string>();
    for (const group of groups.values()) {
        if (group.length < 2) continue;
        const ordered = group.slice().sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        const openings = ordered.map(book => {
            if (book.studioChapterRosterIncomplete) return '';
            const firstPublished = book.chapters.findIndex(chapter => chapter.status === 'published');
            if (firstPublished < 0 || book.chapters.slice(0, firstPublished).some(chapter =>
                chapter.status !== 'draft' && chapter.status !== 'scheduled')) return '';
            return decodeGrowthLabel(book.chapters[firstPublished].title);
        });
        ordered.forEach((book, index) => {
            const opening = openings[index];
            const unique = opening && openings.filter(other => eventStoryTitleKey(other) === eventStoryTitleKey(opening)).length === 1;
            labels.set(book.id, unique ? `${displayEventStoryTitle(book.title)} · Opens with “${opening}”` : `${displayEventStoryTitle(book.title)} · Story ${(index + 1).toLocaleString()}`);
        });
    }
    return labels;
};

const EventStoryCover = ({ coverUrl }: { coverUrl?: string | null }) => {
    const [failed, setFailed] = useState(false);
    return <div className="wv-event-cover" aria-hidden="true">{coverUrl && !failed
        ? <img src={coverUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
        : <BookOpen size={22} />}</div>;
};

interface ReadingGrowthPageProps {
    currentUser: User | null;
    onSignIn: () => void;
    onSignInToEvent: (eventId: string) => void;
}

export const ReadingGrowthPage: React.FC<ReadingGrowthPageProps> = ({ currentUser, onSignIn, onSignInToEvent }) => {
    const [challenges, setChallenges] = useState<ReadingChallenge[]>([]);
    const [events, setEvents] = useState<ReadableGenreEvent[]>([]);
    const [expandedEventStoryLists, setExpandedEventStoryLists] = useState<ReadonlySet<string>>(() => {
        const ids: unknown = readHistoryState().wordWeftExpandedEventStoryLists;
        return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
    });
    const setEventStoryListExpanded = (eventId: string, expanded: boolean) => {
        const next = new Set(expandedEventStoryLists);
        if (expanded) next.add(eventId);
        else next.delete(eventId);
        setExpandedEventStoryLists(next);
        updateHistoryState({ wordWeftExpandedEventStoryLists: Array.from(next) });
    };
    const [eventClock, setEventClock] = useState(Date.now);
    const closingEventFocus = useRef<{ id: string; ownerId?: string; origin: Element } | null>(null);
    useEffect(() => {
        const boundaries = events.flatMap(event => [
            earliestEventStart(event.startAt),
            eventOpeningCheckTime(event.startAt),
            parseEventTime(event.endAt) + 1,
            eventCalendarEnd(event.endAt),
        ]);
        const next = Math.min(...boundaries.filter(value => Number.isFinite(value) && value > eventClock));
        const updateClock = () => {
            const now = Date.now();
            const active = document.activeElement;
            const closingControl = active?.closest<HTMLElement>('[data-event-active-picker], [data-event-closing-action]');
            const eventId = closingControl?.dataset.eventActivePicker ?? closingControl?.dataset.eventClosingAction;
            const event = eventId ? events.find(candidate => candidate.id === eventId) : null;
            if (event && active && eventTimingAt(event, eventClock) === 'active' && eventTimingAt(event, now) === 'ended') {
                closingEventFocus.current = { id: event.id, ownerId: currentUser?.id, origin: active };
            }
            setEventClock(now);
        };
        const timer = Number.isFinite(next) ? window.setTimeout(updateClock, Math.min(2_147_483_647, Math.max(0, next - Date.now()))) : undefined;
        window.addEventListener('focus', updateClock);
        document.addEventListener('visibilitychange', updateClock);
        return () => {
            if (timer !== undefined) window.clearTimeout(timer);
            window.removeEventListener('focus', updateClock);
            document.removeEventListener('visibilitychange', updateClock);
        };
    }, [events, eventClock, currentUser?.id]);
    const [loadingChallenges, setLoadingChallenges] = useState(true);
    const [loadingEvents, setLoadingEvents] = useState(true);
    const [challengeError, setChallengeError] = useState(false);
    const [challengeIncomplete, setChallengeIncomplete] = useState(false);
    const [eventError, setEventError] = useState(false);
    const eventStoryRetryEntry = useRef<string | null>(null);
    const [eventIncomplete, setEventIncomplete] = useState(false);
    const [challengeReload, setChallengeReload] = useState(0);
    const [partialChallengesStatus, setPartialChallengesStatus] = useState<'idle' | 'pending' | 'failed' | 'still-incomplete'>('idle');
    const [partialChallengesReload, setPartialChallengesReload] = useState(0);
    const partialChallengesRetryButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const trigger = partialChallengesRetryButton.current;
        if (partialChallengesStatus !== 'idle' && trigger && document.activeElement === trigger && trigger.matches(':focus-visible')) {
            revealPlanningFieldFeedback(trigger, 'challenge-partial-status');
        }
    }, [partialChallengesStatus]);
    const partialChallengesRequest = useRef<{ ownerId: string | undefined; trigger: HTMLButtonElement | null } | null>(null);
    const [eventReload, setEventReload] = useState(0);
    const [partialEventsStatus, setPartialEventsStatus] = useState<'idle' | 'pending' | 'failed' | 'still-incomplete'>('idle');
    const [partialEventsReload, setPartialEventsReload] = useState(0);
    const partialEventsRetryButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const trigger = partialEventsRetryButton.current;
        if (partialEventsStatus !== 'idle' && trigger && document.activeElement === trigger && trigger.matches(':focus-visible')) {
            revealPlanningFieldFeedback(trigger, 'event-partial-status');
        }
    }, [partialEventsStatus]);
    const partialEventsRequest = useRef<{ ownerId: string | undefined; trigger: HTMLButtonElement | null; fragment: string; target: string } | null>(null);
    const pendingJoins = useRef(new Set<string>());
    const joinStatusTargets = useRef(new Map<string, HTMLSpanElement>());
    const keyboardJoin = useRef<{ id: string; trigger: HTMLButtonElement } | null>(null);
    useEffect(() => {
        const requested = keyboardJoin.current;
        if (!requested || !challenges.some(challenge => challenge.id === requested.id && challenge.joined)) return;
        keyboardJoin.current = null;
        if (document.activeElement === requested.trigger || document.activeElement === document.body) {
            joinStatusTargets.current.get(requested.id)?.focus();
        }
    }, [challenges]);
    const [joining, setJoining] = useState<Set<string>>(() => new Set());
    const pendingSubmissions = useRef(new Set<string>());
    const [submitting, setSubmitting] = useState<Set<string>>(() => new Set());
    const [submissionReceipts, setSubmissionReceipts] = useState<Record<string, { bookId: string; title: string }>>({});
    const keyboardSubmission = useRef(new Map<string, { trigger: HTMLButtonElement; bookId: string }>());
    const receiptTargets = useRef(new Map<string, HTMLParagraphElement>());
    useEffect(() => {
        for (const [eventId, { trigger, bookId }] of keyboardSubmission.current) {
            if (submissionReceipts[eventId]?.bookId !== bookId) continue;
            keyboardSubmission.current.delete(eventId);
            if (document.activeElement === trigger || document.activeElement === document.body) {
                receiptTargets.current.get(eventId)?.focus();
            }
        }
    }, [submissionReceipts]);
    const [submissionNeedsCheck, setSubmissionNeedsCheck] = useState<Record<string, boolean>>({});
    const [submissionErrors, setSubmissionErrors] = useState<Record<string, string>>({});
    const readEventSelections = (viewerId: string | undefined): Record<string, string> => {
        if (!viewerId || !isCurrentHistoryTraversal()) return {};
        const state = readHistoryState();
        const saved = state.wordWeftEventSelections;
        if (!saved || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId
            || !saved.stories || typeof saved.stories !== 'object') return {};
        return Object.fromEntries(Object.entries(saved.stories).filter((entry): entry is [string, string] =>
            typeof entry[1] === 'string' && Boolean(entry[1])));
    };
    const [selectedStories, setSelectedStories] = useState<Record<string, string>>(() => readEventSelections(currentUser?.id));
    const [joinErrors, setJoinErrors] = useState<Record<string, string>>({});
    const ownerId = currentUser?.id;
    const actionOwner = useRef(ownerId);
    const storeEventSelection = (eventId: string, bookId: string) => {
        const state = readHistoryState();
        if (!ownerId || !state.wordWeftEntryId) return;
        const previous = state.wordWeftEventSelections;
        const known = previous?.entryId === state.wordWeftEntryId && previous?.viewerId === ownerId ? previous.stories : {};
        const stories = { ...known, [eventId]: bookId };
        if (!bookId) delete stories[eventId];
        updateHistoryState({ wordWeftEventSelections: { viewerId: ownerId, entryId: state.wordWeftEntryId, stories } });
        flushHistoryState();
    };
    const [joinNeedsCheck, setJoinNeedsCheck] = useState<Record<string, boolean>>({});
    useLayoutEffect(() => {
        if (actionOwner.current === ownerId) return;
        actionOwner.current = ownerId;
        pendingJoins.current.clear();
        keyboardJoin.current = null;
        setJoining(new Set());
        setJoinNeedsCheck({});
        setJoinErrors({});
        pendingSubmissions.current.clear();
        keyboardSubmission.current.clear();
        setSubmitting(new Set());
        setSubmissionNeedsCheck({});
        setSubmissionErrors({});
        setSelectedStories(readEventSelections(ownerId));
        setSubmissionReceipts({});
    }, [ownerId]);
    const openingDirectoryScope = JSON.stringify([ownerId ?? null, eventReload]);
    const [loadedOpeningScope, setLoadedOpeningScope] = useState<string | null>(null);
    const openingRequest = useRef<symbol | null>(null);
    const openingFocus = useRef<{ eventId: string; trigger: HTMLButtonElement; revealStories?: boolean } | null>(null);
    const autoCheckedOpenings = useRef(new Set<string>());
    const [openingStatuses, setOpeningStatuses] = useState<Record<string, 'checking' | 'pending' | 'failed'>>({});
    const [storyRefreshStatus, setStoryRefreshStatus] = useState<Record<string, 'checking' | 'failed' | undefined>>({});
    const storyRefreshes = useRef(new Map<string, symbol>());
    useEffect(() => {
        setStoryRefreshStatus({});
        return () => { storyRefreshes.current.clear(); };
    }, [openingDirectoryScope]);
    const refreshEventStories = async (eventId: string, keyboardTrigger?: HTMLButtonElement) => {
        if (storyRefreshes.current.has(eventId) || loadedOpeningScope !== openingDirectoryScope) return;
        const request = Symbol();
        storyRefreshes.current.set(eventId, request);
        setStoryRefreshStatus(previous => ({ ...previous, [eventId]: 'checking' }));
        const feedbackId = `event-story-list-status-${encodeURIComponent(eventId)}`;
        if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, feedbackId);
        try {
            const latest = await api.getGenreEvents();
            if (storyRefreshes.current.get(eventId) !== request) return;
            const found = Array.isArray(latest) ? latest.find(event => event?.id === eventId && knownEventStories(event) !== null) : undefined;
            const stories = found && knownEventStories(found);
            if (!stories) throw new Error('Event stories unavailable');
            if (keyboardTrigger && document.activeElement === keyboardTrigger) {
                openingFocus.current = { eventId, trigger: keyboardTrigger, revealStories: true };
            }
            const confirmedClosure = found?.timing === 'ended' && eventTimingAt(found, Date.now()) === 'ended';
            setEvents(previous => previous.map(event => event.id === eventId
                ? { ...event, stories, storyListIncomplete: false, ...(confirmedClosure ? { timing: 'ended' as const } : {}) }
                : event));
            setStoryRefreshStatus(previous => ({ ...previous, [eventId]: undefined }));
        } catch {
            if (storyRefreshes.current.get(eventId) === request) {
                setStoryRefreshStatus(previous => ({ ...previous, [eventId]: 'failed' }));
                if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, feedbackId);
            }
        } finally {
            if (storyRefreshes.current.get(eventId) === request) storyRefreshes.current.delete(eventId);
        }
    };
    useLayoutEffect(() => {
        autoCheckedOpenings.current.clear();
        setOpeningStatuses({});
        return () => { openingRequest.current = null; };
    }, [ownerId, eventReload]);
    const checkEventOpenings = async (targets: GenreEvent[], keyboardTrigger?: HTMLButtonElement) => {
        if (openingRequest.current || !targets.length || loadedOpeningScope !== openingDirectoryScope) return;
        const request = Symbol();
        openingRequest.current = request;
        const targetKeys = new Set(targets.map(openingKey));
        for (const key of targetKeys) autoCheckedOpenings.current.add(key);
        const showStatus = (status: 'checking' | 'pending' | 'failed') => {
            setOpeningStatuses(previous => ({ ...previous, ...Object.fromEntries(Array.from(targetKeys, key => [key, status])) }));
        };
        showStatus('checking');
        try {
            const latest = await api.getGenreEvents();
            if (openingRequest.current !== request) return;
            if (!Array.isArray(latest)) throw new Error('Invalid event list');
            const available = latest.filter(item => item && typeof item.id === 'string' && item.id.trim());
            const keyboardEventId = keyboardTrigger && targets[0]?.id;
            if (keyboardTrigger && keyboardEventId && document.activeElement === keyboardTrigger
                && available.some(item => item.id === keyboardEventId && (item.timing === 'active' || item.timing === 'ended'))) {
                openingFocus.current = { eventId: keyboardEventId, trigger: keyboardTrigger };
            }
            const confirmedEvents = new Map(available.filter(candidate =>
                ['upcoming', 'active', 'ended'].includes(candidate.timing)).map(candidate => [candidate.id, candidate]));
            setEvents(previous => previous.map(event => {
                if (event.timing !== 'upcoming' || !targetKeys.has(openingKey(event))) return event;
                const latestEvent = confirmedEvents.get(event.id);
                if (!latestEvent) return event;
                if (knownEventStories(latestEvent) !== null) return latestEvent;
                // A timing check can confirm the opening without confirming the whole story list.
                const readableRows = (candidate: GenreEvent) => Array.isArray(candidate.stories)
                    ? candidate.stories.filter(hasEventStoryId).map(cleanEventStoryId) : [];
                const readable = new Map<string, GenreEvent['stories'][number]>();
                for (const row of [...readableRows(latestEvent), ...readableRows(event)]) {
                    const first = readable.get(row.bookId);
                    readable.set(row.bookId, first ? {
                        ...first,
                        title: decodeGrowthLabel(first.title) ? first.title : row.title,
                        authorName: decodeGrowthLabel(first.authorName) ? first.authorName : row.authorName,
                        coverUrl: typeof first.coverUrl === 'string' && first.coverUrl.trim() ? first.coverUrl : row.coverUrl,
                    } : row);
                }
                return { ...latestEvent, storyListIncomplete: true, stories: [...readable.values()] };
            }));
            setOpeningStatuses(previous => {
                const updated = { ...previous };
                for (const target of targets) {
                    updated[openingKey(target)] = confirmedEvents.has(target.id) ? 'pending' : 'failed';
                }
                return updated;
            });
        } catch {
            if (openingRequest.current === request) showStatus('failed');
        } finally {
            if (openingRequest.current === request) openingRequest.current = null;
        }
    };
    useEffect(() => {
        if (loadingEvents || eventError || loadedOpeningScope !== openingDirectoryScope || openingRequest.current) return;
        const due = events.filter(event => event.timing === 'upcoming' && eventTimingAt(event, eventClock) === 'upcoming'
            && eventOpeningCheckTime(event.startAt) <= eventClock && !autoCheckedOpenings.current.has(openingKey(event)));
        if (due.length) void checkEventOpenings(due);
    }, [events, eventClock, loadingEvents, eventError, openingStatuses, loadedOpeningScope, openingDirectoryScope]);
    const challengeSection = useRef<HTMLElement>(null);
    const challengeHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (!ownerId || loadingChallenges || readHistoryState().wordWeftChallengeSignIn !== true) return;
        updateHistoryState({ wordWeftChallengeSignIn: undefined });
        const heading = challengeHeading.current;
        if (document.activeElement === document.body || document.activeElement?.matches('.wv-reading-growth h1')) {
            heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
            heading?.focus({ preventScroll: true });
        }
    }, [ownerId, loadingChallenges]);
    const [challengeRetryOwner, setChallengeRetryOwner] = useState<string | null>(null);
    const retryingChallengeDirectory = loadingChallenges && challengeRetryOwner !== null && challengeRetryOwner === ownerId;
    const challengeDirectoryRetryButton = useRef<HTMLButtonElement>(null);
    const keyboardChallengeRetry = useRef<{ ownerId: string | undefined; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        if (retryingChallengeDirectory && challengeDirectoryRetryButton.current) {
            revealPlanningFieldFeedback(challengeDirectoryRetryButton.current, 'reading-challenge-load-error');
        } else if (challengeRetryOwner !== null) {
            setChallengeRetryOwner(null);
        }
    }, [retryingChallengeDirectory, challengeRetryOwner]);
    useEffect(() => {
        const requested = keyboardChallengeRetry.current;
        if (!requested || loadingChallenges) return;
        keyboardChallengeRetry.current = null;
        if (!ownerId || requested.ownerId !== ownerId ||
            (document.activeElement !== requested.trigger && document.activeElement !== challengeHeading.current && document.activeElement !== document.body)) return;
        const target = challengeSection.current?.querySelector<HTMLElement>('[data-challenge-recovery-target]');
        if (target === requested.trigger) revealPlanningFieldFeedback(target, 'reading-challenge-load-error');
        else target?.focus();
    }, [loadingChallenges, challengeError, challenges, ownerId]);
    const eventSection = useRef<HTMLElement>(null);
    const eventLinkNotice = useRef<HTMLParagraphElement>(null);
    const openingShortcut = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        if (!isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        if (!state.wordWeftEntryId || state.wordWeftOpeningShortcutReturn !== state.wordWeftEntryId) return;
        const frame = requestAnimationFrame(() => {
            const link = openingShortcut.current;
            const active = document.activeElement;
            updateHistoryState({ wordWeftOpeningShortcutReturn: undefined });
            if (!link || active !== document.body && active?.id !== 'main-content' && active !== link) return;
            link.focus({ preventScroll: true });
            const bounds = link.getBoundingClientRect();
            const top = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 68;
            const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
            if (bounds.top < top || bounds.bottom > (dock && dock.height > 0 ? dock.top : window.innerHeight)) {
                link.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, []);

    const [eventLinkFragment, setEventLinkFragment] = useState('');
    useEffect(() => {
        const readFragment = () => {
            try {
                const id = decodeURIComponent(window.location.hash.slice(1));
                setEventLinkFragment(id.startsWith('event-title-') ? id : '');
            } catch { setEventLinkFragment(''); }
        };
        readFragment();
        window.addEventListener('hashchange', readFragment);
        return () => window.removeEventListener('hashchange', readFragment);
    }, []);
    useLayoutEffect(() => {
        if (loadingEvents || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftEventNextReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.fragment !== window.location.hash) return;
        const link = Array.from(eventSection.current?.querySelectorAll<HTMLAnchorElement>('a[data-event-next-origin]') ?? [])
            .find(anchor => anchor.dataset.eventNextOrigin === saved.origin && anchor.getAttribute('href') === saved.href);
        let departedHeadingId = '';
        try { departedHeadingId = decodeURIComponent(saved.href.slice(1)); } catch { return; }
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftEventNextReturn: undefined });
            const active = document.activeElement;
            if (!link?.isConnected || active !== link && active !== document.body && active?.id !== 'main-content'
                && active?.id !== eventLinkFragment && active?.id !== departedHeadingId) return;
            if (saved.keyboard) link.focus({ preventScroll: true });
            else if (active?.id === departedHeadingId) {
                link.closest('article')?.querySelector<HTMLElement>('h3[data-event-recovery-target]')?.focus({ preventScroll: true });
            }
            const bounds = link.getBoundingClientRect();
            const top = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 68;
            const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
            const bottom = dock && dock.height > 0 ? dock.top : window.innerHeight;
            if (bounds.top < top || bounds.bottom > bottom) link.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [eventLinkFragment, events, loadingEvents]);
    const eventLinkMissing = !!eventLinkFragment && !loadingEvents && !eventError &&
        loadedOpeningScope === openingDirectoryScope &&
        !events.some(event => `event-title-${encodeURIComponent(event.id)}` === eventLinkFragment);
    useEffect(() => {
        if (!eventLinkMissing || isCurrentHistoryTraversal()) return;
        const active = document.activeElement;
        if (active !== document.body && !active?.matches('.wv-reading-growth h1')) return;
        const notice = eventLinkNotice.current;
        notice?.scrollIntoView({ block: 'center', behavior: 'instant' });
        notice?.focus({ preventScroll: true });
    }, [eventLinkMissing, eventLinkFragment]);
    const initialSectionHandled = useRef(false);
    useEffect(() => {
        if (initialSectionHandled.current || loadingChallenges || loadingEvents) return;
        const fragment = window.location.hash;
        let headingId = '';
        try { headingId = decodeURIComponent(fragment.slice(1)); } catch { /* Leave malformed fragments alone. */ }
        const eventAnchor = headingId.startsWith('event-title-');
        if (!eventAnchor && headingId !== 'events-title' && headingId !== 'challenges-title') {
            initialSectionHandled.current = true;
            return;
        }
        if (isCurrentHistoryTraversal()) return;
        const frame = requestAnimationFrame(() => {
            initialSectionHandled.current = true;
            if (window.location.hash !== fragment) return;
            const heading = document.getElementById(headingId);
            if (!heading || (eventAnchor && !eventSection.current?.contains(heading))) return;
            const active = document.activeElement;
            if (eventAnchor && active !== document.body && active !== heading &&
                !active?.matches('.wv-reading-growth h1')) return;
            const top = heading.getBoundingClientRect().top;
            if (window.scrollY === 0 && (top < 65 || top > window.innerHeight - 80)) {
                heading.scrollIntoView({ block: 'start', behavior: 'instant' });
            }
            // A delayed event card can scroll into view without becoming the next keyboard stop.
            if (eventAnchor) heading.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [loadingChallenges, loadingEvents]);
    const eventHeading = useRef<HTMLHeadingElement>(null);
    const returnedEventHeading = useRef(new Map<string, HTMLHeadingElement>());
    const [missingReturnedStory, setMissingReturnedStory] = useState<{ eventId: string; bookId: string; keyboard: boolean } | null>(null);
    const returnedStoryNotice = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        if (!missingReturnedStory) return;
        const notice = returnedStoryNotice.current;
        const active = document.activeElement;
        if (!notice || (active !== document.body && active !== eventHeading.current && !active?.matches('.wv-reading-growth h1'))) return;
        if (missingReturnedStory.keyboard) notice.focus({ preventScroll: true });
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < 72 || bounds.bottom > window.innerHeight - 64) {
            notice.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [missingReturnedStory]);
    useLayoutEffect(() => {
        const closed = closingEventFocus.current;
        if (!closed) return;
        closingEventFocus.current = null;
        const active = document.activeElement;
        if (closed.ownerId !== ownerId || (active !== document.body && active !== closed.origin)) return;
        const message = returnedEventHeading.current.get(closed.id)?.closest('article')?.querySelector<HTMLElement>('[data-event-closed-message]');
        if (!message) return;
        message.focus({ preventScroll: true });
        const box = message.getBoundingClientRect();
        if (box.top < 72 || box.bottom > window.innerHeight - 64) message.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [eventClock, ownerId, events]);
    useEffect(() => {
        if (loadingEvents || eventError || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftEventStoryReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId ||
            typeof saved.eventId !== 'string' || typeof saved.bookId !== 'string') return;
        const frame = requestAnimationFrame(() => {
            const active = document.activeElement;
            const retryHeading = eventStoryRetryEntry.current === saved.entryId && active === eventHeading.current;
            if (!retryHeading && active !== document.body && !active?.matches('.wv-reading-growth h1')) {
                eventStoryRetryEntry.current = null;
                updateHistoryState({ wordWeftEventStoryReturn: null });
                return;
            }
            const heading = returnedEventHeading.current.get(saved.eventId);
            const story = heading?.closest('article')?.querySelector<HTMLAnchorElement>(
                `a[data-event-story="${CSS.escape(saved.bookId)}"]`,
            );
            if (!story && heading && !expandedEventStoryLists.has(saved.eventId)) {
                const event = events.find(item => item.id === saved.eventId);
                if (Array.isArray(event?.stories) && event.stories.some(item => hasEventStoryId(item) && item.bookId.trim() === saved.bookId)) {
                    // New submissions can move the story below the preview on Back.
                    setEventStoryListExpanded(saved.eventId, true);
                    return;
                }
            }
            eventStoryRetryEntry.current = null;
            updateHistoryState({ wordWeftEventStoryReturn: null });
            const keyboard = saved.keyboard !== false;
            if (!story && heading) {
                setMissingReturnedStory({ eventId: saved.eventId, bookId: saved.bookId, keyboard });
                return;
            }
            if (!keyboard && !story) return;
            const target = story ?? eventHeading.current;
            if (!target) return;
            if (keyboard) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (keyboard || bounds.top < 72 || bounds.bottom > window.innerHeight - 64) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [loadingEvents, eventError, events, expandedEventStoryLists]);

    useLayoutEffect(() => {
        const requested = openingFocus.current;
        if (!requested || requested.trigger.isConnected) return;
        openingFocus.current = null;
        if (document.activeElement === document.body) {
            const heading = returnedEventHeading.current.get(requested.eventId);
            if (!requested.revealStories) {
                heading?.focus();
                return;
            }
            const result = heading?.closest('article')?.querySelector<HTMLElement>('[data-event-story-retry-result]') ?? heading;
            result?.scrollIntoView({ block: 'center', behavior: 'instant' });
            result?.focus({ preventScroll: true });
        }
    }, [events]);
    const pendingEventReturn = useRef<string | null>(null);
    const [missingReturnedEvent, setMissingReturnedEvent] = useState(false);
    useLayoutEffect(() => {
        if (!ownerId) return;
        const requested = readHistoryState().wordWeftEventSignIn;
        if (typeof requested === 'string' && requested && requested.length <= 160) {
            pendingEventReturn.current = requested;
            updateHistoryState({ wordWeftEventSignIn: undefined });
        }
    }, [ownerId]);
    useLayoutEffect(() => {
        const requested = pendingEventReturn.current;
        if (!requested || !ownerId || loadingEvents || (!eventError && loadedOpeningScope !== openingDirectoryScope)) return;
        pendingEventReturn.current = null;
        const exactHeading = returnedEventHeading.current.get(requested);
        if (!eventError && !exactHeading) setMissingReturnedEvent(true);
        const target = exactHeading ?? eventSection.current?.querySelector<HTMLElement>('#events-title');
        if (document.activeElement === document.body || document.activeElement?.matches('.wv-reading-growth h1')) {
            target?.scrollIntoView({ block: 'center', behavior: 'instant' });
            target?.focus({ preventScroll: true });
        }
    }, [ownerId, loadingEvents, eventError, events, loadedOpeningScope, openingDirectoryScope]);
    const eventRetry = useRef<{ ownerId: string | undefined; trigger: HTMLButtonElement; keyboard: boolean; fragment: string } | null>(null);
    useEffect(() => {
        const requested = eventRetry.current;
        if (!requested || loadingEvents) return;
        eventRetry.current = null;
        if (requested.ownerId !== ownerId ||
            (document.activeElement !== requested.trigger && document.activeElement !== eventHeading.current && document.activeElement !== document.body)) return;
        const state = readHistoryState();
        if (!eventError && isCurrentHistoryTraversal() && eventStoryRetryEntry.current
            && eventStoryRetryEntry.current === state.wordWeftEntryId
            && state.wordWeftEventStoryReturn?.entryId === state.wordWeftEntryId) return;
        let requestedId = '';
        if (!eventError && requested.fragment === window.location.hash) {
            try { requestedId = decodeURIComponent(requested.fragment.slice(1)); } catch { /* Ignore a malformed link. */ }
        }
        const requestedHeading = requestedId.startsWith('event-title-') ? document.getElementById(requestedId) : null;
        if (requestedHeading && eventSection.current?.contains(requestedHeading)) {
            requestedHeading.scrollIntoView({ block: 'start', behavior: 'instant' });
            requestedHeading.focus({ preventScroll: true });
        } else if (requested.keyboard) {
            eventSection.current?.querySelector<HTMLElement>('[data-event-recovery-target]')?.focus();
        }
    }, [loadingEvents, eventError, events, ownerId]);
    useEffect(() => {
        let active = true;
        const partialRequest = partialEventsRequest.current;
        partialEventsRequest.current = null;
        const preserve = partialRequest !== null && partialRequest.ownerId === ownerId;
        setPartialEventsStatus(preserve ? 'pending' : 'idle');
        if (!preserve) {
            setLoadingEvents(true);
            setEventError(false);
            setEventIncomplete(false);
        }
        const markError = () => {
            if (preserve) setPartialEventsStatus('failed');
            else setEventError(true);
        };
        api.getGenreEvents().then(items => {
            if (!active) return;
            if (!Array.isArray(items)) { markError(); return; }
            const available = items.filter(item => item && typeof item.id === 'string' && item.id.trim());
            if (items.length && !available.length) { markError(); return; }
            setEventIncomplete(available.length < items.length);
            const uniqueEvents = new Map<string, GenreEvent>();
            for (const item of available) if (!uniqueEvents.has(item.id)) uniqueEvents.set(item.id, item);
            setEvents(previous => [
                ...uniqueEvents.values(),
                ...(preserve && available.length < items.length ? previous.filter(item => !uniqueEvents.has(item.id)) : []),
            ]);
            setEventClock(Date.now());
            setLoadedOpeningScope(openingDirectoryScope);
            if (preserve) {
                setPartialEventsStatus(available.length < items.length ? 'still-incomplete' : 'idle');
                const { target, fragment, trigger } = partialRequest;
                const recoveredTarget = target && fragment === window.location.hash && available.some(item => `event-title-${encodeURIComponent(item.id)}` === target);
                if (recoveredTarget && trigger && document.activeElement === trigger) {
                    // Let the same history-safe retry handler reveal the recovered event after it renders.
                    eventRetry.current = { ownerId, trigger, keyboard: true, fragment };
                } else if (available.length === items.length) revealRefreshedHeading(eventHeading.current, trigger);
            }
        })
            .catch(() => { if (active) markError(); })
            .finally(() => { if (active && !preserve) setLoadingEvents(false); });
        return () => { active = false; };
    }, [ownerId, eventReload, partialEventsReload]);

    useEffect(() => {
        let active = true;
        const partialRequest = partialChallengesRequest.current;
        partialChallengesRequest.current = null;
        const preserve = partialRequest !== null && partialRequest.ownerId === ownerId;
        setPartialChallengesStatus(preserve ? 'pending' : 'idle');
        if (!preserve) {
            setLoadingChallenges(!!ownerId);
            setChallengeError(false);
            setChallengeIncomplete(false);
        }
        const markError = () => {
            if (preserve) setPartialChallengesStatus('failed');
            else setChallengeError(true);
        };
        if (ownerId) api.getReadingChallenges().then(items => {
            if (!active) return;
            if (!Array.isArray(items)) { markError(); return; }
            const knownChallengeNames = new Map(items.flatMap(item => {
                const title = decodeGrowthLabel(item?.title);
                return item && typeof item.id === 'string' && item.id.trim() && title ? [[item.id, title] as const] : [];
            }));
            const available = items.flatMap(item => {
                if (!item || typeof item.id !== 'string' || !item.id.trim()) return [];
                const title = decodeGrowthLabel(item.title);
                if (title) return [{ ...item, title }];
                const knownName = knownChallengeNames.get(item.id);
                return knownName || hasJoinedChallenge(item) ? [{ ...item, title: knownName ?? 'Unnamed reading challenge' }] : [];
            });
            if (items.length && !available.length) { markError(); return; }
            setChallengeIncomplete(available.length < items.length);
            const byId = new Map<string, ReadingChallenge>();
            for (const raw of available) {
                const progress = normalizeChallengeCount(raw.progress);
                const target = normalizeChallengeCount(raw.target);
                const item = { ...raw, ...(progress === null ? {} : { progress }), ...(target === null ? {} : { target }) };
                const first = byId.get(item.id);
                if (!first || (!hasJoinedChallenge(first) && hasJoinedChallenge(item))
                    || (hasCompletedChallenge(item) && !hasCompletedChallenge(first))) {
                    byId.set(item.id, item);
                } else if (hasJoinedChallenge(first) && hasJoinedChallenge(item)
                    && !hasCompletedChallenge(first) && !hasCompletedChallenge(item)
                    && ['chapters', 'books', 'minutes'].includes(first.metric) && item.metric === first.metric
                    && isChallengeCount(first.target) && first.target > 0 && item.target === first.target
                    && !isChallengeCount(first.progress) && isChallengeCount(item.progress)) {
                    // A duplicate can fill a gap, but not replace known progress or mix different goals.
                    byId.set(item.id, { ...first, progress: item.progress });
                }
            }
            setChallenges(previous => [
                ...byId.values(),
                ...(preserve && available.length < items.length ? previous.filter(item => !byId.has(item.id)) : []),
            ]);
            if (preserve) {
                setPartialChallengesStatus(available.length < items.length ? 'still-incomplete' : 'idle');
                if (available.length === items.length) revealRefreshedHeading(challengeHeading.current, partialRequest.trigger);
            }
        })
            .catch(() => { if (active) markError(); })
            .finally(() => { if (active && !preserve) setLoadingChallenges(false); });
        else setChallenges([]);
        return () => { active = false; };
    }, [ownerId, challengeReload, partialChallengesReload]);

    const writtenBooks = useMemo(() => (currentUser?.writtenBooks ?? []).filter(book =>
        typeof book?.id === 'string' && !!book.id.trim()), [currentUser?.writtenBooks]);

    const matchesEventGenre = (book: Book, event: GenreEvent) => {
        const key = decodeGrowthLabel(event.genre).normalize('NFC').toLowerCase();
        return !!key && book.genres.some(genre => decodeGrowthLabel(genre).normalize('NFC').toLowerCase() === key);
    };
    const matchingPublishedBooks = (event: GenreEvent): Book[] => writtenBooks.filter(book =>
        book.publicationStatus === 'published' && matchesEventGenre(book, event));
    const eligibleBooks = (event: GenreEvent): Book[] => {
        const stories = knownEventStories(event);
        if (!stories) return [];
        const listed = new Set(stories.map(story => story.bookId));
        return matchingPublishedBooks(event).filter(book => {
            if (listed.has(book.id)) return false;
            listed.add(book.id);
            return true;
        });
    };

    const join = async (challengeId: string, keyboardTrigger: HTMLButtonElement | null) => {
        if (!currentUser) { onSignIn(); return; }
        const currentChallenge = challenges.find(item => item.id === challengeId);
        if (!currentChallenge || hasJoinedChallenge(currentChallenge) || pendingJoins.current.has(challengeId)) return;
        if (keyboardTrigger) keyboardJoin.current = { id: challengeId, trigger: keyboardTrigger };
        pendingJoins.current.add(challengeId);
        setJoining(new Set(pendingJoins.current));
        setJoinErrors(previous => ({ ...previous, [challengeId]: '' }));
        const recoveringJoin = joinNeedsCheck[challengeId] === true;
        const checking = recoveringJoin || !confirmedChallengeNonMembership(currentChallenge.joined);
        const requestOwner = currentUser.id;
        const markUnconfirmed = (message: string) => {
            if (keyboardJoin.current?.id === challengeId) keyboardJoin.current = null;
            if (!checking || recoveringJoin) setJoinNeedsCheck(previous => ({ ...previous, [challengeId]: true }));
            setJoinErrors(previous => ({ ...previous, [challengeId]: message }));
        };
        try {
            let updated: ReadingChallenge | undefined;
            if (checking) {
                const challenges = await api.getReadingChallenges();
                if (actionOwner.current !== requestOwner) return;
                const matches = Array.isArray(challenges) ? challenges.filter(item => item?.id === challengeId) : [];
                updated = matches.find(hasJoinedChallenge);
                if (!updated && matches.length && matches.every(item => confirmedChallengeNonMembership(item.joined))) {
                    if (keyboardJoin.current?.id === challengeId) keyboardJoin.current = null;
                    setJoinNeedsCheck(previous => ({ ...previous, [challengeId]: false }));
                    setChallenges(previous => previous.map(item => item.id === challengeId ? { ...item, joined: false } : item));
                    setJoinErrors(previous => ({ ...previous, [challengeId]: recoveringJoin ? 'You haven’t joined this challenge yet. You can try joining again.' : '' }));
                    return;
                }
            } else {
                updated = await api.joinReadingChallenge(challengeId);
                if (actionOwner.current !== requestOwner) return;
            }
            if (updated?.id !== challengeId || !hasJoinedChallenge(updated)) {
                markUnconfirmed(checking ? 'WordWeft still couldn’t confirm whether you joined.' : 'WordWeft couldn’t confirm whether you joined. Check your membership before trying again.');
                return;
            }
            setJoinNeedsCheck(previous => ({ ...previous, [challengeId]: false }));
            const confirmedProgress = normalizeChallengeCount(updated.progress);
            const confirmedTarget = normalizeChallengeCount(updated.target);
            setChallenges(previous => previous.map(item => {
                if (item.id !== updated.id) return item;
                const metric = updated.metric === 'minutes' || updated.metric === 'chapters' || updated.metric === 'books' ? updated.metric : item.metric;
                return {
                    ...updated,
                    joined: true,
                    title: decodeGrowthLabel(updated.title) || item.title,
                    description: typeof updated.description === 'string' ? updated.description : item.description,
                    metric,
                    // A pre-join placeholder is not confirmed reading progress.
                    ...(confirmedProgress === null ? {} : { progress: confirmedProgress }),
                    // A cached goal is only meaningful if the unit has not changed.
                    target: confirmedTarget !== null && confirmedTarget > 0 ? confirmedTarget : metric === item.metric ? item.target : Number.NaN,
                };
            }));
        } catch (failure) {
            if (actionOwner.current !== requestOwner) return;
            if (checking || !(failure instanceof api.ApiError) || failure.status === 408 || failure.status >= 500 || failure.status < 400) {
                markUnconfirmed(checking ? 'WordWeft still couldn’t confirm whether you joined.' : 'WordWeft couldn’t confirm whether you joined. Check your membership before trying again.');
            } else {
                if (keyboardJoin.current?.id === challengeId) keyboardJoin.current = null;
                setJoinErrors(previous => ({ ...previous, [challengeId]: failure.message.trim() || 'Could not join this challenge. Please try again.' }));
            }
        } finally {
            if (actionOwner.current === requestOwner) {
                pendingJoins.current.delete(challengeId);
                setJoining(new Set(pendingJoins.current));
            }
        }
    };

    const submit = async (event: GenreEvent, keyboardTrigger: HTMLButtonElement | null) => {
        if (!currentUser) { onSignIn(); return; }
        const checking = submissionNeedsCheck[event.id] === true;
        if (!checking && eventTimingAt(event, Date.now()) !== 'active') { setEventClock(Date.now()); return; }
        const bookId = selectedStories[event.id];
        const selectedBook = (checking ? writtenBooks : eligibleBooks(event)).find(book => book.id === bookId);
        if (!selectedBook || pendingSubmissions.current.has(event.id)) return;
        // An in-flight or unconfirmed submission must not restore as a fresh selection.
        storeEventSelection(event.id, '');
        const requestOwner = currentUser.id;
        if (keyboardTrigger) keyboardSubmission.current.set(event.id, { trigger: keyboardTrigger, bookId });
        pendingSubmissions.current.add(event.id);
        setSubmitting(new Set(pendingSubmissions.current));
        setSubmissionErrors(previous => ({ ...previous, [event.id]: '' }));
        const markUnconfirmed = () => {
            keyboardSubmission.current.delete(event.id);
            setSubmissionNeedsCheck(previous => ({ ...previous, [event.id]: true }));
            const message = checking ? 'WordWeft still couldn’t confirm whether your story was submitted.'
                : 'WordWeft couldn’t confirm whether your story was submitted. Check the event before trying again.';
            setSubmissionErrors(previous => ({ ...previous, [event.id]: message }));
        };
        try {
            let updated: GenreEvent | undefined;
            if (checking) {
                const latest = await api.getGenreEvents();
                if (actionOwner.current !== requestOwner) return;
                updated = Array.isArray(latest) ? latest.find(item => item?.id === event.id && knownEventStories(item) !== null) : undefined;
            } else {
                updated = await api.submitStoryToGenreEvent(event.id, bookId);
                if (actionOwner.current !== requestOwner) return;
            }
            const stories = updated?.id === event.id ? knownEventStories(updated) : null;
            if (!updated || !stories) { markUnconfirmed(); return; }
            const containsSubmission = stories.some(story => story.bookId === bookId);
            if (!checking && !containsSubmission) { markUnconfirmed(); return; }
            const checkedAt = Date.now();
            const checkedTiming = eventTimingAt(updated, checkedAt);
            if (checking && !containsSubmission && checkedTiming === 'ended'
                && keyboardTrigger && document.activeElement === keyboardTrigger) {
                closingEventFocus.current = { id: event.id, ownerId: requestOwner, origin: keyboardTrigger };
            }
            // A read-only status check can confirm a deadline change as well as the roster.
            setEvents(previous => previous.map(item => item.id === event.id ? { ...item, ...updated, stories, storyListIncomplete: false } : item));
            setEventClock(checkedAt);
            if (!containsSubmission) {
                keyboardSubmission.current.delete(event.id);
                setSubmissionNeedsCheck(previous => ({ ...previous, [event.id]: false }));
                const message = checkedTiming === 'ended'
                    ? 'Your story isn’t listed in this event. Submissions have closed, so you can’t retry.'
                    : checkedTiming === 'active'
                        ? 'Your story isn’t listed in this event. You can submit again while the event is open.'
                        : 'Your story isn’t listed in this event. Submissions aren’t confirmed open.';
                setSubmissionErrors(previous => ({ ...previous, [event.id]: message }));
                return;
            }
            setSelectedStories(previous => ({ ...previous, [event.id]: '' }));
            setSubmissionNeedsCheck(previous => ({ ...previous, [event.id]: false }));
            setSubmissionReceipts(previous => ({ ...previous, [event.id]: { bookId, title: displayEventStoryTitle(selectedBook.title) } }));
        } catch (failure) {
            if (actionOwner.current !== requestOwner) return;
            if (checking || !(failure instanceof api.ApiError) || failure.status === 408 || failure.status >= 500 || failure.status < 400) {
                markUnconfirmed();
            } else {
                keyboardSubmission.current.delete(event.id);
                setSubmissionErrors(previous => ({ ...previous, [event.id]: failure.message.trim() || 'Could not submit this story.' }));
            }
        } finally {
            if (actionOwner.current === requestOwner) {
                pendingSubmissions.current.delete(event.id);
                setSubmitting(new Set(pendingSubmissions.current));
            }
        }
    };

    return (
        <div className="wv-support wv-reading-growth">
            <div className="wv-support-shell">
                <header className="wv-pagehead"><p className="wv-eyebrow">Read at your own pace</p><h1>A little direction.<br />A new story to discover.</h1><p className="wv-lead">Choose a private reading goal or explore a curated genre event. Your pace and your progress stay yours.</p></header>
                <nav id="reading-growth-shortcuts" tabIndex={-1} className="wv-growth-nav scroll-mt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" aria-label="Reading goals and events"><a href="#challenges-title"><Target size={17} /> Reading challenges</a><a href="#events-title"><CalendarDays size={17} /> Genre events</a><a ref={openingShortcut} href="/hooks" onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const state = readHistoryState();
                    updateHistoryState({ wordWeftOpeningShortcutReturn: event.detail === 0 ? state.wordWeftEntryId : undefined });
                }}>Read an opening <ArrowRight size={16} /></a></nav>
                <section ref={challengeSection} className="wv-growth-section" aria-labelledby="challenges-title">
                    <div className="wv-growth-sectionhead"><div><p className="wv-eyebrow">Just for you</p><h2 ref={challengeHeading} id="challenges-title" tabIndex={-1} className="focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">Reading challenges</h2></div>{currentUser && <p>Progress updates as you finish chapters.</p>}</div>
                    {currentUser && !loadingChallenges && !challengeError && challengeIncomplete && <div className="wv-hint">
                        <p role="status" id="challenge-partial-status">{partialChallengesStatus === 'pending' ? 'Checking for missing challenges. Your loaded goals and progress are still here.' : partialChallengesStatus === 'failed' ? 'Couldn’t load the missing challenges. The available challenges are still below.' : partialChallengesStatus === 'still-incomplete' ? 'Some challenges still couldn’t load. The goals already loaded are still here.' : 'Some reading challenges couldn’t load.'}</p>
                        <button type="button" ref={partialChallengesRetryButton} className="wv-button wv-button-plain" aria-describedby="challenge-partial-status" aria-disabled={partialChallengesStatus === 'pending' || undefined} aria-busy={partialChallengesStatus === 'pending' || undefined} onClick={click => {
                            if (partialChallengesStatus === 'pending' || partialChallengesRequest.current) return;
                            partialChallengesRequest.current = { ownerId, trigger: click.detail === 0 ? click.currentTarget : null };
                            setPartialChallengesReload(value => value + 1);
                        }}>{partialChallengesStatus === 'pending' ? 'Retrying missing challenges…' : 'Retry missing challenges'}</button>
                    </div>}
                    {!currentUser ? <div className="wv-growth-signin"><Target size={29} aria-hidden="true" /><div><h3>Keep a goal that travels with you.</h3><p>Sign in to track finished chapters, finished stories, and estimated reading time.</p></div><button type="button" onClick={onSignIn} className="wv-button wv-button-primary">Sign in to join <ArrowRight size={17} /></button></div> : loadingChallenges && !retryingChallengeDirectory ? <div className="wv-challenge-loading" role="status"><p>Loading your challenges…</p><div className="wv-challenge-grid" aria-hidden="true">{[0, 1, 2].map(item => <div key={item} />)}</div></div> : challengeError || retryingChallengeDirectory ? <div className="wv-error">
                        <p id="reading-challenge-load-error" role="status">{retryingChallengeDirectory ? 'Trying to load your reading challenges again.' : 'Reading challenges could not be loaded.'}</p>
                        <button type="button" ref={challengeDirectoryRetryButton} className="wv-button aria-disabled:cursor-wait" aria-disabled={retryingChallengeDirectory || undefined} aria-describedby="reading-challenge-load-error" data-challenge-recovery-target onClick={click => {
                            if (loadingChallenges || !ownerId) return;
                            keyboardChallengeRetry.current = click.detail === 0 ? { ownerId, trigger: click.currentTarget } : null;
                            setChallengeRetryOwner(ownerId);
                            setLoadingChallenges(true);
                            setChallengeReload(value => value + 1);
                        }}>{retryingChallengeDirectory ? 'Retrying reading challenges…' : 'Retry reading challenges'}</button>
                    </div> : challenges.length ? <div className="wv-challenge-grid">{challenges.map(challenge => {
                        const tracked = hasJoinedChallenge(challenge);
                        const checkingMembership = joinNeedsCheck[challenge.id] === true || (!tracked && !confirmedChallengeNonMembership(challenge.joined));
                        const membershipHintId = `challenge-membership-hint-${encodeURIComponent(challenge.id)}`;
                        const isCompleted = hasCompletedChallenge(challenge);
                        const rawPercent: unknown = challenge.progressPercent;
                        const reportedPercent = typeof rawPercent === 'string' && /^\d+(?:\.\d+)?$/.test(rawPercent.trim()) ? Number(rawPercent) : rawPercent;
                        const reportedPercentKnown = typeof reportedPercent === 'number' && Number.isFinite(reportedPercent) && reportedPercent >= 0 && reportedPercent <= 100;
                        const exactCountsKnown = isChallengeCount(challenge.progress) && isChallengeCount(challenge.target) && challenge.target > 0;
                        const goalReachedAwaitingConfirmation = !isCompleted && (exactCountsKnown ? challenge.progress >= challenge.target : reportedPercentKnown && reportedPercent === 100);
                        const percent = exactCountsKnown
                            ? Math.min(100, (challenge.progress / challenge.target) * 100) : reportedPercent;
                        const completionDisagrees = isCompleted && (exactCountsKnown ? challenge.progress < challenge.target : reportedPercentKnown && reportedPercent < 100);
                        const joinErrorId = `challenge-join-error-${encodeURIComponent(challenge.id)}`;
                        const goalLabelId = `challenge-goal-label-${encodeURIComponent(challenge.id)}`;
                        const hasPercent = typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100 && !completionDisagrees && (!isCompleted || percent === 100);
                        const progressLabel = challengeProgressLabel(challenge, hasPercent);
                        const providedDescription = readGrowthProse(challenge.description);
                        const description = challenge.id === 'reading-hour' && challenge.metric === 'minutes'
                            && providedDescription === 'Spend sixty minutes inside a story.'
                            ? 'Finish chapters until you reach an estimated hour of reading.'
                            : providedDescription;
                        const MembershipIcon = completionDisagrees ? CircleHelp : goalReachedAwaitingConfirmation ? Clock : Check;
                        return <article key={challenge.id} className="wv-challenge-card" aria-labelledby={`challenge-title-${encodeURIComponent(challenge.id)}`}>
                        <div className="wv-challenge-meta"><span>{challenge.metric === 'minutes' ? 'Estimated reading time' : challenge.metric === 'chapters' || challenge.metric === 'books' ? challenge.metric : 'Challenge unit unavailable'}</span>{tracked && <span tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" ref={node => {
                            if (node) joinStatusTargets.current.set(challenge.id, node);
                            else joinStatusTargets.current.delete(challenge.id);
                        }}><MembershipIcon size={14} aria-hidden="true" /> {completionDisagrees ? 'Completion unconfirmed' : isCompleted ? 'Completed' : goalReachedAwaitingConfirmation ? 'Goal reached · awaiting confirmation' : 'Joined'}</span>}</div><h3 id={`challenge-title-${encodeURIComponent(challenge.id)}`} dir="auto" tabIndex={-1} data-challenge-recovery-target className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{challenge.title}</h3>{description && (challenge.metric !== 'minutes' || description !== estimatedMinutesGuidance) && <p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">{description}</p>}
                        {challenge.metric === 'minutes' && <div className="mt-2 text-xs leading-relaxed text-[var(--support-ink)]">{estimatedMinutesGuidance}</div>}
                        <div className="wv-challenge-progress">
                            <div><span id={goalLabelId}>{progressLabel}</span>{tracked && hasPercent && <span>{challengePercentLabel(percent)}</span>}</div>
                            {tracked
                                ? hasPercent
                                    ? <progress max={100} value={percent} aria-valuetext={challengePercentLabel(percent)} aria-label={`${challenge.title}: ${progressLabel}`} />
                                    : <p className="wv-hint mt-2">{completionDisagrees ? 'The saved progress is below the goal. Completion couldn’t be confirmed.' : 'Progress percentage unavailable'}</p>
                                : <p id={membershipHintId} className="wv-hint mt-2">{checkingMembership ? 'Membership couldn’t be confirmed. Check before joining.' : 'Tracking starts when you join.'}</p>}
                        </div>
                        {joinErrors[challenge.id] && <p id={joinErrorId} dir="auto" className="wv-error mt-3 text-start [overflow-wrap:anywhere]" role="alert">{joinErrors[challenge.id]}</p>}
                        {!tracked && <button type="button" aria-disabled={joining.has(challenge.id) || undefined} aria-busy={joining.has(challenge.id) || undefined} aria-describedby={[goalLabelId, checkingMembership ? membershipHintId : '', joinErrors[challenge.id] ? joinErrorId : ''].filter(Boolean).join(' ')} onClick={event => void join(challenge.id, event.detail === 0 ? event.currentTarget : null)} className="wv-button wv-button-primary max-w-full aria-disabled:cursor-wait aria-disabled:opacity-70"><span className="min-w-0 [overflow-wrap:anywhere]">{joining.has(challenge.id)
                            ? <>{checkingMembership ? 'Checking membership for ' : 'Joining '}<bdi dir="auto">{challenge.title}</bdi>…</>
                            : <>{checkingMembership ? 'Check membership for ' : joinErrors[challenge.id] ? 'Retry joining ' : 'Join '}<bdi>{challenge.title}</bdi></>}</span></button>}
                    </article>; })}</div> : <div className="wv-empty"><h3 tabIndex={-1} data-challenge-recovery-target className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">No reading challenges available yet.</h3><p>You can explore stories and return when a new goal is available.</p><a href="/category" className="wv-button">Browse stories <ArrowRight size={17} /></a></div>}
                </section>
                <section ref={eventSection} className="wv-growth-section" aria-labelledby="events-title">
                    <div className="wv-growth-sectionhead"><div><p className="wv-eyebrow">Curated by WordWeft</p><h2 id="events-title" ref={eventHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Genre events</h2><p>A prompt and a collection of stories, with a clear moment for writers to share their work.</p></div></div>
                    {eventLinkMissing && <p ref={eventLinkNotice} tabIndex={-1} className="wv-hint mb-3 focus-visible:outline focus-visible:outline-2" role="status">{eventIncomplete ? 'The event in this link hasn’t loaded yet. Retry missing events to look for it.' : 'The event in this link is not listed. You can browse the available genre events below.'}</p>}
                    {missingReturnedEvent && !eventLinkMissing && !eventError && <p className="wv-hint" role="status">That event is no longer listed. You can browse the other genre events below.</p>}
                    {!loadingEvents && !eventError && eventIncomplete && <div className="wv-hint mb-3">
                        <p role="status" id="event-partial-status">{partialEventsStatus === 'pending' ? 'Checking for missing events. The events already loaded are still here.' : partialEventsStatus === 'failed' ? 'Couldn’t load the missing events. The available events are still below.' : partialEventsStatus === 'still-incomplete' ? 'Some events still couldn’t be shown. The events already loaded are still here.' : 'Some genre events couldn’t be shown. The available events are listed below.'}</p>
                        <button type="button" ref={partialEventsRetryButton} className="wv-button wv-button-plain" aria-describedby="event-partial-status" aria-disabled={partialEventsStatus === 'pending' || undefined} aria-busy={partialEventsStatus === 'pending' || undefined} onClick={click => {
                            if (partialEventsStatus === 'pending' || partialEventsRequest.current) return;
                            partialEventsRequest.current = {
                                ownerId, trigger: click.detail === 0 ? click.currentTarget : null,
                                fragment: window.location.hash, target: eventLinkMissing ? eventLinkFragment : '',
                            };
                            setPartialEventsReload(value => value + 1);
                        }}>{partialEventsStatus === 'pending' ? 'Retrying missing events…' : 'Retry missing events'}</button>
                    </div>}
                    {loadingEvents ? <div className="wv-event-loading" role="status">Loading genre events…</div> : eventError ? <div className="wv-error" role="alert"><p id="event-directory-error">Genre events could not be loaded.</p><button type="button" className="wv-button" aria-describedby="event-directory-error" data-event-recovery-target onClick={click => {
                        const keyboard = click.detail === 0;
                        const state = readHistoryState();
                        eventStoryRetryEntry.current = isCurrentHistoryTraversal() && state.wordWeftEntryId
                            && state.wordWeftEventStoryReturn?.entryId === state.wordWeftEntryId ? state.wordWeftEntryId : null;
                        eventRetry.current = { ownerId, trigger: click.currentTarget, keyboard, fragment: window.location.hash };
                        if (keyboard) revealRefreshedHeading(eventHeading.current, click.currentTarget);
                        setEventReload(value => value + 1); }}>Retry genre events</button></div> : events.length === 0 ? <div className="wv-empty wv-events-empty"><CalendarDays size={30} aria-hidden="true" /><h3 tabIndex={-1} data-event-recovery-target className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">No genre events are open here yet.</h3><p>Check back for new prompts and story collections.</p><a href="/category" className="wv-button">Explore stories <ArrowRight size={17} /></a></div> : <div className="wv-event-list">{events.map((event, eventIndex) => {
                        const nextEvent = events[eventIndex + 1];
                        const displayTitle = decodeGrowthLabel(event.title) || "Unnamed genre event";
                        const eventGenre = decodeGrowthLabel(event.genre) || null;
                        const stories = knownEventStories(event);
                        const storiesById = new Map<string, GenreEvent['stories'][number]>();
                        for (const story of stories ?? (Array.isArray(event.stories) ? event.stories.filter(hasEventStoryId).map(cleanEventStoryId) : [])) {
                            const first = storiesById.get(story.bookId);
                            if (!first) storiesById.set(story.bookId, story);
                            else {
                                const title = decodeGrowthLabel(first.title) ? first.title : story.title;
                                const authorName = decodeGrowthLabel(first.authorName) ? first.authorName : story.authorName;
                                const coverUrl = typeof first.coverUrl === 'string' && first.coverUrl.trim() ? first.coverUrl : story.coverUrl;
                                if (title !== first.title || authorName !== first.authorName || coverUrl !== first.coverUrl) {
                                    storiesById.set(story.bookId, { ...first, title, authorName, coverUrl });
                                }
                            }
                        }
                        const shownStories = Array.from(storiesById.values());
                        const eventStoryPreviewSize = 6;
                        const hasMoreEventStories = shownStories.length > eventStoryPreviewSize;
                        const eventStoryCountLabel = stories === null ? 'loaded stories' : 'stories';
                        const eventStoryListExpanded = expandedEventStoryLists.has(event.id);
                        const visibleEventStories = eventStoryListExpanded ? shownStories : shownStories.slice(0, eventStoryPreviewSize);
                        const submittedIds = new Set(stories?.map(story => story.bookId));
                        const eligible = eligibleBooks(event);
                        const matchingDrafts = [...new Map(writtenBooks.filter(book => book.publicationStatus === 'draft' && matchesEventGenre(book, event)).map(book => [book.id, book])).values()];
                        const matchingPublicationUnconfirmed = writtenBooks.some(book => matchesEventGenre(book, event)
                            && !submittedIds.has(book.id) && book.publicationStatus !== 'draft' && book.publicationStatus !== 'published');
                        const choiceLabels = eventStoryLabels(eligible);
                        const eventControlId = encodeURIComponent(event.id);
                        const selectedStoryId = selectedStories[event.id];
                        const selectedStory = eligible.find(book => book.id === selectedStoryId);
                        const alreadySubmitted = [...new Map(writtenBooks.filter(book => book.publicationStatus === 'published' && submittedIds.has(book.id)).map(book => [book.id, book])).values()];
                        const submittedStoryLabels = eventStoryLabels(alreadySubmitted);
                        const timing = eventTimingAt(event, eventClock);
                        const open = timing === 'active';
                        const upcomingDeadlineKnown = timing === 'upcoming'
                            && (eventMonthKey(event.endAt) !== null || Number.isFinite(parseEventTime(event.endAt, true)));
                        const canChooseStory = open && stories !== null && !!currentUser && eligible.length > 0;
                        const submissionError = submissionErrors[event.id] ? <p id={`event-submission-error-${eventControlId}`} className="wv-error mt-3 [overflow-wrap:anywhere]" role="alert" dir="auto">{submissionErrors[event.id]}</p> : null;
                        const prompt = readGrowthProse(event.prompt);
                        const description = readGrowthProse(event.description);
                        const receipt = currentUser ? submissionReceipts[event.id] : undefined;
                        const earlierSubmitted = currentUser && (!open || eligible.length > 0 || receipt)
                            ? alreadySubmitted.filter(book => book.id !== receipt?.bookId) : [];
                        const openingStatus = timing === 'upcoming' && event.timing === 'upcoming' && eventOpeningCheckTime(event.startAt) <= eventClock ? openingStatuses[openingKey(event)] : undefined;
                        return <article key={event.id} className="wv-event-card" aria-labelledby={`event-title-${encodeURIComponent(event.id)}`}><header><div className="wv-event-meta"><span className="[overflow-wrap:anywhere]"><bdi dir="auto">{eventGenre ?? "Genre unavailable"}</bdi></span><span>{eventDateLabel(event, timing, eventClock)}</span>{upcomingDeadlineKnown && <span>{eventDateLabel(event, timing, eventClock, true)}</span>}</div><h3 id={`event-title-${encodeURIComponent(event.id)}`} dir="auto" tabIndex={-1} data-event-recovery-target ref={node => {
                            if (node) returnedEventHeading.current.set(event.id, node);
                            else returnedEventHeading.current.delete(event.id);
                        }} className="scroll-mt-[112px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [@media(max-height:220px)]:!text-[clamp(1rem,3.2vw,1.375rem)] [@media(max-height:220px)]:!leading-tight">{displayTitle}</h3>{nextEvent && <a href={`#${encodeURIComponent(`event-title-${encodeURIComponent(nextEvent.id)}`)}`} data-event-next-origin={event.id} onClick={click => {
                            if (click.defaultPrevented || click.button !== 0 || click.altKey || click.ctrlKey || click.metaKey || click.shiftKey) return;
                            const entryId = readHistoryState().wordWeftEntryId;
                            const href = click.currentTarget.getAttribute('href');
                            const keyboard = click.detail === 0 && click.currentTarget === document.activeElement;
                            updateHistoryState({ wordWeftEventNextReturn: entryId && href
                                ? { entryId, fragment: window.location.hash, origin: event.id, href, keyboard } : undefined });
                            flushHistoryState();
                        }} aria-label={`Next event: ${decodeGrowthLabel(nextEvent.title) || 'Unnamed genre event'}`} className="wv-button wv-button-plain my-1">Next event <ArrowRight size={16} aria-hidden="true" /></a>}{prompt && <blockquote dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">“{prompt}”</blockquote>}{description && <p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">{description}</p>}</header>
                            {missingReturnedStory?.eventId === event.id && !shownStories.some(story => story.bookId === missingReturnedStory.bookId) && <p ref={returnedStoryNotice} role="status" tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2">
                                {stories
                                    ? 'The story you opened is no longer listed in this event.'
                                    : 'The story you opened isn’t in the event stories loaded so far.'}
                            </p>}
                            {!stories && <div className="wv-hint">
                                <p role="status" id={`event-story-list-status-${eventControlId}`}>{storyRefreshStatus[event.id] === 'checking' ? 'Loading this event’s stories…' 
                                    : storyRefreshStatus[event.id] === 'failed' ? 'WordWeft still couldn’t load the stories for this event. Try again.'
                                    : shownStories.length ? 'Some stories couldn’t be shown.' : 'The story list is unavailable.'}</p>
                                <button type="button" className="wv-button wv-button-plain"
                                    aria-describedby={`event-title-${eventControlId} event-story-list-status-${eventControlId}`}
                                    aria-disabled={storyRefreshStatus[event.id] === 'checking' || undefined}
                                    aria-busy={storyRefreshStatus[event.id] === 'checking' || undefined}
                                    onClick={click => void refreshEventStories(event.id, click.detail === 0 ? click.currentTarget : undefined)}>
                                    {storyRefreshStatus[event.id] === 'checking' ? 'Loading stories…' : 'Retry this event’s stories'}
                                </button>
                            </div>}{stories?.length === 0 && <p className="wv-hint focus-visible:outline focus-visible:outline-2" tabIndex={-1} data-event-story-retry-result>{submissionNeedsCheck[event.id] ? "No stories were listed at the last check." : "No stories have been added to this event yet."}</p>}{shownStories.length > 0 && <section className="wv-event-stories" aria-label={`Stories in ${displayTitle}`}><h4 className="focus-visible:outline focus-visible:outline-2" tabIndex={-1} data-event-story-retry-result>Stories in this event</h4><p>{hasMoreEventStories && !eventStoryListExpanded
                                ? `Showing ${visibleEventStories.length.toLocaleString()} of ${shownStories.length.toLocaleString()} ${eventStoryCountLabel}`
                                : `${shownStories.length.toLocaleString()} ${shownStories.length === 1 ? (stories === null ? 'loaded story' : 'story') : eventStoryCountLabel} shown`}</p>
                                {hasMoreEventStories && <button type="button" aria-expanded={eventStoryListExpanded} aria-controls={`event-story-grid-${eventControlId}`} data-event-story-list-toggle className="wv-button wv-button-plain my-2" onClick={() => setEventStoryListExpanded(event.id, !eventStoryListExpanded)}>{eventStoryListExpanded ? 'Show fewer stories' : `Show all ${shownStories.length.toLocaleString()} ${eventStoryCountLabel}`}</button>}
                                <div id={`event-story-grid-${eventControlId}`}>{visibleEventStories.map(story => <a key={story.bookId} data-event-story={story.bookId} href={`/book/${encodeURIComponent(story.bookId)}`} onClick={click => {
                                    if (click.defaultPrevented || click.button !== 0 || click.altKey || click.ctrlKey || click.metaKey || click.shiftKey) return;
                                    const entryId = readHistoryState().wordWeftEntryId;
                                    updateHistoryState({ wordWeftEventStoryReturn: entryId
                                        ? { entryId, eventId: event.id, bookId: story.bookId, keyboard: click.detail === 0 && document.activeElement === click.currentTarget } : null });
                                }}><EventStoryCover key={story.coverUrl ?? ''} coverUrl={story.coverUrl} /><div><h5 dir="auto">{displayEventStoryTitle(story.title)}</h5><p dir="auto">{decodeGrowthLabel(story.authorName) || 'Author unavailable'}</p></div></a>)}</div>
                                {hasMoreEventStories && eventStoryListExpanded && <button type="button" aria-controls={`event-story-grid-${eventControlId}`} aria-expanded="true" className="wv-button wv-button-plain mt-3" onClick={click => {
                                    const toggle = click.currentTarget.closest('section')?.querySelector<HTMLButtonElement>('[data-event-story-list-toggle]');
                                    setEventStoryListExpanded(event.id, false);
                                    requestAnimationFrame(() => {
                                        if (!toggle?.isConnected) return;
                                        toggle.focus({ preventScroll: true });
                                        toggle.scrollIntoView({ block: 'center', behavior: 'instant' });
                                    });
                                }}>Collapse story list</button>}
                            </section>}
                            <footer className="wv-event-submit">{receipt && <p role="status" tabIndex={-1} ref={node => {
                                if (node) receiptTargets.current.set(event.id, node);
                                else receiptTargets.current.delete(event.id);
                            }} className="[overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">“<bdi dir="auto">{receipt.title}</bdi>” is now in this event. <a href={`/book/${encodeURIComponent(receipt.bookId)}`} className="font-semibold underline">View submitted story</a></p>}{!open ? <><p data-event-closed-message={timing === 'ended' || undefined} tabIndex={timing === 'ended' ? -1 : undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{timing === 'upcoming' ? !Number.isFinite(parseEventTime(event.startAt)) ? 'The exact opening time is unavailable. Submissions aren’t confirmed open.' : parseEventTime(event.startAt) <= eventClock ? 'The scheduled start has passed, but submissions aren’t confirmed open.' : 'Submissions open when the event begins.' : timing === 'ended' ? 'Submissions have closed.' : 'WordWeft couldn’t confirm when this event accepts submissions.'}</p>{openingStatus && <div>
                                <p id={`event-opening-status-${encodeURIComponent(event.id)}`} role="status">{openingStatus === 'checking' ? 'Checking whether submissions are open…'
                                    : openingStatus === 'failed' ? 'Couldn’t check the event opening. You can try again.'
                                    : 'The opening hasn’t been confirmed yet.'}</p>
                                <button type="button" className="wv-button wv-button-plain" aria-describedby={`event-title-${encodeURIComponent(event.id)} event-opening-status-${encodeURIComponent(event.id)}`} aria-disabled={openingStatus === 'checking' || undefined}
                                    onClick={click => void checkEventOpenings([event], click.detail === 0 ? click.currentTarget : undefined)}>Check whether submissions are open</button>
                            </div>}{submissionNeedsCheck[event.id] ? <button type="button" aria-describedby={`event-title-${eventControlId}${submissionErrors[event.id] ? ` event-submission-error-${eventControlId}` : ''}`} aria-disabled={submitting.has(event.id) || undefined} aria-busy={submitting.has(event.id) || undefined} className="wv-button wv-button-plain" onClick={click => void submit(event, click.detail === 0 ? click.currentTarget : null)}>{submitting.has(event.id) ? 'Checking submission…' : 'Check submission'}</button> : submitting.has(event.id) && <p role="status">Waiting for the result of your submitted story…</p>}</> : !stories ? <p>Submissions are temporarily unavailable for this event.</p> : !currentUser && !eventGenre ? <p>This event’s genre couldn’t be confirmed. Check back before preparing a submission.</p> : !currentUser ? <div>
                                <p id={`event-guest-requirements-${encodeURIComponent(event.id)}`} className="[overflow-wrap:anywhere]">{eventGenre ? <>To submit, you’ll need a published story in <bdi dir="auto">{eventGenre}</bdi>.</> : "You’ll need a published story in the event’s genre to submit."}</p>
                                <button type="button" data-event-closing-action={event.id} onClick={() => onSignInToEvent(event.id)} aria-describedby={`event-title-${encodeURIComponent(event.id)} event-guest-requirements-${encodeURIComponent(event.id)}`} className="wv-button wv-button-plain max-w-full max-[260px]:!px-2"><span className="min-w-0 [overflow-wrap:anywhere]">Sign in to submit your story</span> <ArrowRight size={17} className="shrink-0 max-[260px]:hidden" aria-hidden="true" /></button>
                            </div> : eligible.length > 0 ? <div data-event-active-picker={event.id}>{selectedStory && <p id={`event-submit-destination-${eventControlId}`} className="mb-2 [overflow-wrap:anywhere]">
                                Submitting to: <strong><bdi dir="auto">{displayTitle}</bdi></strong>
                            </p>}{selectedStory && <p id={`event-selected-story-${eventControlId}`} className="mb-2 [overflow-wrap:anywhere]">Selected story: <strong><bdi dir="auto">{choiceLabels.get(selectedStory.id) ?? displayEventStoryTitle(selectedStory.title)}</bdi></strong></p>}<label htmlFor={`event-story-${eventControlId}`}><BookMarked size={17} /> Choose your published story</label><div><select id={`event-story-${eventControlId}`} aria-describedby={`event-title-${eventControlId}`} dir="auto" disabled={submitting.has(event.id) || submissionNeedsCheck[event.id]} aria-busy={submitting.has(event.id)} value={eligible.some(book => book.id === selectedStories[event.id]) ? selectedStories[event.id] : ''} onChange={value => {
                                setSelectedStories(previous => ({ ...previous, [event.id]: value.target.value }));
                                storeEventSelection(event.id, value.target.value);
                                setSubmissionErrors(previous => previous[event.id] ? { ...previous, [event.id]: '' } : previous);
                                revealPlanningFieldFeedback(value.currentTarget, `event-selected-story-${eventControlId}`);
                            }}><option value="" disabled>Choose a story</option>{eligible.map(book => <option key={book.id} dir="auto" value={book.id}>{choiceLabels.get(book.id) ?? displayEventStoryTitle(book.title)}</option>)}</select><button type="button" disabled={!eligible.some(book => book.id === selectedStories[event.id])} aria-disabled={submitting.has(event.id) || undefined} aria-busy={submitting.has(event.id) || undefined} aria-describedby={selectedStory ? `event-submit-destination-${eventControlId} event-selected-story-${eventControlId}${submissionErrors[event.id] ? ` event-submission-error-${eventControlId}` : ""}` : undefined} onClick={click => void submit(event, click.detail === 0 ? click.currentTarget : null)} className="wv-button wv-button-primary aria-disabled:cursor-wait aria-disabled:opacity-70"><Send size={16} /> {submissionNeedsCheck[event.id] ? submitting.has(event.id) ? 'Checking submission…' : 'Check submission' : submitting.has(event.id) ? 'Submitting…' : submissionErrors[event.id] ? 'Retry submission' : 'Submit story'}</button></div>{submissionError}{selectedStory && <div className="mt-2">
                                
                                <a href={`/book/${encodeURIComponent(selectedStory.id)}`} target="_blank" rel="noopener" aria-describedby={`event-selected-story-${eventControlId}`} className="wv-button wv-button-plain wv-event-selected-story-link"><span>Check selected story (opens in a new tab)</span><ArrowRight size={15} aria-hidden="true" /></a>
                            </div>}</div> : receipt ? null : alreadySubmitted.length > 0 ? <>
                                <p>{alreadySubmitted.length === 1 ? 'Your story is already in this event.' : 'Your stories are already in this event.'}</p>
                                {alreadySubmitted.length === 1 ? <a href={`/book/${encodeURIComponent(alreadySubmitted[0].id)}`} className="wv-button wv-button-plain">View your submitted story <ArrowRight size={17} /></a> : <ul className="mt-2 space-y-1" aria-label="Your submitted stories">
                                    {alreadySubmitted.map(book => <li key={book.id}><a href={`/book/${encodeURIComponent(book.id)}`} className="inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-semibold underline underline-offset-4"><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{submittedStoryLabels.get(book.id) ?? displayEventStoryTitle(book.title)}</bdi><ArrowRight size={17} aria-hidden="true" className="shrink-0" /></a></li>)}
                                </ul>}
                            </> : matchingDrafts.length > 0 ? <>
                                <p>{matchingDrafts.length === 1
                                    ? <>You have a draft in <bdi dir="auto">{eventGenre}</bdi>. It needs to be published before you can submit it here.</>
                                    : <>You have drafts in <bdi dir="auto">{eventGenre}</bdi>. Publish one before submitting it here.</>}</p>
                                <a data-event-closing-action={event.id} href={matchingDrafts.length === 1 ? `/write/book/${encodeURIComponent(matchingDrafts[0].id)}/manage` : '/write'} className="wv-button wv-button-plain">
                                    {matchingDrafts.length === 1 ? 'Open matching draft in Studio' : 'Open Studio'} <ArrowRight size={17} aria-hidden="true" />
                                </a>
                            </> : matchingPublicationUnconfirmed ? <>
                                <p>WordWeft couldn’t confirm whether an existing story is published. Check your stories in Studio before starting a new one.</p>
                                <a data-event-closing-action={event.id} href="/write" className="wv-button wv-button-plain">Open Studio to check your stories <ArrowRight size={17} aria-hidden="true" /></a>
                            </> : <><p>{eventGenre ? <>Publish a story in <bdi dir="auto">{eventGenre}</bdi> to submit it here.</> : "This event’s genre couldn’t be confirmed. Check back before preparing a submission."}</p>{eventGenre && <a data-event-closing-action={event.id} href="/write/book/create" className="wv-button wv-button-plain">Start a new story in Studio <ArrowRight size={17} aria-hidden="true" /></a>}</>}{earlierSubmitted.length > 0 && <section aria-label="Your submitted stories" className="mt-4">
                                <p>Already submitted to this event</p>
                                <ul className="mt-2 space-y-1">
                                    {earlierSubmitted.map(book => <li key={book.id}><a href={`/book/${encodeURIComponent(book.id)}`} className="inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-semibold underline underline-offset-4"><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{submittedStoryLabels.get(book.id) ?? displayEventStoryTitle(book.title)}</bdi><ArrowRight size={17} aria-hidden="true" className="shrink-0" /></a></li>)}
                                </ul>
                            </section>}{!canChooseStory && submissionError}</footer>
                        </article>;
                    })}</div>}
                </section>
                <a href="#reading-growth-shortcuts" className="wv-button wv-button-plain mt-5" onClick={event => {
                    if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.detail === 0) {
                        requestAnimationFrame(() => document.getElementById("reading-growth-shortcuts")?.focus({ preventScroll: true }));
                    }
                }}>Back to reading goals and events shortcuts</a>
            </div><Footer />
        </div>
    );
};
