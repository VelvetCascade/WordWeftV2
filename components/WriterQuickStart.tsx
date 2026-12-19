import React, { useState, useEffect, useRef } from 'react';
import { readOptionalValue, removeOptionalValue, writeOptionalValue } from '../utils/optionalStorage';
import '../styles/writer-experience.css';
import { writerMilestones, type WriterGuideProgress } from '../utils/writerExperience';
import * as api from '../api/client';
import type { Book, User } from '../types';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import {
    BookOpenIcon,
    CheckCircleIcon,
    ChevronRightIcon,
    CloudArrowUpIcon,
    PencilSquareIcon,
    SparklesIcon,
    Squares2X2Icon,
    UserGroupIcon,
} from './icons/Icons';

interface QuickStartStep {
    id: string;
    icon: React.FC<React.SVGProps<SVGSVGElement>>;
    title: string;
    description: string;
    ctaLabel: string;
}

const STEPS: QuickStartStep[] = [
    {
        id: 'create-book',
        icon: BookOpenIcon,
        title: 'Create Your First Book',
        description: 'Give your private draft a title. Artwork and story details can come later.',
        ctaLabel: 'Create Book →',
    },
    {
        id: 'add-characters', icon: UserGroupIcon, title: 'Add Characters',
        description: 'Build your cast with names, roles, and portraits for your story.', ctaLabel: 'Add Characters →',
    },
    {
        id: 'use-mentions', icon: PencilSquareIcon, title: 'Use @Mentions',
        description: 'Type @ in the editor to link a saved character. Save the chapter to keep the mention.', ctaLabel: 'Try It →',
    },
    {
        id: 'set-mood', icon: SparklesIcon, title: 'Set the Mood',
        description: 'Add an atmosphere to a passage and save it with your chapter.', ctaLabel: 'See How →',
    },
    {
        id: 'world-building', icon: Squares2X2Icon, title: 'Use World Building',
        description: 'Save a scene or a private note to keep the world around your manuscript organized.', ctaLabel: 'Open Story Guide →',
    },
    {
        id: 'publish-chapter',
        icon: CloudArrowUpIcon,
        title: 'Publish a Chapter',
        description: 'Open the chapter list, then select Review release beside a draft to check the release before confirming. Opening the list does not publish anything.',
        ctaLabel: 'Open chapter list →',
    },
];

const guideFields = ['characters', 'mentions', 'atmosphere', 'planning'] as const;
const guideFieldByStep: Record<string, keyof WriterGuideProgress | undefined> = {
    'add-characters': 'characters', 'use-mentions': 'mentions', 'set-mood': 'atmosphere', 'world-building': 'planning',
};
const hiddenKey = (userId: string) => `ww:writer-quickstart:${userId}:hidden`;

interface WriterQuickStartProps {
    currentUser: User;
}

