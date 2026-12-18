import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { useLayoutEffect } from 'react';
import React, { useState, useEffect, useId, useCallback, useRef } from 'react';
import type { Scene, Character, Chapter, StoryBibleEntry } from '../types';
import * as api from '../api/client';
import { ConfirmDialog } from './ConfirmDialog';
import { PlanningDraftForm } from './PlanningDraftForm';
import { notifyPlanningUpdated, revealPlanningFieldFeedback, removePlanningCastLink } from '../utils/planningTools';
import { usePlanningCollection } from '../hooks/usePlanningCollection';
import { PlanningLoadState } from './PlanningLoadState';
import { filterPlanningScenes, normalizePlanningSearchText, planningSceneChapterLabel } from '../utils/planningSearch';
import { StoryTimeline } from './StoryTimeline';
import { sceneDisplayTitle, storyChronologyPosition, timelineTitle } from '../utils/storyTimeline';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { navigatePath } from '../utils/navigation';

interface SceneListProps { chapterOrderKnown?: boolean; bookId: string; ownerId: string; chapters?: Chapter[]; compact?: boolean; }
const emptyScene = { kind: 'SCENE' as 'SCENE' | 'EVENT', chronologyOrder: '', title: '', description: '', setting: '', time: '', chapterId: '', characterIds: [] as string[] };
type SceneFilters = { bookId: string; ownerId: string; query: string; chapterFilter: string; characterFilter: string };
const emptySceneFilters = (bookId: string, ownerId: string): SceneFilters => ({ bookId, ownerId, query: '', chapterFilter: '', characterFilter: '' });
const isSceneManagementEntry = (bookId: string) => typeof window !== 'undefined' &&
    window.location.pathname === '/write/book/' + encodeURIComponent(bookId) + '/manage' &&
    new URLSearchParams(window.location.search).get('tab') === 'scenes';
