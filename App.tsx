
import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';

import { Navbar } from './components/Navbar';
import { WriterLayout } from './components/WriterLayout';
import { OptionalSurfaceBoundary, PageErrorBoundary, RouteSurface } from './components/RouteSurface';
import { readOptionalValue, writeOptionalValue, removeOptionalValue } from './utils/optionalStorage';
import { isQuietJourney } from './utils/onboarding';
import { flushHistoryState, readHistoryState, updateHistoryState } from './utils/historyEntryState';
const HomePage = lazy(() => import('./pages/HomePage').then(module => ({ default: module.HomePage })));
const CategoryPage = lazy(() => import('./pages/CategoryPage').then(module => ({ default: module.CategoryPage })));
const BookDetailsPage = lazy(() => import('./pages/BookDetailsPage').then(module => ({ default: module.BookDetailsPage })));
const ReaderPage = lazy(() => import('./pages/ReaderPage').then(module => ({ default: module.ReaderPage })));
const WriterDashboardPage = lazy(() => import('./pages/WriterDashboardPage').then(module => ({ default: module.WriterDashboardPage })));
const CreateBookPage = lazy(() => import('./pages/CreateBookPage').then(module => ({ default: module.CreateBookPage })));
const ManageChaptersPage = lazy(() => import('./pages/ManageChaptersPage').then(module => ({ default: module.ManageChaptersPage })));
const ChapterEditorPage = lazy(() => import('./pages/ChapterEditorPage').then(module => ({ default: module.ChapterEditorPage })));
const WriterAnalyticsPage = lazy(() => import('./pages/WriterAnalyticsPage').then(module => ({ default: module.WriterAnalyticsPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then(module => ({ default: module.ProfilePage })));
const LibraryPage = lazy(() => import('./pages/LibraryPage').then(module => ({ default: module.LibraryPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then(module => ({ default: module.AuthPage })));
const AuthorPage = lazy(() => import('./pages/AuthorPage').then(module => ({ default: module.AuthorPage })));
const CommunityPage = lazy(() => import('./pages/CommunityPage').then(module => ({ default: module.CommunityPage })));
const CommunityPostPage = lazy(() => import('./pages/CommunityPostPage').then(module => ({ default: module.CommunityPostPage })));
const EditProfilePage = lazy(() => import('./pages/EditProfilePage').then(module => ({ default: module.EditProfilePage })));
const TermsPage = lazy(() => import('./pages/TermsPage').then(module => ({ default: module.TermsPage })));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then(module => ({ default: module.PrivacyPage })));
const SafetyRulesPage = lazy(() => import('./pages/SafetyRulesPage').then(module => ({ default: module.SafetyRulesPage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then(module => ({ default: module.ContactPage })));
const FeedbackPage = lazy(() => import('./pages/FeedbackPage').then(module => ({ default: module.FeedbackPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then(module => ({ default: module.NotificationsPage })));
const GenrePage = lazy(() => import('./pages/GenrePage').then(module => ({ default: module.GenrePage })));
const SearchResultsPage = lazy(() => import('./pages/SearchResultsPage').then(module => ({ default: module.SearchResultsPage })));
const HookFeedPage = lazy(() => import('./pages/HookFeedPage').then(module => ({ default: module.HookFeedPage })));
const ReadingGrowthPage = lazy(() => import('./pages/ReadingGrowthPage').then(module => ({ default: module.ReadingGrowthPage })));
const FeaturesPage = lazy(() => import('./pages/FeaturesPage').then(module => ({ default: module.FeaturesPage })));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then(module => ({ default: module.AboutPage })));
const FoundingWritersPage = lazy(() => import('./pages/FoundingWritersPage').then(module => ({ default: module.FoundingWritersPage })));
const FoundingWriterAdminPage = lazy(() => import('./pages/FoundingWriterAdminPage').then(module => ({ default: module.FoundingWriterAdminPage })));
const AdminConsolePage = lazy(() => import('./pages/AdminConsolePage').then(module => ({ default: module.AdminConsolePage })));
import { FeedbackToast } from './components/FeedbackToast';
import { FeedbackModal } from './components/FeedbackModal';
import { FeedbackBanner } from './components/FeedbackBanner';
import { NotificationBell } from './components/NotificationBell';
import { NotificationToast } from './components/NotificationToast';
import { WhatsNewPopup } from './components/WhatsNewPopup';
import { WelcomeJourney } from './components/WelcomeJourney';
import { FeedbackContext } from './contexts/FeedbackContext';
import { AnalyticsProvider } from './contexts/AnalyticsContext';
import { analytics } from './utils/analyticsService';
import { useFeedbackTriggers } from './hooks/useFeedbackTriggers';
import { useNotifications } from './hooks/useNotifications';
import type { Book, User, Author } from './types';
import * as api from './api/client';
import { navigatePath, restoreLockedNavigation } from './utils/navigation';
import { updateRouteMetadata } from './utils/pageMetadata';
import { landingPages } from './seo/content.mjs';
import { authorPath, parseRoute } from './seo/metadata.mjs';
const DiscoveryLandingPage = lazy(() => import('./pages/DiscoveryLandingPage').then(m => ({ default: m.DiscoveryLandingPage })));
const NotFoundPage = lazy(() => import('./pages/DiscoveryLandingPage').then(m => ({ default: m.NotFoundPage })));
const PublicCatalogPage = lazy(() => import('./pages/PublicCatalogPage').then(m => ({ default: m.PublicCatalogPage })));
import { communityReturnLink } from './utils/community';
import { clearReaderAuthIntent, markReaderAuthComplete, readReaderAuthIntent, readerChapterPath, type ReaderAuthView } from './utils/readerAuthIntent';

function readCommunityPostPathId(path: string) {
  const encoded = /^\/community\/post\/([^/]+)\/?$/.exec(path)?.[1];
  if (!encoded) return null;
  try {
    const id = decodeURIComponent(encoded);
    return id.trim() ? id : null;
  } catch {
    return null;
  }
}

export type Page =
  | { name: 'home' }
  | { name: 'discovery-landing'; path: string }
  | { name: 'public-catalog'; path: string }
  | { name: 'not-found'; authorFirstPage?: string }
  | { name: 'category'; genre: string | null }
  | { name: 'book-details'; bookId: string; tab?: 'reviews' | 'characters' | 'story-bible' }
  | { name: 'reader'; bookId: string; chapterIndex: number; chapterId?: string }
  | { name: 'writer-dashboard' }
  | { name: 'writer-create-book' }
  | { name: 'writer-manage-book'; bookId: string }
  | { name: 'writer-edit-chapter'; bookId: string, chapterId: string | 'new' }
  | { name: 'writer-analytics' }
  | { name: 'writer-settings' }
  | { name: 'hook-feed' }
  | { name: 'reading-growth'; eventId?: string; returnToChallenges?: boolean }
  | { name: 'profile' }
  | { name: 'library' }
  | { name: 'auth' }
  | { name: 'author'; authorId: string; returnContext?: { tab?: 'published' | 'about' | 'posts'; pageNumber: number } }
  | { name: 'community'; circleSlug?: string; query?: string }
  | { name: 'community-post'; postId: string; commentFragment?: string }
  | { name: 'edit-profile' }
  | { name: 'terms' }
  | { name: 'privacy' }
  | { name: 'safety' }
  | { name: 'contact'; returnToHelpNote?: boolean }
  | { name: 'feedback' }
  | { name: 'notifications' }
  | { name: 'search'; query: string }
  | { name: 'features' }
  | { name: 'about' }
  | { name: 'founding-writers' }
  | { name: 'admin-founding-writers' }
  | { name: 'admin-console' }
  | { name: 'genre-page'; genre: string }
  | { name: 'reset-password'; token: string };

const protectedRoutes: Page['name'][] = ['writer-dashboard', 'writer-create-book', 'writer-manage-book', 'writer-edit-chapter', 'writer-analytics', 'writer-settings', 'profile', 'library', 'edit-profile', 'notifications', 'admin-founding-writers', 'admin-console'];

function signInDestinationFromHistory(value: unknown): Page | null {
  if (!value || typeof value !== 'object') return null;
  const { name, bookId, chapterId, tab, authorId, returnContext, eventId, returnToChallenges, returnToHelpNote } = value as Record<string, unknown>;
  switch (name) {
    case 'writer-dashboard': case 'writer-create-book': case 'writer-analytics': case 'writer-settings':
    case 'profile': case 'library': case 'edit-profile': case 'notifications':
    case 'admin-founding-writers': case 'admin-console':
      return { name };
    case 'contact':
      return { name, returnToHelpNote: returnToHelpNote === true };
    case 'book-details':
      if (typeof bookId !== 'string' || !bookId.trim()) return null;
      return { name, bookId, tab: tab === 'reviews' || tab === 'characters' || tab === 'story-bible' ? tab : undefined };
    case 'author': {
      if (typeof authorId !== 'string' || !authorId.trim()) return null;
      const context = returnContext && typeof returnContext === 'object' ? returnContext as Record<string, unknown> : {};
      const pageNumber = typeof context.pageNumber === 'number' && Number.isSafeInteger(context.pageNumber)
        && context.pageNumber > 0 && context.pageNumber <= 100000 ? context.pageNumber : 1;
      const tab = context.tab === 'published' || context.tab === 'about' || context.tab === 'posts' ? context.tab : undefined;
      return { name, authorId, returnContext: { tab, pageNumber } };
    }
    case 'reading-growth':
      if (typeof eventId === 'string' && eventId.trim() && eventId.length <= 160) return { name, eventId };
      return returnToChallenges === true ? { name, returnToChallenges: true } : null;
    case 'writer-manage-book':
      return typeof bookId === 'string' && bookId ? { name, bookId } : null;
    case 'writer-edit-chapter':
      return typeof bookId === 'string' && bookId && typeof chapterId === 'string' && chapterId ? { name, bookId, chapterId } : null;
    default:
      return null;
  }
}

// Only the auth page launched for a canonical Reader chapter may use
// that chapter's in-session return information.
function readerChapterForAuth() {
  if (window.location.pathname !== '/auth' || window.location.hash) return null;
  const chapterPath = new URLSearchParams(window.location.search).get('returnChapter');
  if (!chapterPath?.startsWith('/book/')) return null;
  const route = parseRoute(chapterPath);
  return route.kind === 'chapter' && route.id && route.chapterId &&
    chapterPath === readerChapterPath(route.id, route.chapterId) ? chapterPath : null;
}

const PageLoadingFallback: React.FC = () => (
  <div className="min-h-[50vh] flex items-center justify-center" role="status" aria-label="Loading page" data-route-loading="true">
    <div className="ww-page-loading-dots flex gap-1.5" aria-hidden="true">
      <span className="w-2 h-2 rounded-full bg-accent/60 animate-pulse" />
      <span className="w-2 h-2 rounded-full bg-accent/60 animate-pulse [animation-delay:150ms]" />
      <span className="w-2 h-2 rounded-full bg-accent/60 animate-pulse [animation-delay:300ms]" />
    </div>
  </div>
);


/** Keep native keyboard focus out from under the app's sticky navigation. */
function revealFocusFromNavigation(event: React.FocusEvent<HTMLElement>) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches(':focus-visible') ||
      target.closest('[role="dialog"],[role="alertdialog"],[inert]')) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== target || !target.isConnected) return;
    const visibleBox = (selector: string) => {
      const node = document.querySelector<HTMLElement>(selector);
      if (!node?.getClientRects().length || getComputedStyle(node).visibility !== 'visible') return null;
      const box = node.getBoundingClientRect();
      return box.bottom > 0 && box.top < innerHeight ? box : null;
    };
    const header = visibleBox('.v2-nav-wrap');
    const dock = visibleBox('.v2-bottom-nav');
    const hitTarget = target instanceof HTMLInputElement && ['checkbox', 'radio'].includes(target.type)
      ? target.closest('label') ?? target : target;
    const box = hitTarget.getBoundingClientRect();
    const overlaps = (chrome: DOMRect | null) => chrome && box.left < chrome.right && box.right > chrome.left
      && box.top < chrome.bottom && box.bottom > chrome.top;
    if (!overlaps(header) && !overlaps(dock)) return;
    const viewportTop = window.visualViewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (window.visualViewport?.height ?? innerHeight);
    const visibleTop = Math.max(viewportTop, header?.bottom ?? viewportTop);
    const visibleBottom = Math.min(viewportBottom, dock?.top ?? viewportBottom);
    const inset = Math.max(0, Math.min(8, (visibleBottom - visibleTop - box.height) / 2));
    const top = visibleTop + inset;
    const bottom = visibleBottom - inset;
    if (bottom <= top) return;
    const delta = box.height > bottom - top || box.top < top ? box.top - top
      : box.bottom > bottom ? box.bottom - bottom : 0;
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
  });
}

const confirmedFollowingCount = (value: unknown) => {
  const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
};

const welcomeCompletedKey = (userId: string) => `ww_welcomeJourneyCompleted:${userId}`;
const welcomePendingKey = (userId: string) => `ww_welcomeJourneyPending:${userId}`;

// A same-page legacy hash can appear for one frame during onboarding exit.
const welcomeLocation = () => location.hash.startsWith('#/')
  ? location.hash.slice(1) : location.pathname + location.search + location.hash;

const App: React.FC = () => {
  const [page, setPage] = useState<Page>({ name: 'home' });
  // Reader chapter changes replace the URL locally. Account updates must not
  // remount that reader with the last page parsed by the app router.
  const [routeSurfaceKey, setRouteSurfaceKey] = useState(() => window.location.pathname + window.location.search);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  // Hash events may run before React commits a successful login. Keep the guard current.
  const sessionAuthenticated = useRef(false);
  const sessionEpoch = useRef(0);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [intendedPage, setIntendedPage] = useState<Page | null>(null);
  const protectedSignIn = useRef<{ entryId: string; destination: Page } | null>(null);
  const openScopedSignIn = useCallback((destination: Page, replace = false) => {
    setIntendedPage(null);
    // Scope the pending route to this specific auth entry, including after reload.
    navigatePath('/auth', replace, () => {
      const entryId = readHistoryState().wordWeftEntryId;
      protectedSignIn.current = typeof entryId === 'string' ? { entryId, destination } : null;
      if (protectedSignIn.current) {
        updateHistoryState({ wordWeftProtectedSignIn: protectedSignIn.current });
        flushHistoryState();
      }
    });
  }, []);
  const [showWelcomeJourney, setShowWelcomeJourney] = useState(false);
  const welcomeFocusReturn = useRef<string | null>(null);
  useEffect(() => {
    if (showWelcomeJourney || !welcomeFocusReturn.current) return;
    const pending = welcomeFocusReturn.current;
    welcomeFocusReturn.current = null;
    const frame = requestAnimationFrame(() => {
      if (welcomeLocation() !== pending
          || document.activeElement !== document.body) return;
      document.getElementById('main-content')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [showWelcomeJourney]);
  const [authInitialView, setAuthInitialView] = useState<ReaderAuthView>('login');
  const notif = useNotifications(isAuthenticated, currentUser?.id || 'guest');
  const [isInitialAuthCheckDone, setIsInitialAuthCheckDone] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const accountUpdateEpoch = sessionEpoch.current;
  const handleAccountUpdate = useCallback((updatedUser: User) => {
    // A late mutation belongs to the session that submitted it, not a later login.
    if (accountUpdateEpoch !== sessionEpoch.current) return;
    setCurrentUser(current => accountUpdateEpoch === sessionEpoch.current && sessionAuthenticated.current && current?.id === updatedUser.id ? updatedUser : current);
  }, [accountUpdateEpoch]);
  const handleConfirmedReadingVisibility = useCallback((viewerId: string, prior: boolean | undefined, saved: boolean) => {
    setCurrentUser(current => accountUpdateEpoch === sessionEpoch.current && sessionAuthenticated.current
      && current?.id === viewerId && current.publicReadingStats === prior && prior !== saved
      ? { ...current, publicReadingStats: saved } : current);
  }, [accountUpdateEpoch]);
  const followingRefresh = useRef(0);
  const handleFollowingChange = useCallback((targetId: string, following: boolean, priorConfirmed?: boolean) => {
    const viewerId = currentUser?.id;
    if (accountUpdateEpoch !== sessionEpoch.current || !sessionAuthenticated.current || !viewerId) return;
    const request = ++followingRefresh.current;
    const knownFollowing = Array.isArray(currentUser?.following) ? currentUser.following : null;
    const total = confirmedFollowingCount(currentUser?.followingCount);
    // The session can know the total without having every followed ID.
    // If a confirmed transition cannot be applied to that partial array, read the total again.
    if (knownFollowing && total !== null && total > knownFollowing.length
        && priorConfirmed !== undefined && priorConfirmed !== following && knownFollowing.includes(targetId) === following) {
      void api.getMe().then(fresh => {
        if (fresh?.id !== viewerId || request !== followingRefresh.current || accountUpdateEpoch !== sessionEpoch.current || !sessionAuthenticated.current) return;
        const count = confirmedFollowingCount(fresh.followingCount);
        if (count === null) return;
        setCurrentUser(current => current?.id === viewerId && request === followingRefresh.current
          && accountUpdateEpoch === sessionEpoch.current && sessionAuthenticated.current ? { ...current, followingCount: count } : current);
      }).catch(() => undefined);
    }
    setCurrentUser(current => {
      if (accountUpdateEpoch !== sessionEpoch.current || !sessionAuthenticated.current || !current
          || current.id !== currentUser?.id || !Array.isArray(current.following) || current.following.includes(targetId) === following) return current;
      const nextFollowing = following ? [...current.following, targetId] : current.following.filter(id => id !== targetId);
      // Confirming the same state can repair incomplete IDs without adding or
      // subtracting a follow that was already reflected in the reported total.
      if (priorConfirmed === following) return { ...current, following: nextFollowing };
      const previousCount = confirmedFollowingCount(current.followingCount) ?? current.following.length;
      const nextCount = Math.max(0, previousCount + (following ? 1 : -1));
      return {
        ...current,
        following: nextFollowing,
        followingCount: Number.isSafeInteger(nextCount) ? nextCount : undefined,
      };
    });
  }, [accountUpdateEpoch, currentUser]);

  // Preserve the complete intended destination through sign-in and onboarding.
  const navigateTo = (target: Page) => {
    switch (target.name) {
      case 'home': window.location.hash = '/home'; break;
      case 'category': window.location.hash = '/category'; break;
      case 'book-details': {
        const tab = target.tab === 'reviews' || target.tab === 'characters' || target.tab === 'story-bible' ? target.tab : '';
        window.location.hash = `/book/${encodeURIComponent(target.bookId)}${tab ? `?tab=${tab}` : ''}`;
        break;
      }
      case 'reader': window.location.hash = target.chapterId ? `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}` : `/read/book/${encodeURIComponent(target.bookId)}/chapter/${target.chapterIndex}`; break;
      case 'writer-dashboard': window.location.hash = '/write'; break;
      case 'writer-create-book': window.location.hash = '/write/book/create'; break;
      case 'writer-manage-book': window.location.hash = `/write/book/${encodeURIComponent(target.bookId)}/manage`; break;
      case 'writer-edit-chapter': window.location.hash = `/write/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}/edit`; break;
      case 'writer-analytics': window.location.hash = '/write/analytics'; break;
      case 'writer-settings': window.location.hash = '/edit-profile'; break;
      case 'discovery-landing': case 'public-catalog': window.location.hash = target.path; break;
      case 'genre-page': window.location.hash = `/genre/${encodeURIComponent(target.genre)}`; break;
      case 'author': {
        if (!target.returnContext) { window.location.hash = `/author/${target.authorId}`; break; }
        const base = `/author/${encodeURIComponent(target.authorId)}`;
        const { pageNumber, tab } = target.returnContext;
        navigatePath(base + (pageNumber > 1 ? `?page=${pageNumber}` : ''), false, () => {
          if (tab) updateHistoryState({ wordWeftAuthor: { authorId: target.authorId, tab } });
        });
        break;
      }
      case 'community': window.location.hash = `/community${target.circleSlug ? `/circle/${encodeURIComponent(target.circleSlug)}` : ''}${target.query ? `?${target.query}` : ''}`; break;
      case 'community-post': navigatePath(`/community/post/${encodeURIComponent(target.postId)}${target.commentFragment || ''}`); break;
      case 'profile': window.location.hash = '/profile'; break;
      case 'library': window.location.hash = '/library'; break;
      case 'auth': window.location.hash = '/auth'; break;
      case 'edit-profile': window.location.hash = '/edit-profile'; break;
      case 'notifications': window.location.hash = '/notifications'; break;
      case 'search': window.location.hash = `/search?q=${encodeURIComponent(target.query)}`; break;
      case 'terms': window.location.hash = '/terms'; break;
      case 'privacy': window.location.hash = '/privacy'; break;
      case 'safety': window.location.hash = '/safety'; break;
      case 'contact':
        if (target.returnToHelpNote) navigatePath('/contact#help-note');
        else window.location.hash = '/contact';
        break;
      case 'feedback': window.location.hash = '/feedback'; break;
      case 'features': window.location.hash = '/features'; break;
      case 'about': window.location.hash = '/about'; break;
      case 'founding-writers': window.location.hash = '/founding-writers'; break;
      case 'admin-founding-writers': window.location.hash = '/admin/founding-writers'; break;
      case 'admin-console': window.location.hash = '/admin'; break;
      case 'hook-feed': window.location.hash = '/hooks'; break;
      case 'reading-growth':
        if (!target.eventId && !target.returnToChallenges) { window.location.hash = '/events'; break; }
        navigatePath('/events', false, () => {
          updateHistoryState({ wordWeftEventSignIn: target.eventId, wordWeftChallengeSignIn: target.returnToChallenges });
        });
        break;
      default: window.location.hash = '/'; break;
    }
  };

  const feedback = useFeedbackTriggers(isAuthenticated && !showWelcomeJourney && !isQuietJourney(page.name));

  // API calls can discover an expired/rejected token after the initial load.
  // Clear every in-memory auth signal together so the UI never looks signed in
  // while the backend is serving anonymous reader access.
  useEffect(() => {
    const handleInvalidSession = () => {
      sessionEpoch.current++;
      sessionAuthenticated.current = false;
      setIsAuthenticated(false);
      setCurrentUser(null);
    };

    window.addEventListener(api.AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
    return () => window.removeEventListener(api.AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
  }, []);

  // Check for existing session on initial load
  useEffect(() => {
    const checkSession = async () => {
      const epoch = sessionEpoch.current;
      try {
        const user = await api.getMe();
        if (user && epoch === sessionEpoch.current) {
          sessionAuthenticated.current = true;
          setIsAuthenticated(true);
          setCurrentUser(user);
        }
      } catch (error) {
        console.error('Unable to verify the existing session:', error);
      } finally {
        setIsInitialAuthCheckDone(true);
      }
    };
    void checkSession();
  }, []);

  const handleLogin = (user: User, options?: { newAccount?: boolean }) => {
    sessionEpoch.current++;
    sessionAuthenticated.current = true;
    setIsAuthenticated(true);
    setCurrentUser(user);
    // Honor legacy completion for returning readers, not for a genuinely
    // new account registered in a browser another person already used.
    const hasCompletedJourney = Boolean(readOptionalValue(welcomeCompletedKey(user.id))
      || (!options?.newAccount && readOptionalValue('ww_welcomeJourneyCompleted')));

    // Track login event
    analytics.trackEvent('auth', 'login_success', user.name, undefined, {
      userId: user.id,
      method: 'session',
    });

    const entry = readHistoryState();
    const isGuardedAuthEntry = window.location.pathname === '/auth' && !window.location.search && !window.location.hash;
    const guarded = isGuardedAuthEntry ? entry.wordWeftProtectedSignIn ?? protectedSignIn.current : null;
    protectedSignIn.current = null;
    const guardedDestination = isGuardedAuthEntry && typeof entry.wordWeftEntryId === 'string' && guarded?.entryId === entry.wordWeftEntryId
      ? signInDestinationFromHistory(guarded.destination) : null;
    if (isGuardedAuthEntry && entry.wordWeftProtectedSignIn) {
      updateHistoryState({ wordWeftProtectedSignIn: undefined });
      flushHistoryState();
    }
    const destination = guardedDestination ?? intendedPage;

    const authChapterPath = page.name === 'auth' ? readerChapterForAuth() : null;
    if (authChapterPath) {
      const saved = readReaderAuthIntent();
      const readerIntent = saved?.returnPath === authChapterPath ? markReaderAuthComplete() : null;
      if (readerIntent) {
        analytics.trackEvent('reader_gate', 'reader_gate_auth_completed', undefined, undefined, {
          bookId: readerIntent.bookId,
          chapterId: readerIntent.chapterId,
          chapterIndex: readerIntent.chapterIndex,
          accessState: 'FULL',
          authChoice: readerIntent.authView,
        });
      } else {
        clearReaderAuthIntent();
      }
      if (!hasCompletedJourney) {
        writeOptionalValue(welcomePendingKey(user.id), 'true');
      }
      setIntendedPage(null);
      const passage = new URLSearchParams(window.location.search).get('returnParagraph');
      const passageQuery = !readerIntent && passage && /^\d+$/.test(passage) && Number.isSafeInteger(Number(passage))
        ? `?paragraph=${Number(passage)}` : '';
      navigatePath(authChapterPath + passageQuery, true);
      return;
    }
    // A sign-in elsewhere must not resume a chapter from an abandoned gate.
    clearReaderAuthIntent();

    // Check if user should see the Welcome Journey
    if (!hasCompletedJourney) {
      setShowWelcomeJourney(true);
      // Keep the intended route until onboarding completes or is skipped.
      setIntendedPage(destination);
      window.location.hash = '/';
      return;
    }

    const targetPage = destination || { name: 'home' };

    navigateTo(targetPage.name === 'auth' ? { name: 'home' } : targetPage);

    setIntendedPage(null);
  };

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setLogoutError('');
    setIsLoggingOut(true);
    try {
      // Analytics must never hold the account open if it is slow or unavailable.
      analytics.trackEvent('auth', 'logout');
      await Promise.race([
        analytics.flush(),
        new Promise<void>(resolve => window.setTimeout(resolve, 1_200)),
      ]);
    } catch {
      // Sign out without waiting for analytics.
    }
    try {
      await api.logout();
      sessionEpoch.current++;
      sessionAuthenticated.current = false;
      setIsAuthenticated(false);
      setCurrentUser(null);
      setShowWelcomeJourney(false);
      window.location.hash = '/';
    } catch {
      setLogoutError('Sign-out didn’t finish. Try again.');
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleUpdateProfile = async (updatedData: Partial<User>) => {
    if (currentUser) {
      const updatedUser = await api.updateUserProfile(currentUser.id, updatedData);
      handleAccountUpdate(updatedUser);
    }
  };

  const handleChangePassword = async (oldPassword_unused: string, newPassword_unused: string) => {
    if (!currentUser) throw new Error("Not logged in");
    const updatedUser = await api.changePassword(currentUser.id, oldPassword_unused, newPassword_unused);
    if (updatedUser) handleAccountUpdate(updatedUser);
  };


  // Centralized routing logic
  useEffect(() => {
    if (!isInitialAuthCheckDone) return; // Wait until initial auth check is complete

    // Returns the effective route string from hash or pathname.
    // Hash navigation takes priority (existing behaviour).
    // Falls back to pathname so pre-rendered clean URLs (e.g. /features)
    // resolve to the correct page without breaking any existing links.
    const getEffectiveHash = (): string => {
      const h = window.location.hash;
      if (h.startsWith('#/')) return h.slice(2);
      // Clean URL support: /features -> 'features', / -> ''
      return (window.location.pathname + window.location.search).replace(/^\//, '');
    };

    const handleHashChange = (event?: Event) => {
      if (restoreLockedNavigation(event instanceof PopStateEvent && event.isTrusted)) return;
      const hash = getEffectiveHash();
      const publicRoute = parseRoute('/' + hash);
      const cleanPath = window.location.pathname;
      let targetPage: Page;

      if (hash.startsWith('admin/founding-writers')) {
        targetPage = { name: 'admin-founding-writers' };
      } else if (hash === 'admin' || hash.startsWith('admin?') || hash.startsWith('admin/overview')) {
        targetPage = { name: 'admin-console' };
      } else if (hash.startsWith('founding-writers')) {
        targetPage = { name: 'founding-writers' };
      } else if (landingPages[cleanPath]) {
        targetPage = { name: 'discovery-landing', path: cleanPath };
      } else if (publicRoute.kind === 'chapter') {
        targetPage = { name: 'reader', bookId: publicRoute.id, chapterId: publicRoute.chapterId, chapterIndex: -1 };
      } else if (publicRoute.kind === 'catalog' && (publicRoute.filter || publicRoute.page > 1 || publicRoute.page === 0)) {
        targetPage = { name: 'public-catalog', path: '/' + hash };
      } else if (publicRoute.kind === 'author' && publicRoute.page === 0) {
        targetPage = { name: 'not-found', authorFirstPage: authorPath(publicRoute.id) };
      } else if (publicRoute.kind === 'missing' || publicRoute.page === 0) {
        targetPage = { name: 'not-found' };
      } else if (hash.startsWith('community/post/')) {
        const postId = readCommunityPostPathId('/' + hash.split('?')[0]);
        targetPage = postId ? { name: 'community-post', postId } : { name: 'community' };
      } else if (hash.startsWith('community')) {
        const route = hash.split('?')[0].split('/');
        let circleSlug = route[1] === 'circle' ? route[2] : undefined;
        try { if (circleSlug) circleSlug = decodeURIComponent(circleSlug); } catch { circleSlug = undefined; }
        targetPage = { name: 'community', circleSlug, query: hash.split('?')[1] || undefined };
      } else if (hash.startsWith('book/')) {
        const bookId = publicRoute.id;
        targetPage = bookId ? { name: 'book-details', bookId } : { name: 'home' };
      } else if (hash.startsWith('author/')) {
        const authorId = publicRoute.id;
        targetPage = authorId ? { name: 'author', authorId } : { name: 'home' };
      } else if (publicRoute.kind === 'legacy-chapter') {
        targetPage = { name: 'reader', bookId: publicRoute.id, chapterIndex: publicRoute.index };
      } else if (hash.startsWith('write/book/create')) {
        targetPage = { name: 'writer-create-book' };
      } else if (hash.startsWith('write/book/')) {
        const parts = hash.split('?')[0].split('/');
        const writerAddress = (value: string) => {
          try { return decodeURIComponent(value); } catch { return value; }
        };
        const bookId = writerAddress(parts[2]);
        if (parts[3] === 'manage') {
          targetPage = { name: 'writer-manage-book', bookId };
        } else if (parts[3] === 'chapter' && parts[5] === 'edit') {
          const chapterId = writerAddress(parts[4]);
          targetPage = { name: 'writer-edit-chapter', bookId, chapterId: chapterId === 'new' ? 'new' : chapterId };
        } else {
          targetPage = { name: 'writer-dashboard' };
        }
      } else if (hash.startsWith('write/analytics')) {
        targetPage = { name: 'writer-analytics' };
      } else if (hash.startsWith('write/settings')) {
        // Preserve old bookmarks without sending writers to a dead-end placeholder.
        window.location.hash = '/edit-profile';
        return;
      } else if (hash.startsWith('write')) {
        targetPage = { name: 'writer-dashboard' };
      } else if (hash.startsWith('category')) {
        targetPage = { name: 'category', genre: null };
      } else if (hash.startsWith('hooks')) {
        targetPage = { name: 'hook-feed' };
      } else if (hash.startsWith('events') || hash.startsWith('challenges')) {
        targetPage = { name: 'reading-growth' };
      } else if (hash.startsWith('library')) {
        targetPage = { name: 'library' };
      } else if (hash.startsWith('profile')) {
        targetPage = { name: 'profile' };
      } else if (hash.startsWith('edit-profile')) {
        targetPage = { name: 'edit-profile' };
      } else if (hash.startsWith('auth')) {
        targetPage = { name: 'auth' };
      } else if (hash.startsWith('privacy')) {
        targetPage = { name: 'privacy' };
      } else if (hash.startsWith('safety')) {
        targetPage = { name: 'safety' };
      } else if (hash.startsWith('contact')) {
        targetPage = { name: 'contact' };
      } else if (hash.startsWith('feedback')) {
        targetPage = { name: 'feedback' };
      } else if (hash.startsWith('notifications')) {
        targetPage = { name: 'notifications' };
      } else if (hash.startsWith('genre/')) {
        const genreName = decodeURIComponent(hash.split('/').slice(1).join('/'));
        targetPage = genreName ? { name: 'genre-page', genre: genreName } : { name: 'home' };
      } else if (hash.startsWith('search')) {
        const searchStart = hash.indexOf('?');
        const searchParams = new URLSearchParams(searchStart < 0 ? '' : hash.slice(searchStart + 1));
        targetPage = { name: 'search', query: searchParams.get('q') || '' };
      } else if (hash.startsWith('reset-password')) {
        const searchParams = new URLSearchParams(hash.split('?')[1] || '');
        const token = searchParams.get('token') || '';
        targetPage = { name: 'reset-password', token };
      } else if (hash.startsWith('terms')) {
        targetPage = { name: 'terms' };
      } else if (hash.startsWith('features')) {
        targetPage = { name: 'features' };
      } else if (hash.startsWith('about')) {
        targetPage = { name: 'about' };
      } else if (hash.startsWith('home')) {
        targetPage = { name: 'home' };
      } else {
        targetPage = { name: 'home' };
      }

      if (protectedRoutes.includes(targetPage.name) && !sessionAuthenticated.current) {
        openScopedSignIn(targetPage, true);
        return; // Stop processing to avoid rendering the protected page
      }

      if (targetPage.name === 'auth') {
        const chapterPath = readerChapterForAuth();
        const saved = chapterPath ? readReaderAuthIntent() : null;
        setAuthInitialView(saved && saved.returnPath === chapterPath ? saved.authView : 'login');
      }

      if (
        sessionAuthenticated.current
        && currentUser
        && targetPage.name !== 'reader'
        && targetPage.name !== 'auth'
        && (readOptionalValue(welcomePendingKey(currentUser.id)) === 'true'
          || readOptionalValue('ww_welcomeJourneyPending') === 'true')
      ) {
        removeOptionalValue(welcomePendingKey(currentUser.id));
        removeOptionalValue('ww_welcomeJourneyPending');
        if (!readOptionalValue(welcomeCompletedKey(currentUser.id))) {
          setIntendedPage(targetPage);
          setShowWelcomeJourney(true);
        }
      }

      setPage(targetPage);
      setRouteSurfaceKey(window.location.pathname + window.location.search);
      updateRouteMetadata();
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('popstate', handleHashChange);
    window.addEventListener('wordweft:navigate', handleHashChange);
    handleHashChange(); // Initial check for the current hash or pathname

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('popstate', handleHashChange);
      window.removeEventListener('wordweft:navigate', handleHashChange);
    };
  }, [isAuthenticated, isInitialAuthCheckDone, currentUser?.id, openScopedSignIn]);


  const renderPage = () => {
    if (!isInitialAuthCheckDone) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-background dark:bg-dark-background">
          <div className="flex flex-col items-center">
            <div className="font-sans text-3xl font-bold tracking-tight text-text-rich dark:text-dark-text-rich mb-6">
              Word<span className="text-accent">Weft</span>
            </div>
            <div className="flex gap-1.5">
              <div className="w-2 h-2 rounded-full bg-accent/60" style={{ animation: 'pulse 1.4s ease-in-out infinite' }}></div>
              <div className="w-2 h-2 rounded-full bg-accent/60" style={{ animation: 'pulse 1.4s ease-in-out 0.2s infinite' }}></div>
              <div className="w-2 h-2 rounded-full bg-accent/60" style={{ animation: 'pulse 1.4s ease-in-out 0.4s infinite' }}></div>
            </div>
          </div>
        </div>
      );
    }

    if (!currentUser && (page.name.startsWith('writer-') || page.name === 'profile' || page.name === 'library' || page.name === 'edit-profile')) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-background dark:bg-dark-background">
          <div className="max-w-md w-full text-center">
            <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-accent/10 dark:bg-accent/20 flex items-center justify-center">
              <svg className="w-8 h-8 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
              </svg>
            </div>
            <h2 className="font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-3">Sign in to continue</h2>
            <p className="text-text-body dark:text-dark-text-body mb-8 leading-relaxed">
              This page requires authentication. Sign in to access your personalized WordWeft experience.
            </p>
            <button
              onClick={() => { window.location.hash = '/auth'; }}
              className="inline-flex items-center gap-2 bg-primary text-white font-sans font-semibold px-8 py-3 rounded-xl hover:bg-accent transition-colors shadow-sm"
            >
              Sign In
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" />
              </svg>
            </button>
          </div>
        </div>
      );
    }

    switch (page.name) {
      case 'discovery-landing': return <DiscoveryLandingPage path={page.path} />;
      case 'public-catalog': return <PublicCatalogPage path={page.path} />;
      case 'not-found': return <NotFoundPage authorFirstPage={page.authorFirstPage} />;
      case 'home':
        return <HomePage viewerId={currentUser?.id ?? null} />;
      case 'category':
        return <CategoryPage genre={page.genre} favoriteGenres={currentUser?.favoriteGenres} />;
      case 'book-details':
        return <BookDetailsPage bookId={page.bookId} currentUser={currentUser} onUserUpdate={handleAccountUpdate} onSignInWithStoryReturn={tab => openScopedSignIn({ ...page, tab })} onSignInToReview={() => openScopedSignIn({ ...page, tab: 'reviews' })} />;
      case 'reader':
        return <ReaderPage bookId={page.bookId} chapterIndex={page.chapterIndex} chapterId={page.chapterId} currentUser={currentUser} onUserUpdate={handleAccountUpdate} onFollowingChange={handleFollowingChange} />;
      case 'writer-dashboard':
        return <WriterDashboardPage currentUser={currentUser!} onUserUpdate={handleAccountUpdate} />;
      case 'writer-create-book':
        return <CreateBookPage currentUser={currentUser!} onUserUpdate={handleAccountUpdate} />;
      case 'writer-manage-book':
        return <ManageChaptersPage currentUser={currentUser!} bookId={page.bookId} onUserUpdate={handleAccountUpdate} />;
      case 'writer-edit-chapter':
        return <ChapterEditorPage key={`${page.bookId}:${page.chapterId}`} currentUser={currentUser!} bookId={page.bookId} chapterId={page.chapterId} onUserUpdate={handleAccountUpdate} />;
      case 'writer-analytics':
        return <WriterAnalyticsPage key={currentUser?.id ?? 'guest'} ownedBooks={currentUser?.writtenBooks} />;
      case 'writer-settings':
        return <EditProfilePage user={currentUser!} onUpdateProfile={handleUpdateProfile} onChangePassword={handleChangePassword} onConfirmedReadingVisibility={handleConfirmedReadingVisibility} />;
      case 'hook-feed':
        return <HookFeedPage currentUser={currentUser} onUserUpdate={handleAccountUpdate} onSignIn={() => { setIntendedPage(page); window.location.hash = '/auth'; }} />;
      case 'reading-growth':
        return <ReadingGrowthPage currentUser={currentUser} onSignIn={() => openScopedSignIn({ name: 'reading-growth', returnToChallenges: true })}
          onSignInToEvent={eventId => openScopedSignIn({ name: 'reading-growth', eventId })} />;
      case 'profile':
        return <ProfilePage user={currentUser!} onOwnUnfollow={targetId => handleFollowingChange(targetId, false, true)} />;
      case 'library':
        return <LibraryPage user={currentUser!} onUserUpdate={handleAccountUpdate} />;
      case 'edit-profile':
        return <EditProfilePage user={currentUser!} onUpdateProfile={handleUpdateProfile} onChangePassword={handleChangePassword} onConfirmedReadingVisibility={handleConfirmedReadingVisibility} />;
      case 'auth':
        return <AuthPage onLogin={handleLogin} initialView={authInitialView} />;
      case 'terms':
        return <TermsPage />;
      case 'privacy':
        return <PrivacyPage />;
      case 'safety':
        return <SafetyRulesPage />;
      case 'contact':
        return <ContactPage currentUser={currentUser} onSignIn={() => openScopedSignIn({ name: 'contact', returnToHelpNote: true })} />;
      case 'feedback':
        return <FeedbackPage draftOwner={currentUser?.id ?? null} />;
      case 'author':
        return <AuthorPage authorId={page.authorId} currentUser={currentUser} onFollowingChange={handleFollowingChange} onSignIn={() => {
          const entry = readHistoryState().wordWeftAuthor;
          const tab = entry?.authorId === page.authorId && (entry.tab === 'published' || entry.tab === 'about' || entry.tab === 'posts') ? entry.tab : undefined;
          const currentRoute = parseRoute(window.location.pathname + window.location.search);
          const pageNumber = currentRoute.kind === 'author' && currentRoute.id === page.authorId ? currentRoute.page || 1 : 1;
          openScopedSignIn({ ...page, returnContext: { tab, pageNumber } });
        }} />;
      case 'community':
        return <CommunityPage currentUser={currentUser} circleSlug={page.circleSlug} query={page.query} onSignIn={destination => { setIntendedPage(destination ?? page); window.location.hash = '/auth'; }} />;
      case 'community-post':
        return <CommunityPostPage postId={page.postId} currentUser={currentUser} onSignIn={destination => {
          const prefix = '#comment-';
          const { pathname, hash: currentHash } = window.location;
          const hash = destination?.name === 'community-post' && destination.postId === page.postId && destination.commentFragment
            ? destination.commentFragment : currentHash;
          let commentFragment: string | undefined;
          if (readCommunityPostPathId(pathname) === page.postId) {
            if (hash === '#community-conversation') commentFragment = hash;
            else if (hash.startsWith(prefix)) {
              try {
                const id = decodeURIComponent(hash.slice(prefix.length));
                if (id.trim()) commentFragment = prefix + encodeURIComponent(id);
              } catch { /* Ignore a malformed comment fragment. */ }
            }
          }
          setIntendedPage({ ...page, commentFragment });
          window.location.hash = '/auth';
        }} />;
      case 'notifications':
        return <NotificationsPage
          currentUser={currentUser}
          onPreferencesChange={preferences => setCurrentUser(user => accountUpdateEpoch === sessionEpoch.current && user?.id === currentUser?.id && user ? { ...user, notificationPreferences: preferences } : user)}
          navigateTo={navigateTo}
          onLogout={handleLogout}
          notifications={notif.notifications}
          onMarkRead={notif.markAsRead}
          onMarkAllRead={notif.markAllAsRead}
          unreadCount={notif.unreadCount}
          unreadCountStatus={notif.unreadCountStatus}
          isMarkingAllRead={notif.isMarkingAllRead}
          hasMore={notif.hasMore}
          loadMoreError={notif.loadMoreError}
          listIncomplete={notif.listIncomplete}
          olderNotice={notif.olderNotice}
          olderAddedIds={notif.olderAddedIds}
          onLoadMore={notif.loadMore}
          isLoading={notif.isLoading}
          error={notif.error}
          failedReadNoticeId={notif.failedReadNoticeId}
          onRetry={notif.refresh}
        />;
      case 'genre-page':
        return <GenrePage genre={page.genre} />;
      case 'search':
        return <SearchResultsPage searchQuery={page.query} viewerId={currentUser?.id ?? null} />;
      case 'features':
        return <FeaturesPage />;
      case 'about':
        return <AboutPage />;
      case 'founding-writers':
        return <FoundingWritersPage key={currentUser?.id || 'guest'} currentUser={currentUser} />;
      case 'admin-founding-writers':
        return <FoundingWriterAdminPage isAdmin={currentUser?.roles?.includes('ROLE_ADMIN') === true} />;
      case 'admin-console': {
        const isAdmin = currentUser?.roles?.includes('ROLE_ADMIN') === true;
        return <AdminConsolePage key={isAdmin ? currentUser?.id : 'no-admin'} isAdmin={isAdmin} />;
      }
      case 'reset-password':
        return <ResetPasswordPage token={page.token} />;
      default:
        return <HomePage viewerId={currentUser?.id ?? null} />;
    }
  };

  const isWriterPage = page.name.startsWith('writer-');
  const showNavbar = page.name !== 'reader' && page.name !== 'auth' && page.name !== 'reset-password' && page.name !== 'writer-edit-chapter' && page.name !== 'admin-console';

  const feedbackCtx = {
    triggerFeedback: feedback.triggerFeedback,
    startReadingTimer: feedback.startReadingTimer,
    checkReadingDuration: feedback.checkReadingDuration,
  };

  return (
    <AnalyticsProvider>
    <FeedbackContext.Provider value={feedbackCtx}>
      <a className="v2-skip-link" href="#main-content" onClick={event => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const activeDialog = Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]'))
          .some(dialog => dialog.getClientRects().length > 0 && !dialog.closest('[inert], [aria-hidden="true"]'));
        if (activeDialog) { event.preventDefault(); return; }
        const main = document.getElementById('main-content');
        const heading = page.name === 'reader' ? main?.querySelector<HTMLElement>('[data-reader-skip-target]') : null;
        const target = heading ?? main;
        if (!target) return;
        // This is a way to move focus on the current page, not a new history entry.
        event.preventDefault();
        if (heading) heading.dataset.keyboardEntry = 'true';
        target.scrollIntoView({ behavior: 'instant', block: heading ? 'center' : 'start' });
        target.focus({ preventScroll: true });
      }}>Skip to content</a>
      <div className={`ww-app ww-route-${page.name} min-h-screen bg-background dark:bg-dark-background text-text-body dark:text-dark-text-body selection:bg-accent/20`}>
        {showNavbar && <Navbar isAuthenticated={isAuthenticated} onLogout={handleLogout} isLoggingOut={isLoggingOut} logoutError={logoutError}
          notificationBell={
            isAuthenticated ? (
              <NotificationBell
                unreadCount={notif.unreadCount}
                unreadCountStatus={notif.unreadCountStatus}
                notifications={notif.notifications}
                listIncomplete={notif.listIncomplete}
                olderNotice={notif.olderNotice}
                onMarkRead={notif.markAsRead}
                onMarkAllRead={notif.markAllAsRead}
                isMarkingAllRead={notif.isMarkingAllRead}
                onNavigate={navigateTo}
                hasMore={notif.hasMore}
                onLoadMore={notif.loadMore}
                isLoading={notif.isLoading}
                error={notif.loadMoreError ? 'Earlier notifications could not be loaded.' : notif.error}
                olderLoadError={notif.loadMoreError}
                failedReadNoticeId={notif.failedReadNoticeId}
                onRetry={notif.loadMoreError ? notif.loadMore : notif.refresh}
              />
            ) : undefined
          }
          onForYouClick={() => {
            if (window.location.pathname === '/hooks') {
              requestAnimationFrame(() => window.dispatchEvent(new Event('wordweft:tune-hook-feed')));
            } else {
              navigatePath('/hooks', false, () => {
                updateHistoryState({ wordWeftTuneHookFeed: true });
                flushHistoryState();
              });
            }
          }}
          unreadCount={notif.unreadCount}
          currentUser={currentUser}
        />}

        {isWriterPage ? (
          <WriterLayout currentUser={currentUser ?? undefined}>
            <PageErrorBoundary key={`${routeSurfaceKey}:${currentUser?.id || 'guest'}`} route={routeSurfaceKey}><RouteSurface key={routeSurfaceKey}><Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense></RouteSurface></PageErrorBoundary>
          </WriterLayout>
        ) : (
          <main id="main-content" aria-labelledby={page.name === 'not-found' ? 'ww-unavailable-title' : page.name === 'discovery-landing' ? 'ww-discovery-heading' : undefined} tabIndex={-1} onFocusCapture={showNavbar ? revealFocusFromNavigation : undefined} className={`ww-app-main ww-page-${page.name} ${showNavbar ? 'ww-app-main-with-nav pb-24 xl:pb-0' : ''}`}>
            <PageErrorBoundary key={`${routeSurfaceKey}:${currentUser?.id || 'guest'}`} route={routeSurfaceKey}><RouteSurface key={routeSurfaceKey} reader={page.name === 'reader'}><Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense></RouteSurface></PageErrorBoundary>
          </main>
        )}

        {/* Contextual Feedback System */}
        <FeedbackToast
          config={feedback.toastConfig}
          onRespond={feedback.handleToastRespond}
          onDismiss={feedback.handleToastDismiss}
        />
        <FeedbackModal
          config={feedback.modalConfig}
          onSubmit={feedback.handleModalSubmit}
          onDismiss={feedback.handleModalDismiss}
          onOpenFullForm={feedback.openFullFeedback}
        />
        <FeedbackBanner
          visible={feedback.showBanner}
          onDismiss={feedback.handleBannerDismiss}
        />
        <NotificationToast
          notification={notif.toastNotification}
          onDismiss={notif.dismissToast}
          onNavigate={navigateTo}
        />
        {isAuthenticated && page.name === 'writer-dashboard' && !showWelcomeJourney && <OptionalSurfaceBoundary key={currentUser?.id}><WhatsNewPopup /></OptionalSurfaceBoundary>}

        {/* Welcome Journey - Full-screen onboarding for new users */}
        {showWelcomeJourney && currentUser && (
          <WelcomeJourney
            key={currentUser.id}
            userName={currentUser.name}
            completionKey={welcomeCompletedKey(currentUser.id)}
            onComplete={(role, keyboard) => {
              if (keyboard) welcomeFocusReturn.current = welcomeLocation();
              setShowWelcomeJourney(false);
              if (role) {
                writeOptionalValue('ww_userRole', role);
                if (currentUser) writeOptionalValue(`ww_userRole:${currentUser.id}`, role);
              }
              const destination = intendedPage;
              const communityReturn = communityReturnLink(intendedPage);
              setIntendedPage(null);
              // Preserve a public acquisition destination through first-time onboarding.
              if (destination?.name === 'community-post' && destination.commentFragment) {
                navigateTo(destination);
              } else if (communityReturn) {
                window.location.hash = communityReturn;
              } else if (destination && !['home', 'auth'].includes(destination.name)) {
                navigateTo(destination);
              } else if (role === 'writer') {
                window.location.hash = '/write';
              } else {
                window.location.hash = '/';
              }
            }}
          />
        )}


      </div>
      <Analytics />
      <SpeedInsights />
    </FeedbackContext.Provider>
    </AnalyticsProvider>
  );
};

export default App;
