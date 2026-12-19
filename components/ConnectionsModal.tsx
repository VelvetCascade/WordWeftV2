import { revealPlanningFieldFeedback } from '../utils/planningTools';
import '../styles/account-v2.css';
import { useDialog } from '../hooks/useDialog';
import { navigatePath } from '../utils/navigation';

import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import type { Author } from '../types';
import { XMarkIcon, UserCircleIcon } from './icons/Icons';
import * as api from '../api/client';
import { ResilientImage } from './ResilientImage';
import { plainText } from '../seo/metadata.mjs';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

const connectionBioText = (value: unknown) => {
    if (typeof value !== 'string') return '';
    return /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(value)
        ? plainText(value.replace(/<\/?(?:strong|em|b|i|u|span|a|mark|small|s|code)\b[^>]*>/giu, '')) : decodeDisplayEntities(value);
};

interface ConnectionsModalProps {
    dialogId?: string;
    isOpen: boolean;
    onClose: () => void;
    title: string;
    subjectName?: string;
    userId: string;
    reportedTotal?: number | null;
    type: 'followers' | 'following';
    viewerId?: string;
    onSignIn?: () => void;
    onOwnUnfollow?: (targetId: string) => void;
    onOpenProfile?: (visit: { targetId: string; query: string; keyboard: boolean }) => void;
    resumeVisit?: { targetId: string; query: string; keyboard: boolean };
}

