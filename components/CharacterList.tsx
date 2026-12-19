import React, { useState, useEffect, useId, useCallback, useRef, useLayoutEffect } from 'react';
import type { Character, Chapter } from '../types';
import * as api from '../api/client';
import { ImageUpload } from './ImageUpload';
import { CharacterAvatar } from './CharacterAvatar';
import { CharacterPreview } from './CharacterPreview';
import { ConfirmDialog } from './ConfirmDialog';
import { PlanningDraftForm } from './PlanningDraftForm';
import { notifyPlanningUpdated, revealPlanningFieldFeedback } from '../utils/planningTools';
import { usePlanningCollection } from '../hooks/usePlanningCollection';
import { PlanningLoadState } from './PlanningLoadState';
import { filterPlanningCharacters, parseCharacterAliases } from '../utils/planningSearch';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

type Visibility = 'PUBLIC'|'PRIVATE';
// Additive contract shared with the reader's spoiler-aware character response.
type PlanningCharacter = Character & { descriptionVisibility?:Visibility; goalVisibility?:Visibility; spoilerDetails?:string; spoilerChapterId?:string; aliases?:string[]; };
interface CharacterListProps { bookId:string; ownerId?:string; readOnly?:boolean; compact?:boolean; }
function characterRevealChapterLabel(chapter: Chapter, index: number, orderKnown: boolean) {
    const title = typeof chapter.title === 'string' ? manuscriptPlainText(chapter.title.replaceAll('<', '&lt;')) : '';
    if (!orderKnown) return title || 'Untitled chapter';
    return `Chapter ${index + 1}${title ? `: ${title}` : ''}`;
}
const characterRevealOptionLabel = (chapter: Chapter, index: number, orderKnown: boolean) =>
    `From ${characterRevealChapterLabel(chapter,index,orderKnown)}${chapter.status==='scheduled'?' · scheduled, not yet released':chapter.status==='draft'?' · draft':''}`;
const revealFromStartLabel = 'Reader can choose to reveal from the start';
const unavailableRevealLabel = 'Previously selected chapter · currently unavailable';
const readableCharacter = (character: PlanningCharacter | null | undefined): character is PlanningCharacter =>
    !!character && typeof character.id === 'string' && Boolean(character.id.trim()) &&
    typeof character.name === 'string' && Boolean(character.name.trim()) &&
    (['role', 'description', 'goal', 'imageUrl', 'spoilerDetails', 'spoilerChapterId'] as const)
        .every(field => character[field] == null || typeof character[field] === 'string') &&
    (character.aliases == null || (Array.isArray(character.aliases) && character.aliases.every(alias => typeof alias === 'string')));
