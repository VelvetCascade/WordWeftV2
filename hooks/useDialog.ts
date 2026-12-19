import { useEffect, useRef } from 'react';

const dialogStack: symbol[] = [];
let unlockedOverflow = '';
let unlockedPadding = '';
let unlockedPaddingPriority = '';

/** Keep a sheet keyboard reachable and return focus to the control that opened it. */
export function useDialog(open: boolean, onClose: () => void, dismissible = true) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const identity = Symbol('dialog');
    if (!dialogStack.length) {
      unlockedOverflow = document.body.style.overflow;
      unlockedPadding = document.body.style.getPropertyValue('padding-right');
      unlockedPaddingPriority = document.body.style.getPropertyPriority('padding-right');
      const before = document.documentElement.clientWidth;
      const padding = Number.parseFloat(getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.overflow = 'hidden';
      // Compensate only for width actually released by hiding the scrollbar.
      // A browser with overlay scrollbars or a stable gutter needs no padding.
      const released = document.documentElement.clientWidth - before;
      if (released > 0) document.body.style.setProperty('padding-right', `${padding + released}px`);
    }
    dialogStack.push(identity);
    document.body.style.overflow = 'hidden';
    const controls = () => Array.from(ref.current?.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,details > summary:first-of-type,[tabindex="0"]'
    ) || []).filter(element => {
      if (!element.getClientRects().length || element.closest('[hidden],[inert]')
        || element.matches(':disabled') || (element.hasAttribute('tabindex') && element.tabIndex < 0)) return false;
      // A native summary itself is tabbable even if its disclosure is closed.
      // Other descendants of a closed disclosure are not part of the tab loop.
      for (let closed = element.closest('details:not([open])'); closed;
        closed = closed.parentElement?.closest('details:not([open])') ?? null) {
        if (!closed.querySelector(':scope > summary')?.contains(element)) return false;
      }
      return true;
    });
    const dialog = ref.current;
    const originalMaxHeight = dialog?.style.getPropertyValue('max-height') || '';
    const originalPriority = dialog?.style.getPropertyPriority('max-height') || '';
    const restoreMaxHeight = () => {
      if (originalMaxHeight) dialog?.style.setProperty('max-height', originalMaxHeight, originalPriority);
      else dialog?.style.removeProperty('max-height');
    };
    const updateAvailableHeight = () => {
      if (!dialog) return;
      // Re-read the component's responsive cap instead of enlarging every sheet
      // to the shared viewport limit, or retaining a smaller keyboard-era cap.
      restoreMaxHeight();
      const componentCap = Number.parseFloat(getComputedStyle(dialog).maxHeight);
      const height = window.visualViewport?.height || window.innerHeight;
      const available = Math.max(0, height - 32);
      dialog.style.setProperty('max-height', `${Math.min(Number.isFinite(componentCap) ? componentCap : available, available)}px`);
    };
    updateAvailableHeight();
    window.visualViewport?.addEventListener('resize', updateAvailableHeight);
    window.addEventListener('resize', updateAvailableHeight);
    const frame = requestAnimationFrame(() => {
      const preferred = ref.current?.querySelector<HTMLElement>('[data-dialog-focus]');
      const fallback = dialog?.querySelector<HTMLElement>('[data-dialog-focus-if-clipped]');
      if (preferred && fallback && dialog) {
        const control = preferred.getBoundingClientRect();
        const pane = dialog.getBoundingClientRect();
        if (control.top < pane.top || control.bottom > pane.bottom) {
          fallback.focus({ preventScroll: true });
          return;
        }
      }
      (preferred || controls()[0] || ref.current)?.focus({ preventScroll: true });
    });
    const keydown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== identity || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        if (!event.defaultPrevented && !event.repeat && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && dismissibleRef.current) {
          event.preventDefault();
          closeRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      if (!items.length) { event.preventDefault(); ref.current?.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      const atHeadingFallback = active?.matches('[data-dialog-focus-if-clipped]');
      const withinDialog = ref.current?.contains(active);
      // Programmatically focused headings can precede the first tabbable control.
      const beforeFirst = withinDialog && active && (first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING);
      if (event.shiftKey && (active === first || beforeFirst || atHeadingFallback || !withinDialog)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (active === last || !withinDialog)) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener('resize', updateAvailableHeight);
      window.removeEventListener('resize', updateAvailableHeight);
      restoreMaxHeight();
      document.removeEventListener('keydown', keydown);
      const wasTop = dialogStack[dialogStack.length - 1] === identity;
      const index = dialogStack.indexOf(identity);
      if (index >= 0) dialogStack.splice(index, 1);
      if (!dialogStack.length) {
        document.body.style.overflow = unlockedOverflow;
        if (unlockedPadding) document.body.style.setProperty('padding-right', unlockedPadding, unlockedPaddingPriority);
        else document.body.style.removeProperty('padding-right');
      }
      if (wasTop && trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
