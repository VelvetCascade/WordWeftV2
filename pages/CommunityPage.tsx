import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bookmark, Compass, Feather, MessageCircle, Plus, Settings2, ShieldCheck, Users } from 'lucide-react';
import type { User } from '../types';
import type { Page } from '../App';
import type { Circle, CommunityMe, FeedMode, PostType } from '../types/community';
import * as api from '../api/community';
import { communityError, communityFeedLink, communityFeedMode, POST_LABELS } from '../utils/community';
import { CommunityEmpty, CommunityError, CommunitySession, useCommunitySession } from '../components/community/CommunityShared';
import { CommunityFeed } from '../components/community/CommunityFeed';
import { CommunityComposer } from '../components/community/CommunityComposer';
import { CommunitySettings } from '../components/community/CommunitySettings';
import { CommunityModeration } from '../components/community/CommunityModeration';
import { ResilientImage } from '../components/ResilientImage';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { manuscriptPlainText } from '../utils/manuscriptText';

interface Props { currentUser: User | null; onSignIn: (destination?: Page) => void; circleSlug?: string; query?: string }
const readableSavedInterests = (value: CommunityMe | null | undefined) =>
  Array.isArray(value?.interests) && value.interests.every(interest => typeof interest === 'string' && Boolean(interest.trim()));
const circleMembershipValue = (value: unknown): boolean | null =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : null;
const hasCircleMemberCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const normalizeCircleCount = (circle: Circle): Circle => {
  const raw: unknown = circle.memberCount;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) return circle;
  const count = Number(raw);
  return hasCircleMemberCount(count) ? { ...circle, memberCount: count } : circle;
};
const circleDisplayText = (value: unknown) => typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';
const circleDisplayProse = (value: unknown) => typeof value === 'string'
  && /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(value)
    ? manuscriptPlainText(value) : circleDisplayText(value);
const circleMemberLabel = (value: unknown) =>
  hasCircleMemberCount(value) ? `${value.toLocaleString()} ${value === 1 ? 'member' : 'members'}` : 'Member count unavailable';
const hideMobileCircleRules = (details: HTMLDetailsElement) => {
  const summary = details.querySelector('summary');
  details.open = false;
  summary?.focus({ preventScroll: true });
  summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
};
const INTERACTION_RULES_HREF = "/safety#safety-10";

