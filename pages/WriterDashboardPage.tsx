import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, Cloud, Heart, MessageCircle, NotebookPen, Plus, Search, Share2, Users } from 'lucide-react';
import type { User, Book, Chapter, Comment } from '../types';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { WriterQuickStart } from '../components/WriterQuickStart';
import { ShareModal } from '../components/ShareModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResilientImage } from '../components/ResilientImage';
import { DisclosureMenu } from '../components/DisclosureMenu';
import { navigatePath } from '../utils/navigation';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { loadWriterComments, writerCommentTargets, filterWriterComments, writerCommentPath, writerThreadReplies, type WriterInboxFilter, type ReaderComment } from '../utils/writerComments';

import { WriterReplyForm } from '../components/WriterReplyForm';
import { readOptionalValue, writeOptionalValue } from '../utils/optionalStorage';
import '../styles/planning.css';
import '../styles/writer-experience.css';
import { readerConversationStats } from '../utils/writerExperience';
import { findResumableChapter } from '../utils/writerDrafts';
import { manuscriptChapterLabel } from '../utils/manuscriptChapterSearch';

interface WriterDashboardProps { currentUser: User; onUserUpdate: (user: User) => void; }
type StudioView = 'overview' | 'stories' | 'comments';
const inboxLabels: Record<WriterInboxFilter, string> = { all: 'All comments', new: 'New', unanswered: 'Unanswered', replied: 'Replied' };
const readView = (): StudioView => {
    const value = new URLSearchParams(window.location.search).get('view');
    return value === 'stories' || value === 'comments' ? value : 'overview';
};
const studioPath = (book: Book) => `/write/book/${book.id}/manage`;
const editPath = (book: Book, chapter?: Chapter) => `/write/book/${book.id}/chapter/${chapter?.id || 'new'}/edit`;

