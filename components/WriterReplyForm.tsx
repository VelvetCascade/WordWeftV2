import React, { useState, useId, useRef, useLayoutEffect } from 'react';
import type { ReaderComment } from '../utils/writerComments';
import type { Comment } from '../types';
import * as api from '../api/client';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { FormDraftNotice } from './FormDraftNotice';
import { ArrowRight } from 'lucide-react';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
const initialReply = { text: '' };
const REPLY_LIMIT = 2000;
const validReply = (value:unknown):value is typeof initialReply => !!value && typeof value==='object' && typeof (value as typeof initialReply).text==='string';
export const WriterReplyForm:React.FC<{ownerId:string;thread:ReaderComment;onCancel:React.MouseEventHandler<HTMLButtonElement>;onSent:(reply:Comment, restoreFocus:boolean)=>void}>=({ownerId,thread,onCancel,onSent})=>{
    const recovery=useRecoverableForm(ownerId,`writer-reply:${thread.bookId}:${thread.chapterId}:${thread.id}`,initialReply,validReply);
    const [sending,setSending]=useState(false);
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
        const field = replyInput.current;
        if ((atLimit || overLimit) && field) revealPlanningFieldFeedback(field, `${id}-limit`);
    }, [atLimit, overLimit, id]);
    const send=async(event:React.FormEvent)=>{
        event.preventDefault();if(!recovery.value.text.trim()||sending||overLimit)return;
        if(keyboardAttempt.current)formRef.current?.focus({preventScroll:true});
        setSending(true);setError('');
        try {
            const text = recovery.value.text.trim();
            const reply = await api.addChapterComment(thread.bookId, thread.chapterId, thread.paragraphIndex, text, thread.id);
            if (!reply || typeof reply.id !== 'string' || !reply.id.trim() || reply.bookId !== thread.bookId
                || reply.chapterId !== thread.chapterId || reply.parentId !== thread.id || reply.userId !== ownerId || reply.content !== text) {
                throw new Error('WordWeft couldn’t confirm the reply in this thread. Your draft is still here.');
            }
            recovery.clear();
            onSent(reply, keyboardAttempt.current && document.activeElement === formRef.current);
        }
        catch(failure){setError(failure instanceof Error?failure.message:'Your reply could not be sent. Your draft is kept here.');}
        finally{setSending(false);}
    };
    return <form ref={formRef} tabIndex={-1} aria-label="Thread reply" aria-busy={sending || undefined} aria-describedby={sending ? `${id}-sending` : undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onSubmit={send} onKeyDown={event=>{
        if(event.defaultPrevented||event.key!=='Escape'||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
            event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||sending)return;
        event.preventDefault();
        event.stopPropagation();
        if(event.repeat)return;
        if(pasteWarning){setPasteWarning(false);return;}
        keepDraftButton.current?.click();
    }}>{error&&<p id={`${id}-error`} ref={errorRef} tabIndex={-1} role="alert" dir="auto" className="ww-studio-alert min-w-0 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{error}</p>}<fieldset className="ww-planning-edit-fields" disabled={sending} aria-busy={sending}><label htmlFor={id}>Your reply</label><p id={`${id}-destination`} className="text-sm text-text-body dark:text-dark-text-body">Your reply appears in <bdi dir="auto">{thread.chapterTitle}</bdi> in <bdi dir="auto">{thread.bookTitle}</bdi>, not as a private message.</p><textarea ref={replyInput} id={id} dir="auto" value={recovery.value.text} onChange={event=>{setPasteWarning(false);if(error)setError('');recovery.setValue({text:event.target.value});}} onPaste={event=>{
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
    }} rows={3} maxLength={REPLY_LIMIT} aria-invalid={overLimit || undefined} aria-describedby={`${id}-destination ${id}-length ${atLimit || overLimit ? ` ${id}-limit` : ''}${pasteWarning ? ` ${id}-paste-warning` : ''}${error ? ` ${id}-error` : ''}`} autoFocus required/><small id={`${id}-length`} className="block text-text-body dark:text-dark-text-body">{replyLength.toLocaleString()} / {REPLY_LIMIT.toLocaleString()} characters</small>{(atLimit || overLimit) && <p id={`${id}-limit`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">{overLimit ? `Remove ${(replyLength - REPLY_LIMIT).toLocaleString()} ${replyLength - REPLY_LIMIT === 1 ? "character" : "characters"} before posting. Your full reply is still here.` : "Reply limit reached. Remove text to add more."}</p>}{pasteWarning&&<p ref={pasteFeedback} id={`${id}-paste-warning`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">Nothing was pasted. Shorten what you copied or free up space in your reply first.</p>}<FormDraftNotice {...recovery} onDiscard={recovery.discard}/></fieldset>{sending && <p id={`${id}-sending`} role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Posting your reply. If it doesn’t go through, your draft stays here.</p>}<div><button ref={keepDraftButton} type="button" onClick={onCancel} disabled={sending}>{recovery.value.text.trim() ? 'Keep draft' : 'Cancel'}</button><button ref={submitButton} className="ww-studio-primary" aria-describedby={error ? `${id}-error` : undefined} disabled={sending||overLimit||!recovery.value.text.trim()} onClick={event=>{keyboardAttempt.current=event.detail===0&&document.activeElement===event.currentTarget;}}>{sending?'Sending…':'Post reply'}<ArrowRight size={16}/></button></div></form>;
};
