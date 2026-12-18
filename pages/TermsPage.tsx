import { closeDisclosureAndRevealSummary, usePolicyContentsFocus } from '../utils/disclosureFocus';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { LegalTermsContent, TERMS_EFFECTIVE_DATE, TERMS_SECTIONS } from '../components/LegalTermsContent';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../utils/navigation';
import '../styles/support-v2.css';

const TermsLinks = ({ activeSection }: { activeSection: string }) => <ol>{TERMS_SECTIONS.map(([id, title], index) => <li key={id}><a href={`#terms-${id}`} aria-current={activeSection === `#terms-${id}` ? 'location' : undefined} className={activeSection === `#terms-${id}` ? '!font-semibold !underline underline-offset-4' : undefined} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const contents = event.currentTarget.closest<HTMLDetailsElement>('.wv-policy-mobile');
    if (contents?.open) contents.open = false;
    if (!contents && event.detail !== 0) return;
    requestAnimationFrame(() => document.getElementById(`terms-${id}-heading`)?.focus({ preventScroll: true }));
}}>{(index + 1).toLocaleString()}. {title}</a></li>)}</ol>;

export const TermsPage: React.FC = () => {
    usePolicyContentsFocus('terms-contents');
    const relatedPolicies = useRef<HTMLElement>(null);
    const rememberRelatedPolicy = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const { wordWeftEntryId: entryId } = readHistoryState();
        if (!entryId) return;
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        updateHistoryState({ wordWeftTermsRelatedReturn: keyboard
            ? { entryId, url: window.location.href, href: event.currentTarget.getAttribute('href') } : undefined });
        flushHistoryState();
    };
    useEffect(() => {
        const entry = readHistoryState();
        const saved = entry.wordWeftTermsRelatedReturn;
        if (!isCurrentHistoryTraversal() || !saved?.entryId || saved.entryId !== entry.wordWeftEntryId || saved.url !== window.location.href) return;
        const frame = requestAnimationFrame(() => {
            if (readHistoryState().wordWeftEntryId !== saved.entryId || window.location.href !== saved.url) return;
            updateHistoryState({ wordWeftTermsRelatedReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'main-content' && !active?.matches('.wv-legal-header h1')) return;
            const link = Array.from(relatedPolicies.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
                .find(anchor => anchor.getAttribute('href') === saved.href);
            if (!link) return;
            link.focus({ preventScroll: true });
            revealNavigationResultLabel(link, link, true);
        });
        return () => cancelAnimationFrame(frame);
    }, []);
    const [activeSection, setActiveSection] = useState('');
    useEffect(() => {
        const update = () => setActiveSection(window.location.hash);
        update();
        window.addEventListener('hashchange', update);
        return () => window.removeEventListener('hashchange', update);
    }, []);
    const { trackEvent } = useAnalytics();
    useEffect(() => { trackEvent('content', 'policy_view', 'terms'); }, [trackEvent]);
    return (
        <div className="wv-support wv-legal">
            <header className="wv-legal-header">
                <div className="wv-support-shell wv-pagehead">
                    <ReturnNavigation />
                    <p className="wv-eyebrow">WordWeft policies</p>
                    <h1>Terms of Service</h1>
                    <p className="wv-lead">These Terms explain the rules for reading, writing, publishing and participating on WordWeft. They include our current age-rating and mature-content policy.</p>
                    <p className="wv-policy-date">Effective <time dateTime="2026-09-22">{TERMS_EFFECTIVE_DATE}</time></p>
                </div>
            </header>
            <div className="wv-support-shell wv-legal-layout">
                <aside id="terms-contents" tabIndex={-1} aria-label="Terms contents" className="wv-policy-nav scroll-mt-32 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                    <nav className="wv-policy-desktop" aria-label="Terms sections"><h2>On this page</h2><TermsLinks activeSection={activeSection} /></nav>
                    <details className="wv-policy-mobile" onKeyDown={event => {
                        if (event.defaultPrevented || event.key !== 'Escape' || !event.currentTarget.open ||
                            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        closeDisclosureAndRevealSummary(event.currentTarget);
                    }}><summary>On this page <span className="font-normal">({(TERMS_SECTIONS.length).toLocaleString()} sections)</span></summary><nav aria-label="Terms sections"><TermsLinks activeSection={activeSection} /></nav></details>
                </aside>
                <article className="wv-policy-prose">
                    <LegalTermsContent contentsId="terms-contents" />
                    <nav ref={relatedPolicies} className="wv-policy-related" aria-label="Related policies"><a onClick={rememberRelatedPolicy} href="/privacy" className="wv-button">Privacy Policy <ArrowRight size={18} /></a><a onClick={rememberRelatedPolicy} href="/safety" className="wv-button wv-button-plain">Safety & Content Rules <ArrowRight size={18} /></a></nav>
                </article>
            </div>
            <Footer />
        </div>
    );
};
