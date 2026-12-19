import { revealPlanningFieldFeedback } from '../utils/planningTools';
import '../styles/account-v2.css';

import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowLeftIcon, CheckCircleIcon } from '../components/icons/Icons';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';

const PASSWORD_REQUIREMENTS = 'Password does not meet the requirements.';
const REUSED_PASSWORD_MESSAGES = new Set([
    'New password cannot be the same as your current password. Please choose a different one.',
    "This password was used recently. Please choose a password you haven't used before.",
]);
const PASSWORD_MISMATCH = 'Passwords do not match.';
const RESET_SUCCESS_RECEIPT = 'Password reset successfully. You can now login.';
const UNCONFIRMED_RESET = 'WordWeft couldn’t confirm the update. Try signing in with your new password. If that doesn’t work, request a fresh reset link.';
const EXPIRED_RESET_LINK = 'Invalid or expired reset link. Please request a new one.';

interface ResetPasswordPageProps {
    token: string;
}

export const ResetPasswordPage: React.FC<ResetPasswordPageProps> = ({ token }) => {
    const { trackEvent } = useAnalytics();
    useEffect(() => { trackEvent('auth', 'reset_password_view'); }, []);
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [confirmationChecked, setConfirmationChecked] = useState(false);
    const [pasteLimitField, setPasteLimitField] = useState<{ field: 'new' | 'confirm'; excess: number } | null>(null);
    const guardPasswordPaste = (field: 'new' | 'confirm') => (event: React.ClipboardEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
        const selected = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
        const excess = input.value.length - selected + pasted.length - 64;
        if (excess > 0) {
            event.preventDefault();
            setPasteLimitField({ field, excess });
        }
    };
    const pasteWarning = useRef<HTMLParagraphElement>(null);
    const renderPasteWarning = (field: 'new' | 'confirm') => pasteLimitField?.field === field && (
        <><p ref={pasteWarning} id="ww-reset-paste-limit" role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Nothing was pasted. The {pasteLimitField?.field === 'new' ? 'new' : 'confirmation'} password can be up to {(64).toLocaleString()} characters. Shorten this entry by {pasteLimitField.excess.toLocaleString()} {pasteLimitField.excess === 1 ? 'character' : 'characters'} before trying again.</p>
        <button type="button" className="min-h-11 rounded px-1 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => {
            setPasteLimitField(null);
            (field === 'new' ? newPasswordInput : confirmPasswordInput).current?.focus();
        }}>Dismiss paste warning</button></>
    );
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const resetInFlight = useRef(false);
    const retryButton = useRef<HTMLButtonElement>(null);
    const returnToRetry = useRef(false);
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const resetForm = useRef<HTMLFormElement>(null);
    useEffect(() => {
        if (!showNewPassword && !showConfirmPassword) return;
        const hideFromOutside = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.key !== 'Escape' || event.isComposing || event.keyCode === 229 ||
                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                (event.target instanceof Node && resetForm.current?.contains(event.target))) return;
            event.preventDefault();
            setShowNewPassword(false);
            setShowConfirmPassword(false);
        };
        document.addEventListener('keydown', hideFromOutside);
        return () => document.removeEventListener('keydown', hideFromOutside);
    }, [showNewPassword, showConfirmPassword]);
    useEffect(() => {
        const onVisibility = () => {
            if (!document.hidden) return;
            setShowNewPassword(false);
            setShowConfirmPassword(false);
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);
    const [capsLockField, setCapsLockField] = useState<'new' | 'confirm' | null>(null);
    const checkCapsLock = (field: 'new' | 'confirm') => (event: React.KeyboardEvent<HTMLInputElement>) =>
        setCapsLockField(event.getModifierState('CapsLock') ? field : null);
    const newPasswordInput = useRef<HTMLInputElement>(null);
    const confirmPasswordInput = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => {
        if (!capsLockField) return;
        const field = (capsLockField === 'new' ? newPasswordInput : confirmPasswordInput).current;
        if (field) revealPlanningFieldFeedback(field, capsLockField === 'new' ? 'ww-new-password-caps' : 'ww-confirm-password-caps');
    }, [capsLockField]);
    useLayoutEffect(() => {
        if (!pasteLimitField) return;
        const field = (pasteLimitField.field === 'new' ? newPasswordInput : confirmPasswordInput).current;
        const warning = pasteWarning.current;
        if (!field || !warning || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const top = (viewport?.offsetTop ?? 0) + 12;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
        const fieldTop = field.getBoundingClientRect().top;
        const warningBottom = warning.getBoundingClientRect().bottom;
        const shift = fieldTop < top || warningBottom - fieldTop > bottom - top
            ? fieldTop - top : Math.max(0, warningBottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [pasteLimitField]);
    const resetConfirmationRef = useRef<HTMLHeadingElement>(null);
    const expiredLinkHeading = useRef<HTMLHeadingElement>(null);
    const expiredLink = error === EXPIRED_RESET_LINK;
    const unconfirmedReset = error === UNCONFIRMED_RESET;
    useEffect(() => {
        if (success) resetConfirmationRef.current?.focus();
    }, [success]);
    useEffect(() => {
        if (expiredLink || unconfirmedReset) expiredLinkHeading.current?.focus();
    }, [expiredLink, unconfirmedReset]);
    const [passwordReuseError, setPasswordReuseError] = useState(false);
    useLayoutEffect(() => {
        const button = retryButton.current;
        if (isLoading) {
            if (button) revealPlanningFieldFeedback(button, 'ww-reset-pending');
            return;
        }
        const restoreRetryFocus = returnToRetry.current;
        returnToRetry.current = false;
        if (!button || !error || success || expiredLink || passwordReuseError || error === PASSWORD_REQUIREMENTS || error === PASSWORD_MISMATCH) return;
        if (restoreRetryFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
        revealPlanningFieldFeedback(button, 'ww-reset-error');
    }, [isLoading, error, success, expiredLink, passwordReuseError]);
    const requirementsError = error === PASSWORD_REQUIREMENTS;
    const passwordRequirementsNotice = useRef<HTMLParagraphElement>(null);
    const [requirementsAttempt, setRequirementsAttempt] = useState(0);
    useLayoutEffect(() => {
        const field = newPasswordInput.current;
        const notice = passwordRequirementsNotice.current;
        if ((!requirementsError && !passwordReuseError) || !field || !notice || isLoading) return;
        if (passwordReuseError && (document.activeElement === document.body || document.activeElement === retryButton.current)) {
            field.focus({ preventScroll: true });
        }
        if (document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const top = (viewport?.offsetTop ?? 0) + 12;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
        const labelTop = (field.labels?.[0] ?? field).getBoundingClientRect().top;
        const noticeBottom = notice.getBoundingClientRect().bottom;
        const shift = labelTop < top || noticeBottom - labelTop > bottom - top
            ? labelTop - top : Math.max(0, noticeBottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [requirementsError, requirementsAttempt, passwordReuseError, isLoading]);
    const mismatch = error === PASSWORD_MISMATCH && newPassword !== confirmPassword;
    const [mismatchAttempt, setMismatchAttempt] = useState(0);
    const resetError = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const field = confirmPasswordInput.current;
        const message = resetError.current;
        if (!mismatch || !field || !message || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const top = (viewport?.offsetTop ?? 0) + 16;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 16;
        const fieldTop = field.getBoundingClientRect().top;
        const messageBottom = message.getBoundingClientRect().bottom;
        if (messageBottom - fieldTop > bottom - top) return;
        const shift = fieldTop < top ? fieldTop - top : messageBottom > bottom ? messageBottom - bottom : 0;
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [mismatch, mismatchAttempt]);
    const showConfirmationHint = !mismatch && confirmationChecked && !!newPassword && !!confirmPassword && newPassword !== confirmPassword;
    const confirmationMatches = confirmationChecked && Boolean(newPassword) && newPassword === confirmPassword;
    const confirmationNotice = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const field = confirmPasswordInput.current;
        const notice = confirmationNotice.current;
        if (!field || !notice || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const top = (viewport?.offsetTop ?? 0) + 12;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
        const inputTop = field.getBoundingClientRect().top;
        const noticeBottom = notice.getBoundingClientRect().bottom;
        if (noticeBottom - inputTop > bottom - top) return;
        const shift = inputTop < top ? inputTop - top : Math.max(0, noticeBottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [confirmationMatches, showConfirmationHint]);
    const visibleError = requirementsError || passwordReuseError || (error === PASSWORD_MISMATCH && !mismatch) ? null : error;

    const validatePassword = (pw: string) => {
        const hasLength = pw.length >= 8 && pw.length <= 64;
        const hasUpper = /[A-Z]/.test(pw);
        const hasLower = /[a-z]/.test(pw);
        const hasNumber = /\d/.test(pw);
        const hasSpecial = /[@$!%*?&]/.test(pw);
        return hasLength && hasUpper && hasLower && hasNumber && hasSpecial;
    };

    const requirements = [
        { label: "8-64 characters", valid: newPassword.length >= 8 && newPassword.length <= 64 },
        { label: "One uppercase letter (A–Z)", valid: /[A-Z]/.test(newPassword) },
        { label: "One lowercase letter (a–z)", valid: /[a-z]/.test(newPassword) },
        { label: "One digit (0–9)", valid: /\d/.test(newPassword) },
        { label: "One special char (@ $ ! % * ? &)", valid: /[@$!%*?&]/.test(newPassword) },
    ];

    const metRequirements = requirements.filter(requirement => requirement.valid).length;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (resetInFlight.current || expiredLink || unconfirmedReset) return;
        setError(null);
        setPasswordReuseError(false);

        if (!validatePassword(newPassword)) {
            setError(PASSWORD_REQUIREMENTS);
            setRequirementsAttempt(attempt => attempt + 1);
            newPasswordInput.current?.focus();
            return;
        }
        if (newPassword !== confirmPassword) {
            setConfirmationChecked(true);
            setError(PASSWORD_MISMATCH);
            setMismatchAttempt(attempt => attempt + 1);
            confirmPasswordInput.current?.focus();
            return;
        }

        setShowNewPassword(false);
        setShowConfirmPassword(false);
        returnToRetry.current = document.activeElement === newPasswordInput.current || document.activeElement === confirmPasswordInput.current;
        resetInFlight.current = true;
        setIsLoading(true);
        try {
            const reply = await api.resetPassword(token, newPassword);
            let receipt: unknown = typeof reply === 'string' ? reply.trim() : reply;
            if (typeof receipt === 'string' && receipt !== RESET_SUCCESS_RECEIPT) {
                try { receipt = JSON.parse(receipt); } catch { /* Only a recognized receipt can confirm success. */ }
            }
            const confirmation = receipt && typeof receipt === 'object' ? receipt as { success?: unknown; status?: unknown } : null;
            const status = typeof confirmation?.status === 'string' ? confirmation.status.trim().toLowerCase() : '';
            const confirmed = receipt === RESET_SUCCESS_RECEIPT
                || ((confirmation?.success === true || confirmation?.success === 'true') && !/^(?:error|failed|failure)$/.test(status));
            if (!confirmed) throw new Error(UNCONFIRMED_RESET);
            setSuccess(true);
        } catch (failure) {
            const unreadableReceipt = failure instanceof api.ApiError && failure.status >= 200 && failure.status < 300
                && failure.code === 'invalid_response';
            // A transport error can arrive after the server has used the one-time link.
            const deliveryUncertain = failure instanceof TypeError
                || (failure instanceof api.ApiError
                    && (failure.code === 'request_timeout' || failure.status === 502 || failure.status === 503 || failure.status === 504));
            const message = unreadableReceipt || deliveryUncertain
                ? UNCONFIRMED_RESET : failure instanceof Error ? failure.message : '';
            const linkExpired = (failure instanceof api.ApiError && failure.status === 410) || message === EXPIRED_RESET_LINK ||
                /^(?:this |the )?link (?:has expired|is expired|has already been used)\.?$/i.test(message.trim()) ||
                /\b(?:invalid|expired)\s+reset\s+(?:link|token)\b|\breset\s+(?:link|token)\s+(?:has\s+expired|is\s+(?:invalid|expired)|(?:(?:has\s+)?(?:already\s+)?been|was)\s+(?:already\s+)?used)\b/i.test(message);
            if (linkExpired || message === UNCONFIRMED_RESET) {
                setNewPassword('');
                setConfirmPassword('');
            }
            setPasswordReuseError(failure instanceof api.ApiError && failure.status === 400 && REUSED_PASSWORD_MESSAGES.has(message.trim()));
            setError(linkExpired ? EXPIRED_RESET_LINK : message || 'Failed to reset password. The link may have expired.');
        } finally {
            resetInFlight.current = false;
            setIsLoading(false);
        }
    };

    return (
        <div className="account-v2-auth ww-auth-page">
            <div className="ww-auth-layout">
                <aside className="ww-auth-artstrip" aria-hidden="true"><img src="/design-v2/assets/met-53681.jpg" alt="" /><img src="/design-v2/assets/met-45294.jpg" alt="" /><img src="/design-v2/assets/met-55020.jpg" alt="" /></aside>
            <div className="ww-auth-form-shell">
                <a href="/" className="ww-account-brand" aria-label="WordWeft home">
                    <WordWeftLogo /><span>WordWeft</span>
                </a>
                <div className="ww-auth-card">
                    <a
                        href="/auth"
                        className="ww-reset-back p-2 rounded-full text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-dark-surface-alt transition-colors mb-4"
                    >
                        <ArrowLeftIcon className="w-5 h-5" aria-hidden="true" /><span>Back to sign in</span>
                    </a>

                    {!token.trim() ? (
                        <div className="text-center py-8">
                            <h1 aria-describedby="missing-reset-link-guidance" className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-3">Request a password reset link</h1>
                            <p id="missing-reset-link-guidance" className="text-text-body dark:text-dark-text-body mb-6">This page needs the reset link from your email. Open that link, or request a new one below.</p>
                            <a href="/auth?view=forgot" className="v2-button">Request a new reset link</a>
                        </div>
                    ) : unconfirmedReset ? (
                        <div className="text-center py-8">
                            <h1 ref={expiredLinkHeading} tabIndex={-1} aria-describedby="unconfirmed-reset-guidance" className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Password update not confirmed</h1>
                            <p id="unconfirmed-reset-guidance" className="text-text-body dark:text-dark-text-body mb-6">{UNCONFIRMED_RESET}</p>
                            <div className="flex flex-wrap items-center justify-center gap-4">
                                <a href="/auth" className="v2-button min-h-11">Try signing in</a>
                                <a href="/auth?view=forgot" className="inline-flex min-h-11 items-center rounded px-1 text-sm font-semibold text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2">Request a new reset link</a>
                            </div>
                        </div>
                    ) : expiredLink ? (
                        <div className="text-center py-8">
                            <h1 ref={expiredLinkHeading} tabIndex={-1} aria-describedby="expired-reset-link-guidance" className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">This reset link can’t be used</h1>
                            <p id="expired-reset-link-guidance" className="text-text-body dark:text-dark-text-body mb-6">It may have expired or already been used. Request a new link to continue.</p>
                            <a href="/auth?view=forgot" className="v2-button">Request a new reset link</a>
                        </div>
                    ) : success ? (
                        <div className="text-center py-8">
                            <div className="w-16 h-16 bg-success/10 rounded-full flex items-center justify-center mx-auto mb-4">
                                <CheckCircleIcon className="w-8 h-8 text-success" />
                            </div>
                            <h1 ref={resetConfirmationRef} tabIndex={-1} aria-describedby="reset-password-next-step" className="ww-reset-confirmation mx-auto w-fit text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-2 font-sans">
                                Password updated
                            </h1>
                            <p id="reset-password-next-step" className="text-text-body dark:text-dark-text-body mb-6">
                                Your password has been updated successfully. You can now sign in with your new password.
                            </p>
                            <a href="/auth" className="v2-button min-h-11">
                                Sign In
                            </a>
                        </div>
                    ) : (
                        <>
                            <h1 className="text-3xl font-bold text-center text-text-rich dark:text-dark-text-rich mb-2 font-sans">
                                Create a new password
                            </h1>
                            <p className="text-center text-text-body dark:text-dark-text-body mb-8">
                                Enter your new password below.
                            </p>

                            <form ref={resetForm} onSubmit={handleSubmit} className="ww-reset-form space-y-4" onKeyDown={event => {
                                if (event.defaultPrevented || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                                    event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                                const dismissPaste = pasteLimitField && event.target ===
                                    (pasteLimitField.field === 'new' ? newPasswordInput : confirmPasswordInput).current;
                                if (!dismissPaste && !showNewPassword && !showConfirmPassword) return;
                                event.preventDefault();
                                if (dismissPaste) setPasteLimitField(null);
                                setShowNewPassword(false);
                                setShowConfirmPassword(false);
                            }}>
                                <div className="relative">
                                    <label htmlFor="newPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                                        New Password
                                    </label>

                                    <div className="relative">
                                        <input
                                            type={showNewPassword ? "text" : "password"}
                                            autoComplete="new-password"
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            spellCheck={false}
                                            id="newPassword"
                                            onPaste={guardPasswordPaste('new')}
                                            onKeyDown={checkCapsLock('new')}
                                            onKeyUp={checkCapsLock('new')}
                                            onBlur={() => setCapsLockField(null)}
                                            ref={newPasswordInput}
                                            disabled={isLoading}
                                            placeholder="Create a new password"
                                            className="w-full h-11 px-4 pr-11 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                                            required
                                            value={newPassword}
                                            onChange={e => { setPasteLimitField(null); setNewPassword(e.target.value); if (passwordReuseError) { setPasswordReuseError(false); setError(null); } if (error === PASSWORD_MISMATCH || (requirementsError && validatePassword(e.target.value))) setError(null); }}
                                            aria-invalid={requirementsError || passwordReuseError || undefined}
                                            aria-describedby={[(requirementsError || passwordReuseError) ? "ww-reset-requirements-error" : '', 'ww-reset-requirements', pasteLimitField?.field === 'new' ? 'ww-reset-paste-limit' : '',  capsLockField === 'new' ? 'ww-new-password-caps' : ''].filter(Boolean).join(' ')}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowNewPassword(!showNewPassword)}
                                            disabled={isLoading}
                                            className="ww-reset-password-toggle"
                                            aria-controls="newPassword" aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                                        >
                                            {showNewPassword ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                    {capsLockField === 'new' && <p id="ww-new-password-caps" role="status" className="mt-2 text-xs font-semibold text-text-body dark:text-dark-text-body">Caps Lock is on.</p>}
                                    {renderPasteWarning('new')}
                                    {(requirementsError || passwordReuseError) && <p id="ww-reset-requirements-error" ref={passwordRequirementsNotice} role="alert" className="mt-2 text-xs font-semibold text-danger dark:text-red-300">{error}</p>}
                                    <div id="ww-reset-requirements" className="mt-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-dark-border dark:bg-dark-surface">
                                        <h2 className="mb-2 text-sm font-semibold">Password requirements</h2>
                                        <p role="status" className={newPassword ? "mb-2 text-xs font-medium text-text-body dark:text-dark-text-body" : "sr-only"}>{newPassword
                                            ? `${metRequirements.toLocaleString()} of ${requirements.length.toLocaleString()} requirements met` : ''}</p>
                                        <ul className="space-y-1.5">
                                            {requirements.map(req => (
                                                <li key={req.label} className={`text-xs flex flex-wrap items-center gap-x-2 gap-y-1 ${req.valid ? 'text-success font-medium' : 'text-gray-600 dark:text-gray-400'}`}>
                                                    {req.valid ? (
                                                        <CheckCircleIcon className="w-4 h-4 text-success flex-shrink-0" aria-hidden="true" />
                                                    ) : (
                                                        <span className="w-4 h-4 rounded-full border border-gray-400 dark:border-gray-600 flex-shrink-0" aria-hidden="true" />
                                                    )}
                                                    <span className="grow">{req.label}</span>
                                                    {newPassword && <span className="shrink-0 text-text-body dark:text-dark-text-body">{req.valid ? 'Met' : 'Still needed'}</span>}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                </div>

                                <div onBlur={event => {
                                    // Show/Hide belongs to the same field. Don't validate while
                                    // the person is just checking what they've typed so far.
                                    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                                        setConfirmationChecked(true);
                                    }
                                }}>
                                    <label htmlFor="confirmPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                                        Confirm Password
                                    </label>
                                    <div className="relative">
                                        <input
                                            type={showConfirmPassword ? "text" : "password"}
                                            autoComplete="new-password"
                                            autoCapitalize="none"
                                            autoCorrect="off"
                                            spellCheck={false}
                                            id="confirmPassword"
                                            onPaste={guardPasswordPaste('confirm')}
                                            onKeyDown={checkCapsLock('confirm')}
                                            onKeyUp={checkCapsLock('confirm')}
                                            onBlur={() => setCapsLockField(null)}
                                            ref={confirmPasswordInput}
                                            disabled={isLoading}
                                            placeholder="Re-enter your new password"
                                            className="w-full h-11 px-4 pr-11 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                                            required
                                            value={confirmPassword}
                                            onChange={e => { setPasteLimitField(null); setConfirmPassword(e.target.value); if (error === PASSWORD_MISMATCH) setError(null); }}
                                            aria-invalid={mismatch || showConfirmationHint || undefined}
                                            aria-describedby={[mismatch ? 'ww-reset-error' : '', pasteLimitField?.field === 'confirm' ? 'ww-reset-paste-limit' : '', showConfirmationHint ? 'ww-reset-confirmation-hint' : confirmationMatches ? 'ww-reset-confirmation-match' : '', capsLockField === 'confirm' ? 'ww-confirm-password-caps' : ''].filter(Boolean).join(' ') || undefined}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                            disabled={isLoading}
                                            className="ww-reset-password-toggle"
                                            aria-controls="confirmPassword" aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                                        >
                                            {showConfirmPassword ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                    {capsLockField === 'confirm' && <p id="ww-confirm-password-caps" role="status" className="mt-2 text-xs font-semibold text-text-body dark:text-dark-text-body">Caps Lock is on.</p>}
                                    {renderPasteWarning('confirm')}
                                </div>

                                {showConfirmationHint && <p ref={confirmationNotice} id="ww-reset-confirmation-hint" role="status" className="mt-2 text-sm text-danger dark:text-red-300">The confirmation doesn’t match your new password yet.</p>}
                                {confirmationMatches && <p ref={confirmationNotice} id="ww-reset-confirmation-match" role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">Passwords match.</p>}
                                {visibleError && <p id="ww-reset-error" ref={resetError} role="alert" dir="auto" className="text-center text-xs text-danger dark:text-red-300 font-sans pt-2 leading-tight [overflow-wrap:anywhere]">{visibleError}</p>}


                                <button
                                    type="submit"
                                    ref={retryButton}
                                    aria-describedby={isLoading ? "ww-reset-pending" : requirementsError ? "ww-reset-requirements-error" : visibleError ? "ww-reset-error" : undefined}
                                    aria-disabled={isLoading || undefined}
                                    aria-busy={isLoading || undefined}
                                    className="w-full bg-accent text-white font-sans font-semibold h-12 rounded-xl hover:bg-primary transition-transform hover:scale-105 duration-300 shadow-lg !mt-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:bg-gray-400 aria-disabled:scale-100 aria-disabled:cursor-wait"
                                >
                                    {isLoading ? 'Resetting…' : visibleError && !mismatch ? 'Retry password reset' : 'Reset Password'}
                                </button>
                                {isLoading && <p id="ww-reset-pending" role="status" className="text-center text-xs text-text-body dark:text-dark-text-body">Updating your password. You can edit it again if this fails.</p>}
                            </form>
                        </>
                    )}
                </div>
            </div>
            </div>
        </div>
    );
};
