import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { CharacterCandidate } from '../utils/characterRecognition';

export function CharacterSuggestionList({ candidates, selectedNames, disabled, onToggle }: { candidates: CharacterCandidate[]; selectedNames: Set<string>; disabled: boolean; onToggle: (name: string) => void }) {
    const id = useId();
    const initialCount = 12;
    const [showAll, setShowAll] = useState(false);
    const hiddenSelected = showAll ? 0 : candidates.slice(initialCount).filter(candidate => selectedNames.has(candidate.name)).length;
    const firstRevealed = useRef<HTMLButtonElement>(null);
    const moreButton = useRef<HTMLButtonElement>(null);
    const focusAfterCollapse = useRef(false);
    const focusAfterExpand = useRef(false);
    useLayoutEffect(() => {
        if (!showAll && focusAfterCollapse.current) {
            focusAfterCollapse.current = false;
            moreButton.current?.focus();
        }
        if (showAll && focusAfterExpand.current) {
            focusAfterExpand.current = false;
            firstRevealed.current?.focus();
        }
    }, [showAll]);
    return <div className="ww-character-suggestions">
        {(showAll ? candidates : candidates.slice(0, initialCount)).map((candidate, index) => <button
            ref={index === initialCount ? firstRevealed : undefined}
            className={index === initialCount ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current' : undefined}
            type="button" key={candidate.name} aria-label={candidate.name} aria-describedby={`${id}-confidence-${index} ${id}-${index}`} aria-pressed={selectedNames.has(candidate.name)} disabled={disabled} onClick={() => onToggle(candidate.name)}>
            <span className="ww-character-suggestion-heading"><span className="ww-character-suggestion-check" aria-hidden="true">{selectedNames.has(candidate.name) && <Check size={15} />}</span><strong dir="auto">{candidate.name}</strong><span id={`${id}-confidence-${index}`}>{candidate.confidence === 'likely' ? 'Likely character' : 'Check identity'}</span></span>
            <span className="ww-character-suggestion-context" id={`${id}-${index}`}><span>{candidate.count.toLocaleString()} {candidate.count === 1 ? 'mention' : 'mentions'} · {candidate.reasons.join(' · ')}</span>{candidate.aliases.length > 0 && <span>Also mentioned as {candidate.aliases.map((alias, i) => <React.Fragment key={i}>{i > 0 && ", "}<bdi dir="auto">{alias}</bdi></React.Fragment>)}</span>}<q dir="auto" className="text-start [unicode-bidi:plaintext]">{candidate.excerpt}</q></span>
        </button>)}
        {hiddenSelected > 0 && <p role="status" className="text-sm">{hiddenSelected.toLocaleString()} {hiddenSelected === 1 ? "selected suggestion is" : "selected suggestions are"} below this list.</p>}
        {!showAll && candidates.length > initialCount && <button ref={moreButton} className="ww-character-suggestions-more" type="button" disabled={disabled} onClick={event => {
            focusAfterExpand.current = event.detail === 0;
            setShowAll(true);
        }}>Show {(candidates.length - initialCount).toLocaleString()} more suggestions</button>}
        {showAll && candidates.length > initialCount && <button className="ww-character-suggestions-more" type="button" disabled={disabled} onClick={event => {
            focusAfterCollapse.current = event.detail === 0;
            setShowAll(false);
        }}>Show fewer suggestions</button>}
    </div>;
}
