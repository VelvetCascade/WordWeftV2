import { closeDisclosureAndRevealSummary, revealPolicyContentsLink, usePolicyContentsFocus } from '../utils/disclosureFocus';

import React, { useEffect, useState } from 'react';
import { Footer } from '../components/Footer';
import { useAnalytics } from '../contexts/AnalyticsContext';
import AdUnit from '../components/AdUnit';
import { ReturnNavigation } from '../components/ReturnNavigation';
import '../styles/support-v2.css';

const policySections = [["1", "Legal Compliance"], ["2", "Age Restrictions"], ["3", "Adult / NSFW Content"], ["4", "Violence & Harmful Content"], ["5", "Hate & Harassment"], ["6", "Spam & Platform Abuse"], ["7", "Plagiarism & Copyright"], ["8", "AI Content Rules"], ["9", "Covers & Media"], ["10", "Comment & Interaction Rules"], ["11", "Monetization Rules"], ["12", "Tagging & Content Warnings"], ["13", "Reporting & Enforcement"], ["14", "Appeals"], ["15", "Platform Protection Clause"], ["16", "Changes to Rules"]] as const;

const returnToRuleContents = (number: string, event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const contents = document.getElementById('safety-rule-contents');
    const mobile = contents?.querySelector<HTMLDetailsElement>('.wv-policy-mobile');
    const useMobile = !!mobile?.getClientRects().length;
    if (mobile && useMobile) mobile.open = true;
    const keyboard = event.detail === 0;
    requestAnimationFrame(() => {
        const target = useMobile ? (keyboard ? mobile?.querySelector<HTMLElement>(`a[href='#safety-${number}']`) : null) ?? mobile?.querySelector('summary')
            : contents?.querySelector<HTMLElement>(`.wv-policy-desktop a[href='#safety-${number}']`);
        target?.focus({ preventScroll: true });
        if (useMobile && keyboard) target?.scrollIntoView({ block: 'center', behavior: 'instant' });
        else if (!useMobile && contents && target) revealPolicyContentsLink(contents, target);
    });
};

const focusPolicySection = (number: string, event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const contents = event.currentTarget.closest<HTMLDetailsElement>('.wv-policy-mobile');
    if (contents?.open) contents.open = false;
    if (contents || event.detail === 0) {
        requestAnimationFrame(() => document.getElementById(`safety-${number}-heading`)?.focus({ preventScroll: true }));
    }
};

const Section: React.FC<{ number: string; title: string; children: React.ReactNode }> = ({ number, title, children }) => (
    <section id={`safety-${number}`} tabIndex={number === "3" ? -1 : undefined} aria-labelledby={number === "3" ? "safety-3-heading" : undefined} className="wv-policy-section focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
        <h2 id={`safety-${number}-heading`} tabIndex={-1} className="font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich mb-4 flex items-baseline gap-3">
            <span className="text-accent font-extrabold text-2xl">{Number(number).toLocaleString()}.</span>
            {title}
        </h2>
        <div className="text-text-body dark:text-dark-text-body leading-relaxed space-y-3 pl-1">
            {children}
        </div>
        {number !== "16" && <a href="#safety-rule-contents" aria-label={`Back to rule contents from ${title}`} onClick={event => returnToRuleContents(number, event)} className="mt-3 hidden min-h-11 items-center text-sm font-semibold underline max-[900px]:inline-flex">Back to rule contents</a>}
    </section>
);

const BulletList: React.FC<{ items: string[] }> = ({ items }) => (
    <ul className="space-y-1.5 pl-4">
        {items.map((item, i) => (
            <li key={i} className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 shrink-0 text-xs text-[var(--support-umber)]">●</span>
                <span>{item}</span>
            </li>
        ))}
    </ul>
);

const SubSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
    <div className="mt-4">
        <h3 className="font-sans font-semibold text-sm uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">{title}</h3>
        {children}
    </div>
);

