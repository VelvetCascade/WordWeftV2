import '../styles/account-v2.css';

import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeftIcon, CheckCircleIcon } from '../components/icons/Icons';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';

const PASSWORD_REQUIREMENTS = 'Password does not meet the requirements.';
const PASSWORD_MISMATCH = 'Passwords do not match.';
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
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const resetInFlight = useRef(false);
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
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
    const resetConfirmationRef = useRef<HTMLHeadingElement>(null);
    const expiredLinkHeading = useRef<HTMLHeadingElement>(null);
    const expiredLink = error === EXPIRED_RESET_LINK;
    useEffect(() => {
        if (success) resetConfirmationRef.current?.focus();
    }, [success]);
    useEffect(() => {
        if (expiredLink) expiredLinkHeading.current?.focus();
    }, [expiredLink]);
    const requirementsError = error === PASSWORD_REQUIREMENTS;
    const mismatch = error === PASSWORD_MISMATCH && newPassword !== confirmPassword;
    const showConfirmationHint = !mismatch && confirmationChecked && !!newPassword && !!confirmPassword && newPassword !== confirmPassword;
    const visibleError = requirementsError || (error === PASSWORD_MISMATCH && !mismatch) ? null : error;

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
        { label: "One uppercase letter", valid: /[A-Z]/.test(newPassword) },
        { label: "One lowercase letter", valid: /[a-z]/.test(newPassword) },
        { label: "One number", valid: /\d/.test(newPassword) },
        { label: "One special char (@ $ ! % * ? &)", valid: /[@$!%*?&]/.test(newPassword) },
    ];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (resetInFlight.current || expiredLink) return;
        setError(null);

        if (!validatePassword(newPassword)) {
            setError(PASSWORD_REQUIREMENTS);
            newPasswordInput.current?.focus();
            return;
        }
        if (newPassword !== confirmPassword) {
            setError(PASSWORD_MISMATCH);
            confirmPasswordInput.current?.focus();
            return;
        }

        setShowNewPassword(false);
        setShowConfirmPassword(false);
        resetInFlight.current = true;
        setIsLoading(true);
        try {
            await api.resetPassword(token, newPassword);
            setSuccess(true);
        } catch (failure) {
            const message = failure instanceof Error ? failure.message : '';
            const linkExpired = message === EXPIRED_RESET_LINK ||
                /\b(?:invalid|expired)\s+reset\s+(?:link|token)\b|\breset\s+(?:link|token)\s+(?:has\s+expired|is\s+(?:invalid|expired))\b/i.test(message);
            if (linkExpired) {
                setNewPassword('');
                setConfirmPassword('');
            }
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
                    ) : expiredLink ? (
                        <div className="text-center py-8">
                            <h1 ref={expiredLinkHeading} tabIndex={-1} className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">This reset link can’t be used</h1>
                            <p className="text-text-body dark:text-dark-text-body mb-6">It may have expired or already been used. Request a new link to continue.</p>
                            <a href="/auth?view=forgot" className="v2-button">Request a new reset link</a>
                        </div>
                    ) : success ? (
                        <div className="text-center py-8">
                            <div className="w-16 h-16 bg-success/10 rounded-full flex items-center justify-center mx-auto mb-4">
                                <CheckCircleIcon className="w-8 h-8 text-success" />
                            </div>
                            <h1 ref={resetConfirmationRef} tabIndex={-1} className="ww-reset-confirmation mx-auto w-fit text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-2 font-sans">
                                Password updated
                            </h1>
                            <p className="text-text-body dark:text-dark-text-body mb-6">
                                Your password has been updated successfully. You can now sign in with your new password.
                            </p>
                            <button
                                onClick={() => window.location.hash = '/auth'}
                                className="bg-accent text-white font-sans font-semibold px-8 py-3 rounded-xl hover:bg-primary transition-colors"
                            >
                                Sign In
                            </button>
                        </div>
                    ) : (
                        <>
                            <h1 className="text-3xl font-bold text-center text-text-rich dark:text-dark-text-rich mb-2 font-sans">
                                Create a new password
                            </h1>
                            <p className="text-center text-text-body dark:text-dark-text-body mb-8">
                                Enter your new password below.
                            </p>

                            <form onSubmit={handleSubmit} className="space-y-4">
                                <div className="relative">
                                    <label htmlFor="newPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                                        New Password
                                    </label>

                                    <div className="relative">
                                        <input
                                            type={showNewPassword ? "text" : "password"}
                                            autoComplete="new-password"
                                            id="newPassword"
                                            onKeyDown={checkCapsLock('new')}
                                            onKeyUp={checkCapsLock('new')}
                                            onBlur={() => setCapsLockField(null)}
                                            ref={newPasswordInput}
                                            disabled={isLoading}
                                            placeholder="Create a new password"
                                            className="w-full h-11 px-4 pr-11 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                                            required
                                            value={newPassword}
                                            onChange={e => { setNewPassword(e.target.value); if (requirementsError && validatePassword(e.target.value)) setError(null); }}
                                            aria-invalid={requirementsError || undefined}
                                            aria-describedby={[requirementsError ? "ww-reset-requirements-error" : '', 'ww-reset-requirements', capsLockField === 'new' ? 'ww-new-password-caps' : ''].filter(Boolean).join(' ')}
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
                                    {requirementsError && <p id="ww-reset-requirements-error" role="alert" className="mt-2 text-xs font-semibold text-danger">{PASSWORD_REQUIREMENTS}</p>}
                                    <div id="ww-reset-requirements" className="mt-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-dark-border dark:bg-dark-surface">
                                        <h3 className="mb-2 text-sm font-semibold">Password requirements</h3>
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

                                <div>
                                    <label htmlFor="confirmPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                                        Confirm Password
                                    </label>
                                    <div className="relative">
                                        <input
                                            type={showConfirmPassword ? "text" : "password"}
                                            autoComplete="new-password"
                                            id="confirmPassword"
                                            onKeyDown={checkCapsLock('confirm')}
                                            onKeyUp={checkCapsLock('confirm')}
                                            onBlur={() => { setCapsLockField(null); setConfirmationChecked(true); }}
                                            ref={confirmPasswordInput}
                                            disabled={isLoading}
                                            placeholder="Re-enter your new password"
                                            className="w-full h-11 px-4 pr-11 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                                            required
                                            value={confirmPassword}
                                            onChange={e => setConfirmPassword(e.target.value)}
                                            aria-invalid={mismatch || showConfirmationHint || undefined}
                                            aria-describedby={[mismatch ? 'ww-reset-error' : '', showConfirmationHint ? 'ww-reset-confirmation-hint' : '', capsLockField === 'confirm' ? 'ww-confirm-password-caps' : ''].filter(Boolean).join(' ') || undefined}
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
                                </div>

                                {capsLockField === 'confirm' && <p id="ww-confirm-password-caps" role="status" className="mt-2 text-xs font-semibold text-text-body dark:text-dark-text-body">Caps Lock is on.</p>}
                                {showConfirmationHint && <p id="ww-reset-confirmation-hint" role="status" className="mt-2 text-sm text-danger">The confirmation doesn’t match your new password yet.</p>}
                                {visibleError && <p id="ww-reset-error" role="alert" className="text-center text-xs text-danger font-sans pt-2 leading-tight">{visibleError}</p>}


                                <button
                                    type="submit"
                                    aria-describedby={visibleError ? "ww-reset-error" : undefined}
                                    aria-disabled={isLoading || undefined}
                                    aria-busy={isLoading || undefined}
                                    className="w-full bg-accent text-white font-sans font-semibold h-12 rounded-xl hover:bg-primary transition-transform hover:scale-105 duration-300 shadow-lg !mt-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:bg-gray-400 aria-disabled:scale-100 aria-disabled:cursor-wait"
                                >
                                    {isLoading ? 'Resetting...' : 'Reset Password'}
                                </button>
                                {isLoading && <p role="status" className="text-center text-xs text-text-body dark:text-dark-text-body">Updating your password. You can edit it again if this fails.</p>}
                            </form>
                        </>
                    )}
                </div>
            </div>
            </div>
        </div>
    );
};
