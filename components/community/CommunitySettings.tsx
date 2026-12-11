import React, { useState } from 'react';
import * as api from '../../api/community';
import type { CommunityMe, Interest } from '../../types/community';
import { communityError } from '../../utils/community';
import { CommunityModal } from './CommunityShared';

export const CommunitySettings: React.FC<{ me: CommunityMe; onSaved: (me: CommunityMe) => void; onClose: () => void }> = ({ me, onSaved, onClose }) => {
  const [interests, setInterests] = useState<Interest[]>(() => Array.isArray(me.interests) ? [...new Set(me.interests)] : []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const saveErrorId = React.useId();
  const labels: Record<Interest, string> = { READING: 'Reader', WEBNOVEL_WRITING: 'Web-novel writer', EBOOK_PUBLISHING: 'E-book writer', WRITING_CRAFT: 'Writing craft', CRITIQUE: 'Critique' };
  const initialInterests = new Set(Array.isArray(me.interests) ? me.interests : []);
  const selectedInterests = new Set(interests);
  const hasChanges = selectedInterests.size !== initialInterests.size || [...selectedInterests].some(interest => !initialInterests.has(interest));
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (pending || !hasChanges) return; setPending(true); setError('');
    try {
      const saved = await api.setInterests(interests);
      const confirmed = Array.isArray(saved?.interests) ? new Set(saved.interests) : null;
      if (!confirmed || confirmed.size !== selectedInterests.size || [...selectedInterests].some(interest => !confirmed.has(interest))) {
        throw new Error('WordWeft didn’t confirm these interests. Your choices are still here.');
      }
      onSaved(saved);
      onClose();
    } catch (err) { setError(communityError(err)); } finally { setPending(false); }
  };
  return <CommunityModal title="Your community interests" onClose={onClose} busy={pending} focusHeading><form className="community-dialog-body" onSubmit={save}><p>Choose all that feel like you. Your interests appear on your public profile. You can update them any time.</p><fieldset disabled={pending} className={`community-interest-options${pending ? " opacity-70" : ""}`}><legend>Your community interests</legend>{(Object.keys(labels) as Interest[]).map(interest => <label key={interest}><input type="checkbox" checked={interests.includes(interest)} onChange={event => { setError(""); setInterests(previous => event.target.checked ? [...previous, interest] : previous.filter(item => item !== interest)); }} /><span>{labels[interest]}</span></label>)}</fieldset><p className="community-muted" role="status">{interests.length.toLocaleString()} {interests.length === 1 ? "interest" : "interests"} selected</p>{interests.length > 0 && <button type="button" disabled={pending} className="community-button" onClick={event => { if (event.detail === 0) event.currentTarget.closest("form")?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus(); setInterests([]); }}>Clear all interests</button>}{error && <p className="community-error" role="alert" id={saveErrorId}>{error}</p>}<p className="community-muted" role="status">{hasChanges ? 'Unsaved choices. Your public profile changes only when you save.' : 'No changes to save.'}</p><div className="community-dialog-actions sticky bottom-0 z-[1] !pb-3 bg-[var(--ww-paper)]"><button type="button" className="community-button" disabled={pending} onClick={onClose}>Cancel</button><button className="community-button primary" aria-describedby={error ? saveErrorId : undefined} disabled={!hasChanges} aria-disabled={pending || undefined} aria-busy={pending || undefined}>{pending ? 'Saving…' : 'Save interests'}</button></div></form></CommunityModal>;
};
