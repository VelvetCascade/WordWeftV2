/** Reveal readable content without putting its top behind fixed Reader controls. */
export function revealReaderBlock(block: HTMLElement, precedingControl?: HTMLElement) {
    // Studio embeds the Reader in a scrollable preview while the page is fixed.
    const preview = block.closest<HTMLElement>('.ww-reading-preview-canvas');
    const previewTop = preview ? preview.getBoundingClientRect().top + preview.clientTop : 0;
    const reader = block.closest('.reader-experience');
    const header = reader?.querySelector('.reader-header');
    const dock = reader?.querySelector('.reader-dock');
    const visible = (element: Element | null | undefined): element is Element => !!element
        && getComputedStyle(element).visibility === 'visible'
        && !!element.getClientRects().length;
    const top = Math.max(previewTop, visible(header) ? header.getBoundingClientRect().bottom : 0) + 8;
    const bottom = Math.min(
        window.innerHeight,
        preview ? previewTop + preview.clientHeight : window.innerHeight,
        visible(dock) ? dock.getBoundingClientRect().top : window.innerHeight
    );
    const scrollBy = (offset: number) => (preview ?? window).scrollBy({ top: offset, behavior: 'instant' });
    const bounds = block.getBoundingClientRect();
    if (precedingControl) {
        const control = precedingControl.getBoundingClientRect();
        const contentBottom = bounds.top + Math.min(bounds.height, 40);
        if (control.top >= top && contentBottom <= bottom) return;
        const enoughRoom = contentBottom - control.top <= bottom - top;
        if (enoughRoom || control.top < top || control.bottom > bottom) {
            scrollBy(control.top - top);
        }
        return;
    }
    if (bounds.top < top || bounds.top + Math.min(bounds.height, 48) > bottom) {
        scrollBy(bounds.top - top);
    }
}
