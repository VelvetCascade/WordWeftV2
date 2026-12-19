import type React from 'react';

/** Reveal readable content without putting its top behind fixed Reader controls. */
export function revealReaderBlock(block: HTMLElement, precedingControl?: HTMLElement, options?: { align: 'nearest' }) {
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
        if (options?.align === 'nearest' && enoughRoom && control.top >= top && contentBottom > bottom) {
            scrollBy(Math.min(contentBottom - bottom + 8, control.top - top));
        } else if (enoughRoom || control.top < top || control.bottom > bottom) {
            scrollBy(control.top - top);
        }
        return;
    }
    if (bounds.top < top || bounds.top + Math.min(bounds.height, 48) > bottom) {
        scrollBy(bounds.top - top);
    }
}

export const revealDisclosureOpening = (paneSelector: string) => (event: React.MouseEvent<HTMLElement>) => {
    const summary = event.currentTarget;
    const details = summary.closest('details');
    const keyboard = event.detail === 0;
    if ((keyboard && document.activeElement !== summary) || !details || details.open) return;
    requestAnimationFrame(() => {
        const paragraph = details.querySelector('p');
        if (!details.open || !paragraph || (keyboard && document.activeElement !== summary)) return;
        const pane = summary.closest<HTMLElement>(paneSelector);
        if (!pane) return;
        const viewport = window.visualViewport;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
        const box = pane.getBoundingClientRect();
        const header = pane.querySelector(':scope > header');
        const stickyEdge = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
        const top = Math.max(viewportTop, box.top + pane.clientTop, stickyEdge) + 8;
        const bottom = Math.min(viewportBottom, box.top + pane.clientTop + pane.clientHeight) - 8;
        const title = summary.getBoundingClientRect();
        const text = paragraph.getBoundingClientRect();
        const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight) || 20;
        const opening = Math.min(text.bottom, text.top + lineHeight * 2);
        const shift = title.top < top || opening - title.top > bottom - top
            ? title.top - top : Math.max(0, opening - bottom);
        if (shift) pane.scrollBy({ top: shift, behavior: 'instant' });
    });
};

