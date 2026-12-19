import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import { SupportIncidentReference } from '../components/SupportIncidentReference';
import { latestSupportIncident } from '../utils/supportIncident';
import React, { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { ArrowRight, Check, Plus, X } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ReturnNavigation } from '../components/ReturnNavigation';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import AdUnit from '../components/AdUnit';
import '../styles/support-v2.css';

function revealFeedbackChoice(choice: HTMLInputElement | null | undefined) {
    if (!choice) return;
    choice.focus({ preventScroll: true });
    requestAnimationFrame(() => {
        if (document.activeElement === choice) {
            choice.closest('label')?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    });
}

const Options: React.FC<{ name: string; clearLabel: string; choices: Array<[string, string]>; value: string; onChange: (value: string) => void }> = ({ name, clearLabel, choices, value, onChange }) => {
    const choicesRef = useRef<HTMLDivElement>(null);
    return <>
        <div ref={choicesRef} className="wv-feedback-options">{choices.map(([id, label]) => <label key={id} className={value === id ? 'is-selected' : ''}><input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} /><span>{label}</span></label>)}</div>
        {value && <button type="button" className="wv-button justify-self-start" onClick={event => {
            if (document.activeElement === event.currentTarget) {
                revealFeedbackChoice(choicesRef.current?.querySelector<HTMLInputElement>('input:checked'));
            }
            onChange('');
        }}>{clearLabel}</button>}
    </>;
};
const CheckOption: React.FC<{ label: string; checked: boolean; onChange: (value: boolean) => void; inputId?: string }> = ({ label, checked, onChange, inputId }) => <label className={`wv-feedback-check ${checked ? 'is-selected' : ''}`}><input id={inputId} type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /><span>{label}</span></label>;
const Group: React.FC<{ number: number; title: string; subtitle?: string; children: React.ReactNode }> = ({ number, title, subtitle, children }) => <fieldset className="wv-feedback-group" aria-describedby={subtitle ? `feedback-question-${number}-hint` : undefined}><legend><span>{number.toLocaleString(undefined, { minimumIntegerDigits: 2, useGrouping: false })}</span>{title}</legend>{subtitle && <p id={`feedback-question-${number}-hint`} className="wv-hint">{subtitle}</p>}<div className="wv-feedback-group-fields">{children}</div></fieldset>;

const ideaKey = (value: string, locale?: string) => value.trim().normalize('NFC').replace(/\s+/gu, ' ').toLocaleLowerCase(locale);
const sameFeedbackIdea = (a: string, b: string) => ideaKey(a) === ideaKey(b)
    // Keep locale-aware matches, while matching English ASCII capitalization on any device.
    || (/^[\x00-\x7F]+$/u.test(a) && /^[\x00-\x7F]+$/u.test(b) && ideaKey(a, 'en') === ideaKey(b, 'en'));

const revealFeedbackFocus = (target: HTMLElement, label?: HTMLElement) => {
    const viewport = window.visualViewport;
    const offset = viewport?.offsetTop ?? 0;
    const end = offset + (viewport?.height ?? window.innerHeight);
    const nav = document.querySelector('.v2-nav-wrap');
    const dock = document.querySelector('.v2-bottom-nav');
    const top = Math.max(offset, nav?.getClientRects().length ? nav.getBoundingClientRect().bottom : offset);
    const bottom = Math.min(end, dock?.getClientRects().length ? dock.getBoundingClientRect().top : end);
    const bounds = target.getBoundingClientRect();
    const labelTop = label?.getBoundingClientRect().top ?? bounds.top;
    const start = bounds.bottom - labelTop <= bottom - top ? Math.min(labelTop, bounds.top) : bounds.top;
    if (start < top || bounds.bottom > bottom) {
        const visibleTop = top + Math.max(0, (bottom - top - (bounds.bottom - start)) / 2);
        window.scrollBy({ top: start - visibleTop, behavior: 'instant' });
    }
};

