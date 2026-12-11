import { useDialog } from '../hooks/useDialog';
import { ResilientImage } from './ResilientImage';
import React, { useState, useRef, useEffect, useLayoutEffect, useId, useMemo } from 'react';
import { isPublicBook, publicChapters } from '../seo/metadata.mjs';
import { authorShareUrl } from '../utils/shareLinks';
import { summarizeStoryCount } from '../utils/profilePresentation';
import type { User, Book } from '../types';
import { ShareIcon, XMarkIcon, DocumentDuplicateIcon, CheckCircleIcon, TwitterIcon, InstagramIcon } from './icons/Icons';
import { useTheme } from '../contexts/ThemeContext';

interface AuthorShareModalProps {
    isOpen: boolean;
    onClose: () => void;
    author: User | { id: string; name: string; avatarUrl: string; bio?: string; stats?: any; publicReadingStats?: boolean; };
    authorBooks: Book[];
    authorBooksStatus?: 'loading' | 'ready' | 'error';
    url?: string;
}

// Icons
const FacebookIconSvg = () => (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
    </svg>
);
const WhatsAppIconSvg = () => (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
    </svg>
);
const TelegramIconSvg = () => (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
        <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.446 1.394c-.14.18-.357.223-.548.223l.188-2.85 5.18-4.68c.223-.198-.054-.309-.346-.11l-6.4 4.02-2.76-.86c-.6-.188-.614-.6.126-.89l10.82-4.17c.502-.185.95.105.84.58z"/>
    </svg>
);

// Utilities
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const lines: string[] = [];
    let currentLine = '';
    
    const chars = typeof Intl.Segmenter === 'function'
        ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), part => part.segment)
        : Array.from(text);
    for (let i = 0; i < chars.length; i++) {
        const char = chars[i];
        
        if (char === '\n') {
            lines.push(currentLine);
            currentLine = '';
            continue;
        }

        const testLine = currentLine + char;
        const width = ctx.measureText(testLine).width;
        
        if (width > maxWidth && currentLine.length > 0) {
            if (char === ' ') {
                lines.push(currentLine);
                currentLine = '';
            } else {
                const lastSpaceIndex = currentLine.lastIndexOf(' ');
                if (lastSpaceIndex > 0) {
                    lines.push(currentLine.substring(0, lastSpaceIndex));
                    currentLine = currentLine.substring(lastSpaceIndex + 1) + char;
                } else {
                    lines.push(currentLine);
                    currentLine = char;
                }
            }
        } else {
            currentLine = testLine;
        }
    }
    
    if (currentLine) {
        lines.push(currentLine);
    }
    
    return lines;
}

function loadImage(src?: string | null): Promise<HTMLImageElement | null> {
    if (typeof src !== 'string' || !src.trim()) return Promise.resolve(null);
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

function extractColorsFromImage(img: HTMLImageElement): [string, string] {
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 100, 100);
    // Rough estimation by sampling a few points
    const tL = ctx.getImageData(10, 10, 1, 1).data;
    const bR = ctx.getImageData(90, 90, 1, 1).data;
    return [
        `rgb(${tL[0]},${tL[1]},${tL[2]})`,
        `rgb(${bR[0]},${bR[1]},${bR[2]})`
    ];
}

