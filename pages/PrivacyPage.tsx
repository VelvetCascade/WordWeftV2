import { closeDisclosureAndRevealSummary, revealPolicyContentsLink, usePolicyContentsFocus } from '../utils/disclosureFocus';

import React, { useEffect, useState } from 'react';
import { Footer } from '../components/Footer';
import { useAnalytics } from '../contexts/AnalyticsContext';
import AdUnit from '../components/AdUnit';
import { ReturnNavigation } from '../components/ReturnNavigation';
import '../styles/support-v2.css';

const policySections = [["1", "What Data We Collect"], ["2", "How We Use Your Data"], ["3", "Cookies & Advertising Partners"], ["4", "Content Visibility & Public Data"], ["5", "Data Sharing"], ["6", "User Content Responsibility"], ["7", "Data Retention"], ["8", "Account Deletion"], ["9", "Security Measures"], ["10", "Children's Privacy"], ["11", "International Users"], ["12", "Your Rights"], ["13", "Changes to Policy"], ["14", "Contact"]] as const;

const focusPolicySection = (number: string, event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const contents = event.currentTarget.closest<HTMLDetailsElement>('.wv-policy-mobile');
    if (contents?.open) contents.open = false;
    if (!contents && event.detail !== 0) return;
    requestAnimationFrame(() => document.getElementById(`privacy-${number}-heading`)?.focus({ preventScroll: true }));
};

const revealFocusedAdChoice = (event: React.FocusEvent<HTMLAnchorElement>) => {
    const link = event.currentTarget;
    requestAnimationFrame(() => {
        if (!link.isConnected || document.activeElement !== link || !link.matches(':focus-visible')) return;
        const box = link.getBoundingClientRect();
        const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
        const nav = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
        const top = header?.height ? Math.max(0, header.bottom) : 0;
        const bottom = nav?.height ? Math.min(window.innerHeight, nav.top) : window.innerHeight;
        if (bottom <= top || (box.top >= top + 4 && box.bottom <= bottom - 4)) return;
        window.scrollBy({ top: (box.top + box.bottom - top - bottom) / 2, behavior: 'instant' });
    });
};

const Section: React.FC<{ number: string; title: string; children: React.ReactNode }> = ({ number, title, children }) => (
    <section id={`privacy-${number}`} className="wv-policy-section">
        <h2 id={`privacy-${number}-heading`} tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2 font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich mb-4 flex items-baseline gap-3">
            <span className="text-accent font-extrabold text-2xl">{Number(number).toLocaleString()}.</span>
            {title}
        </h2>
        <div className="text-text-body dark:text-dark-text-body leading-relaxed space-y-3 pl-1">
            {children}
        </div>
        <a href="#privacy-contents" aria-label={`Back to contents from ${title}`} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold underline" onClick={event => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            const contents = document.getElementById('privacy-contents');
            const mobileMenu = contents?.querySelector<HTMLDetailsElement>('.wv-policy-mobile');
            const isMobile = !!mobileMenu?.getClientRects().length;
            if (mobileMenu && isMobile) mobileMenu.open = true;
            requestAnimationFrame(() => {
                const target = isMobile ? (event.detail === 0 ? mobileMenu?.querySelector<HTMLElement>(`a[href='#privacy-${number}']`) : null) ?? mobileMenu?.querySelector('summary')
                    : contents?.querySelector<HTMLElement>(`.wv-policy-desktop a[href='#privacy-${number}']`) ?? contents?.querySelector<HTMLElement>('.wv-policy-desktop a');
                target?.focus({ preventScroll: true });
                if (isMobile && event.detail === 0) target?.scrollIntoView({ block: 'center', behavior: 'instant' });
                else if (!isMobile && contents && target) revealPolicyContentsLink(contents, target);
            });
        }}>Back to contents</a>
    </section>
);

