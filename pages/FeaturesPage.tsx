import { meetsMinimumSearchLength } from '../utils/discoveryFilters';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronDown, Pause, PenLine, Play, Search, UserRound } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ResilientImage } from '../components/ResilientImage';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { WritingDemoModal } from '../components/WritingDemoModal';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import '../styles/support-v2.css';

const atmospheres = [
    { id: 'romantic', name: 'Tender', title: 'The silence leaned closer.', excerpt: 'Rain silvered the window. When Mira reached for the cup, her hand found his instead—and neither of them moved away.' },
    { id: 'tense', name: 'Tense', title: 'The lock turned downstairs.', excerpt: 'One click. Then another. Elara held her breath as the hallway light narrowed beneath the door.' },
    { id: 'melancholy', name: 'Wistful', title: 'Summer had kept his handwriting.', excerpt: 'The paper smelled faintly of cedar. Outside, the last train crossed the valley without slowing for her town.' },
    { id: 'triumphant', name: 'Radiant', title: 'At dawn, the gates opened.', excerpt: 'A thousand banners lifted with the wind. For the first time, the road ahead belonged entirely to them.' },
    { id: 'eerie', name: 'Uncanny', title: 'The portrait blinked second.', excerpt: 'No floorboard creaked. No curtain stirred. Still, the room had quietly rearranged itself around her.' },
    { id: 'serene', name: 'Still', title: 'Morning arrived without hurry.', excerpt: 'Mist rested on the reeds while the river carried small circles of light toward the sea.' },
] as const;

