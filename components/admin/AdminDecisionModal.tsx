import React, { useLayoutEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useDialog } from '../../hooks/useDialog';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import {
  moderateAdminStory, moderateAdminUser,
  type AdminModerationDecision, type AdminModerationResult,
} from '../../api/adminConsole';

export type AdminActionTarget = {
  kind: 'USER' | 'BOOK'; id: string; label: string;
  action: AdminModerationDecision['action']; reportId?: string; authorName?: string; memberEmail?: string;
};

const inputLimits = { reason: 1000, note: 2000 } as const;
const expectedDecisionState = { SUSPEND: 'SUSPENDED', REINSTATE: 'ACTIVE', REMOVE: 'REMOVED', RESTORE: 'AVAILABLE' } as const;
type DecisionInput = keyof typeof inputLimits;

export const AdminDecisionModal: React.FC<{
  target: AdminActionTarget; onClose: () => void;
  onComplete: (result: AdminModerationResult) => void;
}> = ({ target, onClose, onComplete }) => {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [pasteExcess, setPasteExcess] = useState<Record<DecisionInput, number>>({ reason: 0, note: 0 });
  const updatePasteExcess = (field: DecisionInput, excess: number) =>
    setPasteExcess(current => current[field] === excess ? current : { ...current, [field]: excess });
  const guardPaste = (field: DecisionInput) => (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const input = event.currentTarget;
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const selected = input.selectionEnd - input.selectionStart;
    const excess = Math.max(0, input.value.length - selected + text.length - inputLimits[field]);
    if (excess) event.preventDefault();
    updatePasteExcess(field, excess);
  };
  const dismissPasteWarning = (field: DecisionInput) => (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!pasteExcess[field] || event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    updatePasteExcess(field, 0);
  };
  const pasteWarning = (field: DecisionInput) => pasteExcess[field] > 0 && (
    <small id={`ac-decision-${field}-paste`} role="status">
      Nothing was pasted. The {field === 'reason' ? 'reason' : 'case note'} can be up to {inputLimits[field].toLocaleString()} characters.
      Shorten the text by {pasteExcess[field].toLocaleString()} {pasteExcess[field] === 1 ? 'character' : 'characters'} and try again.
    </small>
  );
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const keyboardSubmitOrigin = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (saving || !error) return;
    const origin = keyboardSubmitOrigin.current;
    keyboardSubmitOrigin.current = null;
    const warning = errorRef.current;
    if (!origin || !warning || (document.activeElement !== origin && document.activeElement !== document.body)) return;
    warning.focus({ preventScroll: true });
    const pane = warning.closest<HTMLElement>('.ac-dialog');
    if (!pane) return;
    const frame = pane.getBoundingClientRect();
    const header = pane.querySelector<HTMLElement>('.ac-dialog-header');
    const pinnedBottom = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : frame.top;
    const top = Math.max(frame.top + pane.clientTop, pinnedBottom) + 4;
    const bottom = frame.bottom - 4;
    const box = warning.getBoundingClientRect();
    const delta = box.top < top || box.height > bottom - top ? box.top - top : Math.max(0, box.bottom - bottom);
    if (delta) pane.scrollBy({ top: delta, behavior: 'instant' });
  }, [error, saving]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const discardOrigin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
  const restoreFocusIfLost = (element: HTMLElement | null) => requestAnimationFrame(() => {
    if (element?.isConnected && document.activeElement === document.body) element.focus({ preventScroll: true });
  });
  const requestClose = () => {
    if (saving || confirmDiscard) return;
    if (!reason.trim() && !note.trim()) { onClose(); return; }
    discardOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmDiscard(true);
  };
  const dialogRef = useDialog(true, requestClose, !saving);
  const isRemoval = target.action === 'REMOVE' || target.action === 'SUSPEND';
  const markUnconfirmed = () => {
    setUnconfirmed(true);
    setError('WordWeft couldn’t verify this action. Your draft is still here. Check the current status before making another decision.');
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || confirmDiscard || unconfirmed || reason.trim().length < 10) return;
    setSaving(true); setError('');
    const payload: AdminModerationDecision = {
      action: target.action, reason: reason.trim(), note: note.trim(),
      ...(target.reportId ? { reportId: target.reportId } : {}),
    };
    try {
      const result = await (target.kind === 'USER'
        ? moderateAdminUser(target.id, payload)
        : moderateAdminStory(target.id, payload));
      if (result?.targetType !== target.kind || result.targetId !== target.id || result.action !== target.action ||
        result.state !== expectedDecisionState[target.action] || typeof result.auditRecorded !== 'boolean') {
        markUnconfirmed();
        return;
      }
      onComplete(result);
    } catch (cause) {
      // A dropped connection or unreadable response does not tell us whether the action was applied.
      if (cause instanceof TypeError || cause instanceof SyntaxError) markUnconfirmed();
      else setError(cause instanceof Error ? cause.message : 'The action could not be saved.');
    } finally { setSaving(false); }
  };
  return <><div className="ac-dialog-backdrop" inert={confirmDiscard || undefined} onMouseDown={event => {
    if (event.target === event.currentTarget) requestClose();
  }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ac-decision-heading" aria-describedby="ac-decision-target" className="ac-dialog">
      <header className="ac-dialog-header"><div><span className="ac-kicker">ADMINISTRATOR ACTION</span>
        <h2 id="ac-decision-heading" tabIndex={-1} data-dialog-focus-if-clipped>{target.action === 'SUSPEND' ? 'Suspend member' :
          target.action === 'REINSTATE' ? 'Reinstate member' :
          target.action === 'REMOVE' ? 'Remove story from public view' : 'Restore story visibility'}</h2>
      </div><button type="button" className="ac-dialog-close" aria-label="Close dialog" onClick={requestClose} disabled={saving}><X size={19} /></button></header>
      <p id="ac-decision-target" className="ac-dialog-target [overflow-wrap:anywhere]">{target.kind === 'BOOK' ? 'Story' : 'Account'}: <strong><bdi dir="auto">{target.label}</bdi></strong>
        {target.kind === 'BOOK' && <>
          {' '}<span className="block font-normal">{target.authorName ? <>Author: <bdi dir="auto">{target.authorName}</bdi></> : 'Author unavailable'}</span>
          {' '}<span className="block font-normal">Story ID: <bdi dir="ltr">{target.id}</bdi></span>
        </>}
        {target.kind === 'USER' && <>
          {target.memberEmail && target.memberEmail !== target.label && <>{' '}<span className="block font-normal">Email: <bdi dir="ltr">{target.memberEmail}</bdi></span></>}
          {' '}<span className="block font-normal">Account ID: <bdi dir="ltr">{target.id}</bdi></span>
        </>}
      </p>
      <div className="ac-dialog-explainer">
        {isRemoval ? <AlertTriangle size={21} /> : <CheckCircle2 size={21} />}
        <p>{target.action === 'SUSPEND' ? 'This person will be signed out and unable to log in. Their books and content are not deleted.'
          : target.action === 'REINSTATE' ? 'This restores account sign-in access. Any separately removed stories stay removed.'
          : target.action === 'REMOVE' ? 'The story becomes unavailable to readers, but its manuscripts and history are retained for review.'
          : 'The story becomes visible again according to its existing publication settings.'}</p>
      </div>
      <form onSubmit={event => void submit(event)} className="ac-decision-form" onFocus={event => {
        const control = event.target;
        const pane = dialogRef.current;
        const header = pane?.querySelector<HTMLElement>('.ac-dialog-header');
        if (!pane || !header || !control.matches('button, textarea') || getComputedStyle(header).position !== 'sticky') return;
        // Native focus scrolling doesn't account for the sticky heading covering the control.
        requestAnimationFrame(() => {
          if (document.activeElement !== control || !control.matches(':focus-visible')) return;
          const visibleTop = header.getBoundingClientRect().bottom + 4;
          const controlTop = control.getBoundingClientRect().top;
          if (controlTop < visibleTop) pane.scrollBy({ top: controlTop - visibleTop, behavior: 'instant' });
        });
      }}>
        <label htmlFor="ac-decision-reason">Reason for this action <strong>Required</strong></label>
        <textarea id="ac-decision-reason" dir="auto" className="text-start [unicode-bidi:plaintext]" aria-describedby={pasteExcess.reason ? 'ac-decision-reason-help ac-decision-reason-paste' : 'ac-decision-reason-help'} data-dialog-focus minLength={10} maxLength={inputLimits.reason} required
          readOnly={saving} value={reason} onPaste={guardPaste('reason')} onKeyDown={dismissPasteWarning('reason')} onChange={event => { setReason(event.target.value); updatePasteExcess('reason', 0); }}
          placeholder="Describe the policy issue, evidence, or reason for reversal." />
        <small id="ac-decision-reason-help">Enter at least 10 characters. The reason is saved in the moderation history.</small>
        {pasteWarning('reason')}
        <label htmlFor="ac-decision-note">Internal case note <span>Optional · admin-only</span></label>
        <textarea id="ac-decision-note" dir="auto" className="text-start [unicode-bidi:plaintext]" aria-describedby={pasteExcess.note ? 'ac-decision-note-help ac-decision-note-paste' : 'ac-decision-note-help'} readOnly={saving} value={note} maxLength={inputLimits.note}
          onPaste={guardPaste('note')} onKeyDown={dismissPasteWarning('note')} onChange={event => { setNote(event.target.value); updatePasteExcess('note', 0); }}
          placeholder="Additional context for other administrators reviewing this action…" />
        <small id="ac-decision-note-help">This note goes in the admin moderation log. No email is sent.</small>
        {pasteWarning('note')}
        {saving && <small id="ac-decision-pending-draft" role="status">Applying this action with the reason and note shown. You can edit them if it fails.</small>}
        {error && <p ref={errorRef} tabIndex={-1} id="ac-decision-save-error" className="ac-decision-error focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">{error}</p>}
        <div className="ac-dialog-actions">
          <button type="button" onClick={requestClose} disabled={saving}>Cancel</button>
          <button type="submit" onClick={event => { if (!saving) keyboardSubmitOrigin.current = event.detail === 0 ? event.currentTarget : null; }} className={`${isRemoval ? 'ac-danger' : 'ac-primary'} aria-busy:cursor-wait aria-busy:opacity-50`}
            disabled={unconfirmed || reason.trim().length < 10} aria-disabled={saving || undefined} aria-busy={saving || undefined}
            aria-describedby={saving ? 'ac-decision-pending-draft' : error ? 'ac-decision-save-error' : undefined}>
            {saving ? 'Applying action…' : target.action === 'SUSPEND' ? 'Suspend member'
              : target.action === 'REINSTATE' ? 'Reinstate member'
              : target.action === 'REMOVE' ? 'Remove from public view' : 'Restore story'}
          </button>
        </div>
      </form>
    </div>
  </div>
  <div className="ac-draft-discard-layer"><ConfirmDialog
    isOpen={confirmDiscard}
    title="Discard this moderation draft?"
    message={unconfirmed
      ? 'Closing removes the reason and any internal note you typed here. WordWeft hasn’t confirmed whether the action was applied.'
      : 'Closing removes the reason and any internal note you typed here. No moderation action will be applied.'}
    cancelLabel="Keep editing"
    confirmLabel="Discard draft"
    tone="warning"
    onCancel={() => { setConfirmDiscard(false); restoreFocusIfLost(discardOrigin.current); }}
    onConfirm={() => { onClose(); restoreFocusIfLost(opener.current); }}
  /></div>
  </>;
};
