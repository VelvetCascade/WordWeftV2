import { useEffect } from 'react';

export function closeDisclosureAndRevealSummary(details: HTMLDetailsElement) {
    details.open = false;
    const summary = details.querySelector('summary');
    if (!summary) return;

    summary.focus({ preventScroll: true });
    const bounds = summary.getBoundingClientRect();
    if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
        summary.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
}


// Desktop policy contents scroll independently of the policy page.
export function revealPolicyContentsLink(contents: HTMLElement, link: HTMLElement) {
    if (!contents.contains(link)) return;
    const pane = contents.getBoundingClientRect();
    const target = link.getBoundingClientRect();
    const top = pane.top + contents.clientTop + 4;
    const bottom = pane.top + contents.clientTop + contents.clientHeight - 4;
    const shift = target.top < top ? target.top - top : Math.max(0, target.bottom - bottom);
    if (shift) contents.scrollBy({ top: shift, behavior: 'instant' });
}

// The policy pages show separate versions of the same links on either side of the layout breakpoint.
export function usePolicyContentsFocus(contentsId: string) {
    useEffect(() => {
        const contents = document.getElementById(contentsId);
        if (!contents) return;
        const mobile = contents.querySelector<HTMLDetailsElement>('.wv-policy-mobile');
        const desktop = contents.querySelector<HTMLElement>('.wv-policy-desktop');
        if (!mobile || !desktop) return;

        const layout = window.matchMedia('(max-width: 900px)');
        let lastFocused: HTMLElement | null = null;
        let frame = 0;
        const recordFocus = (event: FocusEvent) => {
            const target = event.target;
            // When a breakpoint hides the focused link the browser may briefly focus the body.
            if (target === document.body && lastFocused && !lastFocused.getClientRects().length) return;
            lastFocused = target instanceof HTMLElement && contents.contains(target) ? target : null;
        };
        const clearOnOutsidePointer = (event: PointerEvent) => {
            if (!(event.target instanceof Node) || !contents.contains(event.target)) lastFocused = null;
        };
        const restoreFocus = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const previous = lastFocused;
                const active = document.activeElement;
                if (!previous?.isConnected || previous.getClientRects().length || (active !== document.body && active !== previous)) return;
                const destination = layout.matches ? mobile : desktop;
                const href = previous.closest('a[href]')?.getAttribute('href');
                const equivalent = href ? Array.from(destination.querySelectorAll<HTMLAnchorElement>('a[href]'))
                    .find(link => link.getAttribute('href') === href) : undefined;
                if (layout.matches && equivalent) mobile.open = true;
                const next = equivalent ?? destination.querySelector<HTMLElement>(layout.matches ? 'summary' : 'a[href]');
                if (next?.getClientRects().length) next.focus();
            });
        };
        document.addEventListener('focusin', recordFocus);
        document.addEventListener('pointerdown', clearOnOutsidePointer, true);
        layout.addEventListener('change', restoreFocus);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('focusin', recordFocus);
            document.removeEventListener('pointerdown', clearOnOutsidePointer, true);
            layout.removeEventListener('change', restoreFocus);
        };
    }, [contentsId]);
}
