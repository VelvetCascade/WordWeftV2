import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { closeDisclosureAndRevealSummary } from "../utils/disclosureFocus";
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import { SupportIncidentReference } from '../components/SupportIncidentReference';
import { latestSupportIncident } from '../utils/supportIncident';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { ArrowRight, Check, LockKeyhole, Mail, Plus, Search } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import type { User } from '../types';
import AdUnit from '../components/AdUnit';
import '../styles/support-v2.css';

const helpTopics = [
    ['My reading progress is missing. What should I do?', 'Check that you are signed in to the same account. Reopen the story from your library and allow a moment for progress to sync. If you were offline, reconnect before retrying. Do not clear browser data while you have unsaved writing. Contact us with the story link and the chapter you expected to resume.'],
    ['The app showed an error or a page will not load.', 'Use Try again on the error screen. If it persists, copy its incident reference and tell us the page, browser and what you were doing. Reload only after preserving unsaved work. Never include a password, sign-in link or manuscript in a report.'],
    ['I forgot my password. How do I reset it?', 'Open the password reset form and enter the email address you use for WordWeft. If an account uses that address, we’ll email a reset link. Check your spam folder if it doesn’t arrive. Keep the link private.', { href: '/auth?view=forgot', label: 'Reset my password' }],
    ['My verification code didn’t arrive. What should I do?', 'If sign-in asks you to verify your email, check the inbox and spam folder for the address you used. Use Resend Code once it becomes available, then enter the most recent verification code (OTP). Keep the code private, including when contacting support.'],
    ['Why do I have to tap more than once?', 'Wait for the current action’s loading or saving state to finish before retrying. Check your connection and close any open menu or dialog. If taps still do not respond, tell us your device, browser and the control involved. Real-device touch issues are still being investigated.'],
    ['An image or manuscript upload failed.', 'Keep your original file. Check the file type and size shown by the upload control and your connection, then retry once the previous attempt finishes. An upload is complete only after its success state appears. Tell support the file type, size and error message; do not send private manuscript content.'],
    ['How do I save a story to my library?', 'Sign in, open a story and use its library control to save it. You can find your saved stories in Your library.'],
    ['Can I publish a story somewhere else too?', 'Yes. Publishing on WordWeft is non-exclusive and you keep ownership of your original work. Read the Terms of Service for the licence needed to host and display your work.', { href: '/terms#terms-ownership', label: 'Read the ownership terms' }],
    ['How do paragraph comments work?', 'Open the comment control beside a passage to discuss that part of the chapter. Chapter discussions are also available after the story text. Keep comments respectful and mark spoilers.'],
    ['How do I mark a story as mature?', 'Choose the appropriate age rating and content warnings in your story details before publishing. Mature 18+ and Adult 21+ stories require an eligible writer account. See the Safety & Content Rules for the complete requirements.', { href: '/safety#safety-3', label: 'Read the adult content rules' }],
    ['Can I unpublish a chapter?', 'Use your story’s chapter management controls to change its publication status. Keep your own copy of your manuscript and check the chapter’s status before sharing a link.'],
] as const;
const MESSAGE_LIMIT = 5000;
const SUBJECT_LIMIT = 200;
const HELP_SEARCH_LIMIT = 300;
const shortenSupportField = (excess: number, field: 'subject' | 'message') =>
    `Remove ${excess.toLocaleString()} ${excess === 1 ? 'character' : 'characters'} from your ${field} before sending.`;

type ContactReceiptStatus = 'pending' | 'sent' | 'failed' | 'unconfirmed';
type ContactReceipt = { status: ContactReceiptStatus; reference?: string };
// Keep only the short-lived result, never the message or contact information.
const contactReceipts = new Map<string, ContactReceipt>();
const contactReceiptListeners = new Set<() => void>();
const maxContactReceipts = 32;
const CONTACT_CONFIRMATION_LIFETIME = 30 * 60 * 1000;
const CONTACT_UNCONFIRMED = 'We couldn’t confirm delivery. Your draft is still here. Check with support before sending a duplicate.';
const subscribeContactReceipt = (listener: () => void) => {
    contactReceiptListeners.add(listener);
    return () => { contactReceiptListeners.delete(listener); };
};
const updateContactReceipt = (key: string, receipt?: ContactReceiptStatus, reference?: string) => {
    if (receipt && !contactReceipts.has(key) && contactReceipts.size >= maxContactReceipts) {
        const oldestSettled = [...contactReceipts].find(([, value]) => value.status !== 'pending')?.[0];
        if (!oldestSettled) return false;
        contactReceipts.delete(oldestSettled);
    }
    if (receipt) {
        contactReceipts.delete(key);
        contactReceipts.set(key, { status: receipt, reference: receipt === 'sent' ? reference : undefined });
    } else contactReceipts.delete(key);
    contactReceiptListeners.forEach(listener => listener());
    return true;
};
const contactReceiptKey = (viewerId?: string) => {
    if (!viewerId || typeof window === 'undefined' || window.location.pathname !== '/contact') return null;
    const entry = readHistoryState().wordWeftEntryId;
    return typeof entry === 'string' && entry ? JSON.stringify([entry, window.location.search, viewerId]) : null;
};

const categories = [
    ['general', 'General support'], ['safety', 'Safety & abuse report'], ['copyright', 'Copyright / IP complaint'], ['privacy', 'Privacy request'], ['appeal', 'Appeal'], ['business', 'Business & partnerships'], ['legal', 'Legal request'], ['feedback', 'Feedback & suggestions'], ['other', 'Other'],
] as const;

const SUPPORT_EMAIL = 'wordweftstudio@gmail.com';

const revealBelowFocusedControl = (trigger: HTMLElement, receipt: HTMLElement) => {
    const viewport = window.visualViewport;
    const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
    const visibleBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
    const dock = document.querySelector('.v2-bottom-nav');
    const bottom = (dock?.getClientRects().length ? Math.min(visibleBottom, dock.getBoundingClientRect().top) : visibleBottom) - 8;
    const triggerTop = trigger.getBoundingClientRect().top;
    const receiptBottom = receipt.getBoundingClientRect().bottom;
    if (receiptBottom - triggerTop > bottom - top) return;
    const shift = triggerTop < top ? triggerTop - top : Math.max(0, receiptBottom - bottom);
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
};