const TagInput: React.FC<{ tags: string[]; onChange: (tags: string[]) => void; input: string; setInput: (value: string) => void; missingIdea: boolean }> = ({ tags, onChange, input, setInput, missingIdea }) => {
    const [alreadyAdded, setAlreadyAdded] = useState(false);
    const [ideaUpdate, setIdeaUpdate] = useState<{ action: "added" | "removed"; name: string } | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const revealInputAfterAdd = useRef(false);
    const revealAfterRemove = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const removeTarget = revealAfterRemove.current;
        revealAfterRemove.current = null;
        if (removeTarget?.isConnected && document.activeElement === removeTarget) revealFeedbackFocus(removeTarget);
        if (!revealInputAfterAdd.current) return;
        revealInputAfterAdd.current = false;
        const field = inputRef.current;
        if (!field || document.activeElement !== field) return;
        const bounds = field.getBoundingClientRect();
        const viewport = window.visualViewport;
        const mobile = window.matchMedia('(max-width: 767px)').matches;
        const top = (viewport?.offsetTop ?? 0) + 96;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - (mobile ? 68 : 12);
        if (bounds.top < top || bounds.bottom > bottom) field.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [ideaUpdate]);
    const removeButtons = useRef(new Map<string, HTMLButtonElement>());
    const remove = (tag: string, index: number, event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
            const neighbor = tags[index + 1] ?? tags[index - 1];
            const target = neighbor ? removeButtons.current.get(neighbor) ?? inputRef.current : inputRef.current;
            target?.focus({ preventScroll: true });
            revealAfterRemove.current = target;
        }
        onChange(tags.filter(item => item !== tag));
        setIdeaUpdate({ action: "removed", name: tag });
    };
    const matchesExistingTag = tags.some(tag => sameFeedbackIdea(tag, input));
    const add = (returnToInput = false, keepTypingAfterAdd = false) => {
        const value = input.trim();
        if (!value) return;
        if (matchesExistingTag) {
            setAlreadyAdded(true);
            setIdeaUpdate(null);
            if (returnToInput && inputRef.current) {
                inputRef.current.focus({ preventScroll: true });
                revealPlanningFieldFeedback(inputRef.current, 'feedback-feature-duplicate');
            } else {
                requestAnimationFrame(() => {
                    const field = inputRef.current;
                    const notice = document.getElementById('feedback-feature-duplicate');
                    if (field?.isConnected && notice) revealFeedbackFocus(notice, field);
                });
            }
            return;
        }
        onChange([...tags, value]); setInput(''); setAlreadyAdded(false);
        setIdeaUpdate({ action: "added", name: value });
        if (returnToInput || keepTypingAfterAdd) {
            revealInputAfterAdd.current = true;
            inputRef.current?.focus({ preventScroll: true });
        }
    };
    return <div><div className="wv-feedback-tags">{tags.map((tag, index) => <span key={tag} className="max-w-full"><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{tag}</bdi><button type="button" aria-label={`Remove ${tag}`} ref={node => {
        if (node) removeButtons.current.set(tag, node);
        else removeButtons.current.delete(tag);
    }} className="shrink-0 gap-1 px-2" onClick={event => remove(tag, index, event)}><X size={14} aria-hidden="true" /><span>Remove</span></button></span>)}</div><label htmlFor="feedback-feature" className="wv-field">Feature idea</label><div className="wv-feedback-tag-input"><input dir="auto" ref={inputRef} id="feedback-feature" aria-invalid={missingIdea || undefined} aria-describedby={[missingIdea && "feedback-feature-unsaved", alreadyAdded && matchesExistingTag && "feedback-feature-duplicate"].filter(Boolean).join(" ") || undefined} value={input} onChange={event => { setInput(event.target.value); setAlreadyAdded(false); }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); add(true); } }} placeholder="Type a feature and press Enter" /><button type="button" onClick={event => {
        const isMouse = 'pointerType' in event.nativeEvent
            ? event.nativeEvent.pointerType === 'mouse' : window.matchMedia('(pointer: fine)').matches;
        add(event.detail === 0 && document.activeElement === event.currentTarget, event.detail > 0 && isMouse);
    }} disabled={!input.trim()} className="wv-button shrink-0 whitespace-nowrap disabled:!cursor-not-allowed"><Plus size={16} aria-hidden="true" /> Add idea</button></div>{missingIdea && <p id="feedback-feature-unsaved" className="wv-error" role="alert">Select Add idea to include this idea, or clear the field before sending.</p>}{input && <button type="button" aria-label="Clear feature idea" className="!min-h-[44px] !min-w-[44px] rounded px-1 text-xs font-semibold text-accent underline focus-visible:outline focus-visible:outline-2" onClick={() => {
        const field = inputRef.current;
        setInput(''); setAlreadyAdded(false); field?.focus({ preventScroll: true });
        if (field) requestAnimationFrame(() => {
            if (field.isConnected && document.activeElement === field) revealFeedbackFocus(field, field.labels?.[0]);
        });
    }}>Clear idea</button>}<p id="feedback-ideas-update" role="status" className="wv-hint [overflow-wrap:anywhere]">{ideaUpdate && <><bdi dir="auto">{ideaUpdate.name}</bdi>{ideaUpdate.action === "added" ? " added to your ideas." : " removed from your ideas."}</>}</p>{alreadyAdded && matchesExistingTag && <p id="feedback-feature-duplicate" role="status" className="wv-hint mt-2">That idea is already in your list.</p>}</div>;
};