const MoodDemo = () => {
    const demoArea = useRef<HTMLDivElement>(null);
    const motionControl = useRef<HTMLButtonElement>(null);
    const reducedMotionNotice = useRef<HTMLSpanElement>(null);
    const restoreMotionFocus = useRef(false);
    const [active, setActive] = useState(() => {
        const saved = readHistoryState().wordWeftFeaturesAtmosphere;
        return Math.max(0, atmospheres.findIndex(mood => mood.id === saved));
    });
    const [playing, setPlaying] = useState(false);
    const [reducedMotion, setReducedMotion] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const preset = atmospheres[active];
    const chooseAtmosphere = (index: number) => {
        setActive(index);
        setPlaying(false);
        if (window.location.pathname === '/features') {
            updateHistoryState({ wordWeftFeaturesAtmosphere: atmospheres[index].id });
        }
    };
    useEffect(() => {
        const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
        const update = () => {
            restoreMotionFocus.current = (preference.matches ? motionControl.current : reducedMotionNotice.current) === document.activeElement;
            setReducedMotion(preference.matches);
            if (preference.matches) setPlaying(false);
        };
        preference.addEventListener('change', update);
        return () => preference.removeEventListener('change', update);
    }, []);
    useLayoutEffect(() => {
        if (!restoreMotionFocus.current) return;
        restoreMotionFocus.current = false;
        if (document.activeElement !== document.body) return;
        (reducedMotion ? reducedMotionNotice.current : motionControl.current)?.focus({ preventScroll: true });
    }, [reducedMotion]);
    useEffect(() => {
        if (!playing || reducedMotion) return;
        const pauseIfHidden = () => { if (document.hidden) setPlaying(false); };
        document.addEventListener('visibilitychange', pauseIfHidden);
        pauseIfHidden();
        const demo = demoArea.current;
        let observer: IntersectionObserver | undefined;
        const observeVisibleDemo = () => {
            observer?.disconnect();
            if (!demo || typeof IntersectionObserver === 'undefined') return;
            const topBar = document.querySelector('.v2-nav-wrap');
            const bottomBar = document.querySelector('.v2-bottom-nav');
            const top = topBar?.getClientRects().length ? Math.max(0, Math.ceil(topBar.getBoundingClientRect().bottom)) : 0;
            const bottom = bottomBar?.getClientRects().length
                ? Math.max(0, Math.ceil(document.documentElement.clientHeight - bottomBar.getBoundingClientRect().top)) : 0;
            observer = new IntersectionObserver(entries => {
                if (entries.some(entry => !entry.isIntersecting || entry.intersectionRect.height <= 0)) setPlaying(false);
            }, { rootMargin: `-${top}px 0px -${bottom}px 0px` });
            observer.observe(demo);
        };
        observeVisibleDemo();
        window.addEventListener('resize', observeVisibleDemo);
        const timer = window.setInterval(() => setActive(value => (value + 1) % atmospheres.length), 5200);
        return () => {
            document.removeEventListener('visibilitychange', pauseIfHidden);
            observer?.disconnect();
            window.removeEventListener('resize', observeVisibleDemo);
            window.clearInterval(timer);
        };
    }, [playing, reducedMotion]);
    return <div ref={demoArea} className="wv-feature-demo wv-atmosphere-demo" data-atmosphere={preset.id}>
        <div className="wv-demo-topline"><span>Reading demonstration</span>{reducedMotion ? <span ref={reducedMotionNotice} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">Autoplay off for reduced motion</span> : <button ref={motionControl} type="button" className="wv-demo-control" aria-pressed={playing} onClick={() => setPlaying(value => !value)}>{playing ? <Pause size={15} /> : <Play size={15} />}{playing ? 'Pause' : 'Play'}</button>}</div>
        <article className="wv-demo-prose"><h3>{preset.title}</h3><p>{preset.excerpt}</p></article>
        <p className="wv-demo-hint" role="status" aria-live={playing ? "off" : "polite"} aria-atomic="true">Atmosphere: {preset.name}</p>
        <div className="wv-demo-choices" role="group" aria-label="Choose an atmosphere">{atmospheres.map((mood, index) => <button type="button" key={mood.id} aria-pressed={index === active} onClick={() => chooseAtmosphere(index)}>{mood.name}</button>)}</div>
    </div>;
};

const SpoilerDemo = () => {
    const [revealed, setRevealed] = useState(false);
    const spoiler = 'He was the villain all along.';
    const spoilerText = useRef<HTMLSpanElement>(null);
    const spoilerButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const button = spoilerButton.current;
        if (!button || (revealed ? !spoilerText.current : document.activeElement !== button)) return;
        const control = button.getBoundingClientRect();
        // Hiding the revealed lines can move the still-focused control behind the header.
        const text = revealed ? spoilerText.current?.getBoundingClientRect() ?? control : control;
        const viewportTop = window.visualViewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
        const header = document.querySelector('.v2-nav-wrap');
        const dock = document.querySelector('.v2-bottom-nav');
        const usableTop = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop);
        const usableBottom = dock?.getClientRects().length ? Math.min(viewportBottom, dock.getBoundingClientRect().top) : viewportBottom;
        let top = Math.min(text.top, control.top);
        let bottom = Math.max(text.bottom, control.bottom);
        if (bottom - top > usableBottom - usableTop && control.height <= usableBottom - usableTop) {
            top = control.top;
            bottom = control.bottom;
        }
        const room = usableBottom - usableTop - (bottom - top);
        if (room < 0) return;
        const inset = Math.min(8, room / 2);
        const safeTop = usableTop + inset;
        const safeBottom = usableBottom - inset;
        const shift = top < safeTop ? top - safeTop : bottom > safeBottom ? bottom - safeBottom : 0;
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    }, [revealed]);
    return <div className="wv-feature-demo"><div className="wv-demo-topline">Spoiler demonstration</div><article className="wv-demo-prose"><p>The hero walked to the edge of the cliff. <span id="feature-spoiler-line" aria-live="polite">{revealed && <span ref={spoilerText} className="wv-spoiler is-revealed">{spoiler}</span>}</span>{' '}
        <button ref={spoilerButton} type="button" className={`${revealed ? 'wv-demo-control' : 'wv-spoiler'} [@media(pointer:coarse)]:min-h-11`} aria-label={revealed ? 'Hide spoiler' : 'Reveal spoiler'} aria-expanded={revealed} aria-controls="feature-spoiler-line" aria-keyshortcuts={revealed ? 'Escape' : undefined} onKeyDown={event => {
            if (!revealed || event.defaultPrevented || event.key !== 'Escape' || event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            event.stopPropagation();
            setRevealed(false);
        }} onClick={() => setRevealed(value => !value)}>
            {revealed ? 'Hide spoiler' : <><span aria-hidden="true">Hidden story passage.</span><span className="wv-spoiler-label">Reveal spoiler</span></>}
        </button></p></article><p className="wv-demo-hint">Sensitive text stays hidden until a reader chooses to reveal it.</p></div>;
};