// Canvas Drawing
async function drawAuthorPoster(
    canvas: HTMLCanvasElement,
    author: any,
    authorBooks: Book[]
) {
    const W = 1080;
    const H = 1350; // Premium 4:5 portrait aspect ratio for Instagram/Socials

    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Load avatar first for background color extraction
    const avatarImg = await loadImage(author.avatarUrl);

    // ── 1. Background Generation ──
    let bgImgSrc = avatarImg;
    
    // Try to get their first book cover for a more thematic background
    if (authorBooks && authorBooks.length > 0 && authorBooks[0].coverUrl) {
        const coverImg = await loadImage(authorBooks[0].coverUrl);
        if (coverImg) {
            bgImgSrc = coverImg;
        }
    }

    if (bgImgSrc) {
        // Draw the image scaled to cover the canvas (object-cover semantics)
        const imgRatio = bgImgSrc.width / bgImgSrc.height;
        const canvasRatio = W / H;
        let drawW = W;
        let drawH = H;
        let drawX = 0;
        let drawY = 0;

        if (imgRatio > canvasRatio) {
            drawW = H * imgRatio;
            drawX = (W - drawW) / 2;
        } else {
            drawH = W / imgRatio;
            drawY = (H - drawH) / 2;
        }

        // Apply a heavy cinematic blur
        ctx.filter = 'blur(60px) brightness(0.6)';
        // Scale up slightly to prevent blurred edges from bleeding white
        ctx.drawImage(bgImgSrc, drawX - 100, drawY - 100, drawW + 200, drawH + 200);
        ctx.filter = 'none';
        
        // Add a sleek dark/purple overlay to ensure the glass card pops
        const overlayGrad = ctx.createLinearGradient(0, 0, W, H);
        overlayGrad.addColorStop(0, 'rgba(46, 12, 58, 0.5)'); // deep wordweft purple
        overlayGrad.addColorStop(1, 'rgba(10, 10, 26, 0.8)'); // very dark
        ctx.fillStyle = overlayGrad;
        ctx.fillRect(0, 0, W, H);
    } else {
        // Fallback if absolutely no image loaded
        const bgGrad = ctx.createLinearGradient(0, 0, W, H);
        bgGrad.addColorStop(0, '#2e0c3a');
        bgGrad.addColorStop(1, '#0a0a1a'); 
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);
    }

    // ── 2. Glassmorphism Card ──
    const cardMargin = 50;
    const cardW = W - (cardMargin * 2);
    const footerH = 100;
    const cardH = H - (cardMargin * 2) - footerH;
    
    ctx.save();
    roundRect(ctx, cardMargin, cardMargin, cardW, cardH, 40);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip(); // Clip all content to within the glass card

    let currentY = cardMargin + 80;

    // ── 3. Avatar ──
    const avatarRadius = 120; // Slightly larger avatar
    
    if (avatarImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, currentY + avatarRadius, avatarRadius, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(avatarImg, W / 2 - avatarRadius, currentY, avatarRadius * 2, avatarRadius * 2);
        ctx.restore();
        
        // Avatar glowing ring
        ctx.beginPath();
        ctx.arc(W / 2, currentY + avatarRadius, avatarRadius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#a78bfa'; // Accent color
        ctx.lineWidth = 8;
        ctx.stroke();
    }
    currentY += avatarRadius * 2 + 50;

    // ── 4. Name & Badge ──
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 54px "Inter", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(author.name, W / 2, currentY, cardW - 120);
    currentY += 70;
    
    ctx.font = 'bold 24px "Inter", sans-serif';
    ctx.fillStyle = '#a78bfa';
    ctx.fillText('WORDWEFT AUTHOR', W / 2, currentY);
    currentY += 80;

    // ── 5. Bio ──
    if (author.bio) {
        ctx.font = '28px "Inter", sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        const bioLines = wrapText(ctx, author.bio, cardW - 160);
        
        bioLines.slice(0, 3).forEach(line => {
            ctx.fillText(line, W / 2, currentY);
            currentY += 40;
        });
        if (bioLines.length > 3) {
            ctx.fillText('...', W / 2, currentY);
            currentY += 40;
        }
        currentY += 40;
    }

    // ── 6. Asymmetrical Premium Stats Layout ──
    const gridSpacing = 30;
    const statBoxW = (cardW - 120 - gridSpacing) / 2; // half width
    const fullBoxW = cardW - 120; // full width
    const statBoxH = 130;
    currentY = Math.min(currentY, cardMargin + cardH - statBoxH * 3 - gridSpacing * 2 - 18);
    
    // Background glowing orb behind stats
    const glowGrad = ctx.createRadialGradient(W/2, currentY + 150, 0, W/2, currentY + 150, 400);
    glowGrad.addColorStop(0, 'rgba(167, 139, 250, 0.15)'); // accent color glow
    glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, currentY, W, 400);

    const startX = cardMargin + 60;

    // Helper to draw an exciting stat box
    const drawStatBox = (x: number, y: number, w: number, h: number, val: string, label: string, isAccent: boolean = false) => {
        // Box background
        roundRect(ctx, x, y, w, h, 24);
        
        const boxGrad = ctx.createLinearGradient(x, y, x + w, y + h);
        if (isAccent) {
            boxGrad.addColorStop(0, 'rgba(167, 139, 250, 0.2)');
            boxGrad.addColorStop(1, 'rgba(167, 139, 250, 0.05)');
        } else {
            boxGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
            boxGrad.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
        }
        ctx.fillStyle = boxGrad;
        ctx.fill();
        
        // Box border
        ctx.strokeStyle = isAccent ? 'rgba(167, 139, 250, 0.5)' : 'rgba(255, 255, 255, 0.15)';
        ctx.lineWidth = 1;
        ctx.stroke();
        
        // Tech accent corner (top right)
        ctx.beginPath();
        ctx.moveTo(x + w - 30, y);
        ctx.lineTo(x + w - 20, y);
        ctx.arcTo(x + w, y, x + w, y + 20, 24);
        ctx.lineTo(x + w, y + 30);
        ctx.strokeStyle = isAccent ? '#a78bfa' : 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 3;
        ctx.stroke();

        // Text
        ctx.textAlign = 'center';
        
        // Value with glow if accent
        if (isAccent) {
            ctx.shadowColor = '#a78bfa';
            ctx.shadowBlur = 15;
        }
        ctx.font = 'bold 46px "Inter", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(val, x + w / 2, y + 25);
        ctx.shadowBlur = 0; // reset shadow
        
        ctx.font = '600 18px "Inter", sans-serif';
        ctx.fillStyle = isAccent ? '#e9d5ff' : '#a0a0c0';
        ctx.fillText(label.toUpperCase(), x + w / 2, y + 85);
    };

    // Box 1: Use confirmed public-story view counts, not inferred reads.
    const views = summarizeStoryCount(authorBooks, 'viewCount');
    drawStatBox(startX, currentY, fullBoxW, statBoxH, authorBooks.length ? views.value : (0).toLocaleString(), views.partial ? 'Known Views' : 'Story Views', true);
    
    // Box 2: Half width left (Published Works)
    const publishedWorks = authorBooks.length.toString();
    drawStatBox(startX, currentY + statBoxH + gridSpacing, statBoxW, statBoxH, publishedWorks, 'Published Works');
    
    // Box 3: Half width right (Followers)
    const followersCount = [author.followersCount, author.stats?.followers].find(value =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
    const followers = followersCount === undefined ? 'Unavailable' : followersCount.toLocaleString();
    drawStatBox(startX + statBoxW + gridSpacing, currentY + statBoxH + gridSpacing, statBoxW, statBoxH, followers, 'Followers');
    
    // Box 4: Keep the public card consistent with the profile's reading-stat setting.
    if (author.publicReadingStats === true && Number.isSafeInteger(author.stats?.totalWordsRead) && author.stats.totalWordsRead >= 0) {
        drawStatBox(startX, currentY + (statBoxH + gridSpacing) * 2, fullBoxW, statBoxH, author.stats.totalWordsRead.toLocaleString(), 'Words Read');
    } else {
        const chapters = authorBooks.reduce((count, book) => count + publicChapters(book).length, 0);
        drawStatBox(startX, currentY + (statBoxH + gridSpacing) * 2, fullBoxW, statBoxH, chapters.toLocaleString(), 'Published Chapters');
    }

    ctx.restore(); // End glass card clip

    // ── 7. Footer branding bar ──
    const footerY = H - footerH;

    ctx.beginPath();
    ctx.moveTo(60, footerY);
    ctx.lineTo(W - 60, footerY);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = 'bold 28px "Inter", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('WORDWEFT', 60, footerY + footerH / 2);

    ctx.font = '300 22px "Inter", sans-serif';
    ctx.fillStyle = '#a0a0c0';
    ctx.textAlign = 'right';
    ctx.fillText('wordweftstudio.com', W - 60, footerY + footerH / 2);
}