const BulletList: React.FC<{ items: React.ReactNode[] }> = ({ items }) => (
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

export const PrivacyPage: React.FC<{ staticOnly?: boolean }> = ({ staticOnly = false }) => {
    usePolicyContentsFocus('privacy-contents');
    const [sectionHash, setSectionHash] = useState('');
    useEffect(() => {
        const synchronizeSection = () => setSectionHash(window.location.hash.replace(/^(#privacy-\d+)-heading$/, '$1'));
        synchronizeSection();
        window.addEventListener('hashchange', synchronizeSection);
        window.addEventListener('wordweft:navigate', synchronizeSection);
        return () => {
            window.removeEventListener('hashchange', synchronizeSection);
            window.removeEventListener('wordweft:navigate', synchronizeSection);
        };
    }, []);
    const { trackEvent } = useAnalytics();
    useEffect(() => { trackEvent('content', 'policy_view', 'privacy'); }, []);
    return (
        <div className="wv-support wv-legal">
            {/* Hero Header */}
            <div className="wv-legal-header">
                <div className="wv-support-shell wv-pagehead">
                    <ReturnNavigation />
                    <p className="wv-eyebrow">WordWeft policies</p>
                    <h1 className="font-sans text-4xl md:text-5xl font-extrabold text-text-rich dark:text-dark-text-rich mb-4 tracking-tight">
                        Privacy Policy
                    </h1>
                    <p className="text-text-body dark:text-dark-text-body text-lg max-w-2xl mx-auto leading-relaxed">
                        This Privacy Policy explains how WordWeft ("we", "us", "platform") collects, uses, stores,
                        shares, and protects your personal information when you use our website or services.
                    </p>
                    <p className="text-text-body dark:text-dark-text-body mt-3 font-medium">
                        By using WordWeft, you agree to this Privacy Policy.
                    </p>
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-4 text-sm text-gray-500 dark:text-gray-400">
                        <div className="ww-policy-badge bg-gray-100 dark:bg-dark-surface-alt px-4 py-2 rounded-full">
                            <span>Last Updated: </span>
                            <time dateTime="2026-02-15" className="font-semibold text-text-rich dark:text-dark-text-rich">February 15, 2026</time>
                        </div>
                        <a href="mailto:wordweftstudio@gmail.com" className="ww-policy-badge inline-flex min-h-11 max-w-full flex-wrap items-center justify-center gap-x-1 rounded-full bg-gray-100 px-4 py-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:bg-dark-surface-alt">
                            <span>Contact:</span> <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">wordweftstudio@gmail.com</span>
                        </a>
                    </div>
                </div>
            </div>

            {/* Content */}
            <div className="wv-support-shell wv-legal-layout">
                <aside id="privacy-contents" tabIndex={-1} aria-label="Privacy policy contents" className="wv-policy-nav scroll-mt-32 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                    <nav className="wv-policy-desktop" aria-label="On this page"><h2>On this page</h2><ol>{policySections.map(([number, title]) => <li key={number}><a href={`#privacy-${number}${staticOnly ? "-heading" : ""}`} aria-current={sectionHash === `#privacy-${number}` ? 'location' : undefined} className={sectionHash === `#privacy-${number}` ? 'font-bold underline underline-offset-4' : undefined} onClick={event => focusPolicySection(number, event)}>{Number(number).toLocaleString()}. {title}</a></li>)}</ol></nav>
                    <details className="wv-policy-mobile" onKeyDown={event => {
                        if (event.defaultPrevented || event.key !== 'Escape' || !event.currentTarget.open ||
                            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        closeDisclosureAndRevealSummary(event.currentTarget);
                    }}><summary>On this page <span className="font-normal">({(policySections.length).toLocaleString()} sections)</span></summary><nav aria-label="On this page"><ol>{policySections.map(([number, title]) => <li key={number}><a href={`#privacy-${number}${staticOnly ? "-heading" : ""}`} aria-current={sectionHash === `#privacy-${number}` ? 'location' : undefined} className={sectionHash === `#privacy-${number}` ? 'font-bold underline underline-offset-4' : undefined} onClick={event => focusPolicySection(number, event)}>{Number(number).toLocaleString()}. {title}</a></li>)}</ol></nav></details>
                </aside>
                <article className="wv-policy-prose">

                <Section number="1" title="What Data We Collect">
                    <SubSection title="A. Account Information">
                        <p>When you create an account, we collect:</p>
                        <BulletList items={[
                            "Username",
                            "Email address",
                            "Password (encrypted — we never store plain text passwords)",
                            "Display name",
                            "Profile bio",
                            "Profile image",
                            "Social links (optional)",
                            "Country (optional)"
                        ]} />
                    </SubSection>

                    <SubSection title="B. Usage & Reading Activity">
                        <p>To operate platform features, we collect:</p>
                        <BulletList items={[
                            "Stories you read and chapters opened",
                            "Reading time and scroll depth",
                            "Bookmarks, likes, follows, and comments",
                            "Search queries and tags interacted with",
                            "Library shelves",
                            "Writing drafts & published content"
                        ]} />
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 italic">
                            This is required for features like progress tracking, recommendations, and analytics.
                        </p>
                    </SubSection>

                    <SubSection title="C. Device & Technical Data">
                        <p>Automatically collected:</p>
                        <BulletList items={[
                            "IP address",
                            "Browser type and device type",
                            "Operating system",
                            "Session timestamps",
                            "Cookies",
                            "Crash logs and performance logs"
                        ]} />
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 italic">
                            Used only for security, debugging, and abuse prevention.
                        </p>
                    </SubSection>

                    <SubSection title="D. Payments & Monetization (Future)">
                        <p>Payment processing is handled by third-party processors.</p>
                        <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800/40 rounded-xl p-4 mt-2">
                            <p className="text-sm font-medium text-green-800 dark:text-green-300 mb-2">We do NOT store:</p>
                            <BulletList items={["Card numbers", "CVV", "Bank credentials"]} />
                        </div>
                        <p className="mt-3">We may store:</p>
                        <BulletList items={[
                            "Transaction ID",
                            "Payout amount",
                            "Tax information (if required by law)"
                        ]} />
                    </SubSection>

                    <SubSection title="E. Communications">
                        <p>If you contact us or other users, we may collect:</p>
                        <BulletList items={[
                            "Support messages",
                            "Moderation reports",
                            "Appeal requests",
                            "Notifications"
                        ]} />
                    </SubSection>
                </Section>

                <Section number="2" title="How We Use Your Data">
                    <SubSection title="Platform Operation">
                        <BulletList items={[
                            "Login authentication",
                            "Saving drafts",
                            "Syncing reading progress",
                            "Showing libraries & shelves",
                            "Displaying comments"
                        ]} />
                    </SubSection>
                    <SubSection title="Safety & Abuse Prevention">
                        <BulletList items={[
                            "Detect spam accounts and bots",
                            "Prevent fraud",
                            "Enforce content rules"
                        ]} />
                    </SubSection>
                    <SubSection title="Improvements">
                        <BulletList items={[
                            "Performance optimization",
                            "Bug fixing",
                            "Feature usage analytics"
                        ]} />
                    </SubSection>
                    <SubSection title="Communication">
                        <BulletList items={[
                            "Security alerts",
                            "Account notices",
                            "Optional newsletters"
                        ]} />
                    </SubSection>
                    <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/40 rounded-xl p-4 mt-4">
                        <p className="text-sm font-medium text-blue-800 dark:text-blue-300">
                            🔒 We do NOT sell personal data to advertisers.
                        </p>
                    </div>
                </Section>

                <Section number="3" title="Cookies & Advertising Partners">
                    <p>We use cookies and similar technologies to:</p>
                    <BulletList items={[
                        "Keep you securely logged in",
                        "Remember theme and reading preferences",
                        "Prevent spam and protect site security",
                        "Serve relevant advertisements and measure ad performance"
                    ]} />

                    <SubSection title="Google AdSense & Third-Party Advertising Cookies">
                        <p className="mt-2 text-sm text-text-body dark:text-dark-text-body leading-relaxed">
                            WordWeft partners with third-party advertising networks, including <strong>Google AdSense</strong>, to serve advertisements on certain pages of the platform.
                        </p>
                        <BulletList items={[
                            "Third-party vendors, including Google, use cookies to serve ads based on a user's prior visits to WordWeft or other websites on the Internet.",
                            "Google's use of advertising cookies enables it and its partners to serve ads to users based on their visit to WordWeft and/or other sites across the Web.",
                            <>To opt out of personalized advertising, visit <a href="https://adssettings.google.com/partnerads" target="_blank" rel="noopener noreferrer" aria-describedby="privacy-ad-choice-link-help" onFocus={revealFocusedAdChoice} className="font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2 dark:text-[var(--ww-brand)] max-[600px]:inline-flex max-[600px]:min-h-11 max-[600px]:min-w-11 max-[600px]:max-w-full max-[600px]:items-center [overflow-wrap:anywhere]">Google’s partner ad settings</a> or use <a href="https://optout.aboutads.info/" target="_blank" rel="noopener noreferrer" aria-describedby="privacy-ad-choice-link-help" onFocus={revealFocusedAdChoice} className="font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2 dark:text-[var(--ww-brand)] max-[600px]:inline-flex max-[600px]:min-h-11 max-[600px]:min-w-11 max-[600px]:max-w-full max-[600px]:items-center [overflow-wrap:anywhere]">WebChoices</a> for participating companies. <span id="privacy-ad-choice-link-help">Both links open in a new tab.</span></>
                        ]} />
                    </SubSection>

                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        You can also adjust your browser settings to decline all cookies, but some core features of the platform may not function properly without cookies enabled.
                    </p>
                </Section>

                <Section number="4" title="Content Visibility & Public Data">
                    <p>Information visible to other users:</p>
                    <BulletList items={[
                        "Username",
                        "Profile picture",
                        "Bio",
                        "Published stories",
                        "Comments",
                        "Follower counts"
                    ]} />
                    <p className="mt-3 font-medium text-text-rich dark:text-dark-text-rich">Private data is never publicly displayed.</p>
                </Section>

                <Section number="5" title="Data Sharing">
                    <p>We only share data with:</p>
                    <SubSection title="Service Providers">
                        <BulletList items={[
                            "Hosting servers",
                            "Database providers",
                            "Email services",
                            "Payment processors"
                        ]} />
                        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 italic">Only the minimum required data is shared.</p>
                    </SubSection>
                    <SubSection title="Legal Requirements">
                        <p>We may disclose data if required by:</p>
                        <BulletList items={[
                            "Court order",
                            "Law enforcement",
                            "Legal compliance"
                        ]} />
                    </SubSection>
                </Section>

                <Section number="6" title="User Content Responsibility">
                    <p>Content you publish is public. You are responsible for not sharing:</p>
                    <BulletList items={[
                        "Personal addresses",
                        "Private contacts",
                        "Confidential documents"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        We are not responsible for data you voluntarily publish.
                    </p>
                </Section>

                <Section number="7" title="Data Retention">
                    <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-dark-border mt-2">
                        <table className="w-full text-sm max-[300px]:table-fixed max-[300px]:[overflow-wrap:anywhere] max-[300px]:[&_th]:px-2 max-[300px]:[&_td]:px-2">
                            <thead>
                                <tr className="bg-gray-50 dark:bg-dark-surface-alt">
                                    <th className="text-left px-4 py-3 font-semibold text-text-rich dark:text-dark-text-rich">Data Type</th>
                                    <th className="text-left px-4 py-3 font-semibold text-text-rich dark:text-dark-text-rich">Duration</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-dark-border">
                                <tr><td className="px-4 py-3">Account</td><td className="px-4 py-3">Until deletion</td></tr>
                                <tr><td className="px-4 py-3">Drafts</td><td className="px-4 py-3">Until deleted</td></tr>
                                <tr><td className="px-4 py-3">Logs</td><td className="px-4 py-3">Up to 12 months</td></tr>
                                <tr><td className="px-4 py-3">Payments</td><td className="px-4 py-3">As required by law</td></tr>
                                <tr><td className="px-4 py-3">Backups</td><td className="px-4 py-3">Up to 90 days</td></tr>
                            </tbody>
                        </table>
                    </div>
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Deleted content may remain temporarily in backups.
                    </p>
                </Section>

                <AdUnit format="article" />

                <Section number="8" title="Account Deletion">
                    <p>You may request deletion anytime. After deletion:</p>
                    <BulletList items={[
                        "Profile removed",
                        "Private data erased",
                        "Content anonymized or deleted"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Some data may be retained for fraud prevention and legal compliance.
                    </p>
                    <p className="mt-1"><a href="#privacy-14-heading" className="inline-flex min-h-11 items-center text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Contact us about account deletion</a></p>
                </Section>

                <Section number="9" title="Security Measures">
                    <p>We use:</p>
                    <BulletList items={[
                        "Encrypted passwords",
                        "HTTPS encryption",
                        "Access control",
                        "Abuse detection",
                        "Rate limiting"
                    ]} />
                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 rounded-xl p-4 mt-3">
                        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                            ⚠️ However, no internet service is 100% secure.
                        </p>
                    </div>
                </Section>

                <Section number="10" title="Children's Privacy">
                    <p><strong className="text-text-rich dark:text-dark-text-rich">Users under 13 are not allowed.</strong></p>
                    <p>If detected:</p>
                    <BulletList items={[
                        "Account removed",
                        "Data deleted"
                    ]} />
                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                        Parents may contact us for removal at <a href="mailto:wordweftstudio@gmail.com" className="text-accent hover:underline">wordweftstudio@gmail.com</a>.
                    </p>
                </Section>

                <Section number="11" title="International Users">
                    <p>Your data may be stored on servers outside your country.</p>
                    <p>By using WordWeft, you consent to cross-border data processing.</p>
                </Section>

                <Section number="12" title="Your Rights">
                    <p>You may request:</p>
                    <BulletList items={[
                        "Access to your data",
                        "Correction of inaccuracies",
                        "Deletion of your data",
                        "Restriction of processing"
                    ]} />
                    <div className="bg-accent/5 border border-accent/20 rounded-xl p-4 mt-3">
                        <p className="font-medium text-text-rich dark:text-dark-text-rich">
                            📧 Contact: <a href="mailto:wordweftstudio@gmail.com" className="text-accent hover:underline">wordweftstudio@gmail.com</a>
                        </p>
                    </div>
                </Section>

                <Section number="13" title="Changes to Policy">
                    <p>We may update this policy at any time. Major changes will be notified.</p>
                    <p className="font-medium text-text-rich dark:text-dark-text-rich">Continued use constitutes acceptance.</p>
                </Section>

                <Section number="14" title="Contact">
                    <div className="bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-xl p-5 space-y-2">
                        <p className="font-medium text-text-rich dark:text-dark-text-rich">
                            🔐 Privacy inquiries: <a href="mailto:wordweftstudio@gmail.com" className="text-accent hover:underline">wordweftstudio@gmail.com</a>
                        </p>
                        <p className="font-medium text-text-rich dark:text-dark-text-rich">
                            ⚖️ Legal: <a href="mailto:wordweftstudio@gmail.com" className="text-accent hover:underline">wordweftstudio@gmail.com</a>
                        </p>
                    </div>
                </Section>

                <AdUnit format="horizontal" />

                </article>
            </div>

            <Footer />
        </div>
    );
};