export const WriterQuickStart: React.FC<WriterQuickStartProps> = ({ currentUser }) => {
    const [isHidden, setIsHidden] = useState(() => !!readOptionalValue(hiddenKey(currentUser.id)));
    const [visibilityWarning, setVisibilityWarning] = useState(false);
    const visibilityButton = useRef<HTMLButtonElement>(null);
    const guideHeading = useRef<HTMLHeadingElement>(null);
    const guideRetryButton = useRef<HTMLButtonElement>(null);
    const returnToGuideRetry = useRef(false);
    const restoreVisibilityFocus = useRef<'control' | 'heading' | null>(null);
    useEffect(() => {
        const destination = restoreVisibilityFocus.current;
        if (!destination) return;
        restoreVisibilityFocus.current = null;
        const target = destination === 'heading' ? guideHeading.current : visibilityButton.current;
        target?.focus({ preventScroll: true });
        if (destination === 'heading') {
            target?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [isHidden]);

    const [guideProgress, setGuideProgress] = useState<{ ownerId: string; value: Partial<WriterGuideProgress> } | null>(null);
    const [guideLoading, setGuideLoading] = useState(false);
    const [guideError, setGuideError] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);
    useEffect(() => {
        if (!returnToGuideRetry.current || guideLoading) return;
        returnToGuideRetry.current = false;
        if (guideError && document.activeElement === guideHeading.current) guideRetryButton.current?.focus();
    }, [guideLoading, guideError]);
    useEffect(() => { setIsHidden(!!readOptionalValue(hiddenKey(currentUser.id))); setGuideProgress(null); setVisibilityWarning(false); }, [currentUser.id]);
    useEffect(() => {
        if (isHidden || !currentUser.writtenBooks?.length) return;
        let active = true; setGuideLoading(true); setGuideError(false);
        api.getWriterQuickStart().then(result => {
            if (!active) return;
            const checked: Partial<WriterGuideProgress> = {};
            for (const key of guideFields) if (typeof result?.[key] === 'boolean') checked[key] = result[key];
            setGuideProgress({ ownerId: currentUser.id, value: checked });
            setGuideError(guideFields.some(key => typeof checked[key] !== 'boolean'));
        }).catch(() => { if (active) setGuideError(true); }).finally(() => { if (active) setGuideLoading(false); });
        return () => { active = false; };
    }, [currentUser.id, isHidden, refreshKey]);

    const checkedProgress = guideProgress?.ownerId === currentUser.id ? guideProgress.value : undefined;
    const hasUncheckedProgress = Boolean(currentUser.writtenBooks?.length && guideFields.some(key => typeof checkedProgress?.[key] !== 'boolean'));
    const milestones = writerMilestones(currentUser.writtenBooks || [], { characters: false, mentions: false, atmosphere: false, planning: false, ...checkedProgress });
    const complete = (step: QuickStartStep) => milestones[step.id as keyof typeof milestones];
    const completedSteps = STEPS.filter(complete);
    const completedCount = completedSteps.length;
    const totalSteps = STEPS.length;
    const allComplete = completedCount === totalSteps;
    const progressPercent = (completedCount / totalSteps) * 100;
    const nextStep = hasUncheckedProgress ? undefined : STEPS.find(step => !complete(step));

    if (isHidden) return <><button type="button" ref={visibilityButton} className="ww-studio-text-link min-h-11" onClick={event => {
        setVisibilityWarning(!removeOptionalValue(hiddenKey(currentUser.id)));
        restoreVisibilityFocus.current = event.detail === 0 ? 'heading' : 'control';
        setIsHidden(false);
    }}>Show Studio guide</button>{visibilityWarning && <p role="status">The guide is hidden in this tab. This browser couldn’t save that choice.</p>}</>;

    const guideBook = currentUser.writtenBooks?.find(candidate => candidate.chapters.some(chapter => chapter.status === 'draft'))
        || currentUser.writtenBooks?.[0];
    const chapterAddress = (value: unknown) => typeof value === 'string' && value.trim() !== 'new' ? value.trim() : '';
    const linkedChaptersFor = (book?: Book) => {
        const chapters = book?.chapters ?? [];
        const addresses = new Map<string, number>();
        for (const chapter of chapters) {
            const address = chapterAddress(chapter?.id);
            if (address) addresses.set(address, (addresses.get(address) ?? 0) + 1);
        }
        return chapters.filter(chapter => addresses.get(chapterAddress(chapter?.id)) === 1);
    };
    const editorGuideBook = currentUser.writtenBooks?.find(book => linkedChaptersFor(book).some(chapter => chapter.status === 'draft'));
    const isEditorStep = (step: QuickStartStep) => step.id === 'use-mentions' || step.id === 'set-mood';
    const storyForStep = (step: QuickStartStep) => isEditorStep(step) ? editorGuideBook ?? guideBook : guideBook;
    const needsChapterLinkRecovery = (step: QuickStartStep) => {
        const book = storyForStep(step);
        return isEditorStep(step) && !!book?.chapters.length && !linkedChaptersFor(book).length;
    };
    const stepDestination = (step: QuickStartStep) => {
        const book = storyForStep(step);
        if (!book || step.id === 'create-book') { return '/write/book/create'; }
        if (step.id === 'add-characters') { return `/write/book/${book.id}/manage?tab=characters`; }
        if (step.id === 'world-building') { return `/write/book/${book.id}/manage?tab=scenes`; }
        if (step.id === 'publish-chapter') { return `/write/book/${book.id}/manage`; }
        const bookPath = `/write/book/${encodeURIComponent(book.id)}`;
        if (needsChapterLinkRecovery(step)) return `${bookPath}/manage`;
        const linkedChapters = linkedChaptersFor(book);
        const guideChapter = linkedChapters.find(chapter => chapter.status === 'draft')
            || linkedChapters.find(chapter => chapter.status === 'published') || linkedChapters[0];
        return `${bookPath}/chapter/${guideChapter ? encodeURIComponent(guideChapter.id.trim()) : 'new'}/edit`;
    };

    return (
        <div className="writer-qs">
            <div className="writer-qs-header">
                <div className="writer-qs-header-left">
                    <span className="writer-qs-eyebrow">Studio guide</span>
                    <h3 ref={guideHeading} tabIndex={-1} className="writer-qs-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your first story, one step at a time.</h3>
                    <p className="writer-qs-subtitle">
                        {allComplete
                            ? 'The essentials are in place. Keep shaping the work in your own way.'
                            : hasUncheckedProgress ? 'Saved tool progress is not confirmed.' : `${completedCount.toLocaleString()} of ${totalSteps.toLocaleString()} complete · your next useful step is ready.`
                        }
                    </p>
                </div>
                <button
                    type="button"
                    ref={visibilityButton}
                    className="writer-qs-dismiss !min-h-[44px] min-w-[44px]"
                    onClick={() => {
                        setVisibilityWarning(!writeOptionalValue(hiddenKey(currentUser.id), 'true'));
                        restoreVisibilityFocus.current = 'control';
                        setIsHidden(true);
                    }}
                >
                    Dismiss
                </button>
            </div>

            {visibilityWarning && <p role="status">The guide is shown in this tab. This browser couldn’t save that choice.</p>}
            {guideLoading && <p className="writer-qs-subtitle" role="status">Checking your saved story guide progress…</p>}
            {guideError && <p className="writer-qs-subtitle" role="status">Saved tool progress could not be checked. <button ref={guideRetryButton} type="button" className="ww-studio-text-link" onClick={event => {
                returnToGuideRetry.current = event.detail === 0;
                if (returnToGuideRetry.current) guideHeading.current?.focus();
                setRefreshKey(value => value + 1);
            }}>Try again</button></p>}
            <div className="writer-qs-body">
                <div className="writer-qs-progress-area">
                    <div className="writer-qs-progress-meta"><span>Setup progress</span><strong>{hasUncheckedProgress ? 'Not checked' : `${completedCount.toLocaleString()}/${totalSteps.toLocaleString()}`}</strong></div>
                    <div className="writer-qs-progress-bar" role="progressbar" aria-label="Saved writing milestones" aria-valuemin={0} aria-valuemax={totalSteps} aria-valuenow={hasUncheckedProgress ? undefined : completedCount} aria-valuetext={hasUncheckedProgress ? 'Saved tool progress not confirmed' : `${completedCount.toLocaleString()} of ${totalSteps.toLocaleString()} milestones complete`}>
                        {!hasUncheckedProgress && <div className="writer-qs-progress-fill" style={{ width: `${progressPercent}%` }} />}
                    </div>
                    <div className="writer-qs-rail" aria-label="Writer setup milestones">
                        {STEPS.map((step, index) => {
                            const isComplete = complete(step);
                            const isNext = nextStep?.id === step.id;
                            const field = guideFieldByStep[step.id];
                            const unchecked = hasUncheckedProgress && field !== undefined && typeof checkedProgress?.[field] !== 'boolean';
                            const StepIcon = step.icon;
                            const needsStory = !guideBook && step.id !== 'create-book';
                            const className = `writer-qs-milestone ${isComplete ? 'is-complete' : ''} ${isNext ? 'is-next' : ''}`;
                            const description = isComplete ? `${step.title} completed` : unchecked ? `${step.title}: not checked` : step.title;
                            const content = <>
                                <span>{isComplete ? <CheckCircleIcon /> : <StepIcon />}</span>
                                <small>{isComplete ? 'Done' : needsStory ? 'Create a story first' : unchecked ? 'Not checked' : (index + 1).toLocaleString(undefined, { minimumIntegerDigits: 2 })}</small>
                                <strong>{step.title}</strong>
                            </>;
                            return isComplete || needsStory
                                ? <button key={step.id} type="button" className={className} title={description} disabled>{content}</button>
                                : <a key={step.id} className={className} title={description} href={stepDestination(step)}>{content}</a>;
                        })}
                    </div>
                </div>

                {nextStep && (() => {
                    const NextIcon = nextStep.icon;
                    const nextStory = storyForStep(nextStep);
                    const nextStoryTitle = (typeof nextStory?.title === 'string' ? decodeDisplayEntities(nextStory.title).trim() : '') || 'Untitled story';
                    return (
                        <article key={nextStep.id} className="writer-qs-next">
                            <span className="writer-qs-next-icon"><NextIcon /></span>
                            <div>
                                <span>Up next</span>
                                <h4>{nextStep.title}</h4>
                                <p>{nextStep.description}</p>
                                {needsChapterLinkRecovery(nextStep) && <p>The guide couldn’t confirm a chapter link. Open the chapter list to check your drafts.</p>}
                                {nextStory && nextStep.id !== 'create-book' && <p id="writer-qs-next-story" className="[overflow-wrap:anywhere]">For your story: <bdi dir="auto">{nextStoryTitle}</bdi></p>}
                            </div>
                            <a className="writer-qs-next-link max-md:!min-h-11" href={stepDestination(nextStep)} aria-describedby={nextStory && nextStep.id !== 'create-book' ? "writer-qs-next-story" : undefined}>
                                {needsChapterLinkRecovery(nextStep) ? 'Open chapter list' : nextStep.ctaLabel.replace(' →', '')}<ChevronRightIcon />
                            </a>
                        </article>
                    );
                })()}
            </div>

            {allComplete && <p className="writer-qs-subtitle" role="status">Your first chapter is published. Keep shaping your story at your own pace.</p>}
        </div>
    );
};
