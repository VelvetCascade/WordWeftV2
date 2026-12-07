import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { getReturnNavigation } from '../utils/navigation';
import '../styles/support-v2.css';

interface ReturnNavigationProps {
    fallbackPath?: string;
    fallbackLabel?: string;
}

export const ReturnNavigation: React.FC<ReturnNavigationProps> = ({
    fallbackPath = '/', fallbackLabel = 'Back to discover',
}) => {
    const { label, href, onClick } = getReturnNavigation(fallbackPath, fallbackLabel);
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
