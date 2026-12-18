import React from 'react';
import { WordWeftLogo } from './icons/WordWeftLogo';


const footerGroups = [
  {
    title: 'Explore',
    links: [
      ['Discover', '/'],
      ['Browse genres', '/category'],
      ['Platform features', '/features'],
      ['Read stories online', '/read-online'],
    ],
  },
  {
    title: 'Create',
    links: [
      ['Writing tools', '/writing-tools'],
      ['Publish stories', '/publish-stories'],
      ['Founding Writers', '/founding-writers'],
      ['World-building tools', '/world-building-tools'],
      ['Writer studio', '/write'],
      ['Share feedback', '/feedback'],
    ],
  },
  {
    title: 'WordWeft',
    links: [
      ['About', '/about'],
      ['Contact', '/contact'],
      ['Safety & Content Rules', '/safety'],
    ],
  },
  {
    title: 'Legal',
    links: [
      ['Terms of Service', '/terms'],
      ['Privacy Policy', '/privacy'],
    ],
  },
] as const;

export const FooterStaticPath = React.createContext("");

export const Footer: React.FC = () => {
  const staticPath = React.useContext(FooterStaticPath);
  const pathname = typeof window === "undefined" ? staticPath : window.location.pathname.replace(/\/$/, "") || "/";
  return (
    <footer className="ww-footer" onFocusCapture={event => {
      const link = event.target;
      if (!(link instanceof HTMLAnchorElement) || !link.matches(':focus-visible')) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== link || !link.isConnected) return;
        const box = link.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return;
        const viewportTop = window.visualViewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
        const header = document.querySelector('.v2-nav-wrap');
        const dock = document.querySelector('.v2-bottom-nav');
        const visibleTop = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop);
        const visibleBottom = dock?.getClientRects().length ? Math.min(viewportBottom, dock.getBoundingClientRect().top) : viewportBottom;
        const inset = Math.max(0, Math.min(4, (visibleBottom - visibleTop - box.height) / 2));
        const top = visibleTop + inset, bottom = visibleBottom - inset;
        if (bottom <= top || (box.top >= top && box.bottom <= bottom)) return;
        const shift = box.top < top || box.height > bottom - top ? box.top - top : box.bottom - bottom;
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
      });
    }}>
      <div className="ww-footer-inner container mx-auto px-6">
        <div className="ww-footer-intro">
          <a href="/" className="ww-footer-brand" aria-label="WordWeft home">
            <span className="ww-footer-mark"><WordWeftLogo /></span>
            <span>WordWeft</span>
          </a>
          <p>A quiet corner of the internet for bold stories, thoughtful readers, and writers building worlds one line at a time.</p>
          <a className="ww-footer-cta" href={staticPath ? "/writing-tools#ww-discovery-steps-title" : "/write/book/create"}>{staticPath ? "See how to start your story" : "Begin your story"} <span aria-hidden="true">→</span></a>
        </div>

        <nav className="ww-footer-links" aria-label="Footer">
          {footerGroups.map(group => (
            <div key={group.title}>
              <h2 className="ww-footer-group-title">{group.title}</h2>
              <ul>
                {group.links.map(([label, href]) => {
                  // The public first render already offers the writing guide. Avoid a second
                  // Studio link there that only leads to the JavaScript-required notice.
                  if (staticPath && href === "/write") return null;
                  const feedbackByEmail = Boolean(staticPath) && href === "/feedback";
                  const opensGenrePicker = !staticPath && href === "/category";
                  return <li key={label}><a href={feedbackByEmail ? "/contact#help-note" : opensGenrePicker ? "/category?browse=genres" : href} aria-current={pathname === href || (href === "/" && pathname === "/home") ? "page" : undefined}>{feedbackByEmail ? "Share feedback by email" : label}</a></li>;
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="ww-footer-bottom container mx-auto px-6">
        <p>© {new Date().getFullYear()} WordWeft Studio</p>
        <span className="ww-footer-status"><i /> Crafted for the long read</span>
      </div>
    </footer>
  );
};
