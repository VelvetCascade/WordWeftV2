import type { Book, Comment } from '../types';

export type ReaderComment = Comment & { bookTitle: string; chapterTitle: string };
export interface ChapterCommentTarget {
    bookId: string;
    bookTitle: string;
    chapterId: string;
    chapterTitle: string;
    commentCount: number;
}

export function writerCommentTargets(books: readonly Book[]): ChapterCommentTarget[] {
    return books.filter(book => book.publicationStatus === 'published').flatMap(book =>
        book.chapters.filter(chapter => chapter.status === 'published' && chapter.commentCount > 0).map(chapter => ({
            bookId: book.id, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title, commentCount: chapter.commentCount,
        })),
    );
}

export async function loadWriterComments(
    targets: readonly ChapterCommentTarget[],
    read: (bookId: string, chapterId: string) => Promise<Comment[]>,
    isActive: () => boolean,
): Promise<{ comments: ReaderComment[]; partialFailure: boolean; failedTargets: ChapterCommentTarget[] }> {
    // A disposed mount can cancel its queue before any requests are dispatched.
    await Promise.resolve();
    const results: ReaderComment[][] = targets.map(() => []);
    let next = 0;
    const failedTargets: ChapterCommentTarget[] = [];
    const worker = async () => {
        while (isActive() && next < targets.length) {
            const index = next++;
            const target = targets[index];
            try {
                results[index] = (await read(target.bookId, target.chapterId)).map(comment => ({ ...comment, bookTitle: target.bookTitle, chapterTitle: target.chapterTitle }));
            } catch {
                failedTargets.push(target);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    return { comments: results.flat().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
        partialFailure: failedTargets.length > 0, failedTargets };
}

/** Group chapter comments under the original thread, including replies to replies. */
export function writerThreadReplies(comments: readonly ReaderComment[]): Map<string, ReaderComment[]> {
    const byId = new Map(comments.map(comment => [comment.id, comment]));
    const roots = new Map<string, string | null>();
    const replies = new Map<string, ReaderComment[]>();
    for (const comment of comments) {
        let cursor = comment;
        const path = new Set<string>();
        let rootId: string | null = null;
        while (!path.has(cursor.id)) {
            if (roots.has(cursor.id)) { rootId = roots.get(cursor.id) ?? null; break; }
            path.add(cursor.id);
            if (!cursor.parentId) { rootId = cursor.id; break; }
            const parent = byId.get(cursor.parentId);
            if (!parent || parent.bookId !== cursor.bookId || parent.chapterId !== cursor.chapterId) break;
            cursor = parent;
        }
        for (const id of path) roots.set(id, rootId);
        if (rootId && rootId !== comment.id) {
            const existing = replies.get(rootId);
            if (existing) existing.push(comment);
            else replies.set(rootId, [comment]);
        }
    }
    return replies;
}

export type WriterInboxFilter = 'all' | 'new' | 'unanswered' | 'replied';
/** Replies by other readers do not resolve the writer's inbox. New means reader activity since the previous visit. */
export function filterWriterComments(comments: readonly ReaderComment[], writerId: string, filter: WriterInboxFilter, bookId = '', lastVisit: string | null = null): ReaderComment[] {
    const byThread = writerThreadReplies(comments);
    return comments.filter(comment => !comment.parentId && comment.userId !== writerId && (!bookId || comment.bookId === bookId)).filter(comment => {
        const replies = byThread.get(comment.id) ?? [];
        const replied = replies.some(reply => reply.userId === writerId);
        if (filter === 'replied') return replied;
        if (filter === 'unanswered') return !replied;
        if (filter === 'new') return [comment, ...replies].some(activity => activity.userId !== writerId && (!lastVisit || Date.parse(activity.createdAt) > Date.parse(lastVisit)));
        return true;
    });
}
export function writerCommentPath(comment: Pick<ReaderComment, 'bookId' | 'chapterId' | 'paragraphIndex'>): string {
    return `/book/${encodeURIComponent(comment.bookId)}/chapter/${encodeURIComponent(comment.chapterId)}` + (comment.paragraphIndex != null ? `?paragraph=${comment.paragraphIndex}` : '');
}
