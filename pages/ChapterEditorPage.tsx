import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import { ReaderCodeBlock } from '../components/ReaderCodeBlock';
import { ReaderTable } from '../components/ReaderTable';
import { chapterSearchNumber } from '../utils/chapterSearchNumber';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { ChapterIllustration, ResilientImage } from '../components/ResilientImage';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import type { User, Character, ContentWarning, Chapter } from '../types';
import { ArrowLeftIcon, EyeIcon, XMarkIcon, ShareIcon, CheckCircleIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { WorldBuildingSidebar } from '../components/WorldBuildingSidebar';
import { CharacterPreview } from '../components/CharacterPreview';
import { RichTextEditor } from '../components/RichTextEditor';
import { SpoilerReveal, soleSpoilerInLink } from '../components/SpoilerReveal';
import { readerFootnoteNumber } from '../utils/readerFootnoteNumber';
import { FootnoteTooltip } from '../components/FootnoteTooltip';
import { attributesToProps, domToReact, htmlToDOM, type DOMNode } from 'html-react-parser';
import { useFeedback } from '../contexts/FeedbackContext';
import { WritingDemoModal, type WritingTourTool } from '../components/WritingDemoModal';
import { MoodAtmosphere } from '../components/MoodAtmosphere';
import { SmartPasteAssistant } from '../components/SmartPasteAssistant';
import { PublishCharacterReviewModal } from '../components/PublishCharacterReviewModal';
import { characterNameKey, isExistingCharacterName, type CharacterNameDraft } from '../utils/characterRecognition';
import { ChapterScannerModal } from '../components/ChapterScannerModal';
import { SparklesIcon } from '../components/icons/Icons';
import { ShareModal } from '../components/ShareModal';
import { ScheduleChapterDialog } from '../components/ScheduleChapterDialog';
import { ChapterVersionHistoryDialog } from '../components/ChapterVersionHistoryDialog';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PublishedComparisonDialog } from '../components/PublishedComparisonDialog';
import { ReleaseChangesList } from '../components/ReleaseChangesList';
import { ChapterDiff } from '../components/ChapterDiff';
import { displayContentWarning } from '../components/ChapterDisclaimerModal';
import { goBackOrReplace, replaceHash } from '../utils/navigation';
import { navigatePath, isNavigationLocked, lockNavigation, type BlockedHistoryDestination } from '../utils/navigation';
import { readHistoryState } from '../utils/historyEntryState';
import { internalNavigationTrail } from '../utils/navigationHistory';
import { AlertTriangle, ArrowRight, BookOpenText, Check, ChevronDown, Cloud, History, List, LockKeyhole, Maximize2, Minimize2, NotebookPen, Plus, Search, Settings2, UsersRound, X } from 'lucide-react';
import { NoteList } from '../components/NoteList';
import { useDialog } from '../hooks/useDialog';
import { publicationStatusLabel, releaseRatingLabel, releaseNotificationSummary } from '../utils/publishing';
import { manuscriptSessionId, verifyDeviceDraft } from '../utils/manuscriptSession';
import { manuscriptExportText, manuscriptPlainText, manuscriptWordCount } from '../utils/manuscriptText';
import { usePresence } from '../hooks/usePresence';
import { useDelayedFlag } from '../hooks/usePresence';
import '../styles/reader-v2.css';
import '../styles/publishing-editor.css';

interface ChapterEditorPageProps {
    currentUser: User;
    bookId: string;
    chapterId: string | 'new';
    onUserUpdate: (user: User) => void;
}

const isChapterManuscript = (result: Chapter | null | undefined, chapterId: string): result is Chapter =>
    Boolean(result && result.id === chapterId && typeof result.content === 'string');

const fitChapterTitle = (element: HTMLTextAreaElement | null) => {
    if (!element) return;
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
};

const warningLabels: Record<ContentWarning, string> = {
    VIOLENCE: 'Violence', GORE: 'Gore', STRONG_LANGUAGE: 'Strong language', SEXUAL_CONTENT: 'Sexual content', ABUSE: 'Abuse', SELF_HARM: 'Self harm', SUBSTANCE_USE: 'Substance use', GRIEF: 'Grief', DISCRIMINATION: 'Discrimination', FLASHING_IMAGES: 'Flashing images', OTHER: 'Other',
};
const matureWarnings: ContentWarning[] = ['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'];

const editorChapterName = (value: unknown, index: number, unconfirmed: boolean) =>
    (typeof value === 'string' ? decodeDisplayEntities(value).trim() : '') || (unconfirmed ? 'Untitled chapter' : `Chapter ${(index + 1).toLocaleString()}`);

// UI scroll hints are not authored passages and cannot participate in manuscript offsets.
const PREVIEW_PASSAGE_SELECTOR = 'p:not(.reader-table-scroll-hint),h1,h2,h3,h4,h5,h6,hr,pre,summary';
// Viewport changes can start in a standalone illustration. Keep this separate from editor-to-preview passage indexes.
const PREVIEW_VIEWPORT_ANCHOR_SELECTOR = `${PREVIEW_PASSAGE_SELECTOR},img.reader-content-illustration`;

const chapterWordCountLabel = (wordCount: number) => `${wordCount.toLocaleString()} ${wordCount === 1 ? 'word' : 'words'}`;

const chapterReadingTimeSuffix = (wordCount: number) =>
    wordCount > 0 ? ` · ${wordCount < 230 ? 'Under 1 min' : `${Math.ceil(wordCount / 230).toLocaleString()} min`} read` : '';

// The editor saves empty paragraphs as markup; a zero word count also covers
// real content such as a standalone image or scene break.
const emptyPreviewFormatting = new Set(['p', 'br', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'code', 'mark', 'small', 'sub', 'sup']);
const isBlankPreviewNode = (node: DOMNode): boolean => {
    if (node.type === 'text') return !node.data.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (node.type === 'comment') return true;
    if (node.type !== 'tag' || !emptyPreviewFormatting.has(node.name)) return false;
    // A direction or alignment on an empty paragraph is not manuscript
    // content. Keep other attributes such as fragment IDs intact.
    const attributesOnlyAlignText = Object.entries(node.attribs).every(([key, value]) =>
        key === 'dir' || key === 'align' || (key === 'style' && value.split(';').every(declaration =>
            !declaration.trim() || /^(?:text-align|direction)\s*:/i.test(declaration.trim()))));
    return attributesOnlyAlignText && node.children.every(child => isBlankPreviewNode(child as DOMNode));
};