export const WriterDashboardPage: React.FC<WriterDashboardProps> = ({ currentUser, onUserUpdate }) => {
    const [view, setView] = useState<StudioView>(readView);
    const [savedStories] = useState(() => {
        const entry = readHistoryState().wordWeftWriterStories;
        return entry?.userId === currentUser.id ? entry : null;
    });
    const dashboardPath = useRef(window.location.href);
    const [filter, setFilter] = useState<'all' | 'draft' | 'published'>(
        savedStories?.filter === 'draft' || savedStories?.filter === 'published' ? savedStories.filter : 'all',
    );
    const [search, setSearch] = useState(typeof savedStories?.search === 'string' ? savedStories.search.slice(0, 200) : '');
    useEffect(() => {
        if (view === 'stories' && window.location.href === dashboardPath.current) {
            updateHistoryState({ wordWeftWriterStories: { userId: currentUser.id, filter, search } });
        }
    }, [currentUser.id, view, filter, search]);
    const [shareBook, setShareBook] = useState<Book | null>(null);
    const [unpublishTarget, setUnpublishTarget] = useState<Book | null>(null);
    const [pendingBookId, setPendingBookId] = useState<string | null>(null);
    const [actionError, setActionError] = useState('');
    const [comments, setComments] = useState<ReaderComment[]>([]);
    const inboxLoad = useRef<{ replies: ReaderComment[] } | null>(null);
    const inboxSeenAt = useRef<{ userId: string; at: string } | null>(null);
    const [commentsLoading, setCommentsLoading] = useState(false);
    const [commentsError, setCommentsError] = useState('');
    const [commentsRefresh, setCommentsRefresh] = useState(0);
    const [replyTarget, setReplyTarget] = useState<ReaderComment | null>(null);
    const [savedInbox] = useState(() => {
        const entry = readHistoryState().wordWeftWriterInbox;
        if (entry?.userId !== currentUser.id) return null;
        const filter: WriterInboxFilter = ['all', 'new', 'unanswered', 'replied'].includes(entry.filter) ? entry.filter : 'all';
        const bookId = (currentUser.writtenBooks ?? []).some(book => book.id === entry.bookId && book.publicationStatus === 'published')
            ? entry.bookId : '';
        return { userId: currentUser.id, filter, bookId, lastVisit: typeof entry.lastVisit === 'string' ? entry.lastVisit : null };
    });
    const inboxOwner = useRef(currentUser.id);
    const [inboxFilter, setInboxFilter] = useState<WriterInboxFilter>(savedInbox?.filter ?? 'all');
    const [inboxBookId, setInboxBookId] = useState(savedInbox?.bookId ?? '');
    const [lastInboxVisit, setLastInboxVisit] = useState<string | null>(() => savedInbox
        ? savedInbox.lastVisit : readOptionalValue(`ww:writer-inbox:${currentUser.id}`));
    const { trackEvent } = useAnalytics();
    const allBooks = currentUser.writtenBooks || [];
    const published = allBooks.filter(book => book.publicationStatus === 'published');
    const commentTargets = writerCommentTargets(allBooks);
    const commentsSourceKey = JSON.stringify(commentTargets);
    const drafts = allBooks.filter(book => book.publicationStatus === 'draft');
    const totalViews = published.reduce((total, book) => total + (book.viewCount || 0), 0);
    const conversationStats = readerConversationStats(comments, currentUser.id);
    const totalComments = conversationStats.conversations;
    const publishedChapterCount = published.reduce((total, book) => total + book.chapters.filter(chapter => chapter.status === 'published').length, 0);
    const lastWriting = useMemo(() => {
        try {
            const recent = JSON.parse(readOptionalValue(`ww:last-writing:${currentUser.id}`) || 'null');
            if (typeof recent?.bookId === 'string' && typeof recent?.chapterId === 'string') {
                return { bookId: recent.bookId, chapterId: recent.chapterId };
            }
        } catch { /* A malformed local hint must not block access to server drafts. */ }
        return null;
    }, [allBooks, currentUser.id]);
    const resumableChapters = useMemo(() => new Map(allBooks.map(book => [
        book.id,
        findResumableChapter(book.chapters, book.id === lastWriting?.bookId ? lastWriting.chapterId : undefined),
    ])), [allBooks, lastWriting]);
    const recentDraft = useMemo(() => {
        const available = allBooks.flatMap(book => {
            const chapter = resumableChapters.get(book.id);
            return chapter ? [{ book, chapter }] : [];
        });
        return available.find(item => item.book.id === lastWriting?.bookId && item.chapter.id === lastWriting.chapterId)
            || available[available.length - 1]
            || (drafts.length ? { book: drafts[drafts.length - 1], chapter: undefined } : undefined);
    }, [allBooks, drafts, lastWriting, resumableChapters]);
    const recentChapterNumber = recentDraft?.chapter ? recentDraft.book.chapters.indexOf(recentDraft.chapter) + 1 : 0;
    const recentDraftTitle = recentDraft?.chapter ? manuscriptChapterLabel(recentDraft.chapter.title, recentChapterNumber) : recentDraft?.book.title;
    const storyStatuses = ['all', 'published', 'draft'] as const;
    const normalizedSearch = search.trim().toLocaleLowerCase();
    const visibleBooks = allBooks.filter(book => (filter === 'all' || book.publicationStatus === filter)
        && book.title.toLocaleLowerCase().includes(normalizedSearch));
    const clearStoryFilters = () => {
        setSearch('');
        setFilter('all');
        document.getElementById('ww-writer-story-tab-all')?.focus();
    };
    const storyFiltersActive = !!normalizedSearch || filter !== 'all';
    const emptyStoryHeading = normalizedSearch ? 'No matching stories.'
        : filter === 'draft' ? 'No private drafts.'
        : filter === 'published' ? 'No published stories yet.' : 'A blank page is a beginning.';
    const handleStoryFilterKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const index = storyStatuses.indexOf(filter);
        const last = storyStatuses.length - 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
            : event.key === 'ArrowRight' ? (index + 1) % storyStatuses.length
            : event.key === 'ArrowLeft' ? (index - 1 + storyStatuses.length) % storyStatuses.length : null;
        if (next === null) return;
        event.preventDefault();
        const status = storyStatuses[next];
        setFilter(status);
        event.currentTarget.querySelector<HTMLElement>(`#ww-writer-story-tab-${status}`)?.focus();
    };

    useEffect(() => { trackEvent('writing', 'writer_dashboard_view'); }, []);
    useEffect(() => {
        const sync = () => setView(readView());
        window.addEventListener('wordweft:navigate', sync);
        window.addEventListener('popstate', sync);
        window.addEventListener('hashchange', sync);
        return () => { window.removeEventListener('wordweft:navigate', sync); window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
    }, []);
    useEffect(() => {
        if (view === 'stories') return;
        let active = true;
        const request = { replies: [] as ReaderComment[] };
        const loadStartedAt = new Date().toISOString();
        inboxLoad.current = request;
        setCommentsLoading(true);
        setCommentsError('');
        loadWriterComments(commentTargets, api.getChapterComments, () => active).then(result => {
            if (!active) return;
            const chapterKey = (item: { bookId: string; chapterId: string }) => JSON.stringify([item.bookId, item.chapterId]);
            const failed = new Set(result.failedTargets.map(chapterKey));
            setComments(previous => {
                const byId = new Map(result.comments.map(comment => [comment.id, comment]));
                for (const comment of previous) if (failed.has(chapterKey(comment)) && !byId.has(comment.id)) byId.set(comment.id, comment);
                for (const reply of request.replies) if (!byId.has(reply.id)) byId.set(reply.id, reply);
                return [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
            });
            if (inboxLoad.current === request) inboxLoad.current = null;
            if (result.partialFailure) setCommentsError('Some chapter comments could not load. Try again to fetch the rest.');
            else if (view === 'comments' && commentTargets.length) inboxSeenAt.current = { userId: currentUser.id, at: loadStartedAt };
            setCommentsLoading(false);
        });
        return () => {
            active = false;
            if (inboxLoad.current === request) inboxLoad.current = null;
        };
    }, [view, currentUser.id, commentsSourceKey, commentsRefresh]);

    useEffect(() => {
        if (inboxOwner.current === currentUser.id) return;
        inboxOwner.current = currentUser.id;
        setReplyTarget(null); setInboxBookId(''); setInboxFilter('all'); setComments([]); setCommentsError('');
        setLastInboxVisit(readOptionalValue(`ww:writer-inbox:${currentUser.id}`));
    }, [currentUser.id]);
    useEffect(() => {
        if (view !== 'comments') return;
        // Only advance the next visit's baseline after we actually loaded the inbox.
        const rememberSeen = () => {
            const seen = inboxSeenAt.current;
            if (seen?.userId !== currentUser.id) return;
            writeOptionalValue(`ww:writer-inbox:${currentUser.id}`, seen.at);
        };
        window.addEventListener('pagehide', rememberSeen);
        return () => {
            window.removeEventListener('pagehide', rememberSeen);
            rememberSeen();
            inboxSeenAt.current = null;
        };
    }, [view, currentUser.id]);
    useEffect(() => {
        if (view !== 'comments' || window.location.href !== dashboardPath.current) return;
        updateHistoryState({ wordWeftWriterInbox: { userId: currentUser.id, filter: inboxFilter, bookId: inboxBookId, lastVisit: lastInboxVisit } });
    }, [view, currentUser.id, inboxFilter, inboxBookId, lastInboxVisit]);
    const inboxComments = filterWriterComments(comments,currentUser.id,inboxFilter,inboxBookId,lastInboxVisit);
    const inboxReplies = useMemo(() => writerThreadReplies(comments), [comments]);

    const handleUnpublish = async () => {
        if (!unpublishTarget || pendingBookId) return;
        setPendingBookId(unpublishTarget.id);
        setActionError('');
        try { onUserUpdate(await api.unpublishBook(currentUser.id, unpublishTarget.id)); setUnpublishTarget(null); }
        catch (failure) { setActionError(failure instanceof Error ? failure.message : 'The story could not be unpublished.'); }
        finally { setPendingBookId(null); }
    };
    const keepSentReply = (thread: ReaderComment, reply: Comment) => {
        const saved = { ...reply, bookTitle: thread.bookTitle, chapterTitle: thread.chapterTitle };
        inboxLoad.current?.replies.push(saved);
        setComments(current => current.some(comment => comment.id === saved.id) ? current : [...current, saved]);
        setReplyTarget(null);
    };

    const renderStory = (book: Book) => {
        const resumeChapter = resumableChapters.get(book.id);
        return <article key={book.id} className="ww-studio-story-row ww-arrive">
        <a className="ww-studio-story-cover" href={studioPath(book)}><ResilientImage src={book.coverUrl} alt={`Cover of ${book.title}`} fallbackLabel={book.title} variant="cover" className="ww-studio-row-cover" /></a>
        <div className="ww-studio-story-copy"><a href={studioPath(book)}><h3>{book.title}</h3></a><p>{book.genres[0] || book.category || 'Story'} · {book.chapters.length} {book.chapters.length === 1 ? 'chapter' : 'chapters'}</p></div>
        <span className={`ww-studio-status ${book.publicationStatus}`}>{book.publicationStatus === 'published' ? 'Published' : 'Private draft'}</span>
        <DisclosureMenu label={`Actions for ${book.title}`}><a href={studioPath(book)}><NotebookPen size={16} />Manage chapters</a><a href={editPath(book, resumeChapter)}><Plus size={16} />{resumeChapter ? 'Continue draft' : 'New chapter'}</a>{book.publicationStatus === 'published' && <><button onClick={() => setShareBook(book)}><Share2 size={16} />Share story</button><a href={`/write/analytics?book=${encodeURIComponent(book.id)}`}><BookOpen size={16} />Statistics</a><button onClick={() => setUnpublishTarget(book)} disabled={pendingBookId === book.id}>Return to draft</button></>}</DisclosureMenu>
    </article>;
    };

    return (
        <div className="ww-writer-dashboard" data-view={view}>
            <header className="ww-studio-pagehead">
                <span className="ww-studio-eyebrow">{view === 'comments' ? 'Reader conversation' : 'Your writing'}</span>
                <div><div><h1>{view === 'stories' ? 'My stories' : view === 'comments' ? 'Reader comments' : 'Writer studio'}</h1><p>{view === 'overview' ? `Welcome back, ${currentUser.name.split(' ')[0]}. Pick up your draft, or start something new.` : view === 'stories' ? 'Every world you’re building, in one place.' : 'Read what stayed with your readers, and keep the conversation going.'}</p></div>{view !== 'comments' && <a href="/write/book/create" className="ww-studio-primary">New story <Plus size={18} /></a>}</div>
            </header>
            {actionError && <p className="ww-studio-alert" role="alert">{actionError}</p>}

            {view === 'overview' && <>
                {recentDraft ? <section className="ww-studio-resume" aria-label="Continue your draft"><ResilientImage src={recentDraft.book.coverUrl} alt="" fallbackLabel={recentDraft.book.title} variant="cover" className="ww-studio-resume-cover" loading="eager" /><div><span className="ww-studio-eyebrow">Continue your draft</span><h2>{recentDraftTitle}</h2><p>{recentDraft.book.title}{recentDraft.chapter ? ` · Chapter ${recentChapterNumber} · ${recentDraft.chapter.wordCount.toLocaleString()} words` : ' · Ready for its first chapter'}</p><span className="ww-studio-private"><Cloud size={16} />{recentDraft.chapter?.status === 'published' ? 'New edits stay private until published' : recentDraft.chapter?.status === 'scheduled' ? 'Private until its scheduled release' : 'Private until you publish'}</span></div><a href={editPath(recentDraft.book, recentDraft.chapter)} className="ww-studio-primary">Continue writing <ArrowRight size={19} /></a></section> : <section className="ww-studio-resume ww-studio-resume-empty"><div className="ww-studio-empty-icon"><NotebookPen size={30} strokeWidth={1.5} /></div><div><span className="ww-studio-eyebrow">Your next story starts here</span><h2>A place for your unfinished ideas.</h2><p>Create a private draft. Take it one chapter at a time.</p></div><a href="/write/book/create" className="ww-studio-primary">Start a story <ArrowRight size={19} /></a></section>}
                <section className="ww-studio-metrics" aria-label="Writing overview"><article><BookOpen size={20} /><span>Chapter views</span><strong>{totalViews.toLocaleString()}</strong><small>All-time opens · {publishedChapterCount} published chapters</small></article><article><Users size={20} /><span>Followers</span><strong>{(currentUser.followersCount || 0).toLocaleString()}</strong><small>Your writing community</small></article><article><MessageCircle size={20} /><span>Reader conversations</span><strong>{commentsLoading ? '…' : `${totalComments.toLocaleString()}${commentsError ? '+' : ''}`}</strong><a href="/write?view=comments">Open reader conversations <ArrowRight size={14} /></a></article></section>
                <div className="ww-studio-overview-grid"><section className="ww-studio-stories"><header><h2>Your stories</h2><a href="/write?view=stories">View all <ArrowRight size={18} /></a></header>{allBooks.length ? allBooks.slice(0, 4).map(renderStory) : <div className="ww-studio-empty"><BookOpen size={30} /><h3>Your first story is waiting.</h3><p>Add a title, a little context, and the opening chapter.</p><a href="/write/book/create" className="ww-studio-text-link">Create your first story <ArrowRight size={17} /></a></div>}</section><aside className="ww-studio-conversation"><span className="ww-studio-eyebrow">Reader conversation</span><h3>{totalComments ? `${conversationStats.unanswered.toLocaleString()} unanswered ${conversationStats.unanswered === 1 ? 'conversation' : 'conversations'}` : 'Stories start conversations.'}</h3><p>{totalComments ? `${conversationStats.conversations} reader threads · ${conversationStats.readerMessages} reader messages. Your own replies are excluded.` : 'When readers respond to a published chapter, their comments will be here.'}</p><a href="/write?view=comments" className="ww-studio-text-link">Open comments <ArrowRight size={18} /></a>{commentsLoading && <p role="status">Loading reader conversations…</p>}{commentsError && <p role="alert">{commentsError}<button className="ww-studio-text-link" onClick={() => setCommentsRefresh(value => value + 1)}>Try again</button></p>}{filterWriterComments(comments, currentUser.id, 'unanswered').slice(0, 2).map(comment => <div className="ww-studio-recent-thought" key={comment.id}><small>{comment.user.name} · {comment.bookTitle}</small><p>{comment.content.length > 140 ? `${comment.content.slice(0, 140)}…` : comment.content}</p><a href="/write?view=comments" className="ww-studio-text-link">Read and reply <ArrowRight size={14} /></a></div>)}<div className="ww-studio-conversation-rule" /><span className="ww-studio-eyebrow">Your manuscript</span><p>{drafts.length} private {drafts.length === 1 ? 'story' : 'stories'} · {published.length} published</p><a href="/write/analytics" className="ww-studio-text-link">View statistics <ArrowRight size={18} /></a></aside></div>
                <div className="ww-studio-quickstart"><WriterQuickStart currentUser={currentUser} /></div>
            </>}

            {view === 'stories' && <section><div className="ww-studio-story-filters"><div role="tablist" aria-label="Story status" onKeyDown={handleStoryFilterKeys}>{storyStatuses.map(value => <button type="button" role="tab" id={`ww-writer-story-tab-${value}`} aria-controls="ww-writer-story-results" tabIndex={filter === value ? 0 : -1} aria-selected={filter === value} className={filter === value ? 'active' : ''} key={value} onClick={() => setFilter(value)}>{value === 'all' ? 'All stories' : value === 'draft' ? 'Drafts' : 'Published'}<small>{value === 'all' ? allBooks.length : value === 'draft' ? drafts.length : published.length}</small></button>)}</div><label><Search size={17} /><input type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={200} placeholder="Search your stories" aria-label="Search your stories" /></label></div><div className="ww-studio-stories is-story-library" role="tabpanel" id="ww-writer-story-results" aria-labelledby={`ww-writer-story-tab-${filter}`}>{visibleBooks.length ? visibleBooks.map(renderStory) : <div className="ww-studio-empty"><NotebookPen size={32} /><h3>{emptyStoryHeading}</h3><p>{storyFiltersActive ? 'Clear the filters to see all your stories.' : 'Your stories stay private until you choose to publish.'}</p>{storyFiltersActive ? <button type="button" className="ww-studio-primary" onClick={clearStoryFilters}>Clear story filters</button> : <a className="ww-studio-primary" href="/write/book/create">Create a story <Plus size={18} /></a>}</div>}</div></section>}

            {view === 'comments' && <section className="ww-studio-comments">
                <div className="ww-inbox-controls"><label htmlFor="writer-inbox-story">Story<select id="writer-inbox-story" value={inboxBookId} onChange={event=>setInboxBookId(event.target.value)}><option value="">All stories</option>{published.map(book=><option key={book.id} value={book.id}>{book.title}</option>)}</select></label><nav aria-label="Reader inbox filters">{(['all','new','unanswered','replied'] as WriterInboxFilter[]).map(value=><button key={value} aria-label={inboxLabels[value]} aria-describedby={`writer-inbox-count-${value}`} aria-pressed={inboxFilter===value} onClick={()=>setInboxFilter(value)}>{inboxLabels[value]} <small id={`writer-inbox-count-${value}`}>{commentsLoading ? '…' : filterWriterComments(comments,currentUser.id,value,inboxBookId,lastInboxVisit).length}<span className="sr-only"> {commentsLoading ? 'Loading conversations' : 'conversations'}</span></small></button>)}</nav></div>
                <p className="text-sm mb-6">New means reader activity since your previous inbox visit. Replied means you have answered the thread.</p>
                {commentsError&&<div role="alert" className="ww-studio-alert">{commentsError}<button onClick={()=>setCommentsRefresh(value=>value+1)}>Try again</button></div>}
                {commentsLoading&&<p role="status">Loading reader conversations…</p>}
                {inboxComments.map(comment=><article className="ww-studio-comment ww-arrive-quiet" key={comment.id}><header><span className="ww-studio-avatar">{comment.user.name.split(/\s+/).slice(0,2).map(word=>word[0]).join('')}</span><div><strong>{comment.user.name}</strong><p>{comment.bookTitle} · {comment.chapterTitle}</p><a href={writerCommentPath(comment)} className="ww-studio-text-link">{comment.paragraphIndex!=null?`Open passage ${comment.paragraphIndex+1}`:'Open chapter'}</a></div><time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString()}</time></header><p className="ww-studio-comment-content">{comment.content}</p>{(inboxReplies.get(comment.id) ?? []).map(reply=><div className="ww-studio-comment-reply" key={reply.id}><strong>{reply.user.name}</strong><p>{reply.content}</p></div>)}{replyTarget?.id===comment.id?<WriterReplyForm key={comment.id} ownerId={currentUser.id} thread={comment} onCancel={()=>setReplyTarget(null)} onSent={reply => keepSentReply(comment, reply)}/>:<button className="ww-studio-text-link" onClick={()=>setReplyTarget(comment)}><MessageCircle size={16}/>Reply</button>}</article>)}
                {!commentsLoading&&!inboxComments.length&&<div className="ww-studio-empty"><MessageCircle size={34}/><h3>{comments.length?'No comments match these filters.':'No reader comments yet.'}</h3><p>{comments.length?'Try All comments or choose another story.':'Publish and share a chapter to invite a conversation.'}</p>{comments.length?<button className="ww-studio-text-link" onClick={()=>{setInboxFilter('all');setInboxBookId('');}}>Show all comments</button>:<a href="/write?view=stories" className="ww-studio-text-link">Go to your stories <ArrowRight size={18}/></a>}</div>}
            </section>}
            {shareBook && <ShareModal isOpen onClose={() => setShareBook(null)} book={shareBook} shareTextOverride={`Read my story '${shareBook.title}' on WordWeft.`} />}
            <ConfirmDialog isOpen={!!unpublishTarget} title="Unpublish story?" message={`“${unpublishTarget?.title || 'This story'}” will be removed from public reading and return to your drafts. The manuscript stays saved, and you can publish it again.`} confirmLabel="Unpublish story" processingLabel="Unpublishing…" isProcessing={!!pendingBookId} tone="warning" onCancel={() => setUnpublishTarget(null)} onConfirm={handleUnpublish} />
        </div>
    );
};
