import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { sceneDisplayTitle } from '../utils/storyTimeline';
import React, { useState, useEffect, useId } from 'react';
import type { Character, Scene, Note, Chapter } from '../types';
import * as api from '../api/client';
import { CharacterAvatar } from './CharacterAvatar';
import { X, LockKeyhole } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { CharacterList } from './CharacterList';
import { SceneList } from './SceneList';
import { NoteList } from './NoteList';
import { StoryBible } from './StoryBible';
import { PlanningLoadState } from './PlanningLoadState';
import '../styles/planning.css';
import { filterPlanningCharacters, filterPlanningScenes, filterPlanningNotes, planningSceneChapterLabel } from '../utils/planningSearch';

interface WorldBuildingSidebarProps { bookId:string; ownerId?:string; chapterId?:string; knownChapterRoster?:{bookId:string; chapters:Chapter[]}; isOpen:boolean; onClose:()=>void; }
type Tab='characters'|'scenes'|'notes'|'bible';
function collectGuideRows<T extends { id: string }>(data: unknown, readable: (row: T) => boolean) {
    const records = Array.isArray(data) ? data as T[] : [];
    const seen = new Set<string>();
    const available = records.filter(row => {
        if (!row || typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id) || !readable(row)) return false;
        seen.add(row.id);
        return true;
    });
    return { available, incomplete: !Array.isArray(data) || available.length !== records.length };
}
const guideCastName = (name: string) => decodeDisplayEntities(name).trim() || 'Unnamed character';
const hasGuideCharacterDetails = (value: unknown) => typeof value === 'string' && !!value.trim();
const guideCastAliases = (aliases: Character['aliases']) => Array.isArray(aliases)
    ? aliases.map(alias => decodeDisplayEntities(alias).trim()).filter(Boolean) : [];
const guideCharacterReadable = (character: Character) => typeof character.name === 'string' && !!character.name.trim() &&
    ([character.role, character.description, character.goal].every(value => value == null || typeof value === 'string')) &&
    (character.aliases == null || (Array.isArray(character.aliases) && character.aliases.every(alias => typeof alias === 'string')));
const guideSceneReadable = (scene: Scene) => (scene.description == null || typeof scene.description === 'string') &&
    (scene.characterIds == null || (Array.isArray(scene.characterIds) && scene.characterIds.every(id => typeof id === 'string')));
const guideNoteReadable = (note: Note) => (note.title == null || typeof note.title === 'string') &&
    (note.content == null || typeof note.content === 'string');