const PreviewModal: React.FC<{ isOpen: boolean; onClose: () => void; title: string; content: string; chapterNumber: number | null; wordCount: number; approximateWordCount?: boolean; characters: Character[]; passageIndex?: number; notice: { warnings: ContentWarning[]; storyNote?: string; chapterNote?: string; rating?: 'MATURE_18' | 'ADULT_21' }; onCharacterClick: (char: Character) => void }> = ({ isOpen, onClose, title, content, chapterNumber, wordCount, approximateWordCount, characters, passageIndex, notice, onCharacterClick }) => {
    const previewProseRef = React.useRef<HTMLDivElement>(null);
    const previewCanvasRef = useRef<HTMLDivElement>(null);
    const dialogRef = useDialog(isOpen, onClose);
    const [viewport, setViewport] = useState<'desktop' | 'phone'>('desktop');
    const [previewAnchorMissing, setPreviewAnchorMissing] = useState<number | null>(null);
    useEffect(() => { if (!isOpen) setPreviewAnchorMissing(null); }, [isOpen]);
    const viewportAnchor = useRef<{ block: Element; offset: number; clippedFraction: number } | null>(null);
    const changeViewport = (next: 'desktop' | 'phone') => {
        if (next === viewport) return;
        viewportAnchor.current = null;
        const prose = previewProseRef.current;
        const canvas = prose?.closest<HTMLElement>('.ww-reading-preview-canvas');
        if (prose && canvas && canvas.scrollTop > 1) {
            const top = canvas.getBoundingClientRect().top + canvas.clientTop;
            const bottom = top + canvas.clientHeight;
            for (const block of prose.querySelectorAll(PREVIEW_VIEWPORT_ANCHOR_SELECTOR)) {
                if (block.closest('details:not([open]) [data-details-content]')) continue;
                const rect = block.getBoundingClientRect();
                if (!rect.height || rect.bottom <= top || rect.top >= bottom) continue;
                viewportAnchor.current = { block, offset: Math.max(0, rect.top - top), clippedFraction: Math.max(0, (top - rect.top) / rect.height) };
                break;
            }
        }
        setViewport(next);
    };
    useLayoutEffect(() => {
        const anchor = viewportAnchor.current;
        viewportAnchor.current = null;
        const canvas = previewProseRef.current?.closest<HTMLElement>('.ww-reading-preview-canvas');
        if (!isOpen || !anchor || !canvas?.contains(anchor.block)) return;
        const rect = anchor.block.getBoundingClientRect();
        const top = canvas.getBoundingClientRect().top + canvas.clientTop;
        if (rect.height) canvas.scrollTop += rect.top - top - anchor.offset + rect.height * anchor.clippedFraction;
    }, [isOpen, viewport]);
    const [theme, setTheme] = useState<'light' | 'sepia' | 'dark'>(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    const present = usePresence(isOpen);
    useEffect(() => {
        if (!isOpen) return;
        const frame = requestAnimationFrame(() => {
            const canvas = previewCanvasRef.current;
            if (!canvas) return;
            // Near the first passage, start at the chapter heading and notice.
            canvas.scrollTop = 0;
            if (passageIndex === undefined || passageIndex <= 0) return;
            const passage = previewProseRef.current?.querySelectorAll(PREVIEW_PASSAGE_SELECTOR)[passageIndex];
            if (passage) canvas.scrollTop = passage.getBoundingClientRect().top - canvas.getBoundingClientRect().top - canvas.clientHeight * .25;
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen, passageIndex]);
    if (!present) return null;

    const previewNodes = htmlToDOM(content);
    const isBlankPreview = previewNodes.every(isBlankPreviewNode);
    const previewWordCount = isBlankPreview ? 0 : wordCount;
    let footnoteOrdinal = 0;
    const authoredFootnoteNumbers = new Set<number>();
    const fallbackFootnoteNumbers = new Set<number>();
    const reserveFootnoteNumbers = (nodes: DOMNode[]) => {
        for (const node of nodes) {
            if (!('children' in node)) continue;
            if (node.type === 'tag' && node.name === 'span' && Object.hasOwn(node.attribs, 'data-footnote')) {
                const legacyMarker = node.children.map(child => child.type === 'text' ? child.data : '').join('');
                const number = readerFootnoteNumber(node.attribs['data-footnote-index'], legacyMarker, 0);
                if (number) authoredFootnoteNumbers.add(number);
            }
            reserveFootnoteNumbers(node.children as DOMNode[]);
        }
    };
    if (/data-footnote/i.test(content)) reserveFootnoteNumbers(previewNodes);
    let previewAnchorOrdinal = 0;
    const unavailableMention = (label: React.ReactNode) => <span><bdi dir="auto">{label}</bdi>{' '}<small className="font-normal">(character entry unavailable)</small></span>;
    const previewMention = (character: Character, label: React.ReactNode, spokenName: string) => (
        <button type="button" className="reader-character-mention"
            aria-label={`View ${spokenName}`} onClick={() => onCharacterClick(character)}>
            <bdi dir="auto">{label}</bdi>
        </button>
    );
    const options = {
        replace: (domNode: any) => {
            if (domNode.type === 'tag' && domNode.name === 'img' && domNode.attribs) {
                return <ChapterIllustration {...attributesToProps(domNode.attribs)} />;
            }
            if (domNode.type === 'tag' && domNode.name === 'pre') {
                return <ReaderCodeBlock {...attributesToProps(domNode.attribs)}>{domToReact(domNode.children, options)}</ReaderCodeBlock>;
            }
            if (domNode.type === 'tag' && domNode.name === 'table') {
                return <ReaderTable {...attributesToProps(domNode.attribs)}>{domToReact(domNode.children, options)}</ReaderTable>;
            }
            let inferProseDirection = false;
            if (domNode.type === 'tag' && /^(p|h[1-6])$/.test(domNode.name)) {
                // Match Reader: infer direction only where the draft has not set it.
                let directedAncestor = domNode;
                while (directedAncestor && !directedAncestor.attribs?.dir &&
                    !/(?:^|;)\s*direction\s*:/i.test(directedAncestor.attribs?.style ?? '')) {
                    directedAncestor = directedAncestor.parent;
                }
                inferProseDirection = !directedAncestor;
                // A top-level auto-direction paragraph still needs the
                // Reader's block layout; nested list/table/quote prose does not.
                if (domNode.name === 'p' && inferProseDirection && domNode.parent?.type === 'tag') {
                    return <p {...attributesToProps(domNode.attribs)} dir="auto">{domToReact(domNode.children, options)}</p>;
                }
            }
            if (domNode.type === 'tag' && domNode.name === 'a' && typeof domNode.attribs?.href === 'string') {
                const href = domNode.attribs.href.trim();
                if (!href) return;
                const props = attributesToProps(domNode.attribs);
                const linkedSpoiler = soleSpoilerInLink(domNode);
                const renderedText = () => domToReact(domNode.children.flatMap((child: DOMNode) => linkedSpoiler && child === linkedSpoiler ? linkedSpoiler.children : [child]) as DOMNode[], options);
                const renderLink = (link: React.ReactElement) => linkedSpoiler ? <SpoilerReveal>{link}</SpoilerReveal> : link;
                if (href.startsWith('#') && !href.startsWith('#/')) {
                    const ordinal = ++previewAnchorOrdinal;
                    const missing = previewAnchorMissing === ordinal;
                    const noticeId = 'editor-preview-missing-anchor';
                    return <>{renderLink(<a {...props} aria-describedby={missing ? [typeof props['aria-describedby'] === 'string' ? props['aria-describedby'] : undefined, noticeId].filter(Boolean).join(' ') : typeof props['aria-describedby'] === 'string' ? props['aria-describedby'] : undefined} onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        const showMissingAnchor = () => {
                            const link = event.currentTarget;
                            setPreviewAnchorMissing(ordinal);
                            requestAnimationFrame(() => {
                                if (!link.isConnected) return;
                                document.getElementById(noticeId)?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                            });
                        };
                        let targetId: string;
                        try { targetId = decodeURIComponent(href.slice(1)); } catch { showMissingAnchor(); return; }
                        const prose = previewProseRef.current;
                        const canvas = prose?.closest<HTMLElement>('.ww-reading-preview-canvas');
                        const authoredTarget = targetId && prose
                            ? Array.from(prose.querySelectorAll('[id]')).find(element => element.id === targetId)
                            : undefined;
                        // Treat #top like the live reader, unless the manuscript has
                        // an exact matching destination. Stay in the preview.
                        const topHeading = !authoredTarget && (targetId === '' || targetId.toLowerCase() === 'top')
                            ? canvas?.querySelector<HTMLElement>('.reader-chapter-intro > h1') : undefined;
                        const target = authoredTarget ?? topHeading;
                        if (!canvas || !prose || !target) { showMissingAnchor(); return; }
                        // A native fragment jump reveals enclosing details. Match
                        // that behavior inside the preview without changing its URL.
                        for (let parent = target.parentElement; parent && parent !== prose; parent = parent.parentElement) {
                            if (!(parent instanceof HTMLDetailsElement) || parent.open) continue;
                            const summary = Array.from(parent.children).find(child => child.tagName === 'SUMMARY');
                            if (!summary?.contains(target)) parent.open = true;
                        }
                        if (!target.getClientRects().length) { showMissingAnchor(); return; }
                        setPreviewAnchorMissing(null);
                        if (topHeading) canvas.scrollTop = 0;
                        else canvas.scrollTop += target.getBoundingClientRect().top - canvas.getBoundingClientRect().top - canvas.clientTop;
                        if (event.detail === 0 && target instanceof HTMLElement) {
                            const temporaryTabStop = !target.hasAttribute('tabindex');
                            if (temporaryTabStop) target.tabIndex = -1;
                            target.dataset.previewAnchorFocus = 'true';
                            const clearFocusTarget = () => {
                                delete target.dataset.previewAnchorFocus;
                                if (temporaryTabStop) target.removeAttribute('tabindex');
                            };
                            target.focus({ preventScroll: true });
                            if (document.activeElement === target) target.addEventListener('blur', clearFocusTarget, { once: true });
                            else clearFocusTarget();
                        }
                    }}>{renderedText()}</a>)}{missing && <span id={noticeId} role="status" className="mt-1 block text-sm font-semibold">This link points to a spot that isn’t in this preview.</span>}</>;
                }
                let destination: URL;
                try { destination = new URL(href, window.location.href); } catch { return; }
                if (destination.protocol === 'https:' || destination.protocol === 'http:') {
                    const rel = new Set((domNode.attribs.rel || '').split(/\s+/).filter(Boolean));
                    rel.delete('opener');
                    rel.add('noopener');
                    return renderLink(<a {...props} target="_blank" rel={[...rel].join(' ')} aria-describedby={[props["aria-describedby"], "editor-preview-link-destination"].filter(Boolean).join(" ")}>{renderedText()}</a>);
                }
            }
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && domNode.attribs['data-type'] === 'mention') {
                const id = domNode.attribs['data-id'];
                const label = domNode.attribs['data-label'];
                const character = characters.find(c => c.id === id);
                if (!character) return unavailableMention(label || domToReact(domNode.children, options));
                return previewMention(character, label || character.name, label || character.name);
            }
            // Older mentions carry their text inside the span instead of data-label.
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && (domNode.attribs.class || '').split(/\s+/).includes('mention')) {
                const character = characters.find(c => c.id === domNode.attribs['data-id']);
                const label = domToReact(domNode.children, options);
                if (!character) return unavailableMention(label);
                return previewMention(character, label, character.name);
            }
            // Handle Spoiler / Hidden Text
            if (
                domNode.type === 'tag' &&
                domNode.name === 'span' &&
                domNode.attribs &&
                (Object.prototype.hasOwnProperty.call(domNode.attribs, 'data-spoiler') ||
                    (domNode.attribs.class || '').split(/\s+/).includes('spoiler-text'))
            ) {
                return (
                    <SpoilerReveal>{domToReact(domNode.children, options)}</SpoilerReveal>
                );
            }
            // Handle Footnotes
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && Object.prototype.hasOwnProperty.call(domNode.attribs, 'data-footnote')) {
                footnoteOrdinal += 1;
                const legacyMarker = (domNode.children as DOMNode[]).map(child => child.type === 'text' ? child.data : '').join('');
                const authoredNumber = readerFootnoteNumber(domNode.attribs['data-footnote-index'], legacyMarker, 0);
                let index = authoredNumber || footnoteOrdinal;
                if (!authoredNumber) {
                    while (authoredFootnoteNumbers.has(index) || fallbackFootnoteNumbers.has(index)) index++;
                    fallbackFootnoteNumbers.add(index);
                }
                return <FootnoteTooltip index={index} note={domNode.attribs['data-footnote']} />;
            }
            // Use the live reader's paragraph rhythm and drop cap, preserving
            // manuscript formatting without exposing paragraph comment actions.
            if (domNode.type === 'tag' && ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'pre'].includes(domNode.name)) {
                return <div className="reader-comment-block mb-6">{React.createElement(domNode.name, {
                    ...attributesToProps(domNode.attribs),
                    ...(inferProseDirection ? { dir: 'auto' } : {}),
                }, domToReact(domNode.children, options))}</div>;
            }
        }
    };

    const storyNote = notice.storyNote?.trim();
    const chapterNote = notice.chapterNote?.trim();
    const comparableNote = (note: string) => note.replace(/\r\n?/g, '\n').normalize('NFC');
    const notes = storyNote && chapterNote
        ? comparableNote(storyNote) === comparableNote(chapterNote)
            ? [{ label: 'Story and chapter note', text: chapterNote }]
            : [{ label: 'Story note', text: storyNote }, { label: 'Chapter note', text: chapterNote }]
        : storyNote ? [{ label: 'Story note', text: storyNote }] : chapterNote ? [{ label: 'Chapter note', text: chapterNote }] : [];

    return (
        <div className="ww-presence ww-editor-preview-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Reader preview" tabIndex={-1} className={`ww-editor-reader-preview ww-reading-preview-controls ${viewport === 'phone' ? 'is-phone-preview' : ''}`}>
                <header className="ww-reading-preview-toolbar">
                    <div className="ww-reading-preview-heading"><BookOpenText size={22} aria-hidden="true" /><div><strong>Reader preview</strong><p>See your chapter as readers will.</p></div></div>
                    <div className="ww-reading-preview-options">
                        <label>Viewport<select aria-describedby="editor-preview-only-help" value={viewport} onChange={event => changeViewport(event.target.value as 'desktop' | 'phone')}><option value="desktop">Desktop</option><option value="phone">Phone</option></select></label>
                        <label>Appearance<select aria-describedby="editor-preview-only-help" value={theme} onChange={event => setTheme(event.target.value as 'light' | 'sepia' | 'dark')}><option value="light">Light</option><option value="sepia">Sepia</option><option value="dark">Dark</option></select></label>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close reader preview" className="ww-reading-preview-close"><X size={20} aria-hidden="true" /></button>
                </header>
                <div className="ww-reading-preview-sticky-close">
                    <button type="button" onClick={onClose} aria-label="Close reader preview" className="ww-reading-preview-close"><X size={20} aria-hidden="true" /></button>
                </div>
                <p id="editor-preview-only-help" className="shrink-0 px-4 py-2 text-sm text-text-body dark:text-dark-text-body">Viewport and appearance change this preview only.</p>
                <p id="editor-preview-link-destination" className="sr-only">Opens in a new tab, leaving this preview open.</p>
                <div className="ww-reading-preview-stage">
                    <div ref={previewCanvasRef} role="region" aria-label="Chapter preview" tabIndex={0} className={`ww-reading-preview-canvas reader-experience reader-v2 reader-theme-${theme} ww-reading-preview-${viewport}`} data-preview-viewport={viewport} data-preview-theme={theme}>
                        <MoodAtmosphere contentRef={previewProseRef} active={true} />
                        <div className="reader-manuscript reader-width-standard"><div className="reader-chapter-intro">
                            <span>{chapterNumber === null ? 'Chapter number unconfirmed' : `Chapter ${chapterNumber.toLocaleString()}`}{chapterReadingTimeSuffix(previewWordCount)}</span>
                            <h1 dir="auto">{decodeDisplayEntities(title).trim() || (chapterNumber === null ? 'Untitled chapter' : `Chapter ${chapterNumber.toLocaleString()}`)}</h1>
                            <div className="reader-chapter-meta"><span>{approximateWordCount && !isBlankPreview ? "About " : ""}{chapterWordCountLabel(previewWordCount)}</span></div>
                            </div>
                            {(notice.rating || notice.warnings.length > 0 || notes.length > 0) && <section aria-label="Preview of the reader notice" className="mx-auto my-5 max-w-prose rounded-lg border border-current px-4 py-3 text-sm">
                                <p className="font-semibold">Reader notice preview</p>
                                <p className="mt-1">This is a preview of the notice readers can see before continuing.</p>
                                {notice.rating && <p className="mt-2 font-semibold">Age rating: {releaseRatingLabel(notice.rating)}</p>}
                                {notice.warnings.length > 0 && <ul aria-label="Content warnings" className="mt-2 list-disc space-y-1 pl-4 font-semibold">{notice.warnings.map((warning, index) => <li key={index}>{displayContentWarning(warning)}</li>)}</ul>}
                                {notes.map(note => <div key={note.label} className="mt-2">
                                    <p className="font-semibold">{note.label}</p>
                                    <p dir="auto" className="text-start whitespace-pre-wrap [overflow-wrap:anywhere]">{note.text}</p>
                                </div>)}
                            </section>}
                            {isBlankPreview ? <p className="text-sm">This draft has no chapter content yet.</p> :
                                <div ref={previewProseRef} className="ww-prose reader-copy reader-font-literary">
                                    {domToReact(previewNodes, options)}
                                </div>}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export const ChapterEditorPage: React.FC<ChapterEditorPageProps> = ({ currentUser, bookId, chapterId: initialChapterId, onUserUpdate }) => {
    const { trackEvent } = useAnalytics();
    const { triggerFeedback } = useFeedback();
    const [chapterId, setChapterId] = useState(() =>
        initialChapterId === 'new'
            ? (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'ch_' + Math.random().toString(36).substring(2, 11) + Date.now().toString(36))
            : initialChapterId
    );
    const book = currentUser.writtenBooks?.find(b => b?.id === bookId);
    const isNewChapter = initialChapterId === 'new' && !book?.chapters.some(c => c.id === chapterId);
    const chapter = isNewChapter ? null : book?.chapters.find(c => c.id === chapterId);
    const hasKnownChapterVisibility = isNewChapter || (chapter && ['draft', 'scheduled', 'published'].includes(chapter.status));
    const canReviewVisibility = hasKnownChapterVisibility && (book?.publicationStatus === 'draft' || book?.publicationStatus === 'published');

    const [title, setTitle] = useState(typeof chapter?.title === 'string' ? chapter.title : '');
    const [content, setContent] = useState(chapter?.content || '');
    const [isLoadingContent, setIsLoadingContent] = useState(!isNewChapter && !!chapterId && chapterId !== 'new');
    const showChapterSkeleton = useDelayedFlag(isLoadingContent);
    const [contentLoadError, setContentLoadError] = useState('');
    const [contentLoadAttempt, setContentLoadAttempt] = useState(0);
    const [contentWarnings, setContentWarnings] = useState<ContentWarning[]>(chapter?.contentWarnings || []);
    const [disclaimerNote, setDisclaimerNote] = useState(chapter?.disclaimerNote || '');
    const [authorNotePasteWarning, setAuthorNotePasteWarning] = useState(false);
    const contentWarningsRef = useRef<ContentWarning[]>(chapter?.contentWarnings || []);
    const disclaimerNoteRef = useRef(chapter?.disclaimerNote || '');
    const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved'>('saved');
    const [publishState, setPublishState] = useState<'idle' | 'publishing'>('idle');
    const [saveError, setSaveError] = useState('');
    const [retryingSaveBanner, setRetryingSaveBanner] = useState(false);
    const expectedRevisionRef = useRef(chapter?.editRevision ?? 0);
    const conflictRef = useRef(false);
    const [serverDraft, setServerDraft] = useState<Chapter | null>(null);
    const [keptDeviceCopy, setKeptDeviceCopy] = useState<{ title: string; content: string } | null>(null);
    const keptDeviceDownload = useRef<HTMLButtonElement>(null);
    const returnToKeptDeviceCopy = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        const trigger = returnToKeptDeviceCopy.current;
        returnToKeptDeviceCopy.current = null;
        if (!keptDeviceCopy || !trigger || (document.activeElement !== trigger && document.activeElement !== document.body)) return;
        const target = keptDeviceDownload.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [keptDeviceCopy]);
    const [serverDraftError, setServerDraftError] = useState('');
    const [serverCopyError, setServerCopyError] = useState(false);
    const [readingServerDraft, setReadingServerDraft] = useState(false);
    const [resolvingServerDraft, setResolvingServerDraft] = useState(false);
    const resolvingServerDraftRef = useRef(false);
    const [sessionNotice, setSessionNotice] = useState('');
    const [sessionExportStarted, setSessionExportStarted] = useState<boolean | null>(null);
    const [pendingExit, setPendingExit] = useState<{ path: string; replaceEntryId?: string } | null>(null);
    const [exitError, setExitError] = useState('');
    const [exitExportNotice, setExitExportNotice] = useState('');
    const [exitManualCopy, setExitManualCopy] = useState(false);
    const [discardConfirmed, setDiscardConfirmed] = useState(false);
    const requestExit = React.useCallback((destination: string, replaceEntryId?: string) => {
        // Discard consent belongs to one prompt, not the whole editor session.
        setDiscardConfirmed(false);
        setExitExportNotice('');
        setExitManualCopy(false);
        setPendingExit({ path: destination, replaceEntryId });
    }, []);
    const returnToManuscriptAfterExit = useRef(false);
    const keepEditing = React.useCallback(() => {
        const focusManuscript = returnToManuscriptAfterExit.current;
        returnToManuscriptAfterExit.current = false;
        setDiscardConfirmed(false);
        setPendingExit(null);
        if (focusManuscript) requestAnimationFrame(() => {
            document.querySelector<HTMLElement>('.ww-editor-stage .rte-content[contenteditable="true"]')
                ?.focus({ preventScroll: true });
        });
    }, []);
    const exitDialogRef = useDialog(pendingExit !== null, keepEditing);
    const [publicationImpact, setPublicationImpact] = useState<api.PublicationImpact | null>(null);
    const impactVersionRef = useRef(-1);
    const publicationReviewAttempt = useRef(0);
    const [reviewLoading, setReviewLoading] = useState(false);
    const [reviewError, setReviewError] = useState('');
    const [releaseConfirmed, setReleaseConfirmed] = useState(false);
    const isSavingRef = useRef(false);
    const queuedSaveRef = useRef<{ status: 'draft' | 'published' | 'preserve'; content: string; title: string } | null>(null);
    const editVersionRef = useRef(0);
    const saveSucceededRef = useRef(true);
    const releaseNavigationRef = useRef<(() => void) | null>(null);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [isFocusMode, setIsFocusMode] = useState(false);
    const [sideTab, setSideTab] = useState<'details' | 'notes'>('details');
    const rememberedNotesScopes = useRef(new Map<string, 'chapter' | 'story'>());
    const [chapterSearch, setChapterSearch] = useState('');
    const [chapterSearchPasteWarning, setChapterSearchPasteWarning] = useState(false);
    const manuscriptQueryLimit = 200;
    const [composingChapterQuery, setComposingChapterQuery] = useState<string | null>(null);
    const composingChapterSearch = useRef(false);
    const [manuscriptNotice, setManuscriptNotice] = useState('');
    const [manualManuscriptPanel, setManualManuscriptPanel] = useState<'desktop' | 'mobile' | null>(null);
    const [copyingManuscript, setCopyingManuscript] = useState(false);
    const manuscriptCopyInFlight = useRef(false);
    const manuscriptCopyOrigin = useRef<{ trigger: HTMLButtonElement; focusAtStart: Element | null; keyboard: boolean } | null>(null);
    useLayoutEffect(() => {
        const origin = manuscriptCopyOrigin.current;
        if (!origin || copyingManuscript) return;
        const { trigger, focusAtStart, keyboard } = origin;
        manuscriptCopyOrigin.current = null;
        const active = document.activeElement;
        if (active !== trigger && active !== focusAtStart) return;
        const section = trigger.closest('.ww-editor-detail-section');
        const manualField = section?.querySelector<HTMLTextAreaElement>('[data-manuscript-manual-copy]');
        if (manualField?.getClientRects().length) {
            manualField.scrollIntoView({ block: 'center', behavior: 'instant' });
            if (keyboard) {
                manualField.focus({ preventScroll: true });
                manualField.select();
            }
            return;
        }
        if (manuscriptNotice !== 'Chapter copied with paragraph breaks.' || active !== trigger) return;
        const panel = trigger.closest<HTMLElement>('.ww-editor-details-rail, .ww-editor-mobile-sheet');
        const receipt = section?.querySelector<HTMLElement>('[data-manuscript-copy-notice]');
        if (!panel || !receipt) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const bottom = top + panel.clientHeight;
        const buttonTop = trigger.getBoundingClientRect().top;
        const receiptBottom = receipt.getBoundingClientRect().bottom;
        const shift = buttonTop < top || receiptBottom - buttonTop > panel.clientHeight - 8
            ? buttonTop - top - 4 : Math.max(0, receiptBottom - bottom + 4);
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [copyingManuscript, manualManuscriptPanel, manuscriptNotice]);
    const [mobilePanel, setMobilePanel] = useState<'chapters' | 'details' | 'notes' | null>(null);
    const [isPublishReviewOpen, setIsPublishReviewOpen] = useState(false);
    const reviewPreviewTrigger = useRef<HTMLButtonElement>(null);
    const releaseRefreshButton = useRef<HTMLButtonElement>(null);
    const releaseReviewHeading = useRef<HTMLHeadingElement>(null);
    const keyboardReleaseRefresh = useRef<HTMLButtonElement | null>(null);
    const releaseStatusLink = useRef<HTMLAnchorElement>(null);
    const focusReleaseStatus = useRef(false);
    const [releaseUnconfirmed, setReleaseUnconfirmed] = useState(false);
    const releaseExpiredFromInside = useRef(false);
    const reviewCharactersTrigger = useRef<HTMLButtonElement>(null);
    const [confirmScheduleCancellation, setConfirmScheduleCancellation] = useState(false);
    const [scheduleCancellationPending, setScheduleCancellationPending] = useState(false);
    const [scheduleCancellationError, setScheduleCancellationError] = useState('');
    const [isPublishedComparisonOpen, setIsPublishedComparisonOpen] = useState(false);
    const mobilePublishedComparisonTrigger = useRef<HTMLButtonElement | null>(null);
    const [artworkConfirmed, setArtworkConfirmed] = useState(false);
    const closePublicationReview = () => {
        publicationReviewAttempt.current++;
        keyboardReleaseRefresh.current = null;
        setIsPublishReviewOpen(false);
        setReviewLoading(false);
        setReviewError('');
        setReleaseUnconfirmed(false);
        focusReleaseStatus.current = false;
    };
    const publishDialogRef = useDialog(isPublishReviewOpen, closePublicationReview, publishState !== 'publishing');
    useLayoutEffect(() => {
        const button = reviewCharactersTrigger.current;
        const pane = publishDialogRef.current;
        if (isPublishReviewOpen && publishState === 'publishing' && button && pane) {
            revealPlanningFieldFeedback(button, 'editor-release-publishing', { element: pane, stickyStart: ':scope > header' });
        }
    }, [isPublishReviewOpen, publishDialogRef, publishState]);
    useLayoutEffect(() => {
        if (!isPublishReviewOpen || !releaseUnconfirmed || publishState === 'publishing' || !focusReleaseStatus.current) return;
        focusReleaseStatus.current = false;
        const link = releaseStatusLink.current;
        const pane = publishDialogRef.current;
        link?.focus({ preventScroll: true });
        if (link && pane) {
            revealPlanningFieldFeedback(link, 'editor-release-review-error', { element: pane, stickyStart: ':scope > header', inset: 4 });
        }
    }, [isPublishReviewOpen, publishDialogRef, publishState, releaseUnconfirmed]);
    React.useLayoutEffect(() => {
        if (!isPublishReviewOpen || reviewLoading || publicationImpact || !releaseExpiredFromInside.current) return;
        releaseExpiredFromInside.current = false;
        releaseRefreshButton.current?.focus({ preventScroll: true });
    }, [isPublishReviewOpen, reviewLoading, publicationImpact]);
    useLayoutEffect(() => {
        if (!isPublishReviewOpen || reviewLoading) return;
        const trigger = keyboardReleaseRefresh.current;
        keyboardReleaseRefresh.current = null;
        if (!trigger || !publicationImpact || (document.activeElement !== trigger && document.activeElement !== document.body)) return;
        const heading = releaseReviewHeading.current;
        heading?.focus({ preventScroll: true });
        if (publishDialogRef.current) publishDialogRef.current.scrollTop = 0;
    }, [isPublishReviewOpen, reviewLoading, publicationImpact, publishDialogRef]);
    const focusChapterSearchOnOpen = useRef(false);
    const desktopChapterSearchOrigin = useRef<HTMLElement | null>(null);
    const showActiveChapterOnOpen = useRef(false);
    const mobileDialogRef = useDialog(mobilePanel !== null, () => setMobilePanel(null));
    useEffect(() => {
        if (mobilePanel !== 'chapters' || !showActiveChapterOnOpen.current) return;
        showActiveChapterOnOpen.current = false;
        const list = mobileDialogRef.current?.querySelector<HTMLElement>('.ww-editor-chapter-list');
        const active = list?.querySelector<HTMLElement>('button[aria-current="page"]:not([hidden])');
        if (!list || !active) return;
        const bounds = list.getBoundingClientRect();
        const row = active.getBoundingClientRect();
        if (row.top >= bounds.top && row.bottom <= bounds.bottom) return;
        list.scrollTop += row.top - bounds.top - (list.clientHeight - row.height) / 2;
    }, [mobilePanel, mobileDialogRef]);
    const [deviceDownloadFeedback, setDeviceDownloadFeedback] = useState<{key: string; notice: string} | null>(null);
    const [localRecovery, setLocalRecovery] = useState<{ key: string; title: string; content: string; contentWarnings: ContentWarning[]; disclaimerNote: string; baseRevision?: number } | null>(null);
    const [localDraftSaved, setLocalDraftSaved] = useState(false);
    const recoveredDraftKeyRef = useRef<string | null>(null);
    const [discardDeviceCopyTarget, setDiscardDeviceCopyTarget] = useState<typeof localRecovery>(null);
    const [discardDeviceCopyError, setDiscardDeviceCopyError] = useState('');
    const draftPrefix = `ww:writer-draft:${currentUser.id}:${bookId}:${initialChapterId}`;
    const [draftSessionId] = useState(() => manuscriptSessionId());
    const localDraftKey = `${draftPrefix}:${draftSessionId}`;
    const broadcastRef = useRef<BroadcastChannel | null>(null);
    useEffect(() => {
        if (typeof BroadcastChannel === 'undefined') return;
        const channel = new BroadcastChannel(`ww:chapter:${currentUser.id}:${bookId}:${chapterId}`);
        broadcastRef.current = channel;
        channel.onmessage = event => {
            if (event.data?.sessionId !== draftSessionId && Number(event.data?.revision) > expectedRevisionRef.current) {
                setSessionNotice('Another session saved this chapter. Compare its draft before replacing it.');
            }
        };
        return () => { channel.close(); broadcastRef.current = null; };
    }, [currentUser.id, bookId, chapterId, draftSessionId]);
    useEffect(() => {
        const blocked = (event: Event) => {
            setExitError('Save online, keep a verified device draft, or explicitly discard your changes before leaving.');
            const target = (event as Event & { blockedHistoryDestination?: BlockedHistoryDestination }).blockedHistoryDestination;
            requestExit(target?.path || `/write/book/${encodeURIComponent(bookId)}/manage`, target?.entryId);
        };
        window.addEventListener('wordweft:navigation-blocked', blocked);
        return () => window.removeEventListener('wordweft:navigation-blocked', blocked);
    }, [bookId, requestExit]);

    useEffect(() => {
        const shortcuts = (event: KeyboardEvent) => {
            if (event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
            if (event.altKey || event.isComposing || event.keyCode === 229 || event.getModifierState('AltGraph') || event.ctrlKey === event.metaKey) return;
            if (event.shiftKey && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                if (event.repeat) return;
                // Focus mode removes both desktop rails. Move focus before the
                // focused rail control disappears, without disturbing a caret.
                if (document.activeElement?.closest('.ww-editor-chapter-rail, .ww-editor-details-rail')) {
                    const title = titleInputRef.current;
                    const bounds = title?.getBoundingClientRect();
                    if (title && !title.disabled && bounds && bounds.top >= 72 && bounds.bottom <= window.innerHeight) {
                        title.focus({ preventScroll: true });
                    } else {
                        manuscriptStage.current?.focus({ preventScroll: true });
                    }
                }
                setIsFocusMode(value => !value);
            }
            if (!event.shiftKey && event.key.toLowerCase() === 'j') {
                event.preventDefault();
                if (event.repeat) return;
                const chapterSearch = manuscriptStage.current?.closest('.ww-editor-shell')
                    ?.querySelector<HTMLInputElement>('.ww-editor-chapter-rail .ww-editor-chapter-search input');
                // The visible desktop search can be used without covering the manuscript.
                if (chapterSearch?.getClientRects().length) {
                    const previous = document.activeElement;
                    if (previous instanceof HTMLElement && previous !== chapterSearch && previous.closest('.ww-editor-shell')) {
                        desktopChapterSearchOrigin.current = previous;
                    }
                    chapterSearch.focus();
                } else {
                    focusChapterSearchOnOpen.current = true;
                    setMobilePanel('chapters');
                }
            }
        };
        window.addEventListener('keydown', shortcuts);
        return () => window.removeEventListener('keydown', shortcuts);
    }, []);

    useEffect(() => {
        if (saveState !== 'saved' && !releaseNavigationRef.current) {
            releaseNavigationRef.current = lockNavigation('This chapter has unsaved changes. Save or retry before leaving the editor.');
        } else if (saveState === 'saved' && releaseNavigationRef.current) {
            releaseNavigationRef.current();
            releaseNavigationRef.current = null;
        }
    }, [saveState]);
    useEffect(() => () => releaseNavigationRef.current?.(), []);

    useEffect(() => {
        const sync = () => setIsOnline(navigator.onLine);
        window.addEventListener('online', sync);
        window.addEventListener('offline', sync);
        try {
            const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => !!key && (key === draftPrefix || key.startsWith(draftPrefix + ':')));
            const candidates = keys.map(key => ({ ...JSON.parse(localStorage.getItem(key) || 'null'), key })).filter(item => typeof item.title === 'string' && typeof item.content === 'string');
            candidates.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
            if (candidates[0]) setLocalRecovery(candidates[0]);
        } catch { /* Recovery is offered only after a draft copy can be read. */ }
        return () => { window.removeEventListener('online', sync); window.removeEventListener('offline', sync); };
    }, [localDraftKey]);

    useEffect(() => {
        let isMounted = true;
        if (!isNewChapter && chapterId && chapterId !== 'new') {
            setIsLoadingContent(true);
            setContentLoadError('');
            api.getChapterEditSession(bookId, chapterId)
                .then(result => {
                    if (!isMounted) return;
                    if (!isChapterManuscript(result, chapterId)) {
                        throw new Error('WordWeft could not verify the saved manuscript for this chapter. Retry before editing.');
                    }
                    setContent(result.content);
                    setTitle(typeof result.title === 'string' ? result.title : '');
                    expectedRevisionRef.current = result.editRevision ?? 0;
                    contentWarningsRef.current = result.contentWarnings || [];
                    disclaimerNoteRef.current = result.disclaimerNote || '';
                    setContentWarnings(contentWarningsRef.current);
                    setDisclaimerNote(disclaimerNoteRef.current);
                })
                .catch(err => {
                    console.error("Failed to load chapter content:", err);
                    if (isMounted) setContentLoadError(err instanceof Error ? err.message : 'The chapter could not be loaded.');
                })
                .finally(() => {
                    if (isMounted) setIsLoadingContent(false);
                });
        }
        return () => {
            isMounted = false;
        };
    }, [bookId, chapterId, contentLoadAttempt]);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [previewPassageIndex, setPreviewPassageIndex] = useState<number | undefined>();
    const previewPlaceRef = useRef<{ range: Range | null; x: number; y: number; stageTop: number; keyboardTrigger?: HTMLButtonElement } | null>(null);
    const openPreview = (event?: React.MouseEvent<HTMLButtonElement>) => {
        const selection = window.getSelection();
        const prose = document.querySelector('.rte-content');
        const anchor = selection?.anchorNode;
        const current = anchor instanceof Element ? anchor.closest(PREVIEW_PASSAGE_SELECTOR) : anchor?.parentElement?.closest(PREVIEW_PASSAGE_SELECTOR);
        const passages = Array.from(prose?.querySelectorAll(PREVIEW_PASSAGE_SELECTOR) || []);
        const stage = prose?.closest('.ww-editor-stage');
        const stageBounds = stage?.getBoundingClientRect();
        const toolbarBounds = stage?.querySelector('.rte-toolbar')?.getBoundingClientRect();
        const dock = stage?.closest('.ww-editor-shell')?.querySelector('.ww-editor-mobile-tools');
        const top = Math.max(0, stageBounds?.top ?? 0, toolbarBounds?.bottom ?? 0);
        const bottom = Math.min(window.innerHeight, stageBounds?.bottom ?? Infinity,
            dock?.getClientRects().length ? dock.getBoundingClientRect().top : Infinity);
        const isVisiblePassage = (element: Element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.height > 0 && bounds.bottom > top && bounds.top < bottom;
        };
        const caretIndex = current ? passages.indexOf(current) : -1;
        const visible = passages.findIndex(isVisiblePassage);
        // Scrolling without moving the writing caret should preview the passage
        // on screen, not the old cursor location far above or below the viewport.
        setPreviewPassageIndex(current && caretIndex >= 0 && isVisiblePassage(current)
            ? caretIndex : visible >= 0 ? visible : undefined);
        previewPlaceRef.current = { range: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null, x: window.scrollX, y: window.scrollY, stageTop: document.querySelector('.ww-editor-stage')?.scrollTop || 0, keyboardTrigger: event?.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : undefined };
        setIsPreviewOpen(true);
    };
    const closePreview = () => {
        setIsPreviewOpen(false);
        if (isPublishReviewOpen) {
            requestAnimationFrame(() => reviewPreviewTrigger.current?.focus({ preventScroll: true }));
            return;
        }
        requestAnimationFrame(() => {
            const place = previewPlaceRef.current; if (!place) return;
            window.scrollTo(place.x, place.y); const stage = document.querySelector('.ww-editor-stage'); if (stage) stage.scrollTop = place.stageTop;
            try { if (place.range?.startContainer.isConnected) { const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(place.range); } } catch {}
            if (place.keyboardTrigger?.isConnected) place.keyboardTrigger.focus({ preventScroll: true });
        });
    };
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [showDemoModal, setShowDemoModal] = useState(false);
    const demoDismissedRef = useRef(false);
    const [smartPasteContent, setSmartPasteContent] = useState<string | null>(null);
    const [showSmartPasteToast, setShowSmartPasteToast] = useState(false);
    const [smartPastedCharacters, setSmartPastedCharacters] = useState<Character[]>([]);
    const [isReviewOpen, setIsReviewOpen] = useState(false);
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const mobileScannerTrigger = useRef<HTMLButtonElement | null>(null);
    const closeScanner = () => {
        const trigger = mobileScannerTrigger.current;
        mobileScannerTrigger.current = null;
        setIsScannerOpen(false);
        if (trigger) requestAnimationFrame(() => {
            if (trigger.isConnected && document.activeElement === document.body) trigger.focus({ preventScroll: true });
        });
    };

    const [pendingPublish, setPendingPublish] = useState<{content: string, title: string} | null>(null);
    const [showPublishSuccess, setShowPublishSuccess] = useState(false);
    const publishSuccessRef = useDialog(showPublishSuccess, () => setShowPublishSuccess(false));
    const publishSuccessPresent = usePresence(showPublishSuccess);
    const [publishedChapterTitle, setPublishedChapterTitle] = useState('');
    const [publishedChapterId, setPublishedChapterId] = useState<string | null>(null);
    const [isChapterShareOpen, setIsChapterShareOpen] = useState(false);
    const [isScheduleOpen, setIsScheduleOpen] = useState(false);
    const scheduleDraftReceipt = useRef<{ owner: string; bookId: string; chapterId: string; version: number; revision: number; snapshot: string } | null>(null);
    const closeSchedule = () => { scheduleDraftReceipt.current = null; setIsScheduleOpen(false); };
    const [isVersionHistoryOpen, setIsVersionHistoryOpen] = useState(false);
    const titleInputRef = useRef<HTMLTextAreaElement>(null);
    const manuscriptStage = useRef<HTMLElement>(null);
    const returnToManuscriptAfterTour = useRef(false);
    useEffect(() => {
        if (showDemoModal || !returnToManuscriptAfterTour.current) return;
        const frame = requestAnimationFrame(() => {
            returnToManuscriptAfterTour.current = false;
            const stage = manuscriptStage.current;
            const manuscript = stage?.querySelector<HTMLElement>('.rte-content[contenteditable="true"]');
            // Finishing the tour should let writers type immediately rather
            // than landing on a non-editable scroll container.
            (manuscript ?? stage)?.focus();
        });
        return () => cancelAnimationFrame(frame);
    }, [showDemoModal]);
    const retryChapterLoadButton = useRef<HTMLButtonElement>(null);
    const restoreLoadFocus = useRef<string | null>(null);
    const loadIdentity = JSON.stringify([currentUser.id, bookId, chapterId]);
    const pendingDeviceCopyFocus = useRef<{ identity: string; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        if (localRecovery || !pendingDeviceCopyFocus.current) return;
        const { identity, trigger } = pendingDeviceCopyFocus.current;
        pendingDeviceCopyFocus.current = null;
        const target = (contentLoadError ? retryChapterLoadButton.current : titleInputRef.current) ?? manuscriptStage.current;
        if (identity !== loadIdentity || !target || (document.activeElement !== document.body && document.activeElement !== trigger)) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        if (bounds.top < 90 || bounds.bottom > window.innerHeight - 68) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [localRecovery, loadIdentity, contentLoadError]);
    useLayoutEffect(() => {
        if (isLoadingContent || !restoreLoadFocus.current) return;
        const identity = restoreLoadFocus.current;
        restoreLoadFocus.current = null;
        if (identity !== loadIdentity || document.activeElement !== manuscriptStage.current) return;
        const target = contentLoadError ? retryChapterLoadButton.current : titleInputRef.current;
        target?.focus();
    }, [isLoadingContent, contentLoadError, loadIdentity]);
    const attachTitleField = useCallback((element: HTMLTextAreaElement | null) => {
        titleInputRef.current = element;
        fitChapterTitle(element);
    }, []);

    useLayoutEffect(() => {
        const resize = () => fitChapterTitle(titleInputRef.current);
        resize();
        window.addEventListener('resize', resize);
        let active = true;
        document.fonts.ready.then(() => { if (active) resize(); });
        return () => { active = false; window.removeEventListener('resize', resize); };
    }, [title, isLoadingContent, isFocusMode]);

    // Show Demo Modal on first visit if not seen
    useEffect(() => {
        if (currentUser && currentUser.hasSeenWritingDemo === false && !demoDismissedRef.current) {
            setShowDemoModal(true);
        }
    }, [currentUser]);

    const handleCloseDemo = async () => {
        demoDismissedRef.current = true;
        setShowDemoModal(false);
        if (currentUser && currentUser.hasSeenWritingDemo === false) {
            try {
                const updatedUser = await api.markWritingDemoSeen();
                onUserUpdate(updatedUser);
            } catch (error) {
                console.error("Failed to mark writing demo as seen:", error);
            }
        }
    };

    // Mention System State
    const [characters, setCharacters] = useState<Character[]>([]);
    const castScope = JSON.stringify([currentUser.id, bookId]);
    const [castLoad, setCastLoad] = useState<{ scope: string; status: 'loading' | 'ready' | 'failed' }>(() => ({ scope: castScope, status: 'loading' }));
    const castAvailability = castLoad.scope === castScope ? castLoad.status : 'loading';
    const refreshScannerCast = useRef<() => void>(() => {});
    const charactersRef = useRef(characters); charactersRef.current = characters;
    const addingCharactersRef = useRef(false);
    const castMutationVersionRef = useRef(0);
    const castRequestRef = useRef(0);
    const [viewingCharacter, setViewingCharacter] = useState<Character | null>(null);

    const saveTimeoutRef = useRef<number | null>(null);

    const wordCount = useMemo(() => manuscriptWordCount(content), [content]);
    const displayWordCount = useMemo(() => {
        if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(content)
            || typeof Intl.Segmenter !== 'function') return null;
        const prose = manuscriptPlainText(content);
        let count = 0;
        for (const item of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(prose)) if (item.isWordLike) count++;
        return count > 0 ? count : null;
    }, [content]);
    const hasExportFootnotes = useMemo(() => {
        if (!content.includes('data-footnote')) return false;
        const containsFootnote = (nodes: DOMNode[]): boolean => nodes.some(node =>
            ('attribs' in node && node.name === 'span' && Boolean(node.attribs['data-footnote']?.trim()))
            || ('children' in node && containsFootnote(node.children as DOMNode[])));
        return containsFootnote(htmlToDOM(content));
    }, [content]);
    const hasExportLinks = useMemo(() => {
        if (!/<a(?=[\s>])/iu.test(content)) return false;
        const containsLink = (nodes: DOMNode[]): boolean => nodes.some(node =>
            ('attribs' in node && node.name === 'a' && Boolean(node.attribs.href?.trim()))
            || ('children' in node && containsLink(node.children as DOMNode[])));
        return containsLink(htmlToDOM(content));
    }, [content]);
    const hasExportIllustrations = useMemo(() => {
        if (!/<img(?=[\s/>])/iu.test(content)) return false;
        const containsImage = (nodes: DOMNode[]): boolean => nodes.some(node =>
            ('name' in node && node.name === 'img') || ('children' in node && containsImage(node.children as DOMNode[])));
        return containsImage(htmlToDOM(content));
    }, [content]);
    const chapterNumber = isNewChapter
        ? (book?.chapters.length || 0) + 1
        : Math.max(1, (book?.chapters.findIndex(c => c.id === chapterId) ?? 0) + 1);
    const chapterNumberUnconfirmed = Boolean(book?.studioChapterRosterIncomplete || (!isNewChapter && book && !book.chapters.some(chapter => chapter.id === chapterId)));
    const chapterNumberCaption = chapterNumberUnconfirmed ? 'Chapter number unconfirmed' : `Chapter ${chapterNumber.toLocaleString()}`;
    const chapterNumberBadge = (number: number) => chapterNumberUnconfirmed
        ? <span aria-label="Chapter number unconfirmed">?</span> : number.toLocaleString();

    useEffect(() => {
        let active = true;
        let verified = false;
        const setCastAvailability = (status: 'loading' | 'ready' | 'failed') => setCastLoad({ scope: castScope, status });
        setCastAvailability('loading');
        const refresh = () => {
            if (addingCharactersRef.current) return;
            if (!verified) setCastAvailability('loading');
            const request = ++castRequestRef.current; const version = castMutationVersionRef.current;
            const isLatest = () => active && request === castRequestRef.current;
            api.getCharactersByBookId(bookId).then(items => {
                if (!isLatest()) return;
                if (version !== castMutationVersionRef.current || addingCharactersRef.current) {
                    if (!verified) setCastAvailability('failed');
                    return;
                }
                verified = true;
                charactersRef.current = items;
                setCharacters(items);
                setCastAvailability('ready');
            }).catch(() => {
                if (isLatest() && !verified) setCastAvailability('failed');
            });
        };
        refreshScannerCast.current = refresh;
        const planningUpdated = (event: Event) => { if ((event as CustomEvent<{ bookId: string }>).detail?.bookId === bookId) refresh(); };
        refresh(); window.addEventListener('wordweft:planning-updated', planningUpdated);
        return () => {
            active = false; refreshScannerCast.current = () => {}; window.removeEventListener('wordweft:planning-updated', planningUpdated);
            if (saveTimeoutRef.current) {
                clearTimeout(saveTimeoutRef.current);
            }
        };
    }, [bookId, castScope]);

    useEffect(() => {
        const warnBeforeUnload = (event: BeforeUnloadEvent) => {
            if (saveState === 'saved') return;
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', warnBeforeUnload);
        return () => window.removeEventListener('beforeunload', warnBeforeUnload);
    }, [saveState]);

    const handleSave = async (status: 'draft' | 'published' | 'preserve', currentContent: string, currentTitle: string) => {
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        if (isLoadingContent) return; // Never save while loading initial chapter content
        if (contentLoadError) return;
        if (conflictRef.current) { saveSucceededRef.current = false; setSaveError('A newer server draft needs comparison. Your version is still here.'); return; }
        saveSucceededRef.current = false;
        if (!currentTitle.trim() && !currentContent.trim()) {
            if (status === 'published') setSaveError('Add a title or chapter content before publishing.');
            return;
        }

        if (isSavingRef.current) {
            const queued = queuedSaveRef.current;
            const priority = { preserve: 1, draft: 2, published: 3 } as const;
            queuedSaveRef.current = {
                status: queued && priority[queued.status] > priority[status] ? queued.status : status,
                content: currentContent,
                title: currentTitle,
            };
            setSaveState('unsaved');
            if (status === 'published') setPublishState('publishing');
            return;
        }

        const hasMatureWarnings = contentWarningsRef.current.some(w => ['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'].includes(w));
        if (status === 'published' && (hasMatureWarnings || book?.isMature || book?.ageRating === 'MATURE_18' || book?.ageRating === 'ADULT_21')) {
            if (!currentUser.dateOfBirth) {
                setSaveError('Add your date of birth in Profile Settings before publishing mature (18+/21+) content.');
                return;
            }
        }

        let finalTitle = currentTitle.trim();
        if (status === 'published' && !finalTitle) {
             const chapterIndex = isNewChapter
                ? (book?.chapters.length || 0) + 1
                : ((book?.chapters.findIndex(c => c.id === chapterId) ?? -1) + 1);
             finalTitle = `Chapter ${chapterIndex > 0 ? chapterIndex : 1}`;
             setTitle(finalTitle); // Instantly update input to show the auto-generated title
        }

        if (status === 'published' && smartPastedCharacters.length > 0 && !isReviewOpen) {
            setPendingPublish({ content: currentContent, title: finalTitle });
            setIsReviewOpen(true);
            return;
        }

        isSavingRef.current = true;
        const saveVersion = editVersionRef.current;
        if (status === 'published') setPublishState('publishing');
        setSaveState('saving');
        setSaveError('');

        try {
            if (status === 'published' && (!publicationImpact || impactVersionRef.current !== editVersionRef.current)) {
                throw new Error('Your draft changed. Review the complete release again before publishing.');
            }
            const updatedUser = status === 'published'
                ? await api.publishReviewed(bookId, chapterId, publicationImpact!.reviewToken)
                : await api.saveChapter(currentUser.id, bookId, chapterId, {
                title: finalTitle,
                content: currentContent,
                contentWarnings: contentWarningsRef.current,
                disclaimerNote: disclaimerNoteRef.current,
            }, status === 'draft' ? 'preserve' : status, expectedRevisionRef.current, status === 'draft');
            expectedRevisionRef.current = updatedUser.savedChapterRevision ?? expectedRevisionRef.current + 1;
            broadcastRef.current?.postMessage({ sessionId: draftSessionId, revision: expectedRevisionRef.current });
            onUserUpdate(updatedUser);

            saveSucceededRef.current = editVersionRef.current === saveVersion;
            setSaveState(saveSucceededRef.current ? 'saved' : 'unsaved');
            if (saveSucceededRef.current) {
                releaseNavigationRef.current?.();
                releaseNavigationRef.current = null;
                try { localStorage.removeItem(localDraftKey); if (recoveredDraftKeyRef.current) localStorage.removeItem(recoveredDraftKeyRef.current); recoveredDraftKeyRef.current = null; setLocalDraftSaved(false); } catch { /* A server save remains successful if local cleanup fails. */ }
                setLocalRecovery(null);
            }
            if (isNewChapter && saveSucceededRef.current && status !== 'published') {
                replaceHash(`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(chapterId)}/edit`);
            }

            if (status === 'published') {
                triggerFeedback('PUBLISH_FLOW');
                const savedChapterId = chapterId;
                setPublishedChapterTitle(finalTitle);
                setPublishedChapterId(savedChapterId);
                closePublicationReview();
                setPublicationImpact(null);
                setShowPublishSuccess(true);
            }
        } catch (error) {
            console.error("Failed to save chapter:", error);
            setSaveState('unsaved');
            if (status === 'published' && error instanceof api.UnconfirmedReleaseError) {
                focusReleaseStatus.current = document.activeElement === reviewCharactersTrigger.current;
                setReleaseUnconfirmed(true);
                setPublicationImpact(null);
                setReleaseConfirmed(false);
                setArtworkConfirmed(false);
            }
            if ((error as { status?: number }).status === 409) {
                setPublicationImpact(null);
                if (status !== 'published') { conflictRef.current = true; setSessionNotice('A newer server draft needs comparison. Your version is still in the editor.'); }
            }
            setSaveError(error instanceof Error && error.message ? error.message : 'The chapter could not be saved. Your text is still here—please retry.');
        } finally {
            isSavingRef.current = false;
            const queued = queuedSaveRef.current;
            queuedSaveRef.current = null;
            if (queued && !conflictRef.current) {
                void handleSave(queued.status, queued.content, queued.title);
            } else if (status === 'published') {
                setPublishState('idle');
            }
        }
    };

    const retrySaveFromBanner = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (retryingSaveBanner || isSavingRef.current) return;
        const button = event.currentTarget;
        const keyboard = event.detail === 0 && document.activeElement === button;
        setRetryingSaveBanner(true);
        try {
            await handleSave('preserve', content, title);
            if (saveSucceededRef.current && keyboard && document.activeElement === button) titleInputRef.current?.focus();
        } finally {
            setRetryingSaveBanner(false);
        }
    };

    const debouncedSave = (status: 'draft' | 'published' | 'preserve', newContent: string, newTitle: string) => {
        editVersionRef.current += 1;
        setPublicationImpact(null);
        setReleaseConfirmed(false);
        saveSucceededRef.current = false;
        setSaveState('unsaved');
        try {
            const verified = verifyDeviceDraft(localStorage, localDraftKey, { title: newTitle, content: newContent, contentWarnings: contentWarningsRef.current, disclaimerNote: disclaimerNoteRef.current, baseRevision: expectedRevisionRef.current, savedAt: new Date().toISOString() });
            localStorage.setItem(`ww:last-writing:${currentUser.id}`, JSON.stringify({ bookId, chapterId }));
            setLocalDraftSaved(verified);
        } catch { setLocalDraftSaved(false); }
        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
        }
        saveTimeoutRef.current = window.setTimeout(() => {
            if (!conflictRef.current) void handleSave(status, newContent, newTitle);
        }, 2000);
    }

       const handleContentChange = (newContent: string) => {
            setContent(newContent);
            debouncedSave('preserve', newContent, title);
        };


    const handleTitleChange = (newTitle: string) => {
        setTitle(newTitle);
        debouncedSave('preserve', content, newTitle);
    };

    const getSaveText = () => {
        if (isLoadingContent) return 'Loading chapter…';
        if (contentLoadError) return 'Chapter not loaded';
        if (!isOnline) {
            if (saveState === 'saved') return isNewChapter ? 'Offline · new private draft' : 'Offline · all changes saved';
            return localDraftSaved ? 'Offline · saved on this device' : 'Offline · changes unsaved';
        }
        switch (saveState) {
            case 'saving': return 'Saving…';
            case 'saved': return isNewChapter ? 'New private draft' : 'All changes saved';
            case 'unsaved': return saveError ? 'Save needs attention' : 'Unsaved changes';
        }
    };

    const storyStudioPath = `/write/book/${encodeURIComponent(bookId)}/manage`;
    const studioBackStarted = useRef(false);
    const navigateEditorExit = (path: string) => {
        if (path === storyStudioPath && !isNavigationLocked() && window.history.length > 1) {
            const previous = internalNavigationTrail(readHistoryState().wordWeftReturnTrail).at(-1);
            if (previous) {
                const origin = new URL(previous.url, window.location.origin);
                const tab = origin.searchParams.get('tab');
                if (origin.origin === window.location.origin && origin.pathname === storyStudioPath && (!tab || tab === 'chapters')) {
                    if (!studioBackStarted.current) {
                        studioBackStarted.current = true;
                        window.history.back();
                    }
                    return;
                }
            }
        }
        navigatePath(path);
    };

    const leaveEditor = async (path: string, focusManuscriptOnCancel = false) => {
        if (isSavingRef.current) return;
        if (isLoadingContent) {
            // The manuscript can't be edited during load, but the Studio back
            // link should still let writers leave a chapter stuck loading.
            if (path === storyStudioPath && saveState === 'saved') navigateEditorExit(path);
            return;
        }
        if (saveState !== 'saved') {
            await handleSave('preserve', content, title);
            if (!saveSucceededRef.current) {
                returnToManuscriptAfterExit.current = focusManuscriptOnCancel;
                requestExit(path);
                setExitError('The chapter was not saved online. Choose how to keep your changes before leaving.');
                return;
            }
        }
        navigateEditorExit(path);
    };

    const handleLargePaste = (pastedText: string) => {
        setSmartPasteContent(pastedText);
        setShowSmartPasteToast(true);
    };

    const handleAddCharacters = async (names: CharacterNameDraft[]) => {
        if (addingCharactersRef.current) throw new Error('Characters are already being added. Please wait.');
        addingCharactersRef.current = true;
        castMutationVersionRef.current++;
        const newlyAdded: Character[] = [];
        const failedNames: string[] = [];
        try {
            for (const candidate of names) {
                const known = [...charactersRef.current, ...newlyAdded];
                if (isExistingCharacterName(candidate.name, known)) continue;
                try {
                    const aliases = [...new Map((candidate.aliases || []).filter(alias => !isExistingCharacterName(alias, known)).map(alias => [characterNameKey(alias), alias])).values()];
                    const character = await api.createCharacter({ bookId, name: candidate.name.trim(), aliases, role: 'Secondary' });
                    newlyAdded.push(character);
                } catch {
                    failedNames.push(candidate.name);
                }
            }
            // A failed refresh must not turn a successful create into a failed save.
            // Merge the server's created profiles directly, including partial successes.
            castMutationVersionRef.current++;
            charactersRef.current = Array.from(new Map([...charactersRef.current, ...newlyAdded].map(character => [character.id, character])).values());
            setCharacters(charactersRef.current);
            setSmartPastedCharacters(previous => [...previous, ...newlyAdded]);
            if (failedNames.length) throw new Error(`Could not add ${failedNames.join(', ')}. ${newlyAdded.length ? 'Your other characters were added; retry the remaining names.' : 'Your draft is unchanged; please retry.'}`);
        } finally { addingCharactersRef.current = false; }
    };

    const executeDeferredPublish = () => {
        setIsReviewOpen(false);
        setSmartPastedCharacters([]); // clear out to avoid infinite loop
        if (pendingPublish) {
            handleSave('published', pendingPublish.content, pendingPublish.title);
            setPendingPublish(null);
        }
    };

    const cancelDeferredPublish = () => {
        setIsReviewOpen(false);
        setPendingPublish(null);
        if (isPublishReviewOpen) {
            requestAnimationFrame(() => reviewCharactersTrigger.current?.focus({ preventScroll: true }));
        }
    };

    const handleApplyReplacedHtml = (newHtml: string) => {
        setContent(newHtml);
        debouncedSave('preserve', newHtml, title);
    };

    const handleSchedule = async (scheduledAt: string) => {
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        if (isSavingRef.current) throw new Error('Wait for the current save to finish, then schedule again.');
        if (conflictRef.current) throw new Error('Compare the newer server draft before scheduling.');
        const readableContent = manuscriptPlainText(content);
        if (!readableContent) throw new Error('Add chapter content before scheduling it.');

        const finalTitle = title.trim() || `Chapter ${chapterNumber}`;
        if (!title.trim()) setTitle(finalTitle);
        const hasMatureWarnings = contentWarningsRef.current.some(w => ['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'].includes(w));
        if (hasMatureWarnings || book?.isMature || book?.ageRating === 'MATURE_18' || book?.ageRating === 'ADULT_21') {
            if (!currentUser.dateOfBirth) {
                throw new Error('Add your date of birth in Profile Settings before scheduling mature (18+/21+) content.');
            }
        }

        setSaveState('saving');
        setSaveError('');
        isSavingRef.current = true;
        const scheduleVersion = editVersionRef.current;
        const snapshot = JSON.stringify([finalTitle, content, contentWarningsRef.current, disclaimerNoteRef.current]);
        const receipt = scheduleDraftReceipt.current;
        let draftSaved = !!receipt && receipt.owner === currentUser.id && receipt.bookId === bookId && receipt.chapterId === chapterId
            && receipt.version === scheduleVersion && receipt.revision === expectedRevisionRef.current && receipt.snapshot === snapshot;
        scheduleDraftReceipt.current = null;
        try {
            if (!draftSaved) {
                const savedUser = await api.saveChapter(
                    currentUser.id,
                    bookId,
                    chapterId,
                    { title: finalTitle, content, contentWarnings: contentWarningsRef.current, disclaimerNote: disclaimerNoteRef.current },
                    'preserve',
                    expectedRevisionRef.current,
                );
                expectedRevisionRef.current = savedUser.savedChapterRevision ?? expectedRevisionRef.current + 1;
                draftSaved = true;
                onUserUpdate(savedUser);
            }
            const targetId = chapterId;
            if (!targetId) {
                throw new Error('The chapter was saved, but WordWeft could not identify it for scheduling.');
            }

            const updatedUser = await api.scheduleChapter(bookId, targetId, scheduledAt, expectedRevisionRef.current);
            expectedRevisionRef.current = updatedUser.savedChapterRevision ?? expectedRevisionRef.current + 1;
            broadcastRef.current?.postMessage({ sessionId: draftSessionId, revision: expectedRevisionRef.current });
            onUserUpdate(updatedUser);
            setChapterId(targetId);
            saveSucceededRef.current = scheduleVersion === editVersionRef.current;
            setSaveState(saveSucceededRef.current ? 'saved' : 'unsaved');
            if (saveSucceededRef.current) { releaseNavigationRef.current?.(); releaseNavigationRef.current = null; try { localStorage.removeItem(localDraftKey); } catch {} }
            if (isNewChapter) replaceHash(`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(targetId)}/edit`);
        } catch (failure) {
            if (draftSaved && scheduleVersion === editVersionRef.current && (failure as { status?: number }).status !== 409) {
                scheduleDraftReceipt.current = { owner: currentUser.id, bookId, chapterId, version: scheduleVersion, revision: expectedRevisionRef.current, snapshot };
                saveSucceededRef.current = true;
                setSaveState('saved');
                releaseNavigationRef.current?.();
                releaseNavigationRef.current = null;
                try { localStorage.removeItem(localDraftKey); } catch {}
                throw new Error('Your draft was saved, but WordWeft couldn’t confirm the release time.', { cause: failure });
            }
            setSaveState('unsaved');
            if ((failure as { status?: number }).status === 409) { conflictRef.current = true; setSessionNotice('A newer server draft needs comparison. Your version is still here.'); }
            throw failure;
        } finally {
            isSavingRef.current = false;
            const queued = queuedSaveRef.current;
            queuedSaveRef.current = null;
            if (queued) void handleSave('preserve', queued.content, queued.title);
        }
    };


    const openPublicationReview = async () => {
        if (!canReviewVisibility) return;
        const attempt = ++publicationReviewAttempt.current;
        setIsPublishReviewOpen(true); setArtworkConfirmed(false); setReleaseConfirmed(false); setPublicationImpact(null); setReviewLoading(true); setReviewError('');
        try {
            if (isSavingRef.current) throw new Error('Wait for the current save to finish, then refresh the release review.');
            await handleSave('preserve', content, title.trim() || `Chapter ${chapterNumber}`);
            if (attempt !== publicationReviewAttempt.current) return;
            if (!saveSucceededRef.current) throw new Error('Save this draft online before reviewing its release.');
            const version = editVersionRef.current;
            const impact = await api.getPublicationImpact(bookId, chapterId);
            if (attempt !== publicationReviewAttempt.current) return;
            if (version !== editVersionRef.current) throw new Error('Your draft changed. Refresh the review before publishing.');
            impactVersionRef.current = version; setPublicationImpact(impact);
        } catch (error) {
            if (attempt === publicationReviewAttempt.current) setReviewError(error instanceof Error ? error.message : 'Could not review this release.');
        } finally {
            if (attempt === publicationReviewAttempt.current) setReviewLoading(false);
        }
    };
    const compareDraftTrigger = useRef<HTMLButtonElement>(null);
    const comparisonHeading = useRef<HTMLHeadingElement>(null);
    const keyboardComparison = useRef(false);
    useEffect(() => {
        if (!serverDraft || !keyboardComparison.current) return;
        keyboardComparison.current = false;
        if (document.activeElement !== compareDraftTrigger.current && document.activeElement !== document.body) return;
        const heading = comparisonHeading.current;
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [serverDraft]);
    const rawServerDraftRevision: unknown = serverDraft?.editRevision;
    const parsedServerDraftRevision = typeof rawServerDraftRevision === 'string' && /^\d+$/.test(rawServerDraftRevision.trim())
        ? Number(rawServerDraftRevision) : rawServerDraftRevision;
    const confirmedServerDraftRevision = typeof parsedServerDraftRevision === 'number' &&
        Number.isSafeInteger(parsedServerDraftRevision) && parsedServerDraftRevision >= 0 ? parsedServerDraftRevision : null;
    const compareServerDraft = async () => {
        if (readingServerDraft) return;
        setReadingServerDraft(true);
        setServerCopyError(false);
        setServerDraftError('');
        setServerDraft(null);
        try {
            const result = await api.getChapterEditSession(bookId, chapterId);
            if (!isChapterManuscript(result, chapterId)) {
                throw new Error('WordWeft could not verify the server manuscript for this chapter. Your draft is unchanged.');
            }
            setServerDraft(result);
        }
        catch (error) { setServerDraftError(error instanceof Error ? error.message : 'Could not load the server draft. Your draft is still here.'); }
        finally { setReadingServerDraft(false); }
    };
    const keepDeviceDraft = (key = localDraftKey) => {
        let verified = false;
        try { verified = verifyDeviceDraft(localStorage, key, { title, content, contentWarnings, disclaimerNote, baseRevision: expectedRevisionRef.current, savedAt: new Date().toISOString() }); } catch {}
        setLocalDraftSaved(verified);
        return verified;
    };
    const finishExit = (discard = false) => {
        if (!pendingExit || (discard && !discardConfirmed)) return;
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        queuedSaveRef.current = null;
        if (discard) { try { localStorage.removeItem(localDraftKey); } catch {} }
        releaseNavigationRef.current?.(); releaseNavigationRef.current = null;
        // A blocked browser traversal already moved the history index. Restore that
        // entry in place so the next Back cannot reopen the editor unintentionally.
        if (pendingExit.replaceEntryId !== undefined) {
            navigatePath(pendingExit.path, pendingExit.replaceEntryId === window.history.state?.wordWeftEntryId);
        } else navigateEditorExit(pendingExit.path);
    };
    const manuscriptCopyTitle = (value: string) => value.trim() || (chapterNumberUnconfirmed ? 'Untitled chapter' : chapterNumberCaption);
    const formattedManuscript = (title: string, content: string) => {
        const escapeText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        const header = `<!doctype html><meta charset="utf-8"><title>${escapeText(title)}</title><h1 dir="auto">${escapeText(title)}</h1>`;
        if (!content.includes('data-footnote')) return header + content;

        const manuscript = document.createElement('template');
        manuscript.innerHTML = content;
        const notes = Array.from(manuscript.content.querySelectorAll<HTMLElement>('span[data-footnote]')).flatMap((marker, index) => {
            const note = marker.dataset.footnote?.trim();
            if (!note) return [];
            const number = readerFootnoteNumber(marker.dataset.footnoteIndex, marker.textContent ?? '', index + 1);
            const id = `wordweft-export-footnote-${index + 1}`;
            const link = document.createElement('a');
            link.setAttribute('href', `#${id}`);
            link.setAttribute('aria-label', `Footnote ${number}`);
            link.textContent = String(number);
            const sup = document.createElement('sup');
            sup.append(link);
            marker.replaceChildren(sup);
            return [`<li id="${id}" value="${number}" tabindex="-1" dir="auto" style="white-space:pre-wrap">${escapeText(note)}</li>`];
        });
        const footnotes = notes.length ? `<section aria-labelledby="wordweft-export-footnotes"><h2 id="wordweft-export-footnotes">Footnotes</h2><ol>${notes.join('')}</ol></section>` : '';
        return header + (notes.length ? manuscript.innerHTML + footnotes : content);
    };
    const exportDraft = (format: 'html' | 'text' = 'html', snapshot = { title, content }) => {
        const { content } = snapshot;
        const title = manuscriptCopyTitle(snapshot.title);
        let url: string | undefined;
        try {
            const body = format === 'text' ? `${title}\n\n${manuscriptExportText(content)}` : formattedManuscript(title, content);
            const objectUrl = URL.createObjectURL(new Blob([body], { type: format === 'text' ? 'text/plain;charset=utf-8' : 'text/html;charset=utf-8' }));
            url = objectUrl;
            const link = document.createElement('a');
            link.href = objectUrl;
            const cleanedTitle = title.trim().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '');
            const filename = Array.from(cleanedTitle).slice(0, 70).join('') || 'wordweft-draft';
            link.download = `${filename}.${format === 'text' ? 'txt' : 'html'}`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
            setManuscriptNotice('Download requested. Check your browser’s downloads.');
            return true;
        } catch {
            if (url) URL.revokeObjectURL(url);
            setManuscriptNotice('Couldn’t start the download. Your draft is still here.');
            return false;
        }
    };
    const plainManuscript = () => `${manuscriptCopyTitle(title)}\n\n${manuscriptExportText(content)}`;
    const copyManuscript = async () => navigator.clipboard.writeText(plainManuscript());
    const copyManuscriptWithFeedback = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (manuscriptCopyInFlight.current) return;
        manuscriptCopyInFlight.current = true;
        setCopyingManuscript(true);
        setManuscriptNotice('Copying chapter…');
        setManualManuscriptPanel(null);
        const trigger = event.currentTarget;
        const origin = { trigger, focusAtStart: document.activeElement, keyboard: event.detail === 0 };
        const location = trigger.closest('.ww-editor-mobile-sheet') ? 'mobile' : 'desktop';
        try {
            await copyManuscript();
            manuscriptCopyOrigin.current = origin;
            setManuscriptNotice('Chapter copied with paragraph breaks.');
        } catch {
            manuscriptCopyOrigin.current = origin;
            setManuscriptNotice('Automatic copy wasn’t available. Copy the chapter text below manually, or download a copy.');
            setManualManuscriptPanel(location);
        }
        finally { manuscriptCopyInFlight.current = false; setCopyingManuscript(false); }
    };
    const sidebarKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'details' : event.key === 'End' ? 'notes' : sideTab === 'details' ? 'notes' : 'details';
        setSideTab(next);
        event.currentTarget.closest('[role=tablist]')?.querySelector<HTMLButtonElement>(`[data-sidebar-tab="${next}"]`)?.focus();
    };
    const cancelSchedule = async () => {
        if (isSavingRef.current) return;
        setScheduleCancellationError('');
        setScheduleCancellationPending(true);
        isSavingRef.current = true;
        try {
            const updated = await api.cancelChapterSchedule(bookId, chapterId, expectedRevisionRef.current);
            expectedRevisionRef.current = updated.savedChapterRevision ?? expectedRevisionRef.current + 1;
            onUserUpdate(updated);
            setConfirmScheduleCancellation(false);
        } catch (error) {
            setScheduleCancellationError(error instanceof Error ? error.message : 'Could not cancel the schedule.');
        } finally {
            setScheduleCancellationPending(false);
            isSavingRef.current = false;
            const queued = queuedSaveRef.current;
            queuedSaveRef.current = null;
            if (queued && !conflictRef.current) void handleSave('preserve', queued.content, queued.title);
        }
    };


    if (!book) return <section className="ww-manage-book-page ww-manage-empty" aria-labelledby="editor-missing-story">
        <h1 id="editor-missing-story">This story isn’t available in the editor.</h1>
        <p>Check that you’re using the right account, or choose another manuscript from your stories.</p>
        <a href="/write?view=stories" className="ww-studio-primary">Back to your stories</a>
    </section>;
    const storyPresentationTitle = getStoryDisplayTitle(book);

    const releaseNeedsBirthDate = !!publicationImpact &&
        ['MATURE_18', 'ADULT_21'].includes(publicationImpact.resultingAgeRating) && !currentUser.dateOfBirth;
    const publishNeedsText = !isLoadingContent && !contentLoadError && wordCount === 0;
    const titleBlock = <div className="ww-editor-title-block">
        <span>{chapterNumberCaption} · {chapter?.status === 'published' ? 'Published' : chapter?.status === 'scheduled' ? 'Scheduled' : hasKnownChapterVisibility ? 'Private draft' : 'Visibility unavailable'}</span>
        <textarea ref={attachTitleField} dir="auto" rows={1} value={title} onChange={event => handleTitleChange(event.target.value.replace(/[\r\n]+/g, ' '))} onPaste={event => {
            const raw = event.clipboardData.getData('text/plain');
            const singleLine = raw.replace(/[\r\n]+/g, ' ');
            if (singleLine === raw) return;
            event.preventDefault();
            const field = event.currentTarget;
            field.setRangeText(singleLine, field.selectionStart, field.selectionEnd, 'end');
            handleTitleChange(field.value);
        }} onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const field = manuscriptStage.current?.querySelector<HTMLElement>('.ProseMirror[contenteditable="true"]');
            if (field) {
                event.preventDefault();
                field.focus();
                requestAnimationFrame(() => {
                    if (!field.isConnected || document.activeElement !== field) return;
                    const toolbar = manuscriptStage.current?.querySelector('.rte-toolbar');
                    const tools = document.querySelector('.ww-editor-mobile-tools');
                    const viewport = window.visualViewport;
                    const top = Math.max(viewport?.offsetTop ?? 0, toolbar?.getBoundingClientRect().bottom ?? 0) + 8;
                    const end = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
                    const bottom = Math.min(end, tools?.getClientRects().length ? tools.getBoundingClientRect().top : end) - 8;
                    if (bottom <= top) return;
                    const selection = window.getSelection();
                    const caret = selection?.rangeCount && field.contains(selection.anchorNode)
                        ? selection.getRangeAt(0).getBoundingClientRect() : null;
                    const bounds = caret?.height ? caret : field.firstElementChild?.getBoundingClientRect();
                    if (!bounds) return;
                    const shift = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                });
            }
        }} placeholder="Untitled chapter" aria-label="Chapter title" disabled={isLoadingContent || !!contentLoadError} />
        {!canReviewVisibility && <p id="unknown-chapter-visibility-hint" className="mt-3 text-sm text-text-muted dark:text-dark-text-muted">Chapter visibility is unavailable. You can keep editing, but publishing is unavailable.</p>}
        {publishNeedsText && <p id="empty-chapter-publish-hint" className="mt-3 text-sm text-text-muted dark:text-dark-text-muted">Add chapter text before publishing.</p>}
    </div>;
    const manuscriptFooter = <footer className="ww-editor-manuscript-footer"><span>{displayWordCount !== null ? `About ${chapterWordCountLabel(displayWordCount)}` : chapterWordCountLabel(wordCount)}{chapterReadingTimeSuffix(displayWordCount ?? wordCount)}</span><span><LockKeyhole size={14} />{!hasKnownChapterVisibility ? 'Chapter visibility unavailable' : chapter?.status === 'published' ? 'Edits stay private until published' : chapter?.status === 'scheduled' ? 'Scheduled chapter · Not public yet' : 'Only you can see this draft'}</span></footer>;
    const normalizeManuscriptChapterSearch = (text: string) => text.trim().toLocaleLowerCase()
        .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
    const chapterQuery = normalizeManuscriptChapterSearch(chapterSearch);
    const searchedChapterNumber = chapterSearchNumber(chapterQuery);
    const explicitChapterNumber = !chapterNumberUnconfirmed && Number.isFinite(searchedChapterNumber)
        && /^(?:chapter\s+|#\s*)/u.test(chapterQuery);
    const matchesChapterLabel = (label: string, index: number) =>
        explicitChapterNumber ? searchedChapterNumber === index + 1
            : !chapterQuery || (!chapterNumberUnconfirmed && searchedChapterNumber === index + 1)
                || normalizeManuscriptChapterSearch(label).includes(chapterQuery);
    const matchesChapterSearch = (item: Pick<Chapter, 'title'>, index: number) =>
        matchesChapterLabel(editorChapterName(item.title, index, chapterNumberUnconfirmed), index);
    const manuscriptChapters = book.chapters.map(item =>
        item.id === chapterId && !isNewChapter && !isLoadingContent && !contentLoadError
            ? { ...item, title: title.trim() }
            : item
    );
    const newChapterTitle = title || 'Untitled chapter';
    const newChapterMatches = isNewChapter && matchesChapterLabel(newChapterTitle, chapterNumber - 1);
    const chapterAddressCounts = new Map<string, number>();
    for (const item of manuscriptChapters) {
        const address = typeof item.id === 'string' ? item.id.trim() : '';
        if (address) chapterAddressCounts.set(address, (chapterAddressCounts.get(address) ?? 0) + 1);
    }
    const chapterMatchCount = manuscriptChapters.filter(matchesChapterSearch).length + Number(newChapterMatches);
    const canFocusManuscriptMatch = !!chapterQuery && composingChapterQuery === null && !isLoadingContent && saveState !== 'saving' &&
        manuscriptChapters.some((item, index) => typeof item.id === 'string' && chapterAddressCounts.get(item.id.trim()) === 1 && matchesChapterSearch(item, index));
    const chapterNavigation = (pane: "desktop" | "mobile") => <><span className="ww-studio-eyebrow"><bdi dir="auto">{storyPresentationTitle}</bdi></span><h2>Manuscript</h2><div className="ww-editor-chapter-search"><Search size={15} aria-hidden="true" className="shrink-0" /><input type="text" role="searchbox" inputMode="search" className="[&::-webkit-search-cancel-button]:appearance-none" data-dialog-focus={focusChapterSearchOnOpen.current ? true : undefined} dir="auto" aria-label="Search manuscript chapters" placeholder="Find a chapter" value={composingChapterQuery ?? chapterSearch}
        maxLength={manuscriptQueryLimit} aria-describedby={[chapterSearchPasteWarning ? `editor-manuscript-paste-limit-${pane}` : null,
            chapterQuery ? `editor-manuscript-search-keys-${pane}` : null, chapterNumberUnconfirmed ? `editor-unconfirmed-number-${pane}` : null].filter(Boolean).join(" ") || undefined}
        onPaste={event => {
            const field = event.currentTarget;
            const pasted = event.clipboardData.getData('text/plain');
            const text = pasted.replace(/[\r\n]+/g, ' ');
            const start = field.selectionStart ?? field.value.length;
            const end = field.selectionEnd ?? start;
            if (field.value.length - (end - start) + text.length > manuscriptQueryLimit) {
                event.preventDefault();
                setChapterSearchPasteWarning(true);
                return;
            }
            if (text !== pasted) {
                event.preventDefault();
                field.setRangeText(text, start, end, 'end');
                setChapterSearchPasteWarning(false);
                if (composingChapterSearch.current) setComposingChapterQuery(field.value);
                else setChapterSearch(field.value);
            }
        }}
        onKeyDown={event => {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.nativeEvent.isComposing || composingChapterSearch.current || event.nativeEvent.keyCode === 229) {
                if (event.key === 'Escape') event.stopPropagation();
                return;
            }
            if (event.key === 'Escape' && (chapterSearch || chapterSearchPasteWarning)) {
                event.preventDefault();
                event.stopPropagation();
                if (event.repeat) return;
                if (chapterSearchPasteWarning) setChapterSearchPasteWarning(false);
                else setChapterSearch('');
                return;
            }
            if (event.key === 'Escape' && pane === 'desktop' && desktopChapterSearchOrigin.current?.isConnected) {
                event.preventDefault();
                event.stopPropagation();
                const previous = desktopChapterSearchOrigin.current;
                desktopChapterSearchOrigin.current = null;
                previous.focus({ preventScroll: true });
                return;
            }
            if (!chapterSearch.trim() || (event.key !== 'ArrowDown' && event.key !== 'Enter')) return;
            const rail = event.currentTarget.closest('.ww-editor-chapter-rail, .ww-editor-mobile-sheet');
            const match = rail?.querySelector<HTMLElement>('.ww-editor-chapter-list :is(a[href],button:not(:disabled)):not([hidden])');
            const target = match ?? rail?.querySelector<HTMLElement>('[data-unavailable-manuscript-chapter]:not([hidden])')
                ?? rail?.querySelector<HTMLElement>('[data-manuscript-search-result]');
            if (!target) return;
            event.preventDefault();
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: match ? 'nearest' : 'center', behavior: 'instant' });
        }}
        onCompositionStart={event => { composingChapterSearch.current = true; setComposingChapterQuery(event.currentTarget.value); }}
        onCompositionEnd={event => {
            if (!composingChapterSearch.current) { event.currentTarget.value = chapterSearch; return; }
            composingChapterSearch.current = false;
            setComposingChapterQuery(null);
            setChapterSearch(event.currentTarget.value);
        }}
        onBlur={() => { if (pane === 'desktop') desktopChapterSearchOrigin.current = null; }}
        onChange={event => { setChapterSearchPasteWarning(false); if (composingChapterSearch.current) setComposingChapterQuery(event.target.value); else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = chapterSearch; else setChapterSearch(event.target.value); }} />{(composingChapterQuery ?? chapterSearch) && <button type="button" aria-label="Clear manuscript chapter search" className="min-h-11 min-w-11 shrink-0 rounded px-1 text-xs font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
        composingChapterSearch.current = false;
        setComposingChapterQuery(null);
        setChapterSearchPasteWarning(false);
        setChapterSearch('');
        event.currentTarget.parentElement?.querySelector('input')?.focus({ preventScroll: true });
    }}>Clear</button>}</div>{chapterNumberUnconfirmed && <p id={`editor-unconfirmed-number-${pane}`} className="ww-editor-chapter-empty">Chapter numbers aren’t confirmed here. Search by title.</p>}{chapterSearchPasteWarning && <p id={`editor-manuscript-paste-limit-${pane}`} role="status" className="ww-editor-chapter-empty">Nothing was pasted. Manuscript search supports up to {manuscriptQueryLimit.toLocaleString()} characters.</p>}{chapterQuery && <p id={`editor-manuscript-search-keys-${pane}`} className="ww-editor-chapter-empty">{canFocusManuscriptMatch ? 'Press Enter or Down Arrow to focus the first matching chapter.' : 'Press Enter or Down Arrow to check these search results.'}</p>}<nav className="ww-editor-chapter-list" aria-label="Chapters">{manuscriptChapters.map((item, index) => {
        const active = item.id === chapterId;
        const busy = saveState === 'saving' || isLoadingContent;
        const hidden = !matchesChapterSearch(item, index);
        const address = typeof item.id === 'string' ? item.id.trim() : '';
        const addressAmbiguous = (chapterAddressCounts.get(address) ?? 0) > 1;
        if (!address || addressAmbiguous) {
            if (hidden) return null;
            return <div key={`unavailable-${index}`} className="ww-editor-current-draft focus-visible:outline focus-visible:outline-2" data-unavailable-manuscript-chapter tabIndex={-1}>
                <span className="ww-editor-chapter-number">{chapterNumberBadge(index + 1)}</span>
                <span><bdi dir="auto">{editorChapterName(item.title, index, chapterNumberUnconfirmed)}</bdi><small>{addressAmbiguous ? 'More than one chapter uses this address. This chapter can’t be opened.' : 'Chapter address unavailable'}</small></span>
            </div>;
        }
        const path = `/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(item.id)}/edit`;
        const unpublishedFlag: unknown = item.hasUnpublishedChanges;
        const hasNewEdits = unpublishedFlag === true || unpublishedFlag === 'true';
        const label = <><span className={`ww-editor-chapter-number ${item.status}`}>{item.status === 'published' ? <Check size={15} /> : chapterNumberBadge(index + 1)}</span><span><bdi dir="auto">{editorChapterName(item.title, index, chapterNumberUnconfirmed)}</bdi><small>{item.status === 'published' ? 'Published' : item.status === 'scheduled' ? 'Scheduled' : item.status === 'draft' ? 'Private draft' : 'Visibility unavailable'}{hasNewEdits ? ' · New edits' : ''}</small></span></>;
        return active || busy
            ? <button type="button" key={item.id} hidden={hidden} disabled={busy} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}
                title={active && pane === 'desktop' ? 'Return to the current chapter' : undefined}
                onClick={event => {
                    const revealCurrentManuscript = () => {
                        const target = (contentLoadError ? retryChapterLoadButton.current : titleInputRef.current) ?? manuscriptStage.current;
                        target?.focus({ preventScroll: true });
                        target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                    };
                    if (pane === 'mobile') {
                        setMobilePanel(null);
                        if (active && event.detail === 0) requestAnimationFrame(revealCurrentManuscript);
                        return;
                    }
                    if (active) revealCurrentManuscript();
                }}>{label}</button>
            : <a key={item.id} href={path} hidden={hidden} onClick={event => {
                if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                setMobilePanel(null);
                void leaveEditor(path, pane === 'mobile' && event.detail === 0 && document.activeElement === event.currentTarget);
            }}>{label}</a>;
    })}{newChapterMatches && <div className="ww-editor-current-draft" aria-current="location"><span className="ww-editor-chapter-number">{chapterNumberBadge(chapterNumber)}</span><span><bdi dir="auto">{newChapterTitle}</bdi><small>Private draft</small></span></div>}</nav>{chapterQuery && <p data-manuscript-search-result tabIndex={-1} className="ww-editor-chapter-empty focus-visible:outline focus-visible:outline-2" role="status">{chapterMatchCount > 0 ? `${chapterMatchCount.toLocaleString()} matching ${chapterMatchCount === 1 ? 'chapter' : 'chapters'}` : <>No matching chapters for <bdi dir="auto" className="[overflow-wrap:anywhere]">“{chapterSearch.trim()}”</bdi>.</>}</p>}{chapterQuery && chapterMatchCount === 0 && <button type="button"
        className="ww-editor-edit-manuscript-search min-h-11 rounded px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2"
        onClick={event => {
            const input = event.currentTarget.closest('.ww-editor-chapter-rail, .ww-editor-mobile-sheet')?.querySelector<HTMLInputElement>('.ww-editor-chapter-search input');
            input?.focus({ preventScroll: true });
            input?.select();
            input?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }}>Edit manuscript search</button>}<button className="ww-editor-new-chapter" disabled={saveState === 'saving' || isLoadingContent} onClick={event => {
            setMobilePanel(null);
            void leaveEditor(`/write/book/${encodeURIComponent(bookId)}/chapter/new/edit`, pane === 'mobile' && event.detail === 0);
        }}><Plus size={17} />New chapter</button><div className="ww-editor-rail-tools"><button type="button" title="Explore the writing studio and find its tools" onClick={() => setShowDemoModal(true)}><BookOpenText size={17} aria-hidden="true" />Writing tools tour</button><button type="button" title="Find repeated character names and link them to your cast" disabled={isLoadingContent || !!contentLoadError} onClick={event => { mobileScannerTrigger.current = pane === 'mobile' ? event.currentTarget : null; setIsScannerOpen(true); }}><Search size={17} aria-hidden="true" />Scan for characters</button><button type="button" title="Reference your characters, scenes, and private notes" onClick={() => setIsSidebarOpen(true)}><UsersRound size={17} aria-hidden="true" />Story guide</button></div></>;
    const hasMatureWarnings = contentWarnings.some(warning => matureWarnings.includes(warning));
    const unknownSavedWarningCount = contentWarnings.filter(warning => !Object.hasOwn(warningLabels, warning)).length;
    const scheduleNeedsProfile = !currentUser.dateOfBirth && (hasMatureWarnings || book.isMature || book.ageRating === 'MATURE_18' || book.ageRating === 'ADULT_21');
    const scheduleBlockingIndex = book.chapters.slice(0, chapterNumber - 1).findIndex(item => item.status !== 'published');
    const scheduleBlockingChapter = book.chapters[scheduleBlockingIndex];
    const scheduleBlockingNumber = scheduleBlockingIndex + 1;
    const scheduleBlockingTitle = typeof scheduleBlockingChapter?.title === 'string' ? decodeDisplayEntities(scheduleBlockingChapter.title).trim() : '';
    const scheduleBlockingNumberLabel = scheduleBlockingNumber.toLocaleString();
    const scheduleBlockingLabel = scheduleBlockingTitle ? `Chapter ${scheduleBlockingNumberLabel}: ${scheduleBlockingTitle}` : `Chapter ${scheduleBlockingNumberLabel}`;
    const scheduleBlockingStatusUnknown = !!scheduleBlockingChapter && scheduleBlockingChapter.status !== 'draft' && scheduleBlockingChapter.status !== 'scheduled';
    const scheduleBlockedReason = !canReviewVisibility ? 'The chapter visibility is unavailable. Check its status before scheduling.' : wordCount === 0 ? 'Add chapter content before scheduling.' : scheduleBlockingChapter
        ? scheduleBlockingStatusUnknown
            ? `WordWeft couldn’t confirm whether ${scheduleBlockingLabel} is published. Check that chapter before scheduling.`
            : `Publish ${scheduleBlockingLabel} before scheduling this chapter.`
        : scheduleNeedsProfile ? 'Add your date of birth in Profile Settings before scheduling mature (18+/21+) content.' : undefined;
    const leaveScheduleFor = (path: string) => { closeSchedule(); setMobilePanel(null); void leaveEditor(path); };
    const scheduleBlockedAction = !canReviewVisibility || wordCount === 0 ? undefined : scheduleBlockingChapter ? { label: `${scheduleBlockingStatusUnknown ? 'Check' : 'Open'} Chapter ${scheduleBlockingNumberLabel}`, onClick: () => leaveScheduleFor(`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(scheduleBlockingChapter.id)}/edit`) } : scheduleNeedsProfile ? { label: 'Open birthday settings', onClick: () => leaveScheduleFor('/edit-profile?section=preferences&focus=birthday') } : undefined;
    const chapterDetailsUnavailable = isLoadingContent || !!contentLoadError;
    const manuscriptMediaCopyLimit = chapterDetailsUnavailable ? '' : hasExportIllustrations
        ? hasExportFootnotes
            ? 'Plain-text downloads and clipboard copies omit footnotes, images and their descriptions. Download the formatted copy to keep footnotes and image links and descriptions.'
            : 'Plain-text downloads and clipboard copies omit images and their descriptions. Download the formatted copy to keep their links and descriptions.'
        : hasExportFootnotes ? 'Plain-text downloads and clipboard copies omit footnote text. Download the formatted copy to keep footnotes.' : '';
    const manuscriptCopyLimit = [manuscriptMediaCopyLimit, !chapterDetailsUnavailable && hasExportLinks
        ? 'Plain-text downloads and clipboard copies keep the link words but omit their addresses. Download the formatted copy to keep links.'
        : ''].filter(Boolean).join(' ');
    const withdrawalRoster = book.chapters.slice(chapterNumber - 1);
    const withdrawalRosterKnown = !chapterNumberUnconfirmed && withdrawalRoster[0]?.id === chapterId && withdrawalRoster.every(item => item.status === 'draft' || item.status === 'scheduled' || item.status === 'published');
    const { nextReleaseTime: editorReleaseTime, releaseDayKey: editorScheduleDay, releaseCalendarDate: editorScheduleCalendar, floatingRelease: editorFloatingSchedule } = storyReleasePresentation(chapter?.scheduledAt);
    const scheduledReleaseTime = Number.isFinite(editorReleaseTime) ? new Date(editorReleaseTime) : null;
    const editorScheduleDateLabel = editorScheduleCalendar?.toLocaleDateString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    });
    const editorScheduleMonth = typeof chapter?.scheduledAt === 'string' ? chapter.scheduledAt.trim() : '';
    const editorScheduleMonthLabel = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(editorScheduleMonth)
        ? new Date(`${editorScheduleMonth}-01T00:00:00Z`).toLocaleDateString(undefined, {
            year: 'numeric', month: 'long', timeZone: 'UTC',
        }) : '';
    const unavailableScheduleDetail = editorScheduleDateLabel
        ? <>Scheduled date: <time dateTime={editorScheduleDay}>{editorScheduleDateLabel}</time>. {editorFloatingSchedule ? 'Release time zone unavailable.' : 'Release time unavailable.'}</>
        : editorScheduleMonthLabel
            ? <>Scheduled month: <time dateTime={editorScheduleMonth}>{editorScheduleMonthLabel}</time>. Release day and time unavailable.</>
            : <>Release date and time are unavailable.</>;
    const renderDetailsPanel = (location: 'desktop' | 'mobile') => <div className="ww-editor-details-content">
        <h3>Chapter details</h3>
        {chapterDetailsUnavailable && <p className="text-sm text-text-body dark:text-dark-text-body">{isLoadingContent ? 'Loading chapter details…' : 'Load the chapter before editing the author note or content warnings.'}</p>}
        <label>Author note <small>Visible to readers</small><textarea dir="auto" className="text-start" rows={4} maxLength={1000} disabled={chapterDetailsUnavailable} value={disclaimerNote} aria-describedby={chapterDetailsUnavailable ? undefined : `chapter-author-note-count-${location}${authorNotePasteWarning ? ` chapter-author-note-paste-warning-${location}` : ''}`} onChange={event => { setAuthorNotePasteWarning(false); disclaimerNoteRef.current = event.target.value; setDisclaimerNote(event.target.value); debouncedSave('preserve', content, title); }} onPaste={event => {
            const field = event.currentTarget;
            const inserted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
            const exceedsLimit = field.value.length - (field.selectionEnd - field.selectionStart) + inserted.length > field.maxLength;
            setAuthorNotePasteWarning(exceedsLimit);
            if (exceedsLimit) {
                event.preventDefault();
                requestAnimationFrame(() => {
                    if (document.activeElement !== field) return;
                    const warning = document.getElementById(`chapter-author-note-paste-warning-${location}`);
                    warning?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                });
            }
        }} onKeyDown={event => {
            if (!authorNotePasteWarning || event.key !== 'Escape' || event.defaultPrevented || event.repeat ||
                event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            const field = event.currentTarget;
            setAuthorNotePasteWarning(false);
            requestAnimationFrame(() => {
                if (document.activeElement === field) field.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
        }} placeholder="Add context without spoiling the chapter." /></label>
        {authorNotePasteWarning && <p id={`chapter-author-note-paste-warning-${location}`} role="status">Nothing was pasted. Shorten what you copied or free up space in your author note first.</p>}
        {!chapterDetailsUnavailable && <p id={`chapter-author-note-count-${location}`} className="text-sm text-text-body dark:text-dark-text-body">{disclaimerNote.length.toLocaleString()} of {(1000).toLocaleString()} characters used.</p>}
        <details className={`chapter-disclosure-editor ${contentWarnings.length ? hasMatureWarnings ? 'has-warnings has-mature-warnings' : 'has-warnings' : ''}`} onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open || event.defaultPrevented || event.repeat ||
                event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            closeDisclosureAndRevealSummary(event.currentTarget);
        }}>
            <summary className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px]"><span id={`editor-chapter-warning-label-${location}`} className="ww-editor-warning-label">{contentWarnings.length ? <AlertTriangle size={17} aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}Content warnings</span><span className="ww-editor-warning-count">{isLoadingContent ? 'Loading' : contentLoadError ? 'Unavailable' : contentWarnings.length ? `${contentWarnings.length.toLocaleString()} selected` : 'None'}<ChevronDown size={15} aria-hidden="true" /></span></summary>
            <p id={`editor-chapter-warning-help-${location}`} className="ww-editor-warning-guidance">Optional: select what applies. Readers see these before opening this chapter. Violence, strong language, substance use and discrimination require Teen (13+) or higher; gore, sexual content, abuse and self harm require Mature (18+).</p>
            <div className="chapter-warning-options" role="group" aria-labelledby={`editor-chapter-warning-label-${location}`} aria-describedby={`editor-chapter-warning-help-${location}`}>{(Object.keys(warningLabels) as ContentWarning[]).map(warning => <button type="button" key={warning} disabled={chapterDetailsUnavailable} aria-pressed={contentWarnings.includes(warning)} className={contentWarnings.includes(warning) ? 'selected' : ''} onClick={() => { const next = contentWarnings.includes(warning) ? contentWarnings.filter(item => item !== warning) : [...contentWarnings, warning]; contentWarningsRef.current = next; setContentWarnings(next); debouncedSave('preserve', content, title); }}>{contentWarnings.includes(warning) && <Check size={13} aria-hidden="true" />}{warningLabels[warning]}</button>)}</div>
            {unknownSavedWarningCount > 0 && !chapterDetailsUnavailable && <p role="status" className="ww-editor-warning-guidance">{unknownSavedWarningCount.toLocaleString()} saved {unknownSavedWarningCount === 1 ? 'warning has' : 'warnings have'} no label in this editor. Making other changes here does not automatically remove {unknownSavedWarningCount === 1 ? 'it' : 'them'}.</p>}
            {hasMatureWarnings && <p className="ww-editor-mature-note"><AlertTriangle size={18} aria-hidden="true" /><span><strong>Mature rating</strong>These warnings require Mature (18+) or higher.{!currentUser.dateOfBirth && <> Add your date of birth in <a href="/edit-profile?section=preferences&amp;focus=birthday" onClick={event => {
                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                void leaveEditor(event.currentTarget.getAttribute('href')!);
            }}>Profile Settings</a> before publishing.</>}</span></p>}
        </details>
        <div className="ww-editor-detail-section"><h3>Publication</h3>{chapter?.status === 'published' && <small className="ww-editor-release-date">{publicationStatusLabel(chapter)}</small>}<p>{!hasKnownChapterVisibility ? 'The chapter’s visibility could not be confirmed.' : chapter?.status === 'published' ? 'The published version stays live while you work on changes.' : chapter?.status === 'scheduled' ? !scheduledReleaseTime
            ? <>{unavailableScheduleDetail} Check the schedule before relying on it.</>
            : `${publicationStatusLabel(chapter)}. Saved changes will be included in the scheduled release. Publishing now replaces this schedule.` : 'Your chapter stays private until you publish it.'}</p>{chapter?.status === 'published' && <button type="button" className="ww-editor-schedule-button" disabled={isLoadingContent || !!contentLoadError} onClick={event => {
            mobilePublishedComparisonTrigger.current = location === 'mobile' ? event.currentTarget : null;
            setIsPublishedComparisonOpen(true);
        }}>Compare with published version</button>}<button type="button" className="ww-editor-save-button aria-disabled:cursor-wait aria-disabled:opacity-70" disabled={isLoadingContent || !!contentLoadError} aria-disabled={saveState === 'saving' || undefined} aria-busy={saveState === 'saving' || undefined} onClick={() => {
            if (saveState === 'saving' || isSavingRef.current) return;
            void handleSave('preserve', content, title);
        }}><Cloud size={16} />{saveState === 'saving' ? 'Saving…' : chapter?.status === 'published' ? 'Save changes' : 'Save draft'}</button><button className="ww-editor-schedule-button" onClick={() => setIsScheduleOpen(true)} disabled={!canReviewVisibility || saveState === 'saving' || isLoadingContent || !!contentLoadError || book.publicationStatus !== 'published' || chapter?.status === 'published'}>{chapter?.status === 'scheduled' ? 'Reschedule chapter' : 'Schedule chapter'}</button>{chapter?.status === 'scheduled' && <button className="ww-editor-schedule-button" disabled={saveState === 'saving'} onClick={() => setConfirmScheduleCancellation(true)}>Cancel schedule</button>}{book.publicationStatus !== 'published' && <small>Publish the story before scheduling a chapter.</small>}</div>
        <div className="ww-editor-detail-section"><h3>Manuscript copy</h3><p>Take a copy of the current chapter, including unsaved changes.</p>{manuscriptCopyLimit && <p id={`manuscript-copy-limits-${location}`}>{manuscriptCopyLimit}</p>}<div className="ww-editor-export-actions" role="group" aria-label="Manuscript copy options"><button type="button" disabled={isLoadingContent || !!contentLoadError} onClick={() => exportDraft()}>Download formatted copy</button><button type="button" data-download-plain-manuscript aria-describedby={manuscriptCopyLimit ? `manuscript-copy-limits-${location}` : undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" disabled={isLoadingContent || !!contentLoadError} onClick={() => exportDraft('text')}>Download plain text</button><button type="button" disabled={isLoadingContent || !!contentLoadError} onClick={copyManuscriptWithFeedback} aria-describedby={manuscriptCopyLimit ? `manuscript-copy-limits-${location}` : undefined} aria-disabled={copyingManuscript || undefined} aria-busy={copyingManuscript || undefined}>Copy chapter</button></div><small data-manuscript-copy-notice id={`manuscript-copy-notice-${location}`} role="status">{manuscriptNotice}</small>{manualManuscriptPanel === location && !chapterDetailsUnavailable && <label className="mt-2 block text-sm font-semibold">Chapter text to copy<textarea data-manuscript-manual-copy dir="auto" aria-describedby={`manuscript-copy-notice-${location}`} readOnly rows={3} value={plainManuscript()} onFocus={event => event.currentTarget.select()} className="mt-1 block w-full min-w-0 rounded-md border border-current bg-white p-2 text-start text-sm font-normal text-text-body focus-visible:outline focus-visible:outline-2 dark:bg-dark-surface dark:text-dark-text-body" /></label>}</div><div className="ww-editor-detail-section"><h3>Revision history</h3><p>Return to a saved recovery point whenever you need to.</p><button className="ww-editor-history" onClick={() => setIsVersionHistoryOpen(true)} disabled={isNewChapter || chapterDetailsUnavailable}><History size={16} />View revisions</button>{isNewChapter ? <small>Available after your first save.</small> : contentLoadError ? <small>Retry loading the chapter before opening revision history.</small> : isLoadingContent ? <small>Revision history opens after the chapter loads.</small> : saveState !== 'saved' && <small>{saveState === 'saving' ? 'You can compare versions while saving. Wait for the save to finish before making a checkpoint or restoring.' : 'You can compare versions now. Save online before making a checkpoint or restoring.'}</small>}</div>
    </div>;
    const confirmDiscardDeviceCopy = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!localRecovery || localRecovery !== discardDeviceCopyTarget) return;
        try {
            localStorage.removeItem(localRecovery.key);
            if (localStorage.getItem(localRecovery.key) !== null) throw new Error('Device copy could not be removed.');
            if (event.detail === 0 && document.activeElement === event.currentTarget) pendingDeviceCopyFocus.current = { identity: loadIdentity, trigger: event.currentTarget };
            setLocalRecovery(null);
            setDiscardDeviceCopyTarget(null);
        } catch {
            setDiscardDeviceCopyError('This browser could not confirm removal of the device copy. Your version saved online has not changed.');
        }
    };
    // Keep a note search in tab memory on both desktop tab switches and
    // mobile panel closes. Scope it to this chapter and editor session.
    const editorNotesKey = JSON.stringify([draftSessionId, currentUser.id, bookId, chapterId]);
    const notesPanel = <div className="ww-editor-notes-content"><div className="ww-editor-note-privacy"><LockKeyhole size={16} /><span>Only visible to you. Private notes never appear in the reader preview.</span></div><NoteList bookId={bookId} ownerId={currentUser.id} chapterId={isNewChapter ? 'new' : chapterId} chapterTitle={title || `Chapter ${chapterNumber}`} searchEntryId={editorNotesKey} initialScope={rememberedNotesScopes.current.get(editorNotesKey)} onScopeChange={scope => rememberedNotesScopes.current.set(editorNotesKey, scope)} compact /></div>;

    return (
        <>
        <div className={`ww-editor-shell ${isFocusMode ? 'is-focus-mode' : ''}`}>
            <header className="ww-editor-topbar">
                <div className="ww-editor-context"><a href={saveState === 'saving' ? undefined : storyStudioPath} role="link" tabIndex={0} aria-label="Back to story studio" aria-disabled={saveState === 'saving' || undefined} onClick={event => {
                    if (saveState === 'saving') { event.preventDefault(); return; }
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    void leaveEditor(storyStudioPath);
                }}><ArrowLeftIcon className="w-5 h-5" aria-hidden="true" /></a><div><strong><bdi dir="auto">{storyPresentationTitle}</bdi></strong><span>{chapterNumberCaption} · {chapter?.status === 'published' ? 'Published' : chapter?.status === 'scheduled' ? 'Scheduled' : hasKnownChapterVisibility ? 'Private draft' : 'Visibility unavailable'}</span><small className={`ww-editor-mobile-save ${saveState}`} aria-live="polite">{getSaveText()}</small></div></div>
                <div className="ww-editor-actions"><div className={`ww-editor-save-state ${saveState}`} role="status" aria-live="polite"><Cloud size={17} />{getSaveText()}</div><button className="ww-editor-focus" onClick={() => setIsFocusMode(!isFocusMode)} title={isFocusMode ? 'Exit focus mode' : 'Focus mode'} aria-label="Focus mode" aria-pressed={isFocusMode}>{isFocusMode ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button><button className="ww-editor-preview" onClick={openPreview} disabled={isLoadingContent || !!contentLoadError}><EyeIcon className="w-4 h-4" /><span>Preview</span></button><button className="ww-editor-publish-button" aria-describedby={!canReviewVisibility ? 'unknown-chapter-visibility-hint' : publishNeedsText ? 'empty-chapter-publish-hint' : undefined} disabled={!canReviewVisibility || publishState === 'publishing' || saveState === 'saving' || isLoadingContent || !!contentLoadError || wordCount === 0} onClick={() => void openPublicationReview()}>{publishState === 'publishing' ? 'Publishing…' : chapter?.status === 'published' ? 'Publish updates' : 'Publish'}<ArrowRight size={18} /></button></div>
            </header>
            {(saveError || retryingSaveBanner) && <div className="ww-editor-save-error" role={retryingSaveBanner ? 'status' : 'alert'}>
                <span id="editor-save-error-message" dir="auto" className="text-start">{retryingSaveBanner ? 'Retrying save. Your draft is still here.' : saveError}</span>
                {!retryingSaveBanner && saveError.includes('date of birth')
                    ? <button onClick={() => void leaveEditor('/edit-profile')}>Open Profile Settings</button>
                    : <button type="button" onClick={retrySaveFromBanner} aria-disabled={saveState === 'saving' || retryingSaveBanner || undefined}
                        aria-describedby="editor-save-error-message" aria-busy={retryingSaveBanner || undefined}>{retryingSaveBanner ? 'Retrying save…' : 'Retry save'}</button>}
            </div>}
            {keptDeviceCopy && <div className="ww-editor-session-notice"><span id="kept-device-draft-confirmation" role="status">Your previous version is kept on this device.</span><button ref={keptDeviceDownload} aria-describedby="kept-device-draft-confirmation" type="button" onClick={() => exportDraft('html', keptDeviceCopy)}>Download previous device copy</button></div>}
            {sessionNotice && <div className="ww-editor-session-notice" role="status"><span>{sessionNotice}{serverDraftError && <small className="block" role="alert">{serverDraftError}</small>}{sessionExportStarted !== null && <small id="studio-session-export-feedback" className="block font-semibold">{sessionExportStarted ? 'Download requested. Check your browser’s downloads.' : 'Couldn’t start the download. Your draft is still here.'}</small>}</span><button type="button" ref={compareDraftTrigger} aria-disabled={readingServerDraft || undefined} aria-busy={readingServerDraft || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                if (readingServerDraft) return;
                keyboardComparison.current = event.detail === 0 && event.currentTarget === document.activeElement;
                void compareServerDraft();
            }}>{readingServerDraft ? 'Opening comparison…' : serverDraftError ? 'Retry server comparison' : 'Compare server draft'}</button><button type="button" aria-describedby={sessionExportStarted !== null ? "studio-session-export-feedback" : undefined} onClick={() => setSessionExportStarted(exportDraft())}>Export my draft</button></div>}
            {serverDraft && <section className="ww-editor-conflict-comparison" aria-label="Compare manuscript versions" onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
                    || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || resolvingServerDraftRef.current) return;
                event.preventDefault();
                event.stopPropagation();
                setServerDraft(null);
                window.requestAnimationFrame(() => {
                    const trigger = compareDraftTrigger.current;
                    if (!trigger?.isConnected || document.activeElement !== document.body) return;
                    trigger.focus({ preventScroll: true });
                    trigger.scrollIntoView({ block: 'center', behavior: 'instant' });
                });
            }}><header className="sticky top-0 z-10 border-b border-border bg-[var(--ww-paper)] dark:border-dark-border"><h2 ref={comparisonHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Compare both drafts</h2><button onClick={event => {
                if (event.detail === 0 && event.currentTarget === document.activeElement) compareDraftTrigger.current?.focus();
                setServerDraft(null);
            }} aria-label="Close comparison"><X size={18} /></button></header><p>Your version remains in the editor. The latest server draft is shown here; saving your version will retain the server draft in revision history.</p><strong className="[overflow-wrap:anywhere]">Server revision {confirmedServerDraftRevision === null ? 'unavailable' : confirmedServerDraftRevision.toLocaleString()}: <bdi dir="auto">{serverDraft.title.trim() || 'Untitled chapter'}</bdi></strong>{confirmedServerDraftRevision === null && <p role="status">You can compare or export these drafts, but replacing either draft needs a confirmed server revision.</p>}<div className="ww-server-draft-copy"><ChapterDiff before={serverDraft} after={{ title, content, contentWarnings, disclaimerNote }} beforeLabel="Server draft" afterLabel="Current draft" /></div><p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">Server warnings: {Array.isArray(serverDraft.contentWarnings) ? serverDraft.contentWarnings.map(w => warningLabels[w] || w).join(', ') || 'None' : 'Unavailable'} · Author note: {typeof serverDraft.disclaimerNote === 'string' ? <bdi dir="auto">{serverDraft.disclaimerNote.trim() || 'None'}</bdi> : 'Unavailable'}</p>{serverCopyError && <p id="server-draft-copy-error" role="alert" className="mb-3 text-sm font-semibold text-danger dark:text-red-300 [overflow-wrap:anywhere]">Your device draft could not be verified. Export your version before using the server draft.</p>}<div className="ww-session-actions"><button aria-describedby={serverCopyError ? "server-draft-copy-error" : undefined} disabled={resolvingServerDraft || confirmedServerDraftRevision === null} onClick={event => { if (resolvingServerDraftRef.current || confirmedServerDraftRevision === null) return; if (!keepDeviceDraft(`${draftPrefix}:kept:${manuscriptSessionId()}`)) {
                    setServerCopyError(true);
                    const action = event.currentTarget;
                    requestAnimationFrame(() => {
                        if (document.activeElement === action) revealPlanningFieldFeedback(action, 'server-draft-copy-error');
                    });
                    return;
                }
                if (event.detail === 0 && document.activeElement === event.currentTarget) returnToKeptDeviceCopy.current = event.currentTarget;
                setServerCopyError(false); expectedRevisionRef.current = confirmedServerDraftRevision; conflictRef.current = false; setTitle(serverDraft.title); setContent(serverDraft.content); contentWarningsRef.current = Array.isArray(serverDraft.contentWarnings) ? serverDraft.contentWarnings : contentWarningsRef.current; disclaimerNoteRef.current = typeof serverDraft.disclaimerNote === 'string' ? serverDraft.disclaimerNote : disclaimerNoteRef.current; setContentWarnings(contentWarningsRef.current); setDisclaimerNote(disclaimerNoteRef.current); setServerDraft(null); setSessionNotice(''); setKeptDeviceCopy({ title, content }); setSaveError(''); setSaveState('saved'); saveSucceededRef.current = true; if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); }}>Use server draft; keep my device copy</button><button disabled={resolvingServerDraft || confirmedServerDraftRevision === null} onClick={async () => {
                if (resolvingServerDraftRef.current || confirmedServerDraftRevision === null) return;
                resolvingServerDraftRef.current = true;
                setResolvingServerDraft(true);
                try {
                    keepDeviceDraft();
                    expectedRevisionRef.current = confirmedServerDraftRevision;
                    conflictRef.current = false;
                    await handleSave('draft', content, title);
                    if (saveSucceededRef.current) { setServerDraft(null); setSessionNotice(''); }
                } finally {
                    resolvingServerDraftRef.current = false;
                    setResolvingServerDraft(false);
                }
            }}>{resolvingServerDraft ? 'Saving your version…' : 'Save my version over this server draft'}</button><button onClick={() => exportDraft()}>Export my draft</button></div></section>}
            {localRecovery && <div className="ww-editor-recovery" role="status"><span>A draft copy from this device is available.{contentLoadError && <small className="block">Retry loading the chapter before recovering this copy into the editor.</small>}{contentLoadError && deviceDownloadFeedback && deviceDownloadFeedback.key === localRecovery.key && <small id="device-recovery-download-feedback" className="block font-semibold">{deviceDownloadFeedback.notice}</small>}</span><button disabled={isLoadingContent || !!contentLoadError} onClick={event => {
                if (isLoadingContent || contentLoadError) return;
                if (event.detail === 0 && document.activeElement === event.currentTarget) pendingDeviceCopyFocus.current = { identity: loadIdentity, trigger: event.currentTarget };
                recoveredDraftKeyRef.current = localRecovery.key; setTitle(localRecovery.title); setContent(localRecovery.content); contentWarningsRef.current = localRecovery.contentWarnings || []; disclaimerNoteRef.current = localRecovery.disclaimerNote || ''; setContentWarnings(contentWarningsRef.current); setDisclaimerNote(disclaimerNoteRef.current); if (localRecovery.baseRevision !== undefined && localRecovery.baseRevision !== expectedRevisionRef.current) { conflictRef.current = true; setSessionNotice('This device draft started from an older server revision. Compare both versions before saving.'); } debouncedSave('preserve', localRecovery.content, localRecovery.title); setLocalRecovery(null); }}>Recover draft</button>{contentLoadError && <button aria-describedby={deviceDownloadFeedback?.key === localRecovery.key ? 'device-recovery-download-feedback' : undefined} onClick={() => {
                const started = exportDraft('html', localRecovery);
                setDeviceDownloadFeedback({key: localRecovery.key, notice: started
                    ? 'Download requested. Check your browser’s downloads.'
                    : 'Couldn’t start the download. Your draft copy is still on this device.'});
            }}>Download formatted device copy</button>}<button onClick={() => { setDiscardDeviceCopyError(''); setDiscardDeviceCopyTarget(localRecovery); }}>Discard device copy</button></div>}
            <div className="ww-editor-workspace">
                <aside className="ww-editor-chapter-rail">{chapterNavigation("desktop")}</aside>
                <section ref={manuscriptStage} tabIndex={-1} className="ww-editor-stage focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]" aria-label="Chapter manuscript"><article className="ww-editor-paper">{isLoadingContent ? <div className="ww-editor-loading ww-editor-loading-manuscript" role="status" aria-label="Loading chapter content"><p className="text-sm font-semibold text-text-body dark:text-dark-text-body">Loading chapter content…</p>{showChapterSkeleton && <div aria-hidden="true"><div className="ww-editor-skeleton-title" />{[0, 1, 2].map(group => <div className="ww-editor-skeleton-paragraph" key={group}>{[0, 1, 2, 3].map(line => <span key={line} />)}</div>)}</div>}</div> : contentLoadError ? <div className="ww-editor-load-error" role="alert"><strong>We couldn’t load this chapter safely.</strong><p id="editor-manuscript-load-error" dir="auto" className="[overflow-wrap:anywhere]">{contentLoadError}</p><button aria-describedby="editor-manuscript-load-error" ref={retryChapterLoadButton} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current" onClick={event => {
                        if (event.detail === 0 && document.activeElement === event.currentTarget) {
                            restoreLoadFocus.current = loadIdentity;
                            manuscriptStage.current?.focus({ preventScroll: true });
                        }
                        setContentLoadAttempt(attempt => attempt + 1);
                    }}>Retry loading</button><a href={`/write/book/${encodeURIComponent(bookId)}/manage`} className="ml-3 inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        void leaveEditor(event.currentTarget.getAttribute("href")!);
                    }}>Back to chapters</a></div> : <RichTextEditor value={content} onChange={handleContentChange} characters={characters} onLargePaste={handleLargePaste} onLargePasteReverted={() => { setSmartPasteContent(null); setShowSmartPasteToast(false); }} bookId={bookId} manuscriptHeader={titleBlock} manuscriptFooter={manuscriptFooter} />}</article></section>
                <aside className="ww-editor-details-rail"><div className="ww-editor-rail-tabs" role="tablist" aria-label="Chapter sidebar"><button role="tab" onKeyDown={sidebarKeyDown} data-sidebar-tab="details" id="editor-details-tab" aria-controls="editor-sidebar-panel" tabIndex={sideTab === 'details' ? 0 : -1} aria-selected={sideTab === 'details'} className={sideTab === 'details' ? 'active' : ''} onClick={() => setSideTab('details')}>Details</button><button role="tab" onKeyDown={sidebarKeyDown} data-sidebar-tab="notes" id="editor-notes-tab" aria-controls="editor-sidebar-panel" tabIndex={sideTab === 'notes' ? 0 : -1} aria-selected={sideTab === 'notes'} className={sideTab === 'notes' ? 'active' : ''} onClick={() => setSideTab('notes')}>Notes</button></div><div role="tabpanel" id="editor-sidebar-panel" aria-labelledby={`editor-${sideTab}-tab`}>{sideTab === 'details' ? renderDetailsPanel('desktop') : notesPanel}</div></aside>
            </div>
            <nav className={`ww-editor-mobile-tools${isFocusMode ? ' has-focus-exit' : ''}`} aria-label="Writing tools">{isFocusMode && <button type="button" aria-label="Exit focus mode" onClick={event => {
                if (event.detail === 0) manuscriptStage.current?.focus({ preventScroll: true });
                setIsFocusMode(false);
            }}><Minimize2 size={16} aria-hidden="true" />Exit focus</button>}<button aria-haspopup="dialog" aria-expanded={mobilePanel === 'chapters'} aria-controls={mobilePanel === 'chapters' ? "studio-mobile-writing-panel" : undefined} onClick={() => { focusChapterSearchOnOpen.current = false; showActiveChapterOnOpen.current = !chapterSearch.trim(); setMobilePanel('chapters'); }}><List size={18} />Chapters</button><button aria-haspopup="dialog" aria-expanded={mobilePanel === 'notes'} aria-controls={mobilePanel === 'notes' ? "studio-mobile-writing-panel" : undefined} onClick={() => setMobilePanel('notes')}><NotebookPen size={18} />Notes</button><button aria-haspopup="dialog" aria-expanded={mobilePanel === 'details'} aria-controls={mobilePanel === 'details' ? "studio-mobile-writing-panel" : undefined} onClick={() => setMobilePanel('details')}><Settings2 size={18} />Details</button></nav>
            {mobilePanel && <div className="ww-editor-sheet-backdrop"
                inert={isPublishedComparisonOpen || isScannerOpen}
                aria-hidden={isPublishedComparisonOpen || isScannerOpen || undefined}
                style={isPublishedComparisonOpen || isScannerOpen ? { visibility: 'hidden' } : undefined}
                onPointerDown={event => { event.currentTarget.dataset.backdropPress = event.target === event.currentTarget ? 'direct' : ''; }}
                onPointerCancel={event => { delete event.currentTarget.dataset.backdropPress; }}
                onClick={event => {
                    const dismiss = event.currentTarget.dataset.backdropPress === 'direct' && event.target === event.currentTarget;
                    delete event.currentTarget.dataset.backdropPress;
                    if (dismiss) setMobilePanel(null);
                }}><div id="studio-mobile-writing-panel" className="ww-editor-mobile-sheet" ref={mobileDialogRef} role="dialog" aria-modal="true" aria-label={mobilePanel === 'chapters' ? 'Chapter navigation' : mobilePanel === 'notes' ? 'Private writing notes' : 'Chapter details'} tabIndex={-1}><header><strong>{mobilePanel === 'chapters' ? 'Your manuscript' : mobilePanel === 'notes' ? 'Private notes' : 'Chapter details'}</strong><button onClick={() => setMobilePanel(null)} aria-label="Close writing tools"><X size={20} /></button></header>{mobilePanel === 'chapters' ? chapterNavigation("mobile") : mobilePanel === 'notes' ? notesPanel : renderDetailsPanel('mobile')}</div></div>}
            {isPublishReviewOpen && <div className="ww-editor-sheet-backdrop" inert={isPreviewOpen || isReviewOpen} aria-hidden={isPreviewOpen || isReviewOpen || undefined} style={isPreviewOpen || isReviewOpen ? { visibility: 'hidden' } : undefined} onClick={event => event.target === event.currentTarget && publishState !== 'publishing' && closePublicationReview()}>
                <div className="ww-editor-publish-review" ref={publishDialogRef} role="dialog" aria-modal="true" aria-labelledby="chapter-publish-review-title" aria-describedby="chapter-publish-review-book" tabIndex={-1}>
                    <header><div><span id="chapter-publish-review-book" className="ww-studio-eyebrow [overflow-wrap:anywhere]"><bdi dir="auto">{storyPresentationTitle}</bdi></span><h2 ref={releaseReviewHeading} id="chapter-publish-review-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Review the complete release</h2></div><button disabled={publishState === 'publishing'} onClick={closePublicationReview} aria-label="Close publishing review"><X size={21} /></button></header>
                    <div className="ww-editor-publish-review-grid"><section>
                        {reviewLoading && <p role="status">Saving your draft and checking every affected chapter…</p>}
                        {publicationImpact && <>
                            <h3>{publicationImpact.chapters.length.toLocaleString()} {publicationImpact.chapters.length === 1 ? 'chapter' : 'chapters'} in this release</h3>
                            <p>{publicationImpact.storyBecomesPublic ? 'Your private story becomes public and can appear in discovery.' : 'Your story stays public. Readers will see these released versions immediately.'}</p>
                            <p>Story age rating after release: <strong>{releaseRatingLabel(publicationImpact.resultingAgeRating)}</strong>{publicationImpact.resultingAgeRating !== book.ageRating && ' · This raises the story’s rating.'}</p>
                            <ReleaseChangesList bookId={bookId} releaseChapterId={chapterId} impact={publicationImpact} disabled={publishState === 'publishing'} onStale={message => { releaseExpiredFromInside.current = !!publishDialogRef.current?.contains(document.activeElement); setReviewError(message); setPublicationImpact(null); setReleaseConfirmed(false); setArtworkConfirmed(false); }} />
                            <label className="ww-editor-artwork-check"><input type="checkbox" checked={releaseConfirmed} onChange={event => setReleaseConfirmed(event.target.checked)} />I approve every chapter, visibility change, rating and schedule change listed above.</label>
                            <label className="ww-editor-artwork-check"><input type="checkbox" checked={artworkConfirmed} onChange={event => setArtworkConfirmed(event.target.checked)} />Artwork in this story is mine or used with permission.</label>
                            <p className="ww-editor-publication-note">{releaseNotificationSummary(publicationImpact)} Sharing a community release is a separate action.</p>
                        </>}
                        {releaseNeedsBirthDate && <div className="ww-studio-alert">
                            <p id="chapter-release-profile-requirement" role="status">Add your date of birth in Profile Settings before publishing this {publicationImpact?.resultingAgeRating === 'ADULT_21' ? '21+' : '18+'} release.</p>
                            <button type="button" className="ww-studio-text-link" onClick={() => { closePublicationReview(); void leaveEditor('/edit-profile?section=preferences&focus=birthday'); }}>Open Profile Settings</button>
                        </div>}
                        {publicationImpact && !publicationImpact.storyBecomesPublic && publicationImpact.chapters.every(item => item.changeType === 'UNCHANGED') && <p role="status">No new chapters or saved edits are included in this release. Change the chapter selection or save an edit first.</p>}
                        {(reviewError || saveError) && <p id="editor-release-review-error" className="ww-studio-alert" role="alert">{reviewError || saveError}</p>}
                        {publishState === 'publishing' && <p id="editor-release-publishing" role="status">Waiting for WordWeft to confirm the release.</p>}
                        <div className="ww-editor-review-actions">{releaseUnconfirmed
                            ? <a ref={releaseStatusLink} className="ww-studio-text-link min-h-11" href={`/write/book/${encodeURIComponent(bookId)}/manage`} target="_blank" rel="noopener" aria-describedby="editor-release-review-error">Check chapter list <span className="sr-only">(opens in a new tab)</span></a>
                            : <><button ref={reviewCharactersTrigger} className="ww-editor-publish-button aria-disabled:cursor-wait aria-disabled:opacity-70" aria-busy={publishState === 'publishing' || undefined} aria-disabled={publishState === 'publishing' || undefined} aria-describedby={publishState === 'publishing' ? 'editor-release-publishing' : releaseNeedsBirthDate ? 'chapter-release-profile-requirement' : undefined} disabled={releaseNeedsBirthDate || !artworkConfirmed || !releaseConfirmed || !publicationImpact || publicationImpact.chapters.some(item => !item.complete) || (!publicationImpact.storyBecomesPublic && publicationImpact.chapters.every(item => item.changeType === 'UNCHANGED')) || reviewLoading} onClick={() => { if (publishState !== 'publishing') void handleSave('published', content, title); }}>{publishState === 'publishing' ? 'Publishing…' : 'Publish this release'}<ArrowRight size={18} /></button>{!publicationImpact && <button ref={releaseRefreshButton} aria-busy={reviewLoading || undefined} aria-disabled={reviewLoading || undefined} onClick={event => {
                                if (reviewLoading) return;
                                keyboardReleaseRefresh.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                                void openPublicationReview();
                            }}>{reviewLoading && keyboardReleaseRefresh.current ? 'Refreshing release review…' : 'Refresh release review'}</button>}</>}<button disabled={publishState === 'publishing'} onClick={closePublicationReview}>Back to draft</button></div>
                    </section><aside><span className="ww-studio-eyebrow">Reader preview</span><ResilientImage src={book.coverUrl} alt="" variant="cover" fallbackMessage="Cover unavailable" /><h3 dir="auto" className="[overflow-wrap:anywhere]">{title.trim() || (chapterNumberUnconfirmed ? 'Untitled chapter' : chapterNumberCaption)}</h3><p>{chapterNumberCaption}{chapterReadingTimeSuffix(wordCount)}</p><button ref={reviewPreviewTrigger} type="button" className="ww-studio-text-link disabled:opacity-50 disabled:cursor-not-allowed" disabled={publishState === 'publishing'} onClick={() => { if (!publicationImpact || impactVersionRef.current !== editVersionRef.current) closePublicationReview(); setArtworkConfirmed(false); setReleaseConfirmed(false); openPreview(); }}><EyeIcon className="w-4 h-4" />Read the preview</button></aside></div>
                </div>
            </div>}
            {pendingExit && <div className="ww-editor-sheet-backdrop"><div className="ww-session-dialog" ref={exitDialogRef} role="dialog" aria-modal="true" aria-labelledby="manuscript-exit-title" tabIndex={-1}>
                <header><h2 id="manuscript-exit-title">Keep your draft before leaving</h2><button onClick={keepEditing} aria-label="Keep editing"><X size={20} /></button></header>
                <p id="manuscript-exit-message" role="alert">{exitError}</p><p role="status">{exitExportNotice}</p><p>Your changes are not saved online. A device draft is private to this browser and may be lost if its storage is cleared.</p>
                <div className="ww-session-actions"><button type="button" aria-disabled={saveState === 'saving'} aria-busy={saveState === 'saving'} aria-describedby={exitError ? 'manuscript-exit-message' : undefined} onClick={async () => {
                    if (isSavingRef.current) return;
                    setExitError('');
                    await handleSave('preserve', content, title);
                    if (saveSucceededRef.current) finishExit();
                    else setExitError('Saving online failed. Keep a verified device draft or export your manuscript.');
                }}>{saveState === 'saving' ? 'Retrying save…' : 'Retry save and leave'}</button><button onClick={() => { if (keepDeviceDraft()) finishExit(); else setExitError('Device storage could not be verified. Export or copy your manuscript before leaving.'); }}>Keep device draft and leave</button><button onClick={() => setExitExportNotice(exportDraft() ? "Download requested. Check your browser’s downloads." : "Couldn’t start the download. Your draft is still here.")}>Export manuscript</button><button onClick={async () => { try { await copyManuscript(); setExitManualCopy(false); setExitError('Your manuscript was copied. It is still not saved online.'); } catch { setExitManualCopy(true); setExitError('Automatic copy wasn’t available. Select the manuscript below to copy it manually, or export it.'); } }}>Copy manuscript</button></div>
                {exitManualCopy && <label className="mt-2 block text-sm font-semibold">Manuscript text to copy<textarea readOnly rows={3} dir="auto" value={plainManuscript()} onFocus={event => event.currentTarget.select()} className="mt-1 block w-full min-w-0 rounded-md border border-current bg-white p-2 text-start text-sm font-normal text-text-body focus-visible:outline focus-visible:outline-2 dark:bg-dark-surface dark:text-dark-text-body" /></label>}
                <label className="ww-editor-artwork-check"><input type="checkbox" checked={discardConfirmed} onChange={event => setDiscardConfirmed(event.target.checked)} />Discard my unsaved changes in this session.</label><div className="ww-session-actions"><button disabled={!discardConfirmed} onClick={() => finishExit(true)}>Discard changes and leave</button><button onClick={keepEditing}>Keep editing</button></div>
            </div></div>}


            {/* Sidebar */}
            {isSidebarOpen && (
                <WorldBuildingSidebar
                    ownerId={currentUser.id}
                    bookId={bookId}
                    chapterId={!isNewChapter ? chapterId : undefined}
                    knownChapterRoster={{bookId:book.id,chapters:book.chapters}}
                    isOpen={isSidebarOpen}
                    onClose={() => setIsSidebarOpen(false)}
                />
            )}

            <PreviewModal
                isOpen={isPreviewOpen}
                onClose={closePreview}
                title={title}
                content={content}
                chapterNumber={chapterNumberUnconfirmed ? null : chapterNumber}
                wordCount={displayWordCount ?? wordCount}
                approximateWordCount={displayWordCount !== null}
                notice={{
                    warnings: [...new Set([...(book.contentWarnings || []), ...contentWarnings])],
                    storyNote: book.customDisclaimer,
                    chapterNote: disclaimerNote,
                    rating: book.ageRating === 'ADULT_21' || book.ageRating === 'MATURE_18' ? book.ageRating : undefined,
                }}
                passageIndex={previewPassageIndex}
                characters={characters}
                onCharacterClick={setViewingCharacter}
            />
            <ConfirmDialog
                isOpen={!!localRecovery && localRecovery === discardDeviceCopyTarget}
                title="Discard this device copy?"
                message={localRecovery ? `The browser copy “${localRecovery.title.trim() || 'Untitled chapter'}” will be removed. Your current chapter and any version saved online will stay unchanged.` : ''}
                confirmLabel="Discard device copy"
                cancelLabel="Keep device copy"
                error={discardDeviceCopyError}
                onConfirm={confirmDiscardDeviceCopy}
                onCancel={() => { setDiscardDeviceCopyTarget(null); setDiscardDeviceCopyError(''); }}
            />
            <ConfirmDialog isOpen={confirmScheduleCancellation && chapter?.status === 'scheduled'} title="Cancel this chapter’s release?" message={<>“<bdi dir="auto">{typeof chapter?.title === 'string' && chapter.title.trim() ? chapter.title.trim() : 'Untitled chapter'}</bdi>” returns to a private draft. Your chapter text is kept, and you can choose a new release time later. {scheduledReleaseTime
                ? <>Scheduled for <time dateTime={scheduledReleaseTime.toISOString()}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(scheduledReleaseTime)}</time> in your time zone.</>
                : unavailableScheduleDetail}</>} cancelLabel="Keep schedule" confirmLabel="Cancel scheduled release" processingLabel="Cancelling release…" isProcessing={scheduleCancellationPending} error={scheduleCancellationError} onCancel={() => { setConfirmScheduleCancellation(false); setScheduleCancellationError(''); }} onConfirm={() => void cancelSchedule()} />
            <PublishedComparisonDialog open={isPublishedComparisonOpen} bookId={bookId} chapterId={chapterId} draft={{ title, content, contentWarnings, disclaimerNote }} onClose={() => {
                setIsPublishedComparisonOpen(false);
                const trigger = mobilePublishedComparisonTrigger.current;
                mobilePublishedComparisonTrigger.current = null;
                if (trigger) requestAnimationFrame(() => {
                    if (trigger.isConnected && (document.activeElement === document.body || document.activeElement === trigger)) {
                        trigger.focus({ preventScroll: true });
                    }
                });
            }} />
            <ScheduleChapterDialog
                isOpen={isScheduleOpen}
                chapterTitle={title}
                initialScheduledAt={chapter?.scheduledAt}
                isRescheduling={chapter?.status === 'scheduled'}
                releaseSummary={{ bookTitle: storyPresentationTitle, chapterNumber: chapterNumberUnconfirmed ? null : chapterNumber, wordCount: displayWordCount ?? wordCount, approximateWordCount: displayWordCount !== null, contentWarnings: contentWarnings.map(warning => Object.hasOwn(warningLabels, warning) ? warningLabels[warning] : 'Unrecognized saved warning'), authorNote: disclaimerNote, blockedReason: scheduleBlockedReason, blockedAction: scheduleBlockedAction }}
                onConfirm={handleSchedule}
                onClose={closeSchedule}
            />
            {!isNewChapter && (
                <ChapterVersionHistoryDialog
                    isOpen={isVersionHistoryOpen}
                    bookId={bookId}
                    chapterId={chapterId}
                    expectedRevision={expectedRevisionRef.current}
                    canModifyHistory={saveState === 'saved'}
                    currentTitle={title}
                    currentContent={content}
                    currentContentWarnings={contentWarnings}
                    currentDisclaimerNote={disclaimerNote}
                    publicationRosterKnown={withdrawalRosterKnown}
                    affectedChapters={withdrawalRoster.filter(item => item.status === 'published' || item.status === 'scheduled').map(item => item.title || 'Untitled chapter')}
                    onClose={() => setIsVersionHistoryOpen(false)}
                    onRestored={(updatedUser, revision) => {
                        expectedRevisionRef.current = updatedUser.savedChapterRevision ?? expectedRevisionRef.current + 1;
                        conflictRef.current = false; setServerDraft(null); setSessionNotice('');
                        onUserUpdate(updatedUser);
                        setTitle(revision.title);
                        setContent(revision.content);
                        if (revision.contentWarnings) { contentWarningsRef.current = revision.contentWarnings; disclaimerNoteRef.current = revision.disclaimerNote || ''; setContentWarnings(contentWarningsRef.current); setDisclaimerNote(disclaimerNoteRef.current); }
                        saveSucceededRef.current = true;
                        releaseNavigationRef.current?.();
                        releaseNavigationRef.current = null;
                        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
                        try { localStorage.removeItem(localDraftKey); } catch {}
                        setLocalRecovery(null);
                        setLocalDraftSaved(false);
                        setSaveState('saved');
                    }}
                />
            )}

            <CharacterPreview
                character={viewingCharacter}
                isOpen={!!viewingCharacter}
                onClose={() => setViewingCharacter(null)}
                chapters={book.chapters}
                previewChapterId={chapter?.status === 'published' ? chapter.id : undefined}
            />
            <WritingDemoModal 
                isOpen={showDemoModal} 
                onClose={handleCloseDemo} 
                finishLabel="Return to manuscript"
                chapterToolUnavailableReason={contentLoadError ? "Retry loading the chapter to use this tool." : isLoadingContent ? "Wait for the chapter to load to use this tool." : undefined}
                onStartWriting={() => {
                    returnToManuscriptAfterTour.current = true;
                    void handleCloseDemo();
                }}
                onOpenTool={(tool: WritingTourTool) => {
                    if (tool === 'guide') setIsSidebarOpen(true);
                    if (tool === 'scanner') setIsScannerOpen(true);
                    if (tool === 'preview') openPreview();
                    if (tool === 'details') {
                        setSideTab('details');
                        if (window.matchMedia('(max-width: 980px)').matches) setMobilePanel('details');
                        requestAnimationFrame(() => {
                            const panel = window.matchMedia('(max-width: 980px)').matches ? mobileDialogRef.current : document.querySelector('.ww-editor-details-rail');
                            panel?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
                        });
                    }
                }}
            />

            {/* Smart Paste Toast */}
            {showSmartPasteToast && (
                <div className="ww-editor-smart-paste-toast fixed top-20 left-1/2 -translate-x-1/2 z-40 w-[90%] max-w-lg animate-in slide-in-from-top-10 fade-in duration-300">
                    <div className="bg-white/95 dark:bg-dark-surface/95 backdrop-blur-md p-4 rounded-2xl shadow-2xl border-2 border-accent/40 flex items-center justify-between gap-4">
                        <button type="button" aria-label="Review pasted characters"
                            className="flex items-center gap-4 cursor-pointer flex-1 group" 
                            onClick={() => setShowSmartPasteToast(false)}
                        >
                            <div className="w-12 h-12 rounded-full bg-accent/15 flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform">
                                <SparklesIcon className="w-7 h-7 text-accent animate-pulse" />
                            </div>
                            <div className="text-left">
                                <p className="font-bold text-gray-900 dark:text-gray-100 text-base">Characters in your pasted text</p>
                                <p className="text-sm text-gray-600 dark:text-gray-300 font-medium group-hover:text-accent transition-colors">Review suggested names before adding them.</p>
                            </div>
                        </button>
                        <button type="button"
                            onClick={event => {
                                const trigger = event.currentTarget;
                                const keyboard = event.detail === 0 && document.activeElement === trigger;
                                setSmartPasteContent(null);
                                setShowSmartPasteToast(false);
                                if (keyboard) requestAnimationFrame(() => {
                                    if (document.activeElement !== document.body && document.activeElement !== trigger) return;
                                    manuscriptStage.current?.querySelector<HTMLElement>('.rte-content[contenteditable=true]')?.focus({ preventScroll: true });
                                });
                            }}
                            className="p-2 bg-gray-100 dark:bg-dark-border rounded-full hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors flex-shrink-0"
                            title="Dismiss" aria-label="Dismiss pasted character suggestions"
                        >
                            <XMarkIcon className="w-5 h-5 text-gray-600 dark:text-gray-300" />
                        </button>
                    </div>
                </div>
            )}

            {/* Smart Paste Assistant Modal */}
            {smartPasteContent && !showSmartPasteToast && (
                <SmartPasteAssistant 
                    isOpen={true}
                    suspended={isPreviewOpen || showDemoModal || isScannerOpen}
                    text={smartPasteContent}
                    existingCharacters={characters}
                    onClose={() => { setSmartPasteContent(null); requestAnimationFrame(() => document.querySelector<HTMLElement>('.rte-content[contenteditable=true]')?.focus()); }}
                    onAddCharacters={handleAddCharacters}
                    onShowDemo={() => setShowDemoModal(true)}
                />
            )}

            <PublishCharacterReviewModal
                isOpen={isReviewOpen}
                characters={smartPastedCharacters}
                onClose={cancelDeferredPublish}
                onPublish={executeDeferredPublish}
            />

            <ChapterScannerModal
                isOpen={isScannerOpen}
                chapterTitle={title}
                htmlContent={content}
                existingCharacters={characters}
                castAvailability={castAvailability}
                onRetryCast={() => refreshScannerCast.current()}
                onClose={closeScanner}
                onAddCharacters={handleAddCharacters}
                onApplyReplacedHtml={handleApplyReplacedHtml}
            />
        </div>

        {/* W1: Post-publish chapter celebration modal */}
        {publishSuccessPresent && book && (
            <div className="ww-presence ww-editor-celebration-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" data-state={showPublishSuccess ? 'open' : 'closed'} inert={!showPublishSuccess} aria-hidden={!showPublishSuccess || undefined}>
                <div ref={publishSuccessRef} role="dialog" aria-modal="true" aria-labelledby="chapter-published-title" tabIndex={-1} className="ww-editor-celebration bg-white dark:bg-dark-surface w-full max-w-md rounded-2xl shadow-2xl p-8 text-center">
                    <div aria-hidden="true" className="ww-editor-celebration-icon w-16 h-16 mx-auto mb-4 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                        <CheckCircleIcon className="w-10 h-10 text-green-600" />
                    </div>
                    <h3 id="chapter-published-title" tabIndex={-1} data-dialog-focus-if-clipped className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-2">Chapter published</h3>
                    <p className="font-semibold text-text-body dark:text-dark-text-body mb-1">'{publishedChapterTitle}' is now live.</p>
                    <p className="ww-editor-celebration-summary text-sm text-text-body dark:text-dark-text-body mb-6">Your chapter is ready for readers. Choose what comes next.</p>
                    <div className="ww-editor-celebration-actions flex flex-col gap-3">
                        <button data-dialog-focus className="ww-writer-success-primary" onClick={() => { setShowPublishSuccess(false); void leaveEditor(`/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(publishedChapterId || chapterId)}`); }}><BookOpenText size={18} />View live chapter</button><button className="ww-writer-success-secondary" onClick={() => { setShowPublishSuccess(false); void leaveEditor(`/write/book/${encodeURIComponent(bookId)}/chapter/new/edit`); }}><Plus size={18} />Write next chapter</button><button className="ww-writer-success-secondary" onClick={() => setShowPublishSuccess(false)}>Continue editing</button>
                        <button
                            onClick={() => { setShowPublishSuccess(false); setIsChapterShareOpen(true); }}
                            className="w-full py-3 rounded-xl font-bold text-white bg-accent hover:bg-primary transition-colors flex items-center justify-center gap-2"
                        >
                            <ShareIcon className="w-5 h-5" /> Share this Chapter
                        </button>
                        <button
                            onClick={() => { setShowPublishSuccess(false); replaceHash(`/write/book/${encodeURIComponent(bookId)}/manage`); }}
                            className="w-full py-2.5 rounded-xl font-semibold text-gray-500 dark:text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich transition-colors"
                        >
                            Back to studio
                        </button>
                    </div>
                </div>
            </div>
        )}

        {isChapterShareOpen && book && (() => {
            const sharedChapter = publishedChapterId
                ? book.chapters.find(c => c.id === publishedChapterId)
                : book.chapters.find(c => c.title === publishedChapterTitle);
            const sharedTitle = decodeDisplayEntities(publishedChapterTitle).trim() || 'Untitled chapter';
            return (
                <ShareModal
                    isOpen={isChapterShareOpen}
                    onClose={() => setIsChapterShareOpen(false)}
                    book={book}
                    chapter={sharedChapter}
                    shareTextOverride={`I just published a new chapter: '${sharedTitle}' in ${storyPresentationTitle}. Read it on WordWeft!`}
                />
            );
        })()}
        </>
    );
};
