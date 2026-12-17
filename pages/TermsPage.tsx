import { closeDisclosureAndRevealSummary, usePolicyContentsFocus } from '../utils/disclosureFocus';
import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { LegalTermsContent, TERMS_EFFECTIVE_DATE, TERMS_SECTIONS } from '../components/LegalTermsContent';
import { useAnalytics } from '../contexts/AnalyticsContext';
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
                    <nav className="wv-policy-related" aria-label="Related policies"><a href="/privacy" className="wv-button">Privacy Policy <ArrowRight size={18} /></a><a href="/safety" className="wv-button wv-button-plain">Safety & Content Rules <ArrowRight size={18} /></a></nav>
                </article>
            </div>
            <Footer />
        </div>
    );
};