export const WorldBuildingSidebar:React.FC<WorldBuildingSidebarProps>=({bookId,ownerId,chapterId,knownChapterRoster,isOpen,onClose})=>{
    const [activeTab,setActiveTab]=useState<Tab>('characters');
    const refreshBibleAttempt=React.useRef(0);
    const [characters,setCharacters]=useState<Character[]>([]);
    const [scenes,setScenes]=useState<Scene[]>([]);
    const [notes,setNotes]=useState<Note[]>([]);
    const [chapterRoster,setChapterRoster]=useState<{bookId:string;chapters:Chapter[]}|null>(null);
    const chapters=chapterRoster?.bookId===bookId?chapterRoster.chapters:[];
    const knownChapters=knownChapterRoster?.bookId===bookId?knownChapterRoster.chapters:undefined;
    const originalSceneChapters = chapterRoster?.bookId === bookId ? chapterRoster.chapters : knownChapters;
    const sceneChapters = React.useMemo(() => (originalSceneChapters ?? []).map(chapter => ({
        ...chapter,
        title: typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '',
    })), [originalSceneChapters]);
    const [bibleRoster,setBibleRoster]=useState<{bookId:string;chapters:Chapter[];attempt:number}|null>(null);
    const freshBibleChapters=bibleRoster?.bookId===bookId&&bibleRoster.attempt===refreshBibleAttempt.current?bibleRoster.chapters:undefined;
    const bibleChapters=freshBibleChapters ?? knownChapters;
    const [loading,setLoading]=useState(false);
    const [error,setError]=useState('');
    const [managing,setManaging]=useState(false);
    const [chapterNotes,setChapterNotes]=useState(false);
    const [refresh,setRefresh]=useState(0);
    const [query,setQuery]=useState('');
    const [compositionDraft,setCompositionDraft]=useState<string|null>(null);
    const composingGuideSearch=React.useRef(false);
    const clearGuideSearch=React.useCallback(()=>{
        composingGuideSearch.current=false;
        setCompositionDraft(null);
        setQuery('');
    },[]);
    const [sceneListIncomplete,setSceneListIncomplete]=useState(false);
    const [characterListIncomplete,setCharacterListIncomplete]=useState(false);
    const [noteListIncomplete,setNoteListIncomplete]=useState(false);
    const [sceneCastRetry,setSceneCastRetry]=useState(0);
    const [sceneCastRetrying,setSceneCastRetrying]=useState(false);
    const sceneCastRetryOrigin=React.useRef<HTMLButtonElement|null>(null);
    const sceneCastFilter=React.useRef<HTMLSelectElement>(null);
    const [sceneCastState,setSceneCastState]=useState<'loading'|'ready'|'error'>('loading');
    const [sceneChapter,setSceneChapter]=useState('');
    const [sceneCharacter,setSceneCharacter]=useState('');
    const prefix=useId();
    const dialogRef=useDialog(isOpen,onClose);
    const guideSearch=React.useRef<HTMLInputElement>(null);
    const guideResults=React.useRef<HTMLDivElement>(null);
    const guideRetry=React.useRef<HTMLButtonElement>(null);
    const retryFromKeyboard=React.useRef<{tab:Tab;field:HTMLInputElement}|null>(null);
    React.useLayoutEffect(()=>{
        const pending=retryFromKeyboard.current;
        if(!pending)return;
        if(!isOpen||managing||pending.tab!==activeTab){retryFromKeyboard.current=null;return;}
        if(loading)return;
        retryFromKeyboard.current=null;
        if(error&&document.activeElement===pending.field)guideRetry.current?.focus();
    },[isOpen,activeTab,managing,loading,error]);

    React.useLayoutEffect(()=>{
        if(!sceneCastRetrying)return;
        if(!isOpen||activeTab!=='scenes'||managing){
            sceneCastRetryOrigin.current=null;
            setSceneCastRetrying(false);
            return;
        }
        if(sceneCastState==='loading')return;
        const trigger=sceneCastRetryOrigin.current;
        sceneCastRetryOrigin.current=null;
        if(sceneCastState==='ready'&&trigger&&document.activeElement===trigger){
            const target=sceneCastFilter.current;
            target?.focus({preventScroll:true});
            target?.scrollIntoView({block:'nearest',behavior:'instant'});
        }
        setSceneCastRetrying(false);
    },[isOpen,activeTab,managing,sceneCastState,sceneCastRetrying]);

    // Invalidate a previous Bible open before painting the next chapter/tab scope.
    React.useLayoutEffect(()=>{setBibleRoster(null);},[isOpen,activeTab,bookId,chapterId]);
    useEffect(()=>{
        const updated=(event:Event)=>{if((event as CustomEvent<{bookId:string}>).detail?.bookId===bookId&&activeTab!=='bible')setRefresh(value=>value+1);};
        window.addEventListener('wordweft:planning-updated',updated);
        return()=>window.removeEventListener('wordweft:planning-updated',updated);
    },[bookId,activeTab]);
    useEffect(()=>{
        if(!isOpen)return;
        let active=true;setLoading(true);setError('');
        if(activeTab==='bible'){
            const attempt=refreshBibleAttempt.current;
            api.getBookById(bookId).then(book=>{
                if(book?.id!==bookId||!Array.isArray(book.chapters))throw new Error('Chapter choices could not load.');
                if(book.chapterRosterIncomplete)throw new Error('Some chapter choices couldn’t load.');
                if(active){
                    setChapterRoster({bookId,chapters:book.chapters});
                    setBibleRoster({bookId,chapters:book.chapters,attempt});
                }
            }).catch(failure=>{if(active)setError(failure instanceof Error?failure.message:'Chapter choices could not load.');}).finally(()=>{if(active)setLoading(false);});
            return()=>{active=false;};
        }
        const read=activeTab==='characters'?api.getCharactersByBookId(bookId):activeTab==='scenes'?api.getScenesByBookId(bookId):chapterNotes&&chapterId&&chapterId!=='new'?api.getNotesByChapterId(chapterId):api.getNotesByBookId(bookId);
        read.then(data=>{
            if(!active)return;
            if(activeTab==='characters'){
                const {available,incomplete}=collectGuideRows(data,guideCharacterReadable);
                setCharacters(available);setCharacterListIncomplete(incomplete);
            }else if(activeTab==='scenes'){
                const {available,incomplete}=collectGuideRows(data,guideSceneReadable);
                setScenes(available);setSceneListIncomplete(incomplete);
            }else{
                const {available,incomplete}=collectGuideRows(data,guideNoteReadable);
                setNotes(available);setNoteListIncomplete(incomplete);
            }
        }).catch(failure=>{if(active)setError(failure instanceof Error?failure.message:'The story guide could not load.');}).finally(()=>{if(active)setLoading(false);});
        api.getBookById(bookId).then(book=>{if(active&&Array.isArray(book?.chapters))setChapterRoster({bookId,chapters:book.chapters});}).catch(()=>{});
        return()=>{active=false;};
    },[isOpen,activeTab,bookId,chapterId,chapterNotes,refresh]);
    useEffect(()=>{
        if(!isOpen||activeTab!=='scenes'||managing)return;
        let active=true;
        setSceneCastState('loading');
        api.getCharactersByBookId(bookId).then(data=>{
            if(active){
                const {available,incomplete}=collectGuideRows(data,guideCharacterReadable);
                setCharacters(available);setCharacterListIncomplete(incomplete);setSceneCastState('ready');
            }
        }).catch(()=>{
            if(active)setSceneCastState('error');
        });
        return()=>{active=false;};
    },[isOpen,activeTab,bookId,chapterId,managing,refresh,sceneCastRetry]);
    useEffect(()=>{setManaging(false);setChapterNotes(!!chapterId&&chapterId!=='new');setCharacters([]);setScenes([]);setSceneListIncomplete(false);setCharacterListIncomplete(false);setNoteListIncomplete(false);setNotes([]);clearGuideSearch();setSceneChapter('');setSceneCharacter('');},[bookId,chapterId,clearGuideSearch]);
    const visibleCharacters=filterPlanningCharacters(characters,query);
    const sceneChapterLabels = new Map(sceneChapters.map((chapter, index) => [chapter.id, planningSceneChapterLabel(chapter, index)]));
    const guideScenes = React.useMemo(() => scenes.map(scene => ({
        ...scene,
        title: (typeof scene.title === 'string' ? decodeDisplayEntities(scene.title).trim() : '')
            || (scene.kind === 'EVENT' ? 'Untitled event' : 'Untitled scene'),
    })), [scenes]);
    const sceneCast = React.useMemo(() => characters.map(character => ({
        ...character, name: guideCastName(character.name),
    })), [characters]);
    const visibleScenes=filterPlanningScenes(guideScenes,query,sceneChapter,sceneCharacter,sceneChapters,sceneCast);
    const visibleNotes=filterPlanningNotes(notes,query,chapterNotes?chapterId:undefined);
    const noteTextUnavailable = filterPlanningNotes(notes, '', chapterNotes ? chapterId : undefined)
        .some(note => typeof note.content !== 'string');
    const chapterTitle=chapters.find(ch=>ch.id===chapterId)?.title;
    const noteChapterLabel=typeof chapterTitle==='string' ? decodeDisplayEntities(chapterTitle).trim() : '';
    const guidePane = React.useRef<HTMLDivElement>(null);
    const manageKeyboardTrigger = React.useRef<HTMLButtonElement | null>(null);
    React.useLayoutEffect(() => {
        const trigger = manageKeyboardTrigger.current;
        manageKeyboardTrigger.current = null;
        if (!isOpen || !trigger || document.activeElement !== trigger) return;
        const target = managing
            ? guidePane.current?.querySelector<HTMLElement>('.ww-story-tool-add:not([disabled])')
            : guideSearch.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, [isOpen, managing]);
    if(!isOpen)return null;
    return <>
    <div className="ww-editor-world-guide-scrim" aria-hidden="true" onPointerDown={event => event.preventDefault()} />
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Story guide" tabIndex={-1} className={`ww-editor-world-guide fixed inset-y-0 right-0 w-full max-w-[560px] bg-white dark:bg-dark-surface border-l dark:border-dark-border shadow-2xl z-40 flex flex-col ${managing?'ww-guide-manage':''}`}>
        <div className="p-4 border-b dark:border-dark-border flex justify-between items-center bg-gray-50 dark:bg-dark-surface-alt"><h3 className="font-bold">Story guide</h3><button onClick={onClose} aria-label="Close story guide" className="p-3"><X size={20}/></button></div>
        <nav aria-label="Story guide sections" className="flex border-b dark:border-dark-border">{(['characters','bible','scenes','notes'] as Tab[]).map(tab=><button key={tab} aria-pressed={activeTab===tab} onClick={()=>{if(tab===activeTab)return;if(tab==='bible')refreshBibleAttempt.current++;setActiveTab(tab);clearGuideSearch();}} className={`flex-1 py-3 text-sm font-medium capitalize ${activeTab===tab?'text-primary border-b-2 border-primary bg-primary/5':'text-text-muted'}`}>{tab==='bible'?'Story Bible':tab}</button>)}</nav>
        <div ref={guidePane} className="flex-1 overflow-y-auto p-4">
            {activeTab!=='bible'&&!managing&&error&&<div className="ww-studio-alert" role="alert">{error}<button ref={guideRetry} onClick={event=>{
                const field=guideSearch.current;
                if(event.detail===0&&event.currentTarget===document.activeElement&&field){
                    retryFromKeyboard.current={tab:activeTab,field};
                    field.focus();
                }
                setRefresh(value=>value+1);
            }}>Try again</button></div>}
            {activeTab==='notes'&&<p className="ww-editor-note-privacy"><LockKeyhole size={16}/>Private notes · only visible to you</p>}
            {activeTab==='bible'&&ownerId?<><p className="ww-editor-note-privacy"><LockKeyhole size={16}/>Private entries and reader reveals · you control visibility</p><PlanningLoadState loading={loading} error={error} label="chapter choices"
                    retryLabel={bibleChapters ? 'Retry chapter choices' : 'Try again'}
                    retry={() => { refreshBibleAttempt.current++; setRefresh(value => value + 1); }}/>
                {error&&bibleChapters&&<p className="ww-planning-help">Using the chapter choices already loaded in this editor. Retry to enable saving or deleting entries.</p>}
                {bibleChapters&&<StoryBible key={bookId} bookId={bookId} ownerId={ownerId} chapters={bibleChapters} canPersist={!!freshBibleChapters&&!loading&&!error}/>}</>:managing&&ownerId?<>
                {activeTab==='characters'&&<CharacterList key={`characters:${bookId}`} bookId={bookId} ownerId={ownerId} compact/>}
                {activeTab==='scenes'&&<SceneList key={`scenes:${bookId}`} bookId={bookId} ownerId={ownerId} chapters={originalSceneChapters} compact/>}
                {activeTab==='notes'&&<NoteList key={`notes:${bookId}`} bookId={bookId} ownerId={ownerId} chapterId={chapterId} chapterTitle={chapterTitle} initialScope={chapterNotes?'chapter':'story'} onScopeChange={scope=>setChapterNotes(scope==='chapter')} compact/>}

            </>:<>
                {activeTab==='notes'&&<div className="ww-planning-scope" role="group" aria-label="Note scope"><button aria-pressed={!chapterNotes} onClick={()=>{if(!chapterNotes)return;setChapterNotes(false);clearGuideSearch();}}>Story-wide notes</button>{chapterId&&chapterId!=='new'&&<button aria-pressed={chapterNotes} onClick={()=>{if(chapterNotes)return;setChapterNotes(true);clearGuideSearch();}}>This chapter</button>}</div>}
                <div className="ww-planning-controls"><label htmlFor={`${prefix}-search`}>Search {activeTab}<input ref={guideSearch} id={`${prefix}-search`} type="search" dir="auto" className="text-start" value={compositionDraft??query} placeholder={activeTab==='characters'?'Name, alias, or detail':activeTab==='scenes'?'Scene, chapter, or character':'Title or content'}
                    onKeyDown={event=>{
                        if(event.key!=='Enter'||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
                            composingGuideSearch.current||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||loading||error||!query.trim())return;
                        const target=guideResults.current?.querySelector<HTMLElement>('[data-guide-search-result]');
                        if(!target)return;
                        event.preventDefault();
                        target.focus({preventScroll:true});
                        target.scrollIntoView({block:'nearest',behavior:'instant'});
                    }}
                    onCompositionStart={event=>{composingGuideSearch.current=true;setCompositionDraft(event.currentTarget.value);}}
                    onCompositionEnd={event=>{if(!composingGuideSearch.current)return;composingGuideSearch.current=false;setCompositionDraft(null);setQuery(event.currentTarget.value);}}
                    onChange={event=>{if(composingGuideSearch.current)setCompositionDraft(event.currentTarget.value);else setQuery(event.currentTarget.value);}}/></label>{activeTab==='scenes'&&<><label htmlFor={`${prefix}-chapter`}>Chapter<select id={`${prefix}-chapter`} value={sceneChapter} onChange={event=>setSceneChapter(event.target.value)}><option value="">All chapters</option><option value="unlinked">Unlinked scenes</option>{sceneChapters.map(ch=><option key={ch.id} value={ch.id}>{sceneChapterLabels.get(ch.id)}</option>)}</select></label><label htmlFor={`${prefix}-character`}>Character<select ref={sceneCastFilter} id={`${prefix}-character`} disabled={sceneCastState!=='ready'&&!characters.length&&!sceneCharacter} value={sceneCharacter} onChange={event=>setSceneCharacter(event.target.value)}><option value="">All characters</option>{sceneCast.map(char=><option key={char.id} value={char.id} dir="auto">{char.name}</option>)}{sceneCharacter&&!characters.some(char=>char.id===sceneCharacter)&&<option value={sceneCharacter}>{sceneCastState==='loading'?'Checking selected character…':sceneCastState==='error'||characterListIncomplete?'Selected character not verified':'Selected character unavailable'}</option>}</select></label></>}</div>
                {activeTab==='scenes'&&(sceneCastState==='error'||sceneCastRetrying)&&<div className="ww-studio-alert">
                    <p id={`${prefix}-scene-cast-retry-status`} role={sceneCastRetrying?'status':'alert'}>{sceneCastRetrying?'Checking character choices… Scene plans are still available.':'Character choices could not load. Scene plans are still available.'}</p>
                    <button type="button" aria-describedby={`${prefix}-scene-cast-retry-status`} aria-disabled={sceneCastRetrying||undefined} aria-busy={sceneCastRetrying||undefined} onClick={event=>{
                        if(sceneCastRetrying)return;
                        sceneCastRetryOrigin.current=event.detail===0&&document.activeElement===event.currentTarget?event.currentTarget:null;
                        setSceneCastState('loading');
                        setSceneCastRetrying(true);
                        setSceneCastRetry(value=>value+1);
                    }}>{sceneCastRetrying?'Checking choices…':'Retry character choices'}</button>
                </div>}
                {activeTab==='characters'&&!loading&&!error&&characterListIncomplete&&<p className="ww-planning-help" role="status">{characters.length?'Some characters couldn’t be shown. Available characters are still here.':'The character list couldn’t be confirmed.'}</p>}
                {activeTab==='notes'&&!loading&&!error&&noteListIncomplete&&<p className="ww-planning-help" role="status">{notes.length?'Some notes couldn’t be shown. Available notes are still here.':'The note list couldn’t be confirmed.'}</p>}
                {activeTab==='scenes'&&!loading&&!error&&sceneListIncomplete&&<p className="ww-planning-help" role="status">{scenes.length ? 'Some scenes couldn’t be shown. Available scenes are still here.' : 'The scene list couldn’t be confirmed.'}</p>}
                {loading?<p role="status" className="text-center py-8 text-sm">Loading…</p>:error?null:<div ref={guideResults} className="space-y-4">
                {activeTab==='characters'&&(visibleCharacters.length?visibleCharacters.map(char=><article key={char.id} className="p-3 bg-card-bg dark:bg-dark-card-bg rounded-xl border border-border dark:border-dark-border"><div className="flex items-center gap-3 mb-2"><CharacterAvatar name={guideCastName(char.name)} imageUrl={char.imageUrl} size="sm"/><div><h4 dir="auto" tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 font-bold text-sm text-start [overflow-wrap:anywhere]">{guideCastName(char.name)}</h4><p dir="auto" className="text-xs text-primary text-start [overflow-wrap:anywhere] dark:text-[var(--studio-blue,var(--ww-ink))]">{char.role}</p></div></div>{guideCastAliases(char.aliases).length > 0&&<p className="ww-planning-aliases">Also known as {guideCastAliases(char.aliases).map((alias,index)=><React.Fragment key={index}>{index>0&&', '}<bdi dir="auto">{alias.trim()}</bdi></React.Fragment>)}</p>}<div className="ww-planning-badges">{hasGuideCharacterDetails(char.description)&&<span>Background · {char.descriptionVisibility==='PRIVATE'?'Private':'Public'}</span>}{hasGuideCharacterDetails(char.goal)&&<span>Goal · {char.goalVisibility==='PUBLIC'?'Public':'Private'}</span>}{!hasGuideCharacterDetails(char.description)&&!hasGuideCharacterDetails(char.goal)&&<span>No background or goal added</span>}</div>{hasGuideCharacterDetails(char.description)&&<p dir="auto" className="text-sm whitespace-pre-wrap text-start [unicode-bidi:plaintext] [overflow-wrap:anywhere]">{char.description}</p>}{hasGuideCharacterDetails(char.goal)&&<p className="text-sm mt-2"><strong>Goal:</strong> <bdi dir="auto" className="[overflow-wrap:anywhere]">{char.goal}</bdi></p>}</article>):<p tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-sm text-center">{query?'No characters match your search.':characterListIncomplete?'No readable characters were returned.':'No characters yet.'}</p>)}
                {activeTab==='scenes'&&(visibleScenes.length?visibleScenes.map(scene=><article key={scene.id} className="p-3 bg-card-bg dark:bg-dark-card-bg rounded-xl border border-border dark:border-dark-border"><h4 dir="auto" tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 font-bold text-sm mb-1 text-start [overflow-wrap:anywhere]">{scene.title}</h4><div className="ww-planning-badges"><span>Private plan</span><span>{scene.chapterId ? (sceneChapterLabels.get(scene.chapterId) ?? 'Chapter unavailable') : 'No chapter linked'}</span></div><p className="text-xs mb-2 [overflow-wrap:anywhere]">{[scene.setting,scene.time].map(sceneDisplayTitle).filter(Boolean).map((label,index)=><React.Fragment key={index}>{index>0 && ' · '}<bdi dir="auto">{label}</bdi></React.Fragment>)}</p><p dir="auto" className="text-sm whitespace-pre-wrap text-start [unicode-bidi:plaintext] [overflow-wrap:anywhere]">{scene.description}</p>{scene.characterIds?.length>0&&<p className="ww-planning-help [overflow-wrap:anywhere]"><strong>Characters:</strong> {scene.characterIds.map((id,index)=><React.Fragment key={`${id}:${index}`}>{index>0&&' · '}<bdi dir="auto">{sceneCast.find(char=>char.id===id)?.name || (sceneCastState==='loading'?'Loading character name…':sceneCastState==='error'||characterListIncomplete?'Character name not loaded':'Character unavailable')}</bdi></React.Fragment>)}</p>}</article>):<p tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-sm text-center">{query||sceneChapter||sceneCharacter?'No scenes match these filters.':sceneListIncomplete?'No readable scenes were returned.':'No scenes yet.'}</p>)}
                {activeTab==='notes'&&(visibleNotes.length?visibleNotes.map(note=><article key={note.id} className="p-3 bg-yellow-50 dark:bg-yellow-900/10 rounded-xl border border-yellow-200 dark:border-yellow-900/30"><h4 dir="auto" tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 font-bold text-sm mb-1 text-start">{note.title||'Untitled note'}</h4><div className="ww-planning-badges"><span>Private</span><span><bdi dir="auto">{chapterNotes?noteChapterLabel||'This chapter':'Story-wide'}</bdi></span></div>{typeof note.content === 'string' ? <p dir="auto" className="text-sm whitespace-pre-wrap text-start [unicode-bidi:plaintext]">{note.content}</p> : <p className="ww-planning-help">Note text unavailable</p>}</article>):<p tabIndex={-1} data-guide-search-result className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-sm text-center">{query?(noteTextUnavailable ? 'No match in the note text we could load.' : 'No notes match your search.'):noteListIncomplete?'No readable notes were returned.':chapterNotes?'No notes for this chapter yet.':'No story-wide notes yet.'}</p>)}
            </div>}</>}
        </div>
        <div className="p-4 border-t dark:border-dark-border bg-gray-50 dark:bg-dark-surface-alt text-center" style={{paddingBottom:'max(16px, env(safe-area-inset-bottom))'}}>{activeTab==='bible'?null:ownerId?<button className="ww-studio-text-link min-h-11" onClick={event=>{
            manageKeyboardTrigger.current=event.detail===0&&document.activeElement===event.currentTarget?event.currentTarget:null;
            setManaging(value=>!value);
        }}>{managing?'Back to guide':'Add or edit here'}</button>:<a href={`/write/book/${bookId}/manage?tab=${activeTab}`} className="ww-studio-text-link">Manage your story guide</a>}<p className="text-xs mt-2">Close the guide to continue at the same place in your manuscript.</p></div>
    </div></>;
};
