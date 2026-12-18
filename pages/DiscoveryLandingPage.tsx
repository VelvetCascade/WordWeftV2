import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import React, { useEffect, useRef, useState } from 'react';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { ArrowRight, BookOpen, Plus } from 'lucide-react';
import { ResilientImage } from '../components/ResilientImage';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { discoveryLinks, landingPages } from '../seo/content.mjs';
import '../styles/support-v2.css';

export const DiscoveryLandingPage: React.FC<{ path: string; staticOnly?: boolean }> = ({ path, staticOnly = false }) => {
    const [initialFaqs] = useState(() => {
        const entry = readHistoryState().wordWeftLandingFAQ;
        return entry?.path === path && Array.isArray(entry.questions)
            ? entry.questions.filter((question: unknown): question is string => typeof question === 'string') : [];
    });
    const rememberFaq = (question: string, isOpen: boolean) => {
        if (window.location.pathname !== path) return;
        const entry = readHistoryState().wordWeftLandingFAQ;
        const questions = new Set<unknown>(entry?.path === path && Array.isArray(entry.questions) ? entry.questions : []);
        if (isOpen) questions.add(question);
        else questions.delete(question);
        updateHistoryState({ wordWeftLandingFAQ: { path, questions: [...questions] } });
    };
    const faqSection = useRef<HTMLElement>(null);
    useEffect(() => {
        if (staticOnly) return;
        const rememberFaqsForNewFragment = () => {
            if (window.location.pathname !== path || window.location.hash.startsWith('#/')) return;
            const state = readHistoryState().wordWeftLandingFAQ;
            if (state?.path === path && Array.isArray(state.questions)) return;
            const open = faqSection.current?.querySelectorAll<HTMLDetailsElement>('details[open][data-guide-question]');
            if (!open) return;
            const questions = Array.from(open).flatMap(detail => detail.dataset.guideQuestion ? [detail.dataset.guideQuestion] : []);
            updateHistoryState({ wordWeftLandingFAQ: { path, questions } });
            flushHistoryState();
        };
        window.addEventListener('hashchange', rememberFaqsForNewFragment);
        return () => window.removeEventListener('hashchange', rememberFaqsForNewFragment);
    }, [path, staticOnly]);
    const relatedNav = useRef<HTMLElement>(null);
    const rememberRelatedLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        updateHistoryState({ wordWeftLandingRelated: event.detail === 0
            ? { url: window.location.href, href: event.currentTarget.getAttribute('href') } : undefined });
    };
    useEffect(() => {
        const target = readHistoryState().wordWeftLandingRelated;
        if (!isCurrentHistoryTraversal() || target?.url !== window.location.href) return;
        updateHistoryState({ wordWeftLandingRelated: undefined });
        const link = Array.from(relatedNav.current?.querySelectorAll<HTMLAnchorElement>('a[href]') || [])
            .find(anchor => anchor.getAttribute('href') === target.href);
        if (!link) return;
        link.focus({ preventScroll: true });
        requestAnimationFrame(() => revealNavigationResultLabel(link, link, true));
    }, [path]);
    const rememberGuideAction = (event: React.MouseEvent<HTMLAnchorElement>, link: 'steps' | 'hero') => {
        const href = event.currentTarget.getAttribute('href');
        if (!href?.startsWith('/') || event.defaultPrevented || event.button !== 0 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftGuideActionReturn: entryId && event.detail === 0 && document.activeElement === event.currentTarget
            ? { entryId, url: window.location.href, link, href } : undefined });
        flushHistoryState();
    };
    useEffect(() => {
        const state = readHistoryState();
        const saved = state.wordWeftGuideActionReturn;
        if (!saved || saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href ||
            (saved.link !== 'steps' && saved.link !== 'hero')) return;
        const frame = requestAnimationFrame(() => {
            if (!isCurrentHistoryTraversal() || readHistoryState().wordWeftEntryId !== saved.entryId) return;
            updateHistoryState({ wordWeftGuideActionReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== "main-content" && active?.id !== "ww-discovery-heading") return;
            const target = document.querySelector<HTMLAnchorElement>(`a[data-guide-action="${saved.link}"]`);
            if (!target || target.getAttribute('href') !== saved.href) return;
            target.focus({ preventScroll: true });
            requestAnimationFrame(() => revealNavigationResultLabel(target, target, true));
        });
        return () => cancelAnimationFrame(frame);
    }, [path]);
    const page = landingPages[path];
    if (!page) return <NotFoundPage />;
    const details = page as typeof page & { criteria?: [string, string][]; related?: string[] };
    const opensStudio = page.href === '/write' || page.href.startsWith('/write/');
    const nativeStudioChecklist = staticOnly && opensStudio;
    const related = details.related || ['/read-online', '/writing-tools', '/publish-stories', '/world-building-tools'];
    const links = [...new Set(related)].flatMap(href => {
        const link = href === path ? undefined : discoveryLinks.find(item => item.href === href);
        return link ? [link] : [];
    });
    return <div className="wv-support wv-discovery">
        <div className="wv-support-shell">
            <header className="wv-discovery-hero"><div><p className="wv-eyebrow">{page.eyebrow}</p><h1 id="ww-discovery-heading" tabIndex={-1} className="scroll-mt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{page.heading}</h1><p className="wv-lead">{page.intro}</p><div className="wv-actions wv-discovery-hero-actions"><a className="wv-button wv-button-primary" href={nativeStudioChecklist ? "#ww-discovery-steps-title" : page.href} data-guide-action="hero" onClick={event => rememberGuideAction(event, 'hero')}>{nativeStudioChecklist ? "See getting-started steps" : page.cta} <ArrowRight size={18} /></a>{opensStudio && !nativeStudioChecklist && <a className="wv-button wv-button-plain" href="#ww-discovery-steps-title">Jump to getting started</a>}{page.faqs.length > 0 && <a className="wv-button wv-button-plain" href="#ww-discovery-faq-title">Jump to common questions</a>}</div></div><figure className="m-0 min-w-0"><ResilientImage variant="cover" fallbackMessage="Artwork unavailable" src="/design-v2/assets/met-436535.jpg" alt="Golden wheat beneath dark cypress trees and a swirling blue sky" className="wv-discovery-art" /><figcaption className="mt-2 text-sm text-text-muted dark:text-dark-text-muted"><cite>Wheat Field with Cypresses</cite> by Vincent van Gogh. <a href="https://www.metmuseum.org/art/collection/search/436535" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2">View at The Met (opens in a new tab)</a></figcaption></figure></header>
            {details.criteria?.length ? <section className="wv-discovery-criteria" aria-labelledby="seo-criteria-title"><div><p className="wv-eyebrow">A practical comparison</p><h2 id="seo-criteria-title">What to check before choosing a platform</h2></div><dl>{details.criteria.map(([term, description]) => <div key={term}><dt>{term}</dt><dd>{description}</dd></div>)}</dl></section> : null}
            <div className="wv-discovery-sections">{page.sections.map(([heading, text]) => <section key={heading}><h2>{heading}</h2><p>{text}</p></section>)}</div>
            <section className="wv-discovery-steps" aria-labelledby="ww-discovery-steps-title"><h2 id="ww-discovery-steps-title" tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Getting started</h2><ol>{page.steps.map((step, index) => <li key={step}><span aria-hidden="true">{(index + 1).toLocaleString(undefined, { minimumIntegerDigits: 2, useGrouping: false })}</span>{path === '/read-online' && index === 0 ? <div>{step} <a className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline focus-visible:outline-2" href={page.href} data-guide-action="steps" onClick={event => rememberGuideAction(event, 'steps')}>{page.cta}</a></div> : step}</li>)}</ol></section>
            <section ref={faqSection} className="wv-discovery-faq" aria-labelledby="ww-discovery-faq-title"><h2 id="ww-discovery-faq-title" tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Before you begin</h2>{page.faqs.map(([question, answer]) => <details data-guide-question={question} className="wv-faq" key={question} open={initialFaqs.includes(question)} onKeyDown={event => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                event.preventDefault();
                closeDisclosureAndRevealSummary(event.currentTarget);
            }} onToggle={event => rememberFaq(question, event.currentTarget.open)}><summary>{question} <Plus size={18} aria-hidden="true" /></summary><p>{answer}</p></details>)}</section>
            <nav ref={relatedNav} className="wv-discovery-related" aria-label="Explore WordWeft"><h2>More to explore</h2><div>{links.map(link => <a className="wv-button" key={link.href} href={link.href} onClick={rememberRelatedLink}>{link.label} <ArrowRight size={16} /></a>)}<a className="wv-button wv-button-plain" href="/features" onClick={rememberRelatedLink}>Explore all features <ArrowRight size={16} /></a></div></nav>
            <a className="wv-button mt-6" href="#ww-discovery-heading">Back to the top of this guide</a>
        </div><Footer />
    </div>;
};

export const NotFoundPage: React.FC<{ authorFirstPage?: string }> = ({ authorFirstPage }) => (
    <div className="wv-support">
        <div className="wv-support-shell wv-unavailable">
            <div className="wv-empty">
                <BookOpen size={30} aria-hidden="true" />
                <p className="wv-eyebrow">Page unavailable</p>
                <h1 id="ww-unavailable-title">{authorFirstPage ? 'This author page number is invalid.' : 'This page isn’t available.'}</h1>
                {authorFirstPage ? <>
                    <p>Open the first page to see this author’s published stories.</p>
                    <div className="wv-actions wv-missing-actions">
                        <a className="wv-button wv-button-primary" href={authorFirstPage}>Go to first page <ArrowRight size={18} aria-hidden="true" /></a>
                    </div>
                </> : <>
                    <p>The link may be out of date, or the page may have moved or become private.</p>
                    <p>If you think the link should work, let us know.</p>
                    <div className="wv-actions wv-missing-actions">
                        <a className="wv-button wv-button-primary" href="/category">Explore published stories <ArrowRight size={18} /></a>
                        <a className="wv-button" href="/search">Search for a story <ArrowRight size={16} aria-hidden="true" /></a>
                        <a className="wv-button" href="/contact#help-note">Report a broken link</a>
                        <ReturnNavigation fallbackPath="/home" fallbackLabel="Back to WordWeft" />
                    </div>
                </>}
            </div>
        </div>
        <Footer />
    </div>
);
