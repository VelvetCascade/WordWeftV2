import '../styles/account-v2.css';
import { BookOpen, Feather, Library, Palette, EyeOff, Users, Drama, Map, Check, CheckCircle, Sparkles, ArrowRight, ArrowLeft } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from 'framer-motion';
import { firstRoleStep, onboardingSteps } from '../utils/onboarding';
import { readOptionalValue, writeOptionalValue } from '../utils/optionalStorage';

interface WelcomeJourneyProps {
    userName: string;
    completionKey?: string;
    onComplete: (role: 'reader' | 'writer' | 'both' | undefined, keyboard: boolean) => void;
}

const STORAGE_KEY = 'ww_welcomeJourneyCompleted';

// ─── Step 1: Welcome Screen ────────────────────────────────────
const WelcomeScreen: React.FC<{ userName: string; skipTransition: boolean }> = ({ userName, skipTransition }) => (
    <motion.div
        className="wj-screen wj-screen-welcome"
        initial={skipTransition ? false : { opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={skipTransition ? undefined : { opacity: 0, x: -60 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
    >
        <div className="wj-welcome-glow" />
        <motion.div
            initial={skipTransition ? false : { y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.3, duration: 0.6 }}
            className="wj-welcome-content"
        >
            <div className="wj-welcome-logo">
                <BookOpen size={36} strokeWidth={1.5} />
            </div>
            <h1 data-wj-step-heading="0" tabIndex={-1} className="wj-welcome-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                Welcome to <span className="wj-welcome-brand">WordWeft</span>
            </h1>
            <p className="wj-welcome-name">
                Hi, <strong><bdi dir="auto">{userName}</bdi></strong>! Make yourself at home.
            </p>
            <p className="wj-welcome-sub">
                Keep your stories, characters, and reading together. A quick tour will help you find your way.
            </p>
        </motion.div>
    </motion.div>
);

// ─── Step 2: Role Selection ────────────────────────────────────
const RoleSelection: React.FC<{ skipTransition: boolean; selectedRole?: 'reader' | 'writer' | 'both'; onSelect: (role: 'reader' | 'writer' | 'both', event: React.MouseEvent<HTMLButtonElement>) => void }> = ({ onSelect, selectedRole, skipTransition }) => (
    <motion.div
        className="wj-screen wj-screen-role"
        initial={skipTransition ? false : { opacity: 0, x: 60 }}
        animate={{ opacity: 1, x: 0 }}
        exit={skipTransition ? undefined : { opacity: 0, x: -60 }}
        transition={{ duration: 0.5 }}
    >
        <h2 data-wj-step-heading="1" tabIndex={-1} className="wj-role-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">What brings you here?</h2>
        <p className="wj-role-sub">Pick what you’d like to see in the tour. Your account can always read and write.</p>
        {selectedRole && <p className="wj-role-sub" role="status">Current tour: {selectedRole === 'both' ? 'Reader and Writer' : selectedRole === 'reader' ? 'Reader' : 'Writer'}</p>}
        <div className="wj-role-cards">
            <motion.button
                className="wj-role-card"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={event => onSelect('reader', event)}
            >
                <div className="wj-role-card-icon"><BookOpen size={28} strokeWidth={1.5} /></div>
                <h3>I'm a Reader</h3>
                <p>Discover immersive stories with mood atmospheres, character profiles, and more.</p>
                <span className="wj-role-card-cta">Explore Reading →</span>
            </motion.button>

            <motion.button
                className="wj-role-card"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={event => onSelect('writer', event)}
            >
                <div className="wj-role-card-icon"><Feather size={28} strokeWidth={1.5} /></div>
                <h3>I'm a Writer</h3>
                <p>Powerful tools: @mentions, mood engine, world building, spoilers & more.</p>
                <span className="wj-role-card-cta">See writing tools →</span>
            </motion.button>

            <motion.button
                className="wj-role-card wj-role-card-both"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={event => onSelect('both', event)}
            >
                <div className="wj-role-card-icon"><Library size={28} strokeWidth={1.5} /></div>
                <h3>Both!</h3>
                <p>I read and write — show me everything!</p>
                <span className="wj-role-card-cta">Show Me All →</span>
            </motion.button>
        </div>
    </motion.div>
);

// ─── Step 3: Writer Features ───────────────────────────────────
type ExampleSelectionProps = {
    skipTransition: boolean;
    activeFeature: number;
    setActiveFeature: (value: number) => void;
};

const WriterFeatures: React.FC<ExampleSelectionProps> = ({ skipTransition, activeFeature, setActiveFeature }) => {
    const features = [
        {
            icon: <Users size={22} strokeWidth={1.5} />,
            title: '@Character Mentions',
            desc: 'Type @ in the editor to mention characters. They become clickable links with preview cards that show bios and portraits.',
            demo: 'writer-mentions',
        },
        {
            icon: <Drama size={22} strokeWidth={1.5} />,
            title: 'Mood Atmospheres',
            desc: 'Tag sections with moods — romantic, tense, eerie — and readers experience immersive color shifts matching the narrative emotion.',
            demo: 'writer-moods',
        },
        {
            icon: <Map size={22} strokeWidth={1.5} />,
            title: 'World Building Sidebar',
            desc: 'Access your characters, scenes, and lore notes in a slide-out sidebar without leaving the editor.',
            demo: 'writer-worldbuilding',
        },
    ];

    // Keep the demonstration stable until the user chooses another.

    return (
        <motion.div
            className="wj-screen wj-screen-features"
            initial={skipTransition ? false : { opacity: 0, x: 60 }}
            animate={{ opacity: 1, x: 0 }}
            exit={skipTransition ? undefined : { opacity: 0, x: -60 }}
            transition={{ duration: 0.5 }}
        >
            <span className="wj-features-badge">Writer Tools</span>
            <h2 data-wj-step-heading="2" tabIndex={-1} className="wj-features-title focus:outline focus:outline-2 focus:outline-offset-4">A place for your writing</h2>

            <div className="wj-features-showcase">
                <div className="wj-features-tabs">
                    {features.map((f, i) => (
                        <button
                            key={i}
                            type="button" aria-pressed={i === activeFeature}
                            className={`wj-features-tab ${i === activeFeature ? 'wj-features-tab-active' : ''}`}
                            onClick={() => setActiveFeature(i)}
                        >
                            <span className="wj-features-tab-icon">{f.icon}</span>
                            <span className="wj-features-tab-title">{f.title}</span>{i === activeFeature && <Check size={13} aria-hidden="true" />}
                        </button>
                    ))}
                </div>

                <p role="status" className="text-xs font-medium">Showing example: {features[activeFeature].title}</p>
                <AnimatePresence mode="wait">
                    <motion.div
                        key={activeFeature}
                        initial={skipTransition ? false : { opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={skipTransition ? undefined : { opacity: 0, y: -10 }}
                        transition={{ duration: 0.35 }}
                        className="wj-features-demo"
                    >
                        <div className={`wj-demo-card wj-demo-${features[activeFeature].demo}`}>
                            {features[activeFeature].demo === 'writer-mentions' && <WriterMentionDemo />}
                            {features[activeFeature].demo === 'writer-moods' && <WriterMoodDemo />}
                            {features[activeFeature].demo === 'writer-worldbuilding' && <WriterWorldDemo />}
                        </div>
                        <p className="wj-features-desc">{features[activeFeature].desc}</p>
                    </motion.div>
                </AnimatePresence>
            </div>
        </motion.div>
    );
};

// ─── Step 4: Reader Features ───────────────────────────────────
const ReaderFeatures: React.FC<ExampleSelectionProps & { previewTheme: number; setPreviewTheme: (value: number) => void }> =
    ({ skipTransition, activeFeature, setActiveFeature, previewTheme, setPreviewTheme }) => {
    const features = [
        {
            icon: <Palette size={22} strokeWidth={1.5} />,
            title: 'Reading Themes',
            desc: 'Choose Paper, Sepia, or Night in Reading preferences. You can also adjust the text size.',
            demo: 'reader-themes',
        },
        {
            icon: <EyeOff size={22} strokeWidth={1.5} />,
            title: 'Spoiler Reveals',
            desc: 'Authors can blur plot-sensitive text. Click to reveal spoilers with a satisfying animation — no accidental reveals!',
            demo: 'reader-spoilers',
        },
        {
            icon: <Users size={22} strokeWidth={1.5} />,
            title: 'Character Profiles',
            desc: 'Tap highlighted character names to see their portrait, role, and bio in a beautiful preview card.',
            demo: 'reader-characters',
        },
    ];

    // Keep the demonstration stable until the user chooses another.

    return (
        <motion.div
            className="wj-screen wj-screen-features"
            initial={skipTransition ? false : { opacity: 0, x: 60 }}
            animate={{ opacity: 1, x: 0 }}
            exit={skipTransition ? undefined : { opacity: 0, x: -60 }}
            transition={{ duration: 0.5 }}
        >
            <span className="wj-features-badge wj-features-badge-reader">Reader Experience</span>
            <h2 data-wj-step-heading="3" tabIndex={-1} className="wj-features-title focus:outline focus:outline-2 focus:outline-offset-4">Make the story your own</h2>

            <div className="wj-features-showcase">
                <div className="wj-features-tabs">
                    {features.map((f, i) => (
                        <button
                            key={i}
                            type="button" aria-pressed={i === activeFeature}
                            className={`wj-features-tab ${i === activeFeature ? 'wj-features-tab-active' : ''}`}
                            onClick={() => setActiveFeature(i)}
                        >
                            <span className="wj-features-tab-icon">{f.icon}</span>
                            <span className="wj-features-tab-title">{f.title}</span>{i === activeFeature && <Check size={13} aria-hidden="true" />}
                        </button>
                    ))}
                </div>

                <p role="status" className="text-xs font-medium">Showing example: {features[activeFeature].title}</p>
                <AnimatePresence mode="wait">
                    <motion.div
                        key={activeFeature}
                        initial={skipTransition ? false : { opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={skipTransition ? undefined : { opacity: 0, y: -10 }}
                        transition={{ duration: 0.35 }}
                        className="wj-features-demo"
                    >
                        <div className={`wj-demo-card wj-demo-${features[activeFeature].demo}`}>
                            {features[activeFeature].demo === 'reader-themes' && <ReaderThemeDemo active={previewTheme} onSelect={setPreviewTheme} />}
                            {features[activeFeature].demo === 'reader-spoilers' && <ReaderSpoilerDemo />}
                            {features[activeFeature].demo === 'reader-characters' && <ReaderCharacterDemo />}
                        </div>
                        <p className="wj-features-desc">{features[activeFeature].desc}</p>
                    </motion.div>
                </AnimatePresence>
            </div>
        </motion.div>
    );
};

// ─── Step 5: Ready Screen ──────────────────────────────────────
const ReadyScreen: React.FC<{ role: string; skipTransition: boolean }> = ({ role, skipTransition }) => (
    <motion.div
        className="wj-screen wj-screen-ready"
        initial={skipTransition ? false : { opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={skipTransition ? undefined : { opacity: 0 }}
        transition={{ duration: 0.6 }}
    >
        <div className="wj-ready-glow" />
        <motion.div
            initial={skipTransition ? false : { y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.3 }}
            className="wj-ready-content"
        >
            <div className="wj-ready-icon"><CheckCircle size={48} strokeWidth={1.5} /></div>
            <h2 data-wj-step-heading="4" tabIndex={-1} className="wj-ready-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">You're Ready!</h2>
            <p className="wj-ready-sub">
                {role === 'reader'
                    ? 'Find a story to settle into and make the reader your own.'
                    : role === 'writer'
                    ? 'Your writing space is ready for its first story.'
                    : 'Read, write, and explore everything WordWeft has to offer.'}
            </p>
            <p className="wj-ready-hint">
                Explore at your own pace. You can switch between reading and writing any time.
            </p>
        </motion.div>
    </motion.div>
);

// ─── Mini Demo Components ──────────────────────────────────────
const WriterMentionDemo: React.FC = () => {
    const reducedMotion = useReducedMotion();
    const [typed, setTyped] = useState('');
    const [showSuggestion, setShowSuggestion] = useState(false);

    useEffect(() => {
        const target = '@Elar';
        if (reducedMotion) { setTyped(target); setShowSuggestion(true); return; }
        let i = 0;
        const timer = setInterval(() => {
            if (i <= target.length) {
                setTyped(target.slice(0, i));
                if (i === target.length) setShowSuggestion(true);
                i++;
            } else { clearInterval(timer); }
        }, 180);
        return () => clearInterval(timer);
    }, [reducedMotion]);

    return (
        <div className="wj-mini-demo wj-mini-mention">
            <div className="wj-mini-editor">
                <p>The hero spoke quietly. "My name is <span className="wj-mention-text">{typed}<span className="wj-cursor">|</span></span>"</p>
            </div>
            <AnimatePresence>
                {showSuggestion && (
                    <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="wj-mention-popup"
                    >
                        <div className="wj-mention-item">
                            <div className="wj-mention-avatar" />
                            <div><strong>Elara Nightshade</strong><br /><small>Protagonist</small></div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

const WriterMoodDemo: React.FC = () => {
    const moods = [
        { name: 'Romantic', bg: 'linear-gradient(135deg, #C44D73, #8D6E63)', emoji: '🌹' },
        { name: 'Tense', bg: 'linear-gradient(135deg, #B71C1C, #5D4037)', emoji: '⚡' },
        { name: 'Serene', bg: 'linear-gradient(135deg, #A1887F, #5D4037)', emoji: '🍃' },
    ];
    const [active, setActive] = useState(0);

    return (
        <div className="wj-mini-demo wj-mini-mood">
            <div className="wj-mood-preview" style={{ background: moods[active].bg }}>
                <span className="wj-mood-emoji">{moods[active].emoji}</span>
                <span className="wj-mood-name">{moods[active].name}</span>
                <p className="wj-mood-text">The golden light filtered through ancient windows...</p>
            </div>
            <div className="wj-mood-pills" role="group" aria-label="Preview mood">
                {moods.map((m, i) => (
                    <button
                        key={m.name}
                        type="button"
                        aria-pressed={i === active}
                        className={`wj-mood-pill ${i === active ? 'wj-mood-pill-active' : ''}`}
                        onClick={() => setActive(i)}
                    >
                        <span aria-hidden="true">{m.emoji}</span> {m.name}
                        <span aria-hidden="true" className="ms-1 inline-flex h-3 w-3 items-center align-middle">{i === active && <Check size={12} />}</span>
                    </button>
                ))}
            </div>
        </div>
    );
};

const WriterWorldDemo: React.FC = () => (
    <div className="wj-mini-demo wj-mini-world">
        <div className="wj-world-sidebar-demo">
            <div className="wj-world-header-demo">📚 World Building</div>
            {['Characters', 'Scenes', 'Notes'].map(tab => (
                <div key={tab} className="wj-world-tab-demo">{tab}</div>
            ))}
            <div className="wj-world-items">
                {['Elara Nightshade', 'Kael Ironfist', 'The Crimson Library'].map(item => (
                    <div key={item} className="wj-world-item-demo">
                        <div className="wj-world-item-avatar">{item[0]}</div>
                        <span>{item}</span>
                    </div>
                ))}
            </div>
        </div>
    </div>
);

const ReaderThemeDemo: React.FC<{ active: number; onSelect: (index: number) => void }> = ({ active, onSelect }) => {
    const themes = [
        { name: 'Paper', bg: '#FBF9F6', text: '#3E2723' },
        { name: 'Sepia', bg: '#FBF0D9', text: '#5B4636' },
        { name: 'Night', bg: '#261F1D', text: '#BCAAA4' },
    ];

    return (
        <div className="wj-mini-demo wj-mini-theme">
            <div className="wj-theme-preview" style={{ background: themes[active].bg, color: themes[active].text }}>
                <h4 style={{ color: themes[active].text }}>Chapter 7: The Revelation</h4>
                <p>The morning sun cast golden rays across the library floor...</p>
            </div>
            <div className="wj-theme-buttons">
                {themes.map((t, i) => (
                    <button
                        key={t.name}
                        type="button"
                        className={`wj-theme-btn inline-flex items-center justify-center gap-1 !px-2.5 ${i === active ? 'wj-theme-btn-active' : ''}`}
                        aria-pressed={i === active}
                        style={{ background: t.bg, color: t.text }}
                        onClick={() => onSelect(i)}
                    >
                        <Check size={12} aria-hidden="true" className={i === active ? 'shrink-0' : 'invisible shrink-0'} />
                        {t.name}
                    </button>
                ))}
            </div>
        </div>
    );
};

const ReaderSpoilerDemo: React.FC = () => {
    const [revealed, setRevealed] = useState(false);
    const revealStatus = React.useId();
    const spoiler = "He was the villain all along";
    return (
        <div className="wj-mini-demo wj-mini-spoiler">
            <p className="wj-spoiler-text">
                The hero finally confessed: "
                <button
                    type="button"
                    className={`wj-spoiler-word min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${revealed ? 'wj-spoiler-revealed' : ''}`}
                    aria-expanded={revealed}
                    aria-controls={revealStatus}
                    aria-label={revealed ? 'Hide example spoiler' : 'Reveal example spoiler'}
                    onKeyDown={event => {
                        if (!revealed || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
                            || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setRevealed(false);
                    }}
                    onClick={() => setRevealed(value => !value)}
                >
                    <span aria-hidden="true">{spoiler}</span>
                </button>
                <span id={revealStatus} aria-live="polite" className="sr-only">{revealed ? spoiler : ''}</span>
                ," she whispered.
            </p>
            <small className="wj-spoiler-hint">
                {revealed ? '✓ Revealed. Activate again to hide.' : '← Select the blurred text to reveal it.'}
            </small>
        </div>
    );
};

const ReaderCharacterDemo: React.FC = () => {
    const [characterOpen, setCharacterOpen] = useState(false);
    const [characterHovered, setCharacterHovered] = useState(false);
    const characterNote = React.useId();
    const characterButton = useRef<HTMLButtonElement>(null);
    const noteText = useRef<HTMLParagraphElement>(null);
    const keyboardPreview = useRef(false);
    const ignoreHoverUntilMove = useRef(false);
    const showCard = characterOpen || characterHovered;
    useLayoutEffect(() => {
        if (!characterOpen || !keyboardPreview.current) return;
        keyboardPreview.current = false;
        const note = noteText.current;
        if (document.activeElement !== characterButton.current) return;
        note?.focus({ preventScroll: true });
        const content = note?.closest('.wj-content');
        if (note && content) {
            const offset = note.getBoundingClientRect().top - content.getBoundingClientRect().top - 8;
            content.scrollBy({ top: offset, behavior: 'instant' });
        } else {
            note?.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }, [characterOpen]);
    return (
        <div className="wj-mini-demo wj-mini-character" onPointerLeave={() => setCharacterHovered(false)} onKeyDown={event => {
            if (!showCard || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            event.stopPropagation();
            ignoreHoverUntilMove.current = true;
            setCharacterHovered(false);
            setCharacterOpen(false);
            characterButton.current?.focus({ preventScroll: true });
            characterButton.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }}>
            <p className="wj-char-text">
                "You can't be serious," said{' '}
                <button
                    type="button"
                    ref={characterButton}
                    className="wj-char-mention focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    aria-expanded={showCard}
                    aria-controls={characterNote}
                    onPointerEnter={event => { if (event.pointerType === 'mouse' && !ignoreHoverUntilMove.current) setCharacterHovered(true); }}
                    onPointerMove={event => {
                        if (event.pointerType === 'mouse' && ignoreHoverUntilMove.current) {
                            ignoreHoverUntilMove.current = false;
                            setCharacterHovered(true);
                        }
                    }}
                    onClick={event => {
                        keyboardPreview.current = event.detail === 0 && !characterOpen;
                        setCharacterHovered(false);
                        setCharacterOpen(value => !value);
                    }}
                >
                    @Elara Nightshade
                </button>
                , drawing her blade.
            </p>
            <div id={characterNote} aria-hidden={!showCard || undefined} hidden={!showCard && ignoreHoverUntilMove.current}>
                <AnimatePresence>
                {showCard && (
                    <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        className="wj-char-card"
                    >
                        <div className="wj-char-card-avatar">EN</div>
                        <div>
                            <strong>Elara Nightshade</strong>
                            <span className="wj-char-card-role">Protagonist</span>
                            <p ref={noteText} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">A scholar turned warrior, haunted by prophecy.</p>
                        </div>
                    </motion.div>
                )}
                </AnimatePresence>
            </div>
            <small className="wj-char-hint">Select the character name to open or close the note.</small>
        </div>
    );
};

// ─── Main Journey Component ────────────────────────────────────
export const WelcomeJourney: React.FC<WelcomeJourneyProps> = ({ userName, completionKey = STORAGE_KEY, onComplete }) => {
    const [step, setStep] = useState(0);
    // MotionConfig suppresses movement for this preference, but explicit fades
    // still delay replacing the old screen unless they are skipped too.
    const [skipTransition, setSkipTransition] = useState(() =>
        typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    useEffect(() => {
        const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
        const sync = () => setSkipTransition(preference.matches);
        preference.addEventListener('change', sync);
        sync();
        return () => preference.removeEventListener('change', sync);
    }, []);
    const [role, setRole] = useState<'reader' | 'writer' | 'both'>('both');
    // Keep only sample choices when a tour step unmounts, not revealed spoilers.
    const [writerExample, setWriterExample] = useState(0);
    const [readerExample, setReaderExample] = useState(0);
    const [readerThemePreview, setReaderThemePreview] = useState(0);
    const [isVisible, setIsVisible] = useState(true);
    const journeyContent = useRef<HTMLDivElement>(null);
    const [staticScreenScrolls, setStaticScreenScrolls] = useState(false);
    const stepFocus = useRef<{ step: number; trigger: HTMLButtonElement } | null>(null);

    useEffect(() => {
        if (readOptionalValue(completionKey)) {
            setIsVisible(false);
        }
    }, [completionKey]);


    const [roleWasChosen, setRoleWasChosen] = useState(false);
    const handleRoleSelect = (selectedRole: 'reader' | 'writer' | 'both', event: React.MouseEvent<HTMLButtonElement>) => {
        const targetStep = firstRoleStep(selectedRole);
        stepFocus.current = event.detail === 0 ? { step: targetStep, trigger: event.currentTarget } : null;
        setRoleWasChosen(true);
        setRole(selectedRole);
        setStep(targetStep);
    };

    const handleComplete = (keyboard: boolean) => {
        writeOptionalValue(completionKey, 'true');
        setIsVisible(false);
        onComplete(roleWasChosen ? role : undefined, keyboard);
    };

    const dialogRef = useDialog(isVisible, () => handleComplete(true));
    useLayoutEffect(() => {
        if (journeyContent.current) journeyContent.current.scrollTop = 0;
    }, [step]);
    useLayoutEffect(() => {
        const pane = journeyContent.current;
        if (!isVisible || !pane || (step !== 0 && step !== 4)) {
            setStaticScreenScrolls(false);
            return;
        }
        // The welcome and ready screens have no controls inside their text.
        // Add a keyboard scroll stop only when that text is clipped.
        const measure = () => setStaticScreenScrolls(pane.scrollHeight > pane.clientHeight + 1);
        const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        const watchScreen = () => {
            size?.disconnect();
            size?.observe(pane);
            if (pane.firstElementChild) size?.observe(pane.firstElementChild);
            measure();
        };
        const screen = new MutationObserver(watchScreen);
        screen.observe(pane, { childList: true });
        window.visualViewport?.addEventListener('resize', measure);
        window.addEventListener('resize', measure);
        watchScreen();
        return () => {
            size?.disconnect();
            screen.disconnect();
            window.visualViewport?.removeEventListener('resize', measure);
            window.removeEventListener('resize', measure);
        };
    }, [step, isVisible]);
    useEffect(() => {
        const content = journeyContent.current;
        const pending = stepFocus.current;
        if (!isVisible || !content || !pending || pending.step !== step) return;
        const focusNewHeading = () => {
            if (stepFocus.current !== pending) return;
            const heading = content.querySelector<HTMLElement>(`[data-wj-step-heading="${step}"]`);
            if (!heading) return;
            stepFocus.current = null;
            const active = document.activeElement;
            if (active === pending.trigger || active === document.body || active === dialogRef.current) heading.focus();
        };
        // The previous screen animates out before the next heading enters the DOM.
        const observer = new MutationObserver(focusNewHeading);
        observer.observe(content, { childList: true, subtree: true });
        focusNewHeading();
        return () => observer.disconnect();
    }, [dialogRef, isVisible, step]);
    if (!isVisible) return null;

    // Determine total steps based on role
    const stepSequence = onboardingSteps(role);
    const currentStepInSequence = stepSequence.indexOf(step);
    const isLast = currentStepInSequence === stepSequence.length - 1;
    const isFirst = currentStepInSequence === 0;

    const moveStep = (targetStep: number, event: React.MouseEvent<HTMLButtonElement>) => {
        stepFocus.current = event.detail === 0 ? { step: targetStep, trigger: event.currentTarget } : null;
        setStep(targetStep);
    };

    const goNext = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (isLast) {
            stepFocus.current = null;
            handleComplete(event.detail === 0);
        } else {
            moveStep(stepSequence[currentStepInSequence + 1], event);
        }
    };

    const goBack = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!isFirst) moveStep(stepSequence[currentStepInSequence - 1], event);
    };

    return (
        <MotionConfig reducedMotion="user"><div className="account-v2-welcome wj-overlay">
            <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Welcome to WordWeft" className="wj-container">
                {/* Content */}
                <div ref={journeyContent}
                    className="wj-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px]"
                    role={staticScreenScrolls ? 'region' : undefined}
                    aria-label={staticScreenScrolls ? 'Welcome tour content' : undefined}
                    tabIndex={staticScreenScrolls ? 0 : undefined}>
                    <AnimatePresence mode="wait">
                        {step === 0 && <WelcomeScreen key="welcome" skipTransition={skipTransition} userName={userName} />}
                        {step === 1 && <RoleSelection key="role" skipTransition={skipTransition} selectedRole={roleWasChosen ? role : undefined} onSelect={handleRoleSelect} />}
                        {step === 2 && <WriterFeatures key="writer" skipTransition={skipTransition} activeFeature={writerExample} setActiveFeature={setWriterExample} />}
                        {step === 3 && <ReaderFeatures key="reader" skipTransition={skipTransition} activeFeature={readerExample} setActiveFeature={setReaderExample} previewTheme={readerThemePreview} setPreviewTheme={setReaderThemePreview} />}
                        {step === 4 && <ReadyScreen key="ready" skipTransition={skipTransition} role={role} />}
                    </AnimatePresence>
                </div>

                {/* Navigation */}
                <div className="wj-nav">
                    <div className="wj-nav-progress flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs font-medium" style={{ color: 'var(--account-ink)' }}>
                        <span aria-live="polite" aria-atomic="true">Step {(currentStepInSequence + 1).toLocaleString()}{step >= 2 ? ` of ${stepSequence.length.toLocaleString()}` : ''}</span>
                        <div className="wj-nav-dots" aria-hidden="true">
                            {stepSequence.map((s, i) => (
                                <span
                                    key={s}
                                    className={`wj-nav-dot ${i === currentStepInSequence ? 'wj-nav-dot-active' : ''} ${i < currentStepInSequence ? 'wj-nav-dot-done' : ''}`}
                                />
                            ))}
                        </div>
                    </div>
                    <div className="wj-nav-buttons">
                        <button type="button" className="wj-nav-skip min-h-11" onClick={event => handleComplete(event.detail === 0)}>
                            Skip tour
                        </button>
                        <div className="wj-nav-arrows">
                            {!isFirst && (
                                <button className="wj-nav-back" onClick={goBack}>
                                    <ArrowLeft size={16} /> Back
                                </button>
                            )}
                            {step !== 1 && (
                                <button className="wj-nav-next" onClick={goNext}>
                                    {isLast ? 'Start exploring' : step === 2 && role === 'both' ? 'Next: Reader examples' : 'Next'} <ArrowRight size={16} />
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div></MotionConfig>
    );
};
