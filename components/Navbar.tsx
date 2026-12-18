import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Search, PenLine, MessageCircle, Library, Menu, X, Sun, Moon, LogOut, UserRound, Settings, Sparkles, Compass, Trophy, Feather, Info, ShieldCheck, Heart, ExternalLink, Monitor, Check } from 'lucide-react';
import { SearchOverlay } from './SearchOverlay';
import { ResilientImage } from './ResilientImage';
import { WordWeftLogo } from './icons/WordWeftLogo';
import { useTheme } from '../contexts/ThemeContext';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import type { User } from '../types';

interface NavbarProps {
  isAuthenticated: boolean; onLogout: () => Promise<void> | void; isLoggingOut?: boolean; logoutError?: string;
  notificationBell?: React.ReactNode; onForYouClick?: () => void; unreadCount?: number; currentUser?: User | null;
}
const route = () => window.location.pathname;
export const Navbar: React.FC<NavbarProps> = ({ isAuthenticated, onLogout, isLoggingOut, logoutError, notificationBell, onForYouClick, currentUser }) => {
  const [path, setPath] = useState(route);
  const accountName = typeof currentUser?.name === 'string' ? decodeDisplayEntities(currentUser.name).trim() : '';
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuPresent = usePresence(menuOpen);
  const menuBackdropPress = useRef(false);
  const { theme, toggleTheme, themeSaveIssue, followsDevice, useDeviceAppearance, retryAppearanceSave } = useTheme();
  const menuRef = useDialog(menuOpen, () => setMenuOpen(false));
  const signOutButton = useRef<HTMLButtonElement>(null);
  const signOutWarning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const panel = menuRef.current;
    const warning = signOutWarning.current;
    const button = signOutButton.current;
    if (!menuOpen || !logoutError || !panel || !warning || !button || document.activeElement !== button) return;
    const offset = warning.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom + 4;
    if (offset > 0) panel.scrollBy({ top: offset, behavior: 'instant' });
  }, [logoutError, menuOpen, menuRef]);
  const appearanceButton = useRef<HTMLButtonElement>(null);
  const deviceAppearanceButton = useRef<HTMLButtonElement>(null);
  const appearanceWarning = useRef<HTMLParagraphElement>(null);
  const appearanceChangePending = useRef(false);
  useLayoutEffect(() => {
    if (!menuOpen) { appearanceChangePending.current = false; return; }
    if (!themeSaveIssue || !appearanceChangePending.current) return;
    const frame = requestAnimationFrame(() => {
      const panel = menuRef.current;
      const warning = appearanceWarning.current;
      const button = document.activeElement === deviceAppearanceButton.current ? deviceAppearanceButton.current : appearanceButton.current;
      if (!panel || !warning || !button) return;
      appearanceChangePending.current = false;
      const pane = panel.getBoundingClientRect();
      const heading = panel.querySelector('.v2-menu-heading');
      const top = heading && getComputedStyle(heading).position === 'sticky'
        ? Math.max(pane.top, heading.getBoundingClientRect().bottom) + 4 : pane.top + 4;
      const bottom = pane.bottom - 4;
      const message = warning.getBoundingClientRect();
      const control = button.getBoundingClientRect();
      if (top >= bottom) return;
      const first = message.bottom - control.top <= bottom - top ? control.top : message.top;
      const shift = first < top ? first - top : message.bottom > bottom ? message.bottom - bottom : 0;
      if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen, menuRef, theme, themeSaveIssue, followsDevice]);
  useEffect(() => {
    const update = () => { setPath(route()); setMenuOpen(false); setSearchOpen(false); };
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
        || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      // Search can replace our own account menu, but must not stack over another page dialog.
      const otherDialog = Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some(dialog =>
        !dialog.matches('.v2-account-menu, .search-overlay-backdrop') &&
        !dialog.closest('[inert], [aria-hidden="true"]') && dialog.getClientRects().length > 0);
      if (otherDialog) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && !active.closest('.search-overlay-backdrop')
        && (active.isContentEditable || active.matches('input,textarea,select'))) return;
      event.preventDefault();
      if (event.repeat) return;
      setMenuOpen(false);
      setSearchOpen(open => !open);
    };
    window.addEventListener('wordweft:navigate', update); window.addEventListener('popstate', update);
    window.addEventListener('hashchange', update); window.addEventListener('keydown', shortcut);
    return () => {
      window.removeEventListener('wordweft:navigate', update); window.removeEventListener('popstate', update);
      window.removeEventListener('hashchange', update); window.removeEventListener('keydown', shortcut);
    };
  }, []);
  const revealMenuFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const panel = event.currentTarget;
    const item = event.target;
    if (!item.closest('.v2-menu-group')) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== item || !panel.isConnected || panel.closest('[inert]')) return;
      const heading = panel.querySelector('.v2-menu-heading');
      if (!heading || getComputedStyle(heading).position !== 'sticky') return;
      const viewport = window.visualViewport;
      const safeTop = heading.getBoundingClientRect().bottom + 4;
      const safeBottom = Math.min(panel.getBoundingClientRect().bottom,
        (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight)) - 4;
      if (safeBottom <= safeTop) return;
      const bounds = item.getBoundingClientRect();
      if (bounds.top < safeTop || bounds.height > safeBottom - safeTop) {
        panel.scrollTop += bounds.top - safeTop;
      } else if (bounds.bottom > safeBottom) {
        panel.scrollTop += bounds.bottom - safeBottom;
      }
    });
  };
  const closeForCurrentDestination = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const currentDestination = window.location.pathname + window.location.search + window.location.hash;
    if (link?.getAttribute('href') === currentDestination) setMenuOpen(false);
  };
  const primary = [{ label: 'Read', href: '/category', icon: Compass, active: ['/', '/home', '/category', '/search', '/hooks', '/events'].includes(path) || path.startsWith('/genre') || path.startsWith('/tag/') || path.startsWith('/book') || path.startsWith('/author') },
    { label: 'Write', href: '/write', icon: PenLine, active: path.startsWith('/write') },
    { label: 'Community', href: '/community', icon: MessageCircle, active: path.startsWith('/community') }];
  const account = [{ label: 'Your profile', href: '/profile', icon: UserRound },
    { label: 'Account settings', href: '/edit-profile', icon: Settings },
    { label: 'Your library', href: '/library', icon: Library }];
  const more = [{ label: 'Hook feed', href: '/hooks', icon: Sparkles }, { label: 'Events & challenges', href: '/events', icon: Trophy },
    { label: 'Platform features', href: '/features', icon: BookOpen }, { label: 'Founding Writers', href: '/founding-writers', icon: Feather },
    { label: 'About WordWeft', href: '/about', icon: Info }, { label: 'Help & contact', href: '/contact', icon: MessageCircle }, { label: 'Support WordWeft', href: 'https://ko-fi.com/wordweftstudio', icon: Heart }];
  return <>
    <header className="v2-nav-wrap">
      <nav className="v2-nav" aria-label="Main navigation">
        <a className="v2-brand" href="/" aria-label="WordWeft home"><WordWeftLogo /><span>WordWeft</span></a>
        <div className="v2-nav-primary">{primary.map(item => <a key={item.label} href={item.href} className={item.active ? 'active' : ''} aria-current={item.active ? path === item.href ? 'page' : 'location' : undefined}>{item.label}</a>)}<a href="/about" className={path === '/about' ? 'active' : ''} aria-current={path === '/about' ? 'page' : undefined}>About</a></div>
        <div className="v2-nav-actions">
          {isAuthenticated && <a href="/library" title="Your library" className={`v2-library-link ${path === '/library' ? 'active' : ''}`} aria-current={path === '/library' ? 'page' : undefined}><Library size={18} />Your library</a>}
          <button className="v2-icon-button" onClick={() => setSearchOpen(true)} aria-label="Search WordWeft" title="Search (Ctrl / ⌘ K)"><Search size={20} /></button>
          {isAuthenticated && notificationBell}
          {!isAuthenticated && <a href="/auth" className="v2-signin inline-flex min-h-11 items-center">Sign in</a>}
          {!isAuthenticated && <a href="/category" className="v2-button v2-start">Start reading <ArrowRight size={17} /></a>}
          <button className={`v2-icon-button ${isAuthenticated ? 'v2-account-trigger' : ''}`} aria-label={isAuthenticated ? 'Open account and navigation' : 'More navigation'} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            {isAuthenticated ? <ResilientImage src={currentUser?.avatarUrl} alt="Your account" fallbackLabel={accountName || 'Reader'} className="v2-nav-avatar" /> : <Menu size={20} />}
          </button>
        </div>
      </nav>
    </header>
    <nav className="v2-bottom-nav" aria-label="Mobile navigation">
      {[primary[0], { label: 'Library', href: '/library', icon: Library, active: path === '/library' }, primary[2], primary[1]].map(item => <a key={item.label} href={item.href} aria-current={item.active ? path === item.href ? 'page' : 'location' : undefined} className={item.active ? 'active' : ''}><item.icon size={20} /><span>{item.label === 'Read' ? 'Explore' : item.label}</span></a>)}
    </nav>
    {menuPresent && <div className="v2-menu-scrim ww-presence" data-state={menuOpen ? 'open' : 'closed'} inert={!menuOpen} aria-hidden={!menuOpen || undefined} onPointerDown={event => { menuBackdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
      onPointerUp={event => {
        if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
          menuBackdropPress.current = false;
        }
      }}
      onPointerCancel={() => { menuBackdropPress.current = false; }}
      onClick={event => {
        const dismiss = menuBackdropPress.current && event.target === event.currentTarget;
        menuBackdropPress.current = false;
        if (dismiss) setMenuOpen(false);
      }}>
      <div className="v2-account-menu" ref={menuRef} onFocusCapture={revealMenuFocus} onClick={closeForCurrentDestination} role="dialog" aria-modal="true" aria-labelledby="navigation-title" tabIndex={-1}>
        <div className="v2-menu-heading"><div className="min-w-0"><small>{isAuthenticated ? 'YOUR ACCOUNT' : 'FIND YOUR NEXT CHAPTER'}</small><h2 id="navigation-title" dir="auto" className="[overflow-wrap:anywhere]">{isAuthenticated ? accountName || 'Your account' : 'Explore WordWeft'}</h2></div><button className="v2-icon-button" onClick={() => setMenuOpen(false)} aria-label="Close navigation"><X size={20} /></button></div>
        {isAuthenticated && <div className="v2-menu-group">{account.map(item => <a key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}
          className={path === item.href ? 'font-semibold underline underline-offset-4' : undefined}><item.icon size={18} aria-hidden="true" />{item.label}</a>)}</div>}
        <div className="v2-menu-group">{more.map(item => {
          const opensInNewTab = item.href.startsWith('https://');
          return <a href={item.href} key={item.href} aria-current={path === item.href ? 'page' : undefined}
            className={path === item.href ? 'font-semibold underline underline-offset-4' : undefined} target={opensInNewTab ? '_blank' : undefined} rel={opensInNewTab ? 'noopener noreferrer' : undefined}>
            <item.icon size={18} aria-hidden="true" />{item.label}{opensInNewTab && <><span className="sr-only"> (opens in a new tab)</span><ExternalLink size={15} aria-hidden="true" className="ml-auto shrink-0" /></>}
          </a>;
        })}{currentUser?.roles?.includes('ROLE_ADMIN') && [
          { href: '/admin', label: 'Admin console', Icon: ShieldCheck },
          { href: '/admin/founding-writers', label: 'Writer applications', Icon: Feather },
        ].map(({ href, label, Icon }) => <a key={href} href={href} aria-current={path === href ? 'page' : undefined}
          className={path === href ? 'font-semibold underline underline-offset-4' : undefined}><Icon size={18} aria-hidden="true" />{label}</a>)}{onForYouClick && <button onClick={() => { setMenuOpen(false); onForYouClick(); }}><Compass size={18} />Personalized discovery</button>}</div>
        <div className="v2-menu-group"><button ref={appearanceButton} aria-describedby={themeSaveIssue ? "ww-appearance-save-warning" : undefined} onClick={() => { appearanceChangePending.current = true; toggleTheme(); }}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}{theme === 'light' ? 'Use dark appearance' : 'Use light appearance'}</button><button type="button" ref={deviceAppearanceButton} aria-pressed={followsDevice} aria-disabled={followsDevice && !themeSaveIssue || undefined} aria-describedby={themeSaveIssue ? "ww-appearance-save-warning" : undefined} onClick={() => {
          if (followsDevice && !themeSaveIssue) return;
          appearanceChangePending.current = true;
          useDeviceAppearance();
        }}><Monitor size={18} aria-hidden="true" />Follow device appearance{followsDevice && <Check size={16} className="ml-auto" aria-hidden="true" />}</button>{themeSaveIssue && <p ref={appearanceWarning} id="ww-appearance-save-warning" role="status" className="px-3 py-2 text-sm text-text-body dark:text-dark-text-body">Appearance changed for now, but this browser couldn’t save it.{followsDevice && ' Choose Follow device appearance again to retry.'}</p>}{themeSaveIssue && !followsDevice && <button type="button" aria-describedby="ww-appearance-save-warning" onClick={() => {
          if (retryAppearanceSave()) appearanceButton.current?.focus({ preventScroll: true });
        }}>Retry saving this appearance</button>}{isAuthenticated ? <><button ref={signOutButton} aria-disabled={isLoggingOut || undefined} aria-busy={isLoggingOut || undefined} aria-describedby={logoutError ? "ww-sign-out-error" : undefined} onClick={() => { if (!isLoggingOut) void onLogout(); }}><LogOut size={18} />{isLoggingOut ? 'Signing out…' : 'Sign out'}</button>{logoutError && <p ref={signOutWarning} id="ww-sign-out-error" role="alert" className="px-3 py-2 text-sm text-text-body dark:text-dark-text-body">{logoutError}</p>}</> : <a href="/auth"><UserRound size={18} />Sign in or create an account</a>}</div>
      </div>
    </div>}
    <SearchOverlay isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
  </>;
};
