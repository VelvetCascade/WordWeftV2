import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { readOptionalTip, writeOptionalTip } from '../utils/optionalStorage';
import { canOfferOptionalPrompt } from '../utils/onboarding';
import '../styles/optional-tips.css';

interface CoachNudge {
    id: string;
    session: number;
    icon: string;
    message: string;
    targetSelector?: string;
    position: 'top-right' | 'bottom-center' | 'right-center' | 'bottom-right';
    delayMs: number;
    durationMs: number;
    requiresFeature?: string;
}

const NUDGES: CoachNudge[] = [
    // Session 1
    {
        id: 'theme-switcher',
        session: 1,
        icon: 'Aa',
        message: 'Choose Paper, Sepia, or Night in Reading preferences.',
        position: 'right-center',
        delayMs: 3000,
        durationMs: 8000,
    },
    {
        id: 'font-size',
        session: 1,
        icon: 'A+',
        message: 'Adjust text size and spacing in reading settings.',
        position: 'right-center',
        delayMs: 12000,
        durationMs: 7000,
    },
    // Session 2
    {
        id: 'paragraph-comment',
        session: 2,
        icon: '+',
        message: 'Use the comment button beside a paragraph. On touch screens, tap the text first to show it.',
        position: 'bottom-center',
        delayMs: 5000,
        durationMs: 8000,
    },
    {
        id: 'chapter-like',
        session: 2,
        icon: '♥',
        message: 'Use the heart at the end to like this chapter.',
        position: 'top-right',
        delayMs: 15000,
        durationMs: 7000,
    },
    // Session 3
    {
        id: 'character-mention',
        session: 3,
        icon: '@',
        message: 'Select a highlighted character name to open their profile.',
        position: 'bottom-center',
        delayMs: 4000,
        durationMs: 8000,
        requiresFeature: 'mentions',
    },
    {
        id: 'spoiler-reveal',
        session: 3,
        icon: '…',
        message: 'Select blurred text when you are ready to reveal it.',
        position: 'bottom-center',
        delayMs: 10000,
        durationMs: 8000,
        requiresFeature: 'spoilers',
    },
];

const STORAGE_KEY = 'ww_reader_coach_session';
const DISMISSED_KEY = 'ww_reader_coach_dismissed';
const COMPLETED_SESSION = Math.max(...NUDGES.map(nudge => nudge.session)) + 1;
const NUDGE_IDS = new Set(NUDGES.map(nudge => nudge.id));

function readSession(): number {
    const stored = readOptionalTip(STORAGE_KEY);
    if (!stored || !/^\d+$/.test(stored)) return 0;
    const session = Number(stored);
    return Number.isFinite(session) ? Math.min(session, COMPLETED_SESSION) : 0;
}

function readDismissed(): Set<string> {
    try {
        const parsed: unknown = JSON.parse(readOptionalTip(DISMISSED_KEY) || '[]');
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((id): id is string => typeof id === 'string' && NUDGE_IDS.has(id)));
    } catch {
        return new Set();
    }
}

export interface ReaderCoachVisit {
    session: number | null;
    presented: Set<string>;
}

interface ReaderDiscoveryCoachProps {
    visit?: ReaderCoachVisit;
    getMentionAvailability?: () => boolean | null;
    hasSpoilers?: boolean;
    hasFullChapterActions?: boolean;
    signedIn?: boolean;
    paused?: boolean;
}

