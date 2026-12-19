import type { Book, Comment } from '../types';

export type ReaderComment = Comment & { bookTitle: string; chapterTitle: string };
export interface ChapterCommentTarget {
    bookId: string;
    bookTitle: string;
    chapterId: string;
    chapterTitle: string;
    commentCount: number | null;
}

export function writerCommentTargets(books: readonly Book[], includeReportedEmpty = false): ChapterCommentTarget[] {
    const label = (value: unknown, fallback: string) =>
        typeof value === 'string' && value.trim() ? value : fallback;
    const knownCount = (count: unknown) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
    return books.filter(book => book.publicationStatus === 'published').flatMap(book =>
        book.chapters.flatMap((chapter, index) => chapter.status === 'published' && (includeReportedEmpty || knownCount(chapter.commentCount) !== 0) ? [{
            bookId: book.id,
            bookTitle: label(book.title, 'Untitled story'),
            chapterId: chapter.id,
            chapterTitle: label(chapter.title, book.studioChapterRosterIncomplete ? '' : `Chapter ${index + 1}`),
            commentCount: knownCount(chapter.commentCount),
        }] : []),
    );
}

/** A date plus a local clock still has no absolute time without an offset. */
export const writerCommentDayWithoutTimeZone = (value: unknown) =>
    typeof value === 'string'
        ? /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/u.exec(value.trim())?.[1]
        : undefined;

export const writerCommentMonthWithoutDay = (value: unknown): string | null =>
    typeof value === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(value.trim()) ? value.trim() : null;

export const writerCommentActivityTimestamp = (value: unknown): number =>
    writerCommentDayWithoutTimeZone(value) || writerCommentMonthWithoutDay(value) ? NaN : writerCommentTimestamp(value);

export function writerCommentTimestamp(value: unknown): number {
    const source = typeof value === 'string' ? value.trim() : '';
    if (!source || /^\d+$/u.test(source)) return NaN;
    const prefix = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/u.exec(source)?.[0];
    if (prefix) {
        const calendar = new Date(prefix + 'T00:00:00Z');
        if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== prefix) return NaN;
    }
    return Date.parse(source);
}