const readerDemoThemes = ['paper', 'sepia', 'night'] as const;
type ReaderDemoTheme = typeof readerDemoThemes[number];
const readerDemoThemeLabels: Record<ReaderDemoTheme, string> = { paper: 'Paper (light)', sepia: 'Sepia', night: 'Night (dark)' };

const ReaderDemo = () => {
    const [theme, setTheme] = useState<ReaderDemoTheme>(() => {
        const saved = readHistoryState().wordWeftFeaturesReadingTheme;
        return saved === 'sepia' || saved === 'night' ? saved : 'paper';
    });
    const chooseTheme = (next: ReaderDemoTheme) => {
        setTheme(next);
        if (window.location.pathname === '/features') updateHistoryState({ wordWeftFeaturesReadingTheme: next });
    };
    return <div className="wv-feature-demo wv-reader-demo" data-theme={theme}><div className="wv-demo-topline">Reader demonstration</div><article className="wv-demo-prose"><p className="wv-demo-chapter">Chapter {(7).toLocaleString()} · The revelation</p><h3>A morning in the library</h3><p>The morning sun cast golden rays across the library floor. Elara traced her fingers along the spines of ancient tomes, each one whispering secrets of a forgotten age.</p></article><p id="features-theme-demo-scope" className="wv-demo-hint">This changes only the sample, not your reading settings.</p><div className="wv-demo-choices" role="group" aria-label="Reading theme" aria-describedby="features-theme-demo-scope">{readerDemoThemes.map(value => <button key={value} type="button" aria-pressed={theme === value} onClick={() => chooseTheme(value)}><span className="inline-flex items-center justify-center gap-1.5">{readerDemoThemeLabels[value]}<span className="inline-flex w-3.5 shrink-0" aria-hidden="true">{theme === value && <Check size={14} strokeWidth={2.5} />}</span></span></button>)}</div></div>;
};

const CharacterDemo = () => {
    const [open, setOpen] = useState(() => readHistoryState().wordWeftFeatureCharacterOpen === true);
    const mentionButton = useRef<HTMLButtonElement>(null);
    const restoreMention = useRef(false);
    const revealActivation = useRef<"keyboard" | "pointer" | null>(null);
    const noteHeading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        if (open) {
            const activation = revealActivation.current;
            revealActivation.current = null;
            const heading = noteHeading.current;
            if (!activation || !heading || (activation === 'keyboard' && document.activeElement !== mentionButton.current)) return;
            const bounds = heading.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            const safeBottom = height - (window.matchMedia('(max-width: 767px)').matches ? 68 : 12);
            if (bounds.top >= 96 && bounds.bottom <= safeBottom) return;
            heading.scrollIntoView({ block: 'center', behavior: 'instant' });
            if (activation === 'keyboard') heading.focus({ preventScroll: true });
            return;
        }
        if (!restoreMention.current) return;
        restoreMention.current = false;
        const button = mentionButton.current;
        if (!button) return;
        button.focus({ preventScroll: true });
        revealFeatureRegion(button);
    }, [open]);
    const toggleCharacter = () => {
        const next = !open;
        setOpen(next);
        if (window.location.pathname === '/features') updateHistoryState({ wordWeftFeatureCharacterOpen: next });
    };
    return <div className="wv-feature-demo" onKeyDown={event => {
        if (!open || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        restoreMention.current = true;
        toggleCharacter();
    }}><div className="wv-demo-topline">Character demonstration</div><article className="wv-demo-prose"><p>“You can’t be serious,” said <button type="button" className="wv-character-mention inline-flex items-center [@media(pointer:coarse)]:min-h-11" aria-expanded={open} aria-controls="feature-character-card" ref={mentionButton} onClick={event => {
        revealActivation.current = open ? null : event.detail === 0 ? 'keyboard' : 'pointer';
        toggleCharacter();
    }}>Elara Nightshade</button>. The map trembled in her hands.</p></article><div id="feature-character-card" hidden={!open}><div className="wv-character-card"><UserRound size={27} aria-hidden="true" /><div><h3 tabIndex={-1} ref={noteHeading} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Elara Nightshade</h3><span>Protagonist</span><p>A scholar turned warrior, searching for the truth behind her family’s history.</p><button type="button" className="wv-demo-control min-h-11" onClick={() => { restoreMention.current = true; toggleCharacter(); }}>Close character note</button></div></div></div><p className="wv-demo-hint" role="status">{open ? 'Character note open. Select her name again to close it.' : 'Select the character’s name to open the writer’s character note.'}</p></div>;
};

