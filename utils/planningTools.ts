/** Saved planning records must never be used as mutable edit buffers. */
export function copyPlanningDraft<T extends object>(record: T): T {
    return structuredClone(record);
}

export function notifyPlanningUpdated(bookId: string) {
    window.dispatchEvent(new CustomEvent('wordweft:planning-updated', { detail: { bookId } }));
}

export const revealPlanningFieldFeedback=(field:HTMLElement,noticeId:string)=>{
    requestAnimationFrame(()=>{
        if(!field.isConnected||document.activeElement!==field)return;
        const warning=document.getElementById(noticeId);
        if(!warning)return;
        const viewport=window.visualViewport;
        const top=Math.max(viewport?.offsetTop??0,document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom??0)+8;
        const visibleBottom=(viewport?.offsetTop??0)+(viewport?.height??window.innerHeight);
        const dock=document.querySelector('.v2-bottom-nav');
        const bottom=(dock?.getClientRects().length?Math.min(visibleBottom,dock.getBoundingClientRect().top):visibleBottom)-8;
        const fieldTop=field.getBoundingClientRect().top;
        const warningBottom=warning.getBoundingClientRect().bottom;
        if(warningBottom-fieldTop<=bottom-top){
            const shift=fieldTop<top?fieldTop-top:Math.max(0,warningBottom-bottom);
            if(shift)window.scrollBy({top:shift,behavior:'instant'});
        }else if(warning.getBoundingClientRect().top<top||warningBottom>bottom){
            warning.scrollIntoView({block:'center',behavior:'instant'});
        }
    });
};

export function removePlanningCastLink(event: { currentTarget: HTMLButtonElement; detail: number }, remove: () => void) {
    const removed = event.currentTarget;
    const keyboard = event.detail === 0 && document.activeElement === removed;
    const group = removed.closest('fieldset');
    const siblings = group ? Array.from(group.querySelectorAll<HTMLButtonElement>('[data-planning-cast-missing]')) : [];
    const removedIndex = siblings.indexOf(removed);
    remove();
    if (!keyboard || !group) return;
    requestAnimationFrame(() => {
        if (!group.isConnected || removed.isConnected || document.activeElement !== document.body) return;
        const remaining = Array.from(group.querySelectorAll<HTMLButtonElement>('[data-planning-cast-missing]'));
        const target = remaining[Math.min(removedIndex, remaining.length - 1)]
            ?? group.querySelector<HTMLButtonElement>('[data-planning-cast-option]') ?? group.querySelector<HTMLElement>('legend');
        target?.focus();
    });
}
