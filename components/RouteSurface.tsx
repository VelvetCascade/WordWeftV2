import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { consumeNavigationScroll, isNavigationLocked, revealNavigationResultLabel } from '../utils/navigation';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isPageAssetFailure, recoverPageLoad } from '../utils/pageLoadRecovery';
import { createPageErrorDetails, retainPageError, type PageErrorDetails } from '../utils/pageErrorDetails';
import { recentInteractions } from '../utils/reliabilityDiagnostics';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import '../styles/recovery.css';

/** Wait for lazy content before moving focus or restoring a catalogue position. */
export const RouteSurface: React.FC<{ children: React.ReactNode; reader?: boolean }> = ({ children, reader }) => {
  const ref = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<{ x: number; y: number } | null | undefined>(undefined);
  useEffect(() => {
    // Strict Mode repeats effect setup. Keep the consumed destination across
    // that replay so a restored position cannot become a new-page scroll.
    // The Reader waits for the exact chapter before restoring its own history position.
    if (reader) return;
    const position = scrollRef.current === undefined
      ? (scrollRef.current = consumeNavigationScroll()) : scrollRef.current;
    let settled = false;
    let interacted = false;
    let observer: MutationObserver | undefined;
    const preserveInteraction = () => { interacted = true; settled = true; observer?.disconnect(); };
    // Lazy content can arrive after someone has reached a notification, search or menu.
    // Keep their chosen focus and scroll position rather than moving them again.
    document.addEventListener('focusin', preserveInteraction, true);
    document.addEventListener('pointerdown', preserveInteraction, true);
    document.addEventListener('keydown', preserveInteraction, true);
    document.addEventListener('wheel', preserveInteraction, { capture: true, passive: true });
    const apply = () => {
      if (settled) return;
      if (interacted) { settled = true; return; }
      // A skeleton can already be tall enough for the saved position. Restore
      // against the real content instead, so replacing it cannot shift Back.
      if (ref.current?.querySelector('[data-route-loading="true"]')) return;
      if (position) {
        const lastScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        // Static pages already have all their content once the heading renders.
        // A taller window can make the old position unreachable; return to the
        // nearest position instead of waiting for content that won't arrive.
        const staticPageReady = /^\/(?:about|privacy|safety|terms)\/?$/.test(window.location.pathname)
          && !!ref.current?.querySelector('h1');
        if (lastScrollY < position.y && !staticPageReady) return;
        window.scrollTo(position.x, Math.min(position.y, lastScrollY)); settled = true; observer?.disconnect();
      } else {
        const { pathname, hash } = window.location;
        // Static Privacy contents deep-link to focusable heading IDs. Keep those
        // shared links valid after JavaScript replaces the static markup.
        const policyHash = pathname === '/privacy' ? hash.replace(/^(#privacy-(?:[1-9]|1[0-4]))-heading$/, '$1') : hash;
        const policyFragment = (pathname === '/safety' && /^#safety-(?:[1-9]|1[0-6])$/.test(policyHash))
          || (pathname === '/privacy' && /^#privacy-(?:[1-9]|1[0-4])$/.test(policyHash))
          || (pathname === '/terms' && /^#terms-[a-z]+(?:-[a-z]+)*$/.test(policyHash));
        const policySection = policyFragment && !window.history.state?.wordWeftScroll
          ? ref.current?.querySelector<HTMLElement>(`section${policyHash}`) : null;
        const policyHeading = policySection?.querySelector<HTMLElement>('h2[tabindex="-1"]');
        const explicitStoryTab = new URLSearchParams(window.location.search).get('tab');
        const chapterFragment = /^\/book\/[^/]+$/.test(pathname) && hash === '#published-chapters'
          && (explicitStoryTab === null || explicitStoryTab === 'chapters');
        const chapterHeading = chapterFragment
          ? ref.current?.querySelector<HTMLElement>('#published-chapters[tabindex="-1"]') : null;
        const aboutHeading = pathname === '/about' && hash === '#about-origin-summary'
          ? ref.current?.querySelector<HTMLElement>('summary#about-origin-summary') : null;
        const contactHeading = pathname === '/contact' && hash === '#help-note'
          ? ref.current?.querySelector<HTMLElement>('#help-note[tabindex="-1"]') : null;
        const safetyContactHeading = pathname === '/safety' && hash === '#safety-contact-heading'
          ? ref.current?.querySelector<HTMLElement>('#safety-contact-heading[tabindex="-1"]') : null;
        const guideSection = hash === '#ww-discovery-faq-title' ? '.wv-discovery-faq'
          : hash === '#ww-discovery-steps-title' ? '.wv-discovery-steps' : null;
        const guideHeading = guideSection
          ? ref.current?.querySelector<HTMLElement>(`${guideSection} h2${hash}[tabindex="-1"]`) : null;
        const foundingRequirements = pathname === '/founding-writers' && hash === '#founding-application-requirements'
          ? ref.current?.querySelector<HTMLElement>('#founding-application-requirements[tabindex="-1"]') : null;
        const targetHeading = policyHeading ?? chapterHeading ?? aboutHeading ?? contactHeading ?? safetyContactHeading ?? guideHeading ?? foundingRequirements;
        if (targetHeading) {
          // A fresh tab can process the fragment before the lazy page mounts.
          settled = true;
          observer?.disconnect();
          const requirementsDisclosure = foundingRequirements?.closest<HTMLDetailsElement>('.fw-program-details');
          if (requirementsDisclosure) requirementsDisclosure.open = true;
          (policySection ?? targetHeading).scrollIntoView({ block: contactHeading ? 'center' : 'start', behavior: 'instant' });
          targetHeading.focus({ preventScroll: true });
          return;
        }
        window.scrollTo(0, 0);
        const heading = ref.current?.querySelector<HTMLElement>('h1');
        if (heading) {
          heading.tabIndex = -1;
          const state = readHistoryState();
          const keyboardStoryReturn = state.wordWeftKeyboardStoryReturn;
          const revealStory = keyboardStoryReturn?.path === pathname && keyboardStoryReturn.entry === state.wordWeftEntryId;
          if (revealStory) updateHistoryState({ wordWeftKeyboardStoryReturn: undefined });
          heading.focus({ preventScroll: true });
          if (revealStory) revealNavigationResultLabel(heading, heading, true);
          settled = true;
          observer?.disconnect();
        }
      }
    };
    const frame = requestAnimationFrame(apply);
    observer = new MutationObserver(apply);
    if (ref.current) observer.observe(ref.current, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame); observer?.disconnect();
      document.removeEventListener('focusin', preserveInteraction, true);
      document.removeEventListener('pointerdown', preserveInteraction, true);
      document.removeEventListener('keydown', preserveInteraction, true);
      document.removeEventListener('wheel', preserveInteraction, true);
    };
  }, [reader]);
  return <div ref={ref} className="v2-route-surface">{children}</div>;
};

const ErrorRecovery: React.FC<{ details: PageErrorDetails | null; assetFailure: boolean; onRetry: () => void }> = ({ details, assetFailure, onRetry }) => {
  const [copyStatus, setCopyStatus] = useState('');
  const recoveryHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) recoveryHeading.current?.focus({ preventScroll: true });
  }, []);
  const [copying, setCopying] = useState(false);
  const copyInFlight = useRef(false);
  const copyButton = useRef<HTMLButtonElement>(null);
  const manualReference = useRef<HTMLInputElement>(null);
  const referenceTrigger = useRef<HTMLButtonElement>(null);
  const referenceInFlight = useRef(false);
  const [referenceStatus, setReferenceStatus] = useState('');
  const [referenceCopying, setReferenceCopying] = useState(false);
  useLayoutEffect(() => {
    const trigger = referenceTrigger.current;
    if (trigger && referenceStatus) revealPlanningFieldFeedback(trigger, 'ww-manual-incident-reference-status');
  }, [referenceStatus]);
  const [showManualReference, setShowManualReference] = useState(false);
  const selectManualReference = () => {
    const field = manualReference.current;
    if (!field || ![document.body, referenceTrigger.current].includes(document.activeElement as HTMLElement)) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    field.select();
  };
  useLayoutEffect(() => { if (showManualReference) selectManualReference(); }, [showManualReference]);
  const copyReference = async () => {
    if (!details || referenceInFlight.current) return;
    referenceInFlight.current = true;
    setReferenceCopying(true);
    setReferenceStatus('Copying incident reference…');
    try {
      await navigator.clipboard.writeText(details.incidentId);
      setShowManualReference(false);
      setReferenceStatus('Incident reference copied. Error details were not copied.');
    } catch {
      setShowManualReference(true);
      setReferenceStatus('Couldn’t copy automatically. Copy just the incident reference from the field below.');
      selectManualReference();
    } finally { referenceInFlight.current = false; setReferenceCopying(false); }
  };
  const copyFallback = useRef<HTMLPreElement>(null);
  const [blockedReload, setBlockedReload] = useState(false);
  const reload = () => {
    if (isNavigationLocked()) {
      setBlockedReload(true);
      window.dispatchEvent(new CustomEvent('wordweft:navigation-blocked', { detail: 'Save your changes before reloading.' }));
      return;
    }
    window.location.reload();
  };
  const copyDetails = async () => {
    if (!details || copyInFlight.current) return;
    copyInFlight.current = true;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(JSON.stringify(details, null, 2));
      setCopyStatus('Error details copied.');
    } catch {
      setCopyStatus('Automatic copy isn’t available. The details below are ready to copy.');
      const target = copyFallback.current;
      const active = document.activeElement;
      if (target && (active === copyButton.current || active === document.body)) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    finally { copyInFlight.current = false; setCopying(false); }
  };
  return <section className="v2-load-state ww-error-recovery" role="alert">
    <h1 ref={recoveryHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Let’s get you back to your story.</h1>
    <p>{assetFailure ? 'The connection interrupted this screen. Reload to load the latest app.' : 'This screen could not open. Try again, or return to your stories.'}</p>
    <div className="v2-hero-actions">
      <button type="button" className="v2-button" onClick={assetFailure ? reload : onRetry}>{assetFailure ? 'Reload screen' : 'Try again'}</button>
      <a href="/category" className="v2-button secondary">Browse stories</a>
      <a href="/contact#help-note" className="v2-button secondary">Contact WordWeft support</a>
      {!assetFailure && <button type="button" className="ww-recovery-reload" onClick={reload}>Reload page</button>}
    </div>
    {blockedReload && <p role="status">The page wasn’t reloaded. Save your changes before reloading.</p>}
    {details && <details className="ww-error-details" onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.currentTarget.open = false;
      const summary = event.currentTarget.querySelector('summary');
      summary?.focus({ preventScroll: true });
      summary?.scrollIntoView({ block: 'nearest' });
    }}><summary>Error details</summary>
      <p>Incident <span className="select-text">{details.incidentId}</span>. The diagnostics include the screen, app version and recent interaction timing. Nothing is sent automatically. Review the details before sharing.</p>
      <button ref={referenceTrigger} type="button" className="v2-button secondary aria-disabled:cursor-wait" aria-busy={referenceCopying || undefined} aria-disabled={referenceCopying || undefined} aria-describedby={referenceStatus ? "ww-manual-incident-reference-status" : undefined} onClick={() => void copyReference()}>Copy incident reference only</button>
      {referenceStatus && <p id="ww-manual-incident-reference-status" role="status">{referenceStatus}</p>}
      {showManualReference && <input ref={manualReference} readOnly value={details.incidentId} aria-label="Incident reference" aria-describedby="ww-manual-incident-reference-status" className="w-full min-w-0 min-h-11 rounded-md border border-current bg-transparent px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" />}
      <button ref={copyButton} type="button" className="v2-button secondary" onClick={() => void copyDetails()} aria-disabled={copying || undefined} aria-busy={copying || undefined}>{copying ? 'Copying error details…' : 'Copy error details'}</button>
      {copyStatus && <p role="status">{copyStatus}</p>}
      <pre ref={copyFallback} tabIndex={0} aria-label="Error details text">{JSON.stringify(details, null, 2)}</pre>
    </details>}
  </section>;
};

