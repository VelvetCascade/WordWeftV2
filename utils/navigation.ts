import { chapterPath } from '../seo/metadata.mjs';
import { internalNavigationTrail, returnNavigationTarget, lastMatchingTrailIndex, type NavigationTrailEntry } from './navigationHistory';
import { flushHistoryState, readHistoryState, updateHistoryState } from './historyEntryState';
let navigationLock: { url: string; message: string } | null = null;
let traversedEntry: { url: string; id: string } | null = null;
export const isCurrentHistoryTraversal = () => !!traversedEntry &&
    traversedEntry.url === currentUrl() && traversedEntry.id === window.history.state?.wordWeftEntryId;
let pendingScroll: { x: number; y: number } | null = null;
let lastEntry: { url: string; state: Record<string, any> } | null = null;
export const consumeNavigationScroll = () => {
    const value = pendingScroll;
    pendingScroll = null;
    return value;
};
const recordScroll = () => updateHistoryState({ wordWeftScroll: { x: window.scrollX, y: window.scrollY } });
const saveScroll = () => { recordScroll(); flushHistoryState(); };

const currentUrl = () => window.location.pathname + window.location.search + window.location.hash;
const entryId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const trail = () => internalNavigationTrail(readHistoryState().wordWeftReturnTrail);
const rememberEntry = () => { lastEntry = { url: currentUrl(), state: readHistoryState() }; };
const ensureEntry = () => {
    if (!window.history.state?.wordWeftEntryId) {
        flushHistoryState();
        window.history.replaceState({ ...readHistoryState(), wordWeftEntryId: entryId(), wordWeftReturnTrail: [] }, '');
    }
};
const nextEntryState = (source: { url: string; state: Record<string, any> }) => ({
    wordWeftEntryId: entryId(),
    wordWeftReturnTrail: [...internalNavigationTrail(source.state.wordWeftReturnTrail),
        { url: source.url, id: source.state.wordWeftEntryId } as NavigationTrailEntry].slice(-40),
});

export const lockNavigation = (message: string) => {
    navigationLock = { url: currentUrl(), message };
    const beforeUnload = (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = message;
        return message;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
        navigationLock = null;
        window.removeEventListener('beforeunload', beforeUnload);
    };
};

export type BlockedHistoryDestination = { path: string; entryId: string };
export const restoreLockedNavigation = (browserTraversal = false) => {
    if (!navigationLock) return false;
    const attemptedUrl = currentUrl();
    const entry = window.history.state?.wordWeftEntryId;
    const blockedHistoryDestination: BlockedHistoryDestination | undefined =
        browserTraversal && attemptedUrl !== navigationLock.url &&
        !attemptedUrl.startsWith('//') && typeof entry === 'string' && entry &&
        !window.location.pathname.startsWith('/api/') && !/\.[a-z0-9]+$/i.test(window.location.pathname)
            ? { path: attemptedUrl, entryId: entry } : undefined;
    if (attemptedUrl !== navigationLock.url) {
        window.history.replaceState(window.history.state, '', navigationLock.url);
    }
    // Keep the existing detail contract for all other guard consumers.
    window.dispatchEvent(Object.assign(
        new CustomEvent('wordweft:navigation-blocked', { detail: navigationLock.message }),
        { blockedHistoryDestination },
    ));
    return true;
};

/** Reveal the useful label below a tall cover after the app's generic focus adjustment. */
export function revealNavigationResultLabel(target: HTMLElement, label: HTMLElement, keyboard: boolean) {
    const reveal = () => {
        if (!label.isConnected || (keyboard && document.activeElement !== target)) return;
        const bounds = label.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) label.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    if (keyboard && label !== target) requestAnimationFrame(reveal);
    else reveal();
}

