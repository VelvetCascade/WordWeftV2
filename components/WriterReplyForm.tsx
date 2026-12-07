import React, { useState, useId } from 'react';
import type { ReaderComment } from '../utils/writerComments';
import type { Comment } from '../types';
import * as api from '../api/client';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { FormDraftNotice } from './FormDraftNotice';
import { ArrowRight } from 'lucide-react';
const initialReply = { text: '' };
const REPLY_LIMIT = 2000;
const validReply = (value:unknown):value is typeof initialReply => !!value && typeof value==='object' && typeof (value as typeof initialReply).text==='string';
export const WriterReplyForm:React.FC<{ownerId:string;thread:ReaderComment;onCancel:React.MouseEventHandler<HTMLButtonElement>;onSent:(reply:Comment)=>void}>=({ownerId,thread,onCancel,onSent})=>{
    const recovery=useRecoverableForm(ownerId,`writer-reply:${thread.bookId}:${thread.chapterId}:${thread.id}`,initialReply,validReply);
    const [sending,setSending]=useState(false);
    const [error,setError]=useState('');
    const [pasteWarning,setPasteWarning]=useState(false);
    const id=useId();
    const replyLength = recovery.value.text.length;
    const atLimit = replyLength >= REPLY_LIMIT;
    const send=async(event:React.FormEvent)=>{
        event.preventDefault();if(!recovery.value.text.trim()||sending)return;
        setSending(true);setError('');
        try{const reply=await api.addChapterComment(thread.bookId,thread.chapterId,thread.paragraphIndex,recovery.value.text.trim(),thread.id);recovery.clear();onSent(reply);}
        catch(failure){setError(failure instanceof Error?failure.message:'Your reply could not be sent. Your draft is kept here.');}
        finally{setSending(false);}
    };
    return <form onSubmit={send}><fieldset className="ww-planning-edit-fields" disabled={sending} aria-busy={sending}><label htmlFor={id}>Your reply</label><textarea id={id} value={recovery.value.text} onChange={event=>{setPasteWarning(false);recovery.setValue({text:event.target.value});}} onPaste={event=>{
        const field=event.currentTarget;
        const inserted=event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
        if(field.value.length-(field.selectionEnd-field.selectionStart)+inserted.length>REPLY_LIMIT){
            event.preventDefault();
            setPasteWarning(true);
        }else setPasteWarning(false);
    }} rows={3} maxLength={REPLY_LIMIT} aria-describedby={`${id}-length${atLimit ? ` ${id}-limit` : ''}${pasteWarning ? ` ${id}-paste-warning` : ''}`} autoFocus required/><small id={`${id}-length`} className="block text-text-body dark:text-dark-text-body">{replyLength.toLocaleString()} / {REPLY_LIMIT.toLocaleString()} characters</small>{atLimit && <p id={`${id}-limit`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">Reply limit reached. Remove text to add more.</p>}{pasteWarning&&<p id={`${id}-paste-warning`} className="text-sm font-semibold text-text-body dark:text-dark-text-body" role="status">Nothing was pasted. Shorten what you copied or free up space in your reply first.</p>}{error&&<p role="alert" className="ww-studio-alert">{error}</p>}<FormDraftNotice {...recovery} onDiscard={recovery.discard}/></fieldset><div><button type="button" onClick={onCancel} disabled={sending}>Cancel</button><button className="ww-studio-primary" disabled={sending||!recovery.value.text.trim()}>{sending?'Sending…':'Post reply'}<ArrowRight size={16}/></button></div></form>;
};
