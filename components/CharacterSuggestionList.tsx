import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { CharacterCandidate } from '../utils/characterRecognition';

export function CharacterSuggestionList({ candidates, selectedNames, disabled, onToggle }: { candidates: CharacterCandidate[]; selectedNames: Set<string>; disabled: boolean; onToggle: (name: string) => void }) {
    const id = useId();
    const initialCount = 12;
    const [showAll, setShowAll] = useState(false);
    const firstRevealed = useRef<HTMLButtonElement>(null);
    const focusAfterExpand = useRef(false);
    useLayoutEffect(() => {
        if (showAll && focusAfterExpand.current) {
            focusAfterExpand.current = false;
            firstRevealed.current?.focus();
        }
    }, [showAll]);
    return <div className="ww-character-suggestions">
        {(showAll ? candidates : candidates.slice(0, initialCount)).map((candidate, index) => <button
            ref={index === initialCount ? firstRevealed : undefined}
            className={index === initialCount ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current' : undefined}
            type="button" key={candidate.name} aria-label={candidate.name} aria-describedby={`${id}-${index}`} aria-pressed={selectedNames.has(candidate.name)} disabled={disabled} onClick={() => onToggle(candidate.name)}>
            <span className="ww-character-suggestion-heading"><span className="ww-character-suggestion-check" aria-hidden="true">{selectedNames.has(candidate.name) && <Check size={15} />}</span><strong dir="auto">{candidate.name}</strong><span>{candidate.confidence === 'likely' ? 'Likely character' : 'Check identity'}</span></span>
            <span className="ww-character-suggestion-context" id={`${id}-${index}`}><span>{candidate.count} {candidate.count === 1 ? 'mention' : 'mentions'} · {candidate.reasons.join(' · ')}</span>{candidate.aliases.length > 0 && <span>Also mentioned as {candidate.aliases.join(', ')}</span>}<q dir="auto" className="text-start [unicode-bidi:plaintext]">{candidate.excerpt}</q></span>
        </button>)}
        {!showAll && candidates.length > initialCount && <button className="ww-character-suggestions-more" type="button" disabled={disabled} onClick={event => {
            focusAfterExpand.current = event.detail === 0;
            setShowAll(true);
        }}>Show {candidates.length - initialCount} more suggestions</button>}
    </div>;
}
