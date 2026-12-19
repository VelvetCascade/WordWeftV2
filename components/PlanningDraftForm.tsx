import React from 'react';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { isCompatibleForm } from '../utils/formDrafts';
import { copyPlanningDraft } from '../utils/planningTools';
import { FormDraftNotice } from './FormDraftNotice';
import '../styles/planning.css';

export function PlanningDraftForm<T extends object>({ ownerId, journey, initial, children, renderActions, disabled = false, optionalFields = [], onDraftDiscard }: {
    ownerId: string; journey: string; initial: T; disabled?: boolean; optionalFields?: (keyof T)[]; onDraftDiscard?: () => void;
    children: (draft: T, update: (next: T) => void, clear: () => void) => React.ReactNode;
    renderActions?: (draft: T, update: (next: T) => void, clear: () => void) => React.ReactNode;
}) {
    const recovery = useRecoverableForm(ownerId, journey, copyPlanningDraft(initial), (value): value is T => isCompatibleForm(initial, value, optionalFields));
    const draft = { ...initial, ...recovery.value };
    return <div className="ww-story-tool-form ww-planning-form"><fieldset className="ww-planning-edit-fields" disabled={disabled} aria-busy={disabled}>
        {children(draft, recovery.setValue, recovery.clear)}
        <FormDraftNotice {...recovery} onDiscard={() => { recovery.discard(); onDraftDiscard?.(); }} />
    </fieldset>{renderActions?.(draft, recovery.setValue, recovery.clear)}</div>;
}