const unconfirmedFeedback = 'WordWeft couldn’t confirm your feedback. Your draft is still here.';
type FeedbackReceipt = 'pending' | 'sent' | 'failed' | 'unconfirmed';
const feedbackReceipts = new Map<string, FeedbackReceipt>();
const feedbackReceiptListeners = new Set<() => void>();
const subscribeFeedbackReceipts = (listener: () => void) => {
    feedbackReceiptListeners.add(listener);
    return () => { feedbackReceiptListeners.delete(listener); };
};
const feedbackReceiptKey = (owner: string | null) => {
    if (typeof window === 'undefined' || window.location.pathname !== '/feedback') return null;
    const entryId = readHistoryState().wordWeftEntryId;
    return entryId ? JSON.stringify([entryId, owner]) : null;
};
const updateFeedbackReceipt = (key: string, status: FeedbackReceipt) => {
    if (!feedbackReceipts.has(key) && feedbackReceipts.size >= 24) {
        const settled = [...feedbackReceipts].find(([, value]) => value !== 'pending')?.[0];
        if (!settled) return false;
        feedbackReceipts.delete(settled);
    }
    feedbackReceipts.set(key, status);
    for (const listener of feedbackReceiptListeners) listener();
    return true;
};

const clearFailedFeedbackReceipt = (key: string) => {
    if (feedbackReceipts.get(key) !== 'failed') return;
    feedbackReceipts.delete(key);
    for (const listener of feedbackReceiptListeners) listener();
};

const clearFeedbackDeliveryCheck = (key: string) => {
    if (readHistoryState().wordWeftFeedbackDelivery !== key) return;
    updateHistoryState({ wordWeftFeedbackDelivery: undefined });
    flushHistoryState();
};

