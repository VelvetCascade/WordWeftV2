import React from 'react';
import { privateCharacterPreview } from '../utils/readingTools';
import type { Character, Chapter } from '../types';
import { XMarkIcon } from './icons/Icons';
import { ResilientImage } from './ResilientImage';
import { useDialog } from '../hooks/useDialog';
import { ReaderStoryBible } from './ReaderStoryBible';
import '../styles/character-preview.css';

interface CharacterPreviewProps {
    character: Character | null;
    isOpen: boolean;
    onClose: () => void;
    previewChapterId?: string;
    chapters?: Chapter[];
    characters?: Character[];
    knownRevision?: string;
}

export const CharacterPreview: React.FC<CharacterPreviewProps> = ({ character, isOpen, onClose, previewChapterId, chapters, characters, knownRevision }) => {
    const publicCharacter = character ? privateCharacterPreview(character) : null;
    const dialogRef = useDialog(isOpen, onClose);
    if (!isOpen || !publicCharacter) return null;
    character = publicCharacter;
    const released = (chapters ?? []).filter(chapter => chapter.status === 'published');
    const revealIndex = released.findIndex(chapter => chapter.id === character?.spoilerChapterId);
    const currentIndex = released.findIndex(chapter => chapter.id === previewChapterId);
    const spoilerPermitted = !character.spoilerChapterId || (revealIndex >= 0 && currentIndex >= revealIndex);
    return (
        <div className="ww-character-preview-overlay" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div className="ww-character-preview-panel" ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="character-preview-name">
                <header><span>Story guide</span><button type="button" onClick={onClose} aria-label="Close character guide"><XMarkIcon className="w-5 h-5" /></button></header>
                <div className="ww-character-preview-identity"><ResilientImage src={character.imageUrl} alt={character.name} fallbackLabel={character.name} className="ww-character-preview-avatar" /><div>{character.role && <span><bdi dir="auto">{character.role}</bdi></span>}<h2 id="character-preview-name" dir="auto">{character.name}</h2></div></div>
                {character.description && <section><h3>Background</h3><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.description}</p></section>}
                {character.goal && <section className="ww-character-preview-goal"><h3>Current goal</h3><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.goal}</p></section>}
                {character.spoilerDetails && spoilerPermitted ? <section><details className="ww-character-preview-spoiler"><summary tabIndex={0} className="min-h-11 cursor-pointer content-center rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"><span className="ww-character-preview-spoiler-show">Reveal spoiler details</span><span className="ww-character-preview-spoiler-hide">Hide spoiler details</span></summary><p dir="auto" className="text-start [unicode-bidi:plaintext]">{character.spoilerDetails}</p></details></section> : character.spoilerAvailable || character.spoilerDetails ? <section><p>More details become available later in the story.</p></section> : null}
                <ReaderStoryBible key={character.id} bookId={character.bookId} chapterId={previewChapterId} characterId={character.id} characters={characters} chapters={chapters} refreshKey={knownRevision} />
                {!character.description && !character.goal && <p className="ww-character-preview-empty">No initial background or goal has been shared for this character.</p>}
            </div>
        </div>
    );
};
