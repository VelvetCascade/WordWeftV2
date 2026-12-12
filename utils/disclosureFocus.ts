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
