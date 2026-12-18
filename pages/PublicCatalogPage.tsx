import { revealPlanningFieldFeedback } from '../utils/planningTools';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, RefreshCw } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ResilientImage } from '../components/ResilientImage';
import { AgeRatingBadge } from '../components/AgeRatingBadge';
import { applyMetadata } from '../utils/pageMetadata';
import { isCurrentHistoryTraversal, navigatePath, revealNavigationResultLabel } from '../utils/navigation';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { parseRoute, metadataFor, bookPath, authorPath, safeImage, excerpt, publicBookTitle, publicBookAuthor, catalogStoryRows, hasIncompleteCatalogStories, catalogDisplayLabel } from '../seo/metadata.mjs';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { chapterSearchNumber } from '../utils/chapterSearchNumber';
import { canRunSearch } from '../utils/discoveryFilters';
import '../styles/support-v2.css';

function showCatalogueJumpFeedback(form: HTMLFormElement, messageId: string) {
    const control = document.activeElement;
    if (control instanceof HTMLElement && form.contains(control)) revealPlanningFieldFeedback(control, messageId);
}

function catalogSynopsis(book: { summary?: unknown; description?: unknown }) {
    const rawSummary = typeof book.summary === 'string' ? book.summary.trim() : '';
    const summary = /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(rawSummary) ? manuscriptPlainText(rawSummary)
        : /&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(rawSummary) ? manuscriptPlainText(rawSummary.replaceAll('<', '&lt;')) : rawSummary;
    if (summary) return summary;
    // Treat mathematical comparisons as prose while still removing actual formatting.
    return typeof book.description === 'string' ? excerpt(book.description.replace(/<(?=[\s\d=]|$)/g, '&lt;')) : '';
}

function catalogDisplayTitle(book: { title?: unknown }) {
    return manuscriptPlainText(publicBookTitle(book).replaceAll('<', '&lt;')) || 'Untitled story';
}

type CatalogBylineBook = { id: string; author?: { id?: unknown; name?: unknown } | null; authorId?: unknown };

function catalogBylineData(book: CatalogBylineBook) {
    const author = publicBookAuthor(book);
    const id = author?.id;
    const name = author?.name && manuscriptPlainText(author.name.replaceAll('<', '&lt;'));
    return { name, href: id && name ? authorPath(id) : null };
}

function CatalogByline({ book, onOpen }: {
    book: CatalogBylineBook;
    onOpen: React.MouseEventHandler<HTMLAnchorElement>;
}) {
    const { name, href } = catalogBylineData(book);
    return href ? <a key={href} dir="auto" className="wv-catalog-author" data-catalog-author={book.id} href={href} onClick={onOpen}>{name}</a> : <span dir="auto" className="wv-catalog-author">{name || 'Author unavailable'}</span>;
}

