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

export const Footer: React.FC = () => {
  const pathname = typeof window === "undefined" ? "" : window.location.pathname.replace(/\/$/, "") || "/";
  return (
    <footer className="ww-footer" onFocusCapture={event => {
      const link = event.target;
      if (!(link instanceof HTMLAnchorElement) || !link.matches(':focus-visible')) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== link || !link.isConnected) return;
        const box = link.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return;
        const x = box.left + box.width / 2;
        const inset = Math.min(4, box.height / 3);
        const obstructed = [box.top + inset, box.bottom - inset].some(y =>
          y < 0 || y >= window.innerHeight ||
          !!document.elementFromPoint(x, y)?.closest('.v2-nav-wrap,.v2-bottom-nav')
        );
        if (obstructed) link.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
    }}>
      <div className="ww-footer-inner container mx-auto px-6">
        <div className="ww-footer-intro">
          <a href="/" className="ww-footer-brand" aria-label="WordWeft home">
            <span className="ww-footer-mark"><WordWeftLogo /></span>
            <span>WordWeft</span>
          </a>
          <p>A quiet corner of the internet for bold stories, thoughtful readers, and writers building worlds one line at a time.</p>
          <a className="ww-footer-cta" href="/write/book/create">Begin your story <span aria-hidden="true">→</span></a>
        </div>

        <nav className="ww-footer-links" aria-label="Footer">
          {footerGroups.map(group => (
            <div key={group.title}>
              <h2 className="ww-footer-group-title">{group.title}</h2>
              <ul>
                {group.links.map(([label, href]) => <li key={label}><a href={href} aria-current={pathname === href || (href === "/" && pathname === "/home") ? "page" : undefined}>{label}</a></li>)}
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
