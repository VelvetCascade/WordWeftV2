/** Saved planning records must never be used as mutable edit buffers. */
export function copyPlanningDraft<T extends object>(record: T): T {
    return structuredClone(record);
}

export function notifyPlanningUpdated(bookId: string) {
    window.dispatchEvent(new CustomEvent('wordweft:planning-updated', { detail: { bookId } }));
}

type PlanningFeedbackPane = { element: HTMLElement; stickyStart?: string; stickyEnd?: string; inset?: number };
export const revealPlanningFieldFeedback=(field:HTMLElement,noticeId:string,pane?:PlanningFeedbackPane,focusedElement:HTMLElement=field)=>{
    requestAnimationFrame(()=>{
        if(!field.isConnected||document.activeElement!==focusedElement)return;
        const warning=document.getElementById(noticeId);
        if(!warning)return;
        const viewport=window.visualViewport;
        let top=Math.max(viewport?.offsetTop??0,document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom??0)+8;
        const visibleBottom=(viewport?.offsetTop??0)+(viewport?.height??window.innerHeight);
        const dock=document.querySelector('.v2-bottom-nav');
        let bottom=(dock?.getClientRects().length?Math.min(visibleBottom,dock.getBoundingClientRect().top):visibleBottom)-8;
        if(pane){
            const bounds=pane.element.getBoundingClientRect();
            const header=pane.stickyStart?pane.element.querySelector(pane.stickyStart)?.getBoundingClientRect():undefined;
            const footer=pane.stickyEnd?pane.element.querySelector(pane.stickyEnd)?.getBoundingClientRect():undefined;
            const inset=pane.inset??8;
            top=Math.max(viewport?.offsetTop??0,bounds.top,header?.bottom??bounds.top)+inset;
            bottom=Math.min(visibleBottom,bounds.bottom,footer?.top??bounds.bottom)-inset;
        }
        const fieldBounds=field.getBoundingClientRect();
        const warningBounds=warning.getBoundingClientRect();
        const groupTop=Math.min(fieldBounds.top,warningBounds.top);
        const groupBottom=Math.max(fieldBounds.bottom,warningBounds.bottom);
        if(groupBottom-groupTop<=bottom-top){
            const shift=groupTop<top?groupTop-top:Math.max(0,groupBottom-bottom);
            if(shift)(pane?.element??window).scrollBy({top:shift,behavior:'instant'});
        }else if(warningBounds.top<top||warningBounds.bottom>bottom){
            if(pane){
                const bounds=warning.getBoundingClientRect();
                pane.element.scrollBy({top:(bounds.top+bounds.bottom-top-bottom)/2,behavior:'instant'});
            }else warning.scrollIntoView({block:'center',behavior:'instant'});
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