export const ConnectionsModal: React.FC<ConnectionsModalProps> = ({ dialogId, isOpen, onClose, title, subjectName, userId, reportedTotal, type, viewerId, onOwnUnfollow, onOpenProfile, resumeVisit, onSignIn = () => { window.location.hash = '/auth'; } }) => {
    const [users, setUsers] = useState<Author[]>([]);
    const backdropPress = useRef(false);
    const listScope = JSON.stringify([userId, type, viewerId ?? null]);
    const [loadedScope, setLoadedScope] = useState<string | null>(null);
    const connectionNamePrefix = React.useId();
    const latestReportedTotal = useRef(reportedTotal);
    latestReportedTotal.current = reportedTotal;
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const showLoading = isLoading || (loadedScope !== listScope && !error);
    const [partialConnections, setPartialConnections] = useState(false);
    const [partialLoading, setPartialLoading] = useState(false);
    const [partialFailed, setPartialFailed] = useState(false);
    const partialRetry = useRef<{ scope: string; trigger: HTMLButtonElement; keyboard: boolean } | null>(null);
    const partialRetryResult = useRef<typeof partialRetry.current>(null);
    const [followErrors, setFollowErrors] = useState<Record<string, string>>({});
    const [followChecks, setFollowChecks] = useState<Record<string, { wasFollowing: boolean }>>({});
    const followCheckKey = (targetId: string) => JSON.stringify([viewerId, targetId]);
    const [notice, setNotice] = useState<{ name: string; action: 'followed' | 'unfollowed' | 'removed' | 'unchanged-following' | 'unchanged-not-following' } | null>(null);
    const noticeRef = useRef<HTMLParagraphElement>(null);
    const focusNotice = useRef(false);
    useEffect(() => {
        if (!isOpen || !notice || !focusNotice.current) return;
        focusNotice.current = false;
        noticeRef.current?.focus();
    }, [isOpen, notice]);
    const [retry, setRetry] = useState(0);
    const [connectionQuery, setConnectionQuery] = useState('');
    const [namePasteWarning, setNamePasteWarning] = useState(false);
    const nameSearchLimit = 200;
    const [keepNameSearch, setKeepNameSearch] = useState(false);
    const [connectionComposition, setConnectionComposition] = useState<string | null>(null);
    const composingConnectionQuery = useRef(false);
    const connectionInput = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => {
        const field = connectionInput.current;
        const pane = field?.closest<HTMLElement>('[data-connections-scroll]');
        if (namePasteWarning && field && pane) {
            revealPlanningFieldFeedback(field, 'connections-name-paste-limit', { element: pane });
        }
    }, [namePasteWarning]);
    const restoredVisit = useRef(false);
    useEffect(() => {
        setConnectionQuery(isOpen ? resumeVisit?.query ?? '' : '');
        setNamePasteWarning(false);
        setKeepNameSearch(isOpen && !!resumeVisit?.query);
        restoredVisit.current = false;
        setConnectionComposition(null);
        composingConnectionQuery.current = false;
    }, [isOpen, userId, type, resumeVisit]);
    const [pendingUsers, setPendingUsers] = useState<Set<string>>(new Set());
    const followRequests = useRef(new Set<string>());
    const activeListRefresh = useRef<{ viewerId: string | undefined; changes: Map<string, boolean> } | null>(null);
    const activeList = useRef({ isOpen, userId, type, viewerId });
    activeList.current = { isOpen, userId, type, viewerId };

    useEffect(() => {
        if (isOpen) {
            let active = true;
            const refresh = { viewerId, changes: new Map<string, boolean>() };
            activeListRefresh.current = refresh;
            const retryingPartial = partialRetry.current;
            partialRetry.current = null;
            const preserveUsers = retryingPartial?.scope === listScope;
            setPartialFailed(false);
            if (preserveUsers) setPartialLoading(true);
            else {
                setPartialLoading(false);
                setIsLoading(true);
                setError('');
                setPartialConnections(false);
                setFollowErrors({});
                setNotice(null);
                focusNotice.current = false;
            }
            const fetchFn = type === 'followers' ? api.getUserFollowers : api.getUserFollowing;
            fetchFn(userId).then(data => {
                if (!active) return;
                if (!Array.isArray(data)) throw new Error('These connections could not be loaded.');
                const readable = data.flatMap(user => {
                    if (!user || typeof user.id !== 'string' || !user.id.trim() || typeof user.name !== 'string') return [];
                    const name = decodeDisplayEntities(user.name).trim();
                    return name ? [{ ...user, id: user.id.trim(), name }] : [];
                });
                if (data.length && !readable.length) throw new Error('These connections could not be loaded.');
                const uniqueLoadedCount = new Set(readable.map(profile => profile.id)).size;
                const total = latestReportedTotal.current;
                // The count and the profiles are fetched separately. A nonempty
                // shortfall still leaves some connections unconfirmed.
                const fewerThanReported = (uniqueLoadedCount > 0 || (preserveUsers && loadedScope === listScope))
                    && typeof total === 'number' && Number.isSafeInteger(total) && total > uniqueLoadedCount;
                const incomplete = readable.length < data.length || fewerThanReported;
                setPartialConnections(incomplete);
                setUsers(previous => {
                    const seen = new Set<string>();
                    // An incomplete retry can fill gaps, but can’t confirm
                    // that a previously visible profile has disappeared.
                    const rows = preserveUsers && loadedScope === listScope && incomplete
                        ? [...readable, ...previous] : readable;
                    return rows.flatMap(user => {
                        if (seen.has(user.id)) return [];
                        seen.add(user.id);
                        const change = refresh.changes.get(user.id);
                        if (change === false && type === 'following' && userId === viewerId) return [];
                        return [change === undefined ? user : { ...user, isFollowing: change }];
                    });
                });
                setLoadedScope(listScope);
                if (preserveUsers && !incomplete && document.activeElement === retryingPartial.trigger) {
                    partialRetryResult.current = retryingPartial;
                }
            }).catch(failure => {
                if (!active) return;
                if (preserveUsers) setPartialFailed(true);
                else setError(failure instanceof Error ? failure.message : 'These connections could not be loaded.');
            }).finally(() => {
                if (activeListRefresh.current === refresh) activeListRefresh.current = null;
                if (!active) return;
                if (preserveUsers) setPartialLoading(false);
                else setIsLoading(false);
            });
            return () => { active = false; if (activeListRefresh.current === refresh) activeListRefresh.current = null; };
        }
    }, [isOpen, listScope, retry]);

    const dialogRef = useDialog(isOpen, onClose);
    useLayoutEffect(() => {
        const pending = partialRetryResult.current;
        if (!pending) return;
        partialRetryResult.current = null;
        if (!isOpen || pending.scope !== listScope || partialConnections) return;
        if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
        const target = connectionInput.current ?? dialogRef.current?.querySelector<HTMLElement>('[data-connection-retry-result]');
        target?.focus({ preventScroll: true });
        if (pending.keyboard) target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [dialogRef, isOpen, listScope, partialConnections, users]);
    const returnedConnectionNotice = useRef<HTMLParagraphElement>(null);
    const returnedConnectionMissing = !!resumeVisit && !showLoading && !error && loadedScope === listScope &&
        !users.some(user => user.id === resumeVisit.targetId);
    useEffect(() => {
        if (!isOpen || showLoading || error || !resumeVisit?.keyboard || restoredVisit.current) return;
        const frame = requestAnimationFrame(() => {
            restoredVisit.current = true;
            const current = document.activeElement;
            const heading = dialogRef.current?.querySelector('[data-dialog-focus]');
            if (current !== document.body && current !== heading) return;
            const path = `/author/${encodeURIComponent(resumeVisit.targetId)}`;
            const link = Array.from(dialogRef.current?.querySelectorAll<HTMLAnchorElement>('a.ww-connection-profile') ?? [])
                .find(anchor => anchor.getAttribute('href') === path);
            const target = link ?? returnedConnectionNotice.current ?? connectionInput.current;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [dialogRef, isOpen, showLoading, error, resumeVisit]);
    const retryLoadingStatus = useRef<HTMLDivElement>(null);
    const retryFocus = useRef<{ trigger: HTMLButtonElement; userId: string; type: typeof type } | null>(null);
    useEffect(() => {
        const pending = retryFocus.current;
        if (!pending) return;
        if (!isOpen || pending.userId !== userId || pending.type !== type) {
            retryFocus.current = null;
            return;
        }
        if (isLoading) {
            if (document.activeElement === document.body || document.activeElement === pending.trigger) {
                retryLoadingStatus.current?.focus({ preventScroll: true });
            }
            return;
        }
        retryFocus.current = null;
        if (document.activeElement !== document.body && document.activeElement !== pending.trigger && document.activeElement !== retryLoadingStatus.current) return;
        dialogRef.current?.querySelector<HTMLElement>('[data-connection-retry-result]')?.focus();
    }, [dialogRef, error, isLoading, isOpen, type, userId, users]);


    const handleFollowToggle = async (user: Author, trigger: HTMLButtonElement, keyboard: boolean) => {
        if (!viewerId) { onClose(); onSignIn(); return; }
        if (user.id === viewerId || followRequests.current.has(user.id)) return;
        followRequests.current.add(user.id);
        const checkKey = followCheckKey(user.id);
        const check = followChecks[checkKey];
        const wasFollowing = check?.wasFollowing ?? user.isFollowing === true;
        const requestedFollowing = !wasFollowing;
        setFollowErrors(previous => ({ ...previous, [user.id]: '' }));
        setNotice(null);
        setPendingUsers(previous => new Set(previous).add(user.id));
        try {
            let nextFollowing: boolean;
            if (check) {
                // The owner's Following list records the relationship even if
                // a public author response omits the viewer's follow flag.
                const following = await api.getUserFollowing(viewerId);
                if (!Array.isArray(following) || following.some(person => !person || typeof person.id !== 'string' || !person.id.trim())
                    || new Set(following.map(person => person.id)).size !== following.length) throw new Error('Could not verify the following list.');
                nextFollowing = following.some(person => person.id === user.id);
            } else {
                const confirmed = wasFollowing ? await api.unfollowUser(user.id) : await api.followUser(user.id);
                const following: unknown = confirmed?.isFollowing;
                const status = following === 'true' ? true : following === 'false' ? false : following;
                if (confirmed?.id !== user.id || status !== requestedFollowing) throw new Error('Follow status was not confirmed.');
                nextFollowing = requestedFollowing;
            }
            const current = activeList.current;
            if (current.viewerId !== viewerId) return;
            if (check) setFollowChecks(previous => { const next = { ...previous }; delete next[checkKey]; return next; });
            const refresh = activeListRefresh.current;
            if (refresh?.viewerId === viewerId) refresh.changes.set(user.id, nextFollowing);
            const initiatedInOwnFollowing = type === 'following' && userId === viewerId;
            const viewingOwnFollowing = current.type === 'following' && current.userId === viewerId;
            if (!nextFollowing && wasFollowing && userId === viewerId) onOwnUnfollow?.(user.id);
            if (!current.isOpen) return;
            if (!nextFollowing && viewingOwnFollowing) {
                setUsers(previous => previous.filter(item => item.id !== user.id));
                if (initiatedInOwnFollowing) {
                    focusNotice.current = keyboard && !!dialogRef.current?.contains(trigger)
                        && (document.activeElement === trigger || document.activeElement === document.body);
                    setNotice({ name: user.name, action: 'removed' });
                }
            } else {
                setUsers(previous => previous.map(item => item.id === user.id ? { ...item, isFollowing: nextFollowing } : item));
                if (current.userId === userId && current.type === type) setNotice({ name: user.name, action: nextFollowing !== requestedFollowing
                    ? (nextFollowing ? 'unchanged-following' : 'unchanged-not-following')
                    : (nextFollowing ? 'followed' : 'unfollowed') });
            }
        } catch (failure) {
            const current = activeList.current;
            if (current.viewerId !== viewerId) return;
            const refused = !check && failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500
                && failure.status !== 408 && failure.status !== 409;
            if (!refused) setFollowChecks(previous => ({ ...previous, [checkKey]: { wasFollowing } }));
            if (current.isOpen && current.userId === userId && current.type === type) {
                setFollowErrors(previous => ({ ...previous, [user.id]: check
                    ? 'WordWeft still couldn’t check this follow status. No new request was sent.'
                    : refused ? failure.message || 'This follow could not be updated.'
                        : 'WordWeft couldn’t confirm the change. Check follow status before trying again.' }));
                const pane = trigger.closest<HTMLElement>('[data-connections-scroll]');
                if (keyboard && pane) {
                    revealPlanningFieldFeedback(trigger, `${connectionNamePrefix}-follow-error-${encodeURIComponent(user.id)}`, { element: pane });
                }
            }
        } finally {
            followRequests.current.delete(user.id);
            setPendingUsers(previous => {
                const next = new Set(previous);
                next.delete(user.id);
                return next;
            });
        }
    };

    if (!isOpen) return null;
    const searchableName = (value: string) => value.trim().replace(/\s+/gu, " ")
        .replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize("NFKC"))
        // Normal keyboards often enter straight punctuation in names.
        .replace(/[‘’]/gu, "'").replace(/[‐‑]/gu, "-")
        .toLocaleLowerCase().normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC");
    const normalizedQuery = searchableName(connectionQuery);
    const queryWords = normalizedQuery.split(" ");
    const visibleUsers = normalizedQuery ? users.filter(user => {
        const name = searchableName(user.name ?? "");
        if (name.includes(normalizedQuery)) return true;
        if (queryWords.length < 2) return false;
        // Let first + last find a display name with a middle name or initial.
        // Keep the query order and consume a different name word for each term.
        const words = name.split(" ");
        let term = 0;
        for (const word of words) {
            if (word.startsWith(queryWords[term]) && ++term === queryWords.length) return true;
        }
        return false;
    }) : users;
    const returnedOutsideSearch = resumeVisit && normalizedQuery && connectionQuery === resumeVisit.query
        && !connectionComposition && !showLoading && !error && loadedScope === listScope
        && !visibleUsers.some(user => user.id === resumeVisit.targetId)
        ? users.find(user => user.id === resumeVisit.targetId) : undefined;
    const showReturnedConnection = (targetId: string, event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget;
        const keyboard = event.detail === 0 && document.activeElement === trigger;
        const origin = activeList.current;
        composingConnectionQuery.current = false;
        setConnectionComposition(null);
        setConnectionQuery('');
        setNamePasteWarning(false);
        requestAnimationFrame(() => {
            const current = activeList.current;
            if (!current.isOpen || current.userId !== origin.userId || current.type !== origin.type || current.viewerId !== origin.viewerId) return;
            const href = `/author/${encodeURIComponent(targetId)}`;
            const link = Array.from(dialogRef.current?.querySelectorAll<HTMLAnchorElement>('a.ww-connection-profile') ?? [])
                .find(item => item.getAttribute('href') === href);
            if (!link) return;
            if (keyboard) {
                if (document.activeElement !== document.body && document.activeElement !== trigger) return;
                link.focus({ preventScroll: true });
            }
            link.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        });
    };
    const sameNameConnections = new Map<string, string[]>();
    for (const user of users) {
        const name = searchableName(user.name ?? '');
        const group = sameNameConnections.get(name);
        if (group) group.push(user.id);
        else sameNameConnections.set(name, [user.id]);
    }
    const duplicatePositions = new Map<string, number>();
    for (const group of sameNameConnections.values()) {
        if (group.length > 1) group.forEach((id, index) => duplicatePositions.set(id, index + 1));
    }
    const connectionPosition = (user: Author) => duplicatePositions.get(user.id) ?? 0;
    const isOwnList = !!viewerId && viewerId === userId;
    const connectionsUnconfirmed = loadedScope === listScope && !partialConnections && users.length === 0
        && typeof reportedTotal === 'number' && Number.isSafeInteger(reportedTotal) && reportedTotal > 0;
    const unconfirmedMessageId = `${connectionNamePrefix}-missing-list`;
    const emptyMessage = type === 'followers'
        ? (isOwnList ? 'No followers yet. Your people will find you.' : 'No followers to show for this profile.')
        : (isOwnList ? 'No writers followed yet. Explore a profile to get started.' : 'This profile has no followed writers to show.');

    return (
        <div className="account-v2-dialog fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
            onPointerDown={event => { backdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
            onPointerUp={event => {
                // A drag across the edge must not discard the current name search.
                if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
                    backdropPress.current = false;
                }
            }}
            onPointerCancel={() => { backdropPress.current = false; }}
            onClick={event => {
                const dismiss = backdropPress.current && event.target === event.currentTarget;
                backdropPress.current = false;
                if (dismiss) onClose();
            }}>
            <div ref={dialogRef} id={dialogId} tabIndex={-1} className="bg-white dark:bg-dark-surface w-full max-w-md rounded-2xl shadow-2xl flex flex-col max-h-[80vh] overflow-hidden animate-in zoom-in-95 duration-200" role="dialog" aria-modal="true" aria-labelledby="connections-modal-title" aria-describedby={subjectName && !isOwnList ? "connections-modal-owner" : undefined} onClick={event => event.stopPropagation()}>
                <div className="p-4 border-b border-gray-100 dark:border-dark-border flex justify-between items-center">
                    <div className="min-w-0"><h3 id="connections-modal-title" tabIndex={-1} data-dialog-focus className="font-sans font-bold text-lg text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{title}</h3></div>
                    <button type="button" onClick={onClose} aria-label="Close connections" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                        <XMarkIcon className="w-5 h-5 text-gray-500" />
                    </button>
                </div>
                <div data-connections-scroll className="min-h-0 flex-1 overflow-y-auto p-2">
                    {subjectName && !isOwnList && <p id="connections-modal-owner" className="px-3 pt-2 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">{type === "followers" ? "People following " : "People followed by "}<bdi dir="auto">{subjectName}</bdi></p>}
                    {!showLoading && !error && (users.length > 8 || keepNameSearch) && <div className="p-3">
                        <label htmlFor="connections-name-search" className="text-sm font-semibold">Find a name</label>
                        <div className="mt-1 flex flex-wrap items-center gap-2"><input id="connections-name-search" ref={connectionInput} onFocus={() => setKeepNameSearch(true)} type="search" dir="auto" value={connectionComposition ?? connectionQuery}
                            maxLength={nameSearchLimit} aria-describedby={[normalizedQuery && !composingConnectionQuery.current && 'connection-name-search-help',
                                namePasteWarning && 'connections-name-paste-limit'].filter(Boolean).join(' ') || undefined}
                            onPaste={event => {
                                const field = event.currentTarget;
                                const text = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
                                const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                                if (field.value.length - selected + text.length > nameSearchLimit) {
                                    event.preventDefault();
                                    setNamePasteWarning(true);
                                }
                            }}
                            onKeyDown={event => {
                                if ((event.key === 'Enter' || (event.key === 'ArrowDown' && visibleUsers.length > 0)) && normalizedQuery
                                    && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !composingConnectionQuery.current
                                    && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
                                    const result = dialogRef.current?.querySelector<HTMLElement>('[data-connection-retry-result]');
                                    if (result) {
                                        event.preventDefault();
                                        result.focus({ preventScroll: true });
                                        result.scrollIntoView({ block: visibleUsers.length ? 'nearest' : 'start' });
                                    }
                                    return;
                                }
                                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                                    || composingConnectionQuery.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                                    || (!namePasteWarning && !(connectionComposition ?? connectionQuery))) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (event.repeat) return;
                                if (namePasteWarning) {
                                    setNamePasteWarning(false);
                                    return;
                                }
                                setConnectionComposition(null);
                                setConnectionQuery('');
                            }}
                            onCompositionStart={event => { composingConnectionQuery.current = true; setConnectionComposition(event.currentTarget.value); }}
                            onCompositionEnd={event => {
                                if (!composingConnectionQuery.current) {
                                    event.currentTarget.value = connectionQuery;
                                    return;
                                }
                                composingConnectionQuery.current = false;
                                setConnectionComposition(null);
                                setNamePasteWarning(false);
                                setConnectionQuery(event.currentTarget.value);
                            }}
                            onChange={event => { setNamePasteWarning(false); if (composingConnectionQuery.current) setConnectionComposition(event.currentTarget.value); else setConnectionQuery(event.currentTarget.value); }} className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-md border border-current bg-transparent px-2 text-sm [&::-webkit-search-cancel-button]:appearance-none"/>
                            {(connectionComposition ?? connectionQuery) && <button type="button" aria-label="Clear name search" className="min-h-11 min-w-[44px] shrink-0 px-2 text-sm underline focus-visible:outline focus-visible:outline-2" onKeyDown={event => {
                                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                                    || composingConnectionQuery.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !namePasteWarning) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (event.repeat) return;
                                setNamePasteWarning(false);
                                connectionInput.current?.focus();
                            }} onClick={() => { composingConnectionQuery.current = false; setConnectionComposition(null); setNamePasteWarning(false); setConnectionQuery(''); connectionInput.current?.focus(); }}>Clear</button>}
                        </div>
                        {namePasteWarning && <p role="status" id="connections-name-paste-limit" className="mt-2 text-xs">Nothing was pasted. Name search supports up to {nameSearchLimit.toLocaleString()} characters.</p>}
                        {normalizedQuery && !composingConnectionQuery.current && <p id="connection-name-search-help" className="mt-2 text-xs text-text-body dark:text-dark-text-body">{visibleUsers.length ? 'Press Enter or Down Arrow to focus the first match.' : 'Press Enter to see the search result.'}</p>}
                    </div>}
                    {!showLoading && !error && users.length > 0 && <p role="status" className="px-3 py-2 text-sm text-text-body dark:text-dark-text-body">{visibleUsers.length.toLocaleString()} {visibleUsers.length === 1 ? "profile" : "profiles"} shown</p>}
                    {!showLoading && !error && partialConnections && <div className="px-3 py-2 text-sm text-text-body dark:text-dark-text-body">
                        <p id="partial-connection-list" role="status">{partialFailed ? 'Couldn’t load the missing connections. The available profiles are still below.' : 'Some connections couldn’t be shown.'}</p>
                        <button type="button" className="min-h-11 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" aria-describedby="partial-connection-list" aria-disabled={partialLoading || undefined} aria-busy={partialLoading || undefined} onClick={event => {
                            if (partialLoading || partialRetry.current) return;
                            partialRetry.current = { scope: listScope, trigger: event.currentTarget, keyboard: event.detail === 0 };
                            setRetry(value => value + 1);
                        }}>{partialLoading ? 'Retrying missing connections…' : 'Retry missing connections'}</button>
                    </div>}
                    {returnedConnectionMissing && <p ref={returnedConnectionNotice} tabIndex={-1} role="status" className="mx-3 my-2 rounded-lg bg-accent/5 px-3 py-2 text-sm text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">
                        {partialConnections ? 'The profile isn’t among the connections loaded so far.' : 'That profile is no longer in this connections list.'}
                    </p>}
                    {returnedOutsideSearch && <div className="mx-3 my-2 rounded-lg bg-accent/5 px-3 py-2 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                        <p ref={returnedConnectionNotice} tabIndex={-1} role="status" className="rounded-sm focus-visible:outline focus-visible:outline-2">
                            The profile you visited is still in this list as <bdi dir="auto">{returnedOutsideSearch.name}</bdi>, but it no longer matches this search.
                        </p>
                        <button type="button" className="min-h-11 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                            onClick={event => showReturnedConnection(returnedOutsideSearch.id, event)}>Show <bdi dir="auto">{returnedOutsideSearch.name}</bdi></button>
                    </div>}
                    {notice && <p ref={noticeRef} role="status" tabIndex={-1} className="mx-3 my-2 rounded-lg bg-accent/5 px-3 py-2 text-sm text-text-body dark:text-dark-text-body">{notice.action === 'followed' ? 'Following' : notice.action === 'unchanged-following' ? 'Still following' : notice.action === 'unchanged-not-following' ? 'Not following' : 'Unfollowed'} <bdi dir="auto">{notice.name}</bdi>.{notice.action === 'removed' && ' They are no longer in your Following list.'}</p>}
                    {showLoading ? (
                        <div ref={retryLoadingStatus} tabIndex={-1} className="p-8 text-center text-gray-500 dark:text-dark-text-body focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" role="status">Loading connections…</div>
                    ) : error ? (
                        <div className="p-8 text-center" role="alert"><p id="connections-load-error" dir="auto" className="text-sm text-danger dark:text-red-300 [overflow-wrap:anywhere]">{error}</p><button type="button" aria-describedby="connections-load-error" data-connection-retry-result className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white" onClick={event => {
                            retryFocus.current = event.detail === 0 ? { trigger: event.currentTarget, userId, type } : null;
                            setRetry(value => value + 1);
                        }}>Try again</button></div>
                    ) : connectionsUnconfirmed ? (
                        <div className="p-4 text-center text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                            <p id={unconfirmedMessageId} role="status">{type === 'followers'
                                ? 'The profile shows a follower count, but no follower profiles loaded.'
                                : 'The profile shows a following count, but no followed profiles loaded.'}</p>
                            <button type="button" data-connection-retry-result aria-describedby={unconfirmedMessageId}
                                className="mt-2 min-h-11 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                    retryFocus.current = event.detail === 0 ? { trigger: event.currentTarget, userId, type } : null;
                                    setRetry(value => value + 1);
                                }}>Retry connections</button>
                        </div>
                    ) : visibleUsers.length === 0 ? (
                        <div data-connection-retry-result tabIndex={-1} role={normalizedQuery ? 'group' : undefined}
                            aria-labelledby={normalizedQuery ? `${connectionNamePrefix}-no-match` : undefined}
                            className="p-4 text-center text-text-body dark:text-dark-text-body [overflow-wrap:anywhere] focus:outline focus:outline-2 focus:outline-inset">
                            <p id={`${connectionNamePrefix}-no-match`}>{normalizedQuery ? <>{partialConnections ? 'No loaded connections match' : 'No connections match'} <bdi dir="auto">“{connectionQuery.trim()}”</bdi>.</> : emptyMessage}</p>
                            {normalizedQuery && <button type="button" className="mt-2 min-h-11 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => {
                                const field = connectionInput.current;
                                field?.focus();
                                field?.select();
                            }}>Edit name search</button>}
                        </div>
                    ) : (
                        <div className="space-y-1" role="list" aria-label="Profiles shown" onKeyDown={event => {
                            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.nativeEvent.isComposing
                                || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented || !(event.target instanceof Element)) return;
                            const current = event.target.closest<HTMLAnchorElement>('a.ww-connection-profile');
                            if (!current) return;
                            const options = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a.ww-connection-profile'));
                            const index = options.indexOf(current);
                            if (index < 0) return;
                            const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
                                : Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
                            event.preventDefault();
                            options[next]?.focus();
                        }}>
                            {visibleUsers.map((user, index) => {
                                const needsCheck = !!followChecks[followCheckKey(user.id)];
                                const pending = pendingUsers.has(user.id);
                                const position = connectionPosition(user);
                                const identity = position ? `${user.name} · Profile ${position.toLocaleString()}` : user.name;
                                const action = pending ? (needsCheck ? 'Checking…' : 'Updating…') : needsCheck ? 'Check follow status'
                                    : !viewerId ? 'Sign in to follow' : user.isFollowing === true ? 'Unfollow' : 'Follow';
                                const actionName = !pending && needsCheck ? `${action} for ${identity}` : `${action} ${identity}`;
                                const rowError = followErrors[user.id] || (needsCheck ? 'An earlier change wasn’t confirmed. Check before trying again.' : '');
                                return <div role="listitem" key={user.id}><div className="ww-connection-row ww-arrive-quiet flex items-center justify-between gap-3 p-3 hover:bg-gray-50 dark:hover:bg-dark-surface-alt rounded-xl transition-colors group">
                                    <a data-connection-retry-result={index === 0 ? true : undefined} className="ww-connection-profile focus:outline focus:outline-2 focus:outline-offset-2" href={`/author/${encodeURIComponent(user.id)}`} onClick={event => {
                                        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return;
                                        event.preventDefault();
                                        onClose();
                                        onOpenProfile?.({
                                            targetId: user.id, query: connectionQuery, keyboard: event.detail === 0 && document.activeElement === event.currentTarget,
                                        });
                                        navigatePath(event.currentTarget.getAttribute('href')!);
                                    }}>
                                        <ResilientImage src={user.avatarUrl} alt="" aria-hidden="true" fallbackLabel={user.name} className="w-10 h-10 shrink-0 rounded-full object-cover" />
                                        <div className="min-w-0">
                                            <h4 id={`${connectionNamePrefix}-${encodeURIComponent(user.id)}`} dir="auto" className="font-sans font-bold text-sm text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{user.name}{connectionPosition(user) > 0 && <small className="ml-1 font-normal"> · Profile {connectionPosition(user).toLocaleString()}</small>}</h4>
                                            {connectionBioText(user.bio).trim() && <p dir="auto" className="text-xs text-gray-500 dark:text-dark-text-body line-clamp-2 max-w-[150px] [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{connectionBioText(user.bio)}</p>}
                                        </div>
                                    </a>
                                    {user.id !== viewerId && <button
                                        type="button"
                                        onClick={event => void handleFollowToggle(user, event.currentTarget, event.detail === 0)}
                                        aria-label={actionName}
                                        aria-disabled={pending || undefined}
                                        aria-busy={pending}
                                        aria-describedby={rowError ? `${connectionNamePrefix}-follow-error-${encodeURIComponent(user.id)}` : undefined}
                                        className={`min-h-11 max-w-[40%] px-3 py-1.5 shrink-0 rounded-lg text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:cursor-wait ${
                                            user.isFollowing === true
                                            ? 'bg-gray-100 dark:bg-dark-border text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-dark-surface'
                                            : 'bg-accent text-white hover:bg-primary'
                                        }`}
                                    >
                                        {action}
                                    </button>}
                                </div>
                                {rowError && <p id={`${connectionNamePrefix}-follow-error-${encodeURIComponent(user.id)}`} role="alert" dir="auto" className="mx-3 mb-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger dark:text-red-300 [overflow-wrap:anywhere]">{rowError}</p>}
                                </div>;
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