const revealFeatureRegion = (region: HTMLElement) => {
    const bounds = region.getBoundingClientRect();
    const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0;
    const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
    const bottom = dock && dock.height ? dock.top : window.innerHeight;
    if (bounds.top < header + 8 || bounds.top + Math.min(44, bounds.height) > bottom - 8) {
        window.scrollBy({ top: bounds.top - header - 8, behavior: 'instant' });
    }
};

const WorldBuildingDemo = () => {
    const [tab, setTab] = useState<'characters' | 'scenes' | 'notes'>(() => {
        const saved = readHistoryState().wordWeftFeaturesStoryGuide;
        return saved === 'scenes' || saved === 'notes' ? saved : 'characters';
    });
    const chooseTab = (value: typeof tab) => {
        setTab(value);
        if (window.location.pathname === '/features') updateHistoryState({ wordWeftFeaturesStoryGuide: value });
    };
    const content = {
        characters: [['Elara Nightshade', 'Protagonist · Scholar turned warrior'], ['Kael Ironfist', 'Antagonist · The exiled prince'], ['Mira Silverleaf', 'Ally · Elven healer and archivist']],
        scenes: [['The Crimson Library', `Act I, Ch. ${(3).toLocaleString()} · Beneath the castle`], ['Battle of Windhollow', `Act II, Ch. ${(7).toLocaleString()} · The army clashes at dawn`]],
        notes: [['Magic system rules', 'Lore · Three tiers of elemental magic'], ['Timeline of Eldoria', 'Reference · Key historical dates']],
    };
    return <div className="wv-feature-demo wv-world-demo"><div className="wv-demo-topline">Story guide demonstration</div><div className="wv-demo-choices" role="group" aria-label="Story guide section">{(['characters', 'scenes', 'notes'] as const).map(value => <button type="button" key={value} aria-pressed={tab === value} aria-controls="features-story-guide-results" onClick={() => chooseTab(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div><p role="status" aria-atomic="true" className="wv-demo-hint">Showing {content[tab].length.toLocaleString()} {tab}</p><div id="features-story-guide-results" role="region" aria-label={`Sample ${tab}`} tabIndex={0} onFocus={event => { if (event.target === event.currentTarget) revealFeatureRegion(event.currentTarget); }} className="wv-world-list rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{content[tab].map(([title, detail]) => <div key={title}><h3>{title}</h3><p>{detail}</p></div>)}</div></div>;
};

const SearchDemo = () => {
    const demoInput = useRef<HTMLInputElement>(null);
    const sampleResults = useRef<HTMLDivElement>(null);
    const composing = useRef(false);
    const [composition, setComposition] = useState<string | null>(null);
    const [query, setQuery] = useState(() => {
        const saved = readHistoryState().wordWeftFeaturesSearch;
        return typeof saved === 'string' ? saved : 'midnight';
    });
    const changeQuery = (value: string) => {
        setQuery(value);
        if (window.location.pathname === '/features') updateHistoryState({ wordWeftFeaturesSearch: value });
    };
    const resetSample = (value: string) => {
        composing.current = false;
        setComposition(null);
        changeQuery(value);
        demoInput.current?.focus();
    };
    const liveQuery = query.trim();
    const liveQueryTooLong = liveQuery.length > 200;
    const canOpenLiveQuery = meetsMinimumSearchLength(liveQuery);
    const liveQueryTooShort = Boolean(liveQuery) && !canOpenLiveQuery;
    const liveSearchUrl = canOpenLiveQuery ? `/search?${new URLSearchParams({ q: liveQuery })}` : '/search';
    const liveSearchLink = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        if (!isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftFeaturesLiveSearchReturn;
        if (!saved || saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href || saved.href !== liveSearchUrl) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftFeaturesLiveSearchReturn: undefined });
            const link = liveSearchLink.current;
            const active = document.activeElement;
            if (!link || link.getAttribute('href') !== saved.href || (active !== document.body && active?.id !== 'main-content')) return;
            link.focus({ preventScroll: true });
            revealFeatureRegion(link);
        });
        return () => cancelAnimationFrame(frame);
    }, [liveSearchUrl]);
    const examples: [title: string, type: string, author?: string][] = [
        ['Midnight Garden', 'Story', 'Luna Evergreen'],
        ['The Midnight Express', 'Story', 'Jack Thorne'],
        ['Midnight Quill', 'Writer'],
    ];
    const sampleMatchText = (value: string) => value.replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC')).toLocaleLowerCase('en');
    const needle = sampleMatchText(liveQuery);
    const matches = needle ? examples.filter(([title, , author]) =>
        sampleMatchText(title).includes(needle) || (author ? sampleMatchText(author).includes(needle) : false)) : [];
    return <div className="wv-feature-demo"><div className="wv-demo-topline">Search demonstration · Fictional examples</div><div className="wv-demo-search"><label className="flex min-w-0 flex-1 items-center gap-2"><Search size={18} className="shrink-0" aria-hidden="true" /><span className="sr-only">Search demonstration stories and writers</span><input ref={demoInput} dir="auto" className="text-start" aria-invalid={liveQueryTooLong || undefined} aria-keyshortcuts={liveQuery ? "Enter Escape" : undefined} aria-describedby={[liveQuery && "feature-sample-search-keyboard", liveQueryTooLong && "feature-live-search-limit", liveQueryTooShort && !liveQueryTooLong && "feature-live-search-minimum"].filter(Boolean).join(" ") || undefined} value={composition ?? query} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'Escape' && query) {
            event.preventDefault();
            if (!event.repeat) resetSample('');
        } else if (event.key === 'Enter' && liveQuery && sampleResults.current) {
            event.preventDefault();
            const region = sampleResults.current;
            region.focus({ preventScroll: true });
            revealFeatureRegion(region);
        }
    }} onCompositionStart={event => {
        composing.current = true;
        setComposition(event.currentTarget.value);
    }} onCompositionEnd={event => {
        if (!composing.current) return;
        composing.current = false;
        setComposition(null);
        changeQuery(event.currentTarget.value);
    }} onChange={event => {
        if (composing.current) setComposition(event.currentTarget.value);
        else changeQuery(event.currentTarget.value);
    }} placeholder="Try midnight" /></label>{(composition ?? query) && <button type="button" aria-label="Clear sample search" className="min-h-11 min-w-11 shrink-0 rounded px-2 text-xs font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={() => resetSample('')}>Clear</button>}</div>{matches.length > 0 && <p role="status" className="wv-demo-hint">{matches.length.toLocaleString()} sample {matches.length === 1 ? 'match' : 'matches'}</p>}<span id="feature-sample-search-keyboard" className="sr-only">Press Enter to go to the sample results. Press Escape there to return to your search.</span><div ref={sampleResults} role="region" aria-label="Sample search results" aria-keyshortcuts={liveQuery ? 'Escape' : undefined} tabIndex={-1} onKeyDown={event => {
        if (event.target !== event.currentTarget || event.defaultPrevented || event.key !== 'Escape' || !liveQuery ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const input = demoInput.current;
        if (!input) return;
        event.preventDefault();
        event.stopPropagation();
        input.focus({ preventScroll: true });
        revealFeatureRegion(input);
    }} className="wv-world-list rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-live={matches.length ? "off" : "polite"}>{matches.map(([title, type, author]) => <div key={title}><h3>{title}</h3><p>{author ? `${type} · ${author}` : type}</p></div>)}{!matches.length && <p className="wv-demo-hint">{query.trim() ? 'No sample results for that term.' : 'Type a title or writer name.'}</p>}</div>{!matches.length && <div className="flex flex-wrap gap-2">{query.trim() && <button type="button" className="wv-demo-control min-h-11" onClick={() => {
        demoInput.current?.focus();
        demoInput.current?.select();
    }}>Edit sample search</button>}<button type="button" className="wv-demo-control min-h-11" onClick={() => resetSample('midnight')}>Show sample results</button></div>}{composition !== null && <p role="status" className="wv-demo-hint">The sample and live search still use the last completed term while you type.</p>}{liveQueryTooLong ? <p id="feature-live-search-limit" role="status" className="wv-demo-hint">Shorten this to 200 characters or fewer to search WordWeft.</p> : liveQueryTooShort ? <p id="feature-live-search-minimum" role="status" className="wv-demo-hint">Enter at least {(2).toLocaleString()} characters to search WordWeft.</p> : <a ref={liveSearchLink} className="wv-demo-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={liveSearchUrl} onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftFeaturesLiveSearchReturn: entryId && event.detail === 0 && document.activeElement === event.currentTarget
            ? { entryId, url: window.location.href, href: liveSearchUrl } : undefined });
        flushHistoryState();
    }}>{canOpenLiveQuery ? <span className="min-w-0 [overflow-wrap:anywhere]">Search WordWeft for “<bdi dir="auto">{liveQuery}</bdi>”</span> : 'Open WordWeft search'} <ArrowRight size={15} /></a>}</div>;
};

