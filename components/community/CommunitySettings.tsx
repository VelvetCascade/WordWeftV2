import React, { useState } from 'react';
import * as api from '../../api/community';
import type { CommunityMe, Interest } from '../../types/community';
import { communityError } from '../../utils/community';
import { revealPlanningFieldFeedback } from '../../utils/planningTools';
import { CommunityModal } from './CommunityShared';

export const CommunitySettings: React.FC<{ me: CommunityMe; onSaved: (me: CommunityMe, keyboard: boolean) => void; onClose: () => void }> = ({ me, onSaved, onClose }) => {
  const [interests, setInterests] = useState<Interest[]>(() => Array.isArray(me.interests) ? [...new Set(me.interests)] : []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const saveErrorId = React.useId();
  const saveError = React.useRef<HTMLParagraphElement>(null);
  const saveButton = React.useRef<HTMLButtonElement>(null);
  const saveOrigin = React.useRef<{ trigger: HTMLButtonElement; keyboard: boolean } | null>(null);
  React.useLayoutEffect(() => {
    if (pending || !error) return;
    const origin = saveOrigin.current;
    saveOrigin.current = null;
    const notice = saveError.current;
    const pane = notice?.closest<HTMLElement>('.community-modal');
    const active = document.activeElement;
    if (!origin || !notice || !pane || (active !== origin.trigger && active !== document.body)) return;
    if (origin.keyboard) notice.focus({ preventScroll: true });
    if (document.activeElement instanceof HTMLElement) {
      revealPlanningFieldFeedback(notice, saveErrorId, {
        element: pane, stickyStart: '.community-modal-header', stickyEnd: '.community-dialog-actions',
      }, document.activeElement);
    }
  }, [error, pending, saveErrorId]);
  const labels: Record<Interest, string> = { READING: 'Reader', WEBNOVEL_WRITING: 'Web-novel writer', EBOOK_PUBLISHING: 'E-book writer', WRITING_CRAFT: 'Writing craft', CRITIQUE: 'Critique' };
  const shownInterests = interests.filter(interest => Object.prototype.hasOwnProperty.call(labels, interest));
  const unavailableInterests = interests.filter(interest => !Object.prototype.hasOwnProperty.call(labels, interest));
  const initialInterests = new Set(Array.isArray(me.interests) ? me.interests : []);
  const selectedInterests = new Set(interests);
  const hasChanges = selectedInterests.size !== initialInterests.size || [...selectedInterests].some(interest => !initialInterests.has(interest));
  const [discard, setDiscard] = useState(false);
  const cancelButton = React.useRef<HTMLButtonElement>(null);
  const keepButton = React.useRef<HTMLButtonElement>(null);
  const discardOrigin = React.useRef<HTMLElement | null>(null);
  const wasDiscarding = React.useRef(false);
  React.useLayoutEffect(() => {
    if (discard) keepButton.current?.focus();
    else if (wasDiscarding.current) {
      const origin = discardOrigin.current;
      discardOrigin.current = null;
      const target = origin?.isConnected && !origin.matches(':disabled') ? origin : cancelButton.current;
      target?.focus({ preventScroll: true });
      const pane = target?.closest<HTMLElement>('.community-modal');
      if (target && pane && !target.closest('.community-modal-header, .community-dialog-actions')) {
        const bounds = (target.closest('label') ?? target).getBoundingClientRect();
        const frame = pane.getBoundingClientRect();
        const top = Math.max(frame.top, pane.querySelector('header')?.getBoundingClientRect().bottom ?? frame.top) + 8;
        const bottom = Math.min(frame.bottom, pane.querySelector('.community-dialog-actions')?.getBoundingClientRect().top ?? frame.bottom) - 8;
        if (bottom > top && (bounds.top < top || bounds.bottom > bottom)) {
          pane.scrollBy({ top: (bounds.top + bounds.bottom - top - bottom) / 2, behavior: 'instant' });
        }
      }
    }
    wasDiscarding.current = discard;
  }, [discard]);
  const requestClose = () => {
    if (pending) return;
    if (discard) setDiscard(false);
    else if (hasChanges) {
      const active = document.activeElement;
      const pane = cancelButton.current?.closest('.community-modal');
      discardOrigin.current = active instanceof HTMLElement && pane?.contains(active) ? active : null;
      setDiscard(true);
    } else onClose();
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (pending || !hasChanges) return;
    const trigger = saveButton.current;
    saveOrigin.current = trigger ? { trigger, keyboard: document.activeElement === trigger && trigger.matches(':focus-visible') } : null;
    setPending(true); setError('');
    try {
      const saved = await api.setInterests(interests);
      const confirmed = Array.isArray(saved?.interests) ? new Set(saved.interests) : null;
      if (!confirmed || confirmed.size !== selectedInterests.size || [...selectedInterests].some(interest => !confirmed.has(interest))) {
        throw new Error('WordWeft didn’t confirm these interests. Your choices are still here.');
      }
      onSaved(saved, saveOrigin.current?.keyboard ?? false);
      onClose();
    } catch (err) { setError(communityError(err)); } finally { setPending(false); }
  };
  return <CommunityModal title="Your community interests" onClose={requestClose} busy={pending} focusHeading>{discard && <div className="community-dialog-body"><p role="alert">Discard your unsaved interest changes?</p><div className="community-dialog-actions"><button ref={keepButton} type="button" className="community-button min-h-11" onClick={() => setDiscard(false)}>Keep editing</button><button type="button" className="community-button min-h-11" onClick={onClose}>Discard changes</button></div></div>}<form hidden={discard} className="community-dialog-body" onSubmit={save}><p>Choose all that feel like you. Your interests appear on your public profile. You can update them any time.</p><fieldset disabled={pending} className={`community-interest-options${pending ? " opacity-70" : ""}`}><legend>Your community interests</legend>{(Object.keys(labels) as Interest[]).map(interest => <label key={interest}><input type="checkbox" checked={interests.includes(interest)} onChange={event => { setError(""); setInterests(previous => event.target.checked ? [...previous, interest] : previous.filter(item => item !== interest)); }} /><span>{labels[interest]}</span></label>)}</fieldset><p className="community-muted" role="status">{shownInterests.length.toLocaleString()} {unavailableInterests.length > 0 ? "shown " : ""}{shownInterests.length === 1 ? "interest" : "interests"} selected{unavailableInterests.length > 0 && <> · {unavailableInterests.length.toLocaleString()} older {unavailableInterests.length === 1 ? "interest" : "interests"} kept</>}</p>{unavailableInterests.length > 0 && <p className="community-muted">{unavailableInterests.length === 1 ? "An older saved interest isn’t shown here. Editing these options won’t remove it." : "Older saved interests aren’t shown here. Editing these options won’t remove them."}</p>}{shownInterests.length > 0 && <button type="button" disabled={pending} className="community-button" onClick={event => { if (event.detail === 0) event.currentTarget.closest("form")?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus(); setInterests(unavailableInterests); setError(""); }}>{unavailableInterests.length ? "Clear shown interests" : "Clear all interests"}</button>}{hasChanges && <button type="button" disabled={pending} className="community-button min-h-11" onClick={event => { if (document.activeElement === event.currentTarget) event.currentTarget.closest("form")?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus(); setInterests([...initialInterests]); setError(""); }}>Restore saved interests</button>}{error && <p ref={saveError} tabIndex={-1} className="community-error [overflow-wrap:anywhere]" role="alert" dir="auto" id={saveErrorId}>{error}</p>}<p className="community-muted" role="status">{hasChanges ? (interests.length === 0 ? 'Unsaved choices. Saving with none selected removes your interests from your public profile.' : 'Unsaved choices. Your public profile changes only when you save.') : 'No changes to save.'}</p><div className="community-dialog-actions sticky bottom-0 z-[1] !pb-3 bg-[var(--ww-paper)]"><button type="button" className="community-button" disabled={pending} ref={cancelButton} onClick={requestClose}>Cancel</button><button ref={saveButton} className="community-button primary" aria-describedby={error ? saveErrorId : undefined} disabled={!hasChanges} aria-disabled={pending || undefined} aria-busy={pending || undefined}>{pending ? 'Saving…' : 'Save interests'}</button></div></form></CommunityModal>;
};