export const SafetyRulesPage: React.FC<{ staticOnly?: boolean }> = ({ staticOnly = false }) => {
    usePolicyContentsFocus('safety-rule-contents');
    const [activeSection, setActiveSection] = useState('');
    useEffect(() => {
        const update = () => setActiveSection(window.location.hash);
        update();
        window.addEventListener('hashchange', update);
        return () => window.removeEventListener('hashchange', update);
    }, []);
    const { trackEvent } = useAnalytics();
    useEffect(() => { trackEvent('content', 'policy_view', 'safety'); }, []);
    return (
        <div className="wv-support wv-legal wv-safety">
            {/* Hero Header */}
            <div className="wv-legal-header">
                <div className="wv-support-shell wv-pagehead">
                    <ReturnNavigation />
                    <p className="wv-eyebrow">WordWeft policies</p>
                    <h1 className="font-sans text-4xl md:text-5xl font-extrabold text-text-rich dark:text-dark-text-rich mb-4 tracking-tight">
                        Safety & Content Rules
                    </h1>
                    <p className="text-text-body dark:text-dark-text-body text-lg max-w-2xl mx-auto leading-relaxed">
                        WordWeft is a writing and reading platform. To keep it safe, legal, and stable for everyone,
                        all users must follow these rules.
                    </p>
                    <div className="mt-4 max-w-xl mx-auto">
                        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 rounded-xl px-5 py-3 text-sm font-medium text-red-800 dark:text-red-300">
                            ⚠️ Violation may result in content removal, monetization restriction, suspension, or permanent ban.
                        </div>
                    </div>
                    <div className="mt-5 inline-flex max-w-full flex-wrap items-baseline gap-x-2 gap-y-1 rounded-full bg-gray-100 px-4 py-2 text-sm text-gray-700 dark:bg-dark-surface-alt dark:text-gray-400">
                        <span>Last Updated:</span>
                        <time dateTime="2026-02-15" className="min-w-0 [overflow-wrap:anywhere] font-semibold text-text-rich dark:text-dark-text-rich">February 15, 2026</time>
                    </div>
                    <p className="mt-3 text-sm text-text-body dark:text-dark-text-body font-medium">
                        Using WordWeft means you agree to these rules.
                    </p>
                </div>
            </div>

            {/* Content */}
            <div className="wv-support-shell wv-legal-layout">
                <aside id="safety-rule-contents" tabIndex={-1} aria-label="Safety rule contents" className="wv-policy-nav scroll-mt-28 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                    <a href="#safety-contact-heading" className="mb-3 inline-flex min-h-11 items-center text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Report content or appeal a decision</a>
                    <nav className="wv-policy-desktop" aria-label="On this page"><h2>On this page</h2><ol>{policySections.map(([number, title]) => <li key={number}><a href={`#safety-${number}`} aria-current={activeSection === `#safety-${number}` ? 'location' : undefined} className={activeSection === `#safety-${number}` ? '!font-semibold !underline underline-offset-4' : undefined} onClick={event => focusPolicySection(number, event)}>{Number(number).toLocaleString()}. {title}</a></li>)}</ol></nav>
                    <details className="wv-policy-mobile" onKeyDown={event => {
                        if (event.defaultPrevented || event.key !== 'Escape' || !event.currentTarget.open ||
                            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        closeDisclosureAndRevealSummary(event.currentTarget);
                    }}><summary>On this page <span className="font-normal">({policySections.length.toLocaleString()} sections)</span></summary><nav aria-label="On this page"><ol>{policySections.map(([number, title]) => <li key={number}><a href={`#safety-${number}`} aria-current={activeSection === `#safety-${number}` ? 'location' : undefined} className={activeSection === `#safety-${number}` ? '!font-semibold !underline underline-offset-4' : undefined} onClick={event => focusPolicySection(number, event)}>{Number(number).toLocaleString()}. {title}</a></li>)}</ol></nav></details>
                </aside>
                <article className="wv-policy-prose">

                <Section number="1" title="Legal Compliance">
                    <p>Users must follow applicable laws of their country and the server-hosting jurisdiction.</p>
                    <p>Content that violates laws may be removed without warning and reported if legally required.</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                        We reserve the right to restrict any content that threatens platform operation, payment providers,
                        hosting providers, or legal safety.
                    </p>
                </Section>

                <Section number="2" title="Age Restrictions">
                    <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 rounded-xl p-5">
                        <p className="font-bold text-red-800 dark:text-red-300 mb-3 uppercase text-sm tracking-wider">Strictly Prohibited</p>
                        <p className="text-red-800 dark:text-red-300 mb-2">Any sexual or suggestive content involving:</p>
                        <BulletList items={[
                            "Minors (real or fictional)",
                            "School-age characters in sexual context",
                            "\"Aged-up\" minors",
                            "Child-like characters intended to represent minors"
                        ]} />
                        <p className="mt-4 font-bold text-red-800 dark:text-red-300 text-sm">
                            🚨 Zero tolerance → Permanent ban
                        </p>
                    </div>
                </Section>

                <Section number="3" title="Adult / NSFW Content">
                    <p>Adult content is allowed only if properly tagged and not illegal.</p>
                    <SubSection title="Must Include">
                        <BulletList items={[
                            "Content warnings",
                            "Correct tags",
                            "Age-appropriate access controls"
                        ]} />
                    </SubSection>
                    <SubSection title="Not Allowed">
                        <BulletList items={[
                            "Illegal acts presented as instructional",
                            "Non-consensual glorification presented as real-world advocacy",
                            "Exploitation content",
                            "Real person explicit content without consent"
                        ]} />
                    </SubSection>
                </Section>

                <Section number="4" title="Violence & Harmful Content">
                    <p>Allowed in fictional storytelling within reason.</p>
                    <SubSection title="Prohibited">
                        <BulletList items={[
                            "Instructions for real-world harm",
                            "Terrorism promotion",
                            "Self-harm encouragement",
                            "Suicide encouragement",
                            "Guides to illegal activity"
                        ]} />
                    </SubSection>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400 italic">
                        If context is unclear → we may remove first, review later.
                    </p>
                </Section>

                <Section number="5" title="Hate & Harassment">
                    <p>Not allowed:</p>
                    <BulletList items={[
                        "Hate speech toward protected groups",
                        "Harassment campaigns",
                        "Threats",
                        "Stalking behavior",
                        "Doxxing",
                        "Encouraging others to attack a user"
                    ]} />
                    <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/40 rounded-xl p-4 mt-4">
                        <p className="text-sm font-medium text-blue-800 dark:text-blue-300">
                            💬 Criticism of ideas is allowed. Attacks on people are not.
                        </p>
                    </div>
                </Section>

                <Section number="6" title="Spam & Platform Abuse">
                    <p>Prohibited:</p>
                    <BulletList items={[
                        "Copy-pasted promotional comments",
                        "Fake engagement groups",
                        "Follow-for-follow farming",
                        "Bot activity",
                        "Artificial reads/likes",
                        "External traffic manipulation scripts",
                        "Mass posting identical stories"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400 italic">
                        Accounts may be shadow-limited or banned.
                    </p>
                </Section>

                <Section number="7" title="Plagiarism & Copyright">
                    <p><strong className="text-text-rich dark:text-dark-text-rich">You may only post content you have the rights to.</strong></p>
                    <SubSection title="Not Allowed">
                        <BulletList items={[
                            "Copied books",
                            "AI-rewritten copyrighted works",
                            "Translated works without permission",
                            "Reposting paid content from elsewhere",
                            "Stolen covers or artwork"
                        ]} />
                    </SubSection>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        We operate under a takedown policy. Repeated violations → termination.
                    </p>
                </Section>

                <Section number="8" title="AI Content Rules">
                    <SubSection title="Allowed">
                        <BulletList items={["AI assistance as a writing tool"]} />
                    </SubSection>
                    <SubSection title="Not Allowed">
                        <BulletList items={[
                            "Mass-generated spam stories",
                            "AI impersonating real authors",
                            "Uploading bulk auto-generated content for engagement farming"
                        ]} />
                    </SubSection>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Platform may limit AI content visibility.
                    </p>
                </Section>

                <Section number="9" title="Covers & Media">
                    <p>You must have rights to images used.</p>
                    <SubSection title="Prohibited">
                        <BulletList items={[
                            "Stolen artwork",
                            "Watermarked paid stock images without license",
                            "Real person photos without permission",
                            "Explicit images violating app-store or payment rules"
                        ]} />
                    </SubSection>
                </Section>

                <Section number="10" title="Comment & Interaction Rules">
                    <p>Readers and authors must respect each other.</p>
                    <SubSection title="Not Allowed">
                        <BulletList items={[
                            "Harassment in comments",
                            "Spoiler attacks",
                            "Promotional spam",
                            "Baiting arguments"
                        ]} />
                    </SubSection>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Authors may moderate comments on their works.
                    </p>
                </Section>

                <Section number="11" title="Monetization Rules">
                    <p>If monetization features are enabled:</p>
                    <SubSection title="Not Allowed">
                        <BulletList items={[
                            "Misleading paid chapters",
                            "Paywalling plagiarized content",
                            "Bait-and-switch endings",
                            "Selling content you don't own",
                            "Payment circumvention scams"
                        ]} />
                    </SubSection>
                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4 mt-3">
                        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                            ⚠️ We may freeze payouts during investigations.
                        </p>
                    </div>
                </Section>

                <Section number="12" title="Tagging & Content Warnings">
                    <p><strong className="text-text-rich dark:text-dark-text-rich">You must tag correctly.</strong></p>
                    <p>Failure to tag may result in:</p>
                    <BulletList items={[
                        "Visibility reduction",
                        "Age restriction",
                        "Removal"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Repeated misuse → account penalty.
                    </p>
                </Section>

                <Section number="13" title="Reporting & Enforcement">
                    <p>We may take action without notice if needed to protect the platform.</p>
                    <SubSection title="Actions Include">
                        <BulletList items={[
                            "Content removal",
                            "Visibility limitation",
                            "Demonetization",
                            "Temporary suspension",
                            "Permanent ban"
                        ]} />
                    </SubSection>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400 italic">
                        Moderation decisions are final to prevent abuse of appeals.
                    </p>
                </Section>

                <Section number="14" title="Appeals">
                    <p>You may appeal <strong className="text-text-rich dark:text-dark-text-rich">once per action</strong>.</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">False or abusive appeals may be ignored.</p>
                </Section>

                <Section number="15" title="Platform Protection Clause">
                    <p>We may remove any content or account that risks:</p>
                    <BulletList items={[
                        "Legal issues",
                        "Payment provider compliance",
                        "Hosting stability",
                        "Community safety"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400 italic">
                        Even if not explicitly listed above.
                    </p>
                </Section>

                <Section number="16" title="Changes to Rules">
                    <p>Rules may update anytime to maintain legal and operational safety.</p>
                    <p className="font-medium text-text-rich dark:text-dark-text-rich">Continued use = acceptance.</p>
                </Section>

                <a href="#safety-rule-contents" aria-label="Back to rule contents from Changes to Rules" onClick={event => returnToRuleContents("16", event)} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold underline">
                    Back to rule contents
                </a>

                {/* Contact Section */}
                <section className="mt-12 pt-8 border-t border-gray-200 dark:border-dark-border">
                    <h2 id="safety-contact-heading" tabIndex={-1} className="scroll-mt-28 font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich mb-4 focus-visible:outline focus-visible:outline-2">Contact</h2>
                    <div className="bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-xl p-5 space-y-2">
                        <p id="safety-contact-address" className="font-medium text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">Support address: wordweftstudio@gmail.com</p>
                        <div className="flex flex-wrap gap-x-4">
                            <a href="mailto:wordweftstudio@gmail.com?subject=Report%20content%20on%20WordWeft" aria-describedby="safety-contact-address" className="inline-flex min-h-11 max-w-full items-center text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Email a content report</a>
                            <a href="mailto:wordweftstudio@gmail.com?subject=Appeal%20a%20WordWeft%20moderation%20decision" aria-describedby="safety-contact-address" className="inline-flex min-h-11 max-w-full items-center text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Email a moderation appeal</a>
                            <a href={staticOnly ? "/contact#support-email-copy" : "/contact#help-note"} className="inline-flex min-h-11 max-w-full items-center text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">{staticOnly ? "Show the support address to copy" : "Use the online support form"}</a>
                        </div>
                    </div>
                </section>

                </article>
            </div>

            <AdUnit format="horizontal" />

            <Footer />
        </div>
    );
};