const MODES: { mode: FeedMode; label: string; icon: typeof Compass }[] = [{ mode: 'discover', label: 'Discover', icon: Compass }, { mode: 'following', label: 'Following', icon: Users }, { mode: 'circles', label: 'Circles', icon: MessageCircle }, { mode: 'saved', label: 'Saved', icon: Bookmark }];
const communityJourneyPath = () => window.location.pathname + window.location.search;
type CommunityDeskEntry = { viewerId: string; path: string };
const readCommunityDesk = (viewerId: string | undefined): CommunityDeskEntry | null => {
  const entry = readHistoryState()?.wordWeftCommunityDesk;
  if (!viewerId || entry?.viewerId !== viewerId || entry?.path !== communityJourneyPath()) return null;
  return { viewerId, path: entry.path };
};
const readCommunityFormat = (): PostType | '' => {
  const saved = readHistoryState()?.wordWeftCommunity;
  return saved?.path === communityJourneyPath() && Object.prototype.hasOwnProperty.call(POST_LABELS, saved.type) ? saved.type : '';
};
const CommunityContent: React.FC<Pick<Props, 'circleSlug' | 'query'>> = ({ circleSlug, query = '' }) => {
  const { user, requireAuth, requireAuthWithReturn } = useCommunitySession();
  const [circles, setCircles] = useState<Circle[]>([]);
  const [directoryViewer, setDirectoryViewer] = useState<string | null | undefined>(undefined);
  const [loadingCircles, setLoadingCircles] = useState(true);
  const [partialDirectoryStatus, setPartialDirectoryStatus] = useState<'none' | 'partial' | 'checking' | 'failed'>('none');
  const [me, setMe] = useState<CommunityMe | null>(null);
  const [permissionViewerId, setPermissionViewerId] = useState<string | null>(null);
  const [meLoading, setMeLoading] = useState(!!user);
  const [meError, setMeError] = useState('');
  const [meRetry, setMeRetry] = useState(0);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [mode, setMode] = useState<FeedMode>('discover');
  const [type, setType] = useState<PostType | ''>(readCommunityFormat);
  const formatPicker = useRef<HTMLSelectElement>(null);
  const [observedFormats, setObservedFormats] = useState<{ circle: string; viewer: string | undefined; types: PostType[] } | null>(() => {
    const saved = readHistoryState().wordWeftCommunityObservedFormat;
    const viewer = user?.id ?? null;
    if (!circleSlug || saved?.circle !== circleSlug || saved.viewer !== viewer || saved.path !== communityJourneyPath()
        || !saved.type || saved.type !== readCommunityFormat()) return null;
    // Only a format actually observed and selected on this history entry is restored.
    return { circle: circleSlug, viewer: user?.id, types: [saved.type] };
  });
  const observeCircleFormats = useCallback((types: PostType[]) => {
    if (!circleSlug) return;
    const viewer = user?.id;
    setObservedFormats(previous => {
      const current = previous?.circle === circleSlug && previous.viewer === viewer ? previous.types : [];
      if (types.every(type => current.includes(type))) return previous;
      return { circle: circleSlug, viewer, types: [...new Set([...current, ...types])] };
    });
  }, [circleSlug, user?.id]);
  const journeyPathRef = useRef(communityJourneyPath());
  const [composer, setComposer] = useState(false);
  const [publishedPost, setPublishedPost] = useState<{ id: string; circleName?: string } | null>(null);
  const publishOpener = useRef<HTMLElement | null>(null);
  const exploreCircles = useRef<HTMLElement>(null);
  const communityTitle = useRef<HTMLHeadingElement>(null);
  const mobileCirclePicker = useRef<HTMLSelectElement>(null);
  const [feedDirectoryRetry, setFeedDirectoryRetry] = useState<{
    path: string; viewerId?: string; trigger: HTMLButtonElement | null; partial?: boolean;
  } | null>(null);

  const publishedReceipt = useRef<HTMLParagraphElement>(null);
  const focusPublishedReceipt = useRef<boolean | null>(null);
  useEffect(() => {
    if (!publishedPost || focusPublishedReceipt.current === null) return;
    const keyboard = focusPublishedReceipt.current;
    focusPublishedReceipt.current = null;
    const frame = requestAnimationFrame(() => {
      const receipt = publishedReceipt.current;
      if (!receipt || (document.activeElement !== document.body && document.activeElement !== publishOpener.current)) return;
      if (keyboard) receipt.focus({ preventScroll: true });
      const card = receipt.parentElement ?? receipt;
      const bounds = card.getBoundingClientRect();
      const viewport = window.visualViewport;
      const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
      const visibleBottom = Math.min(viewport ? viewport.offsetTop + viewport.height : window.innerHeight,
        dock?.height ? dock.top : Infinity) - 8;
      const visibleTop = Math.max(96, (viewport?.offsetTop ?? 0) + 8);
      if (bounds.top < visibleTop || bounds.bottom > visibleBottom) {
        if (bounds.height > visibleBottom - visibleTop) receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
        else window.scrollBy({ top: bounds.top < visibleTop ? bounds.top - visibleTop : bounds.bottom - visibleBottom, behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [publishedPost]);
  const [settings, setSettings] = useState(false);
  const [interestsSavedFor, setInterestsSavedFor] = useState<string | null>(null);
  const viewerId = user?.id;
  const [retryingInterestsFor, setRetryingInterestsFor] = useState<string | null>(null);
  const interestsButton = useRef<HTMLButtonElement>(null);
  const interestsReceipt = useRef<HTMLParagraphElement>(null);
  const focusInterestsReceipt = useRef(false);
  useEffect(() => {
    if (settings || !viewerId || interestsSavedFor !== viewerId || !focusInterestsReceipt.current) return;
    focusInterestsReceipt.current = false;
    const frame = requestAnimationFrame(() => {
      const notice = interestsReceipt.current;
      const active = document.activeElement;
      if (!notice || (active !== document.body && active !== interestsButton.current)) return;
      notice.focus({ preventScroll: true });
      const bounds = notice.getBoundingClientRect();
      const height = window.visualViewport?.height ?? window.innerHeight;
      const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
      if (bounds.top < 88 || bounds.bottom > Math.min(height - 8, dock?.height ? dock.top - 8 : height)) {
        notice.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [settings, interestsSavedFor, viewerId]);
  const retryInterestsButton = useRef<HTMLButtonElement>(null);
  const retryingInterests = !!viewerId && retryingInterestsFor === viewerId;
  const openInterestsAfterRetry = useRef<{ viewerId: string; path: string; trigger: HTMLButtonElement } | null>(null);
  const retryInterests = (openFrom?: HTMLButtonElement) => {
    if (!viewerId || meLoading) return;
    openInterestsAfterRetry.current = openFrom ? { viewerId, path: communityJourneyPath(), trigger: openFrom } : null;
    setRetryingInterestsFor(viewerId);
    setMeLoading(true);
    setMeRetry(value => value + 1);
  };
  useLayoutEffect(() => {
    if (!retryingInterests || meLoading) return;
    const request = openInterestsAfterRetry.current;
    openInterestsAfterRetry.current = null;
    if (readableSavedInterests(me)) {
      const active = document.activeElement;
      if (request && request.viewerId === viewerId && request.path === communityJourneyPath()
        && request.trigger.isConnected && (active === request.trigger || active === document.body)) {
        setInterestsSavedFor(null);
        setSettings(true);
      } else if (active === retryInterestsButton.current) interestsButton.current?.focus();
    }
    setRetryingInterestsFor(null);
  }, [retryingInterests, meLoading, me, viewerId]);
  const directoryConfirmed = directoryViewer === (viewerId ?? null) && !loadingCircles && !error;
  const requestedCircleDirectory = !circleSlug && new URLSearchParams(query).get('show') === 'circles';
  const openedCircleDirectory = useRef(false);
  useLayoutEffect(() => {
    if (!requestedCircleDirectory) { openedCircleDirectory.current = false; return; }
    if (openedCircleDirectory.current || loadingCircles || (!directoryConfirmed && !error)) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== document.body && active !== communityTitle.current) return;
      const target = [mobileCirclePicker.current, exploreCircles.current].find(control => control?.getClientRects().length);
      if (!target) return;
      openedCircleDirectory.current = true;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [requestedCircleDirectory, loadingCircles, directoryConfirmed, error]);
  const [deskRequest, setDeskRequest] = useState(() => readCommunityDesk(viewerId));
  const canUseDesk = !!viewerId && permissionViewerId === viewerId && !!me?.canModerate;
  const moderating = canUseDesk && deskRequest?.viewerId === viewerId && deskRequest?.path === communityJourneyPath();
  const [restoreAfterDesk, setRestoreAfterDesk] = useState(false);
  const changeDesk = (open: boolean, explicitToggle = false) => {
    setRestoreAfterDesk(!open && explicitToggle && moderating);
    const request = open && canUseDesk && viewerId ? { viewerId, path: communityJourneyPath() } : null;
    updateHistoryState({ wordWeftCommunityDesk: request ?? undefined });
    setDeskRequest(request);
  };
  const [refreshKey, setRefreshKey] = useState(0);
  const [joining, setJoining] = useState<string[]>([]);
  const [membershipErrors, setMembershipErrors] = useState<Record<string, string>>({});
  const [membershipChecks, setMembershipChecks] = useState<Record<string, true>>({});
  const [membershipNotices, setMembershipNotices] = useState<Record<string, string>>({});
  const [suggestedJoinReceipt, setSuggestedJoinReceipt] = useState<{
    path: string; viewerId: string; id: string; slug: string; name: string; trigger: HTMLButtonElement; keyboard: boolean; checked?: boolean;
  } | null>(null);
  const suggestedJoinLink = useRef<HTMLAnchorElement>(null);
  const handledSuggestedJoin = useRef<typeof suggestedJoinReceipt>(null);
  const visibleSuggestedJoin = suggestedJoinReceipt && suggestedJoinReceipt.path === communityJourneyPath()
    && suggestedJoinReceipt.viewerId === viewerId ? suggestedJoinReceipt : null;
  useLayoutEffect(() => {
    if (!visibleSuggestedJoin || handledSuggestedJoin.current === visibleSuggestedJoin || joining.includes(visibleSuggestedJoin.id)) return;
    handledSuggestedJoin.current = visibleSuggestedJoin;
    if (!visibleSuggestedJoin.keyboard || visibleSuggestedJoin.trigger.isConnected || document.activeElement !== document.body) return;
    const link = suggestedJoinLink.current;
    link?.focus({ preventScroll: true });
    const bounds = link?.getBoundingClientRect();
    if (bounds && (bounds.top < 96 || bounds.bottom > window.innerHeight - 48)) {
      link?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [visibleSuggestedJoin, joining]);
  const membershipRequests = useRef(new Set<string>());
  const membershipRequestVersions = useRef(new Map<string, number>());
  const membershipViewer = useRef(viewerId);
  const membershipKey = (circleId: string) => JSON.stringify([viewerId ?? null, circleId]);
  const needsMembershipCheck = (circleId: string) => !!membershipChecks[membershipKey(circleId)];
  const unconfirmedCircles = viewerId ? circles.filter(item => needsMembershipCheck(item.id)) : [];
  const directoryMembershipIncomplete = unconfirmedCircles.length > 0;
  const memberCircles = circles.filter(item => item.joined && !needsMembershipCheck(item.id));
  const explorableCircles = circles.filter(item => !item.joined && !needsMembershipCheck(item.id));
  useLayoutEffect(() => {
    membershipViewer.current = viewerId;
    return () => { membershipViewer.current = undefined; };
  }, [viewerId]);
  useEffect(() => { setMembershipErrors({}); setJoining([]); }, [viewerId]);
  const circle = circles.find(item => item.slug === circleSlug);
  const mobileRules = useRef<HTMLDetailsElement>(null);
  const wideRules = useRef<HTMLElement>(null);
  useEffect(() => {
    const compact = mobileRules.current;
    const wide = wideRules.current;
    if (!circle || !compact || !wide) return;
    const layout = window.matchMedia('(max-width: 1199px)');
    let previous: HTMLElement | null = null;
    let frame = 0;
    const rememberFocus = (event: FocusEvent) => {
      const target = event.target;
      if (target === document.body && previous && !previous.getClientRects().length) return;
      previous = target instanceof HTMLElement && (compact.contains(target) || wide.contains(target)) ? target : null;
    };
    const stopRemembering = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || (!compact.contains(event.target) && !wide.contains(event.target))) previous = null;
    };
    const followLayout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const oldTarget = previous;
        const active = document.activeElement;
        if (!oldTarget?.isConnected || oldTarget.getClientRects().length || (active !== document.body && active !== oldTarget)) return;
        const current = layout.matches ? compact : wide;
        const policyLink = oldTarget instanceof HTMLAnchorElement && oldTarget.getAttribute('href') === INTERACTION_RULES_HREF;
        if (current === compact && policyLink) compact.open = true;
        const target = policyLink
          ? current.querySelector<HTMLElement>(`a[href="${INTERACTION_RULES_HREF}"]`)
          : current.querySelector<HTMLElement>(current === compact ? 'summary' : 'h2');
        if (!target?.getClientRects().length) return;
        target.focus({ preventScroll: true });
        if (!target.contains(document.elementFromPoint(target.getBoundingClientRect().x + 4, target.getBoundingClientRect().y + 4))) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      });
    };
    document.addEventListener('focusin', rememberFocus);
    document.addEventListener('pointerdown', stopRemembering, true);
    layout.addEventListener('change', followLayout);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', rememberFocus);
      document.removeEventListener('pointerdown', stopRemembering, true);
      layout.removeEventListener('change', followLayout);
    };
  }, [circle?.id]);
  const rememberRulesPolicy = (event: React.MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(`a[href="${INTERACTION_RULES_HREF}"]`) : null;
    const compact = event.currentTarget instanceof HTMLDetailsElement;
    const keyboard = event.detail === 0 && document.activeElement === link;
    if (!circle || !link || (compact ? !(event.currentTarget as HTMLDetailsElement).open : !keyboard) || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const entryId = readHistoryState().wordWeftEntryId;
    if (entryId) updateHistoryState({ wordWeftCommunityRulesReturn: {
      entryId, circleId: circle.id, path: communityJourneyPath(), viewerId: viewerId ?? null,
      keyboard,
    } });
  };
  useLayoutEffect(() => {
    const state = readHistoryState();
    const saved = state.wordWeftCommunityRulesReturn;
    const rules = [mobileRules.current, wideRules.current].find(panel => panel?.getClientRects().length);
    if (!circle || !rules || !isCurrentHistoryTraversal() || !saved ||
        saved.entryId !== state.wordWeftEntryId || saved.circleId !== circle.id ||
        saved.path !== communityJourneyPath() || saved.viewerId !== (viewerId ?? null)) return;
    if (rules instanceof HTMLDetailsElement) rules.open = true;
    updateHistoryState({ wordWeftCommunityRulesReturn: undefined });
    if (!saved.keyboard) return;
    const frame = requestAnimationFrame(() => {
      if (!rules.isConnected || (rules instanceof HTMLDetailsElement && !rules.open)) return;
      const active = document.activeElement;
      if (active !== document.body && active !== communityTitle.current) return;
      const link = rules.querySelector<HTMLAnchorElement>(`a[href="${INTERACTION_RULES_HREF}"]`);
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [circle?.id, circleSlug, query, viewerId]);
  const circleUnconfirmed = !!circleSlug && !circle && partialDirectoryStatus !== 'none';
  const retryCircleDirectory = (partial: boolean, trigger: HTMLButtonElement | null) => {
    if (loadingCircles || partialDirectoryStatus === 'checking') return;
    setFeedDirectoryRetry({ path: communityJourneyPath(), viewerId, trigger, partial });
    if (partial) setPartialDirectoryStatus('checking');
    else setLoadingCircles(true);
    setRetry(value => value + 1);
  };
  const retryDirectoryFromFeed = (event: React.MouseEvent<HTMLButtonElement>, partial = false) =>
    retryCircleDirectory(partial, event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null);
  useLayoutEffect(() => {
    if (!feedDirectoryRetry || loadingCircles || partialDirectoryStatus === 'checking') return;
    setFeedDirectoryRetry(null);
    const { path, viewerId: requestViewer, trigger } = feedDirectoryRetry;
    if (error || (feedDirectoryRetry.partial && partialDirectoryStatus !== 'none') || !trigger || requestViewer !== viewerId || path !== communityJourneyPath() ||
      (document.activeElement !== trigger && (trigger.isConnected || document.activeElement !== document.body))) return;
    const list = exploreCircles.current;
    const picker = mobileCirclePicker.current;
    const target = circleSlug ? communityTitle.current
      : list?.getClientRects().length ? list : picker?.getClientRects().length ? picker : communityTitle.current;
    target?.focus({ preventScroll: true });
    const bounds = target?.getBoundingClientRect();
    if (bounds && (bounds.top < 96 || bounds.bottom > (window.visualViewport?.height ?? window.innerHeight) - 68)) {
      target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [circleSlug, error, feedDirectoryRetry, loadingCircles, partialDirectoryStatus, viewerId]);
  const currentPickerSlug = circleSlug || '';
  const [pickerChoice, setPickerChoice] = useState<{ from: string; slug: string } | null>(null);
  const pickerSlug = pickerChoice?.from === currentPickerSlug &&
    (!pickerChoice.slug || circles.some(item => item.slug === pickerChoice.slug))
    ? pickerChoice.slug : currentPickerSlug;
  const pickerHref = pickerSlug ? `/community/circle/${encodeURIComponent(pickerSlug)}` : '/community';
  const pickerCircleName = (item: Circle) => circleDisplayText(item.name) || 'Unnamed circle';
  const pickerLabelKey = (item: Circle) => pickerCircleName(item).normalize('NFC').toLocaleLowerCase();
  const pickerLabelsByName = new Map<string, number>();
  for (const item of [...memberCircles, ...explorableCircles, ...(directoryMembershipIncomplete ? unconfirmedCircles : [])]) {
    const key = pickerLabelKey(item);
    pickerLabelsByName.set(key, (pickerLabelsByName.get(key) ?? 0) + 1);
  }
  const sharesCircleName = (item: Circle) => (pickerLabelsByName.get(pickerLabelKey(item)) ?? 0) > 1;
  const pickerCircleLabel = (item: Circle) => sharesCircleName(item)
    ? `${pickerCircleName(item)} · ${item.slug}` : pickerCircleName(item);
  const desktopCircleLabel = (item: Circle) => <>
    <bdi dir="auto">{pickerCircleName(item)}</bdi>
    {sharesCircleName(item) && <> · <bdi dir="ltr" className="[overflow-wrap:anywhere]">{item.slug}</bdi></>}
  </>;
  const pickerOpenLink = useRef<HTMLAnchorElement>(null);
  const revealPickerAction = useRef<HTMLSelectElement | null>(null);
  useLayoutEffect(() => {
    const picker = revealPickerAction.current;
    revealPickerAction.current = null;
    const action = pickerOpenLink.current;
    if (!picker || !action?.getClientRects().length || document.activeElement !== picker) return;
    const viewport = window.visualViewport;
    const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
    const bottom = Math.min(viewport ? viewport.offsetTop + viewport.height : window.innerHeight,
      dock?.height ? dock.top : Infinity) - 8;
    const actionBounds = action.getBoundingClientRect();
    // The selection is not navigation. Reveal the separate action without stealing focus.
    if (actionBounds.bottom > bottom) {
      window.scrollBy({ top: actionBounds.bottom - bottom, behavior: 'instant' });
    }
  }, [pickerSlug]);
  const rememberPickerReturn = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const entryId = readHistoryState().wordWeftEntryId;
    if (entryId) updateHistoryState({ wordWeftCommunityCirclePickerReturn: {
      entryId, path: communityJourneyPath(), viewerId: viewerId ?? null, from: currentPickerSlug, slug: pickerSlug,
      keyboard: event.detail === 0 && document.activeElement === event.currentTarget,
    } });
  };
  useLayoutEffect(() => {
    if (!directoryConfirmed || partialDirectoryStatus === 'checking' || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftCommunityCirclePickerReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.path !== communityJourneyPath()
      || saved.viewerId !== (viewerId ?? null) || saved.from !== currentPickerSlug || typeof saved.slug !== 'string') return;
    const choiceAvailable = !saved.slug || circles.some(item => item.slug === saved.slug);
    // An incomplete directory cannot disprove the exact returned choice.
    if (choiceAvailable || partialDirectoryStatus === 'none') {
      updateHistoryState({ wordWeftCommunityCirclePickerReturn: undefined });
    }
    const picker = mobileCirclePicker.current;
    if (!picker?.getClientRects().length) return;
    if (choiceAvailable) setPickerChoice({ from: currentPickerSlug, slug: saved.slug });
    if (saved.keyboard) requestAnimationFrame(() => {
      if (saved.path !== communityJourneyPath() || saved.entryId !== readHistoryState().wordWeftEntryId
        || !isCurrentHistoryTraversal() || document.activeElement !== document.body) return;
      const link = pickerOpenLink.current;
      const target = choiceAvailable && link?.getClientRects().length ? link : mobileCirclePicker.current;
      if (!target?.getClientRects().length) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }, [circles, currentPickerSlug, directoryConfirmed, partialDirectoryStatus, query, viewerId]);
  const displayedCircleName = circleDisplayText(circle?.name);
  const pickerName = circleDisplayText(circles.find(item => item.slug === pickerSlug)?.name);
  const circleNameFirstLetter = pickerName.match(/\p{L}/u)?.[0] ?? '';
  const circlePickerDirection = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u.test(circleNameFirstLetter) ? 'rtl' : 'ltr';
  const canComposeInContext = !circleSlug || !!circle;
  const circleHeader = displayedCircleName || (circleSlug
    ? loadingCircles ? 'Loading circle details…' : error ? 'Circle details couldn’t be loaded.' : 'Community circle'
    : 'Between the chapters.');
  const circleDescription = circleDisplayProse(circle?.description) || (circle ? 'No circle description yet.' : circleSlug
    ? loadingCircles || error ? 'Any conversations shown below are still from the circle in this link.' : 'Choose another circle to keep exploring.'
    : 'Updates, conversations, and company for the writing life.');
  const declaredFormats = Array.isArray(circle?.allowedPostTypes) ? circle.allowedPostTypes : null;
  const confirmedFormats = declaredFormats?.some(value => Object.prototype.hasOwnProperty.call(POST_LABELS, value))
    ? declaredFormats : null;
  const existingFormats = observedFormats && observedFormats.circle === circleSlug && observedFormats.viewer === viewerId ? observedFormats.types : [];
  const feedFormatChoices = Object.entries(POST_LABELS).filter(([value]) => !confirmedFormats
    || confirmedFormats.includes(value as PostType) || existingFormats.includes(value as PostType));
  const selectedObservedFormat = !!type && existingFormats.includes(type);
  const visibleFeedType = circleSlug && ((!circle && !(loadingCircles && selectedObservedFormat))
    || (type && !feedFormatChoices.some(([value]) => value === type))) ? '' : type;
  const selectFeedFormat = (next: PostType | '') => {
    updateHistoryState({ wordWeftCommunityObservedFormat: circleSlug && next && existingFormats.includes(next)
      ? { path: communityJourneyPath(), circle: circleSlug, viewer: viewerId ?? null, type: next }
      : undefined });
    setType(next);
  };
  const suppliedRules = Array.isArray(circle?.rules) ? circle.rules : [];
  const readableRules = suppliedRules.map((text, index) => ({ text: circleDisplayProse(text), number: index + 1 })).filter(({ text }) => text);
  const fallbackRules = ['Be generous with feedback, specific with praise.', 'Keep spoilers behind a content warning.', 'Celebrate the story, respect the person.'];
  const displayedRules = readableRules.length ? readableRules : fallbackRules.map((text, index) => ({ text, number: index + 1 }));
  const circleHasUnreadableRules = (!!circle && !Array.isArray(circle.rules)) || suppliedRules.length > readableRules.length;
  const localRules = <>
    {circleHasUnreadableRules && <p className="community-muted mb-2" role="status">{readableRules.length
      ? 'Some circle rules couldn’t be shown.'
      : 'This circle’s own rules aren’t available right now.'}</p>}
    {circle && !readableRules.length && <p className="community-muted mb-2 font-semibold">General community guidelines</p>}
    <ol>{displayedRules.map(({ text, number }) => <li key={number} value={number}><span>{number.toLocaleString(undefined, { minimumIntegerDigits: 2, useGrouping: false })}</span><p dir="auto" className="min-w-0 text-start [overflow-wrap:anywhere]">{text}</p></li>)}</ol><a href={INTERACTION_RULES_HREF}>Read the community guidelines <ArrowUpRight size={14} /></a></>;
  const params = new URLSearchParams(query);
  const desiredType = params.get('type') as PostType;
  const initialType = Object.prototype.hasOwnProperty.call(POST_LABELS, desiredType) ? desiredType : 'UPDATE';
  useEffect(() => {
    const controller = new AbortController();
    const keepVisible = feedDirectoryRetry?.partial && feedDirectoryRetry.viewerId === viewerId;
    const pendingAtStart = new Set(membershipRequests.current);
    const versionsAtStart = new Map(membershipRequestVersions.current);
    if (!keepVisible) { setLoadingCircles(true); setPartialDirectoryStatus('none'); }
    setError('');
    api.getCircles(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result)) throw new Error('The circle list couldn’t be read.');
      const seen = new Set<string>();
      const readable = result.filter(circle => {
        if (!circle || typeof circle.id !== 'string' || !circle.id.trim() ||
          typeof circle.slug !== 'string' || !circle.slug.trim() || typeof circle.name !== 'string' || !circle.name.trim() ||
          seen.has(circle.id)) return false;
        seen.add(circle.id);
        return true;
      });
      if (result.length && !readable.length) throw new Error('The circle list couldn’t be read.');
      const incomplete = readable.length < result.length;
      setPartialDirectoryStatus(incomplete ? 'partial' : 'none');
      const refreshed = readable.map(item => normalizeCircleCount({ ...item, joined: circleMembershipValue(item.joined) === true }));
      setCircles(previous => {
        if (!incomplete || !keepVisible || directoryViewer !== (viewerId ?? null)) return refreshed;
        // A partial retry can add confirmed circles, but doesn't confirm that earlier circles disappeared.
        const retained = new Map(previous.map(item => [item.id, item]));
        for (const item of refreshed) retained.set(item.id, item);
        return [...retained.values()];
      });
      if (viewerId) {
        const confirmed = readable.filter(item => {
          const key = membershipKey(item.id);
          return membershipChecks[key] && circleMembershipValue(item.joined) !== null
            && !pendingAtStart.has(key) && !membershipRequests.current.has(key)
            && versionsAtStart.get(key) === membershipRequestVersions.current.get(key);
        });
        if (confirmed.length) {
          setMembershipChecks(previous => {
            const next = { ...previous };
            for (const item of confirmed) delete next[membershipKey(item.id)];
            return next;
          });
          setMembershipErrors(previous => {
            const next = { ...previous };
            for (const item of confirmed) delete next[item.id];
            return next;
          });
          setMembershipNotices(previous => {
            const next = { ...previous };
            for (const item of confirmed) next[membershipKey(item.id)] = circleMembershipValue(item.joined)
              ? "Membership refreshed. You’re in this circle."
              : "Membership refreshed. You’re not in this circle.";
            return next;
          });
        }
        const unchecked = readable.filter(item => circleMembershipValue(item.joined) === null);
        if (unchecked.length) setMembershipChecks(previous => {
          const next = { ...previous };
          for (const item of unchecked) next[JSON.stringify([viewerId, item.id])] = true;
          return next;
        });
      }
      setDirectoryViewer(viewerId ?? null);
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (keepVisible) setPartialDirectoryStatus('failed');
      else setError(communityError(err));
    }).finally(() => { if (!controller.signal.aborted) setLoadingCircles(false); });
    return () => controller.abort();
  }, [user?.id, retry]);
  useEffect(() => {
    const controller = new AbortController();
    setMe(null);
    setPermissionViewerId(null);
    setMeError('');
    setMeLoading(!!user);
    if (viewerId) api.getMe(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setMe(result);
      setPermissionViewerId(viewerId);
      if (!readableSavedInterests(result)) setMeError('Your saved community interests couldn’t be loaded. No choices were changed.');
    }).catch(() => {
      if (!controller.signal.aborted) setMeError('Community interests could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setMeLoading(false);
    });
    return () => controller.abort();
  }, [viewerId, meRetry]);
  useEffect(() => { setMode(communityFeedMode(query)); setType(readCommunityFormat()); setDeskRequest(readCommunityDesk(viewerId)); }, [circleSlug, query, viewerId]);
  useEffect(() => {
    if (communityJourneyPath() !== journeyPathRef.current) return;
    // Format choices belong to this feed entry; preserve navigation's own
    // history fields so browser Back returns to the same conversation list.
    updateHistoryState({ wordWeftCommunity: { path: journeyPathRef.current, type } });
  }, [type]);
  useEffect(() => {
    if (!canComposeInContext || new URLSearchParams(query).get('compose') !== '1') return;
    const state = readHistoryState();
    const dismissed = state.wordWeftDismissedComposer;
    const path = communityJourneyPath();
    const entryId = state.wordWeftEntryId;
    if (entryId && dismissed?.entryId === entryId && dismissed.path === path
        && dismissed.viewerId === (viewerId ?? null)) return;
    if (requireAuthWithReturn(() => ({ name: 'community', circleSlug, query }), () => {
      if (!entryId || communityJourneyPath() !== path || readHistoryState().wordWeftEntryId !== entryId) return;
      updateHistoryState({ wordWeftDismissedComposer: { entryId, path, viewerId: null } });
      flushHistoryState();
    })) setComposer(true);
  }, [canComposeInContext, circleSlug, query, viewerId]);
  const closeComposer = () => {
    const state = readHistoryState();
    if (viewerId && state.wordWeftEntryId && communityJourneyPath() === journeyPathRef.current && params.get('compose') === '1') {
      updateHistoryState({ wordWeftDismissedComposer: { entryId: state.wordWeftEntryId, path: journeyPathRef.current, viewerId } });
    }
    setComposer(false);
  };
  const join = async (target: Circle, suggestion?: { trigger: HTMLButtonElement; keyboard: boolean }) => {
    const suggestionPath = suggestion ? communityJourneyPath() : '';
    if (!requireAuth() || !viewerId) return;
    const key = membershipKey(target.id);
    if (membershipRequests.current.has(key)) return;
    const confirmSuggestedJoin = (current: Circle, checked = false) => {
      if (!suggestion) return;
      const name = circleDisplayText(current.name) || circleDisplayText(target.name);
      const slug = typeof current.slug === 'string' && current.slug.trim() ? current.slug.trim() : target.slug;
      setSuggestedJoinReceipt({ ...suggestion, path: suggestionPath, viewerId, id: target.id, slug, name, checked });
    };
    const checking = needsMembershipCheck(target.id);
    const requested = !target.joined;
    membershipRequests.current.add(key);
    membershipRequestVersions.current.set(key, (membershipRequestVersions.current.get(key) ?? 0) + 1);
    if (suggestion) setSuggestedJoinReceipt(null);
    setJoining(previous => [...previous, target.id]);
    setMembershipErrors(previous => ({ ...previous, [target.id]: '' }));
    setMembershipNotices(previous => ({ ...previous, [key]: '' }));
    if (!checking) setCircles(previous => previous.map(item => item.id === target.id ? {
      ...item, joined: requested,
      memberCount: hasCircleMemberCount(item.memberCount) ? Math.max(0, item.memberCount + (requested ? 1 : -1)) : item.memberCount,
    } : item));
    try {
      if (checking) {
        const list = await api.getCircles();
        const candidates = Array.isArray(list) ? list.filter(item => item?.id === target.id) : [];
        const checked = candidates.length === 1 ? circleMembershipValue(candidates[0].joined) : null;
        if (checked === null) throw new Error('Could not verify circle membership.');
        if (membershipViewer.current !== viewerId) return;
        const current = normalizeCircleCount({ ...candidates[0], joined: checked });
        setCircles(previous => previous.map(item => item.id === target.id
          ? { ...item, joined: current.joined, memberCount: current.memberCount } : item));
        setMembershipChecks(previous => { const next = { ...previous }; delete next[key]; return next; });
        if (current.joined && suggestion) confirmSuggestedJoin(current, true);
        else setMembershipNotices(previous => ({ ...previous, [key]: current.joined ? 'Membership checked. You’re in this circle.' : 'Membership checked. You’re not in this circle.' }));
      } else {
        const updated = await api.setMembership(target.id, requested);
        if (membershipViewer.current !== viewerId) return;
        const confirmed = circleMembershipValue(updated?.joined);
        if (!updated || updated.id !== target.id || confirmed !== requested) throw new Error('Circle membership was not confirmed.');
        setCircles(previous => previous.map(item => item.id === target.id ? normalizeCircleCount({ ...item, ...updated, joined: confirmed }) : item));
        if (confirmed) confirmSuggestedJoin(updated);
      }
      setRefreshKey(value => value + 1);
    } catch {
      if (membershipViewer.current !== viewerId) return;
      if (!checking) {
        setCircles(previous => previous.map(item => item.id === target.id
          ? { ...item, joined: target.joined, memberCount: target.memberCount } : item));
        setMembershipChecks(previous => ({ ...previous, [key]: true }));
      }
      setMembershipErrors(previous => ({ ...previous, [target.id]: checking
        ? 'WordWeft still couldn’t check circle membership. No new membership request was sent.'
        : 'WordWeft couldn’t confirm the change. Check circle membership before trying again.' }));
    } finally {
      membershipRequests.current.delete(key);
      if (membershipViewer.current === viewerId) setJoining(previous => previous.filter(id => id !== target.id));
    }
  };
  const compose = () => {
    if (!canComposeInContext) return;
    if (!user) {
      const destination = new URLSearchParams(query);
      destination.set('compose', '1');
      requireAuthWithReturn(() => ({ name: 'community', circleSlug, query: destination.toString() }));
      return;
    }
    publishOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setComposer(true);
  };
  const suggestedCircles = [...circles].sort((left, right) =>
    Number(left.joined && !joining.includes(left.id)) - Number(right.joined && !joining.includes(right.id))).slice(0, 3);
  const navigateFeed = (nextMode: FeedMode) => { changeDesk(false); window.location.hash = communityFeedLink(nextMode); };
  return <div className="community-page">
    <header className={`community-hero ${circle ? 'community-circle-hero' : ''}`}>
      <div><p className="community-eyebrow">{circle ? (circle.official ? 'OFFICIAL WORDWEFT CIRCLE' : 'WORDWEFT CIRCLE') : circleSlug ? 'WORDWEFT CIRCLE' : 'WORDWEFT COMMUNITY'}</p><h1 ref={communityTitle} tabIndex={-1} dir="auto" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{circleHeader}</h1><p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{circleDescription}</p>
        {circle && <div className="community-circle-hero-actions"><span><Users size={16} /> {circleMemberLabel(circle.memberCount)}</span><button className={`community-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:cursor-wait aria-disabled:opacity-70 ${circle.joined ? '' : 'primary'}`} aria-disabled={joining.includes(circle.id) || undefined} aria-busy={joining.includes(circle.id)} aria-pressed={needsMembershipCheck(circle.id) ? undefined : circle.joined} aria-describedby={membershipErrors[circle.id] ? 'circle-membership-error' : undefined} onClick={() => join(circle)}>{joining.includes(circle.id) ? needsMembershipCheck(circle.id) ? 'Checking membership…' : 'Updating…' : needsMembershipCheck(circle.id) ? 'Check circle membership' : circle.joined ? 'Joined · Leave circle' : user ? 'Join circle' : 'Sign in to join circle'}</button></div>}
        {circle && membershipErrors[circle.id] && <p id="circle-membership-error" dir="auto" className="community-error mt-2 [overflow-wrap:anywhere]" role="alert">{membershipErrors[circle.id]}</p>}{circle && membershipNotices[membershipKey(circle.id)] && <p role="status" className="mt-2 text-sm">{membershipNotices[membershipKey(circle.id)]}</p>}
      </div>
      {circle && <img src="/design-v2/assets/met-45294.jpg" alt="" className="community-circle-art" />}
    </header>
    <div className="community-layout">
      <aside className="community-left">
        {user && <><div className="community-side-heading"><h2>Your circles</h2>{directoryConfirmed && !directoryMembershipIncomplete && partialDirectoryStatus === 'none' && <span>{memberCircles.length.toLocaleString()}</span>}</div>
        <nav className="community-circle-nav" aria-label="Your circles">{directoryConfirmed && memberCircles.map(item => <a key={item.id} href={`/community/circle/${encodeURIComponent(item.slug)}`} aria-current={circleSlug === item.slug ? 'page' : undefined}><span>{desktopCircleLabel(item)}<small>{circleMemberLabel(item.memberCount)}</small></span><ArrowUpRight size={13} /></a>)}{directoryConfirmed && (directoryMembershipIncomplete
          ? <p className="community-muted">Some memberships haven’t been confirmed yet.</p>
          : !memberCircles.length && <p className="community-muted">Join a circle to make its conversations part of your feed.</p>)}</nav></>}
        <div className="community-side-heading"><h2>Explore circles</h2>{directoryConfirmed && partialDirectoryStatus === 'none' && <span>{explorableCircles.length.toLocaleString()}</span>}</div>
        <nav ref={exploreCircles} tabIndex={-1} className="community-circle-nav scroll-mt-[128px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-label="Explore circles">{!directoryConfirmed ? <p className="community-muted">{error ? 'Circle list unavailable. Use Try again beside the feed.' : 'Loading circles…'}</p>
          : circles.length === 0 ? <p className="community-muted">No circles are listed yet.</p>
          : explorableCircles.length === 0 ? <p className="community-muted">{directoryMembershipIncomplete ? "No circles are confirmed as available to join." : "You’ve joined every circle listed here."}</p>
          : explorableCircles.map(item => <a key={item.id} href={`/community/circle/${encodeURIComponent(item.slug)}`} aria-current={circleSlug === item.slug ? 'page' : undefined}><span>{desktopCircleLabel(item)}<small>{circleMemberLabel(item.memberCount)}</small></span><ArrowUpRight size={13} /></a>)}</nav>
        {directoryConfirmed && directoryMembershipIncomplete && <>
          <div className="community-side-heading"><h2>Membership not confirmed</h2></div>
          <nav className="community-circle-nav" aria-label="Membership not confirmed">{unconfirmedCircles.map(item => <a key={item.id} href={`/community/circle/${encodeURIComponent(item.slug)}`} aria-current={circleSlug === item.slug ? 'page' : undefined}><span>{desktopCircleLabel(item)}<small>Open this circle to check</small></span><ArrowUpRight size={13} /></a>)}</nav>
        </>}
        <div className="community-sidebar-footer"><button type="button" onClick={event => {
          const list = exploreCircles.current;
          if (event.detail === 0) list?.focus({ preventScroll: true });
          list?.scrollIntoView({ behavior: event.detail === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
        }}>Explore circles <ArrowUpRight size={15} /></button><a href="/safety">Community guidelines <ArrowUpRight size={13} /></a><p>A little kindness makes a better story.</p></div>
      </aside>
      <div className="community-main">
        <div className="community-mobile-circles"><label>Explore a circle<select ref={mobileCirclePicker} dir={circlePickerDirection} aria-describedby={!directoryConfirmed ? error ? "community-mobile-directory-error" : loadingCircles ? "community-mobile-directory-loading" : undefined : undefined} value={pickerSlug} onChange={event => {
          updateHistoryState({ wordWeftCommunityCirclePickerReturn: undefined });
          revealPickerAction.current = event.currentTarget;
          setPickerChoice({ from: currentPickerSlug, slug: event.target.value });
        }}><option value="">All conversations</option>{circleSlug && !circle && <option value={circleSlug} disabled>{loadingCircles ? 'Loading circle…' : error ? 'Circle could not load' : circleUnconfirmed ? 'Circle not confirmed' : 'Circle unavailable'}</option>}{memberCircles.length > 0 && <optgroup label="Your circles">{memberCircles.map(item => <option dir="auto" key={item.id} value={item.slug}>{pickerCircleLabel(item)}</option>)}</optgroup>}{explorableCircles.length > 0 && <optgroup label="Explore circles">{explorableCircles.map(item => <option dir="auto" key={item.id} value={item.slug}>{pickerCircleLabel(item)}</option>)}</optgroup>}{directoryMembershipIncomplete && <optgroup label="Membership not confirmed">{unconfirmedCircles.map(item => <option dir="auto" key={item.id} value={item.slug}>{pickerCircleLabel(item)}</option>)}</optgroup>}</select></label>{pickerSlug !== currentPickerSlug && <a ref={pickerOpenLink} href={pickerHref} onClick={rememberPickerReturn} className="community-button mt-2 min-h-11 focus-visible:outline focus-visible:outline-2">{pickerSlug ? 'Open selected circle' : 'Show all conversations'}</a>}{loadingCircles && !directoryConfirmed && <p id="community-mobile-directory-loading" className="community-muted" role="status">Loading circles… You can still browse all conversations.</p>}{error && !directoryConfirmed && <div><p id="community-mobile-directory-error" className="community-muted">Circles couldn’t load.</p><button type="button" className="community-button min-h-11" aria-describedby="community-mobile-directory-error" onClick={event => {
          if (event.detail === 0) {
            const picker = event.currentTarget.closest('.community-mobile-circles')?.querySelector('select');
            picker?.focus({ preventScroll: true });
            picker?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          }
          setRetry(value => value + 1);
        }}>Retry circle list</button></div>}</div>
        {directoryConfirmed && partialDirectoryStatus !== 'none' && <div className="community-muted mb-3">
          <p id="community-circles-partial" role="status">{partialDirectoryStatus === 'checking'
            ? 'Retrying missing circles. The available circles are still listed.'
            : partialDirectoryStatus === 'failed'
              ? 'Couldn’t load the missing circles. The available circles are still listed.'
              : 'Some circles couldn’t be shown. The available circles are still listed.'}</p>
          <button type="button" className="community-button mt-2 min-h-11" aria-describedby="community-circles-partial"
            aria-disabled={partialDirectoryStatus === 'checking' || undefined} aria-busy={partialDirectoryStatus === 'checking' || undefined}
            onClick={event => retryDirectoryFromFeed(event, true)}>Retry missing circles</button>
        </div>}
        {circle && <details key={circle.id} ref={mobileRules} onClick={rememberRulesPolicy} className="community-compact-rules" onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
          event.preventDefault();
          event.stopPropagation();
          hideMobileCircleRules(event.currentTarget);
        }}>
          <summary>Circle rules</summary>
          <div className="community-rules">{localRules}
            <button type="button" className="community-button mt-3 min-h-11" onClick={event => {
              const details = event.currentTarget.closest('details');
              if (details) hideMobileCircleRules(details);
            }}>Hide circle rules</button>
          </div>
        </details>}
        {circleSlug && !circle && !loadingCircles && !error ? <CommunityEmpty title={circleUnconfirmed ? 'This circle couldn’t be confirmed.' : 'This circle isn’t available.'}>{circleUnconfirmed ? 'Retry the missing circles above, or choose another circle.' : 'Choose another circle to find a conversation.'}<a href="/community" className="community-button">Explore conversations</a></CommunityEmpty> : <>
          <nav className="community-feed-tabs" aria-label="Community feeds">{MODES.map(item => <a key={item.mode} href={communityFeedLink(item.mode).slice(1)} aria-current={mode === item.mode && !moderating && !circleSlug ? 'page' : undefined} onClick={event => {
            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            if (mode === item.mode && !moderating && !circleSlug) return;
            navigateFeed(item.mode);
          }}>{item.label}</a>)}</nav>
          {canComposeInContext && <button className="community-compose-invitation" onClick={compose}><span className="community-compose-avatar">{user ? <ResilientImage src={user.avatarUrl} alt="" fallbackLabel={user.name} className="community-avatar-image" /> : <Feather size={22} />}</span><span><strong>What are you reading or writing?</strong><small>Share an update, ask a question, or recommend a story.</small></span><span className="community-compose-post">Post <Plus size={18} /></span></button>}
          {publishedPost && <div className="community-welcome-note mb-4" role="status">
            <p ref={publishedReceipt} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your post was published{publishedPost.circleName && <> in <bdi dir="auto" className="[overflow-wrap:anywhere]">{publishedPost.circleName}</bdi></>}.</p><a className="community-button" href={`/community/post/${encodeURIComponent(publishedPost.id)}`}>View published post</a>
          </div>}
          <div className="community-feed-heading"><h2>{moderating ? 'Community care' : circleSlug ? 'In this circle' : MODES.find(item => item.mode === mode)?.label}</h2><div>{!moderating && (mode === 'discover' || user) && <label><span className="sr-only">Filter by post format</span><select ref={formatPicker} value={visibleFeedType} disabled={!!circleSlug && !circle} onChange={event => selectFeedFormat(event.target.value as PostType | '')}><option value="">All formats</option>{feedFormatChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}<button ref={interestsButton} className="community-icon-button" title="Community interests" aria-label="Community interests" aria-busy={meLoading} aria-disabled={meLoading || undefined} aria-describedby={meError || retryingInterests ? 'community-interests-load-error' : undefined} onClick={event => { if (!meLoading && requireAuth()) { if (readableSavedInterests(me)) { setInterestsSavedFor(null); setSettings(true); } else if (meError) retryInterests(event.currentTarget); } }}><Settings2 size={18} /></button>{canUseDesk && <button className="community-icon-button" title="Moderation desk" aria-label="Moderation desk" aria-pressed={moderating} onClick={() => changeDesk(!moderating, true)}><ShieldCheck size={19} /></button>}</div></div>
          {!moderating && confirmedFormats && existingFormats.some(value => !confirmedFormats.includes(value)) && <p className="community-muted -mt-2 mb-4 text-sm">Filters include older posts. Some formats are no longer available when writing a new post in this circle.</p>}
          {!moderating && confirmedFormats && feedFormatChoices.length === 1 && <p className="community-muted -mt-2 mb-4 text-sm">Post format in this circle: {feedFormatChoices[0][1]}.</p>}
          {(meError || retryingInterests) && <div className="community-error">
            <p id="community-interests-load-error" role={meError ? "alert" : "status"}>{meError || 'Checking community interests…'}</p>
            <button ref={retryInterestsButton} type="button" aria-describedby="community-interests-load-error" className="community-button" aria-busy={retryingInterests || undefined}
              aria-disabled={retryingInterests || undefined} onClick={() => retryInterests()}>{retryingInterests ? 'Retrying interests…' : 'Retry interests'}</button>
          </div>}
          {!!viewerId && interestsSavedFor === viewerId && <p ref={interestsReceipt} role="status" tabIndex={-1} className="community-publish-audience focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your community interests were saved.</p>}
          {(error || feedDirectoryRetry) && <CommunityError message={error || 'Checking the circle directory…'} onRetry={retryDirectoryFromFeed} retryPending={loadingCircles} />}
          {moderating ? <CommunityModeration /> : <CommunityFeed restoreWindow={restoreAfterDesk} query={{ mode, circle: circleSlug, type: visibleFeedType || undefined }} singleCircleFormat={!!confirmedFormats && feedFormatChoices.length === 1} onObservedFormats={observeCircleFormats} refreshKey={refreshKey} onClearFormat={keyboard => { if (keyboard) formatPicker.current?.focus(); selectFeedFormat(''); }} />}
        </>}
      </div>
      <aside className="community-right"><div className="community-right-heading"><h2>Around the stories</h2><p>Find company for the writing life.</p></div><section className="community-welcome-note"><p className="community-eyebrow">{circle ? 'IN THIS CIRCLE' : 'CIRCLES TO EXPLORE'}</p><h2 dir="auto" className="text-start [overflow-wrap:anywhere]">{circle ? displayedCircleName || 'Unnamed circle' : 'Your kind of company.'}</h2><p>{circle ? (hasCircleMemberCount(circle.memberCount) ? `${circleMemberLabel(circle.memberCount)} in this circle.` : 'Member count unavailable.') : 'From new releases to the craft of writing. Find a conversation that feels like home.'}</p>{canComposeInContext ? <button className="community-button" onClick={compose}><Plus size={16} /> Start a conversation</button> : <a href="/community" className="community-button">Browse all conversations</a>}</section>
        <section ref={wideRules} onClick={circle ? rememberRulesPolicy : undefined} className="community-rules"><h2 tabIndex={circle ? -1 : undefined} className="focus-visible:outline focus-visible:outline-2">{circle ? 'Circle notes' : 'Good conversations start here'}</h2>{localRules}</section>
        {!circle && visibleSuggestedJoin && <div className="community-welcome-note">
          <p role="status">{visibleSuggestedJoin.checked ? 'Membership checked. You’re in ' : 'You joined '}{visibleSuggestedJoin.name ? <bdi dir="auto">{visibleSuggestedJoin.name}</bdi> : 'this circle'}.</p>
          <a ref={suggestedJoinLink} href={`/community/circle/${encodeURIComponent(visibleSuggestedJoin.slug)}`} className="community-button min-h-11 focus-visible:outline focus-visible:outline-2">Open joined circle</a>
        </div>}
        {!circle && suggestedCircles.map(item => <div key={item.id} className="community-suggested-circle"><div><a id={`suggested-circle-name-${encodeURIComponent(item.id)}`} href={`/community/circle/${encodeURIComponent(item.slug)}`} dir="auto">{sharesCircleName(item) ? desktopCircleLabel(item) : pickerCircleName(item)}</a><small>{circleMemberLabel(item.memberCount)}</small>{membershipErrors[item.id] && <p id={`suggested-circle-error-${item.id}`} dir="auto" className="community-error [overflow-wrap:anywhere]" role="alert">{membershipErrors[item.id]}</p>}{membershipNotices[membershipKey(item.id)] && <p role="status" className="mt-2 text-sm">{membershipNotices[membershipKey(item.id)]}</p>}</div><button className="community-button aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" aria-busy={joining.includes(item.id) || undefined} aria-disabled={joining.includes(item.id) || undefined} aria-describedby={`suggested-circle-name-${encodeURIComponent(item.id)}${membershipErrors[item.id] ? ` suggested-circle-error-${item.id}` : ""}`} aria-pressed={needsMembershipCheck(item.id) ? undefined : item.joined} onClick={event => join(item, { trigger: event.currentTarget, keyboard: event.detail === 0 && event.currentTarget === document.activeElement })}>{joining.includes(item.id) ? needsMembershipCheck(item.id) ? 'Checking membership…' : 'Updating…' : needsMembershipCheck(item.id) ? 'Check circle membership' : item.joined ? 'Leave circle' : user ? 'Join' : 'Sign in to join'}</button></div>)}
      </aside>
    </div>
    {composer && user && canComposeInContext && <CommunityComposer circles={circles} directoryState={loadingCircles || partialDirectoryStatus === 'checking' ? 'loading' : error ? 'error' : partialDirectoryStatus !== 'none' ? 'partial' : 'ready'} onRetryDirectory={() => retryCircleDirectory(partialDirectoryStatus !== 'none', null)} initialCircleId={circle?.id} initialType={initialType} bookId={params.get('bookId') || undefined} chapterId={params.get('chapterId') || undefined} onClose={closeComposer} onSaved={(post, keyboard) => {
      const confirmedName = circleDisplayText(post.circle?.name);
      const knownCircle = circles.find(item => item.id === post.circle?.id);
      focusPublishedReceipt.current = keyboard;
      setPublishedPost({ id: post.id, circleName: confirmedName || circleDisplayText(knownCircle?.name) });
      setRefreshKey(value => value + 1);
      changeDesk(false);
    }} />}
    {settings && me && readableSavedInterests(me) && <CommunitySettings me={me} onSaved={(value, keyboard) => { focusInterestsReceipt.current = keyboard; setMe(value); setInterestsSavedFor(viewerId || null); }} onClose={() => setSettings(false)} />}
  </div>;
};
export const CommunityPage: React.FC<Props> = ({ currentUser, onSignIn, ...props }) => <CommunitySession user={currentUser} onSignIn={onSignIn}><CommunityContent {...props} /></CommunitySession>;
