import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FeaturesPage } from '../pages/FeaturesPage';
import { AboutPage } from '../pages/AboutPage';
import { TermsPage } from '../pages/TermsPage';
import { PrivacyPage } from '../pages/PrivacyPage';
import { SafetyRulesPage } from '../pages/SafetyRulesPage';
import { ContactPage } from '../pages/ContactPage';
import { FoundingWritersPage } from '../pages/FoundingWritersPage';
import { DiscoveryLandingPage } from '../pages/DiscoveryLandingPage';
import { DiscoveryHero } from '../components/DiscoveryHero';
import { Footer, FooterStaticPath } from '../components/Footer';
import { landingPages } from './content.mjs';
import type { DiscoveryHeroGroups } from '../utils/discoveryHero';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';

export function renderHome(groups: DiscoveryHeroGroups, featuredUnavailable = false) {
    return renderStatic('/', groups, featuredUnavailable);
}

export function renderStatic(path: string, heroGroups?: DiscoveryHeroGroups, featuredUnavailable = false) {
    const home = <div className="v2-discovery"><DiscoveryHero groups={heroGroups} loadError={featuredUnavailable ? 'Featured books unavailable' : ''} staticOnly /><section className="v2-discovery-section"><div className="v2-section-heading"><div><p className="ww-page-eyebrow">Story discovery</p><h2>Find a story. Stay for a chapter.</h2></div><a href="/category">Browse stories →</a></div><p>Explore original fiction, poetry, and essays from independent writers. Save your favourites and continue wherever you left off.</p></section><Footer /></div>;
    const pages = { '/': home, '/features': <FeaturesPage staticOnly />, '/about': <AboutPage staticOnly />, '/terms': <TermsPage />, '/privacy': <PrivacyPage staticOnly />, '/safety': <SafetyRulesPage staticOnly />, '/contact': <ContactPage currentUser={null} staticOnly />, '/founding-writers': <FoundingWritersPage staticOnly /> };
    const page = landingPages[path] ? <DiscoveryLandingPage path={path} staticOnly /> : pages[path];
    if (!page) throw new Error(`No static page for ${path}`);
    const navigationLinks = renderToStaticMarkup(<>{[
        ['/category', 'Read'], ['/writing-tools', 'Writing guide'], ['/community', 'Community'], ['/about', 'About'],
    ].map(([href, label]) => <a key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</a>)}</>);
    return `<div class="ww-app"><a class="seo-skip-link seo-static-skip-link" href="#main-content">Skip to main content</a><nav class="v2-nav seo-static-nav" aria-label="Main navigation"><a class="v2-brand" href="/" aria-label="WordWeft home">${renderToStaticMarkup(<WordWeftLogo />)}<span>WordWeft</span></a><div class="v2-nav-primary">${navigationLinks}</div><div class="v2-nav-actions"><a class="seo-static-signin" href="/auth">Sign in</a><a class="v2-button seo-static-start" href="/auth?view=signup">Start your story</a></div></nav><details class="seo-static-menu"><summary>Explore WordWeft</summary><nav aria-label="Public page menu">${navigationLinks}</nav></details><main id="main-content" tabindex="-1" data-server-rendered>${renderToStaticMarkup(<FooterStaticPath.Provider value={path}>{page}</FooterStaticPath.Provider>)}</main></div>`;
}