export const PublicCatalogPage: React.FC<{ path: string }> = ({ path }) => {
    const route = parseRoute(path);
    const collectionName = route.value && (route.filter === 'genre' || route.filter === 'tag') ? catalogDisplayLabel(route.value) : '';
    const collectionSearch = canRunSearch(collectionName) ? collectionName : '';
    const [data, setData] = useState<any>(null);
    const [error, setError] = useState<false | "load" | "wrong-page" | "unconfirmed-empty">(false);
    const [retry, setRetry] = useState(0);
    const [refreshingPartial, setRefreshingPartial] = useState(false);
    const [partialOutcome, setPartialOutcome] = useState<'failed' | 'still-incomplete' | null>(null);
    const refreshPath = useRef<string | null>(null);
    const [jumpError, setJumpError] = useState(false);
    const [alreadyThere, setAlreadyThere] = useState(false);
    const [returnedStoryUnavailable, setReturnedStoryUnavailable] = useState<{ path: string; nearBookId: string | null; bookId: string; bylineHref?: string | null; keyboard: boolean; byline?: boolean; bylineChanged?: boolean } | null>(null);
    const returnedStoryNotice = useRef<HTMLParagraphElement>(null);
    const keyboardPageJumpButton = useRef<HTMLButtonElement | null>(null);
    const unavailableHere = returnedStoryUnavailable?.path === path ? returnedStoryUnavailable : null;
    useEffect(() => { setReturnedStoryUnavailable(null); setJumpError(false); setAlreadyThere(false); }, [path]);
    useLayoutEffect(() => {
        const notice = returnedStoryNotice.current;
        if (!unavailableHere || !notice || document.activeElement !== document.body) return;
        if (unavailableHere.keyboard) notice.focus({ preventScroll: true });
        const bounds = notice.getBoundingClientRect();
        if (unavailableHere.keyboard || bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
            notice.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [unavailableHere]);
    const renderUnavailableNotice = () => <p ref={returnedStoryNotice} tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2" role="status">{unavailableHere?.byline
        ? unavailableHere.bylineChanged ? 'The author link for this story changed while the catalogue was refreshing.'
            : data?.incompleteStories ? 'That author link isn’t in the results loaded so far.' : 'That author link is no longer shown on this page.'
        : data?.incompleteStories ? 'That story isn’t in the results loaded so far.' : 'That story is no longer listed on this page.'}</p>;
    const catalog = useRef<HTMLDivElement>(null);
    const catalogHeading = useRef<HTMLHeadingElement>(null);
    const retryPathFromKeyboard = useRef<string | null>(null);
    const catalogueLoadingMessage = useRef<HTMLParagraphElement>(null);
    const focusedRetryMessage = useRef<HTMLParagraphElement | null>(null);
    const partialRetryReturn = useRef<{ path: string; destination: 'results' | 'page' } | null>(null);
    const partialRetryButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const button = partialRetryButton.current;
        if (button && (refreshingPartial || partialOutcome)) revealPlanningFieldFeedback(button, 'catalog-partial-notice');
    }, [refreshingPartial, partialOutcome]);
    useEffect(() => {
        if (partialRetryReturn.current === null || !data) return;
        const recovery = partialRetryReturn.current;
        partialRetryReturn.current = null;
        if (recovery.path !== path || document.activeElement !== document.body) return;
        const results = catalog.current?.querySelector<HTMLElement>(data.books.length ? '[data-catalog-count]' : '[data-catalog-empty]');
        const target = recovery.destination === 'page'
            ? catalog.current?.querySelector<HTMLElement>('[data-catalog-pagination] [aria-current="page"]') ?? results
            : results;
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 64) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [path, data]);
    useLayoutEffect(() => {
        if (retryPathFromKeyboard.current !== path) return;
        if (!data && !error) {
            const loading = catalogueLoadingMessage.current;
            if (!loading || document.activeElement !== catalogHeading.current) return;
            focusedRetryMessage.current = loading;
            loading.focus({ preventScroll: true });
            const bounds = loading.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (bounds.top < 96 || bounds.bottom > height - 68) loading.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        retryPathFromKeyboard.current = null;
        const formerNotice = focusedRetryMessage.current;
        focusedRetryMessage.current = null;
        if (document.activeElement !== catalogHeading.current &&
            !(document.activeElement === document.body && formerNotice && !formerNotice.isConnected)) return;
        const destination = catalog.current?.querySelector<HTMLElement>(error ? '[data-catalog-retry]' : '.wv-catalog-story-link, [data-catalog-empty]');
        destination?.focus();
        if (error && destination) {
            const explanation = document.getElementById('public-catalogue-load-explanation');
            const viewport = window.visualViewport;
            const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 4;
            const viewportBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
            const dock = document.querySelector('.v2-bottom-nav');
            const bottom = (dock?.getClientRects().length ? Math.min(viewportBottom, dock.getBoundingClientRect().top) : viewportBottom) - 4;
            const button = destination.getBoundingClientRect();
            const explanationTop = explanation?.getBoundingClientRect().top ?? button.top;
            // Keep both the reason and the focused action visible when they fit.
            const start = button.bottom - explanationTop <= bottom - top ? explanationTop : button.top;
            const shift = start < top ? start - top : Math.max(0, button.bottom - bottom);
            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
            return;
        }
        // The story link includes the entire cover. On short screens native
        // focus can stop inside the cover with the actual title below the dock.
        const title = destination?.querySelector<HTMLElement>('h2');
        if (title) {
            const { top, bottom } = title.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (top < 96 || bottom > height - 68) title.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [path, data, error]);
    useEffect(() => {
        if (data?.loadedCatalogPath !== path || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const destination = state.wordWeftCatalogReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.path !== path ||
            typeof destination.bookId !== 'string') return;
        const storyTarget = catalog.current?.querySelector<HTMLAnchorElement>(`a[data-catalog-story="${CSS.escape(destination.bookId)}"]`);
        const byline = typeof destination.bylineHref === 'string';
        const authorTarget = byline
            ? catalog.current?.querySelector<HTMLAnchorElement>(`a[data-catalog-author="${CSS.escape(destination.bookId)}"]`) : null;
        const target = byline ? (authorTarget?.getAttribute('href') === destination.bylineHref ? authorTarget : null) : storyTarget;
        const visibleCards = catalog.current?.querySelectorAll<HTMLAnchorElement>('a[data-catalog-story]');
        const fallbackCard = visibleCards?.length && Number.isSafeInteger(destination.position) && destination.position >= 0
            ? visibleCards[Math.min(visibleCards.length - 1, destination.position)] : null;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftCatalogReturn: null });
            const keyboard = destination.keyboard !== false;
            if (!target) {
                setReturnedStoryUnavailable({ path, nearBookId: storyTarget?.dataset.catalogStory ?? fallbackCard?.dataset.catalogStory ?? null,
                    bookId: destination.bookId, bylineHref: destination.bylineHref, keyboard, byline, bylineChanged: Boolean(authorTarget) });
                return;
            }
            if (!target.isConnected || document.activeElement !== document.body) return;
            if (keyboard) target.focus({ preventScroll: true });
            revealNavigationResultLabel(target, target.querySelector('h2') ?? target, keyboard);
        });
        return () => cancelAnimationFrame(frame);
    }, [data, path]);
    useEffect(() => {
        if (!isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftCatalogPaginationReturn;
        if (saved?.control !== 'discovery-link' && route.page !== 0 && data?.loadedCatalogPath !== path
            && !(saved?.control === 'recovery-link' && error)) return;
        if (!saved || saved.path !== path || saved.entryId !== state.wordWeftEntryId || (saved.control !== 'page-number' && saved.control !== 'page-submit' && typeof saved.href !== 'string')) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftCatalogPaginationReturn: null });
            if (document.activeElement !== document.body && document.activeElement !== catalogHeading.current) return;
            const links = catalog.current?.querySelectorAll<HTMLAnchorElement>(saved.control === 'recovery-link'
                ? '[data-catalog-recovery-link][href]' : saved.control === 'discovery-link'
                    ? '[data-catalog-discovery-links] a[href]' : '[data-catalog-pagination] a[href]');
            const destination = (saved.control === 'page-number'
                ? catalog.current?.querySelector<HTMLInputElement>('[data-catalog-pagination] input[name="page"]')
                : saved.control === 'page-submit'
                    ? catalog.current?.querySelector<HTMLButtonElement>('[data-catalog-jump-submit]')
                    : Array.from(links ?? []).find(link => link.getAttribute('href') === saved.href))
                ?? catalogHeading.current;
            if (!destination) return;
            destination.focus({ preventScroll: true });
            const rect = destination.getBoundingClientRect();
            if (rect.top < 96 || rect.bottom > window.innerHeight - 56) {
                destination.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [data, error, path, route.page]);
    useEffect(() => {
        if (route.page === 0) return;
        const controller = new AbortController();
        const preserveCards = refreshPath.current === path;
        if (!preserveCards) {
            setData(null);
            setRefreshingPartial(false);
        }
        setError(false);
        let failure: Exclude<typeof error, false> = "load";
        setPartialOutcome(null);
        const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
        fetch(`${base}/public/seo/catalog?page=${route.page}${route.filter ? `&${route.filter}=${encodeURIComponent(route.value)}` : ''}`, { signal: controller.signal })
            .then(response => { if (!response.ok) throw new Error('Stories could not be loaded. Please try again.'); return response.json(); })
            .then(result => {
                if (controller.signal.aborted) return;
                if (!Array.isArray(result?.books)) throw new Error('Stories could not be loaded. Please try again.');
                const responsePage = typeof result.page === 'string' && /^\d+$/.test(result.page.trim()) ? Number(result.page) : result.page;
                if (result.page != null && responsePage !== route.page) {
                    failure = "wrong-page";
                    throw new Error('The response didn’t match the requested page.');
                }
                const books = catalogStoryRows(result.books.map((book: any) =>
                    typeof book?.id === 'string' && book.id !== book.id.trim() ? { ...book, id: book.id.trim() } : book));
                if (result.books.length && !books.length) throw new Error('Stories could not be loaded. Please try again.');
                const restoreFocus = preserveCards && document.activeElement === catalog.current?.querySelector('[data-catalog-retry-partial]');
                const hasMore = result.hasMore === 'true' ? true : result.hasMore === 'false' ? false : result.hasMore;
                if (!books.length && hasMore !== false) {
                    failure = "unconfirmed-empty";
                    throw new Error('The catalogue did not confirm an empty page.');
                }
                const visible = { ...result, hasMore, books, incompleteStories: hasIncompleteCatalogStories(result.books), loadedCatalogPath: path };
                if (restoreFocus && !visible.incompleteStories) partialRetryReturn.current = { path, destination: 'results' };
                const activePageLink = document.activeElement;
                if (preserveCards && hasMore === false && !visible.incompleteStories &&
                    activePageLink instanceof HTMLAnchorElement && activePageLink.matches('[data-catalog-pagination] :is(a[rel="next"],[data-catalog-check-next]):focus-visible') &&
                    catalog.current?.contains(activePageLink)) {
                    partialRetryReturn.current = { path, destination: 'page' };
                }
                if (preserveCards) {
                    // Someone may have moved from Retry onto a card while the request was pending.
                    const active = document.activeElement;
                    if (active instanceof HTMLAnchorElement && catalog.current?.contains(active)) {
                        const bookId = active.dataset.catalogStory ?? active.dataset.catalogAuthor;
                        const byline = active.hasAttribute('data-catalog-author');
                        const refreshedBook = bookId ? books.find(book => book.id === bookId) : null;
                        const refreshedBylineHref = byline && refreshedBook ? catalogBylineData(refreshedBook).href : null;
                        const bylineChanged = !!refreshedBylineHref && refreshedBylineHref !== active.getAttribute('href');
                        const noLongerFocusable = refreshedBook ? byline && (!refreshedBylineHref || bylineChanged) : !visible.incompleteStories;
                        if (bookId && noLongerFocusable) {
                            const cards = [...catalog.current.querySelectorAll<HTMLAnchorElement>('a[data-catalog-story]')];
                            const index = cards.findIndex(link => link.dataset.catalogStory === bookId);
                            setReturnedStoryUnavailable({
                                path, bookId, bylineHref: byline ? active.getAttribute('href') : null, keyboard: true, byline, bylineChanged,
                                nearBookId: refreshedBook?.id ?? books[Math.min(Math.max(0, index), books.length - 1)]?.id ?? null,
                            });
                        }
                    }
                }
                if (preserveCards) {
                    setReturnedStoryUnavailable(previous => {
                        if (!previous || previous.path !== path) return previous;
                        const match = books.find(book => book.id === previous.bookId);
                        if (!match) return previous;
                        if (!previous.byline) return null;
                        const { href } = catalogBylineData(match);
                        return href && href === previous.bylineHref ? null : previous;
                    });
                }
                setData(previous => {
                    if (!preserveCards || !visible.incompleteStories || previous?.loadedCatalogPath !== path) return visible;
                    // An incomplete retry cannot establish that the stories already shown are gone.
                    const combined = new Map(previous.books.map(book => [book.id, book]));
                    for (const book of visible.books) combined.set(book.id, book);
                    return { ...visible, books: [...combined.values()] };
                });
                if (preserveCards && visible.incompleteStories) setPartialOutcome('still-incomplete');
                const meta = metadataFor(route, visible);
                if (route.filter === 'tag' && route.page === 1 && books.length < 3) meta.index = false;
                applyMetadata(meta);
                setRefreshingPartial(false);
                refreshPath.current = null;
            }).catch(() => {
                if (controller.signal.aborted) return;
                if (preserveCards) {
                    setPartialOutcome('failed');
                    setRefreshingPartial(false);
                    refreshPath.current = null;
                } else setError(failure);
            });
        return () => controller.abort();
    }, [path, retry]);
    const canOpenNextPage = !error && data?.hasMore === true && route.page < 100000;
    const canCheckNextPage = !error && data?.books.length > 0 && typeof data.hasMore !== 'boolean' && route.page < 100000;
    const lastKnownPage = !error && data?.hasMore === false && data.books.length > 0 && !data.incompleteStories ? route.page : null;
    const jumpPageLimit = lastKnownPage ?? 100000;
    const rememberCardLink = (event: React.MouseEvent<HTMLAnchorElement>, bookId: string, position: number, byline = false) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftCatalogReturn: entryId ? {
            entryId, path, bookId, position,
            keyboard: event.detail === 0 && document.activeElement === event.currentTarget,
            ...(byline ? { bylineHref: event.currentTarget.getAttribute('href') } : {}),
        } : null });
    };
    const rememberCatalogueLink = (event: React.MouseEvent<HTMLAnchorElement>, control: 'recovery-link' | 'discovery-link' = 'recovery-link') => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const link = event.currentTarget;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftCatalogPaginationReturn: entryId && event.detail === 0 && document.activeElement === link
            ? { entryId, path, control, href: link.getAttribute('href') } : null });
    };
    return <div className="wv-support">
        <div ref={catalog} className="wv-support-shell wv-public-catalog">
            <header className="wv-pagehead"><p className="wv-eyebrow">Read online</p><h1 ref={catalogHeading} tabIndex={-1}>{route.value ? route.filter === 'tag' ? <>Stories tagged <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi></> : <><bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi> stories</> : 'Stories and novels'}{route.page > 1 && <span className="mt-3 block text-base font-semibold leading-tight tracking-normal">Page {route.page.toLocaleString()}</span>}</h1><p className="wv-lead [overflow-wrap:anywhere]">{route.filter === 'tag' && route.value
                ? <>Explore published stories tagged <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi> on WordWeft. Browse book descriptions, meet their authors, and open a chapter to start reading.</>
                : route.filter === 'genre' && collectionName
                    ? <>Read <bdi dir="auto">{collectionName}</bdi> stories online on WordWeft. Discover novels and fiction from independent writers and explore their published chapters.</>
                    : metadataFor(route).description}</p>
                {!error && (data?.books.length ?? 0) >= 8 && (route.page > 1 || canOpenNextPage || canCheckNextPage) && <button type="button" className="wv-button mt-3 focus-visible:outline focus-visible:outline-2" onClick={() => {
                    const field = catalog.current?.querySelector<HTMLInputElement>('.wv-catalog-page-jump input[name=page]');
                    if (!field) return;
                    field.focus({ preventScroll: true });
                    field.select();
                    field.closest('form')?.scrollIntoView({ block: 'center', behavior: 'instant' });
                }}>Jump to page number</button>}
                <nav className="wv-catalog-links" aria-label="Other ways to discover stories" data-catalog-discovery-links><a href="/category?browse=genres" onClick={event => rememberCatalogueLink(event, 'discovery-link')}>Browse by genre <ArrowRight size={15} /></a><a href="/hooks" onClick={event => rememberCatalogueLink(event, 'discovery-link')}>Read an opening <ArrowRight size={15} /></a></nav></header>
            <p role="status" aria-atomic="true" data-catalog-count tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{data?.books.length ? `${data.books.length.toLocaleString()} ${data.books.length === 1 ? 'story' : 'stories'} ${data.incompleteStories ? 'shown on this page' : 'on this page'}` : null}</p>
            {route.page === 0 ? <section className="wv-empty wv-catalog-invalid-page"><BookOpen size={30} aria-hidden="true" />
                <h2>This catalogue page number is invalid.</h2>
                <p>Open the first page to browse this collection.</p>
                <a href={route.path} data-catalog-recovery-link onClick={event => rememberCatalogueLink(event)} className="wv-button wv-button-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Go to first page <ArrowRight size={18} /></a>
            </section> : error ? <section className="wv-empty" role="alert"><BookOpen size={30} aria-hidden="true" /><h2 id="public-catalogue-load-error">Couldn’t load page {route.page.toLocaleString()}{route.value ? route.filter === 'tag' ? <> of stories tagged <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi></> : <> of <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi> stories</> : " of the catalogue"}.</h2><p id="public-catalogue-load-explanation" className="max-[480px]:!mb-1">{error === 'wrong-page' ? 'WordWeft returned the wrong page. Try again to load the requested results.' : error === 'unconfirmed-empty' ? 'WordWeft couldn’t confirm whether there are stories on this page.' : 'Try again to stay on the same page in this collection.'}</p><button className="wv-button" type="button" aria-describedby="public-catalogue-load-error public-catalogue-load-explanation" data-catalog-retry onClick={event => { focusedRetryMessage.current = null;
                    retryPathFromKeyboard.current = event.detail === 0 && document.activeElement === event.currentTarget ? path : null;
                    if (retryPathFromKeyboard.current !== null) catalogHeading.current?.focus();
                    setRetry(value => value + 1); }}><RefreshCw size={16} /> Try again</button>
                {collectionSearch ? <div className="mt-2"><a href={`/search?q=${encodeURIComponent(collectionSearch)}`} data-catalog-recovery-link onClick={event => rememberCatalogueLink(event)} className="wv-button wv-catalog-genre-search focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span>Search for <bdi dir="auto">{collectionSearch}</bdi></span><ArrowRight size={16} aria-hidden="true" /></a></div>
                    : collectionName && route.page > 1 ? <div className="mt-2"><a href={route.path} data-catalog-recovery-link onClick={event => rememberCatalogueLink(event)} className="wv-button wv-catalog-genre-search focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Go to first page <ArrowRight size={16} aria-hidden="true" /></a></div> : null}
            </section> : !data ? <div role="status" aria-live="polite"><p ref={catalogueLoadingMessage} tabIndex={-1} className="wv-hint [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2">Loading page {route.page.toLocaleString()}{route.value ? route.filter === 'tag' ? <> of stories tagged <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi></> : <> of <bdi dir="auto">{catalogDisplayLabel(route.value)}</bdi> stories</> : " of the story catalogue"}…</p><div className="wv-catalog-grid wv-catalog-skeleton" aria-hidden="true">{[0, 1, 2, 3].map(item => <div key={item}><div /><span /><span /></div>)}</div></div> : <>
                {data.incompleteStories && <div className="mb-3"><p id="catalog-partial-notice" className="wv-hint" role="status">{refreshingPartial ? 'Checking for missing stories. The stories already loaded are still below.' : partialOutcome === 'failed' ? 'Couldn’t retry the missing stories. The stories already loaded are still below.' : partialOutcome === 'still-incomplete' ? 'Some stories are still unavailable after retrying. The stories already loaded are below.' : 'Some stories on this page could not be shown.'}</p><button type="button" ref={partialRetryButton} data-catalog-retry-partial className="wv-button aria-disabled:cursor-wait" aria-disabled={refreshingPartial || undefined} aria-describedby="catalog-partial-notice" onClick={() => {
                    if (refreshingPartial) return;
                    refreshPath.current = path;
                    setRefreshingPartial(true);
                    setRetry(value => value + 1);
                }}>{refreshingPartial ? 'Retrying missing stories…' : 'Retry missing stories'}</button></div>}
                {unavailableHere && !data.books.some(book => book.id === unavailableHere.nearBookId) && <div className="mt-3 mb-2">{renderUnavailableNotice()}</div>}
                <div className="wv-catalog-grid">{data.books.map((book, position) => <article key={book.id} className="ww-arrive">{unavailableHere?.nearBookId === book.id && renderUnavailableNotice()}<a className="wv-catalog-story-link" href={bookPath(book.id)} data-catalog-story={book.id} onFocus={event => {
                    const link = event.currentTarget;
                    const title = link.querySelector('h2');
                    if (title && link.matches(':focus-visible')) revealNavigationResultLabel(link, title, true);
                }} onClick={event => rememberCardLink(event, book.id, position)}><span className="wv-catalog-cover" aria-hidden="true"><ResilientImage src={safeImage(book.coverUrl)} alt="" fallbackLabel={catalogDisplayTitle(book)} variant="cover" width={200} height={300} loading="lazy" /></span><h2 dir="auto">{catalogDisplayTitle(book)}</h2></a>{book.ageRating === 'TEEN_13' ? <div className="my-1"><span className="age-rating-badge age-rating-teen_13">Teen 13+</span></div> : book.ageRating == null ? <div className="my-1"><AgeRatingBadge rating={null} compact /></div> : null}<CatalogByline book={book} onOpen={event => rememberCardLink(event, book.id, position, true)} /><p dir="auto" className="whitespace-pre-line [unicode-bidi:plaintext] [overflow-wrap:anywhere]">{catalogSynopsis(book) || 'No synopsis available.'}</p></article>)}</div>
                {!data.books.length && <section className="wv-empty"><BookOpen size={30} aria-hidden="true" />
                    <h2 tabIndex={-1} data-catalog-empty className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{route.page > 1 ? 'No stories on this page.' : 'No published stories here yet.'}</h2>
                    <p>{route.page > 1 ? 'Go back to the first page to see what this collection has available.' : 'Explore the catalogue to find another story.'}</p>
                    <a href={route.page > 1 ? route.path : '/category'} data-catalog-recovery-link onClick={event => rememberCatalogueLink(event)} className="wv-button wv-button-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{route.page > 1 ? 'Go to first page' : 'Browse stories'} <ArrowRight size={18} /></a>
                    {route.page === 1 && collectionSearch && <a href={`/search?q=${encodeURIComponent(collectionSearch)}`} data-catalog-recovery-link onClick={event => rememberCatalogueLink(event)} className="wv-button wv-catalog-genre-search mt-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span>Search for <bdi dir="auto">{collectionSearch}</bdi></span><ArrowRight size={16} aria-hidden="true" /></a>}
                </section>}
            </>}
            {(route.page > 1 || canOpenNextPage || canCheckNextPage) && (
                <nav className="wv-catalog-pagination [&_a:focus-visible]:outline [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2" aria-label="Pagination" data-catalog-pagination onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
                    if (!link) return;
                    const entryId = readHistoryState().wordWeftEntryId;
                    updateHistoryState({ wordWeftCatalogPaginationReturn: event.detail === 0 && document.activeElement === link && entryId
                        ? { entryId, path, href: link.getAttribute('href') } : null });
                }}>
                    {route.page > 1 && <a className="wv-button" rel="prev" href={`${route.path}${route.page > 2 ? `?page=${route.page - 1}` : ''}`}><ArrowLeft size={16} /> Previous: page {(route.page - 1).toLocaleString()}</a>}
                    <span aria-current="page" tabIndex={-1} className="rounded-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Page {route.page.toLocaleString()}{!error && data?.hasMore === false && data.books.length > 0 && !data.incompleteStories && <small className="block text-xs font-normal">Last page</small>}</span>
                    {canCheckNextPage && <><p id="public-catalogue-more-unknown" className="wv-hint">The end of this collection hasn’t been confirmed.</p><a data-catalog-check-next aria-describedby="public-catalogue-more-unknown" className="wv-button" href={`${route.path}?page=${route.page + 1}`}>Check page {(route.page + 1).toLocaleString()} <ArrowRight size={16} aria-hidden="true" /></a></>}
                    {canOpenNextPage && <a className="wv-button" rel="next" href={`${route.path}?page=${route.page + 1}`}>Next: page {(route.page + 1).toLocaleString()} <ArrowRight size={16} /></a>}
                    {route.page === 100000 && !error && data?.books.length > 0 && data.hasMore !== false && <div className="w-full text-center"><p className="wv-hint">{data.hasMore === true ? "You’ve reached the browsing limit, but there are more stories in this collection." : "You’ve reached the browsing limit. WordWeft couldn’t confirm whether this is the end of the collection."}</p><a className="wv-button" href={route.value ? `/search?q=${encodeURIComponent(catalogDisplayLabel(route.value))}` : '/search'}>Search for more stories <ArrowRight size={16} aria-hidden="true" /></a></div>}
                    {route.page > 2 && (error || (data?.books.length ?? 0) > 0) && <a className="wv-button max-[480px]:col-span-2 max-[480px]:justify-self-center" href={route.path}>First page</a>}
                    <form action={route.path} className="wv-catalog-page-jump flex w-full flex-wrap items-end justify-center gap-2 max-[480px]:col-span-2 max-[480px]:grid max-[480px]:grid-cols-[minmax(0,1fr)_auto]" onKeyDown={event => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing
                            && (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)) event.preventDefault();
                    }} onSubmit={event => {
                        event.preventDefault();
                        const keyboardButton = keyboardPageJumpButton.current;
                        keyboardPageJumpButton.current = null;
                        const value = new FormData(event.currentTarget).get('page');
                        // Some locales begin grouping only at five digits. A locale's decimal mark
                        // must never be mistaken for the comma used by the ordinal parser.
                        const numberParts = new Intl.NumberFormat().formatToParts(100000.1);
                        const separator = numberParts.find(part => part.type === 'group')?.value;
                        const decimalMark = numberParts.find(part => part.type === 'decimal')?.value;
                        const pageText = typeof value === 'string' ? value.trim() : '';
                        const normalizedPage = separator && separator !== ',' ? pageText.replaceAll(separator, ',') : pageText;
                        const hasDecimalMark = decimalMark !== undefined && pageText.includes(decimalMark);
                        const wantedPage = !hasDecimalMark && /^[\p{Decimal_Number},]{1,12}$/u.test(normalizedPage) ? chapterSearchNumber(normalizedPage) : NaN;
                        if (!Number.isInteger(wantedPage) || wantedPage < 1 || wantedPage > jumpPageLimit) {
                            setJumpError(true);
                            const field = event.currentTarget.querySelector<HTMLInputElement>('input[name=page]');
                            field?.focus();
                            field?.select();
                            showCatalogueJumpFeedback(event.currentTarget, 'catalog-page-jump-error');
                            return;
                        }
                        setJumpError(false);
                        if (wantedPage === route.page) { setAlreadyThere(true); showCatalogueJumpFeedback(event.currentTarget, 'catalog-page-jump-current'); return; }
                        setAlreadyThere(false);
                        const entryId = readHistoryState().wordWeftEntryId;
                        const field = event.currentTarget.elements.namedItem('page');
                        const active = document.activeElement;
                        const control = active === field ? 'page-number' : keyboardButton && active === keyboardButton ? 'page-submit' : null;
                        updateHistoryState({ wordWeftCatalogPaginationReturn: entryId && control
                            ? { entryId, path, control } : null });
                        navigatePath(wantedPage === 1 ? route.path : `${route.path}?page=${wantedPage}`);
                    }}>
                        <label className="grid min-w-0 gap-1 text-xs font-semibold">Page number
                            <input defaultValue={route.page.toLocaleString(undefined, { useGrouping: false })} key={path} name="page" type="text" inputMode="numeric" onChange={() => { setJumpError(false); setAlreadyThere(false); }} aria-invalid={jumpError || undefined} aria-describedby={jumpError ? "catalog-page-jump-error" : undefined} title={`Enter a page number from ${(1).toLocaleString()} to ${jumpPageLimit.toLocaleString()}`} className="h-11 w-24 max-w-full rounded-md border border-current bg-transparent px-2 text-sm focus-visible:outline focus-visible:outline-2 max-[480px]:!w-full max-[480px]:!min-w-0" />
                        </label>
                        <button className="wv-button focus-visible:outline focus-visible:outline-2" data-catalog-jump-submit type="submit" onClick={event => {
                            keyboardPageJumpButton.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                        }}>Go to page</button>{jumpError && <p id="catalog-page-jump-error" data-catalog-jump-feedback role="alert" className="w-full text-center text-sm max-[480px]:col-span-2">Enter a whole page number from {(1).toLocaleString()} to {jumpPageLimit.toLocaleString()}.</p>}{alreadyThere && !jumpError && <p id="catalog-page-jump-current" data-catalog-jump-feedback role="status" className="w-full text-center text-sm max-[480px]:col-span-2">You’re already on page {route.page.toLocaleString()}.</p>}
                    </form>
                </nav>
            )}
        </div><Footer />
    </div>;
};
