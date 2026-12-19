import React, { useState, useEffect, useRef } from 'react';
import { LayoutDashboard, NotebookPen, MessageCircle, ChartNoAxesCombined, Users, Settings, CircleHelp, Menu, ArrowLeft, X } from 'lucide-react';
import type { User } from '../types';
import '../styles/writer-v2.css';
import { useDialog } from '../hooks/useDialog';
import { ResilientImage } from './ResilientImage';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';

interface WriterLayoutProps {
  children: React.ReactNode;
  currentUser?: User;
}

const writingHelpPath = '/writing-tools';
const currentRoute = () => window.location.pathname + window.location.search;
const mobileStudioViewport = '(max-width: 760px)'; // Keep in sync with the Studio navigation breakpoint in writer-v2.css.

export const WriterLayout: React.FC<WriterLayoutProps> = ({ children, currentUser }) => {
  const [route, setRoute] = useState(currentRoute);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBackdropPress = useRef(false);
  const moreDialogRef = useDialog(moreOpen, () => setMoreOpen(false));
  const desktopSidebar = useRef<HTMLElement>(null);
  const mobileNav = useRef<HTMLElement>(null);

  useEffect(() => {
    const mobile = window.matchMedia(mobileStudioViewport);
    let lastDesktopLink: HTMLAnchorElement | null = null;
    let lastMobileControl: HTMLElement | null = null;
    const remember = (event: Event) => {
      const target = event.target;
      const link = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
      const dockItem = target instanceof Element ? target.closest<HTMLElement>('a[href],button') : null;
      lastDesktopLink = link && desktopSidebar.current?.contains(link) ? link : null;
      lastMobileControl = dockItem && mobileNav.current?.contains(dockItem) ? dockItem : null;
    };
    const focusEquivalent = () => {
      const activeElement = document.activeElement;
      const destination = mobile.matches ? mobileNav.current : desktopSidebar.current;
      const previous = mobile.matches ? lastDesktopLink : lastMobileControl;
      const oldNav = mobile.matches ? desktopSidebar.current : mobileNav.current;
      if (!previous?.isConnected || (activeElement !== document.body && !oldNav?.contains(activeElement))) return;
      const previousHref = previous.getAttribute('href');
      const sameDestination = previousHref
        ? Array.from(destination?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []).find(link => link.getAttribute('href') === previousHref)
        : undefined;
      const nextControl = sameDestination ?? destination?.querySelector<HTMLElement>(mobile.matches ? 'button' : '[aria-current="page"]');
      if (!nextControl?.getClientRects().length) return;
      nextControl.focus({ preventScroll: true });
      const bounds = nextControl.getBoundingClientRect();
      if (bounds.top < 76 || bounds.bottom > window.innerHeight - 12) {
        nextControl.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    };
    document.addEventListener('focusin', remember);
    document.addEventListener('pointerdown', remember);
    mobile.addEventListener('change', focusEquivalent);
    return () => {
      document.removeEventListener('focusin', remember);
      document.removeEventListener('pointerdown', remember);
      mobile.removeEventListener('change', focusEquivalent);
    };
  }, []);


  useEffect(() => {
    if (!moreOpen) return;
    const mobile = window.matchMedia(mobileStudioViewport);
    const syncViewport = () => {
      if (mobile.matches) return;
      setMoreOpen(false);
      const focused = document.activeElement;
      if (focused && moreDialogRef.current?.contains(focused)) {
        const href = focused.closest('a[href]')?.getAttribute('href');
        const sidebar = desktopSidebar.current;
        const matching = href
          ? Array.from(sidebar?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
            .find(link => link.getAttribute('href') === href)
          : undefined;
        const target = matching ?? sidebar?.querySelector<HTMLElement>('[aria-current="page"]');
        target?.focus({ preventScroll: true });
        const bounds = target?.getBoundingClientRect();
        if (bounds && (bounds.top < 76 || bounds.bottom > window.innerHeight - 12)) {
          target?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      }
    };
    syncViewport();
    mobile.addEventListener('change', syncViewport);
    return () => mobile.removeEventListener('change', syncViewport);
  }, [moreOpen, moreDialogRef]);

  useEffect(() => {
    const syncRoute = () => { setRoute(currentRoute()); setMoreOpen(false); };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('wordweft:navigate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('wordweft:navigate', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (!isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftStudioMoreReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.path !== route) return;
    const frame = requestAnimationFrame(() => {
      const mobile = window.matchMedia(mobileStudioViewport).matches;
      // A link opened from the phone menu can have a visible sidebar
      // equivalent by the time the writer uses browser Back.
      const matchingLink = !mobile && typeof saved.destinationHref === 'string'
        ? Array.from(desktopSidebar.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
          .find(link => link.getAttribute('href') === saved.destinationHref)
        : null;
      const button = mobile ? mobileNav.current?.querySelector<HTMLButtonElement>('button')
        : matchingLink ?? desktopSidebar.current?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!button?.getClientRects().length || route !== currentRoute()) return;
      updateHistoryState({ wordWeftStudioMoreReturn: null });
      const activeElement = document.activeElement;
      if (activeElement !== document.body && !activeElement?.matches('.ww-writer-main h1[tabindex="-1"]')) return;
      button.focus({ preventScroll: true });
      const bounds = button.getBoundingClientRect();
      if (bounds.top < 76 || bounds.bottom > window.innerHeight - 12) {
        button.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [route]);

  const isEditor = /\/write\/book\/[^/]+\/chapter\/[^/]+\/edit/.test(route);
  if (isEditor) return <main id="main-content" tabIndex={-1} className="ww-writer-v2 ww-writer-editor-layout">{children}</main>;

  const routeParams = new URLSearchParams(route.split('?')[1] || '');
  const view = routeParams.get('view');
  const bookId = route.match(/\/write\/book\/([^/]+)\/manage/)?.[1];
  const analyticsBookId = route.startsWith('/write/analytics') ? routeParams.get('book') : null;
  const guideBooks = currentUser?.writtenBooks?.filter(book => typeof book?.id === 'string' && !!book.id.trim()) ?? [];
  const ownedAnalyticsBook = guideBooks.find(book => book.id === analyticsBookId);
  const preferredGuideBook = ownedAnalyticsBook ?? guideBooks[0];
  const guideBookId = bookId || (preferredGuideBook ? encodeURIComponent(preferredGuideBook.id) : undefined);
  const isGuide = Boolean(bookId) && ['characters', 'bible', 'scenes', 'notes'].includes(routeParams.get('tab') || '');
  const active = route.startsWith('/write/analytics') ? 'analytics' : view === 'comments' ? 'comments' : isGuide ? 'guide' : view === 'stories' || route.includes('/book/') ? 'stories' : 'overview';
  const destinations = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, path: '/write' },
    { id: 'stories', label: 'My stories', icon: NotebookPen, path: '/write?view=stories' },
    { id: 'comments', label: 'Reader comments', icon: MessageCircle, path: '/write?view=comments' },
    { id: 'analytics', label: 'Statistics', icon: ChartNoAxesCombined, path: '/write/analytics' },
    { id: 'guide', label: guideBookId ? 'Story guide' : 'Story guide examples', icon: Users, path: guideBookId ? `/write/book/${guideBookId}/manage?tab=characters` : '/world-building-tools' },
  ];
  const activeOverflow = destinations.slice(3).find(item => item.id === active);
  const currentMarker = <span className="ww-studio-current-marker" aria-hidden="true">✓</span>;

  return (
    <div className="ww-writer-v2 ww-writer-shell">
      <aside ref={desktopSidebar} className="ww-studio-sidebar" aria-label="Writer studio navigation">
        <div className="ww-studio-identity">
          <ResilientImage src={currentUser?.avatarUrl} alt="" fallbackLabel={currentUser?.name || 'Writer'} className="ww-studio-avatar" />
          <div><strong>{currentUser?.name || 'Your studio'}</strong><small>Writer studio</small></div>
        </div>
        <span className="ww-studio-nav-label">Your writing</span>
        <nav>
          {destinations.map(item => <a key={item.id} href={item.path} className={`ww-studio-link ${active === item.id ? 'active' : ''}`} aria-current={active === item.id ? 'page' : undefined}><item.icon size={19} strokeWidth={1.6} /><span>{item.label}{active === item.id && currentMarker}</span></a>)}
        </nav>
        <span className="ww-studio-nav-label">Account</span>
        <nav>
          <a className="ww-studio-link" href="/edit-profile"><Settings size={19} strokeWidth={1.6} />Settings</a>
          <a className="ww-studio-link" href={writingHelpPath}><CircleHelp size={19} strokeWidth={1.6} />Writing help</a>
          <a className="ww-studio-link ww-studio-return" href="/"><ArrowLeft size={19} strokeWidth={1.6} />Back to reading</a>
        </nav>
        <div className="ww-studio-ownership"><strong>Your work stays yours.</strong><p>Private until you publish.<br />Always yours to keep.</p></div>
      </aside>
      <nav ref={mobileNav} className="ww-studio-mobile-nav" aria-label="Writer studio">
        {destinations.slice(0, 3).map(item => <a key={item.id} href={item.path} className={active === item.id ? 'active' : ''} aria-current={active === item.id ? 'page' : undefined}><item.icon size={20} strokeWidth={1.6} /><span>{item.id === 'stories' ? 'Stories' : item.id === 'comments' ? 'Comments' : item.label}{active === item.id && currentMarker}</span></a>)}
        <button type="button" className={activeOverflow ? "active" : undefined} aria-description={activeOverflow ? `Current section: ${activeOverflow.label}` : undefined} onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} aria-controls="ww-studio-more"><Menu size={20} strokeWidth={1.6} /><span>More{activeOverflow && currentMarker}</span></button>
      </nav>
      <main id="main-content" tabIndex={-1} className="ww-writer-main">{children}</main>
      {moreOpen && <div className="ww-studio-more-backdrop"
        onPointerDown={event => { moreBackdropPress.current = event.button === 0 && event.target === event.currentTarget; }}
        onPointerCancel={() => { moreBackdropPress.current = false; }}
        onClick={event => {
          // Releasing a drag outside the menu is not a deliberate backdrop click.
          const dismiss = moreBackdropPress.current && event.target === event.currentTarget;
          moreBackdropPress.current = false;
          if (dismiss) setMoreOpen(false);
        }}><div ref={moreDialogRef} tabIndex={-1} id="ww-studio-more" className="ww-studio-more" role="dialog" aria-modal="true" aria-label="More studio destinations"><header><strong>Your studio</strong><button aria-label="Close menu" onClick={() => setMoreOpen(false)}><X size={20} /></button></header><nav className="ww-studio-more-links" aria-label="More Studio links">{[...destinations.slice(3), { id: 'settings', label: 'Settings', icon: Settings, path: '/edit-profile' }, { id: 'help', label: 'Writing help', icon: CircleHelp, path: writingHelpPath }, { id: 'reading', label: 'Back to reading', icon: ArrowLeft, path: '/' }].map(item => <a className={`ww-studio-link${active === item.id ? ' active' : ''}`} aria-current={active === item.id ? 'page' : undefined} key={item.id} href={item.path} onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftStudioMoreReturn: entryId && event.detail === 0 && document.activeElement === event.currentTarget
          ? { entryId, path: currentRoute(), destinationHref: event.currentTarget.getAttribute('href') } : null });
        flushHistoryState();
        setMoreOpen(false);
      }}><item.icon size={20} /><span>{item.label}{active === item.id && currentMarker}</span></a>)}</nav></div></div>}
    </div>
  );
};