export class PageErrorBoundary extends React.Component<{ children: React.ReactNode; route: string; global?: boolean }, {
  failed: boolean; details: PageErrorDetails | null; assetFailure: boolean;
}> {
  state = { failed: false, details: null as PageErrorDetails | null, assetFailure: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidMount() {
    if (this.props.global) {
      window.addEventListener('wordweft:navigate', this.retry);
      window.addEventListener('popstate', this.retry);
      window.addEventListener('hashchange', this.retry);
    }
  }
  componentWillUnmount() {
    window.removeEventListener('wordweft:navigate', this.retry);
    window.removeEventListener('popstate', this.retry);
    window.removeEventListener('hashchange', this.retry);
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const details = createPageErrorDetails(error, info.componentStack || '', {
      route: this.props.global ? window.location.pathname : this.props.route,
      build: import.meta.env.WORDWEFT_BUILD_ID || 'development',
      online: navigator.onLine,
    });
    details.interactions = recentInteractions();
    console.error('WordWeft screen failed:', details);
    try { retainPageError(details, window.sessionStorage); } catch { /* Optional diagnostics only. */ }
    this.setState({ details, assetFailure: isPageAssetFailure(error) });
    recoverPageLoad(error);
  }
  componentDidUpdate(previous: Readonly<{ children: React.ReactNode; route: string }>) {
    if (previous.route !== this.props.route && this.state.failed) this.retry();
  }
  private retry = () => this.setState({ failed: false, details: null, assetFailure: false });
  render() {
    if (this.state.failed) return <ErrorRecovery details={this.state.details} assetFailure={this.state.assetFailure} onRetry={this.retry} />;
    return this.props.children;
  }
}

/** A dismissed/failed optional prompt cannot replace the reader or editor. */
export class OptionalSurfaceBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}