export const FeedbackPage: React.FC<{ draftOwner: string | null }> = ({ draftOwner }) => {
    const { trackEvent } = useAnalytics();
    const helpLink = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        if (window.location.pathname !== '/feedback' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftFeedbackHelpReturn;
        if (!saved || saved.entryId !== state.wordWeftEntryId || saved.owner !== draftOwner) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftFeedbackHelpReturn: undefined });
            const link = helpLink.current;
            if (!link || document.activeElement !== document.body) return;
            link.focus({ preventScroll: true });
            revealFeedbackFocus(link);
        });
        return () => cancelAnimationFrame(frame);
    }, [draftOwner]);
    useEffect(() => { trackEvent('support', 'feedback_view'); }, []);
    const [initialDraft] = useState<Record<string, any>>(() => {
        const saved = typeof window !== 'undefined' ? readHistoryState()?.wordWeftFeedback : undefined;
        return saved?.owner === draftOwner && saved?.form ? saved.form : {};
    });
    const initialSnapshot = useRef('');
    const textDraft = (field: string) => typeof initialDraft[field] === 'string' ? initialDraft[field] : '';
    const [userType, setUserType] = useState(() => textDraft('userType'));
    const ratingButtons = useRef<Array<HTMLButtonElement | null>>([]);
    const [overallRating, setOverallRating] = useState(() => Number.isInteger(initialDraft.overallRating) ? Math.max(0, Math.min(5, initialDraft.overallRating)) : 0);
    useLayoutEffect(() => {
        if (!overallRating) return;
        const selected = ratingButtons.current[overallRating - 1];
        if (selected && document.activeElement === selected) revealPlanningFieldFeedback(selected, 'feedback-selected-rating');
    }, [overallRating]);
    const [triedFeatures, setTriedFeatures] = useState<Record<string, boolean>>(() => Object.fromEntries(Object.entries(initialDraft.triedFeatures || {}).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean>);
    const [otherFeature, setOtherFeature] = useState(() => textDraft('otherFeature'));
    const [whatFeltGood, setWhatFeltGood] = useState(() => textDraft('whatFeltGood'));
    const [whatWasFrustrating, setWhatWasFrustrating] = useState(() => textDraft('whatWasFrustrating'));
    const [missingFeatures, setMissingFeatures] = useState<string[]>(() => Array.isArray(initialDraft.missingFeatures) ? initialDraft.missingFeatures.filter((item: unknown) => typeof item === 'string') : []);
    const [featureIdea, setFeatureIdea] = useState(() => textDraft('featureIdea'));
    const [missingIdea, setMissingIdea] = useState(false);
    const [performanceIssue, setPerformanceIssue] = useState(() => textDraft('performanceIssue'));
    const [performanceDetails, setPerformanceDetails] = useState(() => textDraft('performanceDetails'));
    useLayoutEffect(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLInputElement) || active.name !== 'performance' || (performanceIssue && active.value !== performanceIssue)) return;
        const noticeId = performanceIssue !== 'no' && performanceIssue ? 'feedback-performance-details'
            : performanceDetails.trim() ? performanceIssue === 'no' ? 'feedback-speed-excluded' : 'feedback-speed-kept' : null;
        if (noticeId) revealPlanningFieldFeedback(active.closest('label') ?? active, noticeId, undefined, active);
    }, [performanceIssue, performanceDetails]);
    const [usageFrequency, setUsageFrequency] = useState(() => textDraft('usageFrequency'));
    const [usageWhy, setUsageWhy] = useState(() => textDraft('usageWhy'));
    const [openThoughts, setOpenThoughts] = useState(() => textDraft('openThoughts'));
    const [contactPermission, setContactPermission] = useState(initialDraft.contactPermission === true);
    const contactPrompt = useRef<HTMLParagraphElement>(null);
    const [contactEmail, setContactEmail] = useState(() => textDraft('contactEmail'));
    const retainedContactEmail = !contactPermission && Boolean(contactEmail.trim());
    useLayoutEffect(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLInputElement) || active.id !== 'feedback-follow-up-choice') return;
        const noticeId = contactPermission ? 'feedback-follow-up-address' : retainedContactEmail ? 'feedback-follow-up-removal' : null;
        if (noticeId) revealPlanningFieldFeedback(active.closest('label') ?? active, noticeId, undefined, active);
    }, [contactPermission, retainedContactEmail]);
    const [contactEmailError, setContactEmailError] = useState('');
    const contactEmailFormatHelp = 'Enter an email address in the format name@example.com.';
    const [localSubmitting, setLocalSubmitting] = useState(false);
    const [localSubmitted, setLocalSubmitted] = useState(false);
    const [localDeliveryUnconfirmed, setLocalDeliveryUnconfirmed] = useState(false);
    const receiptKey = feedbackReceiptKey(draftOwner);
    const storedReceipt = useSyncExternalStore(subscribeFeedbackReceipts, () => receiptKey ? feedbackReceipts.get(receiptKey) : undefined, () => undefined);
    const savedDeliveryCheck = !!receiptKey && readHistoryState().wordWeftFeedbackDelivery === receiptKey;
    const receipt = storedReceipt ?? (savedDeliveryCheck ? 'unconfirmed' : undefined);
    useEffect(() => {
        if (receiptKey && (storedReceipt === 'sent' || storedReceipt === 'failed')) {
            clearFeedbackDeliveryCheck(receiptKey);
        }
    }, [receiptKey, storedReceipt]);
    const isSubmitting = receiptKey ? receipt === 'pending' : localSubmitting;
    const submitted = receiptKey ? receipt === 'sent' : localSubmitted;
    const deliveryUnconfirmed = receiptKey ? receipt === 'unconfirmed' : localDeliveryUnconfirmed;
    const confirmationHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (!submitted) return;
        if (feedbackReceiptKey(draftOwner) === receiptKey && readHistoryState().wordWeftFeedback?.owner === draftOwner) {
            updateHistoryState({ wordWeftFeedback: undefined });
        }
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && !active.closest('main.wv-support-shell')) {
            active.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            return;
        }
        const heading = confirmationHeading.current;
        if (!heading) return;
        heading.focus({ preventScroll: true });
        revealFeedbackFocus(heading);
    }, [submitted, draftOwner, receiptKey]);
    const [incidentId] = useState(latestSupportIncident);
    const [incidentChoice, setIncidentChoice] = useState<{ owner: string | null; id: string } | null>(() =>
        draftOwner && incidentId && initialDraft.includedIncidentId === incidentId ? { owner: draftOwner, id: incidentId } : null);
    const includeIncident = incidentChoice?.owner === draftOwner && incidentChoice?.id === incidentId;
    const setIncludeIncident = (selected: boolean) => setIncidentChoice(selected && incidentId ? { owner: draftOwner, id: incidentId } : null);
    const [error, setError] = useState('');
    const [showMinimumResponse, setShowMinimumResponse] = useState(false);
    const minimumResponseNotice = useRef<HTMLParagraphElement>(null);
    const errorRef = useRef<HTMLParagraphElement>(null);
    const submitRef = useRef<HTMLButtonElement>(null);
    const keyboardSubmit = useRef(false);
    const focusError = useRef<HTMLElement | null>(null);
    useEffect(() => {
        const trigger = focusError.current;
        if (!error || isSubmitting || !trigger) return;
        focusError.current = null;
        if (document.activeElement === trigger || document.activeElement === document.body) {
            errorRef.current?.focus();
        }
    }, [error, isSubmitting]);
    const features = ['Writing a story', 'Reading stories', 'Comments/discussions', 'Library/shelves', 'Searching for stories', 'Profile', 'Notifications'];
    const sendsPerformanceDetails = !!performanceIssue && performanceIssue !== 'no';
    const hasFeedback = Boolean(userType || overallRating || performanceIssue || usageFrequency ||
        Object.values(triedFeatures).some(Boolean) ||
        [otherFeature, whatFeltGood, whatWasFrustrating, usageWhy, openThoughts, ...missingFeatures].some(value => value.trim()) ||
        (includeIncident && incidentId));
    const ratingLabels = ['Very confusing', 'Somewhat confusing', 'Neutral', 'Easy to use', 'Extremely smooth'];
    const clearRejectedFeedback = () => {
        if (isSubmitting || deliveryUnconfirmed || receipt !== 'failed' || !receiptKey) return;
        focusError.current = null;
        setError('');
        clearFailedFeedbackReceipt(receiptKey);
    };
    const changeOverallRating = (rating: number) => {
        if (rating === overallRating) return;
        setOverallRating(rating);
        clearRejectedFeedback();
    };
    const ratingKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
        const count = ratingLabels.length;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
            : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (index + 1) % count
            : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (index + count - 1) % count : -1;
        if (next < 0) return;
        event.preventDefault();
        changeOverallRating(next + 1);
        ratingButtons.current[next]?.focus();
    };

    useEffect(() => {
        if (window.location.pathname !== '/feedback' || submitted) return;
        const form = { userType, overallRating, triedFeatures, otherFeature, whatFeltGood, whatWasFrustrating, missingFeatures, featureIdea, performanceIssue, performanceDetails, usageFrequency, usageWhy, openThoughts, contactPermission, contactEmail, includedIncidentId: draftOwner && includeIncident ? incidentId : undefined };
        const snapshot = JSON.stringify(form);
        if (!initialSnapshot.current) initialSnapshot.current = snapshot;
        const saved = readHistoryState().wordWeftFeedback;
        // Viewing this entry as someone else must not replace its draft with a blank form.
        if (saved?.owner !== draftOwner && snapshot === initialSnapshot.current) return;
        updateHistoryState({ wordWeftFeedback: { owner: draftOwner, form } });
    }, [draftOwner, userType, overallRating, triedFeatures, otherFeature, whatFeltGood, whatWasFrustrating, missingFeatures, featureIdea, performanceIssue, performanceDetails, usageFrequency, usageWhy, openThoughts, contactPermission, contactEmail, submitted, includeIncident, incidentId]);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (isSubmitting || (receiptKey && feedbackReceipts.get(receiptKey) === 'pending')) return;
        const typedIdea = featureIdea.trim();
        if (typedIdea && !missingFeatures.some(idea => sameFeedbackIdea(idea, typedIdea))) {
            setMissingIdea(true);
            const field = document.getElementById('feedback-feature');
            field?.focus({ preventScroll: true });
            if (field) revealPlanningFieldFeedback(field, 'feedback-feature-unsaved');
            return;
        }
        setMissingIdea(false);
        const trigger = keyboardSubmit.current ? submitRef.current : null;
        keyboardSubmit.current = false;
        if (!hasFeedback) {
            setError('');
            setShowMinimumResponse(true);
            requestAnimationFrame(() => {
                const notice = minimumResponseNotice.current;
                if (!notice) return;
                if (trigger) notice.focus();
                else revealFeedbackFocus(notice);
            });
            return;
        }
        setShowMinimumResponse(false);
        if (receiptKey && !updateFeedbackReceipt(receiptKey, 'pending')) {
            setError('Other feedback is still sending. Wait before trying again.');
            return;
        }
        setError('');
        if (receiptKey) {
            updateHistoryState({ wordWeftFeedbackDelivery: receiptKey });
            flushHistoryState();
        } else {
            setLocalDeliveryUnconfirmed(false);
            setLocalSubmitting(true);
        }
        try {
            const receipt = await api.submitFeedback({ userType, overallRating: overallRating || null, triedFeatures: Object.entries(triedFeatures).filter(([, selected]) => selected).map(([feature]) => feature), otherTriedFeature: otherFeature || null, whatFeltGood: whatFeltGood || null, whatWasFrustrating: whatWasFrustrating || null, missingFeatures, performanceIssue: performanceIssue || null, performanceDetails: `${sendsPerformanceDetails ? performanceDetails : ''}${includeIncident && incidentId ? `\nIncident reference: ${incidentId}` : ''}` || null, usageFrequency: usageFrequency || null, usageFrequencyWhy: usageWhy || null, openThoughts: openThoughts || null, contactPermission, contactEmail: contactPermission ? contactEmail : null });
            if (typeof receipt?.id !== 'string' || !receipt.id.trim()) {
                throw new Error(unconfirmedFeedback);
            }
            if (receiptKey) {
                const state = readHistoryState();
                if (state.wordWeftFeedbackDelivery === receiptKey) {
                    updateHistoryState({ wordWeftFeedbackDelivery: undefined,
                        ...(state.wordWeftFeedback?.owner === draftOwner ? { wordWeftFeedback: undefined } : {}) });
                    flushHistoryState();
                }
                updateFeedbackReceipt(receiptKey, 'sent');
            } else setLocalSubmitted(true);
        } catch (failure) {
            // A server or timeout response does not establish whether feedback
            // was stored before its receipt became unavailable.
            const uncertainApiReply = failure instanceof api.ApiError && (failure.status === 408 || failure.status >= 500);
            const unconfirmed = uncertainApiReply || failure instanceof TypeError || failure instanceof SyntaxError ||
                (failure instanceof Error && failure.message === unconfirmedFeedback);
            if (receiptKey) {
                if (!unconfirmed) clearFeedbackDeliveryCheck(receiptKey);
                updateFeedbackReceipt(receiptKey, unconfirmed ? 'unconfirmed' : 'failed');
            } else setLocalDeliveryUnconfirmed(unconfirmed);
            focusError.current = trigger;
            setError(unconfirmed ? unconfirmedFeedback : failure instanceof Error ? failure.message : 'Something went wrong. Please try again.');
        }
        finally { if (!receiptKey) setLocalSubmitting(false); }
    };

    return <div className="wv-support">
        {submitted ? <div className="wv-support-shell wv-feedback-success"><ReturnNavigation /><div className="wv-notice wv-success" role="status"><Check size={30} /><h1 ref={confirmationHeading} tabIndex={-1}>Feedback sent</h1><p>Thanks for helping shape WordWeft. Your feedback helps us decide what to improve next.</p><a href="/" className="wv-button wv-button-primary">Back to WordWeft <ArrowRight size={18} /></a></div></div> : <div className="wv-support-shell">
            <ReturnNavigation />
            <header className="wv-pagehead"><p className="wv-eyebrow">Your experience matters</p><h1 id="feedback-page-heading" tabIndex={-1} className="scroll-mt-24 focus-visible:outline focus-visible:outline-2">Help shape WordWeft.</h1><p className="wv-lead">Tell us what worked, what felt difficult, and what you wish existed. One answer is enough. You can skip the rest.</p><a className="wv-button mt-4" href="#feedback-first-answer" onClick={event => {
                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const answers = document.getElementById('feedback-first-answer');
                if (!answers) return;
                // This is a reading-position jump, not a new feedback draft or receipt.
                event.preventDefault();
                answers.focus({ preventScroll: true });
                answers.scrollIntoView({ block: 'start', behavior: 'instant' });
            }}>Start answering</a></header>
            <div className="wv-feedback-layout">
                <aside className="wv-feedback-aside"><h2>A better place for stories.</h2><p>You’re using an early version of WordWeft. Reader and writer feedback helps us choose what to build next.</p><p>Need help with an account or want to report content?</p><a ref={helpLink} href="/contact" onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const entryId = readHistoryState().wordWeftEntryId;
                    updateHistoryState({ wordWeftFeedbackHelpReturn: event.detail === 0 && document.activeElement === event.currentTarget && entryId ? { entryId, owner: draftOwner } : undefined });
                }} className="wv-button">Help and contact <ArrowRight size={17} /></a><a href="/privacy" target="_blank" rel="noopener" className="wv-feedback-privacy">Read our Privacy Policy (new tab)</a></aside>
                <form className="wv-feedback-form" aria-labelledby="feedback-page-heading" onSubmit={handleSubmit} onChangeCapture={clearRejectedFeedback} aria-busy={isSubmitting}>
                    <fieldset disabled={isSubmitting} className="m-0 min-w-0 border-0 p-0">
                    <h2 id="feedback-first-answer" tabIndex={-1} className="scroll-mt-24 rounded text-base font-semibold focus-visible:outline focus-visible:outline-2">Your answers</h2>
                    <Group number={1} title="What describes you best?"><Options name="userType" clearLabel="Clear reader or writer answer" choices={[["writer", "Mainly a writer"], ["reader", "Mainly a reader"], ["both", "Both"]]} value={userType} onChange={setUserType} /></Group>
                    <Group number={2} title="Overall experience" subtitle="How would you rate your experience so far?"><div className="wv-feedback-rating max-[360px]:!gap-1" role="radiogroup" aria-label="Overall experience rating">{ratingLabels.map((label, index) => <button key={label} ref={element => { ratingButtons.current[index] = element; }} type="button" role="radio" aria-checked={overallRating === index + 1} tabIndex={index === Math.max(0, overallRating - 1) ? 0 : -1} aria-label={`${(index + 1).toLocaleString()}: ${label}`} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${overallRating === index + 1 ? 'is-selected' : ''}`} onKeyDown={event => ratingKeyDown(event, index)} onClick={() => changeOverallRating(index + 1)}>{(index + 1).toLocaleString()}</button>)}</div><div className="wv-feedback-rating-labels"><span>{ratingLabels[0]}</span><span>{ratingLabels[4]}</span></div><p id="feedback-selected-rating" className="ww-feedback-selected-rating m-0 text-center text-xs font-semibold" aria-live="polite">{overallRating > 0 ? `Selected: ${overallRating.toLocaleString()} of ${ratingLabels.length.toLocaleString()}. ${ratingLabels[overallRating - 1]}` : 'No rating selected.'}</p>{overallRating > 0 && <button type="button" className="wv-button mx-auto" onClick={event => {
                        const firstRating = ratingButtons.current[0];
                        if (event.currentTarget === document.activeElement && firstRating) {
                            const keyboard = event.detail === 0;
                            firstRating.focus({ preventScroll: keyboard });
                            if (keyboard) {
                                const bounds = firstRating.getBoundingClientRect();
                                const viewport = window.visualViewport;
                                const top = (viewport?.offsetTop ?? 0) + 96;
                                const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight)
                                    - (window.matchMedia('(max-width: 767px)').matches ? 68 : 12);
                                if (bounds.top < top || bounds.bottom > bottom) firstRating.scrollIntoView({ block: 'center', behavior: 'instant' });
                            }
                        }
                        changeOverallRating(0);
                    }}>Clear rating</button>}</Group>
                    <Group number={3} title="What did you try?" subtitle="Select all that apply."><div className="wv-feedback-options">{features.map(feature => <CheckOption key={feature} label={feature} checked={!!triedFeatures[feature]} onChange={selected => setTriedFeatures(previous => ({ ...previous, [feature]: selected }))} />)}</div><label className="wv-field"><span id="feedback-other-feature-label">Other feature</span> <span className="wv-hint" id="feedback-other-feature-optional">Optional</span><input dir="auto" aria-labelledby="feedback-other-feature-label" aria-describedby="feedback-other-feature-optional" value={otherFeature} onChange={event => setOtherFeature(event.target.value)} placeholder="Anything else you tried" /></label></Group>
                    <Group number={4} title="What felt good?"><label className="wv-field">What you enjoyed<textarea dir="auto" value={whatFeltGood} onChange={event => setWhatFeltGood(event.target.value)} rows={4} placeholder="Anything you enjoyed, even small things." /></label></Group>
                    <Group number={5} title="What was frustrating?"><label className="wv-field">What could work better<textarea dir="auto" value={whatWasFrustrating} onChange={event => setWhatWasFrustrating(event.target.value)} rows={4} placeholder="Confusing steps, missing features, or bugs." /></label></Group>
                    <Group number={6} title="Missing features" subtitle="What do you wish existed? Add as many as you like."><TagInput tags={missingFeatures} onChange={setMissingFeatures} input={featureIdea} setInput={value => { setFeatureIdea(value); setMissingIdea(false); }} missingIdea={missingIdea} /></Group>
                    <Group number={7} title="Performance" subtitle="Did anything feel slow?">{performanceIssue === 'no' && performanceDetails.trim() && <p id="feedback-speed-excluded" className="wv-hint" role="status">Earlier speed details won’t be included with No selected.</p>}<Options name="performance" clearLabel="Clear performance answer" choices={[["no", "No"], ["sometimes", "Sometimes"], ["often", "Often"], ["very_often", "Very often"]]} value={performanceIssue} onChange={setPerformanceIssue} />{!sendsPerformanceDetails && performanceDetails.trim() && <>{performanceIssue !== 'no' && <p id="feedback-speed-kept" className="wv-hint" role="status">Your earlier speed details are still in this draft. Choose Sometimes, Often, or Very often to include them.</p>}<button type="button" className="wv-button" onClick={event => { const group = event.currentTarget.closest('fieldset'); if (event.detail === 0) revealFeedbackChoice(group?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ?? group?.querySelector<HTMLInputElement>('input[type="radio"]')); setPerformanceDetails(''); }}>Remove speed details from draft</button></>}{sendsPerformanceDetails && <label className="wv-field"><span id="feedback-performance-details-label">Where did it happen?</span> <span className="wv-hint" id="feedback-performance-details-optional">Optional</span><input id="feedback-performance-details" dir="auto" aria-labelledby="feedback-performance-details-label" aria-describedby="feedback-performance-details-optional" value={performanceDetails} onChange={event => setPerformanceDetails(event.target.value)} placeholder="A page or action that felt slow" /></label>}</Group>
                    <Group number={8} title="Would you use this regularly?"><Options name="usage" clearLabel="Clear usage answer" choices={[["daily", "Yes, daily"], ["few_times_week", "Few times a week"], ["occasionally", "Occasionally"], ["probably_not", "Probably not yet"]]} value={usageFrequency} onChange={setUsageFrequency} /><label className="wv-field"><span id="feedback-usage-why-label">Why?</span> <span className="wv-hint" id="feedback-usage-why-optional">Optional</span><input dir="auto" aria-labelledby="feedback-usage-why-label" aria-describedby="feedback-usage-why-optional" value={usageWhy} onChange={event => setUsageWhy(event.target.value)} placeholder="What would bring you back?" /></label></Group>
                    <Group number={9} title="Open thoughts" subtitle="If WordWeft could improve one thing, what would it be?"><label className="wv-field">Your thoughts<textarea dir="auto" value={openThoughts} onChange={event => setOpenThoughts(event.target.value)} rows={4} placeholder="Write freely…" /></label></Group>
                    <Group number={10} title="Can we follow up?" subtitle="Only if you’re open to it."><CheckOption inputId="feedback-follow-up-choice" label="Allow us to contact you for clarification" checked={contactPermission} onChange={setContactPermission} />{contactPermission && <label className="wv-field"><span id="feedback-email-label">Email address</span> <span aria-hidden="true">*</span><input id="feedback-follow-up-address" type="email" aria-labelledby="feedback-email-label" autoComplete="email" value={contactEmail} onChange={event => {
                        setContactEmail(event.target.value);
                        if (contactEmailError) setContactEmailError(event.currentTarget.validity.typeMismatch ? contactEmailFormatHelp : '');
                    }} onBlur={event => {
                        if (event.currentTarget.validity.typeMismatch) setContactEmailError(contactEmailFormatHelp);
                    }} onInvalid={event => {
                        event.preventDefault();
                        const field = event.currentTarget;
                        setContactEmailError(field.validity.valueMissing ? 'Enter an email address for follow-up.' : contactEmailFormatHelp);
                        field.focus({ preventScroll: true });
                        revealPlanningFieldFeedback(field, 'feedback-follow-up-error');
                    }} placeholder="you@example.com" aria-invalid={!!contactEmailError || undefined} aria-describedby={contactEmailError ? 'feedback-follow-up-email feedback-follow-up-error' : 'feedback-follow-up-email'} required /><span className="wv-hint" id="feedback-follow-up-email">Required only if you allow follow-up.</span>{contactEmailError && <span id="feedback-follow-up-error" className="wv-error mt-2 block" role="status">{contactEmailError}</span>}</label>}{!contactPermission && <div id="feedback-follow-up-removal"><p ref={contactPrompt} id="feedback-follow-up-off" tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">{contactEmail.trim() ? "Your email stays in this draft but won’t be sent while follow-up is off." : "Follow-up is off."}</p>{contactEmail.trim() && <button type="button" className="wv-button" onClick={event => {
                        const status = contactPrompt.current;
                        if (event.detail === 0 && document.activeElement === event.currentTarget && status) {
                            status.focus({ preventScroll: true });
                            requestAnimationFrame(() => {
                                if (document.activeElement === status) status.scrollIntoView({ block: 'center', behavior: 'instant' });
                            });
                        }
                        setContactEmail("");
                        setContactEmailError("");
                    }}>Remove email from draft</button>}</div>}</Group>
                    <SupportIncidentReference incidentId={incidentId} selected={includeIncident} onChange={setIncludeIncident} />
                    </fieldset>
                    {showMinimumResponse && !hasFeedback && <div><p ref={minimumResponseNotice} tabIndex={-1} className="wv-error focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">Answer at least one question about WordWeft before sending.</p><button type="button" className="wv-button mt-2" onClick={event => {
                        const firstAnswer = event.currentTarget.closest('form')?.querySelector<HTMLInputElement>('input[name="userType"]');
                        firstAnswer?.focus({ preventScroll: true });
                        firstAnswer?.scrollIntoView({ block: 'center' });
                    }}>Go to the first question</button></div>}
                    {(error || receipt === 'failed' || deliveryUnconfirmed) && <p id="feedback-send-error" ref={errorRef} tabIndex={-1} dir="auto" className="wv-error text-start [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">{error || (deliveryUnconfirmed ? unconfirmedFeedback : 'WordWeft did not accept your feedback. Your draft is still here.')}{deliveryUnconfirmed && <span className="mt-1 block">Sending again may duplicate feedback that WordWeft already received.</span>}</p>}
                    {deliveryUnconfirmed && <a href="/contact#help-note" aria-describedby="feedback-send-error" className="wv-button mt-2 min-h-11">Ask support before resending</a>}
                    <div className="wv-feedback-submit"><p id="feedback-send-guidance" role={isSubmitting ? "status" : undefined} className="wv-hint">{isSubmitting ? 'Sending these answers. You can edit them if sending fails.' : !hasFeedback && !showMinimumResponse ? 'Answer at least one question before sending. Your responses are shared with the WordWeft team.' : 'Your responses are shared with the WordWeft team.'}</p><button ref={submitRef} type="submit" aria-describedby={(error || receipt === 'failed' || deliveryUnconfirmed) ? 'feedback-send-error feedback-send-guidance' : 'feedback-send-guidance'} aria-busy={isSubmitting || undefined} onClick={event => {
                        if (isSubmitting) { event.preventDefault(); return; }
                        // Enter in a single-line answer can implicitly click this button,
                        // even while an input method is still selecting a word.
                        const active = document.activeElement;
                        if (event.detail === 0 && active instanceof HTMLInputElement && active.form === event.currentTarget.form
                            && (active.type === 'text' || active.type === 'email')) {
                            event.preventDefault();
                            return;
                        }
                        keyboardSubmit.current = event.detail === 0;
                    }} aria-disabled={isSubmitting || undefined} className="wv-button wv-button-primary aria-disabled:cursor-wait aria-disabled:opacity-55">{isSubmitting ? 'Submitting…' : deliveryUnconfirmed ? 'Resend feedback' : (error || receipt === 'failed') ? 'Retry sending feedback' : 'Send feedback'} {!isSubmitting && <ArrowRight size={18} />}</button></div>
                    <button type="button" className="wv-button" onClick={() => {
                        const heading = document.getElementById('feedback-page-heading');
                        heading?.focus({ preventScroll: true });
                        heading?.scrollIntoView({ block: 'start' });
                    }}>Back to the top of feedback</button>
                </form>
            </div>
        </div>}
        <AdUnit format="horizontal" /><Footer />
    </div>;
};
