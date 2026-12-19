import React, {useEffect,  useState, useId, useRef, useLayoutEffect } from 'react';
import type { ReaderComment } from '../utils/writerComments';
import type { Comment } from '../types';
import * as api from '../api/client';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { FormDraftNotice } from './FormDraftNotice';
import { ArrowRight } from 'lucide-react';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
type ReplyAttempt = { text: string; earlierIds: string[] };
type ReplyDraft = { text: string; unconfirmed?: ReplyAttempt };
const initialReply: ReplyDraft = { text: '' };
const REPLY_LIMIT = 2000;
const validReply = (value: unknown): value is ReplyDraft => {
    if (!value || typeof value !== 'object' || typeof (value as ReplyDraft).text !== 'string') return false;
    const pending = (value as ReplyDraft).unconfirmed;
    return pending === undefined || (!!pending && typeof pending.text === 'string' &&
        Array.isArray(pending.earlierIds) && pending.earlierIds.every(id => typeof id === 'string'));
};
export const WriterReplyForm:React.FC<{ownerId:string;thread:ReaderComment;onCancel:(event:React.MouseEvent<HTMLButtonElement>,keptDraft:'draft'|'unconfirmed'|null)=>void;onSent:(reply:Comment, restoreFocus:boolean)=>void;onDraftStateChange?:(state:'draft'|'unconfirmed'|null)=>void}>=({ownerId,thread,onCancel,onSent,onDraftStateChange})=>{
    const journey = `writer-reply:${thread.bookId}:${thread.chapterId}:${thread.id}`;
    const recovery = useRecoverableForm(ownerId, journey, initialReply, validReply);
    const scope = JSON.stringify([ownerId, journey]);
    const activeScope = useRef(scope); activeScope.current = scope;
    const request = useRef<symbol | null>(null);
    useLayoutEffect(() => () => { request.current = null; }, [scope]);
    const pending = recovery.value.unconfirmed;
    const draftStatus = pending ? 'unconfirmed' : recovery.value.text.trim() ? 'draft' : null;
    const draftStateChange = useRef(onDraftStateChange);
    draftStateChange.current = onDraftStateChange;
    useEffect(() => { draftStateChange.current?.(draftStatus); }, [scope, draftStatus]);
    const [sending,setSending]=useState(false);
    const [checking,setChecking]=useState(false);
    const [error,setError]=useState('');
    const [pasteWarning,setPasteWarning]=useState(false);
    const id=useId();
    const formRef=useRef<HTMLFormElement>(null);
    const submitButton=useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const button = submitButton.current;
        const form = formRef.current;
        if (sending && button && form) revealPlanningFieldFeedback(button, `${id}-sending`, undefined, form);
    }, [sending, id]);
    const errorRef=useRef<HTMLParagraphElement>(null);
    const keepDraftButton=useRef<HTMLButtonElement>(null);
    const pasteFeedback=useRef<HTMLParagraphElement>(null);
    const keyboardAttempt=useRef(false);
    useLayoutEffect(()=>{
        if(sending||!keyboardAttempt.current)return;
        keyboardAttempt.current=false;
        const alert = errorRef.current;
        if (error && alert && document.activeElement === formRef.current) {
            alert.focus({ preventScroll: true });
            const rect = alert.getBoundingClientRect();
            const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
            if (rect.top < 72 || rect.bottom > visibleHeight - 64) {
                alert.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        }
    },[sending,error]);
    const replyLength = recovery.value.text.length;
    const atLimit = replyLength === REPLY_LIMIT;
    const overLimit = replyLength > REPLY_LIMIT;
    const replyInput = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        // Native autofocus can leave the composer underneath the phone dock.
        const field = replyInput.current;
        if (field) revealPlanningFieldFeedback(field, id);
    }, [id]);
    useLayoutEffect(() => {
        const field = replyInput.current;
        if ((atLimit || overLimit) && field) revealPlanningFieldFeedback(field, `${id}-limit`);
    }, [atLimit, overLimit, id]);
    const readMatchingReplies = async (text: string) => {
        const rows = await api.getChapterComments(thread.bookId, thread.chapterId, true);
        const ids = new Set<string>();
        const matches: Comment[] = [];
        const matchesScope = (value: unknown, expected: string) => value == null ||
            (typeof value === 'string' && (!value.trim() || value === expected));
        for (const row of rows) {
            if (!row || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id) ||
                typeof row.content !== 'string' || (row.parentId != null && typeof row.parentId !== 'string') ||
                !matchesScope(row.bookId, thread.bookId) || !matchesScope(row.chapterId, thread.chapterId)) throw new Error('Reply list incomplete');
            ids.add(row.id);
            if (row.parentId !== thread.id || row.content !== text) continue;
            const authorId = row.userId || row.user?.id;
            if (typeof authorId !== 'string' || !authorId.trim() ||
                (row.user?.id && row.userId && row.user.id !== row.userId)) throw new Error('Reply author unconfirmed');
            if (authorId !== ownerId) continue;
            if ((row.paragraphIndex ?? null) !== (thread.paragraphIndex ?? null)) throw new Error('Reply location unconfirmed');
            matches.push({ ...row, bookId: thread.bookId, chapterId: thread.chapterId, userId: ownerId });
        }
        if (!ids.has(thread.id)) throw new Error('Thread unconfirmed');
        return matches;
    };
    const send = async (event: React.FormEvent) => {
        event.preventDefault();
        if (request.current || (!pending && (!recovery.value.text.trim() || overLimit))) return;
        const token = Symbol();
        request.current = token;
        const isCurrent = () => request.current === token && activeScope.current === scope;
        const finishReply = (reply: Comment) => {
            recovery.clear();
            onSent(reply, keyboardAttempt.current && document.activeElement === formRef.current);
        };
        if (keyboardAttempt.current) formRef.current?.focus({ preventScroll: true });
        setSending(true);
        setChecking(true);
        setError('');
        try {
            if (pending) {
                try {
                    const matching = await readMatchingReplies(pending.text);
                    if (!isCurrent()) return;
                    const added = matching.filter(row => !pending.earlierIds.includes(row.id));
                    if (added.length === 1) finishReply(added[0]);
                    else if (added.length === 0) {
                        recovery.setValue({ text: recovery.value.text });
                        setError('No new copy of this reply was found in the thread. Your draft is still here if you want to post it.');
                    } else setError('More than one matching reply was found. Review the thread before posting again. Your draft is still here.');
                } catch {
                    if (isCurrent()) setError('WordWeft still couldn’t confirm the reply. Check again before sending it. Your draft is still here.');
                }
                return;
            }
            const text = recovery.value.text.trim();
            let earlierIds: string[];
            try {
                earlierIds = (await readMatchingReplies(text)).map(row => row.id);
            } catch {
                if (isCurrent()) setError('The thread couldn’t be checked. No reply was sent, and your draft is still here.');
                return;
            }
            if (!isCurrent()) return;
            setChecking(false);
            recovery.setValue({ text: recovery.value.text, unconfirmed: { text, earlierIds } });
            try {
                const reply = await api.addChapterComment(thread.bookId, thread.chapterId, thread.paragraphIndex, text, thread.id);
                if (!isCurrent()) return;
                if (!reply || typeof reply.id !== 'string' || !reply.id.trim() || earlierIds.includes(reply.id) ||
                    reply.bookId !== thread.bookId || reply.chapterId !== thread.chapterId || reply.parentId !== thread.id ||
                    (reply.paragraphIndex ?? null) !== (thread.paragraphIndex ?? null) || reply.userId !== ownerId || reply.content !== text) {
                    throw new Error('Reply not confirmed');
                }
                finishReply(reply);
            } catch (failure) {
                if (!isCurrent()) return;
                if (failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408) {
                    recovery.setValue({ text: recovery.value.text });
                    setError(failure.message || 'Your reply could not be sent. Your draft is still here.');
                } else {
                    setError('WordWeft couldn’t confirm whether the reply was posted. Check the thread before sending again. Your draft is still here.');
                }
            }
        } finally {
            if (isCurrent()) {
                request.current = null;
                setSending(false);
                setChecking(false);
            }
        }
    };
    return <form ref={formRef} tabIndex={-1} aria-label="Thread reply" aria-busy={sending || undefined} aria-describedby={sending ? `${id}-sending` : undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onSubmit={send} onKeyDown={event=>{
        if(event.defaultPrevented||event.key!=='Escape'||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
            event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||sending)return;
        const confirmation = event.target instanceof HTMLElement ? event.target.closest('[role="alertdialog"]') : null;
        if (confirmation && event.currentTarget.contains(confirmation)) return;
        event.preventDefault();
        event.stopPropagation();
        if(event.repeat)return;
        if(pasteWarning){setPasteWarning(false);return;}
        keepDraftButton.current?.click();
    }}>{error&&<p id={`${id}-error`} ref={errorRef} tabIndex={-1} role="alert" dir="auto" className="ww-studio-alert min-w-0 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{error}</p>}<fieldset className="ww-planning-edit-fields" disabled={sending} aria-busy={sending}><label htmlFor={id}>Your reply</label><p id={`${id}-destination`} className="text-sm text-text-body dark:text-dark-text-body">Your reply appears in <bdi dir="auto">{thread.chapterTitle}</bdi> in <bdi dir="auto">{thread.bookTitle}</bdi>, not as a private message.</p><textarea ref={replyInput} id={id} dir="auto" value={recovery.value.text} readOnly={!!pending} onChange={event=>{if(pending)return;setPasteWarning(false);if(error)setError('');recovery.setValue({text:event.target.value});}} onPaste={event=>{
        if(pending)return;
        const field=event.currentTarget;
        const inserted=event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
        if(field.value.length-(field.selectionEnd-field.selectionStart)+inserted.length>REPLY_LIMIT){
            event.preventDefault();
            setPasteWarning(true);
            requestAnimationFrame(() => {
                const warning = pasteFeedback.current;
                if (!warning || document.activeElement !== field) return;
                const box = warning.getBoundingClientRect();
                const height = window.visualViewport?.height ?? window.innerHeight;
                const bottom = height - 68;
                if (box.bottom > bottom) window.scrollBy({ top: box.bottom - bottom + 8, behavior: 'instant' });
                else if (box.top < 96) warning.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
        }else setPasteWarning(false);
    }} rows={3} maxLength={REPLY_LIMIT} aria-invalid={overLimit || undefined} aria-describedby={`${id}-destination ${id}-length ${atLimit || overLimit ? ` ${id}-limit` : ''}${pasteWarning ? ` ${id}-paste-warning` : ''}${error ? ` ${id}-error` : ''}`} autoFocus required/><small id={`${id}-length`} className="block text-text-body dark:text-dark-text-body">{replyLength.toLocaleString()} / {REPLY_LIMIT.toLocaleString()} characters</small>{(atLimit || overLimit) && <p id={`${id}-limit`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">{overLimit ? `Remove ${(replyLength - REPLY_LIMIT).toLocaleString()} ${replyLength - REPLY_LIMIT === 1 ? "character" : "characters"} before posting. Your full reply is still here.` : "Reply limit reached. Remove text to add more."}</p>}{pasteWarning&&<p ref={pasteFeedback} id={`${id}-paste-warning`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">Nothing was pasted. Shorten what you copied or free up space in your reply first.</p>}{!pending && <FormDraftNotice {...recovery} onDiscard={() => { setPasteWarning(false); recovery.discard(); }}/>}</fieldset>{pending && !sending && !error && <p id={`${id}-check-hint`} role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">This reply may already be posted. Check the thread before sending it again.</p>}{sending && <p id={`${id}-sending`} role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">{checking ? pending ? 'Checking this thread for your reply…' : 'Checking the thread before posting your reply…' : 'Posting your reply. If it doesn’t go through, your draft stays here.'}</p>}<div><button ref={keepDraftButton} type="button" onClick={event=>onCancel(event,pending?'unconfirmed':recovery.value.text.trim()?'draft':null)} disabled={sending}>{recovery.value.text.trim() ? 'Keep draft' : 'Cancel'}</button><button ref={submitButton} className="ww-studio-primary" aria-describedby={error ? `${id}-error` : pending && !sending ? `${id}-check-hint` : undefined} disabled={sending||(!pending && (overLimit||!recovery.value.text.trim()))} onClick={event=>{keyboardAttempt.current=event.detail===0&&document.activeElement===event.currentTarget;}}>{sending ? checking ? 'Checking…' : 'Sending…' : pending ? 'Check reply' : 'Post reply'}<ArrowRight size={16}/></button></div></form>;
};
