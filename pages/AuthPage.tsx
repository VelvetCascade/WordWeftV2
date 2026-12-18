import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { useDialog } from '../hooks/useDialog';
import '../styles/account-v2.css';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { User } from '../types';
import { XMarkIcon, CheckCircleIcon, ArrowLeftIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';
import { GoogleProfileCompletion } from '../components/GoogleProfileCompletion';
import { ModernBirthdaySelector } from '../components/ModernBirthdaySelector';
import { LegalTermsContent, TERMS_EFFECTIVE_DATE } from '../components/LegalTermsContent';
import type { ReaderAuthView } from '../utils/readerAuthIntent';
import { goBackOrReplace } from '../utils/navigation';
import { flushHistoryState, readHistoryState } from '../utils/historyEntryState';


// Module-level flag: Google GIS must only be initialized ONCE per page session.
// Calling initialize() more than once causes the callback to be silently dropped.
let googleGsiInitialized = false;

interface AuthPageProps {
    onLogin: (user: User, options?: { newAccount?: boolean }) => void;
    initialView?: ReaderAuthView;
}

// ... PasswordRequirements and InputField ...
const PasswordRequirements: React.FC<{ password: string; isVisible: boolean }> = ({ password, isVisible }) => {
    if (!isVisible) return null;

    const requirements = [
        { label: "8-64 characters", valid: password.length >= 8 && password.length <= 64 },
        { label: "One uppercase letter", valid: /[A-Z]/.test(password) },
        { label: "One lowercase letter", valid: /[a-z]/.test(password) },
        { label: "One number", valid: /\d/.test(password) },
        { label: "One special char (@ $ ! % * ? &)", valid: /[@$!%*?&]/.test(password) },
    ];

    return (
        <div id="signup-password-requirements" className="absolute bottom-full mb-3 left-0 right-0 bg-white dark:bg-dark-surface p-4 rounded-xl shadow-xl border border-gray-200 dark:border-dark-border z-30 animate-slide-in-bottom">
            <h4 className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Password Requirements</h4>
            <ul className="space-y-1.5">
                {requirements.map((req, i) => (
                    <li key={i} className={`signup-password-rule text-xs flex items-center gap-2 transition-colors duration-200 ${req.valid ? 'text-success dark:text-green-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                        {req.valid ? (
                            <CheckCircleIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                        ) : (
                            <div className="w-4 h-4 rounded-full border border-gray-300 dark:border-gray-600 flex-shrink-0" />
                        )}
                        <span className="min-w-0 grow [overflow-wrap:anywhere]">{req.label}</span>{password && <span className="signup-password-rule-status max-w-[42%] shrink-0 text-end [overflow-wrap:anywhere] text-text-body dark:text-dark-text-body">{req.valid ? 'Met' : 'Still needed'}</span>}
                    </li>
                ))}
            </ul>
            <div className="absolute top-full left-6 -mt-[6px] w-3 h-3 bg-white dark:bg-dark-surface border-b border-r border-gray-200 dark:border-dark-border transform rotate-45"></div>
        </div>
    );
};

// Keep the same six decimal values regardless of the keyboard's digit script.
const verificationDigits = (value: string) =>
    (value.match(/\p{Decimal_Number}/gu) ?? []).slice(0, 6).map(digit => {
        const point = digit.codePointAt(0)!;
        let first = point;
        while (first > 0 && /\p{Decimal_Number}/u.test(String.fromCodePoint(first - 1))) first -= 1;
        return String((point - first) % 10);
    }).join('');

const revealAuthControlStatus = (control: HTMLElement, notice: string) => {
    const card = control.closest<HTMLElement>('.ww-auth-card');
    const scrolls = card && card.scrollHeight > card.clientHeight && /auto|scroll/.test(getComputedStyle(card).overflowY);
    revealPlanningFieldFeedback(control, notice, scrolls ? { element: card } : undefined);
};

const InputField: React.FC<{
    id: string;
    label: string;
    type: string;
    placeholder: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    required?: boolean;
    autoComplete?: string;
    emailMaxLength?: number;
    pasteWarningVersion?: number;
    onCompleteCodePaste?: (code: string) => void;
    extraDescription?: string;
    min?: string;
    max?: string;
    helpText?: string;
    inputRef?: React.Ref<HTMLInputElement>;
    errorText?: string;
    invalid?: boolean;
    onFocus?: () => void;
    onBlur?: () => void;
    children?: React.ReactNode;
    showToggle?: boolean;
    isPasswordVisible?: boolean;
    onToggleVisibility?: () => void;
}> = ({ id, label, type, placeholder, value, onChange, required = true, autoComplete, emailMaxLength, pasteWarningVersion, onCompleteCodePaste, extraDescription, min, max, helpText, inputRef, errorText, invalid, onFocus, onBlur, children, showToggle, isPasswordVisible, onToggleVisibility }) => {
    const [capsLock, setCapsLock] = useState(false);
    const [pasteWarning, setPasteWarning] = useState<false | 'limit' | 'otp-no-digits' | 'email-limit'>(false);
    const maxLength = id === 'username' ? 20 : id === 'email' ? emailMaxLength : id.toLowerCase().includes('password') ? 64 : undefined;
    useEffect(() => { setPasteWarning(false); }, [maxLength, pasteWarningVersion]);
    const describe = [extraDescription, helpText ? `${id}-help` : undefined, errorText ? `${id}-error` : '', capsLock && showToggle ? `${id}-caps-lock` : '', pasteWarning ? `${id}-paste-warning` : ''].filter(Boolean).join(' ') || undefined;
    const checkCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
        const on = event.getModifierState('CapsLock');
        setCapsLock(on);
        if (on && !capsLock) revealAuthControlStatus(event.currentTarget, `${id}-caps-lock`);
    };
    return (
    <div className="ww-account-field relative" onFocus={onFocus} onBlur={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) onBlur?.();
    }}>
        <label htmlFor={id} className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
            {label}
        </label>
        {children}
        <div className="relative">
            <input
                ref={inputRef}
                type={showToggle ? (isPasswordVisible ? 'text' : 'password') : type}
                id={id}
                aria-invalid={errorText || invalid ? true : undefined}
                aria-keyshortcuts={showToggle && isPasswordVisible ? 'Escape' : undefined}
                aria-describedby={describe}
                placeholder={placeholder}
                className={`w-full h-11 px-4 ${showToggle ? 'pr-16' : ''} rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich`}
                required={required}
                minLength={id === 'username' ? 3 : undefined}
                maxLength={id === 'email' ? undefined : maxLength}
                autoComplete={autoComplete ?? (id === 'email' ? 'email' : id === 'username' ? 'username' : id === 'otp' ? 'one-time-code' : id === 'confirmPassword' ? 'new-password' : undefined)}
                inputMode={id === 'otp' ? 'numeric' : undefined}
                value={value}
                onChange={event => {
                    const field = event.currentTarget;
                    // Native email fields hide their selection and otherwise truncate a partial paste.
                    // Check the complete edit instead, allowing a retained longer address to be shortened.
                    if (id === 'email' && typeof maxLength === 'number' && field.value.length > maxLength && field.value.length >= value.length) {
                        setPasteWarning('email-limit');
                        revealAuthControlStatus(field, `${id}-paste-warning`);
                        return;
                    }
                    setPasteWarning(false);
                    onChange(event);
                }}
                onPaste={id === 'email' || id === 'username' || id === 'otp' || showToggle ? event => {
                    const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
                    // Email inputs do not expose selectionStart on all browsers.
                    // Only reject text that could not fit even if the whole address were selected.
                    const field = event.currentTarget;
                    const retained = id === 'username' || id === 'otp' || showToggle
                        ? field.value.length - ((field.selectionEnd ?? 0) - (field.selectionStart ?? 0))
                        : 0;
                    const limit = id === 'otp' ? 6 : maxLength;
                    const pastedLength = id === 'otp' ? (pasted.match(/\p{Decimal_Number}/gu) ?? []).length : pasted.length;
                    // A whole new code replaces the old entry, even without selecting it first.
                    if (id === 'otp' && pastedLength === 6 && retained > 0 && onCompleteCodePaste) {
                        event.preventDefault();
                        setPasteWarning(false);
                        onCompleteCodePaste(verificationDigits(pasted));
                        return;
                    }
                    const noOtpDigits = id === 'otp' && pasted.length > 0 && pastedLength === 0;
                    if (noOtpDigits || (typeof limit === 'number' && retained + pastedLength > limit)) {
                        event.preventDefault();
                        setPasteWarning(noOtpDigits ? 'otp-no-digits' : 'limit');
                        revealAuthControlStatus(field, `${id}-paste-warning`);
                    } else if (id === 'otp') setPasteWarning(false);
                } : undefined}
                min={min}
                max={max}
                onBlur={() => setCapsLock(false)}
                onKeyDown={showToggle ? checkCapsLock : undefined}
                onKeyUp={showToggle ? checkCapsLock : undefined}
            />
            {showToggle && (
                <button
                    type="button"
                    onClick={onToggleVisibility}
                    className="absolute right-1 top-1/2 grid min-h-10 min-w-11 -translate-y-1/2 place-items-center rounded-lg px-2 text-xs font-semibold text-text-body hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body dark:hover:bg-dark-surface"
                    aria-controls={id}
                    aria-label={`${isPasswordVisible ? 'Hide' : 'Show'} ${id === 'confirmPassword' ? 'confirmation password' : 'password'}`}
                >
                    {isPasswordVisible ? 'Hide' : 'Show'}
                </button>
            )}
        </div>
        {showToggle && <p id={`${id}-caps-lock`} role="status" className={capsLock ? "mt-1 text-sm font-medium text-text-body dark:text-dark-text-body" : "sr-only"}>{capsLock ? "Caps Lock is on." : ""}</p>}
        {helpText && <p id={`${id}-help`} className="mt-1 text-xs font-sans leading-relaxed text-text-body dark:text-dark-text-body">{helpText}</p>}
        {errorText && <p id={`${id}-error`} className="ww-account-message error mt-2" role="alert">{errorText}</p>}
        {pasteWarning && <p id={`${id}-paste-warning`} className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">{pasteWarning === 'otp-no-digits' ? 'Clipboard text has no digits. Your code is unchanged.' : pasteWarning === 'email-limit' ? `Email addresses can be up to ${maxLength} characters here. Your email is unchanged.` : <>Nothing was pasted. {id === 'otp' ? 'Verification codes have six digits.' : `This field allows up to ${maxLength} characters.`}</>}</p>}
    </div>
    );
};

const LegalModal: React.FC<{ isOpen: boolean; onClose: () => void; title: string; content: React.ReactNode }> = ({ isOpen, onClose, title, content }) => {
    const dialogRef = useDialog(isOpen, onClose);
    if (!isOpen) return null;
    return (
        <div className="account-v2-dialog fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
            <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="account-legal-title" className="bg-surface dark:bg-dark-surface w-full max-w-2xl max-h-[80vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-300">
                <div className="shrink-0 p-6 [@media(max-height:420px)]:p-[12px] border-b border-gray-100 dark:border-dark-border flex justify-between gap-2 items-center">
                    <h3 id="account-legal-title" tabIndex={-1} data-dialog-focus className="min-w-0 rounded-sm [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-xl [@media(max-height:420px)]:text-lg [@media(max-height:420px)]:leading-tight font-sans font-bold text-text-rich dark:text-dark-text-rich">{title}</h3>
                    <button type="button" onClick={onClose} aria-label={`Close ${title}`} className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center p-2 [@media(max-height:420px)]:p-[8px] focus-visible:outline focus-visible:outline-2 rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors">
                        <XMarkIcon className="w-6 h-6 [@media(max-height:420px)]:size-[20px]" />
                    </button>
                </div>
                <div role="region" aria-labelledby="account-legal-title" tabIndex={0} className="min-h-0 min-w-0 p-8 [@media(max-height:420px)]:p-[12px] [overflow-wrap:anywhere] overflow-y-auto overscroll-contain font-serif text-text-body dark:text-dark-text-body prose prose-sm dark:prose-invert focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2">
                    {content}
                </div>
                <div className="shrink-0 p-6 [@media(max-height:420px)]:hidden border-t border-gray-100 dark:border-dark-border flex justify-end">
                    <button onClick={onClose} className="min-h-[44px] min-w-[44px] bg-accent text-white px-6 py-2 rounded-xl font-sans font-semibold hover:bg-primary transition-colors focus-visible:outline focus-visible:outline-2">Close</button>
                </div>
            </div>
        </div>
    );
};

export const AuthPage: React.FC<AuthPageProps> = ({ onLogin, initialView = 'login' }) => {
    const [view, setView] = useState<'login' | 'signup' | 'forgot' | 'otp'>(() => {
        const requestedView = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('view');
        return requestedView === 'login' || requestedView === 'signup' || requestedView === 'forgot' ? requestedView : initialView;
    });
    const [email, setEmail] = useState('');
    const signupEmailLimit = 50;
    const signupEmailTooLong = view === 'signup' && email.length > signupEmailLimit;
    const authEmailInput = useRef<HTMLInputElement>(null);
    const [authEmailFormatInvalid, setAuthEmailFormatInvalid] = useState(false);
    const [resetEmailMissing, setResetEmailMissing] = useState(false);
    const newAccountVerification = useRef<string | null>(null);
    const duplicateSignupEmail = useRef<{ address: string; message: string } | null>(null);
    const updateAuthEmail = (value: string) => {
        setEmail(value);
        const rejection = duplicateSignupEmail.current;
        if (view === 'signup' && rejection && value.trim().toLowerCase() !== rejection.address) {
            duplicateSignupEmail.current = null;
            setError(current => current === rejection.message ? null : current);
        } else if (view === 'login' || view === 'forgot') {
            setError(null);
        }
    };
    const [password, setPassword] = useState('');
    const [loginEmailMissing, setLoginEmailMissing] = useState(false);
    const [loginPasswordMissing, setLoginPasswordMissing] = useState(false);
    const passwordInput = useRef<HTMLInputElement>(null);
    const [showPasswordRequirementsError, setShowPasswordRequirementsError] = useState(false);
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPasswordMismatch, setShowPasswordMismatch] = useState(false);
    const confirmationPasswordInput = useRef<HTMLInputElement>(null);
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    useEffect(() => {
        const onVisibility = () => {
            if (!document.hidden) return;
            setShowPassword(false);
            setShowConfirmPassword(false);
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);
    const [username, setUsername] = useState('');
    const [usernameChecked, setUsernameChecked] = useState(false);
    const [duplicateSignupUsername, setDuplicateSignupUsername] = useState<string | null>(null);
    const usernameInput = useRef<HTMLInputElement>(null);
    const [birthday, setBirthday] = useState('');
    const [birthdayError, setBirthdayError] = useState('');
    const birthdayGroup = useRef<HTMLDivElement>(null);
    const showBirthdayError = (message: string, focusYear = false) => {
        setBirthdayError(message);
        requestAnimationFrame(() => {
            birthdayGroup.current?.scrollIntoView({ block: 'center' });
            const control = birthdayGroup.current?.querySelector<HTMLSelectElement>(focusYear ? 'select[id$="-year"]' : 'select:invalid') || birthdayGroup.current?.querySelector('select');
            control?.focus({ preventScroll: true });
            const notice = focusYear && control?.getAttribute('aria-describedby')?.split(' ').find(id => id.endsWith('-year-error'));
            if (control && notice) revealAuthControlStatus(control, notice);
        });
    };
    const [otp, setOtp] = useState('');
    const [verificationCompletedElsewhere, setVerificationCompletedElsewhere] = useState(false);
    const [otpCodeRejected, setOtpCodeRejected] = useState(false);
    const otpInput = useRef<HTMLInputElement>(null);
    const otpRequestReceipt = useRef<HTMLParagraphElement>(null);
    const otpResendByAddress = useRef(new Map<string, number>());
    const otpAddress = email.trim().toLowerCase();
    const [otpCooldownClock, setOtpCooldownClock] = useState(() => Date.now());
    const otpResendAt = otpResendByAddress.current.get(otpAddress) ?? 0;
    const otpResendCooldown = Math.max(0, Math.ceil((otpResendAt - otpCooldownClock) / 1000));
    const [resendingOtp, setResendingOtp] = useState(false);
    const [termsAccepted, setTermsAccepted] = useState(false);
    const [privacyAccepted, setPrivacyAccepted] = useState(false);
    const [missingAgreement, setMissingAgreement] = useState<'terms' | 'privacy' | null>(null);
    const showMissingAgreement = (agreement: 'terms' | 'privacy') => (event: React.InvalidEvent<HTMLInputElement>) => {
        const field = event.currentTarget;
        const firstInvalid = field.form?.querySelector('input:invalid, select:invalid, textarea:invalid');
        if (firstInvalid !== field) return;
        event.preventDefault();
        setMissingAgreement(agreement);
        field.focus({ preventScroll: true });
        revealAuthControlStatus(field, `signup-${agreement}-missing`);
    };
    const [error, setError] = useState<string | null>(null);
    const [successMsg, setSuccessMsg] = useState<string | null>(null);
    const [resetRequestedEmail, setResetRequestedEmail] = useState<string | null>(null);
    const resetRequested = resetRequestedEmail !== null && resetRequestedEmail === email;
    const [resetCooldown, setResetCooldown] = useState(0);
    const resetResendAt = useRef(0);
    useEffect(() => {
        if (!resetCooldown) return;
        const update = () => setResetCooldown(Math.max(0, Math.ceil((resetResendAt.current - Date.now()) / 1000)));
        const timer = window.setTimeout(update, 1000);
        window.addEventListener('focus', update);
        return () => { window.clearTimeout(timer); window.removeEventListener('focus', update); };
    }, [resetCooldown]);
    const [isLoading, setIsLoading] = useState(false);
    const [loadingMessage, setLoadingMessage] = useState('');
    const authLoadingNotice = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!isLoading) return;
        const notice = authLoadingNotice.current;
        if (!notice) return;
        const frame = requestAnimationFrame(() => {
            const bounds = notice.getBoundingClientRect();
            const viewport = window.visualViewport;
            const top = (viewport?.offsetTop ?? 0) + 8;
            const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 8;
            if (bounds.top < top || bounds.bottom > bottom) notice.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [isLoading]);
    const confirmationHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (view !== 'otp' || !verificationCompletedElsewhere || isLoading || resendingOtp) return;
        const heading = confirmationHeading.current;
        if (!heading) return;
        if (document.activeElement === document.body) heading.focus();
        else heading.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, [view, verificationCompletedElsewhere, isLoading, resendingOtp]);
    const keyboardSubmit = useRef(false);
    const resetFocusTrigger = useRef<Element | null>(null);
    const resetRetryTrigger = useRef<HTMLElement | null>(null);
    const focusAuthEntry = useRef<'forgot' | 'login' | 'signup' | null>(null);
    const revealReceiptReturn = useRef(false);
    const revealAuthEntry = useRef<'forgot' | 'login' | 'signup' | null>(null);
    useEffect(() => {
        if (view === 'login' && revealReceiptReturn.current) {
            revealReceiptReturn.current = false;
            const frame = requestAnimationFrame(() => {
                const heading = confirmationHeading.current;
                if (!heading) return;
                const box = heading.getBoundingClientRect();
                const viewport = window.visualViewport;
                const top = viewport?.offsetTop ?? 0;
                const height = viewport?.height ?? window.innerHeight;
                if (box.top < top || box.bottom > top + height) heading.scrollIntoView({ block: 'start', behavior: 'instant' });
            });
            return () => cancelAnimationFrame(frame);
        }
        if (view === focusAuthEntry.current) {
            focusAuthEntry.current = null;
            confirmationHeading.current?.focus();
            return;
        }
        if (view !== revealAuthEntry.current) return;
        revealAuthEntry.current = null;
        const frame = requestAnimationFrame(() => confirmationHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' }));
        return () => cancelAnimationFrame(frame);
    }, [view]);
    const verificationFocusTrigger = useRef<Element | null>(null);
    const accountFormRetryTrigger = useRef<HTMLElement | null>(null);
    const duplicateUsernameTrigger = useRef<HTMLElement | null>(null);
    const authFormErrorNotice = useRef<HTMLParagraphElement>(null);
    const otpRetry = useRef<{ trigger: HTMLElement; replaceCode: boolean } | null>(null);
    useEffect(() => {
        if (isLoading) return;
        const pending = otpRetry.current;
        otpRetry.current = null;
        if (!pending || view !== 'otp' || !error ||
            (document.activeElement !== document.body && document.activeElement !== pending.trigger)) return;
        if (pending.replaceCode && otpInput.current) {
            otpInput.current.focus();
            otpInput.current.select();
        } else if (pending.trigger.isConnected) {
            pending.trigger.focus();
        }
    }, [error, isLoading, view]);
    useEffect(() => {
        if (isLoading) return;
        const trigger = accountFormRetryTrigger.current;
        accountFormRetryTrigger.current = null;
        if ((view === 'login' || view === 'signup') && error && trigger?.isConnected &&
            (document.activeElement === document.body || document.activeElement === trigger)) {
            trigger.focus({ preventScroll: true });
            revealAuthControlStatus(trigger, 'ww-auth-form-error');
        }
    }, [error, isLoading, view]);
    useEffect(() => {
        if (isLoading) return;
        const trigger = duplicateUsernameTrigger.current;
        duplicateUsernameTrigger.current = null;
        const field = usernameInput.current;
        if (view !== 'signup' || !duplicateSignupUsername || !field || !trigger?.isConnected
            || (document.activeElement !== document.body && document.activeElement !== trigger)) return;
        field.focus({ preventScroll: true });
        revealAuthControlStatus(field, 'username-error');
    }, [duplicateSignupUsername, isLoading, view]);
    useEffect(() => {
        const trigger = verificationFocusTrigger.current;
        if (isLoading || view !== 'otp' || !trigger) return;
        verificationFocusTrigger.current = null;
        if (document.activeElement === trigger || document.activeElement === document.body) {
            confirmationHeading.current?.focus();
        }
    }, [isLoading, view]);
    useEffect(() => {
        const trigger = resetFocusTrigger.current;
        if (isLoading || view !== 'forgot' || !resetRequested || !trigger) return;
        resetFocusTrigger.current = null;
        if (document.activeElement === trigger || document.activeElement === document.body) {
            confirmationHeading.current?.focus();
        }
    }, [isLoading, resetRequested, view]);

    useEffect(() => {
        if (isLoading) return;
        const trigger = resetRetryTrigger.current;
        resetRetryTrigger.current = null;
        if (view === 'forgot' && error && trigger?.isConnected &&
            (document.activeElement === document.body || document.activeElement === trigger)) {
            trigger.focus({ preventScroll: true });
            revealAuthControlStatus(trigger, 'ww-auth-form-error');
        }
    }, [error, isLoading, view]);

    // Google Auth State
    const [showGoogleProfileModal, setShowGoogleProfileModal] = useState(false);
    const [pendingGoogleUser, setPendingGoogleUser] = useState<User | null>(null);

    const googleButtonRef = useRef<HTMLDivElement>(null);
    const [googleButtonReady, setGoogleButtonReady] = useState(false);
    const [googleButtonCompact, setGoogleButtonCompact] = useState(false);
    const [googleButtonTimedOut, setGoogleButtonTimedOut] = useState(false);
    const [showGoogleAvailability, setShowGoogleAvailability] = useState(false);
    const googleAvailabilityRef = useRef<HTMLParagraphElement>(null);
    const googleAvailabilityMessage = !import.meta.env.VITE_GOOGLE_CLIENT_ID
        ? 'Google sign-in is unavailable. You can continue with email.'
        : googleButtonTimedOut
            ? 'Google sign-in didn’t load. Continue with email, or reload to try Google again.'
            : 'Google sign-in is still loading. You can continue with email.';
    useEffect(() => {
        const notice = googleAvailabilityRef.current;
        if (!showGoogleAvailability || !notice) return;
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > window.innerHeight - 24) {
            notice.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
    }, [showGoogleAvailability]);

    // --- Stable refs for Google GIS callback (avoids stale closure) ---
    const googleCallbackRef = useRef<(response: any) => void>(() => {});
    const isGoogleProcessingRef = useRef(false); // Prevents concurrent API calls

    const [modalContent, setModalContent] = useState<{ title: string; content: React.ReactNode } | null>(null);
    const [isPasswordFocused, setIsPasswordFocused] = useState(false);
    const { trackEvent } = useAnalytics();

    // Keep the callback ref always pointing to the latest handler
    const handleGoogleResponse = useCallback(async (response: any) => {
        // Guard against concurrent calls (Google popup can fire multiple times)
        if (isGoogleProcessingRef.current) return;
        isGoogleProcessingRef.current = true;

        setIsLoading(true);
        setLoadingMessage('Finishing your Google sign-in…');
        setError(null);
        try {
            const result = await api.googleLogin(response.credential);
            if (result) {
                if (result.needsProfileCompletion) {
                    // New user from Google, need additional profile details
                    setPendingGoogleUser(result.user);
                    setShowGoogleProfileModal(true);
                } else {
                    // Returning user, log them straight in
                    onLogin(result.user);
                }
            } else {
                throw new Error("Could not log in with Google.");
            }
        } catch (err: any) {
            setError(err.message || 'Google Auth Error');
        } finally {
            setIsLoading(false);
            setLoadingMessage('');
            isGoogleProcessingRef.current = false;
        }
    }, [onLogin]);

    // Always keep the ref current — this is what Google GIS will call
    useEffect(() => {
        googleCallbackRef.current = handleGoogleResponse;
    }, [handleGoogleResponse]);

    // --- Effect 1: Initialize Google GIS exactly ONCE ---
    useEffect(() => {
        const doInit = () => {
            if (googleGsiInitialized) return; // Already initialized this session
            if (!window.google?.accounts?.id) return; // Script not loaded yet

            const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
            if (!clientId) {
                console.error('[GoogleAuth] VITE_GOOGLE_CLIENT_ID is not set');
                return;
            }

            // The stable wrapper delegates to googleCallbackRef, which always
            // points to the latest handleGoogleResponse. This avoids the stale
            // closure problem — Google GIS captures this wrapper once, but the
            // ref it reads from is always current.
            window.google.accounts.id.initialize({
                client_id: clientId,
                callback: (resp: any) => googleCallbackRef.current(resp),
                auto_select: false,
                cancel_on_tap_outside: true,
            });

            googleGsiInitialized = true;
        };

        // Try immediately (script may already be loaded)
        doInit();

        // If not loaded yet, poll with a bounded interval
        if (!googleGsiInitialized) {
            let attempts = 0;
            const maxAttempts = 100; // 10 seconds max
            const intervalId = setInterval(() => {
                attempts++;
                if (window.google?.accounts?.id) {
                    doInit();
                    clearInterval(intervalId);
                } else if (attempts >= maxAttempts) {
                    console.warn('[GoogleAuth] Google GIS script failed to load after 10s');
                    clearInterval(intervalId);
                }
            }, 100);

            return () => clearInterval(intervalId);
        }
    }, []); // Runs once on mount — initialization is module-level guarded

    // --- Effect 2: Render the Google button (separate from initialization) ---
    // This runs whenever `view` changes so the button text updates (signin_with vs signup_with)
    useEffect(() => {
        setGoogleButtonReady(false);
        setGoogleButtonTimedOut(false);
        setShowGoogleAvailability(false);
        if (view === 'otp' || view === 'forgot') return; // No Google button on these views
        let waitId: number | undefined;
        let timeoutId: number | undefined;
        let lastRenderedWidth: number | undefined;
        const container = googleButtonRef.current?.parentElement;
        const stopWaiting = () => {
            if (waitId !== undefined) window.clearInterval(waitId);
            if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        };

        const renderBtn = () => {
            const host = googleButtonRef.current;
            if (!googleGsiInitialized || !window.google?.accounts?.id || !host || !container?.clientWidth) return;
            const compact = container.clientWidth < 250;
            const renderWidth = compact ? 0 : Math.min(container.clientWidth, 400);
            if (lastRenderedWidth === renderWidth) return;
            lastRenderedWidth = renderWidth;

            // Keep Google's standard button where it fits and use its official icon on narrower forms.
            // Measure the container, not the hidden or compact button host.
            host.replaceChildren();
            window.google.accounts.id.renderButton(host, {
                theme: document.documentElement.classList.contains('dark') ? 'filled_black' : 'outline',
                size: 'large',
                text: view === 'signup' ? 'signup_with' : 'signin_with',
                shape: 'rectangular',
                ...(compact ? { type: 'icon' } : { type: 'standard', logo_alignment: 'left', width: renderWidth }),
            });
            setGoogleButtonCompact(compact);
            setGoogleButtonReady(true);
        };

        // Defer to next animation frame so the DOM has painted and offsetWidth is accurate
        const rafId = requestAnimationFrame(() => {
            if (googleGsiInitialized) {
                renderBtn();
            } else {
                // If GIS hasn't initialized yet, wait briefly then try
                waitId = window.setInterval(() => {
                    if (googleGsiInitialized) {
                        stopWaiting();
                        renderBtn();
                    }
                }, 150);
                // Tell the fallback action when this view is no longer waiting.
                timeoutId = window.setTimeout(() => {
                    stopWaiting();
                    setGoogleButtonTimedOut(true);
                }, 5000);
            }
        });

        const observer = container && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(renderBtn) : null;
        if (observer && container) observer.observe(container);
        else window.addEventListener('resize', renderBtn);
        return () => {
            cancelAnimationFrame(rafId);
            stopWaiting();
            observer?.disconnect();
            window.removeEventListener('resize', renderBtn);
        };
    }, [view]);

    const startOtpResendCooldown = () => {
        const now = Date.now();
        for (const [address, deadline] of otpResendByAddress.current) {
            if (deadline <= now) otpResendByAddress.current.delete(address);
        }
        otpResendByAddress.current.set(otpAddress, now + 60_000);
        setOtpCooldownClock(now);
    };

    useEffect(() => {
        if (view !== 'otp' || !otpResendCooldown) return;
        const update = () => setOtpCooldownClock(Date.now());
        update();
        const timer = window.setInterval(update, 1000);
        window.addEventListener('focus', update);
        document.addEventListener('visibilitychange', update);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', update);
            document.removeEventListener('visibilitychange', update);
        };
    }, [view, otpAddress, otpResendCooldown > 0]);

    const handleGoogleProfileComplete = (user: User) => {
        setShowGoogleProfileModal(false);
        onLogin(user);
    };


    const calculateAge = (birthDateString: string) => {
        const birthDate = new Date(birthDateString);
        const today = new Date();
        // The selector supplies a calendar date, so retain its UTC components
        // rather than shifting the birthday to the previous local date.
        let age = today.getFullYear() - birthDate.getUTCFullYear();
        const m = today.getMonth() - birthDate.getUTCMonth();
        if (m < 0 || (m === 0 && today.getDate() < birthDate.getUTCDate())) {
            age--;
        }
        return age;
    };

    const validatePassword = (pw: string) => {
        const hasLength = pw.length >= 8 && pw.length <= 64;
        const hasUpper = /[A-Z]/.test(pw);
        const hasLower = /[a-z]/.test(pw);
        const hasNumber = /\d/.test(pw);
        const hasSpecial = /[@$!%*?&]/.test(pw);
        return hasLength && hasUpper && hasLower && hasNumber && hasSpecial;
    };
    const passwordRequirementsError = view === 'signup' && showPasswordRequirementsError && !validatePassword(password);
    // Keep the controls after the checklist stable when focus leaves a filled password.
    const passwordChecklistVisible = view === 'signup' && (isPasswordFocused || Boolean(password) || passwordRequirementsError);
    useEffect(() => {
        if (!passwordChecklistVisible) return;
        let frame: number | undefined;
        const revealChecklist = () => {
            if (frame !== undefined) return;
            frame = requestAnimationFrame(() => {
                frame = undefined;
                const field = passwordInput.current;
                const checklist = document.getElementById('signup-password-requirements');
                if (!field || !checklist || document.activeElement !== field) return;
                const viewport = window.visualViewport;
                const safeTop = (viewport?.offsetTop ?? 0) + 8;
                const safeBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 8;
                const input = field.getBoundingClientRect();
                const hints = checklist.getBoundingClientRect();
                const top = Math.min(input.top, hints.top), bottom = Math.max(input.bottom, hints.bottom);
                if (bottom - top <= safeBottom - safeTop) {
                    const shift = top < safeTop ? top - safeTop : bottom > safeBottom ? bottom - safeBottom : 0;
                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                } else if (input.top < safeTop || input.bottom > safeBottom) {
                    field.scrollIntoView({ block: 'center', behavior: 'instant' });
                }
            });
        };
        revealChecklist();
        window.addEventListener('resize', revealChecklist);
        const viewport = window.visualViewport;
        viewport?.addEventListener('resize', revealChecklist);
        const checklist = document.getElementById('signup-password-requirements');
        const checklistSize = checklist && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(revealChecklist) : null;
        if (checklist && checklistSize) checklistSize.observe(checklist);
        return () => {
            checklistSize?.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
            window.removeEventListener('resize', revealChecklist);
            viewport?.removeEventListener('resize', revealChecklist);
        };
    }, [passwordChecklistVisible]);

    const getFriendlyError = (err: any): string => {
        const msg = err?.message || '';

        // Network / connectivity errors
        if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
            return 'Unable to connect to the server. Please check your internet connection and try again.';
        }
        if (msg.includes('timeout') || msg.includes('Timeout')) {
            return 'The request timed out. Please try again.';
        }

        // Strip "Error: " prefix if the backend still sends it
        const cleaned = msg.replace(/^Error:\s*/i, '').trim();

        // If the message is empty or too technical
        if (!cleaned || cleaned === 'Unauthorized' || cleaned === 'Internal Server Error') {
            return 'Something went wrong. Please try again.';
        }

        return cleaned;
    };

    const acceptCompletedVerification = (err: unknown, message: string) => {
        if (!(err instanceof api.ApiError) || err.status !== 400 || message !== 'Email is already verified.') return false;
        newAccountVerification.current = null;
        otpRetry.current = null;
        setOtp('');
        setOtpCodeRejected(false);
        setError(null);
        setSuccessMsg(null);
        setPassword('');
        setConfirmPassword('');
        setVerificationCompletedElsewhere(true);
        return true;
    };

    const handleAuthAction = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isLoading || (view === 'otp' && (resendingOtp || verificationCompletedElsewhere))) return;
        const submitTrigger = keyboardSubmit.current ? document.activeElement : null;
        setResendOtpError(false);
        const resetTrigger = view === 'forgot' ? submitTrigger : null;
        const nativeSubmit = (e.nativeEvent as SubmitEvent).submitter;
        keyboardSubmit.current = false;
        setOtpCodeRejected(false);
        duplicateSignupEmail.current = null;
        setError(null);
        setSuccessMsg(null);
        if (signupEmailTooLong) {
            const field = authEmailInput.current;
            field?.focus({ preventScroll: true });
            if (field) revealAuthControlStatus(field, 'email-error');
            return;
        }
        if (view === 'signup' && !username.trim()) {
            setUsernameChecked(true);
            const field = usernameInput.current;
            field?.focus({ preventScroll: true });
            if (field) revealAuthControlStatus(field, 'username-error');
            return;
        }
        if (view === 'signup' && !validatePassword(password)) {
            setShowPasswordRequirementsError(true);
            setShowPasswordMismatch(false);
            passwordInput.current?.focus();
            return;
        }
        setShowPasswordRequirementsError(false);
        if (view === 'signup' && password !== confirmPassword) {
            setShowPasswordMismatch(true);
            confirmationPasswordInput.current?.focus();
            return;
        }
        setShowPasswordMismatch(false);
        if (view === 'login' || view === 'signup') {
            setShowPassword(false);
            setShowConfirmPassword(false);
        }
        setIsLoading(true);
        setLoadingMessage(
            view === 'login' ? 'Signing you in…' :
            view === 'signup' ? 'Creating your account…' :
            view === 'otp' ? 'Verifying your email…' :
            'Sending your reset link…',
        );

        try {
            if (view === 'login') {
                const user = await api.login(email, password);
                if (user) {
                    trackEvent('auth', 'login_success', 'email');
                    onLogin(user);
                }
            } else if (view === 'signup') {
                // Signup Validations
                if (!birthday) {
                    showBirthdayError("Birthday is required.");
                    return;
                }

                const age = calculateAge(birthday);
                if (age < 13 || age > 100) {
                    showBirthdayError(age > 100
                        ? "This signup form accepts ages 13 through 100. Double-check your birth year."
                        : "For your safety, you must be at least 13 years old to create an account on WordWeft.", true);
                    return;
                }
                if (!termsAccepted || !privacyAccepted) throw new Error("Please accept the Terms and Privacy Policy.");

                setDuplicateSignupUsername(null);
                const result = await api.signup(username, email, password, birthday);
                if (result.requiresOtp) {
                    trackEvent('auth', 'signup_success', 'otp_required');
                    newAccountVerification.current = email.trim().toLowerCase();
                    setSuccessMsg(result.message);
                    verificationFocusTrigger.current = submitTrigger;
                    setView('otp');
                    startOtpResendCooldown();
                } else if (result.user) {
                    trackEvent('auth', 'signup_success', 'direct');
                    onLogin(result.user, { newAccount: true });
                }
            } else if (view === 'otp') {
                if (otp.length !== 6) {
                    setOtpCodeRejected(true);
                    throw new Error("Please enter a valid 6-digit code.");
                }
                const user = await api.verifyOtp(email, otp);
                const newAccount = newAccountVerification.current === email.trim().toLowerCase();
                newAccountVerification.current = null;
                onLogin(user, { newAccount });
            } else if (view === 'forgot') {
                if (resetCooldown > 0) return;
                const rawReceipt = await api.forgotPassword(email);
                const acceptedText = 'If an account exists with that email, a password reset link has been sent.';
                let receipt: unknown = typeof rawReceipt === 'string' ? rawReceipt.trim() : rawReceipt;
                if (typeof receipt === 'string' && receipt !== acceptedText) {
                    try { receipt = JSON.parse(receipt); } catch { /* Only a recognized receipt starts the countdown. */ }
                }
                const response = receipt && typeof receipt === 'object' ? receipt as { success?: unknown; status?: unknown } : null;
                const status = typeof response?.status === 'string' ? response.status.trim().toLowerCase() : '';
                const accepted = receipt === acceptedText
                    || ((response?.success === true || response?.success === 'true') && !/^(?:error|failed|failure)$/.test(status));
                if (!accepted) throw new Error('WordWeft couldn’t confirm the reset request. Try requesting the link again.');
                resetFocusTrigger.current = resetTrigger;
                setResetRequestedEmail(email);
                resetResendAt.current = Date.now() + 60_000;
                setResetCooldown(60);
            }
        } catch (err: any) {
             const errorMsg = getFriendlyError(err);
             if (view === 'otp' && acceptCompletedVerification(err, errorMsg)) return;
             if (view === 'signup' && err instanceof api.ApiError && [400, 409].includes(err.status)
                 && errorMsg === 'This username is already taken. Please choose another one.') {
                 setDuplicateSignupUsername(errorMsg);
                 duplicateUsernameTrigger.current = nativeSubmit instanceof HTMLElement ? nativeSubmit : null;
                 trackEvent('auth', 'signup_fail', errorMsg);
                 return;
             }
             if (view === 'signup' && err instanceof api.ApiError && [400, 409].includes(err.status)
                 && /^An account with this email already exists\b/i.test(errorMsg)) {
                 duplicateSignupEmail.current = { address: email.trim().toLowerCase(), message: errorMsg };
             }
             setError(errorMsg);
             if (view === 'otp' && err instanceof api.ApiError && [400, 401, 422].includes(err.status)) setOtpCodeRejected(true);
             trackEvent('auth', view === 'login' ? 'login_fail' : view === 'signup' ? 'signup_fail' : 'auth_error', errorMsg);
             if (view === 'login' && errorMsg.includes("Email not verified")) {
                 setError(null);
                 verificationFocusTrigger.current = submitTrigger;
                 setView('otp');
                 setSuccessMsg("Please check your email for the verification code. You can request a new one below.");
             } else if ((view === 'login' || view === 'signup') && submitTrigger instanceof HTMLElement) {
                 accountFormRetryTrigger.current = submitTrigger;
             } else if (view === 'forgot' && submitTrigger instanceof HTMLElement) {
                 resetRetryTrigger.current = submitTrigger;
             } else if (view === 'otp' && submitTrigger instanceof HTMLElement) {
                 otpRetry.current = { trigger: submitTrigger, replaceCode: err instanceof api.ApiError && [400, 401, 422].includes(err.status) };
             }
        } finally {
            setIsLoading(false);
            setLoadingMessage('');
        }
    };

    const [resendOtpError, setResendOtpError] = useState(false);
    const [otpPasteWarningVersion, setOtpPasteWarningVersion] = useState(0);
    const updateVerificationCode = (value: string) => {
        if (otpCodeRejected && value !== otp) { setOtpCodeRejected(false); setError(null); }
        setOtp(value);
    };
    const handleResendOtp = async (focusTrigger: HTMLButtonElement | null) => {
        if (otpResendAt > Date.now() || resendingOtp || isLoading || verificationCompletedElsewhere) return;
        const oldCode = otp;
        setResendOtpError(false);
        setResendingOtp(true);
        setError(null);
        setSuccessMsg(null);
        try {
           const rawMessage = await api.resendOtp(email);
           if (/^\s*<(?:!doctype[\s>]|html[\s>]|head[\s>]|body[\s>])/i.test(rawMessage)) {
               throw new Error('WordWeft couldn’t confirm whether a new code was sent. Your current code is still here. Check your inbox before requesting another.');
           }
           let receipt: unknown;
           try { receipt = JSON.parse(rawMessage); } catch { /* Older responses contain readably formatted plain text. */ }
           if (receipt && typeof receipt === 'object') {
               const response = receipt as { success?: unknown; status?: unknown };
               const status = typeof response.status === 'string' ? response.status.trim().toLowerCase() : '';
               if (response.success === false || response.success === 'false' || /^(?:error|failed|failure)$/.test(status)) {
                   throw new Error('WordWeft couldn’t confirm a new code. Your current code is still here.');
               }
           }
           const defaultMessage = 'A new verification code was requested. Check your inbox and spam folder.';
           const message = receipt && typeof receipt === 'object'
               ? 'message' in receipt && typeof receipt.message === 'string' && receipt.message.trim() ? receipt.message.trim() : defaultMessage
               : typeof receipt === 'string' ? receipt.trim() || defaultMessage : rawMessage.trim() || defaultMessage;
           setOtpCodeRejected(false);
           setOtp(current => current === oldCode ? '' : current);
           setOtpPasteWarningVersion(version => version + 1);
           setSuccessMsg(message);
           if (focusTrigger && document.activeElement === focusTrigger) {
               const field = otpInput.current;
               field?.focus();
               requestAnimationFrame(() => {
                   const receipt = otpRequestReceipt.current;
                   if (!field || document.activeElement !== field || !receipt) return;
                   const bottom = (window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? innerHeight) - 12;
                   const offset = receipt.getBoundingClientRect().bottom - bottom;
                   if (offset > 0) window.scrollBy({ top: offset, behavior: 'instant' });
               });
           }
           startOtpResendCooldown();
        } catch (err: any) {
           const errorMsg = getFriendlyError(err);
           if (acceptCompletedVerification(err, errorMsg)) return;
           setError(errorMsg);
           setResendOtpError(true);
           if (focusTrigger && document.activeElement === focusTrigger) requestAnimationFrame(() => {
               const notice = authFormErrorNotice.current;
               if (!notice?.isConnected || document.activeElement !== focusTrigger) return;
               const viewport = window.visualViewport;
               const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - 12;
               const shift = notice.getBoundingClientRect().bottom - bottom;
               if (shift > 0) window.scrollBy({ top: shift, behavior: 'instant' });
           });
        } finally {
           setResendingOtp(false);
        }
    };

    const showTerms = () => setModalContent({
        title: 'Terms of Service',
        content: (
            <div className="text-sm">
                <p className="mb-6 text-xs text-gray-500">Effective {TERMS_EFFECTIVE_DATE}</p>
                <LegalTermsContent compact />
            </div>
        ),
    });

    const showPrivacy = () => setModalContent({
        title: "Privacy Policy",
        content: (
            <div className="text-sm">
                <p>Read the full policy to see what information WordWeft collects, how cookies are used, and how to make a privacy request.</p>
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 max-w-full items-center rounded-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    Read the full Privacy Policy (opens in a new tab)
                </a>
                <p className="mt-3">Your sign-up form will stay open here.</p>
            </div>
        )
    });

    const resetForm = (newView: 'login' | 'signup' | 'forgot') => {
        // Persist only the public screen, not any form values or verification codes.
        const url = new URL(window.location.href);
        if (url.pathname === '/auth' && url.searchParams.get('view') !== newView && flushHistoryState()) {
            url.searchParams.set('view', newView);
            try {
                // This is the same form visit: do not remount it or add a Back step.
                window.history.replaceState(readHistoryState(), '', url);
            } catch (error) {
                if (!(error instanceof DOMException) || error.name !== 'SecurityError') throw error;
            }
        }
        setShowPasswordRequirementsError(false);
        setShowPasswordMismatch(false);
        setUsernameChecked(false);
        setAuthEmailFormatInvalid(false);
        setResetEmailMissing(false);
        setLoginEmailMissing(false);
        setLoginPasswordMissing(false);
        setView(newView);
        // This visit still has the confirmed reset request. Only its matching
        // email shows the receipt, and the existing cooldown expires on its own.
        duplicateSignupEmail.current = null;
        setError(null);
        setSuccessMsg(null);
        const switchingAccountForm = (view === 'login' && newView === 'signup') || (view === 'signup' && newView === 'login');
        if (!switchingAccountForm && !(view === 'login' && newView === 'forgot') && !((view === 'otp' || view === 'forgot') && newView === 'login')) setEmail('');
        if (view === 'otp') { setOtp(''); setOtpCodeRejected(false); setVerificationCompletedElsewhere(false); }
        setPassword('');
        setConfirmPassword('');
        setShowPassword(false);
        setShowConfirmPassword(false);
        setUsername('');
        setDuplicateSignupUsername(null);
        setBirthday('');
        setBirthdayError('');
        setTermsAccepted(false);
        setPrivacyAccepted(false);
        setMissingAgreement(null);
    };

    return (
        <div className="account-v2-auth ww-auth-page min-h-screen flex items-center justify-center bg-background dark:bg-dark-background p-4 animate-slide-in-bottom">
            <div className="ww-auth-layout">
            <aside className="ww-auth-artstrip" aria-hidden="true">
                <img src="/design-v2/assets/met-53681.jpg" alt="" />
                <img src="/design-v2/assets/met-45294.jpg" alt="" />
                <img src="/design-v2/assets/met-55020.jpg" alt="" />
            </aside>
            <div className="ww-auth-form-shell w-full max-w-md">
                <a href="/" className="ww-account-brand" aria-label="WordWeft home">
                    <WordWeftLogo /><span>WordWeft</span>
                </a>
                <div className="ww-auth-card relative bg-surface dark:bg-dark-surface rounded-3xl shadow-lifted p-8 max-h-[90vh] overflow-y-auto custom-scrollbar">
                    {isLoading && (
                        <div ref={authLoadingNotice} className="sticky -top-8 -mx-8 -mt-8 mb-5 z-50 min-h-[92px] px-6 py-4 flex items-center justify-center gap-3 bg-surface/95 dark:bg-dark-surface/95 border-b border-gray-200 dark:border-dark-border backdrop-blur-md" role="status" aria-live="assertive">
                            <span className="w-5 h-5 rounded-full border-2 border-accent/25 border-t-accent animate-spin" aria-hidden="true" />
                            <span className="font-sans text-sm font-semibold text-text-rich dark:text-dark-text-rich">{loadingMessage || 'Please wait…'}</span>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={() => goBackOrReplace('/')}
                        disabled={isLoading}
                        className="ww-auth-close absolute top-4 right-4 p-2 rounded-full text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-dark-surface-alt transition-colors"
                        aria-label={view === 'signup' ? 'Close sign-up' : view === 'forgot' ? 'Close password reset' : view === 'otp' ? 'Close email verification' : 'Close sign in'}
                    >
                        <XMarkIcon className="w-6 h-6" />
                    </button>

                    {(view === 'forgot' || view === 'otp') && (
                        <button type="button" disabled={isLoading || resendingOtp} onClick={event => {
                            if (event.detail === 0) focusAuthEntry.current = 'login';
                            resetForm('login');
                        }} className="ww-auth-back disabled:opacity-60 absolute top-4 left-4 p-2 rounded-full text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-dark-surface-alt transition-colors" aria-label="Back to sign in">
                            <ArrowLeftIcon className="w-5 h-5" /><span>Back to sign in</span>
                        </button>
                    )}

                    <h1 ref={confirmationHeading} tabIndex={-1} aria-describedby={view === 'otp' ? 'otp-email-destination' : view === 'forgot' && resetRequested ? 'reset-request-receipt' : undefined} className={`text-3xl font-bold text-center text-text-rich dark:text-dark-text-rich mb-2 font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${view === 'otp' || view === 'forgot' ? 'ww-reset-confirmation mx-auto w-fit' : ''}`}>
                        {view === 'login' && 'Welcome back'}
                        {view === 'signup' && 'Create an account'}
                        {view === 'forgot' && (resetRequested && !error ? 'Check your inbox' : 'Reset your password')}
                        {view === 'otp' && (verificationCompletedElsewhere ? 'Email already verified' : 'Check your inbox')}
                    </h1>
                    <p className="text-center text-text-body dark:text-dark-text-body mb-8">
                        {view === 'login' && "Pick up where you left off."}
                        {view === 'signup' && "Create a free account to keep reading, save your place and follow writers."}
                        {view === 'forgot' && (resetRequested ? error ? 'The latest request couldn’t be confirmed. If you already received a link, you can still try it.' : 'Use the link in your email to choose a new password.' : 'Enter your email to receive a reset link.')}
                        {view === 'otp' && (verificationCompletedElsewhere ? 'You don’t need another code. Sign in to continue.' : 'Enter the 6-digit code sent to your email to verify your account.')}
                    </p>

                    {(view === 'login' || view === 'signup') && (
                        <>
                            {/* Google Sign-in Button Container */}
                            <div className={`ww-google-signin w-full flex flex-col justify-center mb-2 ${isLoading ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={isLoading}>
                                <div ref={googleButtonRef} className={`w-full overflow-hidden rounded-xl ${googleButtonReady ? '' : 'absolute opacity-0 pointer-events-none'}`}></div>
                                {googleButtonReady && googleButtonCompact && <span aria-hidden="true" className="mt-1 text-sm leading-tight [overflow-wrap:anywhere]">{view === 'signup' ? 'Sign up with Google' : 'Sign in with Google'}</span>}
                                {!googleButtonReady && <>
                                    <button type="button" className="ww-google-fallback" disabled={isLoading} aria-describedby={showGoogleAvailability ? 'ww-google-availability' : undefined} onClick={() => setShowGoogleAvailability(true)}><img src="/design-v2/assets/google-mark.png" alt="" width={20} height={20} /> Continue with Google</button>
                                    {showGoogleAvailability && <p ref={googleAvailabilityRef} id="ww-google-availability" role="status" className="ww-account-message error mt-2 w-full text-center text-xs text-danger [overflow-wrap:anywhere]" style={{ scrollMarginBlock: 24 }}>{googleAvailabilityMessage}</p>}
                                </>}
                            </div>

                            <div className="flex items-center my-6">
                                <div className="flex-grow border-t border-gray-200 dark:border-dark-border"></div>
                                <span className="flex-shrink mx-4 text-xs text-gray-500 dark:text-gray-400 font-sans uppercase">or use email</span>
                                <div className="flex-grow border-t border-gray-200 dark:border-dark-border"></div>
                            </div>
                        </>
                    )}

                    {view === 'otp' && verificationCompletedElsewhere ? (
                        <button type="button" className="w-full min-h-12 rounded-xl bg-accent px-4 py-2 font-sans font-semibold text-white hover:bg-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                            if (event.detail === 0) focusAuthEntry.current = 'login';
                            else revealAuthEntry.current = 'login';
                            resetForm('login');
                        }}>Continue to sign in</button>
                    ) : <form onSubmit={handleAuthAction} onKeyDown={event => {
                        if ((!showPassword && !showConfirmPassword) || event.defaultPrevented || event.key !== 'Escape'
                            || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setShowPassword(false);
                        setShowConfirmPassword(false);
                    }} onInvalid={event => {
                        const usernameField = usernameInput.current;
                        if (view === 'signup' && usernameField && event.target === usernameField && (usernameField.validity.valueMissing || usernameField.validity.tooShort)) {
                            event.preventDefault();
                            setUsernameChecked(true);
                            requestAnimationFrame(() => {
                                if (!usernameField.isConnected || usernameField.validity.valid) return;
                                usernameField.focus({ preventScroll: true });
                                revealAuthControlStatus(usernameField, 'username-error');
                            });
                            return;
                        }
                        const passwordField = passwordInput.current;
                        if (view === 'login' && passwordField && event.target === passwordField && passwordField.validity.valueMissing
                            && authEmailInput.current?.validity.valid) {
                            event.preventDefault();
                            setLoginPasswordMissing(true);
                            requestAnimationFrame(() => {
                                if (!passwordField.isConnected || !passwordField.validity.valueMissing) return;
                                passwordField.focus({ preventScroll: true });
                                revealAuthControlStatus(passwordField, 'password-error');
                            });
                            return;
                        }
                        const field = authEmailInput.current;
                        if (!field || event.target !== field) return;
                        const invalidFormat = field.validity.typeMismatch && (view !== 'signup' || usernameInput.current?.validity.valid !== false);
                        const missingResetAddress = view === 'forgot' && field.validity.valueMissing;
                        const missingLoginAddress = view === 'login' && field.validity.valueMissing;
                        if (!invalidFormat && !missingResetAddress && !missingLoginAddress) return;
                        setLoginEmailMissing(missingLoginAddress);
                        event.preventDefault();
                        setAuthEmailFormatInvalid(invalidFormat);
                        setResetEmailMissing(missingResetAddress);
                        // Native validation can move focus to a later invalid field.
                        // Reveal this first error after the browser has finished that pass.
                        requestAnimationFrame(() => {
                            if (!field.isConnected || !field.validity.typeMismatch && !field.validity.valueMissing) return;
                            field.focus({ preventScroll: true });
                            revealAuthControlStatus(field, 'email-error');
                        });
                    }} className={isLoading ? 'opacity-60' : ''} aria-busy={isLoading}>
                        <fieldset className="m-0 grid min-w-0 gap-[21px] border-0 p-0 [&>*]:!mt-0" disabled={isLoading}>
                        {view === 'signup' && (
                            <>
                                <InputField id="username" label="Username" type="text" inputRef={usernameInput} helpText="3–20 characters. This name appears on your public profile." placeholder="e.g., JaneDoe" value={username} onChange={event => { setUsername(event.target.value); setDuplicateSignupUsername(null); }} onBlur={() => setUsernameChecked(true)} errorText={duplicateSignupUsername ?? (usernameChecked ? !username ? 'Enter a username to create an account.' : !username.trim() ? 'Enter a username, not just spaces.' : username.length < 3 ? 'Use at least 3 characters for your username.' : undefined : undefined)} />
                                <div ref={birthdayGroup}>
                                    <ModernBirthdaySelector
                                        value={birthday}
                                        onChange={(newVal: string) => { setBirthday(newVal); setBirthdayError(''); }}
                                        yearError={birthday ? birthdayError || undefined : undefined}
                                    />
                                    {!birthday && birthdayError && <p role="alert" className="ww-account-message error mt-2 text-sm text-danger">{birthdayError}</p>}
                                </div>
                            </>
                        )}

                        {view !== 'otp' && (
                            <InputField id="email" label="Email Address" emailMaxLength={view === 'signup' ? signupEmailLimit : 254} extraDescription={view === 'forgot' && error ? "ww-auth-form-error" : undefined} type="email" placeholder="you@example.com" value={email} inputRef={authEmailInput}
                                errorText={view === 'login' && loginEmailMissing ? 'Enter your email address to sign in.' : resetEmailMissing ? 'Enter your email address to request a reset link.' : signupEmailTooLong ? `Use an email address with ${signupEmailLimit.toLocaleString()} characters or fewer to create an account. If this is your existing address, switch back to Sign in.` : authEmailFormatInvalid ? 'Enter an email address in the format name@example.com.' : undefined}
                                onBlur={() => setAuthEmailFormatInvalid(authEmailInput.current?.validity.typeMismatch === true)}
                                onChange={e => {
                                    if (e.currentTarget.value) { setResetEmailMissing(false); setLoginEmailMissing(false); }
                                    if (authEmailFormatInvalid) setAuthEmailFormatInvalid(e.currentTarget.validity.typeMismatch);
                                    updateAuthEmail(e.currentTarget.value);
                                }} />
                        )}

                        {view === 'otp' && (
                            <div className="text-center mb-6">
                                <div className="w-full flex justify-center mb-4">
                                     <InputField
                                        id="otp"
                                        pasteWarningVersion={otpPasteWarningVersion}
                                        inputRef={otpInput}
                                        invalid={otpCodeRejected}
                                        label="Verification Code"
                                        extraDescription={["otp-email-destination", error ? "ww-auth-form-error" : undefined, successMsg ? "otp-request-receipt" : undefined, otpCodeRejected && (resendingOtp || resendOtpError) ? "otp-current-code-rejected" : undefined].filter(Boolean).join(" ")}
                                        helpText={`${otp.length.toLocaleString()} of ${(6).toLocaleString()} digits entered. Keep any leading zero.`}
                                        type="text"
                                        placeholder="······"
                                        value={otp}
                                        onChange={(e) => {
                                            // Strip code separators before applying the six-digit limit.
                                            const val = verificationDigits(e.target.value);
                                            updateVerificationCode(val);
                                        }}
                                        onCompleteCodePaste={updateVerificationCode}
                                        required={true}
                                    />
                                </div>
                                {otpCodeRejected && (resendingOtp || resendOtpError) && <p id="otp-current-code-rejected" className="mb-3 text-sm text-danger dark:text-red-300">This code was already rejected. Enter a different code from your email.</p>}
                                {successMsg && <p ref={otpRequestReceipt} id="otp-request-receipt" dir="auto" role="status" className="ww-account-message success mb-3 text-xs text-success font-sans leading-tight font-semibold [overflow-wrap:anywhere]">{successMsg}</p>}
                                <button
                                    type="button"
                                    disabled={otpResendCooldown > 0 || isLoading}
                                    aria-disabled={resendingOtp || undefined}
                                    aria-busy={resendingOtp}
                                    aria-describedby={resendOtpError && error ? 'ww-auth-form-error' : undefined}
                                    onClick={event => void handleResendOtp(event.detail === 0 ? event.currentTarget : null)}
                                    className={`text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 max-[600px]:inline-flex max-[600px]:!min-h-11 max-[600px]:items-center ${otpResendCooldown > 0 || resendingOtp ? 'text-gray-500 cursor-not-allowed' : 'text-accent hover:underline'}`}
                                >
                                    {resendingOtp ? 'Sending a new code…' : otpResendCooldown > 0 ? `Resend code in ${otpResendCooldown.toLocaleString()} ${otpResendCooldown === 1 ? "second" : "seconds"}` : 'Resend Code'}
                                </button>
                            </div>
                        )}

                        {view === 'forgot' && error && <p ref={authFormErrorNotice} id="ww-auth-form-error" role="alert" dir="auto" className="scroll-mb-[12px] ww-account-message error text-center text-xs text-danger font-sans pt-2 leading-tight [overflow-wrap:anywhere]">{error}</p>}

                        {(view === 'login' || view === 'signup') && (
                            <InputField
                                id="password"
                                autoComplete={view === 'signup' ? 'new-password' : 'current-password'}
                                extraDescription={view === 'login' && error ? 'ww-auth-form-error' : passwordChecklistVisible ? 'signup-password-requirements' : undefined}
                                inputRef={passwordInput}
                                errorText={view === 'login' && loginPasswordMissing ? 'Enter your password to sign in.' : passwordRequirementsError ? 'Password does not meet the requirements.' : undefined}
                                label="Password"
                                type="password"
                                placeholder={view === 'login' ? "••••••••" : "Create a password"}
                                value={password}
                                onChange={(e) => {
                                    setPassword(e.target.value);
                                    if (view === 'login') {
                                        if (e.currentTarget.value) setLoginPasswordMissing(false);
                                        if (error) setError(null);
                                    }
                                }}
                                required={true}
                                onFocus={() => setIsPasswordFocused(true)}
                                onBlur={() => setIsPasswordFocused(false)}
                                showToggle={true}
                                isPasswordVisible={showPassword}
                                onToggleVisibility={() => setShowPassword(!showPassword)}
                            >
                                <PasswordRequirements password={password} isVisible={passwordChecklistVisible} />
                            </InputField>
                        )}

                        {view === 'login' && error && <p ref={authFormErrorNotice} id="ww-auth-form-error" role="alert" dir="auto" className="ww-account-message error text-center text-xs text-danger font-sans pt-2 leading-tight [overflow-wrap:anywhere]">{error}</p>}

                        {view === 'login' && (
                            <div className="flex justify-end">
                                <button type="button" onClick={event => {
                                    if (event.detail === 0) focusAuthEntry.current = 'forgot';
                                    else revealAuthEntry.current = 'forgot';
                                    resetForm('forgot');
                                }} className="ww-auth-forgot-trigger text-xs font-semibold text-accent hover:underline focus-visible:outline focus-visible:outline-2 max-[600px]:inline-flex max-[600px]:!min-h-11 max-[600px]:items-center">
                                    Forgot password?
                                </button>
                            </div>
                        )}

                        {view === 'signup' && (
                            <>
                                <InputField
                                    id="confirmPassword"
                                    inputRef={confirmationPasswordInput}
                                    errorText={showPasswordMismatch && password && confirmPassword && password !== confirmPassword ? 'Passwords do not match.' : undefined}
                                    label="Confirm Password"
                                    type="password"
                                    placeholder="Re-enter password"
                                    value={confirmPassword}
                                    onChange={(event) => {
                                        setConfirmPassword(event.target.value);
                                        if (!event.target.value || event.target.value === password) setShowPasswordMismatch(false);
                                    }}
                                    onBlur={() => {
                                        if (confirmPassword && validatePassword(password) && password !== confirmPassword) setShowPasswordMismatch(true);
                                    }}
                                    required={true}
                                    showToggle={true}
                                    isPasswordVisible={showConfirmPassword}
                                    onToggleVisibility={() => setShowConfirmPassword(!showConfirmPassword)}
                                />
                                <div className="ww-auth-consents space-y-3 pt-2">
                                    <p id="signup-required-agreements" className="text-sm font-semibold text-text-body dark:text-dark-text-body">Both agreements are required to create an account.</p>
                                    <div className="flex flex-wrap items-baseline gap-x-2">
                                        <label className="flex items-start gap-3 cursor-pointer">
                                            <input type="checkbox" aria-describedby={missingAgreement === 'terms' ? 'signup-required-agreements signup-terms-missing' : 'signup-required-agreements'} aria-invalid={missingAgreement === 'terms' || undefined} checked={termsAccepted} onInvalid={showMissingAgreement('terms')} onChange={event => { setTermsAccepted(event.target.checked); if (missingAgreement === 'terms') setMissingAgreement(null); }}
                                                className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-accent focus:ring-accent" required />
                                            <span className="text-sm text-text-body dark:text-dark-text-body">I agree to the Terms and Conditions.</span>
                                        </label>
                                        <button type="button" onClick={showTerms} className="inline-flex !min-h-[44px] !min-w-[44px] items-center rounded px-2 text-sm font-semibold text-accent underline focus-visible:outline focus-visible:outline-2">Read terms</button>
                                        {missingAgreement === 'terms' && <p id="signup-terms-missing" role="alert" className="w-full text-sm font-medium text-danger dark:text-red-300">Accept the Terms and Conditions to create an account.</p>}
                                    </div>
                                    <div className="flex flex-wrap items-baseline gap-x-2">
                                        <label className="flex items-start gap-3 cursor-pointer">
                                            <input type="checkbox" aria-describedby={missingAgreement === 'privacy' ? 'signup-required-agreements signup-privacy-missing' : 'signup-required-agreements'} aria-invalid={missingAgreement === 'privacy' || undefined} checked={privacyAccepted} onInvalid={showMissingAgreement('privacy')} onChange={event => { setPrivacyAccepted(event.target.checked); if (missingAgreement === 'privacy') setMissingAgreement(null); }}
                                                className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-accent focus:ring-accent" required />
                                            <span className="text-sm text-text-body dark:text-dark-text-body">I accept the Privacy Policy.</span>
                                        </label>
                                        <button type="button" onClick={showPrivacy} className="inline-flex !min-h-[44px] !min-w-[44px] items-center rounded px-2 text-sm font-semibold text-accent underline focus-visible:outline focus-visible:outline-2">Read Privacy Policy</button>
                                        {missingAgreement === 'privacy' && <p id="signup-privacy-missing" role="alert" className="w-full text-sm font-medium text-danger dark:text-red-300">Accept the Privacy Policy to create an account.</p>}
                                    </div>
                                </div>
                            </>
                        )}

                        {view !== 'login' && view !== 'forgot' && error && <div>
                            <p ref={authFormErrorNotice} id="ww-auth-form-error" role="alert" dir="auto" className="ww-account-message error text-center text-xs text-danger font-sans pt-2 leading-tight [overflow-wrap:anywhere]">{error}</p>
                            {view === 'signup' && duplicateSignupEmail.current?.message === error && <button type="button"
                                aria-describedby="ww-auth-form-error"
                                className="mx-auto flex !min-h-[44px] items-center rounded px-2 text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                                onClick={event => {
                                    if (event.detail === 0) focusAuthEntry.current = 'login';
                                    else revealAuthEntry.current = 'login';
                                    resetForm('login');
                                }}>Sign in with this email</button>}
                        </div>}
                        {(view === 'forgot' ? resetRequested : view !== 'otp' && Boolean(successMsg)) && <p id={view === 'forgot' ? 'reset-request-receipt' : undefined} role="status" className="ww-account-message success text-center text-xs text-success font-sans pt-2 leading-tight font-semibold [overflow-wrap:anywhere]">{view === 'forgot' ? <>{error ? <>An earlier reset request was accepted for <bdi dir="ltr">{resetRequestedEmail}</bdi>. Check your inbox and spam folder for that link.</> : <>If an account uses <bdi dir="ltr">{resetRequestedEmail}</bdi>, a reset link is on its way. Check your inbox and spam folder.</>}</> : successMsg}</p>}

                        <button type="submit" aria-describedby={error ? "ww-auth-form-error" : undefined} onClick={event => { keyboardSubmit.current = event.detail === 0; }} disabled={isLoading || (view === 'otp' && (resendingOtp || otp.length !== 6)) || (view === 'forgot' && resetCooldown > 0)} className="w-full bg-accent text-white font-sans font-semibold h-12 rounded-xl hover:bg-primary transition-transform hover:scale-105 duration-300 shadow-lg !mt-6 disabled:bg-gray-400 disabled:scale-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                            {isLoading ? 'Processing...' : (
                                view === 'login' ? 'Sign In' :
                                    view === 'signup' ? 'Create an account' :
                                        view === 'otp' ? (resendingOtp ? 'Waiting for the new code…' : 'Verify') :
                                        resetCooldown > 0 ? `${resetRequested ? 'Resend available' : 'Next request'} in ${resetCooldown.toLocaleString()} ${resetCooldown === 1 ? "second" : "seconds"}` : resetRequested ? 'Resend reset link' : 'Send reset link'
                            )}
                        </button>
                        </fieldset>
                    </form>}
                    {view === 'forgot' && resetRequested && <button type="button" disabled={isLoading} onClick={event => {
                        if (event.detail === 0) focusAuthEntry.current = 'login';
                        else revealReceiptReturn.current = true;
                        resetForm('login');
                    }} className="mt-4 inline-flex !min-h-[44px] items-center rounded text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60">Return to sign in</button>}
                     {view === 'otp' && <p id="otp-email-destination" className="ww-account-private-note">{verificationCompletedElsewhere ? <><bdi dir="ltr">{email}</bdi> is verified.</> : <>Check <bdi dir="ltr">{email}</bdi> for the code. Your email stays private.</>}</p>}

                    {(view === 'login' || view === 'signup') && (
                        <p className="ww-auth-switch text-center text-sm text-text-body dark:text-dark-text-body mt-8">
                            {view === 'login' ? "New to WordWeft?" : "Already have an account?"}
                            <button
                                type="button"
                                disabled={isLoading}
                                onClick={event => {
                                    const nextView = view === 'login' ? 'signup' : 'login';
                                    if (event.detail === 0) focusAuthEntry.current = nextView;
                                    else revealAuthEntry.current = nextView;
                                    resetForm(nextView);
                                }}
                                className="font-semibold text-accent hover:underline ml-1"
                            >
                                {view === 'login' ? 'Create an account' : 'Sign in'}
                            </button>
                        </p>
                    )}
                    <p className="ww-account-private-note">Your reading and writing are waiting for you.</p>
                </div>
            </div>
            </div>

            <LegalModal
                isOpen={!!modalContent}
                onClose={() => setModalContent(null)}
                title={modalContent?.title || ''}
                content={modalContent?.content}
            />

            {/* Profile Completion Modal for New Google Users */}
            {showGoogleProfileModal && pendingGoogleUser && (
                <GoogleProfileCompletion
                    user={pendingGoogleUser}
                    onComplete={handleGoogleProfileComplete}
                    onCancel={() => {
                        api.logout(); // Logout if they cancel the mandatory step
                        setShowGoogleProfileModal(false);
                        setPendingGoogleUser(null);
                        setError("Signup cancelled. You must provide a username to complete registration.");
                    }}
                />
            )}
        </div>
    );
};
