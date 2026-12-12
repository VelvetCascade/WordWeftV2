/** Reveal readable content without putting its top behind fixed Reader controls. */
export function revealReaderBlock(block: HTMLElement, precedingControl?: HTMLElement) {
    const reader = block.closest('.reader-experience');
    const header = reader?.querySelector('.reader-header');
    const dock = reader?.querySelector('.reader-dock');
    const visible = (element: Element | null | undefined): element is Element => !!element
        && getComputedStyle(element).visibility === 'visible'
        && !!element.getClientRects().length;
    const top = Math.max(0, visible(header) ? header.getBoundingClientRect().bottom : 0) + 8;
    const bottom = Math.min(window.innerHeight, visible(dock) ? dock.getBoundingClientRect().top : window.innerHeight);
    const bounds = block.getBoundingClientRect();
    if (precedingControl) {
        const control = precedingControl.getBoundingClientRect();
        const contentBottom = bounds.top + Math.min(bounds.height, 40);
        if (control.top >= top && contentBottom <= bottom) return;
        const enoughRoom = contentBottom - control.top <= bottom - top;
        if (enoughRoom || control.top < top || control.bottom > bottom) {
            window.scrollBy({ top: control.top - top, behavior: 'instant' });
        }
        return;
    }
    if (bounds.top < top || bounds.top + Math.min(bounds.height, 48) > bottom) {
        window.scrollBy({ top: bounds.top - top, behavior: 'instant' });
    }
}
