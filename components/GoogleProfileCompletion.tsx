import '../styles/account-v2.css';
import { useDialog } from '../hooks/useDialog';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { ModernBirthdaySelector } from './ModernBirthdaySelector';
import React, { useState } from 'react';
import * as api from '../api/client';
import type { User } from '../types';
import { Book, ExternalLink, User as UserIcon } from 'lucide-react';

const GOOGLE_PROFILE_BIO_LIMIT = 500;

interface GoogleProfileCompletionProps {
    user: User;
    onComplete: (user: User) => void;
    onCancel: () => void;
}

export function GoogleProfileCompletion({ user, onComplete, onCancel }: GoogleProfileCompletionProps) {
    const [username, setUsername] = useState('');
    const [usernameChecked, setUsernameChecked] = useState(false);
    const usernameTooShort = usernameChecked && username.length > 0 && username.length < 3;
    const [usernameCleaned, setUsernameCleaned] = useState(false);
    const [usernamePasteTooLong, setUsernamePasteTooLong] = useState(false);
    const [bio, setBio] = useState('');
    const [bioPasteWarning, setBioPasteWarning] = useState(0);
    const bioPasteTooLong = bioPasteWarning > 0;
    const bioField = React.useRef<HTMLTextAreaElement>(null);
    const bioPasteNotice = React.useRef<HTMLParagraphElement>(null);
    const [birthday, setBirthday] = useState('');
    const [birthdayError, setBirthdayError] = useState('');
    const birthdayGroup = React.useRef<HTMLDivElement>(null);
    const [accepted, setAccepted] = useState(false);
    const [agreementMissing, setAgreementMissing] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const profileSaveOrigin = React.useRef<Element | null>(null);
    const profileSaveError = React.useRef<HTMLParagraphElement>(null);
    const dialogRef = useDialog(true, onCancel, !isLoading);
    React.useLayoutEffect(() => {
        const field = bioField.current;
        const notice = bioPasteNotice.current;
        const panel = dialogRef.current;
        if (!bioPasteWarning || !field || !notice || !panel || document.activeElement !== field) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const bottom = top + panel.clientHeight;
        const input = field.getBoundingClientRect();
        const message = notice.getBoundingClientRect();
        if (input.top >= top && message.bottom <= bottom) return;
        const bounds = message.bottom - input.top <= panel.clientHeight
            ? { top: input.top, bottom: message.bottom } : message;
        panel.scrollBy({ top: (bounds.top + bounds.bottom - top - bottom) / 2, behavior: 'instant' });
    }, [bioPasteWarning, dialogRef]);
    React.useLayoutEffect(() => {
        const origin = profileSaveOrigin.current;
        const notice = profileSaveError.current;
        const panel = dialogRef.current;
        if (isLoading || !origin) return;
        profileSaveOrigin.current = null;
        if (!error || !notice || !panel || (document.activeElement !== origin && document.activeElement !== document.body)) return;
        notice.focus({ preventScroll: true });
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < top + 6 || bounds.bottom > top + panel.clientHeight - 6) {
            const padding = Math.max(6, (panel.clientHeight - bounds.height) / 2);
            panel.scrollBy({ top: bounds.top - top - padding, behavior: 'instant' });
        }
    }, [dialogRef, error, isLoading]);
    const cancelHint = "Cancel leaves sign-in without saving this profile.";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isLoading) return;
        setError('');

        if (username.length < 3) {
            setError('Username must be at least 3 characters long');
            return;
        }

        if (bio.length > GOOGLE_PROFILE_BIO_LIMIT) {
            setBioPasteWarning(attempt => attempt + 1);
            bioField.current?.focus({ preventScroll: true });
            return;
        }

        const birthDate = new Date(`${birthday}T00:00:00`);
        const today = new Date();
        const birthdayHasPassed = today.getMonth() > birthDate.getMonth()
            || (today.getMonth() === birthDate.getMonth() && today.getDate() >= birthDate.getDate());
        const age = today.getFullYear() - birthDate.getFullYear() - (birthdayHasPassed ? 0 : 1);
        if (!birthday || !Number.isFinite(age) || age < 13 || age > 100) {
            setBirthdayError(age > 100
                ? 'This form accepts ages 13 through 100. Double-check your birth year.'
                : 'You must be at least 13. Check your birth year.');
            requestAnimationFrame(() => {
                birthdayGroup.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                birthdayGroup.current?.querySelector<HTMLSelectElement>('select[id$="-year"]')?.focus({ preventScroll: true });
            });
            return;
        }
        if (!accepted) { setError('Please accept the Terms and Privacy Policy to continue.'); return; }
        profileSaveOrigin.current = document.activeElement;
        setIsLoading(true);
        try {
            const updatedUser = await api.updateUserProfile(user.id, { name: username, bio, dateOfBirth: birthday });
            onComplete(updatedUser);
        } catch (err: any) {
            setError(err.message || 'Failed to update profile. Username might be taken.');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="account-v2-dialog fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="google-profile-heading" className="bg-surface dark:bg-dark-surface ww-google-completion rounded-2xl p-5 sm:p-8 max-w-md w-full shadow-2xl relative border border-primary/20 dark:border-dark-border animate-slide-in-bottom">

                <div className="text-center mb-8">
                    <div className="w-16 h-16 bg-primary/10 rounded-2xl flex items-center justify-center mx-auto mb-4 text-primary dark:text-dark-text-rich">
                        <Book className="w-8 h-8" />
                    </div>
                    <h2 id="google-profile-heading" tabIndex={-1} data-dialog-focus className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 text-2xl font-bold font-serif text-text-rich dark:text-dark-text-rich mb-2">
                        Make yourself at home
                    </h2>
                    <p className="text-text-body dark:text-dark-text-body">
                        You're almost there. Please choose a username to complete your profile.
                    </p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5" aria-busy={isLoading}>
                    <fieldset disabled={isLoading} className="m-0 min-w-0 space-y-5 border-0 p-0">
                    <div>
                        <label htmlFor="google-profile-name" className="block text-sm font-medium text-text-rich dark:text-dark-text-rich mb-1">
                            Choose a Username <span className="text-danger">*</span>
                        </label>
                        <div className="relative">
                            <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-text-body/50" />
                            <input
                                id="google-profile-name"
                                autoComplete="username"
                                maxLength={20}
                                type="text"
                                required
                                value={username}
                                onBlur={() => setUsernameChecked(true)}
                                aria-invalid={usernameTooShort || undefined}
                                aria-describedby={["google-username-rules", usernameTooShort && "google-profile-name-minimum", usernameCleaned && "google-username-cleaned", usernamePasteTooLong && "google-username-paste-limit"].filter(Boolean).join(" ")}
                                onPaste={event => {
                                    const input = event.currentTarget;
                                    const pasted = event.clipboardData.getData('text/plain');
                                    const clean = pasted.replace(/[^a-zA-Z0-9_]/g, '');
                                    const from = input.selectionStart ?? input.value.length;
                                    const to = input.selectionEnd ?? from;
                                    if (input.value.length - (to - from) + clean.length > input.maxLength) {
                                        event.preventDefault();
                                        setUsernameCleaned(false);
                                        setUsernamePasteTooLong(true);
                                    } else if (pasted !== clean) {
                                        event.preventDefault();
                                        setUsernamePasteTooLong(false);
                                        setUsernameCleaned(true);
                                        if (clean) {
                                            input.setRangeText(clean, from, to, 'end');
                                            setUsername(input.value);
                                        }
                                    }
                                }}
                                onChange={e => {
                                    setUsernamePasteTooLong(false);
                                    const clean = e.target.value.replace(/[^a-zA-Z0-9_]/g, '');
                                    setUsernameCleaned(clean !== e.target.value);
                                    setUsername(clean);
                                }}
                                className="w-full pl-10 pr-4 py-3 rounded-xl border border-primary/20 dark:border-dark-border bg-background dark:bg-dark-background focus:ring-2 focus:ring-primary focus:border-transparent transition-all outline-none text-text-rich dark:text-dark-text-rich placeholder-text-body/50"
                                placeholder="creative_writer42"
                            />
                        </div>
                        {usernameTooShort && <p id="google-profile-name-minimum" role="status" className="mt-2 text-sm text-danger dark:text-red-300">{username.length === 2 ? 'Add 1 more character to your username.' : 'Add 2 more characters to your username.'}</p>}
                        <p id="google-username-rules" className="text-xs text-text-body dark:text-dark-text-body mt-2">Use 3–20 characters: A–Z, a–z, 0–9, or underscores.</p>{usernameCleaned && <p id="google-username-cleaned" role="status" className="mt-2 text-sm">Spaces and other unsupported characters were removed.</p>}{usernamePasteTooLong && <p id="google-username-paste-limit" role="status" className="mt-2 text-sm">Nothing was pasted. The username can be up to {(20).toLocaleString()} characters.</p>}
                    </div>

                    <div>
                        <label htmlFor="google-profile-bio" className="block text-sm font-medium text-text-rich dark:text-dark-text-rich mb-1">
                            Short Bio (Optional)
                        </label>
                        <textarea
                            id="google-profile-bio" ref={bioField}
                            dir="auto" aria-describedby={bioPasteTooLong ? "google-profile-bio-limit google-profile-bio-paste" : "google-profile-bio-limit"}
                            maxLength={GOOGLE_PROFILE_BIO_LIMIT}
                            value={bio}
                            onChange={event => { setBioPasteWarning(0); setBio(event.target.value); }}
                            onPaste={event => {
                                const field = event.currentTarget;
                                const keptLength = field.value.length - (field.selectionEnd - field.selectionStart);
                                if (keptLength + event.clipboardData.getData('text/plain').length <= field.maxLength) return;
                                event.preventDefault();
                                setBioPasteWarning(attempt => attempt + 1);
                            }}
                            className="w-full px-4 py-3 rounded-xl border border-primary/20 dark:border-dark-border bg-background dark:bg-dark-background focus:ring-2 focus:ring-primary focus:border-transparent transition-all outline-none text-text-rich dark:text-dark-text-rich placeholder-text-body/50 min-h-24 resize-y"
                            placeholder="Tell others a bit about your writing..."
                        />
                        {bioPasteTooLong && <p ref={bioPasteNotice} id="google-profile-bio-paste" role="status" className="mt-1 text-sm">Bio limit: {GOOGLE_PROFILE_BIO_LIMIT.toLocaleString()} characters. Your existing text is unchanged.</p>}
                        <p id="google-profile-bio-limit" className="mt-1 text-sm text-text-body dark:text-dark-text-body">{bio.length.toLocaleString()} / {GOOGLE_PROFILE_BIO_LIMIT.toLocaleString()} characters</p>
                    </div>

                    <div ref={birthdayGroup}>
                        <ModernBirthdaySelector value={birthday} onChange={date => { setBirthday(date); setBirthdayError(''); }} yearError={birthdayError || undefined} />
                    </div>
                    <label className="flex items-start gap-3 text-sm"><input type="checkbox" required checked={accepted} aria-invalid={agreementMissing || undefined}
                      aria-describedby={agreementMissing ? 'google-profile-agreement-required' : undefined}
                      onInvalid={event => {
                          const field = event.currentTarget;
                          if (field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                          event.preventDefault();
                          setAgreementMissing(true);
                          field.focus({ preventScroll: true });
                          const label = field.closest('label');
                          if (dialogRef.current && label) revealPlanningFieldFeedback(label, 'google-profile-agreement-required', { element: dialogRef.current }, field);
                      }}
                      onChange={event => { setAgreementMissing(false); setAccepted(event.target.checked); }} className="mt-1" /><span>I agree to the <a href="/terms" target="_blank" rel="noreferrer" aria-describedby="google-profile-policy-new-tab" className="rounded-sm underline focus-visible:outline focus-visible:outline-2">Terms <ExternalLink size={12} aria-hidden="true" data-policy-new-tab className="inline-block align-middle" /></a> and <a href="/privacy" target="_blank" rel="noreferrer" aria-describedby="google-profile-policy-new-tab" className="rounded-sm underline focus-visible:outline focus-visible:outline-2">Privacy Policy <ExternalLink size={12} aria-hidden="true" data-policy-new-tab className="inline-block align-middle" /></a>.</span></label>
                    {agreementMissing && <p id="google-profile-agreement-required" role="alert" className="text-sm text-danger dark:text-red-300">Accept the Terms and Privacy Policy to complete your profile.</p>}
                    <p id="google-profile-policy-new-tab" className="text-sm text-text-body dark:text-dark-text-body">The Terms and Privacy Policy open in a new tab.</p>
                    </fieldset>
                    {isLoading && <p role="status" className="text-sm text-text-body dark:text-dark-text-body">Saving your profile. You can edit it again if saving fails.</p>}
                    {error && <p id="google-profile-save-error" ref={profileSaveError} tabIndex={-1} role="alert" className="break-words rounded-xl border border-danger/20 bg-danger/10 p-[12px] text-sm leading-tight text-danger dark:text-red-300 focus-visible:outline focus-visible:outline-2">{error}</p>}
                    <div className="flex gap-4 pt-4">
                        <button
                            type="button"
                            onClick={onCancel}
                            aria-describedby="google-profile-cancel-hint"
                            disabled={isLoading}
                            className="px-6 py-3 rounded-xl font-medium text-text-body dark:text-dark-text-body hover:bg-primary/5 transition-colors disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit" aria-describedby={error ? "google-profile-save-error" : undefined}
                            disabled={username.length < 3} aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined}
                            className="flex-1 aria-disabled:cursor-wait aria-disabled:opacity-60 bg-primary text-surface py-3 rounded-xl font-medium hover:bg-primary/90 transition-all shadow-md active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
                        >
                            {isLoading ? 'Saving...' : 'Complete Profile'}
                        </button>
                    </div>
                    <p id="google-profile-cancel-hint" className="text-sm text-text-body dark:text-dark-text-body">{cancelHint}</p>
                </form>
            </div>
        </div>
    );
}