export async function loadWriterComments(
    targets: readonly ChapterCommentTarget[],
    read: (bookId: string, chapterId: string) => Promise<Comment[]>,
    isActive: () => boolean,
    onIncompleteChapter?: (bookId: string, chapterId: string) => void,
): Promise<{ comments: ReaderComment[]; partialFailure: boolean }> {
    // A disposed mount can cancel its queue before any requests are dispatched.
    await Promise.resolve();
    const results: ReaderComment[][] = targets.map(() => []);
    let next = 0;
    let partialFailure = false;
    const worker = async () => {
        while (isActive() && next < targets.length) {
            const index = next++;
            const target = targets[index];
            try {
                const received = await read(target.bookId, target.chapterId);
                const readable = received.filter(comment => comment && typeof comment.id === 'string' && comment.id.trim()
                    && typeof comment.content === 'string'
                    && (typeof comment.bookId !== 'string' || !comment.bookId.trim() || comment.bookId === target.bookId)
                    && (typeof comment.chapterId !== 'string' || !comment.chapterId.trim() || comment.chapterId === target.chapterId));
                if (readable.length < received.length) { partialFailure = true; onIncompleteChapter?.(target.bookId, target.chapterId); }
                results[index] = readable.map(comment => ({
                    ...comment,
                    bookId: typeof comment.bookId === 'string' && comment.bookId.trim() ? comment.bookId : target.bookId,
                    chapterId: typeof comment.chapterId === 'string' && comment.chapterId.trim() ? comment.chapterId : target.chapterId,
                    bookTitle: target.bookTitle,
                    chapterTitle: target.chapterTitle,
                }));
            } catch {
                partialFailure = true;
                onIncompleteChapter?.(target.bookId, target.chapterId);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    const newestFirst = results.flat().map(comment => ({
        comment,
        timestamp: writerCommentTimestamp(comment.createdAt),
    })).sort((a, b) => {
        const leftKnown = Number.isFinite(a.timestamp);
        const rightKnown = Number.isFinite(b.timestamp);
        if (leftKnown && rightKnown) return b.timestamp - a.timestamp;
        return Number(rightKnown) - Number(leftKnown);
    });
    const shown = new Set<string>();
    const comments = newestFirst.flatMap(({ comment }) => {
        const key = commentScopeKey(comment, comment.id);
        if (shown.has(key)) return [];
        shown.add(key);
        return [comment];
    });
    return { comments, partialFailure };
}

export type WriterInboxFilter = 'all' | 'new' | 'unanswered' | 'replied';

type WriterThreadReply = { comment: ReaderComment; parentName?: string };
const commentScopeKey = (comment: ReaderComment, id: string) => JSON.stringify([comment.bookId, comment.chapterId, id]);

/** The API sends flat records. Walk only descendants of real roots in the same chapter. */
export function writerThreadReplies(comments: readonly ReaderComment[]) {
    const children = new Map<string, number[]>();
    comments.forEach((comment, index) => {
        if (!comment.parentId) return;
        const key = commentScopeKey(comment, comment.parentId);
        const siblings = children.get(key);
        if (siblings) siblings.push(index);
        else children.set(key, [index]);
    });
    const replies = new Map<ReaderComment, WriterThreadReply[]>();
    for (const root of comments) {
        if (root.parentId) continue;
        const seen = new Set<string>([root.id]);
        const indices: number[] = [];
        const labels = new Map<number, string>();
        const queue: ReaderComment[] = [root];
        for (let i = 0; i < queue.length; i++) {
            const parent = queue[i];
            for (const index of children.get(commentScopeKey(parent, parent.id)) ?? []) {
                const child = comments[index];
                if (seen.has(child.id)) continue;
                seen.add(child.id);
                indices.push(index);
                if (parent !== root) {
                    const name = parent.user?.name;
                    labels.set(index, typeof name === 'string' && name.trim() ? name.trim() : 'Reader');
                }
                queue.push(child);
            }
        }
        // Retain the inbox's existing newest-first order, independent of nesting depth.
        replies.set(root, indices.sort((a, b) => a - b).map(index => ({ comment: comments[index], parentName: labels.get(index) })));
    }
    return replies;
}

/** Replies by other readers do not resolve the writer's inbox. New means reader activity since the previous visit. */
export function filterWriterComments(comments: readonly ReaderComment[], writerId: string, filter: WriterInboxFilter, bookId = '', lastVisit: string | null = null, repliesByThread = writerThreadReplies(comments)): ReaderComment[] {
    const priorVisit = writerCommentTimestamp(lastVisit);
    const filtered = comments.filter(comment => !comment.parentId && (!bookId || comment.bookId === bookId)).filter(comment => {
        const replies = repliesByThread.get(comment)?.map(reply => reply.comment) ?? [];
        const writerStarted = comment.userId === writerId;
        const readerReplies = writerStarted ? replies.filter(reply => !!reply.userId && reply.userId !== writerId) : [];
        if (writerStarted && !readerReplies.length) return false;
        const readerIds = new Set(readerReplies.map(reply => reply.id));
        const firstReaderTime = readerReplies.reduce((earliest, reply) => {
            const timestamp = writerCommentActivityTimestamp(reply.createdAt);
            return Number.isFinite(timestamp) ? Math.min(earliest, timestamp) : earliest;
        }, Infinity);
        // Starting or updating the question before a reader answers is not a reply to that reader.
        const replied = replies.some(reply => reply.userId === writerId && (!writerStarted
            || Boolean(reply.parentId && readerIds.has(reply.parentId))
            || writerCommentActivityTimestamp(reply.createdAt) > firstReaderTime));
        if (filter === 'replied') return replied;
        if (filter === 'unanswered') return !replied;
        if (filter === 'new') return [comment, ...replies].some(activity => activity.userId !== writerId && (!Number.isFinite(priorVisit) || writerCommentActivityTimestamp(activity.createdAt) > priorVisit));
        return true;
    });
    if (filter !== 'new') return filtered;
    // "New" is about reader activity, including replies on older threads.
    return filtered.map(comment => {
        const activity = [comment, ...(repliesByThread.get(comment) ?? []).map(reply => reply.comment)];
        const latest = activity.reduce((known, message) => {
            const time = writerCommentActivityTimestamp(message.createdAt);
            return message.userId !== writerId && Number.isFinite(time) ? Math.max(known, time) : known;
        }, -Infinity);
        return { comment, latest };
    }).sort((left, right) => left.latest === right.latest ? 0 : right.latest - left.latest).map(item => item.comment);
}
export const isWriterCommentPassage = (index: unknown): index is number =>
    typeof index === 'number' && Number.isSafeInteger(index) && index >= 0;

export function writerCommentPath(comment: Pick<ReaderComment, 'id' | 'bookId' | 'chapterId' | 'paragraphIndex'>): string {
    const query = new URLSearchParams();
    if (isWriterCommentPassage(comment.paragraphIndex)) query.set('paragraph', String(comment.paragraphIndex));
    query.set('discussion', 'all');
    query.set('comment', comment.id);
    return `/book/${encodeURIComponent(comment.bookId)}/chapter/${encodeURIComponent(comment.chapterId)}?${query}`;
}