export const ContactPage: React.FC<{ currentUser: User | null; onSignIn?: () => void; staticOnly?: boolean }> = ({ currentUser, onSignIn, staticOnly = false }) => {
    const { trackEvent } = useAnalytics();
    const [emailCopyStatus, setEmailCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'unavailable'>('idle');
    const copyTrigger = useRef<HTMLButtonElement>(null);
    const emailCopyInFlight = useRef(false);
    const manualCopyInput = useRef<HTMLTextAreaElement>(null);
    const dismissManualEmail = () => {
        setEmailCopyStatus('idle');
        copyTrigger.current?.focus({ preventScroll: true });
        copyTrigger.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    const selectManualEmail = () => {
        const field = manualCopyInput.current;
        if (!field || (document.activeElement !== copyTrigger.current && document.activeElement !== field)) return;
        field.focus({ preventScroll: true });
        field.select();
        const notice = document.getElementById('manual-support-email-message');
        if (notice) revealBelowFocusedControl(notice, field);
        // If explanation and input cannot both fit at high zoom, keep the input usable.
        revealBelowFocusedControl(field, field);
    };
    useEffect(() => {
        if (emailCopyStatus === 'unavailable') selectManualEmail();
    }, [emailCopyStatus]);
    const emailCopyReceipt = useRef<HTMLParagraphElement>(null);
    React.useLayoutEffect(() => {
        const trigger = copyTrigger.current;
        const receipt = emailCopyReceipt.current;
        if ((emailCopyStatus !== 'copying' && emailCopyStatus !== 'copied') || !trigger || !receipt || document.activeElement !== trigger) return;
        revealBelowFocusedControl(trigger, receipt);
    }, [emailCopyStatus]);
    const copySupportEmail = async () => {
        if (emailCopyInFlight.current) return;
        emailCopyInFlight.current = true;
        setEmailCopyStatus('copying');
        try {
            await navigator.clipboard.writeText(SUPPORT_EMAIL);
            setEmailCopyStatus('copied');
        } catch {
            setEmailCopyStatus('unavailable');
        } finally {
            emailCopyInFlight.current = false;
        }
    };
    const noteHeading = useRef<HTMLHeadingElement>(null);
    const helpSearch = useRef<HTMLInputElement>(null);
    const firstHelpQuestion = useRef<HTMLElement>(null);
    const noHelpResults = useRef<HTMLHeadingElement>(null);
    const jumpToNote = () => {
        const heading = noteHeading.current;
        if (!heading) return;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start', behavior: 'instant' });
        // Pointer jumps can land above the sticky navigation's visible edge.
        revealBelowFocusedControl(heading, heading);
    };
    const followHelpNoteLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        // Keep the open support draft on this history entry for an ordinary in-page jump.
        event.preventDefault();
        jumpToNote();
    };
    useEffect(() => { trackEvent('support', 'contact_form_view'); }, []);
    const [initialDraft] = useState(() => {
        const saved = typeof window !== 'undefined' ? readHistoryState()?.wordWeftContact : undefined;
        return saved?.userId === (currentUser?.id || 'guest') ? saved : undefined;
    });
    const [query, setQuery] = useState(initialDraft?.query || '');
    const [queryComposition, setQueryComposition] = useState<string | null>(null);
    const [helpPasteBlocked, setHelpPasteBlocked] = useState(false);
    const composingHelp = useRef(false);
    const helpViewer = currentUser?.id ?? null;
    const helpPath = typeof window !== 'undefined' ? window.location.pathname + window.location.search : '';
    const [helpExpansion, setHelpExpansion] = useState(() => {
        const saved = helpPath ? readHistoryState()?.wordWeftHelpExpansion : undefined;
        const knownQuestions = new Set<string>(helpTopics.map(([question]) => question));
        const questions = helpPath.startsWith('/contact') && saved?.path === helpPath && saved.viewer === helpViewer
            && Array.isArray(saved.questions)
            ? saved.questions.filter((question: unknown): question is string => typeof question === 'string' && knownQuestions.has(question))
            : [];
        return { path: helpPath, viewer: helpViewer, questions: new Set<string>(questions) };
    });
    const matchingHelpExpansion = helpExpansion.path === helpPath && helpExpansion.viewer === helpViewer;
    useEffect(() => {
        if (!matchingHelpExpansion || window.location.pathname !== '/contact') return;
        updateHistoryState({ wordWeftHelpExpansion: {
            path: helpExpansion.path, viewer: helpExpansion.viewer, questions: [...helpExpansion.questions],
        } });
    }, [helpExpansion, matchingHelpExpansion]);
    const rememberHelpQuestion = (question: string, isOpen: boolean) => setHelpExpansion(previous => {
        const sameScope = previous.path === helpPath && previous.viewer === helpViewer;
        if (sameScope && previous.questions.has(question) === isOpen) return previous;
        const questions = new Set(sameScope ? previous.questions : []);
        if (isOpen) questions.add(question);
        else questions.delete(question);
        return { path: helpPath, viewer: helpViewer, questions };
    });
    const rememberHelpLink = (event: React.MouseEvent<HTMLAnchorElement>, region: 'answer' | 'policy') => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const entry = readHistoryState();
        const entryId = entry.wordWeftEntryId;
        const keyboardLink = event.detail === 0 && document.activeElement === event.currentTarget;
        if (!entryId || (!keyboardLink && !entry.wordWeftHelpLinkReturn)) return;
        updateHistoryState({ wordWeftHelpLinkReturn: keyboardLink
            ? { entryId, path: helpPath, viewer: helpViewer, href: event.currentTarget.getAttribute("href"), region }
            : undefined });
        flushHistoryState();
    };
    const helpHeading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        if (staticOnly || !isCurrentHistoryTraversal()) return;
        const entry = readHistoryState();
        const saved = entry.wordWeftHelpLinkReturn;
        if (!saved || saved.entryId !== entry.wordWeftEntryId || saved.path !== helpPath || saved.viewer !== helpViewer) return;
        const frame = requestAnimationFrame(() => {
            if (!isCurrentHistoryTraversal()) return;
            const selector = saved.region === 'policy' ? '.wv-help-policies a[data-help-policy-link]' : '.wv-faq-list a[data-help-answer-link]';
            const link = [...document.querySelectorAll<HTMLAnchorElement>(selector)]
                .find(anchor => anchor.getAttribute('href') === saved.href && anchor.getClientRects().length);
            if (!link) return;
            updateHistoryState({ wordWeftHelpLinkReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active !== helpHeading.current && active?.id !== 'main-content') return;
            link.focus({ preventScroll: true });
            const bounds = link.getBoundingClientRect();
            const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
            const dock = document.querySelector('.v2-bottom-nav');
            const viewport = window.visualViewport;
            const viewportTop = viewport?.offsetTop ?? 0;
            const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
            const top = Math.max(viewportTop, header?.bottom ?? viewportTop) + 8;
            const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
            if (bounds.top < top || bounds.bottom > bottom) link.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [helpPath, helpViewer, query, matchingHelpExpansion, staticOnly]);
    const rawAccountEmail = typeof currentUser?.email === 'string' ? currentUser.email.trim() : '';
    const accountEmail = useMemo(() => {
        if (!/^[^\s@]+@[^\s@]+$/.test(rawAccountEmail)) return '';
        if (typeof document === 'undefined') return rawAccountEmail;
        const field = document.createElement('input');
        field.type = 'email';
        field.value = rawAccountEmail;
        return field.validity.valid ? rawAccountEmail : '';
    }, [rawAccountEmail]);
    const [formData, setFormData] = useState({ name: currentUser?.name || '', email: accountEmail, category: '', subject: '', message: '', ...initialDraft?.formData });
    const receiptViewer = currentUser?.id;
    const receiptKey = contactReceiptKey(receiptViewer);
    const storedReceipt = useSyncExternalStore(subscribeContactReceipt, () => receiptKey ? contactReceipts.get(receiptKey) : undefined, () => undefined);
    const [localSending, setLocalSending] = useState(false);
    const [localSent, setLocalSent] = useState(false);
    const [localReference, setLocalReference] = useState<{ viewerId?: string; reference: string } | null>(null);
    // An in-flight send can finish while this tab reloads. Keep only a
    // safety marker alongside its existing draft, scoped to this viewer/entry.
    const savedDeliveryCheck = !!receiptKey && readHistoryState().wordWeftContactDelivery === receiptKey;
    const savedConfirmation = receiptKey ? readHistoryState().wordWeftContactConfirmation : undefined;
    const confirmationMatches = !!savedConfirmation && savedConfirmation.key === receiptKey
        && typeof savedConfirmation.expiresAt === 'number' && savedConfirmation.expiresAt > Date.now();
    const receipt = storedReceipt?.status ?? (confirmationMatches ? 'sent' : savedDeliveryCheck ? 'unconfirmed' : undefined);
    useEffect(() => {
        if (savedDeliveryCheck && (receipt === 'sent' || receipt === 'failed')) {
            updateHistoryState({ wordWeftContactDelivery: undefined });
        }
    }, [receipt, savedDeliveryCheck]);
    const contactReference = receiptKey ? storedReceipt?.reference ?? (
        confirmationMatches && typeof savedConfirmation.reference === 'string' ? savedConfirmation.reference : undefined)
        : localReference?.viewerId === receiptViewer ? localReference?.reference : undefined;
    const isSubmitting = receiptKey ? receipt === 'pending' : localSending;
    const submitted = receiptKey ? receipt === 'sent' : localSent;
    const confirmationHeading = useRef<HTMLHeadingElement>(null);
    const [referenceCopy, setReferenceCopy] = useState<{ reference: string; success: boolean } | null>(null);
    const referenceCopyRequest = useRef<{ reference: string } | null>(null);
    const [copyingReference, setCopyingReference] = useState<string | null>(null);
    const referenceCopyButton = useRef<HTMLButtonElement>(null);
    const referenceCopiedNotice = useRef<HTMLParagraphElement>(null);
    const referenceCopyPendingNotice = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const trigger = referenceCopyButton.current;
        const pending = !!contactReference && copyingReference === contactReference;
        const copied = referenceCopy?.success && referenceCopy.reference === contactReference;
        const receipt = pending ? referenceCopyPendingNotice.current : referenceCopiedNotice.current;
        if ((!pending && !copied) || !trigger || !receipt || document.activeElement !== trigger) return;
        revealBelowFocusedControl(trigger, receipt);
    }, [contactReference, copyingReference, referenceCopy]);
    const manualReferenceField = useRef<HTMLTextAreaElement>(null);
    const restoreReferenceButton = useRef<string | null>(null);
    const dismissManualReference = () => {
        restoreReferenceButton.current = contactReference ?? null;
        setReferenceCopy(null);
    };
    useLayoutEffect(() => {
        if (referenceCopy || !restoreReferenceButton.current) return;
        const reference = restoreReferenceButton.current;
        restoreReferenceButton.current = null;
        const button = referenceCopyButton.current;
        if (reference !== contactReference || !button ||
            (document.activeElement !== document.body && document.activeElement !== button)) return;
        button.focus({ preventScroll: true });
        const bounds = button.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) button.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [contactReference, referenceCopy]);
    useEffect(() => {
        if (!referenceCopy || referenceCopy.success || referenceCopy.reference !== contactReference) return;
        if (document.activeElement !== referenceCopyButton.current && document.activeElement !== manualReferenceField.current) return;
        manualReferenceField.current?.focus();
        manualReferenceField.current?.select();
    }, [referenceCopy, contactReference]);
    const copyReference = async (reference: string) => {
        if (referenceCopyRequest.current?.reference === reference) return;
        const request = { reference };
        referenceCopyRequest.current = request;
        setCopyingReference(reference);
        setReferenceCopy(null);
        try {
            await navigator.clipboard.writeText(reference);
            if (referenceCopyRequest.current === request) setReferenceCopy({ reference, success: true });
        } catch {
            if (referenceCopyRequest.current === request) setReferenceCopy({ reference, success: false });
        } finally {
            if (referenceCopyRequest.current === request) {
                referenceCopyRequest.current = null;
                setCopyingReference(null);
            }
        }
    };
    const contactSection = useRef<HTMLElement>(null);
    useEffect(() => {
        if (!submitted) return;
        if (receiptKey && contactReceiptKey(receiptViewer) === receiptKey
            && readHistoryState().wordWeftContact?.userId === receiptViewer) {
            updateHistoryState({ wordWeftContact: undefined });
        }
        const active = document.activeElement;
        if (active && active !== document.body && !contactSection.current?.contains(active)) return;
        confirmationHeading.current?.focus({ preventScroll: true });
        confirmationHeading.current?.scrollIntoView({ block: 'center' });
    }, [submitted, receiptKey, receiptViewer]);
    const [incidentId] = useState(latestSupportIncident);
    const [includeIncident, setIncludeIncident] = useState(() =>
        Boolean(currentUser && incidentId && initialDraft?.includedIncidentId === incidentId));
    const [error, setError] = useState<string | null>(null);
    const sendErrorText = error || (receipt === 'unconfirmed' ? CONTACT_UNCONFIRMED :
        receipt === 'failed' ? 'Your message wasn’t sent. Your draft is still here. Try again.' : null);
    const sendErrorRef = useRef<HTMLParagraphElement>(null);
    const keyboardSubmit = useRef(false);
    const sendButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (isSubmitting && sendButton.current) revealPlanningFieldFeedback(sendButton.current, 'contact-send-state');
    }, [isSubmitting]);
    const restoreErrorFocus = useRef<Element | null>(null);
    useEffect(() => {
        const trigger = restoreErrorFocus.current;
        if (isSubmitting || !error || !trigger) return;
        restoreErrorFocus.current = null;
        if (document.activeElement === trigger || document.activeElement === document.body) {
            const alert = sendErrorRef.current;
            alert?.focus();
            if (alert && receipt === 'unconfirmed') revealPlanningFieldFeedback(alert, 'contact-check-delivery-link');
        }
    }, [error, isSubmitting, receipt]);
    const [nameError, setNameError] = useState('');
    const [emailError, setEmailError] = useState('');
    const emailInput = useRef<HTMLInputElement>(null);
    const longName = formData.name.length > 100;
    const nameInput = useRef<HTMLInputElement>(null);
    const nameLengthWarning = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const field = nameInput.current;
        const warning = nameLengthWarning.current;
        if (!longName || !field || !warning || document.activeElement !== field) return;
        revealBelowFocusedControl(field, warning);
    }, [longName]);
    const [categoryError, setCategoryError] = useState(false);
    const categoryInput = useRef<HTMLSelectElement>(null);
    const [subjectError, setSubjectError] = useState('');
    const subjectTooLong = formData.subject.length > SUBJECT_LIMIT;
    const subjectInput = useRef<HTMLInputElement>(null);
    const subjectLengthWarning = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const field = subjectInput.current;
        const warning = subjectLengthWarning.current;
        if (!subjectTooLong || !field || !warning || document.activeElement !== field) return;
        revealBelowFocusedControl(field, warning);
    }, [subjectTooLong]);
    const [textValidationAttempt, setTextValidationAttempt] = useState(0);
    useLayoutEffect(() => {
        const active = document.activeElement;
        const field = active === nameInput.current && nameError ? nameInput.current
            : active === subjectInput.current && subjectError ? subjectInput.current
                : active === emailInput.current && emailError ? emailInput.current
                    : active === categoryInput.current && categoryError ? categoryInput.current : null;
        const notice = field && document.getElementById(`${field.id}-error`);
        if (!field || !notice) return;
        const frame = requestAnimationFrame(() => {
            if (!notice.isConnected || document.activeElement !== field) return;
            const viewport = window.visualViewport;
            const viewportTop = viewport?.offsetTop ?? 0;
            const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
            const header = document.querySelector('.v2-nav-wrap');
            const dock = document.querySelector('.v2-bottom-nav');
            const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 6;
            const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 6;
            const noticeTop = notice.getBoundingClientRect().top;
            const fieldBox = field.getBoundingClientRect();
            const fieldBottom = fieldBox.bottom - noticeTop <= bottom - top
                ? fieldBox.bottom : fieldBox.top + Math.min(36, fieldBox.height);
            const shift = noticeTop < top || fieldBottom - noticeTop > bottom - top
                ? noticeTop - top : Math.max(0, fieldBottom - bottom);
            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [nameError, emailError, categoryError, subjectError, textValidationAttempt]);
    const incidentAlreadyInMessage = !!incidentId && formData.message.toLowerCase().split(/[^a-z0-9-]+/).includes(incidentId.toLowerCase());
    const appendIncident = includeIncident && incidentId && !incidentAlreadyInMessage;
    const messageToSend = `${formData.message}${appendIncident ? `\n\nIncident reference: ${incidentId}` : ''}`;
    const messageTooLong = messageToSend.length > MESSAGE_LIMIT;
    const messageLengthHelp = messageTooLong
        ? `${shortenSupportField(messageToSend.length - MESSAGE_LIMIT, 'message')}${appendIncident && formData.message.length <= MESSAGE_LIMIT
            ? ' Or uncheck Include recent incident reference to keep your full message.' : ''}`
        : '';
    const [messageError, setMessageError] = useState('');
    const messageInput = useRef<HTMLTextAreaElement>(null);
    const messageErrorNotice = useRef<HTMLSpanElement>(null);
    const [messageErrorAttempt, setMessageErrorAttempt] = useState(0);
    useLayoutEffect(() => {
        const field = messageInput.current;
        const notice = messageErrorNotice.current;
        if ((!messageError && !messageTooLong) || !field || !notice || document.activeElement !== field) return;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement !== field || !notice.isConnected) return;
            const viewport = window.visualViewport;
            const viewportTop = viewport?.offsetTop ?? 0;
            const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
            const header = document.querySelector('.v2-nav-wrap');
            const dock = document.querySelector('.v2-bottom-nav');
            const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 8;
            const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
            const noticeTop = notice.getBoundingClientRect().top;
            const firstLineBottom = field.getBoundingClientRect().top + 36;
            const shift = noticeTop < top || firstLineBottom - noticeTop > bottom - top
                ? noticeTop - top : Math.max(0, firstLineBottom - bottom);
            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [messageError, messageErrorAttempt, messageTooLong]);
    useEffect(() => {
        if (window.location.pathname !== '/contact' || submitted) return;
        updateHistoryState({ wordWeftContact: {
            userId: currentUser?.id || 'guest', query, formData,
            includedIncidentId: currentUser && includeIncident && incidentId ? incidentId : undefined,
        } });
    }, [currentUser?.id, query, formData, submitted, includeIncident, incidentId]);
    const focusTopicGuidance = useRef<HTMLSelectElement | null>(null);
    useLayoutEffect(() => {
        const select = focusTopicGuidance.current;
        focusTopicGuidance.current = null;
        const guidance = document.getElementById('contact-topic-guidance');
        if (!select || document.activeElement !== select || !guidance) return;
        const viewport = window.visualViewport;
        const compact = window.matchMedia('(max-width: 767px)').matches;
        const top = (viewport?.offsetTop ?? 0) + (compact ? 78 : 96);
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - (compact ? 64 : 12);
        const fieldTop = select.getBoundingClientRect().top;
        const guidanceBottom = guidance.getBoundingClientRect().bottom;
        const shift = fieldTop < top || guidanceBottom - fieldTop > bottom - top
            ? fieldTop - top : Math.max(0, guidanceBottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [formData.category]);
    const handleChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        if (event.currentTarget instanceof HTMLSelectElement && event.currentTarget.id === 'contact-category'
            && document.activeElement === event.currentTarget) focusTopicGuidance.current = event.currentTarget;
        setFormData(previous => ({ ...previous, [event.target.name]: event.target.value }));
        if (event.target.name === 'name') setNameError('');
        if (event.currentTarget === emailInput.current && (emailInput.current.validity.valid || !emailInput.current.value)) setEmailError('');
        if (event.target.name === 'category') setCategoryError(false);
        if (event.target.name === 'subject') setSubjectError('');
        if (event.target.name === 'message') setMessageError('');
        // Editing prepares a correction, but cannot confirm an earlier delivery.
        if (receiptKey && receipt === 'failed') updateContactReceipt(receiptKey);
        setError(null);
    };
    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (messageTooLong || subjectTooLong || isSubmitting || (receiptKey && contactReceipts.get(receiptKey)?.status === 'pending')) return;
        if (!formData.name.trim() || formData.name.length > 100) {
            setNameError(!formData.name.trim() ? 'Enter your name, not just spaces.' : 'Use 100 characters or fewer for your name.');
            const name = document.getElementById('contact-name');
            name?.focus({ preventScroll: true });
            setTextValidationAttempt(value => value + 1);
            return;
        }
        if (!formData.subject.trim() || formData.subject.length > SUBJECT_LIMIT) {
            setSubjectError(!formData.subject.trim() ? 'Enter a subject, not just spaces.' : `${shortenSupportField(formData.subject.length - SUBJECT_LIMIT, "subject")} Your full text is still here.`);
            const subject = document.getElementById('contact-subject');
            subject?.focus({ preventScroll: true });
            setTextValidationAttempt(value => value + 1);
            return;
        }
        if (!formData.message.trim()) {
            setMessageError('Write a message so support knows what happened.');
            messageInput.current?.focus({ preventScroll: true });
            setMessageErrorAttempt(value => value + 1);
            return;
        }
        const trigger = keyboardSubmit.current ? document.activeElement : null;
        keyboardSubmit.current = false;
        if (receiptKey && !updateContactReceipt(receiptKey, 'pending')) {
            setError('Other support messages are still sending. Please wait before trying again.');
            return;
        }
        if (receiptKey) {
            updateHistoryState({
                wordWeftContactDelivery: receiptKey,
                wordWeftContact: {
                    userId: receiptViewer, query, formData,
                    includedIncidentId: currentUser && includeIncident && incidentId ? incidentId : undefined,
                },
            });
            flushHistoryState();
        } else setLocalSending(true);
        setError(null);
        let explicitlyRejected = false;
        try {
            const result = await api.submitGrievance({ ...formData, email: accountEmail || formData.email.trim(), message: messageToSend });
            if (result?.success !== true) {
                explicitlyRejected = result?.success === false;
                const explanation = explicitlyRejected && typeof result?.message === 'string' ? result.message.trim() : '';
                throw new Error(explanation || 'Your message wasn’t sent. Your draft is still here. Try again.');
            }
            const reference = typeof result.grievanceId === 'string' ? result.grievanceId.trim() : '';
            if (receiptKey) {
                if (contactReceiptKey(receiptViewer) === receiptKey) {
                    // Preserve only the receipt on this entry, not the submitted form.
                    updateHistoryState({ wordWeftContactDelivery: undefined, wordWeftContact: undefined, wordWeftContactConfirmation: {
                        key: receiptKey,
                        reference: reference.length <= 128 ? reference || undefined : undefined,
                        expiresAt: Date.now() + CONTACT_CONFIRMATION_LIFETIME,
                    } });
                    flushHistoryState();
                }
                updateContactReceipt(receiptKey, 'sent', reference || undefined);
            }
            else {
                setLocalSent(true);
                setLocalReference(reference ? { viewerId: receiptViewer, reference } : null);
            }
            setIncludeIncident(false);
            setFormData({ name: currentUser?.name || '', email: accountEmail, category: '', subject: '', message: '' });
        } catch (failure) {
            // A clear 4xx rejection can be shown as such. Timeouts and missing receipts can have an unknown outcome.
            explicitlyRejected ||= failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
            restoreErrorFocus.current = trigger;
            if (receiptKey) updateContactReceipt(receiptKey, explicitlyRejected ? 'failed' : 'unconfirmed');
            setError(explicitlyRejected && failure instanceof Error ? failure.message : CONTACT_UNCONFIRMED);
        }
        finally { if (!receiptKey) setLocalSending(false); }
    };
    const normalizeHelpSearch = (value: string) => value.normalize('NFKC').toLowerCase()
        .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
        .replace(/['’]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
        // Accept either spelling of the ownership FAQ’s licence terminology.
        // Match whole words so longer, unrelated words keep their usual behavior.
        .replace(/(^| )(licenses|licences|licence)(?= |$)/g, "$1license")
        .replace(/(^| )(login|log in|logged in|logging in|signin|sign in|signed in|signing in)(?= |$)/g, "$1signin");
    const normalizedHelpQuery = normalizeHelpSearch(query).trim();
    const keywords = normalizedHelpQuery.split(/\s+/).filter(Boolean);
    // Recognize the failure phrasing people type without changing ordinary keyword matches.
    const uploadProblem = /(?:^| )(?:(?:wont|cant|cannot|couldnt|unable to) upload|upload (?:wont work|isnt working|doesnt work))(?= |$)/.test(normalizedHelpQuery);
    const topics = helpTopics.filter(([question, answer, policy]) => {
        if (uploadProblem && question === 'An image or manuscript upload failed.') return true;
        // Find account recovery using the problem readers describe, not only the FAQ's title.
        const accountTopic = policy?.href === '/auth?view=forgot'
            ? "can't sign in cannot sign in unable to sign in trouble signing in locked out of my account" : '';
        const text = normalizeHelpSearch([question, answer, policy?.label ?? '', accountTopic].join(' '));
        return keywords.every(keyword => text.includes(keyword));
    });
    if (keywords.includes('signin')) {
        // Put the dedicated account recovery answer ahead of incidental mentions.
        const recovery = topics.findIndex(([, , link]) => link?.href === '/auth?view=forgot');
        if (recovery > 0) topics.unshift(...topics.splice(recovery, 1));
    }
    const manualSupportAddress = <label className="mt-4 block text-sm"><span>No mail app? Copy the support address</span><textarea id={staticOnly ? "support-email-copy" : undefined} readOnly rows={2} wrap="soft" dir="ltr" spellCheck={false} aria-label="Support email address" value={SUPPORT_EMAIL} onFocus={event => event.currentTarget.select()} className="mt-1 block scroll-mt-24 w-full min-w-0 resize-none rounded-md border border-current bg-transparent px-2 py-2 text-sm [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2" /></label>;

    return (
        <div className="wv-support">
            <div className="wv-support-shell">
                <ReturnNavigation />
                <header className="wv-pagehead"><p className="wv-eyebrow">Help at WordWeft</p><h1 ref={helpHeading}>How can we help?</h1><p className="wv-lead">Find an answer, or send us a note with the details.</p></header>
                <a href="#help-note" className="wv-button wv-help-form-jump" onClick={staticOnly ? undefined : followHelpNoteLink}>Send us a note <ArrowRight size={16} aria-hidden="true" /></a>
                {staticOnly
                    ? <p className="wv-hint">Open a question below, or use your browser’s Find in page.</p>
                    : <div className="wv-help-search"><Search size={21} className="shrink-0" aria-hidden="true" /><input ref={helpSearch} type="search" dir="auto" aria-label="Search help topics" maxLength={HELP_SEARCH_LIMIT} aria-describedby={[
                    helpPasteBlocked ? 'help-search-paste-warning' : null,
                    keywords.length ? topics.length ? 'help-search-keyboard-hint' : 'help-search-no-results-keys' : null,
                ].filter(Boolean).join(' ') || undefined} value={queryComposition ?? query}
                    onPaste={event => {
                        const raw = event.clipboardData.getData('text/plain');
                        const text = raw.replace(/[\r\n]+/g, ' ');
                        const input = event.currentTarget;
                        const start = input.selectionStart ?? input.value.length;
                        const end = input.selectionEnd ?? input.value.length;
                        const tooLong = input.value.length - (end - start) + text.length > HELP_SEARCH_LIMIT;
                        setHelpPasteBlocked(tooLong);
                        if (tooLong || text !== raw) event.preventDefault();
                        if (tooLong) {
                            // Wait for the warning to render before reserving room above the mobile dock.
                            requestAnimationFrame(() => {
                                const warning = document.getElementById('help-search-paste-warning-box');
                                if (document.activeElement !== input || !warning) return;
                                const viewport = window.visualViewport;
                                const viewportTop = viewport?.offsetTop ?? 0;
                                const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
                                const header = document.querySelector('.v2-nav-wrap');
                                const dock = document.querySelector('.v2-bottom-nav');
                                const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 8;
                                const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
                                const fieldTop = input.getBoundingClientRect().top;
                                const warningBottom = warning.getBoundingClientRect().bottom;
                                const shift = fieldTop < top || warningBottom - fieldTop > bottom - top
                                    ? fieldTop - top : Math.max(0, warningBottom - bottom);
                                if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                            });
                            return;
                        }
                        if (text === raw) return;
                        input.setRangeText(text, start, end, 'end');
                        if (composingHelp.current) setQueryComposition(input.value);
                        else setQuery(input.value);
                    }}
                    onCompositionStart={event => { composingHelp.current = true; setQueryComposition(event.currentTarget.value); }}
                    onCompositionEnd={event => {
                        if (!composingHelp.current) { event.currentTarget.value = query; return; }
                        composingHelp.current = false;
                        setQueryComposition(null);
                        setQuery(event.currentTarget.value);
                    }}
                    onKeyDown={event => {
                        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                            || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingHelp.current) return;
                        if (event.key === 'Escape' && (helpPasteBlocked || event.repeat)) {
                            // Holding Escape after dismissing the warning must not clear the live search.
                            event.preventDefault();
                            event.stopPropagation();
                            if (helpPasteBlocked) setHelpPasteBlocked(false);
                            return;
                        }
                        if (event.key !== 'Enter' || !keywords.length) return;
                        const first = firstHelpQuestion.current ?? noHelpResults.current;
                        if (!first) return;
                        event.preventDefault();
                        first.focus();
                        revealBelowFocusedControl(first, first);
                    }}
                    onChange={event => { setHelpPasteBlocked(false); if (composingHelp.current) setQueryComposition(event.currentTarget.value); else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = query; else setQuery(event.currentTarget.value); }} placeholder="Search help topics" className="[&::-webkit-search-cancel-button]:hidden" />{(queryComposition ?? query) && <button type="button" aria-label="Clear help search" onKeyDown={event => {
                    if (event.defaultPrevented || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingHelp.current) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.repeat) return;
                    if (helpPasteBlocked) {
                        setHelpPasteBlocked(false);
                        helpSearch.current?.focus();
                        return;
                    }
                    composingHelp.current = false;
                    setQueryComposition(null);
                    setQuery('');
                    setHelpPasteBlocked(false);
                    helpSearch.current?.focus();
                }} className="min-h-11 min-w-11 shrink-0 rounded-md px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => { composingHelp.current = false; setQueryComposition(null); setQuery(''); setHelpPasteBlocked(false); helpSearch.current?.focus(); }}>Clear</button>}</div>}
                {helpPasteBlocked && <div id="help-search-paste-warning-box" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p id="help-search-paste-warning" role="status" className="wv-hint">Nothing was pasted. Help search supports up to {HELP_SEARCH_LIMIT.toLocaleString()} characters.</p>
                    <button type="button" className="min-h-11 rounded px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                        const field = helpSearch.current;
                        setHelpPasteBlocked(false);
                        if (event.detail === 0 && field) {
                            field.focus({ preventScroll: true });
                            revealBelowFocusedControl(field, field);
                        }
                    }}>Dismiss paste warning</button>
                </div>}
                <div className="wv-help-grid wv-section">
                    <section aria-labelledby="help-questions">
                        <h2 id="help-questions">Common questions</h2>
                        <div role="status" aria-atomic="true">
                            {query.trim() && !keywords.length ? <p className="mb-3 text-sm font-medium">Enter a word to search help topics.</p>
                                : keywords.length > 0 && topics.length > 0 ? <p className="mb-3 text-sm font-medium">{topics.length.toLocaleString()} matching help {topics.length === 1 ? 'topic' : 'topics'}</p> : null}
                        </div>
                        {keywords.length > 0 && topics.length > 0 && <p id="help-search-keyboard-hint" className="wv-hint mb-3">Press Enter in the search box to go to the first result.</p>}
                        <div className="wv-faq-list">{topics.map(([question, answer, policy], index) => <details className="wv-faq" key={question} open={matchingHelpExpansion && helpExpansion.questions.has(question)} onKeyDown={event => {
                            if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            // Enter from search moves focus here; holding it must not also toggle the answer.
                            if (event.key === 'Enter' && event.repeat && event.target === event.currentTarget.querySelector('summary')) {
                                event.preventDefault();
                                return;
                            }
                            if (event.key !== 'Escape' || !event.currentTarget.open) return;
                            event.preventDefault();
                            event.stopPropagation();
                            rememberHelpQuestion(question, false);
                            closeDisclosureAndRevealSummary(event.currentTarget);
                        }} onToggle={event => rememberHelpQuestion(question, event.currentTarget.open)}><summary ref={index === 0 ? firstHelpQuestion : undefined} className="[@media(max-height:220px)]:!min-h-11">{question} <Plus size={18} aria-hidden="true" /></summary><p>{answer}</p>{staticOnly && policy?.href === '/auth?view=forgot'
                            ? <><p>The online reset form needs JavaScript. If you can’t enable it, you can contact WordWeft for help accessing your account.</p><a className="mx-4 mb-3 inline-flex min-h-11 items-center rounded text-[var(--support-umber)] underline focus-visible:outline focus-visible:outline-2" href="#help-note">Get help with password reset</a></>
                            : policy && <a className="mx-4 mb-3 inline-flex min-h-11 items-center rounded text-[var(--support-umber)] underline focus-visible:outline focus-visible:outline-2" href={policy.href} data-help-answer-link onClick={event => rememberHelpLink(event, "answer")}>{policy.label}</a>}</details>)}{!topics.length && <div className="wv-empty">
                            <div role="status"><h3 ref={noHelpResults} tabIndex={-1} className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">No matching help topics</h3><p className="[overflow-wrap:anywhere]">No help topics matched <q><bdi>{query.trim()}</bdi></q>. Try another word, or get help from WordWeft.</p><p id="help-search-no-results-keys" className="wv-hint mt-2 text-sm">Press Enter in the search box to go to these suggestions.</p></div>
                            <button type="button" className="wv-button mt-3 mr-2" onClick={() => { helpSearch.current?.focus(); helpSearch.current?.select(); }}>Try another search</button>
                            <a href="#help-note" className="wv-button mt-3" onClick={followHelpNoteLink}>Send us a note <ArrowRight size={16} aria-hidden="true" /></a>
                        </div>}</div>
                        <aside className="wv-help-email"><Mail size={19} aria-hidden="true" /><div><h3>Prefer email?</h3><a href={`mailto:${SUPPORT_EMAIL}`} className="max-w-full [overflow-wrap:anywhere] max-[640px]:inline-flex max-[640px]:min-h-11 max-[640px]:items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{SUPPORT_EMAIL}</a><p>Include your username and a story or chapter link where relevant.</p>{!staticOnly && <><button ref={copyTrigger} type="button" className="wv-button mt-3" aria-disabled={emailCopyStatus === 'copying' || undefined} onClick={() => void copySupportEmail()}>Copy email address</button><div role="status">{emailCopyStatus === 'copying' ? <p ref={emailCopyReceipt}>Copying email address…</p> : emailCopyStatus === 'copied' ? <p ref={emailCopyReceipt}>Email address copied.</p> : emailCopyStatus === 'unavailable' ? <p id="manual-support-email-message">Couldn’t copy automatically. Copy the address from the field below.</p> : null}</div>{emailCopyStatus === 'unavailable' && <div onKeyDown={event => {
                            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                                || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            event.preventDefault();
                            event.stopPropagation();
                            dismissManualEmail();
                        }}><textarea ref={manualCopyInput} readOnly rows={2} wrap="soft" dir="ltr" aria-label="Support email address" aria-describedby="manual-support-email-message" value={SUPPORT_EMAIL} className="mt-2 block min-h-11 w-full min-w-0 resize-none rounded-md border border-current bg-transparent px-2 py-2 text-sm leading-snug [field-sizing:content] [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onFocus={event => event.currentTarget.select()} /><button type="button" className="wv-button mt-2 min-h-11" onClick={dismissManualEmail}>Hide manual email field</button></div>}</>}</div></aside>
                        <nav className="wv-help-policies" aria-label="WordWeft policies"><a data-help-policy-link onClick={event => rememberHelpLink(event, "policy")} href="/terms">Terms of Service</a><a data-help-policy-link onClick={event => rememberHelpLink(event, "policy")} href="/privacy">Privacy Policy</a><a data-help-policy-link onClick={event => rememberHelpLink(event, "policy")} href="/safety">Safety & Content Rules</a></nav>
                    </section>
                    <section ref={contactSection} className="wv-contact-form" aria-labelledby="help-note">
                        <h2 id="help-note" ref={noteHeading} tabIndex={-1} className={staticOnly ? "scroll-mt-24" : undefined}>Send us a note</h2>
                        {staticOnly ? <div className="wv-notice wv-signin-notice"><Mail size={28} aria-hidden="true" /><h3>Contact support by email</h3><p>You can email support from this page. To use the online form, enable JavaScript and sign in.</p><a href={`mailto:${SUPPORT_EMAIL}`} className="wv-button wv-button-primary">Email support</a>{manualSupportAddress}</div>
                        : !currentUser ? <div className="wv-notice wv-signin-notice"><LockKeyhole size={28} aria-hidden="true" /><h3>Sign in to send a message</h3><p>Sign in to use this form, or send your message by email.</p><div className="flex flex-wrap gap-2"><a href="/auth" onClick={event => {
                        if (!onSignIn || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        onSignIn();
                    }} className="wv-button wv-button-primary">Sign in or register <ArrowRight size={18} /></a><a href={`mailto:${SUPPORT_EMAIL}`} className="wv-button">Email support instead</a></div>{manualSupportAddress}</div> : submitted ? <div className="wv-notice wv-success" role="status"><Check size={28} aria-hidden="true" /><h3 ref={confirmationHeading} tabIndex={-1} aria-describedby="contact-sent-next contact-sent-reference">Message sent</h3><p id="contact-sent-next">Thank you for reaching out. We’ll respond to your inquiry as soon as possible.</p>{contactReference && <div>
                            <p id="contact-sent-reference" className="[overflow-wrap:anywhere]"><strong>Support reference:</strong> <bdi>{contactReference}</bdi></p>
                            <button ref={referenceCopyButton} type="button" className="wv-button mt-2 min-h-11" aria-disabled={copyingReference === contactReference || undefined} onClick={() => void copyReference(contactReference)}>Copy reference</button>
                            {copyingReference === contactReference && <p ref={referenceCopyPendingNotice} role="status">Copying reference…</p>}
                            {referenceCopy?.reference === contactReference && (referenceCopy.success
                                ? <p ref={referenceCopiedNotice} role="status">Reference copied.</p>
                                : <div onKeyDown={event => {
                                    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                    event.preventDefault();
                                    event.stopPropagation();
                                    dismissManualReference();
                                  }}><label className="wv-field mt-2">Copy the reference from this field
                                    <textarea ref={manualReferenceField} readOnly dir="auto" rows={2} wrap="soft" value={contactReference} className="!min-h-11 !resize-none [field-sizing:content] [overflow-wrap:anywhere]" onFocus={event => event.currentTarget.select()} />
                                  </label><button type="button" className="wv-button mt-2 min-h-11" onClick={dismissManualReference}>Hide manual reference</button></div>)}
                        </div>}{!contactReference && <p id="contact-sent-reference">No reference number was provided for this message.</p>}<button type="button" onClick={() => { setFormData({ name: currentUser?.name || '', email: accountEmail, category: '', subject: '', message: '' }); setIncludeIncident(false); referenceCopyRequest.current = null; setCopyingReference(null); setReferenceCopy(null); if (receiptKey) { updateHistoryState({ wordWeftContactConfirmation: undefined }); flushHistoryState(); updateContactReceipt(receiptKey); } else { setLocalSent(false); setLocalReference(null); } jumpToNote(); }} className="wv-button">Send another message</button></div> : <form onSubmit={handleSubmit} onInvalid={event => {
                                const firstInvalid = Array.from(event.currentTarget.elements).find(item => (item instanceof HTMLInputElement || item instanceof HTMLSelectElement || item instanceof HTMLTextAreaElement) && item.willValidate && !item.validity.valid);
                                if (firstInvalid && firstInvalid === messageInput.current) {
                                    event.preventDefault();
                                    if (event.target !== firstInvalid) return;
                                    setMessageError('Write a message so support knows what happened.');
                                    messageInput.current?.focus({ preventScroll: true });
                                    setMessageErrorAttempt(attempt => attempt + 1);
                                    return;
                                }
                                const field = firstInvalid === nameInput.current ? nameInput.current
                                    : firstInvalid === emailInput.current ? emailInput.current
                                    : firstInvalid === categoryInput.current ? categoryInput.current
                                    : firstInvalid === subjectInput.current ? subjectInput.current : null;
                                if (!field) return;
                                event.preventDefault();
                                if (event.target !== field) return;
                                if (field === nameInput.current) setNameError('Enter your full name.');
                                else if (field === categoryInput.current) setCategoryError(true);
                                else if (field === subjectInput.current) setSubjectError('Enter a subject.');
                                else setEmailError(field.validity.valueMissing ? 'Enter an email address where support can reply.' : 'Enter an email address in the format name@example.com.');
                                field.focus({ preventScroll: true });
                                setTextValidationAttempt(attempt => attempt + 1);
                            }} className="wv-form" aria-busy={isSubmitting}>
                            <p className="wv-hint">{incidentId ? 'Fields marked * are required. The incident reference is optional.' : 'Fields marked * are required.'}</p>
                            <fieldset disabled={isSubmitting} className="m-0 grid min-w-0 gap-[21px] border-0 p-0">
                            <div className="wv-field-pair">
                                <div><label className="wv-field" htmlFor="contact-name"><span id="contact-name-label">Full name</span> <span aria-hidden="true">*</span>{nameError && <span id="contact-name-error" className="wv-error mt-2 block [@media(max-height:340px)]:!px-2 [@media(max-height:340px)]:!py-1" role="alert">{nameError}</span>}<input aria-labelledby="contact-name-label" ref={nameInput} dir="auto" id="contact-name" name="name" autoComplete="name" value={formData.name} onChange={handleChange} required placeholder="Your name" aria-invalid={!!nameError || longName || undefined} aria-describedby={nameError || longName ? 'contact-name-error' : undefined} /></label>{!nameError && longName && <p ref={nameLengthWarning} id="contact-name-error" className="wv-error mt-2" role="status">{`Your name has ${formData.name.length.toLocaleString()} characters. Shorten it to ${(100).toLocaleString()} or fewer.`}</p>}</div>
                                <div><label className="wv-field" htmlFor="contact-email">Email <span aria-hidden="true">*</span>{emailError && <span id="contact-email-error" className="wv-error mt-2 block [@media(max-height:340px)]:!px-2 [@media(max-height:340px)]:!py-1" role="alert">{emailError}</span>}{accountEmail ? <textarea id="contact-email" name="email" dir="ltr" rows={1} wrap="soft" value={accountEmail} readOnly aria-describedby="contact-email-note" style={{ minHeight: 50, resize: "none" }} className="[field-sizing:content] [overflow-wrap:anywhere]" /> : <input ref={emailInput} id="contact-email" name="email" type="email" autoComplete="email" value={formData.email} onChange={handleChange} required aria-invalid={!!emailError || undefined} aria-describedby={emailError ? "contact-email-error contact-email-note" : "contact-email-note"} />}</label><span className="wv-contact-email-note" id="contact-email-note">{accountEmail ? "Uses the email on your account." : "Enter an email address where support can reply."}</span></div>
                            </div>
                            <label className="wv-field" htmlFor="contact-category"><span id="contact-category-label">What is this about?</span> <span aria-hidden="true">*</span>{categoryError && <span id="contact-category-error" className="wv-error mt-2 block [@media(max-height:340px)]:!px-2 [@media(max-height:340px)]:!py-1" role="alert">Choose a topic so we know where to route your message.</span>}<select ref={categoryInput} id="contact-category" name="category" aria-labelledby="contact-category-label" aria-invalid={categoryError || undefined} aria-describedby={categoryError ? "contact-category-error" : (formData.category === "privacy" || formData.category === "safety" || formData.category === "appeal" || formData.category === "copyright") ? "contact-topic-guidance" : undefined} value={formData.category} onChange={handleChange} required><option value="" disabled>Choose a topic</option>{categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{formData.category === "privacy" && <p id="contact-topic-guidance" role="status" className="wv-hint"><strong>What to include: </strong>Describe the privacy request without adding passwords, payment details, or identity documents.</p>}{formData.category === "safety" && <p id="contact-topic-guidance" role="status" className="wv-hint"><strong>What to include: </strong>Share the link and explain what happened. Leave out private information about yourself or anyone else.</p>}{formData.category === "copyright" && <p id="contact-topic-guidance" role="status" className="wv-hint"><strong>What to include: </strong>Include the WordWeft story link and identify the original work. A public link to it helps if you have one.</p>}{formData.category === "appeal" && <p id="contact-topic-guidance" role="status" className="wv-hint"><strong>What to include: </strong>Include the decision or its reference, if you have one, and explain what you’d like us to reconsider.</p>}
                            <label className="wv-field" htmlFor="contact-subject"><span id="contact-subject-label">Subject</span> <span aria-hidden="true">*</span>{subjectError && <span id="contact-subject-error" className="wv-error mt-2 block [@media(max-height:340px)]:!px-2 [@media(max-height:340px)]:!py-1" role="alert">{subjectError}</span>}<input ref={subjectInput} dir="auto" id="contact-subject" aria-labelledby="contact-subject-label" name="subject" aria-invalid={!!subjectError || subjectTooLong || undefined} aria-describedby={subjectError ? "contact-subject-length contact-subject-error" : "contact-subject-length"} value={formData.subject} onChange={handleChange} required placeholder="A short description" /><span id="contact-subject-length" className="wv-hint">{formData.subject.length.toLocaleString()} of {SUBJECT_LIMIT.toLocaleString()} characters{subjectTooLong && !subjectError && <span ref={subjectLengthWarning} role="status" className="block font-semibold">{shortenSupportField(formData.subject.length - SUBJECT_LIMIT, "subject")}</span>}</span></label>
                            <label className="wv-field" htmlFor="contact-message"><span id="contact-message-label">Your message</span> <span aria-hidden="true">*</span><span id="contact-message-guidance" className="wv-hint block font-normal [overflow-wrap:anywhere]">Tell us what happened. Include a story or chapter link if it helps.</span>{messageTooLong ? <span ref={messageErrorNotice} id="contact-message-length-warning" className="wv-error mt-2 block" role="status">{messageLengthHelp}</span> : messageError && <span ref={messageErrorNotice} id="contact-message-error" className="wv-error mt-2 block" role="alert">{messageError}</span>}<textarea ref={messageInput} dir="auto" id="contact-message" name="message" aria-labelledby="contact-message-label" aria-describedby={["contact-message-guidance", "contact-message-length", messageTooLong ? "contact-message-length-warning" : messageError ? "contact-message-error" : ""].filter(Boolean).join(" ")} aria-invalid={Boolean(messageError) || messageTooLong || undefined} value={formData.message} onChange={handleChange} required rows={6} placeholder="Describe the issue" /></label><p id="contact-message-length" className="wv-hint">{messageToSend.length.toLocaleString()} of {MESSAGE_LIMIT.toLocaleString()} characters{includeIncident && incidentId ? incidentAlreadyInMessage ? ' · Incident reference already in your message' : ' · Includes the incident reference' : ''}.</p>
                            <SupportIncidentReference incidentId={incidentId} selected={includeIncident} onChange={setIncludeIncident} />
                            </fieldset>
                            {sendErrorText && <p id="contact-send-error" ref={sendErrorRef} dir="auto" tabIndex={-1} className="wv-error [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">{sendErrorText}</p>}
                            {receipt === 'unconfirmed' && !isSubmitting && <div>
                                <p id="contact-resend-warning" className="wv-hint">Check delivery first. Resending may create a duplicate message.</p>
                                <a id="contact-check-delivery-link" className="wv-button min-h-11 w-fit" href={`mailto:${SUPPORT_EMAIL}`}>Email support to check delivery</a>
                                {manualSupportAddress}
                            </div>}
                            {(messageTooLong || subjectTooLong) && <div id="contact-send-length-reason" className="wv-hint">
                                {subjectTooLong && <p>{shortenSupportField(formData.subject.length - SUBJECT_LIMIT, 'subject')}</p>}
                                {messageTooLong && <p>{messageLengthHelp}</p>}
                            </div>}
                            <button ref={sendButton} type="submit" aria-describedby={[isSubmitting ? 'contact-send-state' : '', messageTooLong || subjectTooLong ? 'contact-send-length-reason' : '', sendErrorText && !isSubmitting ? 'contact-send-error' : '', receipt === 'unconfirmed' && !isSubmitting ? 'contact-resend-warning' : ''].filter(Boolean).join(' ') || undefined} onClick={event => {
                                if (isSubmitting) { event.preventDefault(); return; }
                                const active = document.activeElement;
                                // Do not send a support message from Enter in another form field.
                                if (event.detail === 0 && active instanceof HTMLInputElement && active.form === event.currentTarget.form
                                    && (active.type === 'text' || active.type === 'email')) {
                                    event.preventDefault();
                                    return;
                                }
                                keyboardSubmit.current = event.detail === 0;
                            }} disabled={messageTooLong || subjectTooLong} aria-disabled={isSubmitting || undefined} className="wv-button wv-button-primary aria-disabled:cursor-wait aria-disabled:opacity-55">{isSubmitting ? 'Sending…' : receipt === 'failed' ? 'Retry sending' : receipt === 'unconfirmed' ? 'Resend message' : 'Send message'} {!isSubmitting && <ArrowRight size={18} />}</button>{isSubmitting && <p id="contact-send-state" role="status" className="wv-hint">Sending this message. You can edit it again if sending fails.</p>}
                        </form>}
                    </section>
                </div>
            </div>
            <AdUnit format="horizontal" /><Footer />
        </div>
    );
};