const Feature: React.FC<{ id: string; eyebrow: string; title: string; description: string; bullets: string[]; children: React.ReactNode }> = ({ id, eyebrow, title, description, bullets, children }) => <section id={id} className="wv-feature-section"><div><p className="wv-eyebrow">{eyebrow}</p><h2 id={`feature-${id}-heading`} tabIndex={-1} className="scroll-mt-24 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{title}</h2><p>{description}</p><ul>{bullets.map(item => <li key={item}>{item}</li>)}</ul></div>{children}</section>;

const featureLinks = [['reader', 'Reading'], ['worldbuilding', 'Writing'], ['characters', 'Characters'], ['spoiler', 'Spoilers'], ['mood', 'Atmosphere'], ['search', 'Search']] as const;

const currentFeatureFragment = () => {
    const fragment = typeof window === 'undefined' ? '' : window.location.hash.slice(1);
    return featureLinks.find(([id]) => id === fragment || `feature-${id}-heading` === fragment)?.[0] ?? '';
};

const StaticFeaturePreview: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) =>
    <div className="wv-feature-demo"><div className="wv-demo-topline">{label}</div><div className="wv-demo-prose">{children}</div></div>;

export const FeaturesPage: React.FC<{ staticOnly?: boolean }> = ({ staticOnly = false }) => {
    const [demoOpen, setDemoOpen] = useState(false);
    const pageHeading = useRef<HTMLHeadingElement>(null);
    const [currentFeature, setCurrentFeature] = useState(currentFeatureFragment);
    const featureNav = useRef<HTMLElement>(null);
    useEffect(() => {
        let frame = 0;
        const restoreJump = () => {
            if (!isCurrentHistoryTraversal()) return;
            const state = readHistoryState();
            const saved = state.wordWeftFeatureJumpReturn;
            if (window.location.pathname !== '/features' || !saved ||
                saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href) return;
            if (frame) cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (window.location.href !== saved.url) return;
                updateHistoryState({ wordWeftFeatureJumpReturn: undefined });
                const link = Array.from(featureNav.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
                    .find(item => item.getAttribute('href') === saved.href);
                const active = document.activeElement;
                if (!link || (active !== document.body && active !== link && active !== pageHeading.current
                    && active?.id !== 'main-content' && !active?.id.startsWith('feature-'))) return;
                if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
                    window.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
                }
                if (saved.keyboard === true) link.focus({ preventScroll: true });
                revealFeatureRegion(link);
            });
        };
        window.addEventListener('popstate', restoreJump);
        restoreJump();
        return () => {
            window.removeEventListener('popstate', restoreJump);
            if (frame) cancelAnimationFrame(frame);
        };
    }, []);
    useEffect(() => {
        const update = () => setCurrentFeature(currentFeatureFragment());
        window.addEventListener('hashchange', update);
        window.addEventListener('popstate', update);
        return () => {
            window.removeEventListener('hashchange', update);
            window.removeEventListener('popstate', update);
        };
    }, []);
    const { trackEvent } = useAnalytics();
    useEffect(() => { trackEvent('content', 'features_view'); }, []);
    useEffect(() => {
        const fragment = window.location.hash.slice(1);
        const navigationFragment = fragment === 'feature-section-navigation';
        const feature = currentFeatureFragment();
        if ((!navigationFragment && !feature) || isCurrentHistoryTraversal()) return;
        const frame = requestAnimationFrame(() => {
            if (window.location.hash !== `#${fragment}`) return;
            const active = document.activeElement;
            if (active !== document.body && active !== pageHeading.current) return;
            const section = document.getElementById(navigationFragment ? fragment : feature);
            const heading = navigationFragment ? section : document.getElementById(`feature-${feature}-heading`);
            if (!section || !heading) return;
            const top = heading.getBoundingClientRect().top;
            if (top < 65 || top > window.innerHeight - 80) section.scrollIntoView({ block: 'start', behavior: 'instant' });
            heading.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, []);
    return <div className="wv-support wv-features">
        <WritingDemoModal isOpen={demoOpen} onClose={() => setDemoOpen(false)} onStartWriting={() => { setDemoOpen(false); window.location.hash = '/write'; }} />
        <div className="wv-support-shell">
            <header className="wv-feature-hero"><div className="wv-pagehead"><p className="wv-eyebrow">Read. Write. Return.</p><h1 ref={pageHeading}>Stories worth reading.<br />Tools for making yours.</h1><p className="wv-lead">Discover original fiction, follow writers, and draft your own work with chapters, characters and notes in one place.</p><div className="wv-actions">{staticOnly
                ? <a href="/writing-tools" className="wv-button wv-button-primary"><PenLine size={17} aria-hidden="true" /> Read the writing workspace guide</a>
                : <button type="button" aria-haspopup="dialog" aria-expanded={demoOpen} onClick={() => setDemoOpen(true)} className="wv-button wv-button-primary"><PenLine size={17} /> See the writing workspace</button>}<a href="/category" className="wv-button"><BookOpen size={17} /> Browse stories</a></div><p className="wv-feature-note">Free to begin. You keep ownership of your work.</p></div><figure className="m-0 min-w-0"><ResilientImage variant="cover" fallbackMessage="Artwork unavailable" src="/design-v2/assets/met-436535.jpg" alt="Golden wheat beneath dark cypress trees and a swirling blue sky" className="wv-feature-art" /><figcaption className="mt-2 text-sm text-text-muted dark:text-dark-text-muted"><cite>Wheat Field with Cypresses</cite> by Vincent van Gogh. <a href="https://www.metmuseum.org/art/collection/search/436535" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2">View at The Met (opens in a new tab)</a></figcaption></figure></header>
            {staticOnly && <p className="wv-hint">The interactive demos need JavaScript. You can read examples and use the guides below.</p>}
            <nav ref={featureNav} id="feature-section-navigation" tabIndex={-1} className="wv-feature-nav scroll-mt-[112px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-label="Explore features">{featureLinks.map(([id, label]) => <a href={staticOnly ? `#feature-${id}-heading` : `#${id}`} key={id} aria-current={id === currentFeature ? "location" : undefined} onClick={event => {
                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
                const href = event.currentTarget.getAttribute('href');
                const entryId = readHistoryState().wordWeftEntryId;
                if (href && href !== window.location.hash) {
                    updateHistoryState({ wordWeftFeatureJumpReturn: entryId
                        ? { entryId, url: window.location.href, href, keyboard, x: window.scrollX, y: window.scrollY } : undefined });
                    flushHistoryState();
                }
                if (keyboard) requestAnimationFrame(() => {
                    if (window.location.hash === href) document.getElementById(`feature-${id}-heading`)?.focus({ preventScroll: true });
                });
            }}>{label}<ChevronDown size={14} /></a>)}</nav>
            <Feature id="reader" eyebrow="A place to read" title="Settle into the story." description="Choose a reading theme and type size, save your place, and join the conversation around a chapter or passage." bullets={['Paper, Sepia and Night reading themes', 'Adjustable type size and saved reading progress', 'Paragraph discussions, chapter likes and bookmarks']}>{staticOnly ? <StaticFeaturePreview label="Reading example"><h3>A morning in the library</h3><p>The morning sun cast golden rays across the library floor. Elara traced her fingers along the spines of ancient tomes.</p><a className="wv-demo-link" href="/category">Find a chapter to read <ArrowRight size={15} aria-hidden="true" /></a></StaticFeaturePreview> : <ReaderDemo />}</Feature>
            <Feature id="worldbuilding" eyebrow="A place to write" title="Keep your whole world close." description="Write with your story details beside the manuscript. Organise chapters, characters, scenes and private notes, then publish when you are ready." bullets={['A chapter editor and story workspace', 'Characters, scenes and notes within reach', 'Book settings for your story’s details']}>{staticOnly ? <StaticFeaturePreview label="Story guide example"><h3>The Crimson Library</h3><p>Scene · Act I, chapter {(3).toLocaleString()} · Beneath the castle</p><a className="wv-demo-link" href="/writing-tools">Explore the writing tools <ArrowRight size={15} aria-hidden="true" /></a></StaticFeaturePreview> : <WorldBuildingDemo />}</Feature>
            <Feature id="characters" eyebrow="Character context" title="Remember the people in a story." description="Writers can mention characters in their chapters. Readers can open a character note for a biography, role or portrait." bullets={['Mention characters while writing', 'Reader access to character profiles', 'Writer-provided biographies and portraits']}>{staticOnly ? <StaticFeaturePreview label="Character example"><details className="wv-faq"><summary>Elara Nightshade</summary><p>A scholar turned warrior, searching for the truth behind her family’s history.</p></details></StaticFeaturePreview> : <CharacterDemo />}</Feature>
            <Feature id="spoiler" eyebrow="Reader choice" title="Keep a plot twist hidden." description="Mark sensitive text as a spoiler so readers can choose when to reveal it. Useful for discussions, reviews and a story’s own surprises." bullets={['A spoiler control in the editor', 'A clear reveal action for readers', 'Hidden content can be covered again']}>{staticOnly ? <StaticFeaturePreview label="Spoiler example"><p>The hero walked to the edge of the cliff.</p><details className="wv-faq group"><summary><span className="group-open:hidden">Reveal sample spoiler</span><span className="hidden group-open:inline">Hide sample spoiler</span></summary><p>He was the villain all along.</p></details></StaticFeaturePreview> : <SpoilerDemo />}</Feature>
            <Feature id="mood" eyebrow="Atmosphere" title="Give a passage its own feeling." description="Writers can tag passages with an atmosphere. Readers can explore the page’s mood while the words remain the focus." bullets={['Six atmosphere choices', 'Writers choose where an atmosphere begins', 'Reduced motion preferences are respected']}>{staticOnly ? <StaticFeaturePreview label="Atmosphere examples">{atmospheres.map(mood => <details className="wv-faq" key={mood.id}><summary>{mood.name}</summary><h3>{mood.title}</h3><p>{mood.excerpt}</p></details>)}</StaticFeaturePreview> : <MoodDemo />}</Feature>
            <Feature id="search" eyebrow="Discovery" title="Find a story or its writer." description="Search by title or author, browse by genre, and use your library to keep the stories you want to return to." bullets={['Story and author search suggestions', 'Keyboard navigation and Ctrl+K search', 'Genres and a personal story library']}>{staticOnly ? <StaticFeaturePreview label="Discovery without JavaScript"><p>Open a genre or collection to find published stories.</p><a className="wv-demo-link" href="/category">Browse the catalogue <ArrowRight size={15} aria-hidden="true" /></a></StaticFeaturePreview> : <SearchDemo />}</Feature>
            <section className="wv-feature-end"><p className="wv-eyebrow">Start with a story</p><h2>Your next chapter is waiting.</h2><p>{staticOnly ? 'Find something to read, or see the steps for starting your own story.' : 'Find something to read, or begin a draft of your own.'}</p><div className="wv-actions"><a className="wv-button wv-button-primary" href={staticOnly ? '/writing-tools#ww-discovery-steps-title' : '/write/book/create'}>{staticOnly ? 'See writing steps' : 'Start a draft'} <ArrowRight size={18} aria-hidden="true" /></a><a className="wv-button" href="/category">Browse stories <ArrowRight size={18} /></a></div></section>
            <a href="#feature-section-navigation" className="wv-button mt-4" onClick={event => {
                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                requestAnimationFrame(() => {
                    if (window.location.hash !== '#feature-section-navigation') return;
                    const nav = document.getElementById('feature-section-navigation');
                    nav?.focus({ preventScroll: true });
                    nav?.scrollIntoView({ block: 'start', behavior: 'instant' });
                });
            }}>Back to feature links</a>
        </div><Footer />
    </div>;
};
