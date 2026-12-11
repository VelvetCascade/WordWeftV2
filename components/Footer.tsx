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
      ['Start a story', '/write/book/create'],
      ['Share feedback', '/feedback'],
    ],
  },
  {
    title: 'WordWeft',
    links: [
      ['About', '/about'],
      ['Contact', '/contact'],
      ['Safety', '/safety'],
    ],
  },
  {
    title: 'Legal',
    links: [
      ['Terms', '/terms'],
      ['Privacy', '/privacy'],
    ],
  },
] as const;

export const Footer: React.FC = () => {
  const pathname = typeof window === "undefined" ? "" : window.location.pathname.replace(/\/$/, "") || "/";
  return (
    <footer className="ww-footer">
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
