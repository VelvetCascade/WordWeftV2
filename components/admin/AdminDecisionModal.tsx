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
  action: AdminModerationDecision['action']; reportId?: string;
};

export const AdminDecisionModal: React.FC<{
  target: AdminActionTarget; onClose: () => void;
  onComplete: (result: AdminModerationResult) => void;
}> = ({ target, onClose, onComplete }) => {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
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
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || confirmDiscard || reason.trim().length < 10) return;
    setSaving(true); setError('');
    const payload: AdminModerationDecision = {
      action: target.action, reason: reason.trim(), note: note.trim(),
      ...(target.reportId ? { reportId: target.reportId } : {}),
    };
    try {
      const result = await (target.kind === 'USER'
        ? moderateAdminUser(target.id, payload)
        : moderateAdminStory(target.id, payload));
      onComplete(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The action could not be saved.');
    } finally { setSaving(false); }
  };
  return <><div className="ac-dialog-backdrop" inert={confirmDiscard || undefined} onMouseDown={event => {
    if (event.target === event.currentTarget) requestClose();
  }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ac-decision-heading" className="ac-dialog">
      <header className="ac-dialog-header"><div><span className="ac-kicker">ADMINISTRATOR ACTION</span>
        <h2 id="ac-decision-heading" tabIndex={-1} data-dialog-focus-if-clipped>{target.action === 'SUSPEND' ? 'Suspend member' :
          target.action === 'REINSTATE' ? 'Reinstate member' :
          target.action === 'REMOVE' ? 'Remove story from public view' : 'Restore story visibility'}</h2>
      </div><button type="button" className="ac-dialog-close" aria-label="Close dialog" onClick={requestClose} disabled={saving}><X size={19} /></button></header>
      <p className="ac-dialog-target">{target.kind === 'BOOK' ? 'Story' : 'Account'}: <strong><bdi dir="auto">{target.label}</bdi></strong></p>
      <div className="ac-dialog-explainer">
        {isRemoval ? <AlertTriangle size={21} /> : <CheckCircle2 size={21} />}
        <p>{target.action === 'SUSPEND' ? 'This person will be signed out and unable to log in. Their books and content are not deleted.'
          : target.action === 'REINSTATE' ? 'This restores account sign-in access. Any separately removed stories stay removed.'
          : target.action === 'REMOVE' ? 'The story becomes unavailable to readers, but its manuscripts and history are retained for review.'
          : 'The story becomes visible again according to its existing publication settings.'}</p>
      </div>
      <form onSubmit={event => void submit(event)} className="ac-decision-form">
        <label htmlFor="ac-decision-reason">Reason for this action <strong>Required</strong></label>
        <textarea id="ac-decision-reason" aria-describedby="ac-decision-reason-help" data-dialog-focus minLength={10} maxLength={1000} required
          value={reason} onChange={event => setReason(event.target.value)}
          placeholder="Describe the policy issue, evidence, or reason for reversal." />
        <small id="ac-decision-reason-help">Enter at least 10 characters. The reason is saved in the moderation history.</small>
        <label htmlFor="ac-decision-note">Internal case note <span>Optional · admin-only</span></label>
        <textarea id="ac-decision-note" aria-describedby="ac-decision-note-help" value={note} maxLength={2000}
          onChange={event => setNote(event.target.value)}
          placeholder="Additional context for other administrators reviewing this action…" />
        <small id="ac-decision-note-help">This note goes in the admin moderation log. No email is sent.</small>
        {error && <p id="ac-decision-save-error" className="ac-decision-error" role="alert">{error}</p>}
        <div className="ac-dialog-actions">
          <button type="button" onClick={requestClose} disabled={saving}>Cancel</button>
          <button type="submit" className={`${isRemoval ? 'ac-danger' : 'ac-primary'} aria-busy:cursor-wait aria-busy:opacity-50`}
            disabled={reason.trim().length < 10} aria-disabled={saving || undefined} aria-busy={saving || undefined}
            aria-describedby={error ? 'ac-decision-save-error' : undefined}>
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
    message="Closing removes the reason and any internal note you typed here. No moderation action will be applied."
    cancelLabel="Keep editing"
    confirmLabel="Discard draft"
    tone="warning"
    onCancel={() => { setConfirmDiscard(false); restoreFocusIfLost(discardOrigin.current); }}
    onConfirm={() => { onClose(); restoreFocusIfLost(opener.current); }}
  /></div>
  </>;
};