export const isNavigationLocked = () => navigationLock !== null;
export const routePath = () => window.location.pathname + window.location.search;
export const navigatePath = (path: string, replace = false, prepareDestination?: () => void) => {
    if (isNavigationLocked()) {
        restoreLockedNavigation();
        return;
    }
    const target = new URL(path.replace(/^#/, ''), window.location.origin);
    if (target.origin !== window.location.origin) return;
    const next = target.pathname + target.search + target.hash;
    if (next === routePath() + window.location.hash) return;
    ensureEntry();
    if (!replace) window.dispatchEvent(new Event('wordweft:before-navigation'));
    saveScroll();
    pendingScroll = null;
    traversedEntry = null;
    const state = replace ? readHistoryState() : nextEntryState({ url: currentUrl(), state: readHistoryState() });
    window.history[replace ? 'replaceState' : 'pushState'](state, '', next);
    // Destination controls must be ready before route listeners mount the new view.
    prepareDestination?.();
    rememberEntry();
    window.dispatchEvent(new Event('wordweft:navigate'));
};
/** Preserve old shared #/ links and editor actions while exposing crawlable URLs. */
export const installNavigation = () => {
    window.history.scrollRestoration = 'manual';
    const restoreScroll = (event: PopStateEvent) => {
        // Fragment navigation can create a history entry with no app state.
        // Keep its origin so policy contents still return to the correct task.
        if (!event.state?.wordWeftEntryId && lastEntry && !window.location.hash.startsWith('#/') &&
            currentUrl().split('#')[0] === lastEntry.url.split('#')[0]) {
            window.history.replaceState(nextEntryState(lastEntry), '');
        }
        const position = readHistoryState().wordWeftScroll;
        pendingScroll = position && Number.isFinite(position.x) && Number.isFinite(position.y) ? position : { x: 0, y: 0 };
        if (!window.location.hash.startsWith('#/')) {
            ensureEntry();
            rememberEntry();
            traversedEntry = { url: currentUrl(), id: window.history.state.wordWeftEntryId };
        }
    };
    // Capture every position in memory; coalesce native persistence instead of
    // consuming WebKit's shared history budget once per animation frame.
    window.addEventListener('scroll', recordScroll, { passive: true });
    window.addEventListener('pagehide', flushHistoryState);
    window.addEventListener('popstate', restoreScroll);
    const migrateHash = (initial = false) => {
        if (window.location.hash.startsWith('#/')) {
            const target = window.location.hash.slice(1);
            if (!target.startsWith('//')) {
                const state = !initial && lastEntry && lastEntry.url !== target ? nextEntryState(lastEntry) : readHistoryState();
                window.history.replaceState(state, '', target);
            }
        } else if (lastEntry && currentUrl() !== lastEntry.url && currentUrl().split('#')[0] === lastEntry.url.split('#')[0] &&
            window.history.state?.wordWeftEntryId === lastEntry.state.wordWeftEntryId) {
            window.history.replaceState(nextEntryState(lastEntry), '');
        }
        if (traversedEntry?.url !== currentUrl() || traversedEntry?.id !== window.history.state?.wordWeftEntryId) traversedEntry = null;
        ensureEntry(); rememberEntry();
    };
    migrateHash(true);
    const handleHashChange = () => migrateHash();
    window.addEventListener('hashchange', handleHashChange);
    const click = (event: MouseEvent) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
        if (!anchor || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self') || anchor.dataset.nativeNavigation !== undefined) return;
        const raw = anchor.getAttribute('href') || '';
        if (raw.startsWith('#') && !raw.startsWith('#/')) return;
        const target = new URL(raw.replace(/^#\//, '/'), window.location.href);
        if (target.origin !== window.location.origin || /\.[a-z0-9]+$/i.test(target.pathname) || target.pathname.startsWith('/api/')) return;
        if (isNavigationLocked()) { event.preventDefault(); restoreLockedNavigation(); return; }
        event.preventDefault(); navigatePath(target.pathname + target.search + target.hash);
    };
    document.addEventListener('click', click);
    return () => {
        flushHistoryState();
        document.removeEventListener('click', click); window.removeEventListener('hashchange', handleHashChange);
        window.removeEventListener('scroll', recordScroll); window.removeEventListener('popstate', restoreScroll);
        window.removeEventListener('pagehide', flushHistoryState);
    };
};
export const goBackOrReplace = (fallbackPath: string) => {
    const target = returnNavigationTarget(trail(), currentUrl());
    if (target && window.history.length > target.distance) { window.history.go(-target.distance); return; }
    navigatePath(fallbackPath, true);
};
export const getReturnNavigation = (fallbackPath = '/', fallbackLabel = 'Back to discover') => {
    const target = typeof window !== 'undefined' ? returnNavigationTarget(trail(), currentUrl()) : null;
    let href = fallbackPath;
    if (target) {
        try {
            const url = new URL(target.url, window.location.origin);
            if (url.origin === window.location.origin) href = url.href;
        } catch { /* An invalid history entry is not an openable link. */ }
    }
    return {
        label: target?.label || fallbackLabel,
        href,
        // Resolve on activation too: a native section anchor may have added entries.
        onClick: () => goBackOrReplace(fallbackPath),
    };
};
export const replaceHash = (path: string) => navigatePath(path, true);
export const openReaderFromStory = (bookId: string, chapterIndex: number, chapterId?: string) => {
    navigatePath(chapterId ? chapterPath(bookId, chapterId) : `/read/book/${bookId}/chapter/${chapterIndex}`);
    updateHistoryState({ wordWeftReaderParent: bookId });
};
export const replaceReaderChapter = (bookId: string, chapterIndex: number, chapterId?: string) => {
    flushHistoryState();
    window.history.replaceState(readHistoryState(), '', chapterId ? chapterPath(bookId, chapterId) : `/read/book/${bookId}/chapter/${chapterIndex}`);
    rememberEntry();
};
export const returnToStory = (bookId: string, keyboard = false) => {
    const entries = trail();
    const path = `/book/${encodeURIComponent(bookId)}`;
    const index = lastMatchingTrailIndex(entries, entry => entry.url.split('?')[0].split('#')[0] === path);
    const distance = entries.length - index;
    if (index >= 0 && window.history.length > distance) { window.history.go(-distance); return; }
    navigatePath(path, true, () => {
        const entry = readHistoryState().wordWeftEntryId;
        if (keyboard && entry) updateHistoryState({ wordWeftKeyboardStoryReturn: { path, entry } });
    });
};