const restoreSceneFilters = (bookId: string, ownerId: string): SceneFilters => {
    const stored = isSceneManagementEntry(bookId) ? readHistoryState().wordWeftSceneFilters : null;
    if (stored?.bookId !== bookId || stored?.ownerId !== ownerId) return emptySceneFilters(bookId, ownerId);
    return {
        bookId, ownerId,
        query: typeof stored.query === 'string' ? stored.query : '',
        chapterFilter: typeof stored.chapterFilter === 'string' ? stored.chapterFilter : '',
        characterFilter: typeof stored.characterFilter === 'string' ? stored.characterFilter : '',
    };
};
export const SceneList: React.FC<SceneListProps> = ({ bookId, ownerId, chapters = [], chapterOrderKnown = true, compact = false }) => {
    const {data:loadedScenes,setData:setScenes,loading,loadError,retry}=usePlanningCollection<Scene>(bookId,useCallback(()=>api.getScenesByBookId(bookId),[bookId,ownerId]));
    const { scenes, sceneRowsIncomplete } = React.useMemo(() => {
        if (!Array.isArray(loadedScenes)) return { scenes: [], sceneRowsIncomplete: true };
        const seen = new Set<string>();
        let incomplete = false;
        const readable = loadedScenes.filter(scene => {
            if (!scene || typeof scene.id !== 'string' || !scene.id.trim() ||
                !(['title','description','setting','time','chapterId'] as const).every(field => scene[field] == null || typeof scene[field] === 'string') ||
                (scene.characterIds != null && (!Array.isArray(scene.characterIds) || !scene.characterIds.every(id => typeof id === 'string')))) {
                incomplete = true;
                return false;
            }
            if (seen.has(scene.id)) return false;
            seen.add(scene.id);
            return true;
        });
        return { scenes: readable, sceneRowsIncomplete: incomplete };
    }, [loadedScenes]);
    const characterData=usePlanningCollection<Character>(bookId,useCallback(()=>api.getCharactersByBookId(bookId),[bookId,ownerId]));
    const { characters, characterListIncomplete } = React.useMemo(() => {
        if (!Array.isArray(characterData.data)) return { characters: [], characterListIncomplete: true };
        const seen = new Set<string>();
        const usable = characterData.data.filter(character => {
            if (!character || typeof character.id !== 'string' || !character.id.trim() || seen.has(character.id) ||
                typeof character.name !== 'string' || !character.name.trim() ||
                (character.bookId && character.bookId !== bookId)) return false;
            seen.add(character.id);
            return true;
        });
        return {
            characters: usable.map(character => ({ ...character, name: decodeDisplayEntities(character.name).trim() || 'Unnamed character' })),
            characterListIncomplete: usable.length !== characterData.data.length,
        };
    }, [bookId, characterData.data]);
    const characterChoiceDetails = React.useMemo(() => {
        const nameGroups = new Map<string, Character[]>();
        for (const character of characters) {
            const name = character.name.normalize('NFC').toLowerCase();
            const group = nameGroups.get(name);
            if (group) group.push(character);
            else nameGroups.set(name, [character]);
        }
        const details = new Map<string, string>();
        for (const group of nameGroups.values()) {
            if (group.length < 2) continue;
            const roles = group.map(character => decodeDisplayEntities(timelineTitle(character.role)).trim());
            const repetitions = new Map<string, number>();
            for (const role of roles) {
                const normalized = role.toLowerCase();
                repetitions.set(normalized, (repetitions.get(normalized) ?? 0) + 1);
            }
            group.forEach((character, index) => {
                const role = roles[index];
                const number = `Character ${(index + 1).toLocaleString()}`;
                details.set(character.id, role && repetitions.get(role.toLowerCase()) === 1 ? role : role ? `${role} · ${number}` : number);
            });
        }
        return details;
    }, [characters]);
    const characterLoadError = characterData.loadError || (characterListIncomplete
        ? characters.length ? 'Some character choices couldn’t be shown. Available choices are still here.'
            : 'Character choices couldn’t be confirmed. Try again to check the list.'
        : '');
    const linkedCharacterName = (id: string) => {
        const rawName = characters.find(character => character?.id === id)?.name;
        if (typeof rawName === 'string' && rawName.trim()) return rawName.trim();
        return characterData.loading ? 'Loading character name…' : characterLoadError ? 'Character name not loaded' : 'Character unavailable';
    };
    const [view,setView]=useState<'list'|'timeline'>(()=>new URLSearchParams(location.search).get('view')==='timeline'?'timeline':'list');
    const bible=usePlanningCollection<StoryBibleEntry>(bookId,useCallback(()=>view==='timeline'?api.getStoryBibleEntries(bookId):Promise.resolve([]),[bookId,ownerId,view]));
    const { revealEntries, revealListIncomplete } = React.useMemo(() => {
        if (view !== 'timeline') return { revealEntries: [], revealListIncomplete: false };
        if (!Array.isArray(bible.data)) return { revealEntries: [], revealListIncomplete: true };
        const seen = new Set<string>();
        let incomplete = false;
        const entries = bible.data.flatMap(entry => {
            if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || entry.bookId !== bookId ||
                (entry.revealChapterId != null && typeof entry.revealChapterId !== 'string') ||
                (entry.characterIds != null && (!Array.isArray(entry.characterIds) || !entry.characterIds.every(id => typeof id === 'string')))) {
                incomplete = true;
                return [];
            }
            if (seen.has(entry.id)) return [];
            seen.add(entry.id);
            return [{
                ...entry,
                title: typeof entry.title === 'string' ? entry.title : '',
                detail: typeof entry.detail === 'string' ? entry.detail : '',
                characterIds: entry.characterIds ?? [],
            }];
        });
        return { revealEntries: entries, revealListIncomplete: incomplete };
    }, [bible.data, bookId, view]);
    const revealLoadError = bible.loadError || (revealListIncomplete && !bible.loading
        ? revealEntries.length ? 'Some Story Bible reveals couldn’t load. The rest of your timeline is still here.'
            : 'Story Bible reveals couldn’t load. Your scenes and chapter map are still here.'
        : '');
    const [newKind,setNewKind]=useState<'SCENE'|'EVENT'>('SCENE');
    const [newChapter,setNewChapter]=useState('');
    const actionLock=useRef(false);
    useEffect(()=>{
        const sync=()=>setView(new URLSearchParams(location.search).get('view')==='timeline'?'timeline':'list');
        window.addEventListener('popstate',sync);window.addEventListener('wordweft:navigate',sync);
        return()=>{window.removeEventListener('popstate',sync);window.removeEventListener('wordweft:navigate',sync);};
    },[]);
    const firstSceneTrigger = useRef<HTMLButtonElement>(null);
    const sceneViewControls = useRef<HTMLDivElement>(null);
    const editingTrigger = useRef<{ element: HTMLElement; firstScene: boolean } | null>(null);
    const rememberEditingTrigger = () => {
        const active = document.activeElement;
        editingTrigger.current = active instanceof HTMLElement ? { element: active, firstScene: active === firstSceneTrigger.current } : null;
    };
    const openNew=(chapterId='',kind:'SCENE'|'EVENT'='SCENE')=>{rememberEditingTrigger();setNewKind(kind);setNewChapter(chapterId);setEditing('new');setSuccess('');setError('');};
    const openExisting = (scene: Scene) => { rememberEditingTrigger(); setEditing(scene); setSuccess(''); };
    const cancelEditing = (event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = editingTrigger.current;
        const cancel = event.currentTarget;
        const fromKeyboard = event.detail === 0 && document.activeElement === cancel;
        editingTrigger.current = null;
        setEditing(null);
        if (fromKeyboard && trigger) requestAnimationFrame(() => {
            const target = trigger.firstScene ? firstSceneTrigger.current : trigger.element;
            if (target?.isConnected && (document.activeElement === document.body || document.activeElement === cancel)) target.focus();
        });
    };
    const [sceneSearchDraft, setSceneSearchDraft] = useState<string | null>(null);
    const composingSceneSearch = useRef(false);
    const [sceneFilters, setSceneFilters] = useState(() => restoreSceneFilters(bookId, ownerId));
    const filtersMatchOwner = sceneFilters.bookId === bookId && sceneFilters.ownerId === ownerId;
    const { query, chapterFilter, characterFilter } = filtersMatchOwner ? sceneFilters : emptySceneFilters(bookId, ownerId);
    const changeView = (next: 'list' | 'timeline') => {
        if (next === view) return;
        if (!isSceneManagementEntry(bookId)) { setView(next); return; }
        const params = new URLSearchParams(location.search);
        if (next === 'timeline') params.set('view', 'timeline');
        else params.delete('view');
        const preservedFilters = { bookId, ownerId, query, chapterFilter, characterFilter };
        const editView = editing === 'new'
            ? { bookId, ownerId, view: next, newKind, newChapter }
            : editing ? { bookId, ownerId, view: next, sceneId: editing.id } : undefined;
        navigatePath(`${location.pathname}?${params}`, false, () => {
            updateHistoryState({ wordWeftSceneFilters: preservedFilters,
                wordWeftSceneEditView: editView });
        });
    };
    const setFilter = (patch: Partial<Pick<SceneFilters, 'query' | 'chapterFilter' | 'characterFilter'>>) => setSceneFilters(previous => ({
        ...(previous.bookId === bookId && previous.ownerId === ownerId ? previous : emptySceneFilters(bookId, ownerId)),
        ...patch,
    }));
    const setQuery = (query: string) => setFilter({ query });
    const setChapterFilter = (chapterFilter: string) => setFilter({ chapterFilter });
    const setCharacterFilter = (characterFilter: string) => setFilter({ characterFilter });
    useEffect(() => {
        const restore = () => { composingSceneSearch.current = false; setSceneSearchDraft(null); setSceneFilters(restoreSceneFilters(bookId, ownerId)); };
        restore();
        window.addEventListener('popstate', restore);
        return () => window.removeEventListener('popstate', restore);
    }, [bookId, ownerId]);
    useEffect(() => {
        if (filtersMatchOwner && isSceneManagementEntry(bookId)) updateHistoryState({ wordWeftSceneFilters: sceneFilters });
    }, [bookId, filtersMatchOwner, sceneFilters, view]);
    const sceneSearchInput=useRef<HTMLInputElement>(null);
    const sceneSearchResults = useRef<HTMLDivElement>(null);
    const timelineSearchResults = useRef<HTMLDivElement>(null);
    const sceneSearchEmpty = useRef<HTMLParagraphElement>(null);
    const partialSceneRetry=useRef<HTMLButtonElement|null>(null);
    useLayoutEffect(()=>{
        if(loading||!partialSceneRetry.current)return;
        const trigger=partialSceneRetry.current;
        partialSceneRetry.current=null;
        if(sceneRowsIncomplete||loadError||(document.activeElement!==trigger&&document.activeElement!==document.body))return;
        const target = sceneSearchResults.current?.querySelector<HTMLElement>('[data-scene-search-match]')
            ?? sceneSearchInput.current ?? firstSceneTrigger.current;
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'center',behavior:'instant'});
    },[loading,loadError,sceneRowsIncomplete]);
    const retryMissingScenes = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (loading) return;
        partialSceneRetry.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        retry();
    };
    const [editing, setEditing] = useState<Scene | 'new' | null>(null);
    const [pasteWarning, setPasteWarning] = useState<'title' | 'setting' | 'time' | 'description' | null>(null);
    useEffect(() => setPasteWarning(null), [editing]);
    const sceneFormHeading = useRef<HTMLHeadingElement>(null);
    const sceneTitleInput = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => { if (editing) sceneFormHeading.current?.focus(); }, [editing]);
    const editingSceneId = editing && editing !== 'new' ? editing.id : null;
    const [deleteTarget, setDeleteTarget] = useState<Scene | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [saveError, setSaveError] = useState('');
    const saveErrorOrigin = useRef<HTMLButtonElement | null>(null);
    const [positionError, setPositionError] = useState('');
    const positionRef = useRef<HTMLInputElement>(null);
    const [success, setSuccess] = useState('');
    const [savedReceiptSceneId, setSavedReceiptSceneId] = useState<string | null>(null);
    const sceneSaveReceipt = useRef<HTMLParagraphElement>(null);
    const pendingSceneSaveFocus = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        const trigger = pendingSceneSaveFocus.current;
        const receipt = sceneSaveReceipt.current;
        if (!success || !trigger || !receipt) return;
        pendingSceneSaveFocus.current = null;
        if (document.activeElement !== trigger && document.activeElement !== document.body) return;
        receipt.focus({ preventScroll: true });
        const bounds = receipt.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [success]);
    const prefix = useId();
    useEffect(()=>{setPositionError('');setSaveError('');saveErrorOrigin.current=null;},[editing]);
    useLayoutEffect(() => {
        const trigger = saveErrorOrigin.current;
        if (!saveError || busyAction || !trigger) return;
        saveErrorOrigin.current = null;
        revealPlanningFieldFeedback(trigger, `${prefix}-save-error`);
    }, [busyAction, saveError, prefix]);
    useEffect(()=>{setEditing(null);setDeleteTarget(null);setError('');setSuccess('');},[bookId,ownerId]);
    const save = async (draft: typeof emptyScene, clear: ()=>void, keyboardTrigger: HTMLButtonElement | null) => {
        if (!draft.title.trim() || actionLock.current || !editing) return;
        const position=draft.chronologyOrder.trim()===''?null:Number(draft.chronologyOrder);
        // A partially typed number (e.g. "-") looks empty in .value, but is
        // not an intentional request to clear the saved chronology position.
        const unchangedUnavailablePosition = editing !== 'new' && editing.chronologyOrder != null
            && !!draft.chronologyOrder.trim() && draft.chronologyOrder === String(editing.chronologyOrder)
            && storyChronologyPosition(editing.chronologyOrder) === null;
        if(unchangedUnavailablePosition || positionRef.current?.validity.badInput || (position!==null&&(!Number.isInteger(position)||position < -100000 || position > 100000))){
            setSaveError('');
            setPositionError('Story time position must be a whole number between −100000 and 100000.');
            positionRef.current?.focus();
            return;
        }
        actionLock.current=true;
        setBusyAction('save'); setSaveError(''); setSuccess('');
        try {
            const payload = { ...draft, title: draft.title.trim(), chronologyOrder: position, chapterId: draft.chapterId || null, bookId };
            const saved = editing === 'new' ? await api.createScene(payload) : await api.updateScene(editing.id, payload);
            if (!saved || typeof saved.id !== 'string' || !saved.id.trim() || saved.bookId !== bookId ||
                (editing !== 'new' && saved.id !== editing.id) || typeof saved.title !== 'string' ||
                !Array.isArray(saved.characterIds)) {
                throw new Error(`WordWeft didn’t confirm this ${draft.kind === 'EVENT' ? 'event' : 'scene'} save. Your draft is still here.`);
            }
            setScenes(current => {
                const records=Array.isArray(current)?current:[];
                return editing === 'new' ? [...records, saved] : records.map(scene => scene?.id === saved.id ? saved : scene);
            });
            pendingSceneSaveFocus.current = keyboardTrigger;
            clear(); setEditing(null); setSavedReceiptSceneId(saved.id); setSuccess(`${draft.kind==='EVENT'?'Event':'Scene'} saved online.`); notifyPlanningUpdated(bookId);
        } catch(failure) {
            saveErrorOrigin.current = keyboardTrigger;
            setSaveError(failure instanceof Error ? failure.message : 'The scene could not be saved. Your draft is kept here.');
        }
        finally { actionLock.current=false; setBusyAction(null); }
    };
    const remove = async () => {
        if (!deleteTarget || deleteTarget.id === editingSceneId || actionLock.current) return;
        actionLock.current=true;
        setBusyAction('delete'); setError('');
        try { await api.deleteScene(deleteTarget.id); setScenes(current=>Array.isArray(current)?current.filter(scene=>scene?.id!==deleteTarget.id):[]); setDeleteTarget(null); notifyPlanningUpdated(bookId); }
        catch(failure) { setError(failure instanceof Error ? failure.message : 'The scene could not be deleted.'); }
        finally { actionLock.current=false; setBusyAction(null); }
    };
    const initial = editing && editing !== 'new' ? { kind:editing.kind||'SCENE', chronologyOrder:editing.chronologyOrder==null?'':String(editing.chronologyOrder), title: editing.title||'', description:editing.description||'', setting:editing.setting||'', time:editing.time||'', chapterId:editing.chapterId||'', characterIds:editing.characterIds||[] } : {...emptyScene,kind:newKind,chapterId:newChapter};
    const newChapterScope = newChapter ? `:chapter:${encodeURIComponent(newChapter)}` : '';
    const newDraftJourney = `${newKind === 'EVENT' ? 'new:event' : 'new'}${newChapterScope}`;
    const visibleScenes=filterPlanningScenes(scenes,query,chapterFilter,characterFilter,chapters,characters);
    const savedHiddenByFilters = view === 'list' && !!success && !loading && !loadError && !!savedReceiptSceneId
        && scenes.some(scene => scene.id === savedReceiptSceneId)
        && !visibleScenes.some(scene => scene.id === savedReceiptSceneId);
    const filteredChapterIds = query.trim() || chapterFilter || characterFilter
        ? new Set([
            ...scenes.flatMap(scene => scene.chapterId ? [scene.chapterId] : []),
            ...(bible.loadError ? [] : revealEntries.flatMap(entry => entry.revealChapterId ? [entry.revealChapterId] : [])),
        ])
        : undefined;
    const revealQuery = normalizePlanningSearchText(query.trim());
    const visibleReveals = bible.loadError?[]:revealEntries.filter(entry=>(!chapterFilter||entry.revealChapterId===chapterFilter)&&(!characterFilter||entry.characterIds.includes(characterFilter))&&normalizePlanningSearchText(`${decodeDisplayEntities(timelineTitle(entry.title)).trim()} ${entry.detail}`).includes(revealQuery));
    const revealOnlyFilters = view === 'timeline' && !scenes.length && !bible.loadError && revealEntries.length > 0;
    const chapterChoices = chapters.map((chapter, index) => ({ id: chapter.id, label: planningSceneChapterLabel(chapter, index) }));
    const chapterLabels = new Map(chapterChoices.map(({ id, label }) => [id, label]));
    const activeChapterUnavailable = Boolean(chapterFilter && !chapterLabels.has(chapterFilter) && (chapterFilter !== 'unlinked' || revealOnlyFilters));
    const selectedCharacterName = characters.find(character => character.id === characterFilter)?.name;
    const activeCharacterUnavailable = Boolean(characterFilter && !selectedCharacterName);
    const selectedChapterLabel = chapterLabels.get(chapterFilter);
    const clearPlanningFilters = (event: React.MouseEvent<HTMLButtonElement>) => {
        composingSceneSearch.current = false;
        setSceneSearchDraft(null);
        setQuery('');setChapterFilter('');setCharacterFilter('');
        if (event.detail === 0 && document.activeElement === event.currentTarget) sceneSearchInput.current?.focus();
    };
    const canJumpToSceneMatch = !loading && !loadError && !!scenes.length && !!query.trim();
    const canJumpToRevealMatch = !loading && !loadError && !bible.loading && revealOnlyFilters && !!query.trim();
    const canJumpToPlanningMatch = canJumpToSceneMatch || canJumpToRevealMatch;
    const planningSearchHint = canJumpToPlanningMatch && <p id={`${prefix}-search-keys`} className="ww-planning-help">{
        canJumpToRevealMatch && visibleReveals.length ? 'Press Enter in search to go to the first matching reveal.'
            : canJumpToSceneMatch && visibleScenes.length ? 'Press Enter in search to go to the first matching scene.'
                : view === 'timeline' && visibleReveals.length
                    ? 'Press Enter in search to go to the first matching reveal in Chapter map, or to the results message in Story chronology.'
                    : 'Press Enter in search to go to the results message.'
    }</p>;
    const planningFilters = <div className="ww-planning-controls"><div className="flex min-w-0 grow basis-[190px] items-end gap-2 max-[760px]:basis-full"><label htmlFor={`${prefix}-search`}>{revealOnlyFilters ? 'Search reveals' : 'Search scenes'}<input ref={sceneSearchInput} id={`${prefix}-search`} type="search" dir="auto" className="[&::-webkit-search-cancel-button]:appearance-none" value={sceneSearchDraft ?? query} placeholder={revealOnlyFilters ? "Reveal title or detail" : "Title, setting, chapter, or character"}
            aria-describedby={canJumpToPlanningMatch ? `${prefix}-search-keys` : undefined}
            onKeyDown={event => {
                if (!canJumpToPlanningMatch || event.key !== 'Enter' || event.repeat || event.defaultPrevented
                    || composingSceneSearch.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const resultRoot = view === 'list' ? sceneSearchResults.current : timelineSearchResults.current;
                const matchSelector = canJumpToRevealMatch ? '[data-timeline-reveal-heading]' : '[data-scene-search-match]';
                const primary = resultRoot?.querySelector<HTMLElement>(matchSelector);
                const reveal = view === 'timeline'
                    ? resultRoot?.querySelector<HTMLElement>('[data-timeline-reveal-heading]')
                    : null;
                const target = primary ?? reveal ?? sceneSearchEmpty.current;
                if (!target) return;
                event.preventDefault();
                target.focus({ preventScroll: true });
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }}
            onCompositionStart={event => { composingSceneSearch.current = true; setSceneSearchDraft(event.currentTarget.value); }}
            onCompositionEnd={event => { composingSceneSearch.current = false; setQuery(event.currentTarget.value); setSceneSearchDraft(null); }}
            onChange={event => { if (composingSceneSearch.current) setSceneSearchDraft(event.currentTarget.value); else setQuery(event.currentTarget.value); }}/></label>{sceneSearchDraft === null && query && <button type="button" aria-label={revealOnlyFilters ? 'Clear reveal search' : 'Clear scene search'} className="min-h-11 min-w-11 shrink-0 rounded px-2 text-xs font-semibold underline underline-offset-4" onClick={() => { setQuery(''); sceneSearchInput.current?.focus(); }}>Clear</button>}</div><label htmlFor={`${prefix}-chapter-filter`}>Chapter<select id={`${prefix}-chapter-filter`} value={chapterFilter} aria-describedby={selectedChapterLabel ? `${prefix}-chapter-selection` : undefined} onChange={event=>setChapterFilter(event.target.value)}><option value="">All chapters</option>{!revealOnlyFilters && <option value="unlinked">Unlinked scenes</option>}{chapterChoices.map(chapter=><option key={chapter.id} value={chapter.id}>{chapter.label}</option>)}{activeChapterUnavailable && <option value={chapterFilter}>{chapterFilter === 'unlinked' ? 'Unlinked scenes (no chapter reveals)' : 'Previously selected chapter unavailable'}</option>}</select></label>{selectedChapterLabel && <p id={`${prefix}-chapter-selection`} data-current-scene-chapter className="basis-full text-xs text-text-muted [overflow-wrap:anywhere] dark:text-dark-text-muted md:hidden">Selected: {selectedChapterLabel}</p>}<label htmlFor={`${prefix}-character-filter`}>Character<select id={`${prefix}-character-filter`} value={characterFilter} aria-describedby={selectedCharacterName ? `${prefix}-character-selection` : undefined} onChange={event=>setCharacterFilter(event.target.value)}><option value="">All characters</option>{characters.map(character=><option key={character.id} value={character.id}>{character.name}{characterChoiceDetails.has(character.id) ? ` · ${characterChoiceDetails.get(character.id)}` : ''}</option>)}{activeCharacterUnavailable && <option value={characterFilter}>{characterData.loading ? 'Loading selected character…' : characterLoadError ? 'Selected character couldn’t be checked' : 'Previously selected character unavailable'}</option>}</select></label>{selectedCharacterName && <p id={`${prefix}-character-selection`} data-current-scene-character className="basis-full text-xs text-text-muted [overflow-wrap:anywhere] dark:text-dark-text-muted">Selected character: <bdi dir="auto">{selectedCharacterName}</bdi>{characterChoiceDetails.has(characterFilter) && <> · <bdi dir="auto">{characterChoiceDetails.get(characterFilter)}</bdi></>}</p>}</div>;
    useEffect(() => {
        if (loading || loadError || !isSceneManagementEntry(bookId)) return;
        const pending = readHistoryState().wordWeftSceneEditView;
        if (!pending || pending.bookId !== bookId || pending.ownerId !== ownerId || pending.view !== view) return;
        const isNew = pending.newKind === 'SCENE' || pending.newKind === 'EVENT';
        const scene = isNew ? undefined : scenes.find(item => item.id === pending.sceneId);
        if (!isNew && !scene && sceneRowsIncomplete) return;
        updateHistoryState({ wordWeftSceneEditView: undefined });
        if ((!isNew && !scene) || editing) return;
        const viewButton = sceneViewControls.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
        editingTrigger.current = viewButton ? { element: viewButton, firstScene: false } : null;
        if (isNew) {
            setNewKind(pending.newKind);
            setNewChapter(typeof pending.newChapter === 'string' ? pending.newChapter : '');
            setEditing('new');
        } else if (scene) {
            setEditing(scene);
        }
    }, [bookId, ownerId, view, scenes, sceneRowsIncomplete, loading, loadError, editing]);
    return <div className="ww-story-tool ww-scenes-tool">
        <div className="ww-story-tool-heading"><div>{!compact&&<><span>Story map</span><h3>Scenes & timeline</h3></>}<p>Plan where each turning point happens, who is present, and what changes.</p></div><div className="ww-story-tool-heading-actions"><button disabled={!!editing||!!busyAction} onClick={()=>openNew('','EVENT')}>Add event</button><button className="ww-story-tool-add" disabled={!!editing||!!busyAction} onClick={()=>openNew()}><span aria-hidden="true">+</span>Add scene</button></div></div>
        <div className="ww-plan-viewbar"><div ref={sceneViewControls} role="group" aria-label="Planning view" className="ww-plan-segmented"><button aria-pressed={view==='list'} onClick={()=>changeView('list')}>List</button><button aria-pressed={view==='timeline'} onClick={()=>changeView('timeline')}>Timeline</button></div><span>Scenes and events are private writer notes.</span></div>
        <PlanningLoadState loading={loading} error={loadError} retry={retry} label="scenes"/>
        {sceneRowsIncomplete&&!loadError&&<div className="ww-studio-alert">
            <p id={`${prefix}-partial-scenes`} role="status">{loading?'Retrying scenes…':scenes.length?'Some scenes couldn’t be shown. Available scenes are still listed.':'The scene list couldn’t be read.'}</p>
            <button type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" aria-describedby={`${prefix}-partial-scenes`}
                aria-disabled={loading||undefined} aria-busy={loading||undefined} onClick={retryMissingScenes}>Retry missing scenes</button>
        </div>}
        {error && <p role="alert" className="ww-studio-alert">{error}</p>}{success && <p ref={sceneSaveReceipt} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2" role="status">{success}{savedHiddenByFilters && " It doesn’t match your current filters."}</p>}{savedHiddenByFilters && <button type="button" className="min-h-11 rounded-sm px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={clearPlanningFilters}>Clear filters to see it</button>}
        {editing && <PlanningDraftForm onDraftDiscard={() => setPositionError('')} disabled={busyAction==='save'} renderActions={(draft, _update, clear) => <div className="ww-planning-actions">
            {saveError && <p id={`${prefix}-save-error`} role="alert" dir="auto" className="ww-studio-alert basis-full [overflow-wrap:anywhere]">{saveError}</p>}
            {!draft.title.trim() && !busyAction && <button type="button" className="min-h-11 underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                const field = sceneTitleInput.current;
                field?.focus({ preventScroll: true });
                field?.scrollIntoView({ block: 'center', behavior: 'instant' });
            }}>{draft.kind === 'EVENT' ? 'Add an event title' : 'Add a scene title'}</button>}
            <button disabled={!!busyAction} onClick={cancelEditing}>Cancel</button><button className="primary aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2"
                disabled={!draft.title.trim() || (!!busyAction && busyAction !== 'save')}
                aria-disabled={busyAction === 'save' || undefined} aria-busy={busyAction === 'save' || undefined}
                aria-describedby={saveError ? `${prefix}-save-error` : undefined}
                onClick={event=>save(draft,clear,event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null)}>{busyAction==='save'?'Saving…':draft.kind==='EVENT'?'Save event':'Save scene'}</button></div>} optionalFields={['kind','chronologyOrder']} key={editing==='new'?`new:${newKind}${newChapterScope}`:editing.id} ownerId={ownerId} journey={`scene:${bookId}:${editing==='new'?newDraftJourney:editing.id}`} initial={initial}>{(draft,update)=>{
            const unavailableSavedPosition = editing !== 'new' && !!initial.chronologyOrder.trim()
                && draft.chronologyOrder === initial.chronologyOrder && storyChronologyPosition(initial.chronologyOrder) === null;
            return <>
            <h4 ref={sceneFormHeading} tabIndex={-1} className="font-bold mb-4 scroll-mt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{editing==='new'?'New moment':'Edit moment'}</h4><div className="ww-planning-fields">
                <div className="ww-planning-field"><label htmlFor={`${prefix}-kind`}>Moment type</label><select id={`${prefix}-kind`} value={draft.kind} onChange={event=>update({...draft,kind:event.target.value as 'SCENE'|'EVENT'})}><option value="SCENE">Scene</option><option value="EVENT">Important event</option></select></div>
                {(['title','setting','time','description'] as const).map(field=>{
                    const id=`${prefix}-${field}`;
                    const limit=field==='description'?2000:field==='title'?100:200;
                    const inputProps={
                        id, dir:'auto' as const, maxLength:limit, value:draft[field],
                        'aria-describedby':pasteWarning===field?`${id}-paste`:undefined,
                        onChange:(event:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
                            setPasteWarning(null);update({...draft,[field]:event.currentTarget.value});
                        },
                        onPaste:(event:React.ClipboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
                            const input=event.currentTarget;
                            const replaced=(input.selectionEnd??0)-(input.selectionStart??0);
                            const source=event.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
                            // Single-line inputs can paste a line break as a space; include it in the limit.
                            const text=field==='description'?source:source.replace(/\n/g,' ');
                            const exceeds=input.value.length-replaced+text.length>limit;
                            if(exceeds){
                                event.preventDefault();
                                revealPlanningFieldFeedback(input,`${id}-paste`);
                            }
                            setPasteWarning(exceeds?field:null);
                        },
                    };
                    return <div className="ww-planning-field" key={field}>
                        <label htmlFor={id}>{field==='title'?(draft.kind==='EVENT'?'Event title':'Scene title'):field==='description'?'Description':field==='setting'?'Setting':'Time'}{field==='title' && <small> (required)</small>}</label>
                        {field==='description'?<textarea {...inputProps}/>:<input {...inputProps} ref={field==='title' ? sceneTitleInput : undefined} aria-required={field==='title' || undefined} autoFocus={field==='title'}/>}
                        {pasteWarning===field&&<p id={`${id}-paste`} role="status" className="text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Shorten your text to fit {limit.toLocaleString()} characters.</p>}
                    </div>;
                })}
                <div className="ww-planning-field"><label htmlFor={`${prefix}-chapter`}>Chapter <small>(optional)</small></label><select id={`${prefix}-chapter`} value={draft.chapterId} aria-describedby={chapterLabels.has(draft.chapterId) ? `${prefix}-linked-chapter` : undefined} onChange={event=>update({...draft,chapterId:event.target.value})}><option value="">No chapter</option>{chapterChoices.map(chapter=><option key={chapter.id} value={chapter.id}>{chapter.label}</option>)}{draft.chapterId&&!chapters.some(chapter=>chapter.id===draft.chapterId)&&<option value={draft.chapterId}>Previously linked chapter · currently unavailable</option>}</select>{chapterLabels.has(draft.chapterId) && <p id={`${prefix}-linked-chapter`} data-scene-linked-chapter className="mt-1 text-xs text-text-muted [overflow-wrap:anywhere] dark:text-dark-text-muted md:hidden">Selected: {chapterLabels.get(draft.chapterId)}</p>}</div>
                <div className="ww-planning-field"><label htmlFor={`${prefix}-position`}>Story time position <small>(optional)</small></label><input ref={positionRef} id={`${prefix}-position`} type="number" min={-100000} max={100000} step={1} value={draft.chronologyOrder} aria-invalid={positionError || unavailableSavedPosition ? true : undefined} aria-describedby={`${prefix}-position-hint${positionError ? ` ${prefix}-position-error` : ''}${unavailableSavedPosition ? ` ${prefix}-position-unavailable` : ''}`} onChange={event=>{setPositionError('');update({...draft,chronologyOrder:event.target.value});}}/>{positionError&&<p id={`${prefix}-position-error`} className="text-sm font-semibold text-danger dark:text-red-300" role="alert">{positionError}</p>}{unavailableSavedPosition && <><p id={`${prefix}-position-unavailable`} className="ww-planning-help" role="status">The saved position isn’t a usable number. Enter a new position or clear it to leave this moment unplaced.</p><button type="button" className="min-h-11 self-start underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                    setPositionError('');
                    update({ ...draft, chronologyOrder: '' });
                    positionRef.current?.focus();
                }}>Clear unavailable position</button></>}<small id={`${prefix}-position-hint`}>A whole number for chronology. Earlier numbers come first; equal numbers mean simultaneous events. This never changes chapter order. Use Time above for dates or labels such as “Day 3”.</small></div>
                <PlanningLoadState loading={characterData.loading} error={characterLoadError} retry={characterData.retry} label="character choices"/>
                <fieldset><legend tabIndex={-1} className="text-sm font-semibold mb-2 rounded-sm focus-visible:outline focus-visible:outline-2">Characters in this moment</legend><div className="flex flex-wrap gap-2">{!characterData.loading&&!characterLoadError&&!characters.length&&<p className="ww-planning-help">Add a character in Characters to link your cast here.</p>}{characters.map(character=><button type="button" className="px-3 py-2 rounded-full border text-sm" key={character.id} data-planning-cast-option aria-pressed={draft.characterIds.includes(character.id)} onClick={()=>update({...draft,characterIds:draft.characterIds.includes(character.id)?draft.characterIds.filter(id=>id!==character.id):[...draft.characterIds,character.id]})}>{draft.characterIds.includes(character.id)?'✓ ':''}<bdi dir="auto">{character.name}</bdi>{characterChoiceDetails.has(character.id) && <> · <bdi dir="auto">{characterChoiceDetails.get(character.id)}</bdi></>}</button>)}{!characterData.loading&&!characterLoadError&&draft.characterIds.filter(id=>!characters.some(character=>character.id===id)).map(id=><button type="button" key={id} data-planning-cast-missing className="px-3 py-2 rounded-full border text-sm" onClick={event=>removePlanningCastLink(event,()=>update({...draft,characterIds:draft.characterIds.filter(candidate=>candidate!==id)}))}>Remove unavailable character link</button>)}</div>{(characterData.loading||characterLoadError)&&draft.characterIds.some(id=>!characters.some(character=>character.id===id))&&<p className="ww-planning-help" role="status">{characterLoadError?'Existing character links are kept. Retry character choices to check them.':'Existing character links are kept while choices load.'}</p>}</fieldset>
            </div>
        </>;}}</PlanningDraftForm>}
        {view==='list' && !editing && !loading && !loadError && !sceneRowsIncomplete && !scenes.length && <div className="ww-tool-empty"><span>Sequence</span><h4>Map the moments that matter.</h4><p>Capture a setting, conflict, or reveal. Link it to a chapter whenever you’re ready.</p><button ref={firstSceneTrigger} onClick={()=>openNew()}>Plan the first scene →</button></div>}
        {!!scenes.length && planningFilters}
        {canJumpToSceneMatch && planningSearchHint}
        {!loading&&!loadError&&!!scenes.length&&!visibleScenes.length&&<p ref={sceneSearchEmpty} tabIndex={-1} className="ww-planning-no-results focus-visible:outline focus-visible:outline-2" role="status">{sceneRowsIncomplete ? 'None of the scenes loaded so far match these filters. ' : 'No scenes match these filters. '}{view === 'timeline' && visibleReveals.length > 0 && 'Matching Story Bible entries are in Chapter map. '}{sceneRowsIncomplete && <button type="button" onClick={retryMissingScenes}>Check remaining scenes</button>}<button type="button" onClick={clearPlanningFilters}>Clear filters</button></p>}
        {view==='timeline'&&!loading&&!loadError&&<><PlanningLoadState loading={bible.loading} error={revealLoadError} retry={bible.retry} label="Story Bible reveals"/>{!editing && <PlanningLoadState loading={characterData.loading} error={characterLoadError} retry={characterData.retry} label="character names"/>}<div ref={timelineSearchResults}><StoryTimeline chapterOrderKnown={chapterOrderKnown} hasPositionedMoments={scenes.some(scene => storyChronologyPosition(scene.chronologyOrder) !== null)} castStatus={characterData.loading ? 'loading' : characterLoadError ? 'failed' : undefined} filteredChapterIds={filteredChapterIds} chapterMapControls={revealOnlyFilters ? <>{planningFilters}{planningSearchHint}{!visibleReveals.length && <p ref={sceneSearchEmpty} tabIndex={-1} className="ww-planning-no-results focus-visible:outline focus-visible:outline-2" role="status">{revealListIncomplete ? 'None of the reveals loaded so far match these filters.' : 'No reveals match these filters.'} <button type="button" onClick={clearPlanningFilters}>Clear filters</button></p>}</> : undefined} scenes={visibleScenes} chapters={chapters} characters={characters} characterChoiceDetails={characterChoiceDetails} entries={visibleReveals} onEdit={openExisting} onAdd={chapterId=>openNew(chapterId)} busy={!!editing||!!busyAction}/></div></>}
        {view==='list' && !editing && (characterListIncomplete || visibleScenes.some(scene => scene.characterIds?.length > 0)) &&
            <PlanningLoadState loading={characterData.loading} error={characterLoadError} retry={characterData.retry} label="character list" />}
        {view==='list'&&<div ref={sceneSearchResults} className="ww-story-tool-list ww-scene-list-cards space-y-4">{visibleScenes.map(scene=>{const context = [scene.setting,scene.time].map(sceneDisplayTitle).filter(Boolean); return <article key={scene.id} className="p-4 bg-card-bg dark:bg-dark-card-bg rounded-2xl border border-border dark:border-dark-border"><h4 id={`${prefix}-card-${encodeURIComponent(scene.id)}`} dir="auto" data-scene-search-match tabIndex={-1} className="font-bold text-lg text-start focus-visible:outline focus-visible:outline-2">{sceneDisplayTitle(scene.title) || (scene.kind === 'EVENT' ? 'Untitled event' : 'Untitled scene')}</h4><div className="ww-planning-badges"><span>Private {scene.kind==='EVENT'?'event':'scene'}</span><span>{scene.chapterId ? (chapterLabels.get(scene.chapterId) ?? 'Chapter unavailable') : 'No chapter linked'}</span></div>{context.length > 0 && <p className="text-sm text-text-muted dark:text-dark-text-muted">{context.map((value, index) => <React.Fragment key={index}>{index > 0 && ' · '}<bdi dir="auto">{value}</bdi></React.Fragment>)}</p>}<p dir="auto" className="mt-3 text-sm whitespace-pre-wrap text-start [unicode-bidi:plaintext]">{scene.description}</p>{scene.characterIds?.length>0&&<p className="ww-scene-linked-cast mt-3 text-xs [overflow-wrap:anywhere]"><strong>Characters:</strong>{scene.characterIds.map((id,index)=><React.Fragment key={`${id}:${index}`}>{index === 0 ? ' ' : ' · '}<bdi dir="auto">{linkedCharacterName(id)}</bdi></React.Fragment>)}</p>}<div className="ww-planning-card-actions"><button aria-describedby={`${prefix}-card-${encodeURIComponent(scene.id)}`} disabled={!!editing||!!busyAction} onClick={()=>openExisting(scene)}>Edit</button><button aria-describedby={`${prefix}-card-${encodeURIComponent(scene.id)}`} disabled={scene.id===editingSceneId||!!busyAction} onClick={()=>setDeleteTarget(scene)}>Delete</button></div>{scene.id===editingSceneId&&<p className="ww-planning-help">Finish or cancel this edit before deleting this {scene.kind==='EVENT'?'event':'scene'}.</p>}</article>})}</div>}
        <ConfirmDialog isOpen={!!deleteTarget} title={deleteTarget?.kind==='EVENT'?'Delete event?':'Delete scene?'} error={error} message={<>“<bdi dir="auto">{sceneDisplayTitle(deleteTarget?.title) || (deleteTarget?.kind === 'EVENT' ? 'Untitled event' : 'Untitled scene')}</bdi>” will be permanently removed from your story plan.</>} confirmLabel={deleteTarget?.kind==='EVENT'?'Delete event':'Delete scene'} processingLabel="Deleting…" isProcessing={busyAction==='delete'} onCancel={()=>{setDeleteTarget(null);setError('');}} onConfirm={remove}/>
    </div>;
};
