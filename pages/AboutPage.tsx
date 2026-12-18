import React, { useEffect, useRef, useState } from 'react';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../utils/navigation';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { ResilientImage } from '../components/ResilientImage';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { useAnalytics } from '../contexts/AnalyticsContext';
import '../styles/support-v2.css';

const originSummaryId = 'about-origin-summary';

export const AboutPage: React.FC<{ staticOnly?: boolean }> = ({ staticOnly = false }) => {
    const { trackEvent } = useAnalytics();
    const [originOpen] = useState(() => readHistoryState()?.wordWeftAboutOriginOpen === true);
    useEffect(() => { trackEvent('content', 'page_view', 'about'); }, []);
    const heading = useRef<HTMLHeadingElement>(null);
    const browseAction = useRef<HTMLAnchorElement>(null);
    const draftAction = useRef<HTMLAnchorElement>(null);
    const supportActions = useRef<HTMLDivElement>(null);
    const rememberSupportAction = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const href = event.currentTarget.getAttribute('href');
        if (href !== '/feedback' && href !== '/founding-writers' && href !== '/category' && href !== '/write/book/create') return;
        const state = readHistoryState();
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        if (!state.wordWeftEntryId || (!keyboard && !state.wordWeftAboutSupportReturn)) return;
        updateHistoryState({ wordWeftAboutSupportReturn: keyboard ? {
            entryId: state.wordWeftEntryId, url: window.location.href, href,
        } : undefined });
        flushHistoryState();
    };
    useEffect(() => {
        if (staticOnly || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftAboutSupportReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href) return;
        const frame = requestAnimationFrame(() => {
            if (!isCurrentHistoryTraversal() || readHistoryState().wordWeftEntryId !== saved.entryId) return;
            const link = saved.href === '/category' ? browseAction.current
                : saved.href === '/write/book/create' ? draftAction.current
                : Array.from(supportActions.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
                .find(anchor => anchor.getAttribute('href') === saved.href);
            updateHistoryState({ wordWeftAboutSupportReturn: undefined });
            const active = document.activeElement;
            if (!link || (active !== document.body && active !== heading.current && active?.id !== 'main-content')) return;
            link.focus({ preventScroll: true });
            revealNavigationResultLabel(link, link, true);
        });
        return () => cancelAnimationFrame(frame);
    }, [staticOnly]);
    return (
        <div className="wv-support">
            <div className="wv-support-shell">
                <ReturnNavigation />
                <header className="wv-pagehead">
                    <p className="wv-eyebrow">About WordWeft</p>
                    <h1 ref={heading}>A place for stories<br />and the people behind them.</h1>
                    <p className="wv-lead">WordWeft is a reading and writing platform made around the simple act of sharing a story.</p>
                </header>
                <section className="wv-about-grid" aria-label="Reading and writing on WordWeft">
                    <figure className="m-0 min-w-0">
                        <ResilientImage variant="cover" fallbackMessage="Artwork unavailable" className="wv-about-art" src="/design-v2/assets/met-45294.jpg" alt="Boats beneath Ryōgoku Bridge at twilight in a Japanese woodblock print" />
                        <figcaption className="mt-2 text-sm leading-relaxed text-text-muted dark:text-dark-text-muted">
                            <cite>Twilight Moon at Ryōgoku Bridge</cite> by Utagawa Hiroshige. <a href="https://www.metmuseum.org/art/collection/search/45294" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2">View at The Met (opens in a new tab)</a>
                        </figcaption>
                    </figure>
                    <div className="wv-about-copy">
                        <section><h2>A good place to read.</h2><p>Discover original fiction, save a place in your library, and follow the writers you enjoy. Reading preferences and chapter discussions help you stay close to the story.</p></section>
                        <section><h2>A clear place to write.</h2><p>Start with a draft. Keep chapters, characters, scenes and notes together. When you are ready, share your work with readers and keep ownership of what you create.</p></section>
                        <div className="wv-actions"><a ref={browseAction} href="/category" className="wv-button wv-button-primary" onClick={rememberSupportAction}>Browse stories <ArrowRight size={18} /></a><a ref={draftAction} href={staticOnly ? "/writing-tools" : "/write/book/create"} className="wv-button" onClick={rememberSupportAction}>{staticOnly ? "Explore the writing guide" : "Start a draft"}</a></div>
                    </div>
                </section>
                <section className="wv-section wv-about-beginning">
                    <h2>At the beginning</h2>
                    <p className="wv-lead">WordWeft is still growing. If you want to help shape it, join the Founding Writers Programme or share what would make reading and writing here better.</p>
                    <div ref={supportActions} className="wv-actions"><a href="/founding-writers" className="wv-button" onClick={rememberSupportAction}>Founding writers <ArrowRight size={18} /></a><a href={staticOnly ? "/contact#help-note" : "/feedback"} className="wv-button wv-button-plain" onClick={rememberSupportAction}>{staticOnly ? "Feedback contact options" : "Send feedback"}</a></div>
                </section>
                <details className="wv-about-origin wv-faq" open={originOpen} onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                    event.preventDefault();
                    event.currentTarget.open = false;
                    const summary = event.currentTarget.querySelector('summary');
                    summary?.focus({ preventScroll: true });
                    summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
                }} onToggle={event => {
                    if (window.location.pathname === '/about') updateHistoryState({ wordWeftAboutOriginOpen: event.currentTarget.open });
                }}>
                    <summary id={originSummaryId} className="scroll-mt-24">Why we started WordWeft <ChevronDown size={18} aria-hidden="true" /></summary>
                    <div><p>We started WordWeft after seeing writers spend years building an audience on platforms where a change in policy or discovery rules could make that audience difficult to reach.</p><p>We want writers to have clear publishing tools, understandable policies and a direct way to build relationships with readers. We also want readers to have a calm place to find stories they enjoy.</p><p>WordWeft is built for readers and writers around the world. We are building it carefully, listening to the people using it and being open about what is available now and what is planned for later.</p>{staticOnly
                    ? <a href={`#${originSummaryId}`} className="wv-button">Back to the story heading</a>
                    : <button type="button" className="wv-button" onClick={event => {
                        const disclosure = event.currentTarget.closest('details');
                        if (!disclosure) return;
                        disclosure.open = false;
                        const summary = disclosure.querySelector('summary');
                        summary?.focus({ preventScroll: true });
                        summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }}>Close why we started WordWeft</button>}</div>
                </details>
            </div>
            <Footer />
        </div>
    );
};