export const AuthorShareModal: React.FC<AuthorShareModalProps> = ({
    isOpen,
    onClose,
    author,
    authorBooks,
    authorBooksStatus = 'ready',
    url,
}) => {
    const [cardDownloadMessage, setCardDownloadMessage] = useState<'requested' | 'error' | null>(null);
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState('');
    const copyAttempt = useRef(0);
    const [nativeShareError, setNativeShareError] = useState(false);
    const nativeShareAttempt = useRef(0);
    const nativeShareInFlight = useRef(false);
    const [nativeSharePending, setNativeSharePending] = useState(false);
    const [activeTab, setActiveTab] = useState<'quick' | 'card'>('quick');
    const [cardStatus, setCardStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [cardAttempt, setCardAttempt] = useState(0);
    const retryCardFocus = useRef(false);
    const cardIntroRef = useRef<HTMLParagraphElement>(null);
    const cardRetryButton = useRef<HTMLButtonElement>(null);
    const cardDownloadButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!isOpen || activeTab !== 'card') { retryCardFocus.current = false; return; }
        if (!retryCardFocus.current || cardStatus === 'loading') return;
        retryCardFocus.current = false;
        if (document.activeElement !== cardIntroRef.current) return;
        (cardStatus === 'error' ? cardRetryButton.current : cardDownloadButton.current)?.focus();
    }, [activeTab, cardStatus, isOpen]);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const publicUrl = url || authorShareUrl(author.id);
    const publicCardBooks = useMemo(() => authorBooks.filter(book =>
        isPublicBook(book) && publicChapters(book).length > 0), [authorBooks]);
    useEffect(() => {
        if (isOpen) { setCopied(false); setCopyError(''); }
        return () => { copyAttempt.current += 1; };
    }, [isOpen, publicUrl]);
    useEffect(() => {
        if (isOpen) { setNativeShareError(false); setNativeSharePending(false); }
        return () => { nativeShareAttempt.current += 1; nativeShareInFlight.current = false; };
    }, [isOpen, publicUrl]);

    const shareTitle = `${author.name} on WordWeft`;
    const shareText = `Discover ${author.name}'s stories on WordWeft!`;

    useEffect(() => {
        const canvas = canvasRef.current;
        setCardStatus('loading');
        setCardDownloadMessage(null);
        if (!isOpen || activeTab !== 'card' || !canvas || authorBooksStatus !== 'ready') return;
        let active = true;
        const draftCanvas = document.createElement('canvas');
        drawAuthorPoster(draftCanvas, author, publicCardBooks).then(() => {
            if (!active) return;
            canvas.width = draftCanvas.width;
            canvas.height = draftCanvas.height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Card preview unavailable');
            context.drawImage(draftCanvas, 0, 0);
            setCardStatus('ready');
        }).catch(() => { if (active) setCardStatus('error'); });
        return () => { active = false; };
    }, [isOpen, activeTab, author, publicCardBooks, cardAttempt, authorBooksStatus]);

    const dialogRef = useDialog(isOpen, onClose);
    const tabId = useId();
    const shareTabButtons = useRef<Record<'quick' | 'card', HTMLButtonElement | null>>({ quick: null, card: null });
    const handleShareTabKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'quick' : event.key === 'End' ? 'card' : activeTab === 'card' ? 'quick' : 'card';
        setActiveTab(next);
        shareTabButtons.current[next]?.focus();
    };

    if (!isOpen) return null;

    const handleCopyLink = async (event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = event.detail === 0 ? event.currentTarget : null;
        const attempt = ++copyAttempt.current;
        setCopyError('');
        try {
            await navigator.clipboard.writeText(publicUrl);
            if (attempt === copyAttempt.current) setCopied(true);
        } catch {
            if (attempt !== copyAttempt.current) return;
            setCopied(false);
            setCopyError('Your browser could not copy the link. Select the link to copy it manually.');
            const publicLinkField = document.getElementById(`${tabId}-public-link`);
            if (trigger && document.activeElement === trigger && publicLinkField instanceof HTMLInputElement) {
                publicLinkField.focus();
                publicLinkField.select();
            }
        }
    };

    const shareLinks = {
        twitter: `https://twitter.com/intent/tweet?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(shareText)}`,
        facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(publicUrl)}`,
        whatsapp: `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText + ' ' + publicUrl)}`,
        telegram: `https://t.me/share/url?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(shareText)}`
    };

    const handleNativeShare = async () => {
        if (!navigator.share || nativeShareInFlight.current) return;
        nativeShareInFlight.current = true;
        setNativeSharePending(true);
        const attempt = ++nativeShareAttempt.current;
        setNativeShareError(false);
        try {
            await navigator.share({ title: shareTitle, text: shareText, url: publicUrl });
        } catch (failure) {
            if (attempt !== nativeShareAttempt.current || (failure instanceof Error && failure.name === 'AbortError')) return;
            setNativeShareError(true);
        } finally {
            if (attempt === nativeShareAttempt.current) {
                nativeShareInFlight.current = false;
                setNativeSharePending(false);
            }
        }
    };

    const handleDownloadCanvas = () => {
        if (!canvasRef.current || cardStatus !== 'ready') return;
        try {
            const link = document.createElement('a');
            link.download = `wordweft-author-${author.name.replace(/\s+/g, '-').toLowerCase()}.png`;
            link.href = canvasRef.current.toDataURL('image/png');
            link.click();
            setCardDownloadMessage('requested');
        } catch {
            setCardDownloadMessage('error');
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-300" onClick={onClose} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Share ${author.name}'s portfolio`}>
            <div className="ww-author-share-dialog bg-white/95 dark:bg-dark-surface/95 backdrop-blur-xl border border-white/20 dark:border-white/10 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col transform transition-all" onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="flex justify-between items-center p-6 pb-4 border-b border-gray-200/50 dark:border-dark-border/50">
                    <h3 className="font-sans font-bold text-xl flex items-center gap-2 text-text-rich dark:text-dark-text-rich">
                        <ShareIcon className="w-5 h-5 text-accent" />
                        Share Profile
                    </h3>
                    <button onClick={onClose} aria-label="Close share dialog" className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors text-gray-500">
                        <XMarkIcon className="w-6 h-6" />
                    </button>
                </div>

                {/* Tabs */}
                <div className="flex px-6 pt-2 border-b border-gray-200/50 dark:border-dark-border/50" role="tablist" aria-label="Profile sharing" onKeyDown={handleShareTabKey}>
                    <button ref={element => { shareTabButtons.current.quick = element; }} id={`${tabId}-quick`} type="button" role="tab" aria-selected={activeTab === 'quick'} aria-controls={`${tabId}-panel`} tabIndex={activeTab === 'quick' ? 0 : -1} onClick={() => setActiveTab('quick')} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex-1 pb-3 text-sm font-semibold transition-colors border-b-2 ${activeTab === 'quick' ? 'border-accent text-accent' : 'border-transparent text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich'}`}>
                        Quick Share
                    </button>
                    <button ref={element => { shareTabButtons.current.card = element; }} id={`${tabId}-card`} type="button" role="tab" aria-selected={activeTab === 'card'} aria-controls={`${tabId}-panel`} tabIndex={activeTab === 'card' ? 0 : -1} onClick={() => setActiveTab('card')} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex-1 pb-3 text-sm font-semibold transition-colors border-b-2 ${activeTab === 'card' ? 'border-accent text-accent' : 'border-transparent text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich'}`}>
                        Portfolio Card
                    </button>
                </div>

                {/* Content */}
                <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${activeTab}`} className="p-6 overflow-y-auto max-h-[70vh] custom-scrollbar">
                    {/* ========== QUICK SHARE TAB ========== */}
                    {activeTab === 'quick' && (
                        <div className="animate-fade-in flex flex-col gap-6">
                            <div className="flex items-center gap-4 bg-gray-50 dark:bg-dark-surface-alt p-4 rounded-2xl">
                                {author.avatarUrl?.trim() && <span className="w-16 h-16 shrink-0 overflow-hidden rounded-full shadow-sm" aria-hidden="true"><ResilientImage src={author.avatarUrl} alt="" fallbackLabel={author.name} className="w-full h-full object-cover" /></span>}
                                <div className="flex-1 min-w-0">
                                    <h4 dir="auto" className="font-sans font-bold leading-tight text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{author.name}</h4>
                                    <p className="text-sm text-text-body dark:text-dark-text-body mt-1">WordWeft Author</p>
                                </div>
                            </div>

                            {typeof navigator !== 'undefined' && navigator.share && (
                                <button onClick={handleNativeShare} aria-disabled={nativeSharePending || undefined} aria-busy={nativeSharePending || undefined} className="w-full min-h-11 rounded-xl bg-accent px-4 py-3 font-semibold text-white transition-colors hover:bg-primary flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                                    <ShareIcon className="w-5 h-5" aria-hidden="true" /> {nativeSharePending ? 'Opening share options…' : 'Share via…'}
                                </button>
                            )}

                            {nativeShareError && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-text-body dark:text-dark-text-body">Sharing didn’t open. You can copy the profile link below instead.</p>}

                            <div className="ww-share-channels grid grid-cols-5 gap-3">
                                <a href={shareLinks.twitter} target="_blank" rel="noopener noreferrer" aria-label="X (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]"><div className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><TwitterIcon className="w-5 h-5" /></div><span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">X</span></a>
                                <a href={shareLinks.facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]"><div className="w-12 h-12 bg-[#1877F2] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><FacebookIconSvg /></div><span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Facebook</span></a>
                                <a href={shareLinks.whatsapp} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]"><div className="w-12 h-12 bg-[#25D366] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><WhatsAppIconSvg /></div><span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">WhatsApp</span></a>
                                <a href={shareLinks.telegram} target="_blank" rel="noopener noreferrer" aria-label="Telegram (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]"><div className="w-12 h-12 bg-[#229ED9] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><TelegramIconSvg /></div><span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Telegram</span></a>
                                <button type="button" onClick={event => {
                                    setActiveTab('card');
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) shareTabButtons.current.card?.focus();
                                }} className="flex flex-col items-center gap-2 group"><div className="w-12 h-12 bg-gradient-to-tr from-[#f09433] via-[#e6683c] to-[#bc1888] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><InstagramIcon className="w-6 h-6"/></div><span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Instagram card</span></button>
                            </div>

                            <hr className="border-gray-200 dark:border-dark-border" />

                            <div className="flex flex-col gap-2">
                                <label htmlFor={`${tabId}-public-link`} className="cursor-text text-xs font-semibold uppercase tracking-wider text-gray-500">Profile Link</label>
                                <div className="flex gap-2">
                                    <input id={`${tabId}-public-link`} readOnly value={publicUrl} onFocus={event => event.currentTarget.select()} className="min-w-0 flex-1 bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-xl px-4 py-3 text-sm text-text-body dark:text-dark-text-body" />
                                    <button onClick={handleCopyLink} aria-label={copied ? 'Author link copied' : 'Copy author link'} className={`px-4 py-2 rounded-xl font-semibold flex items-center justify-center gap-2 transition-colors ${copied ? 'bg-success/10 text-success' : 'bg-accent text-white hover:bg-primary'}`}>
                                        {copied ? <CheckCircleIcon className="w-5 h-5" /> : <DocumentDuplicateIcon className="w-5 h-5" />}
                                    </button>
                                </div>
                                <span className={copied ? "text-sm font-semibold text-success dark:text-green-300" : "sr-only"} role="status">{copied ? 'Author link copied' : ''}</span>
                                {copyError && <p role="alert" className="text-sm text-text-body dark:text-dark-text-body">{copyError}</p>}
                            </div>
                        </div>
                    )}

                    {/* ========== PORTFOLIO CARD TAB ========== */}
                    {activeTab === 'card' && (
                        <div className="animate-fade-in flex flex-col items-center">
                            <p ref={cardIntroRef} tabIndex={-1} className="text-center text-sm text-text-body dark:text-dark-text-body mb-4">
                                Download a portfolio card featuring stories readers can find without signing in.
                            </p>

                            {authorBooksStatus === 'loading' && <p role="status" className="mb-3 text-sm">Waiting for published stories before building the card…</p>}
                            {authorBooksStatus === 'error' && <p role="alert" className="mb-3 text-sm">Published stories couldn’t be loaded. Use Quick Share to share the profile link, or close this panel and retry the story list.</p>}
                            {authorBooksStatus === 'ready' && cardStatus === 'error' && <p role="alert" className="mb-3 text-sm">The card preview could not load. <button ref={cardRetryButton} type="button" className="font-semibold underline" onClick={event => {
                                retryCardFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                if (retryCardFocus.current) cardIntroRef.current?.focus({ preventScroll: true });
                                setCardAttempt(value => value + 1);
                            }}>Try again</button></p>}
                            {/* Canvas Preview */}
                            {authorBooksStatus === 'ready' && <><div className="w-full relative rounded-2xl overflow-hidden shadow-lg border border-gray-200 dark:border-dark-border aspect-[4/5] bg-gray-900">
                                {cardStatus === 'loading' && <div role="status" className="absolute inset-0 z-10 flex items-center justify-center px-6 text-center text-sm font-semibold text-white">Preparing your portfolio card…</div>}
                                <canvas
                                    ref={canvasRef}
                                    role={cardStatus === "ready" ? "img" : undefined}
                                    aria-label={cardStatus === "ready" ? `Downloadable WordWeft portfolio card for ${author.name}` : undefined}
                                    aria-hidden={cardStatus !== "ready" || undefined}
                                    className="w-full h-full object-contain"
                                    style={{ display: 'block' }}
                                />
                            </div>

                            <button
                                ref={cardDownloadButton}
                                onClick={handleDownloadCanvas}
                                disabled={cardStatus !== 'ready'}
                                className="mt-6 w-full min-h-11 rounded-xl bg-accent px-4 py-3 font-semibold text-white transition-colors hover:bg-primary disabled:opacity-50 flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                {cardStatus === 'loading' ? 'Preparing card…' : 'Download Card'}
                            </button>
                            {cardDownloadMessage === 'requested' && <p className="mt-3 text-sm text-text-body dark:text-dark-text-body" role="status">Download requested. Check your browser’s downloads.</p>}
                            {cardDownloadMessage === 'error' && <p className="mt-3 text-sm text-danger dark:text-red-300" role="alert">The card could not be downloaded. Try Download Card again.</p>}</>}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