export const ReaderDiscoveryCoach: React.FC<ReaderDiscoveryCoachProps> = ({
    visit,
    getMentionAvailability,
    hasSpoilers = false,
    hasFullChapterActions = true,
    signedIn = false,
    paused = false,
}) => {
    const [activeNudge, setActiveNudge] = useState<CoachNudge | null>(null);
    const standaloneVisit = useRef<ReaderCoachVisit>({ session: null, presented: new Set() });
    const readingVisit = visit ?? standaloneVisit.current;
    const showingTip = useRef<string | null>(null);
    const sessionNudges = useRef<CoachNudge[]>([]);
    const focusedTip = useRef<string | null>(null);
    const focusBeforeTip = useRef<HTMLElement | null>(null);
    const expiredTips = useRef(new Set<string>());
    const pausedRef = useRef(paused);
    useEffect(() => { pausedRef.current = paused; }, [paused]);
    const mentionAvailability = useRef(getMentionAvailability);
    useEffect(() => { mentionAvailability.current = getMentionAvailability; }, [getMentionAvailability]);
    const dismissed = useRef<Set<string>>(new Set());
    const reduceMotion = useReducedMotion();

    useEffect(() => {
        // A new Reader visit advances discovery; loading the next chapter
        // can remount just the coach without starting another visit.
        if (readingVisit.session === null) {
            readingVisit.session = Math.min(readSession() + 1, COMPLETED_SESSION);
            writeOptionalTip(STORAGE_KEY, String(readingVisit.session));
        }
        dismissed.current = readDismissed();

        // Filter nudges for current session.
        sessionNudges.current = NUDGES.filter(n => {
            if (n.session !== readingVisit.session) return false;
            if (dismissed.current.has(n.id) || readingVisit.presented.has(n.id)) return false;
            if (!hasFullChapterActions && (n.id === 'paragraph-comment' || n.id === 'chapter-like')) return false;
            if (n.requiresFeature === 'spoilers' && !hasSpoilers) return false;
            return true;
        });

        if (sessionNudges.current.length === 0) return;

        // Schedule nudges sequentially
        const timers: number[] = [];
        sessionNudges.current.forEach((nudge, index) => {
            let remainingFeatureChecks = 8;
            const showWhenSafe = () => {
                if (expiredTips.current.has(nudge.id) || dismissed.current.has(nudge.id)) return;
                if (nudge.requiresFeature === 'mentions') {
                    const available = mentionAvailability.current?.();
                    if (available === null && remainingFeatureChecks > 0) {
                        // The scoped character guide can arrive after the chapter.
                        remainingFeatureChecks -= 1;
                        timers.push(window.setTimeout(showWhenSafe, 500));
                        return;
                    }
                    if (available !== true) {
                        expiredTips.current.add(nudge.id);
                        return;
                    }
                }
                if (pausedRef.current || !canOfferOptionalPrompt() || focusedTip.current || showingTip.current
                    || sessionNudges.current.slice(0, index).some(earlier => !dismissed.current.has(earlier.id) && !expiredTips.current.has(earlier.id))) {
                    timers.push(window.setTimeout(showWhenSafe, 500));
                    return;
                }
                readingVisit.presented.add(nudge.id);
                showingTip.current = nudge.id;
                setActiveNudge(nudge);
                const hideWhenSafe = () => {
                    if (dismissed.current.has(nudge.id)) return;
                    if (pausedRef.current || document.hidden || focusedTip.current === nudge.id) {
                        timers.push(window.setTimeout(hideWhenSafe, 500));
                        return;
                    }
                    expiredTips.current.add(nudge.id);
                    if (showingTip.current === nudge.id) showingTip.current = null;
                    setActiveNudge(prev => prev?.id === nudge.id ? null : prev);
                };
                timers.push(window.setTimeout(hideWhenSafe, nudge.durationMs));
            };
            timers.push(window.setTimeout(showWhenSafe, nudge.delayMs));
        });

        return () => timers.forEach(t => clearTimeout(t));
    }, []);

    const handleDismiss = (nudgeId: string, isKeyboard: boolean) => {
        focusedTip.current = null;
        if (showingTip.current === nudgeId) showingTip.current = null;
        setActiveNudge(null);
        dismissed.current.add(nudgeId);
        writeOptionalTip(DISMISSED_KEY, JSON.stringify(Array.from(dismissed.current)));
        if (isKeyboard) {
            const target = focusBeforeTip.current?.isConnected ? focusBeforeTip.current : document.querySelector<HTMLElement>('.reader-experience h1');
            target?.focus({ preventScroll: true });
        }
        focusBeforeTip.current = null;
    };

    const nudgeMessage = activeNudge?.id === 'paragraph-comment' && !signedIn
        ? 'Use the comment button beside a paragraph to open its discussion. On touch screens, tap the text first to show it. Sign in to comment.'
        : activeNudge?.id === 'chapter-like' && !signedIn
          ? 'The heart is at the end of the chapter. Sign in to leave a like.'
          : activeNudge?.message;
    return <>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{!paused ? nudgeMessage : null}</div>
        <AnimatePresence>
            {activeNudge && !paused && (
                <motion.div
                    key={activeNudge.id}
                    initial={reduceMotion ? false : { opacity: 0, y: 20, scale: 0.9 }}
                    animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.95 }}
                    transition={reduceMotion ? { duration: 0 } : { type: 'spring', damping: 25, stiffness: 300 }}
                    onKeyDown={event => {
                        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        handleDismiss(activeNudge.id, true);
                    }}
                    onFocus={event => {
                        if (!event.currentTarget.contains(event.relatedTarget)) {
                            focusBeforeTip.current = event.relatedTarget instanceof HTMLElement && event.relatedTarget !== document.body ? event.relatedTarget : null;
                        }
                        focusedTip.current = activeNudge.id;
                    }}
                    onBlur={event => {
                        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                        focusedTip.current = null;
                        if (expiredTips.current.has(activeNudge.id)) setActiveNudge(previous => previous?.id === activeNudge.id ? null : previous);
                    }}
                    className={`reader-coach-nudge reader-coach-${activeNudge.position}`}
                    style={{
                        position: 'fixed',
                        zIndex: 45,
                    }}
                >
                    <div className="reader-coach-nudge-inner">
                        <span className="reader-coach-nudge-icon">{activeNudge.icon}</span>
                        <p className="reader-coach-nudge-text">{nudgeMessage}</p>
                        <button
                            type="button"
                            className="reader-coach-nudge-dismiss !w-auto shrink-0 min-h-11 px-2 text-[0.7rem] font-semibold underline focus-visible:outline focus-visible:outline-2"
                            onClick={event => handleDismiss(activeNudge.id, event.detail === 0)}
                            aria-label="Dismiss tip"
                        >
                            Dismiss
                        </button>
                    </div>

                    {sessionNudges.current.length > 1 && <p className="px-3 pt-1 text-xs">Tip {(sessionNudges.current.findIndex(n => n.id === activeNudge.id) + 1).toLocaleString()} of {sessionNudges.current.length.toLocaleString()}</p>}
                    {/* Progress dots */}
                    <div className="reader-coach-progress" aria-hidden="true">
                        {sessionNudges.current.map(n => (
                            <span
                                key={n.id}
                                className={`reader-coach-dot ${n.id === activeNudge.id ? 'reader-coach-dot-active' : ''}`}
                            />
                        ))}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    </>;
};
