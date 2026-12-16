import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { getReturnNavigation } from '../utils/navigation';
import '../styles/support-v2.css';

interface ReturnNavigationProps {
    fallbackPath?: string;
    fallbackLabel?: string;
    onlyFromChapter?: boolean;
}

export const ReturnNavigation: React.FC<ReturnNavigationProps> = ({
    fallbackPath = '/', fallbackLabel = 'Back to discover', onlyFromChapter = false,
}) => {
    const { label, href, onClick } = getReturnNavigation(fallbackPath, fallbackLabel);
    if (onlyFromChapter && label !== 'Back to the chapter') return null;
    return (
        <a href={href} className="ww-return-navigation" onClick={event => {
            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
            event.preventDefault();
            onClick();
        }}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{label}</span>
        </a>
    );
};