const MAX_CHARACTER_ALIASES = 20;
const CHARACTER_IDENTITY_LIMIT = 50;
type CharacterProseField = 'description' | 'goal' | 'spoilerDetails';
const MAX_CHARACTER_ALIAS_LENGTH = 100;
const aliasValidation = (aliases: string[]) => {
    if (aliases.length > MAX_CHARACTER_ALIASES) return `Use up to ${MAX_CHARACTER_ALIASES} different aliases. Remove ${aliases.length - MAX_CHARACTER_ALIASES} to save.`;
    if (aliases.some(alias => alias.length > MAX_CHARACTER_ALIAS_LENGTH)) return `Keep each alias to ${MAX_CHARACTER_ALIAS_LENGTH} characters or fewer.`;
    return '';
};
const hasCharacterDetails = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
const emptyCharacter = {name:'',role:'',aliases:'',description:'',goal:'',imageUrl:'',imageFileId:'',descriptionVisibility:'PUBLIC' as Visibility,goalVisibility:'PRIVATE' as Visibility,spoilerDetails:'',spoilerChapterId:''};
const Preview = CharacterPreview as React.ComponentType<{character:PlanningCharacter|null;isOpen:boolean;onClose:()=>void;previewChapterId?:string;onPreviewChapterChange?:(chapterId:string)=>void;chapters?:Chapter[];chapterRosterIncomplete?:boolean;characters?:Character[]}>;
export const CharacterList:React.FC<CharacterListProps>=({bookId,ownerId,readOnly=false,compact=false})=>{
    const {data:characterRecords,setData:setCharacters,loading,loadError,retry}=usePlanningCollection<PlanningCharacter>(bookId,useCallback(()=>api.getCharactersByBookId(bookId),[bookId,ownerId]));
    const characters=Array.isArray(characterRecords)?characterRecords.filter(readableCharacter):[];
    const rosterIncomplete=!Array.isArray(characterRecords)||characters.length!==characterRecords.length;
    const [query,setQuery]=useState('');
    const [queryComposing,setQueryComposing]=useState<string|null>(null);
    const composingQuery=useRef(false);
    const characterSearchRef=useRef<HTMLInputElement>(null);
    const firstCharacterMatch=useRef<HTMLHeadingElement>(null);
    const noCharacterMatches=useRef<HTMLParagraphElement>(null);
    const emptyCharacterHeading=useRef<HTMLHeadingElement>(null);
    const rosterRetryOrigin=useRef<HTMLButtonElement|null>(null);
    const rosterRetryControl=useRef<HTMLButtonElement>(null);
    useLayoutEffect(()=>{
        if(loading||!rosterRetryOrigin.current)return;
        const trigger=rosterRetryOrigin.current;
        rosterRetryOrigin.current=null;
        if(rosterIncomplete||loadError||(document.activeElement!==trigger&&document.activeElement!==document.body))return;
        const target=firstCharacterMatch.current??characterSearchRef.current??emptyCharacterHeading.current;
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'center',behavior:'instant'});
    },[loading,loadError,rosterIncomplete]);
    const [visibility,setVisibility]=useState('all');
    const [chapterError,setChapterError]=useState('');
    const [chapterAttempt,setChapterAttempt]=useState(0);
    const revealChapterSelect=useRef<HTMLSelectElement>(null);
    const [chapters,setChapters]=useState<Chapter[]>([]);
    const [chapterCheck,setChapterCheck]=useState<{bookId:string;attempt:number;result:'loaded'|'failed';rosterIncomplete?:boolean}|null>(null);
    const chapterOrderKnown = chapterCheck?.bookId === bookId && chapterCheck.attempt === chapterAttempt
        && chapterCheck.result === 'loaded' && chapterCheck.rosterIncomplete === false;
    const [editing,setEditing]=useState<PlanningCharacter|'new'|null>(null);
    const [identityPasteWarnings,setIdentityPasteWarnings]=useState({name:false,role:false});
    const [prosePasteWarning,setProsePasteWarning]=useState<CharacterProseField|null>(null);
    useEffect(()=>{setIdentityPasteWarnings({name:false,role:false});setProsePasteWarning(null);},[editing]);
    const addCharacterRef=useRef<HTMLButtonElement>(null);
    const firstCharacterRef=useRef<HTMLButtonElement>(null);
    const editOrigin=useRef<HTMLButtonElement|'empty'|null>(null);
    const restoreOnCancel=useRef(false);
    useLayoutEffect(()=>{
        if(editing||!restoreOnCancel.current)return;
        restoreOnCancel.current=false;
        const origin=editOrigin.current;
        editOrigin.current=null;
        if(document.activeElement!==document.body)return;
        const target=origin==='empty' ? firstCharacterRef.current ?? addCharacterRef.current : origin;
        if(target?.isConnected)target.focus();
    },[editing]);
    const [selectedCharacter,setSelectedCharacter]=useState<PlanningCharacter|null>(null);
    const [deleteTarget,setDeleteTarget]=useState<PlanningCharacter|null>(null);
    const [busyAction,setBusyAction]=useState<string|null>(null);
    const [deleteError,setDeleteError]=useState('');
    const characterHeadings=useRef(new Map<string,HTMLHeadingElement>());
    const deleteFocus=useRef<{ neighbors: string[]; button: HTMLButtonElement }|null>(null);
    useEffect(()=>{
        if(deleteTarget||!deleteFocus.current)return;
        const pending=deleteFocus.current;
        deleteFocus.current=null;
        const frame=requestAnimationFrame(()=>{
            if(document.activeElement!==document.body&&document.activeElement!==pending.button)return;
            const target=pending.neighbors.map(id=>characterHeadings.current.get(id)).find(node=>node?.isConnected)
                ?? firstCharacterRef.current ?? characterSearchRef.current ?? addCharacterRef.current;
            target?.focus({preventScroll:true});
            target?.scrollIntoView({block:'center',behavior:'instant'});
        });
        return()=>cancelAnimationFrame(frame);
    },[deleteTarget]);
    const editingCharacterId=editing && editing!=='new' ? editing.id : null;
    const [saveError,setSaveError]=useState('');
    const [creationUnconfirmed,setCreationUnconfirmed]=useState(false);
    const creationNoticeId=useId();
    const [success,setSuccess]=useState('');
    const [isImageUploading,setIsImageUploading]=useState(false);
    const [previewChapterId,setPreviewChapterId]=useState('');
    useEffect(() => { setPreviewChapterId(''); }, [editing]);
    const [rosterPreviewChapterId,setRosterPreviewChapterId]=useState('');
    const prefix=useId();
    const checkProsePaste=(event:React.ClipboardEvent<HTMLTextAreaElement>,key:CharacterProseField)=>{
        const field=event.currentTarget;
        const selection=(field.selectionEnd??0)-(field.selectionStart??0);
        const pasted=event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
        const exceeds=field.value.length-selection+pasted.length>field.maxLength;
        if(exceeds){
            event.preventDefault();
            revealPlanningFieldFeedback(field,`${prefix}-${key}-paste`);
        }
        setProsePasteWarning(exceeds?key:null);
    };
    const proseWarningId=(field:CharacterProseField)=>`${prefix}-${field}-paste`;
    const proseWarning=(field:CharacterProseField,limit:number)=>prosePasteWarning===field&&
        <p id={proseWarningId(field)} role="status" className="text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Shorten your text to fit {limit.toLocaleString()} characters.</p>;
    useEffect(()=>{setEditing(null);setSelectedCharacter(null);setDeleteTarget(null);setDeleteError('');setSuccess('');setQuery('');setVisibility('all');setPreviewChapterId('');},[bookId,ownerId]);
    useEffect(()=>{
        let active=true;setChapters([]);setChapterError('');
        api.getBookById(bookId).then(book=>{if(active){setChapters(book?.chapters||[]);setChapterCheck({bookId,attempt:chapterAttempt,result:'loaded',rosterIncomplete:!book || book.chapterRosterIncomplete});}}).catch(()=>{if(active){setChapterError('Chapter choices could not load. Your selected reveal is kept.');setChapterCheck({bookId,attempt:chapterAttempt,result:'failed'});}});
        return()=>{active=false;};
    },[bookId,chapterAttempt]);
    useEffect(()=>{setSaveError('');setCreationUnconfirmed(false);},[editing]);
    const save=async(draft:typeof emptyCharacter,clear:()=>void)=>{
        const aliases = parseCharacterAliases(draft.aliases);
        if(!draft.name.trim()||aliasValidation(aliases)||busyAction||isImageUploading||creationUnconfirmed||!editing)return;
        setBusyAction('save');setSaveError('');setSuccess('');
        try{
            const payload={...draft,aliases,name:draft.name.trim(),bookId,spoilerChapterId:draft.spoilerChapterId||null,imageFileId:draft.imageFileId||undefined};
            const saved=editing==='new'?await api.createCharacter(payload):await api.updateCharacter(editing.id,payload);
            if (editing === 'new' && (!readableCharacter(saved) || saved.bookId !== bookId ||
                characters.some(character => character.id === saved.id))) {
                setCreationUnconfirmed(true);
                return;
            }
            if (editing !== 'new' && (!saved || saved.id !== editing.id || saved.bookId !== bookId ||
                typeof saved.name !== 'string' || !saved.name.trim())) {
                throw new Error('WordWeft couldn’t confirm this character update. Your edits are still here.');
            }
            setCharacters(current=>{
                const records=Array.isArray(current)?current:[];
                return editing==='new'?[...records,saved]:records.map(char=>char?.id===saved.id?saved:char);
            });
            clear();setEditing(null);setSuccess('Character saved online.');notifyPlanningUpdated(bookId);
        }catch(failure){setSaveError(failure instanceof Error?failure.message:'The character could not be saved. Your draft is kept here.');}finally{setBusyAction(null);}
    };
    const remove=async(event:React.MouseEvent<HTMLButtonElement>)=>{
        if(!deleteTarget||deleteTarget.id===editingCharacterId||busyAction)return;
        const button=event.currentTarget;
        const byKeyboard=event.detail===0&&document.activeElement===button;
        const index=visibleCharacters.findIndex(character=>character.id===deleteTarget.id);
        const neighbors=index<0?[]:[visibleCharacters[index+1]?.id,visibleCharacters[index-1]?.id].filter((id): id is string=>!!id);
        setBusyAction('delete');setDeleteError('');
        try{
            await api.deleteCharacter(deleteTarget.id);
            if(byKeyboard)deleteFocus.current={neighbors,button};
            setCharacters(current=>Array.isArray(current)?current.filter(char=>char?.id!==deleteTarget.id):[]);
            setDeleteTarget(null);notifyPlanningUpdated(bookId);
        }catch(failure){setDeleteError(failure instanceof Error&&failure.message?failure.message:'The character could not be deleted.');}
        finally{setBusyAction(null);}
    };
    const initial=editing&&editing!=='new'?{name:editing.name||'',role:editing.role||'',aliases:(editing.aliases||[]).join(', '),description:editing.description||'',goal:editing.goal||'',imageUrl:editing.imageUrl||'',imageFileId:editing.imageFileId||'',descriptionVisibility:editing.descriptionVisibility||'PUBLIC',goalVisibility:editing.goalVisibility||'PRIVATE',spoilerDetails:editing.spoilerDetails||'',spoilerChapterId:editing.spoilerChapterId||''}:emptyCharacter;
    const publicCharacter=(char:PlanningCharacter):PlanningCharacter=>({...char,description:char.descriptionVisibility==='PRIVATE'?'':char.description,goal:char.goalVisibility==='PUBLIC'?char.goal:'',spoilerDetails:char.spoilerDetails,aliases:[]});
    const spoilerTiming=(character:PlanningCharacter)=>{
        const gate=character.spoilerChapterId;
        if(!gate)return 'No chapter restriction';
        if(chapterCheck?.bookId!==bookId||chapterCheck.attempt!==chapterAttempt)return 'Checking reveal chapter…';
        if(chapterCheck.result==='failed')return 'Reveal chapter not verified';
        const index=chapters.findIndex(chapter=>chapter.id===gate);
        if(index<0)return chapterOrderKnown ? 'Hidden · reveal chapter unavailable' : 'Hidden · reveal chapter not verified';
        const chapter=chapters[index];
        const label=characterRevealChapterLabel(chapter,index,chapterOrderKnown);
        return chapter.status==='published' ? `Reveal from ${label}` : `Hidden until ${label} is published`;
    };
    const visibleCharacters=filterPlanningCharacters(readOnly?characters.map(publicCharacter):characters,query,visibility);
    return <div className="ww-story-tool ww-characters-tool"><div className="ww-story-tool-heading"><div>{!compact&&<><span>Story guide</span><h3>Characters</h3></>}<p>{readOnly ? 'Meet the characters and explore the details the writer has chosen to share.' : 'Keep motivations and relationships close to the manuscript. Choose which details readers can see.'}</p></div>{!readOnly&&ownerId&&<button ref={addCharacterRef} className="ww-story-tool-add" disabled={!!editing} onClick={event=>{editOrigin.current=event.currentTarget;setEditing('new');setSuccess('');}}><span>+</span>Add character</button>}</div>
        <PlanningLoadState loading={loading} error={loadError} retry={retry} label="characters"/>
        {rosterIncomplete&&!loadError&&<div className="ww-studio-alert">
            <p id={`${prefix}-partial-roster`} role="status">{loading?'Retrying character profiles…':characters.length?'Some character profiles couldn’t be shown. Available characters are still listed.':'The character list couldn’t be read.'}</p>
            <button ref={rosterRetryControl} type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" aria-describedby={`${prefix}-partial-roster`}
                aria-disabled={loading||undefined} aria-busy={loading||undefined} onClick={event=>{
                    if(loading)return;
                    rosterRetryOrigin.current=event.detail===0&&document.activeElement===event.currentTarget?event.currentTarget:null;
                    retry();
                }}>Retry missing characters</button>
        </div>}
        {success&&<p role="status">{success}</p>}
        {editing&&ownerId&&<PlanningDraftForm disabled={busyAction==='save'||isImageUploading} key={editing==='new'?'new':editing.id} ownerId={ownerId} journey={`character:${bookId}:${editing==='new'?'new':editing.id}`} initial={initial}>{(draft,update,clear)=>{
            const aliasError=aliasValidation(parseCharacterAliases(draft.aliases));
            const needsName=!draft.name.trim()&&Boolean(draft.name||draft.role||draft.aliases||draft.description||draft.goal||draft.imageUrl||draft.spoilerDetails);
            const focusRequiredName=()=>{
                const field=document.getElementById(`${prefix}-name`);
                if(!(field instanceof HTMLInputElement))return;
                field.focus({preventScroll:true});
                revealPlanningFieldFeedback(field,`${prefix}-name-label`);
            };
            const updateAliases = (field: HTMLInputElement) => {
                const value = field.value;
                const nextError = aliasValidation(parseCharacterAliases(value));
                update({ ...draft, aliases: value });
                if (nextError && nextError !== aliasError) revealPlanningFieldFeedback(field, `${prefix}-aliases-error`);
            };
            const revealIndex=chapters.findIndex(ch=>ch.id===draft.spoilerChapterId&&ch.status==='published');
            const previewIndex=chapters.findIndex(ch=>ch.id===previewChapterId&&ch.status==='published');
            const spoilerAvailable=!draft.spoilerChapterId||(revealIndex>=0&&previewIndex>=revealIndex);
            const selectedRevealIndex=chapters.findIndex(chapter=>chapter.id===draft.spoilerChapterId);
            const selectedRevealLabel=!draft.spoilerChapterId?revealFromStartLabel
                :selectedRevealIndex>=0?characterRevealOptionLabel(chapters[selectedRevealIndex],selectedRevealIndex,chapterOrderKnown):unavailableRevealLabel;
            return <><h4 className="text-xl font-serif font-bold mb-5">{editing==='new'?'New character':'Edit character'}</h4><div className="ww-planning-fields">
                <div className="ww-planning-pair">{(['name','role'] as const).map(field=>{
                    const inputId=`${prefix}-${field}`;
                    const warning=identityPasteWarnings[field];
                    return <div className="ww-planning-field" key={field}>
                        <label htmlFor={inputId} id={`${inputId}-label`}>{field==='name'?'Name':'Role'} {field==='name'&&<small>(required)</small>} <small>{draft[field].length}/{CHARACTER_IDENTITY_LIMIT}</small></label>
                        <input id={inputId} dir="auto" autoFocus={field==='name'} aria-required={field==='name'||undefined} maxLength={CHARACTER_IDENTITY_LIMIT} value={draft[field]}
                            aria-describedby={warning ? `${inputId}-paste` : undefined}
                            onChange={event=>{setIdentityPasteWarnings(previous=>({...previous,[field]:false}));update({...draft,[field]:event.target.value});}}
                            onPaste={event=>{
                                const input=event.currentTarget;
                                const text=event.clipboardData.getData('text/plain').replace(/[\r\n]/g,'');
                                const selection=(input.selectionEnd??0)-(input.selectionStart??0);
                                const exceeds=input.value.length-selection+text.length>CHARACTER_IDENTITY_LIMIT;
                                setIdentityPasteWarnings(previous=>({...previous,[field]:exceeds}));
                                if(exceeds){
                                    event.preventDefault();
                                    revealPlanningFieldFeedback(input,`${inputId}-paste`);
                                }
                            }}/>
                        {warning&&<p id={`${inputId}-paste`} role="status" className="text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Shorten the text to fit this {CHARACTER_IDENTITY_LIMIT}-character field.</p>}
                    </div>;
                })}</div>
                <div className="ww-planning-field"><label htmlFor={`${prefix}-aliases`}>Aliases <small>(optional)</small></label><input id={`${prefix}-aliases`} dir="auto" aria-invalid={aliasError ? true : undefined} aria-describedby={`${prefix}-aliases-hint${aliasError ? ` ${prefix}-aliases-error` : ''}`} value={draft.aliases} placeholder="Pen name, nickname, secret identity" onChange={event => updateAliases(event.currentTarget)} onPaste={event => {
                    const field = event.currentTarget;
                    const raw = event.clipboardData.getData('text/plain');
                    if (!/[\r\n\u2028\u2029]/u.test(raw)) return;
                    event.preventDefault();
                    const pasted = parseCharacterAliases(raw.replace(/[\r\n\u2028\u2029]+/gu, ',')).join(', ');
                    if (!pasted) return;
                    const start = field.selectionStart ?? field.value.length;
                    const end = field.selectionEnd ?? start;
                    const left = field.value.slice(0, start).trimEnd();
                    const right = field.value.slice(end).trimStart();
                    // Each pasted line is a complete name, not a continuation of an existing alias.
                    const before = left && !/[,،，、]$/u.test(left) ? ', ' : '';
                    const after = right && !/^[,،，、]/u.test(right) ? ', ' : '';
                    field.setRangeText(before + pasted + after, start, end, 'end');
                    updateAliases(field);
                }}/><small id={`${prefix}-aliases-hint`}>Separate up to 20 names with commas, or paste one per line (100 characters each). Aliases are private planning names; use public background for names readers should see.</small>{aliasError && <p id={`${prefix}-aliases-error`} role="status" className="text-sm font-semibold text-danger dark:text-red-300">{aliasError}</p>}</div>
                {(['description','goal'] as const).map(field=><div className="ww-planning-field" key={field}><label htmlFor={`${prefix}-${field}`}>{field==='description'?'Background':'Goal / motivation'} <small>{draft[field].length}/{field==='description'?500:200}</small></label><textarea id={`${prefix}-${field}`} dir="auto" maxLength={field==='description'?500:200} value={draft[field]}
                    aria-describedby={prosePasteWarning===field?proseWarningId(field):undefined}
                    onPaste={event=>checkProsePaste(event,field)}
                    onChange={event=>{setProsePasteWarning(null);update({...draft,[field]:event.target.value});}}/>{proseWarning(field,field==='description'?500:200)}<label htmlFor={`${prefix}-${field}-visibility`}>{field==='description'?'Background':'Goal'} visibility</label><select id={`${prefix}-${field}-visibility`} aria-describedby={`${prefix}-${field}-visibility-help`} value={draft[field==='description'?'descriptionVisibility':'goalVisibility']} onChange={event=>update({...draft,[field==='description'?'descriptionVisibility':'goalVisibility']:event.target.value as Visibility})}>
                    <option value="PRIVATE">Only you</option><option value="PUBLIC">Readers</option>
                </select><small id={`${prefix}-${field}-visibility-help`}>{draft[field==='description'?'descriptionVisibility':'goalVisibility']==='PUBLIC'?'Included in the reader’s character guide.':'Only you can see this in your planning notes.'}</small></div>)}
                <div className="ww-planning-field"><label htmlFor={`${prefix}-spoilers`}>Spoiler details <small>(optional · {draft.spoilerDetails.length}/2000)</small></label><textarea id={`${prefix}-spoilers`} dir="auto" maxLength={2000} value={draft.spoilerDetails}
                    aria-describedby={prosePasteWarning==='spoilerDetails'?proseWarningId('spoilerDetails'):undefined}
                    onPaste={event=>checkProsePaste(event,'spoilerDetails')}
                    onChange={event=>{setProsePasteWarning(null);update({...draft,spoilerDetails:event.target.value});}}/>{proseWarning('spoilerDetails',2000)}<label htmlFor={`${prefix}-reveal`}>Reveal spoiler details</label><select id={`${prefix}-reveal`} ref={revealChapterSelect} aria-describedby={`${prefix}-reveal-selected`} value={draft.spoilerChapterId} onChange={event=>update({...draft,spoilerChapterId:event.target.value})}>
                    <option value="">{revealFromStartLabel}</option>{chapters.map((ch,index)=><option value={ch.id} key={ch.id}>{characterRevealOptionLabel(ch,index,chapterOrderKnown)}</option>)}
                    {draft.spoilerChapterId&&selectedRevealIndex<0&&<option value={draft.spoilerChapterId}>{unavailableRevealLabel}</option>}
                </select><small id={`${prefix}-reveal-selected`} className="[overflow-wrap:anywhere]">Selected: <bdi dir="auto">{selectedRevealLabel}</bdi></small><small>Spoilers tied to an unreleased chapter stay hidden until it’s published. Private fields stay hidden; spoiler details require the reader to choose Reveal.</small></div>
                {chapterError&&<div className="ww-studio-alert" role="alert">{chapterError}<button type="button" onClick={event=>{
                    if(event.detail===0&&document.activeElement===event.currentTarget){
                        const picker=revealChapterSelect.current;
                        picker?.focus({preventScroll:true});
                        picker?.scrollIntoView({block:'center',behavior:'instant'});
                    }
                    setChapterAttempt(value=>value+1);
                }}>Retry chapter choices</button></div>}
                <ImageUpload value={draft.imageUrl} onChange={(url,fileId)=>update({...draft,imageUrl:url,imageFileId:fileId||''})} label="Portrait (optional)" aspectRatio={1} cropShape="circle" disabled={!!busyAction} onBusyChange={setIsImageUploading}/>
                <details className="ww-planning-preview"><summary>Public reader preview</summary><div className="ww-planning-field mt-3"><label htmlFor={`${prefix}-preview-chapter`}>Preview reading context</label><select id={`${prefix}-preview-chapter`} value={previewChapterId} onChange={event=>setPreviewChapterId(event.target.value)}><option value="">Before a chapter reveal</option>{chapters.map((ch,index)=>ch.status==='published'?<option key={ch.id} value={ch.id}>{characterRevealChapterLabel(ch,index,chapterOrderKnown)}</option>:null)}</select></div><h5 dir="auto">{draft.name||'Character name'}</h5><p dir="auto">{decodeDisplayEntities(draft.role)}</p>{draft.descriptionVisibility==='PUBLIC'&&draft.description&&<><h5>Background</h5><p dir="auto">{draft.description}</p></>}{draft.goalVisibility==='PUBLIC'&&draft.goal&&<><h5>Current goal</h5><p dir="auto">{draft.goal}</p></>}{draft.spoilerDetails&&(spoilerAvailable?<details><summary>Reveal spoiler details</summary><p dir="auto">{draft.spoilerDetails}</p></details>:<p>Spoiler details are hidden in this chapter context.</p>)}{draft.descriptionVisibility==='PRIVATE'&&draft.goalVisibility==='PRIVATE'&&<p>Background and goal are private.</p>}</details>
            </div>{saveError&&<p role="alert" className="ww-studio-alert ww-character-save-error">{saveError}</p>}{creationUnconfirmed&&<div className="ww-studio-alert ww-character-save-error"><p id={creationNoticeId} role="alert">WordWeft couldn’t confirm the new character. Your draft is still here. Check saved characters before starting again so you don’t create a duplicate.</p><button type="button" className="mt-2 min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2" aria-busy={loading || undefined} aria-disabled={loading || undefined} onClick={()=>{if(!loading)retry();}}>{loading?'Checking saved characters…':'Refresh saved characters'}</button></div>}<div className="ww-planning-actions">{needsName&&!creationUnconfirmed&&<button type="button" id={`${prefix}-name-recovery`} className="min-h-11 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={focusRequiredName}>Enter a character name to save</button>}<button disabled={!!busyAction||isImageUploading} onClick={event=>{restoreOnCancel.current=event.detail===0;setEditing(null);}}>Cancel</button><button className="primary" disabled={!draft.name.trim()||!!aliasError||!!busyAction||isImageUploading||creationUnconfirmed} aria-describedby={creationUnconfirmed ? creationNoticeId : needsName ? `${prefix}-name-recovery` : undefined} onClick={()=>save(draft,clear)}>{busyAction==='save'?'Saving…':isImageUploading?'Uploading portrait…':creationUnconfirmed?'Save not confirmed':'Save character'}</button></div></>;
        }}</PlanningDraftForm>}
        {!editing&&!loading&&!loadError&&!rosterIncomplete&&!characters.length&&<div className="ww-tool-empty"><span>Cast</span><h4 ref={emptyCharacterHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2">{readOnly ? 'No character profiles have been shared yet.' : 'Who carries this story?'}</h4><p>{readOnly ? 'You can still read the story without a character guide.' : 'Start with the person whose choices move the plot. Their details can evolve as you write.'}</p>{!readOnly&&ownerId&&<button ref={firstCharacterRef} onClick={()=>{editOrigin.current='empty';setEditing('new');}}>Create the first character →</button>}</div>}
        {!!characters.length&&<div className="ww-planning-controls"><label htmlFor={`${prefix}-search`}>Search characters<input ref={characterSearchRef} id={`${prefix}-search`} dir="auto" type="search" className="[&::-webkit-search-cancel-button]:appearance-none" value={queryComposing??query} placeholder={readOnly ? 'Name, role, or public detail' : 'Name, alias, role, or detail'}
            aria-describedby={query.trim() && queryComposing===null && visibleCharacters.length>0 ? `${prefix}-search-help` : undefined}
            onKeyDown={event=>{
                if(event.key!=='Enter'||event.repeat||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey
                    ||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||composingQuery.current||!query.trim())return;
                const result=firstCharacterMatch.current??noCharacterMatches.current;
                if(!result)return;
                event.preventDefault();
                result.focus({preventScroll:true});
                result.scrollIntoView({block:'center',behavior:'instant'});
            }}
            onCompositionStart={event=>{composingQuery.current=true;setQueryComposing(event.currentTarget.value);}}
            onCompositionEnd={event=>{if(!composingQuery.current)return;composingQuery.current=false;setQueryComposing(null);setQuery(event.currentTarget.value);}}
            onChange={event=>{if(composingQuery.current)setQueryComposing(event.currentTarget.value);else setQuery(event.currentTarget.value);}}/></label>{query.trim()&&queryComposing===null&&<button type="button" aria-label="Clear character search" className="min-h-11 self-end px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={()=>{setQuery('');characterSearchRef.current?.focus();}}>Clear search</button>}{!readOnly&&<label htmlFor={`${prefix}-filter`}>Field visibility<select id={`${prefix}-filter`} value={visibility} onChange={event=>setVisibility(event.target.value)}><option value="all">All characters</option><option value="public">Has public details</option><option value="private">Has private details</option></select></label>}</div>}
        {query.trim()&&queryComposing===null&&visibleCharacters.length>0&&<p id={`${prefix}-search-help`} className="ww-planning-help">Press Enter to go to the first matching character.</p>}
        {!loading&&!loadError&&!!characters.length&&!visibleCharacters.length&&<p ref={noCharacterMatches} tabIndex={-1} className="ww-planning-no-results rounded-sm focus-visible:outline focus-visible:outline-2" role="status">{rosterIncomplete ? 'None of the character profiles loaded so far match these filters.' : 'No characters match your search.'}{rosterIncomplete && <> <button type="button" className="min-h-11 rounded-sm px-2 font-semibold underline focus-visible:outline focus-visible:outline-2"
            onClick={event=>{const trigger=rosterRetryControl.current;if(!trigger)return;
                if(event.detail===0){trigger.focus({preventScroll:true});trigger.scrollIntoView({block:'center',behavior:'instant'});}
                trigger.click();
            }}>Check missing characters</button></>}{' '}<button type="button" onClick={event=>{composingQuery.current=false;setQueryComposing(null);setQuery('');setVisibility('all');if(event.detail===0)characterSearchRef.current?.focus();}}>Clear filters</button></p>}
        <div className="ww-story-tool-grid ww-planning-action-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">{visibleCharacters.map((char,index)=><article key={char.id} className="ww-arrive-quiet p-4 bg-card-bg dark:bg-dark-card-bg border border-border dark:border-dark-border rounded-2xl shadow-sm"><div className="flex flex-wrap items-start gap-x-4 gap-y-2"><CharacterAvatar name={decodeDisplayEntities(char.name)} imageUrl={char.imageUrl} size="md" className="ww-planning-card-avatar"/><div className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere]"><h4 ref={node=>{if(node)characterHeadings.current.set(char.id,node);else characterHeadings.current.delete(char.id);if(index===0)firstCharacterMatch.current=node;}} tabIndex={-1} dir="auto" className="text-start font-bold text-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{decodeDisplayEntities(char.name)}</h4><p dir="auto" className="text-start text-sm text-primary font-medium dark:text-[var(--studio-blue,var(--ww-ink))]">{decodeDisplayEntities(char.role ?? '')}</p></div></div>{char.aliases?.length>0&&<p className="ww-planning-aliases">Also known as {char.aliases.map((alias, aliasIndex) => <React.Fragment key={aliasIndex}>{aliasIndex > 0 && ', '}<bdi dir="auto">{decodeDisplayEntities(alias)}</bdi></React.Fragment>)}</p>}{!readOnly&&<div className="ww-planning-badges">{hasCharacterDetails(char.description) && <span>Background · {char.descriptionVisibility==='PRIVATE'?'Private':'Public'}</span>}{hasCharacterDetails(char.goal) && <span>Goal · {char.goalVisibility==='PUBLIC'?'Public':'Private'}</span>}{!hasCharacterDetails(char.description) && !hasCharacterDetails(char.goal) && <span>No background or goal added</span>}{char.spoilerDetails&&<span>Spoiler · {spoilerTiming(char)}</span>}</div>}<p className="mt-3 text-sm whitespace-pre-wrap line-clamp-3">{char.description}</p>{!readOnly&&char.goal&&<p className="mt-2 text-xs"><strong>Goal:</strong> {char.goal}</p>}<div className="ww-planning-card-actions"><button onClick={()=>{setRosterPreviewChapterId('');setSelectedCharacter(publicCharacter(char));}}>{readOnly?'View character':'Public preview'}</button>{!readOnly&&ownerId&&<><button disabled={!!editing||!!busyAction} onClick={event=>{editOrigin.current=event.currentTarget;setEditing(char);setSuccess('');}}>Edit</button><button disabled={char.id===editingCharacterId||!!busyAction} onClick={()=>{if(char.id===editingCharacterId)return;setDeleteError('');setDeleteTarget(char);}}>Delete</button></>}</div>{char.id===editingCharacterId&&<p className="ww-planning-help">Finish or cancel this edit before deleting this character.</p>}</article>)}</div>
        <Preview character={selectedCharacter} isOpen={!!selectedCharacter} onClose={()=>setSelectedCharacter(null)} previewChapterId={rosterPreviewChapterId || undefined} onPreviewChapterChange={!readOnly && ownerId ? setRosterPreviewChapterId : undefined} chapters={chapters} chapterRosterIncomplete={!chapterOrderKnown} characters={characters}/>
        <ConfirmDialog isOpen={!!deleteTarget} title="Delete character?" message={<>
            “<bdi dir="auto">{deleteTarget?.name || 'This character'}</bdi>” will be permanently removed from this story.
            {deleteTarget?.role?.trim() && <span className="mt-2 block">Role: <strong><bdi dir="auto">{deleteTarget.role.trim()}</bdi></strong></span>}
        </>} confirmLabel="Delete character" processingLabel="Deleting…" isProcessing={busyAction==='delete'} error={deleteError} onCancel={()=>{setDeleteTarget(null);setDeleteError('');}} onConfirm={remove}/>
    </div>;
};
