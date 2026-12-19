import { useDialog } from '../hooks/useDialog';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { createPortal } from 'react-dom';
import { ResilientImage } from './ResilientImage';
import React, { useState, useRef, useEffect, useLayoutEffect, useId, useMemo } from 'react';
import { isPublicBook, publicChapters } from '../seo/metadata.mjs';
import { authorShareUrl } from '../utils/shareLinks';
import { summarizeStoryCount } from '../utils/profilePresentation';
import type { User, Book } from '../types';
import { ShareIcon, XMarkIcon, DocumentDuplicateIcon, CheckCircleIcon, TwitterIcon, InstagramIcon } from './icons/Icons';
import { formatAuthorBio } from '../utils/authorBio';
import { useTheme } from '../contexts/ThemeContext';

interface AuthorShareModalProps {
    dialogId?: string;
    isOpen: boolean;
    onClose: () => void;
    author: User | { id: string; name: string; avatarUrl: string; bio?: string; stats?: any; publicReadingStats?: boolean; };
    authorBooks: Book[];
    authorBooksIncomplete?: boolean;
    authorBooksPartialRetry?: 'checking' | 'failed' | 'incomplete';
    onRetryAuthorBooks?: () => void;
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

const posterCharacters = (text: string): string[] => typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), part => part.segment)
    : Array.from(text);

function posterDirection(text: string): 'rtl' | 'ltr' {
    if (CSS.supports('selector(:dir(rtl))')) {
        const probe = document.createElement('bdi');
        probe.dir = 'auto';
        probe.textContent = text;
        return probe.matches(':dir(rtl)') ? 'rtl' : 'ltr';
    }
    const firstLetter = text.match(/\p{Letter}/u)?.[0] || '';
    return /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(firstLetter) ? 'rtl' : 'ltr';
}

function fitPosterName(ctx: CanvasRenderingContext2D, name: string, maxWidth: number) {
    if (ctx.measureText(name).width <= maxWidth) return name;
    const chars = posterCharacters(name);
    let lo = 0, hi = chars.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxWidth) lo = mid;
        else hi = mid - 1;
    }
    return chars.slice(0, lo).join('').trimEnd() + '…';
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const lines: string[] = [];
    let currentLine = '';
    
    const chars = posterCharacters(text);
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
        const finish = (result: HTMLImageElement | null) => {
            window.clearTimeout(timeout);
            img.onload = null;
            img.onerror = null;
            resolve(result);
        };
        const timeout = window.setTimeout(() => finish(null), 6000);
        img.onload = () => finish(img);
        img.onerror = () => finish(null);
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

function getPosterText(author: AuthorShareModalProps['author'], books: Book[], incomplete: boolean) {
    const views = summarizeStoryCount(books, 'viewCount');
    const followers = [('followersCount' in author ? author.followersCount : undefined), author.stats?.followers].map((raw: unknown) =>
        typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw,
    ).find((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
    const chapters = books.reduce((sum, book) => {
        const ids = new Set<string>();
        return sum + publicChapters(book).filter(chapter => {
            const id = typeof chapter.id === 'string' ? chapter.id.trim() : '';
            if (!id || ids.has(id)) return false;
            ids.add(id);
            return true;
        }).length;
    }, 0);
    const chapterTotalIncomplete = incomplete || books.some(book => book.chapters.some(chapter =>
        (chapter?.status !== 'published' && chapter?.status !== 'draft' && chapter?.status !== 'scheduled')
        || (chapter.status === 'published' && (typeof chapter.id !== 'string' || !chapter.id.trim())),
    ));
    const wordsRead = author.stats?.totalWordsRead;
    const showWordsRead = author.publicReadingStats === true && typeof wordsRead === 'number'
        && Number.isSafeInteger(wordsRead) && wordsRead >= 0;
    const count = (value: number) => incomplete && !books.length ? 'Unavailable' : value.toLocaleString();
    return {
        biography: formatAuthorBio(author.bio),
        badge: books.length ? 'WORDWEFT AUTHOR' : 'WORDWEFT PROFILE',
        stats: [
            { label: incomplete || views.partial ? 'Known Views' : 'Story Views', value: books.length || incomplete ? views.value : (0).toLocaleString() },
            { label: incomplete ? 'Stories Shown' : 'Published Works', value: count(books.length) },
            { label: 'Followers', value: followers === undefined ? 'Unavailable' : followers.toLocaleString() },
            showWordsRead ? { label: 'Words Read', value: wordsRead.toLocaleString() }
                : { label: chapterTotalIncomplete ? 'Known Published Chapters' : 'Published Chapters', value: chapterTotalIncomplete && chapters === 0 ? 'Unavailable' : count(chapters) },
        ] as const,
    };
}

// Canvas Drawing
async function drawAuthorPoster(
    canvas: HTMLCanvasElement,
    author: AuthorShareModalProps['author'],
    { biography, badge, stats }: ReturnType<typeof getPosterText>,
) {
    const W = 1080;
    const H = 1350; // Premium 4:5 portrait aspect ratio for Instagram/Socials

    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    ctx.direction = 'ltr';
    const nameDirection = posterDirection(author.name);

    // Load avatar first for background color extraction
    const avatarImg = await loadImage(typeof author.avatarUrl === "string" ? author.avatarUrl.trim() : undefined);

    // An editorial card: plain paper, restrained brown ink and the original portrait.
    ctx.fillStyle = '#f3eadc';
    ctx.fillRect(0, 0, W, H);
    const cardMargin = 50;
    const cardW = W - cardMargin * 2;
    const footerH = 100;
    const cardH = H - cardMargin * 2 - footerH;

    ctx.save();
    roundRect(ctx, cardMargin, cardMargin, cardW, cardH, 40);
    ctx.fillStyle = '#fbf7ef';
    ctx.fill();
    ctx.strokeStyle = '#cdb9a7';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip();

    let currentY = cardMargin + 80;

    // ── 3. Avatar ──
    const avatarRadius = 120; // Slightly larger avatar
    
    if (avatarImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, currentY + avatarRadius, avatarRadius, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        const cropSize = Math.min(avatarImg.naturalWidth, avatarImg.naturalHeight);
        const cropLeft = (avatarImg.naturalWidth - cropSize) / 2;
        const cropTop = (avatarImg.naturalHeight - cropSize) / 2;
        ctx.drawImage(avatarImg, cropLeft, cropTop, cropSize, cropSize,
            W / 2 - avatarRadius, currentY, avatarRadius * 2, avatarRadius * 2);
        ctx.restore();
        
        // Avatar glowing ring
        ctx.beginPath();
        ctx.arc(W / 2, currentY + avatarRadius, avatarRadius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#825b43';
        ctx.lineWidth = 8;
        ctx.stroke();
    } else {
        const initials = author.name.trim().split(/\s+/u).slice(0, 2).map((name: string) => posterCharacters(name)[0] || '').join('').toLocaleUpperCase() || 'WW';
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, currentY + avatarRadius, avatarRadius, 0, Math.PI * 2);
        ctx.fillStyle = '#eaddce';
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 76px "Inter", sans-serif';
        ctx.fillStyle = '#4d3327';
        ctx.direction = nameDirection;
        ctx.fillText(initials, W / 2, currentY + avatarRadius, avatarRadius * 1.6);
        ctx.restore();
    }
    currentY += avatarRadius * 2 + 50;

    // ── 4. Name & Badge ──
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 54px "Inter", sans-serif';
    ctx.fillStyle = '#2f2118';
    ctx.direction = nameDirection;
    ctx.fillText(fitPosterName(ctx, author.name, cardW - 120), W / 2, currentY, cardW - 120);
    ctx.direction = 'ltr';
    currentY += 70;
    
    ctx.font = 'bold 24px "Inter", sans-serif';
    ctx.fillStyle = '#70472f';
    ctx.fillText(badge, W / 2, currentY);
    currentY += 80;

    // ── 5. Bio ──
    if (biography.trim()) {
        ctx.font = '28px "Inter", sans-serif';
        ctx.fillStyle = '#5c4737';
        const bioLines = biography.split('\n').flatMap(paragraph => {
            const direction = posterDirection(paragraph);
            ctx.direction = direction;
            const lines = wrapText(ctx, paragraph, cardW - 160);
            return (lines.length ? lines : ['']).map(text => ({ text, direction }));
        });
        
        bioLines.slice(0, 3).forEach(({ text, direction }) => {
            ctx.direction = direction;
            ctx.fillText(text, W / 2, currentY);
            currentY += 40;
        });
        if (bioLines.length > 3) {
            ctx.fillText('...', W / 2, currentY);
            currentY += 40;
        }
        currentY += 40;
        ctx.direction = 'ltr';
    }

    // ── 6. Asymmetrical Premium Stats Layout ──
    const gridSpacing = 30;
    const statBoxW = (cardW - 120 - gridSpacing) / 2; // half width
    const fullBoxW = cardW - 120; // full width
    const statBoxH = 130;
    currentY = Math.min(currentY, cardMargin + cardH - statBoxH * 3 - gridSpacing * 2 - 18);
    
    const startX = cardMargin + 60;

    // Helper to draw an exciting stat box
    const drawStatBox = (x: number, y: number, w: number, h: number, val: string, label: string, isAccent: boolean = false) => {
        // Box background
        roundRect(ctx, x, y, w, h, 24);
        
        ctx.fillStyle = isAccent ? '#604130' : '#f1e8da';
        ctx.fill();
        ctx.strokeStyle = isAccent ? '#604130' : '#d7c5b2';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = 'bold 46px "Inter", sans-serif';
        ctx.fillStyle = isAccent ? '#ffffff' : '#2f2118';
        ctx.fillText(val, x + w / 2, y + 25, w - 32);

        ctx.font = '600 18px "Inter", sans-serif';
        ctx.fillStyle = isAccent ? '#f5e8da' : '#624735';
        ctx.fillText(label.toUpperCase(), x + w / 2, y + 85);
    };

    drawStatBox(startX, currentY, fullBoxW, statBoxH, stats[0].value, stats[0].label, true);
    drawStatBox(startX, currentY + statBoxH + gridSpacing, statBoxW, statBoxH, stats[1].value, stats[1].label);
    drawStatBox(startX + statBoxW + gridSpacing, currentY + statBoxH + gridSpacing, statBoxW, statBoxH, stats[2].value, stats[2].label);
    drawStatBox(startX, currentY + (statBoxH + gridSpacing) * 2, fullBoxW, statBoxH, stats[3].value, stats[3].label);

    ctx.restore(); // End glass card clip

    // ── 7. Footer branding bar ──
    const footerY = H - footerH;

    ctx.beginPath();
    ctx.moveTo(60, footerY);
    ctx.lineTo(W - 60, footerY);
    ctx.strokeStyle = '#cdb9a7';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = 'bold 28px "Inter", sans-serif';
    ctx.fillStyle = '#2f2118';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('WORDWEFT', 60, footerY + footerH / 2);

    ctx.font = '300 22px "Inter", sans-serif';
    ctx.fillStyle = '#a0a0c0';
    ctx.fillStyle = '#5c4737';
    ctx.textAlign = 'right';
    ctx.fillText('wordweftstudio.com', W - 60, footerY + footerH / 2);
}

export const AuthorShareModal: React.FC<AuthorShareModalProps> = ({
    dialogId,
    isOpen,
    onClose,
    author: suppliedAuthor,
    authorBooks,
    authorBooksStatus = 'ready',
    authorBooksIncomplete = false,
    authorBooksPartialRetry,
    onRetryAuthorBooks,
    url,
}) => {
    const author = useMemo(() => {
        const name = (typeof suppliedAuthor.name === 'string' && decodeDisplayEntities(suppliedAuthor.name).trim()) || 'Unnamed author';
        return name === suppliedAuthor.name ? suppliedAuthor : { ...suppliedAuthor, name };
    }, [suppliedAuthor]);
    const [cardDownloadMessage, setCardDownloadMessage] = useState<'requested' | 'error' | null>(null);
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState<'' | 'selected' | 'manual'>('');
    const copyAttempt = useRef(0);
    const copyingRef = useRef(false);
    const [copying, setCopying] = useState(false);
    const [nativeShareError, setNativeShareError] = useState(false);
    const nativeShareAttempt = useRef(0);
    const nativeShareInFlight = useRef(false);
    const [nativeSharePending, setNativeSharePending] = useState(false);
    const [activeTab, setActiveTab] = useState<'quick' | 'card'>('quick');
    const [stackShareTabs, setStackShareTabs] = useState(false);
    useEffect(() => {
        const layout = window.matchMedia('(max-width: 200px)');
        const syncLayout = () => setStackShareTabs(layout.matches);
        syncLayout();
        layout.addEventListener('change', syncLayout);
        return () => layout.removeEventListener('change', syncLayout);
    }, []);
    const sharePanelRef = useRef<HTMLDivElement>(null);
    const copyLinkButton = useRef<HTMLButtonElement>(null);
    const copyLinkReceipt = useRef<HTMLSpanElement>(null);
    const publicLinkInput = useRef<HTMLInputElement>(null);
    const copyLinkError = useRef<HTMLParagraphElement>(null);
    const cardDownloadNotice = useRef<HTMLParagraphElement>(null);
    const deviceShareButton = useRef<HTMLButtonElement>(null);
    const deviceShareError = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const panel = sharePanelRef.current;
        const button = deviceShareButton.current;
        const notice = deviceShareError.current;
        if (!isOpen || activeTab !== 'quick' || !nativeShareError || !panel || !button || !notice || document.activeElement !== button) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const bottom = top + panel.clientHeight;
        const buttonTop = button.getBoundingClientRect().top;
        const noticeEnd = notice.getBoundingClientRect().bottom;
        const shift = buttonTop < top + 4 || noticeEnd - buttonTop > panel.clientHeight - 8
            ? buttonTop - top - 4
            : Math.max(0, noticeEnd - bottom + 4);
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [activeTab, isOpen, nativeShareError]);
    useLayoutEffect(() => {
        const panel = sharePanelRef.current;
        const field = publicLinkInput.current;
        const instructions = copyLinkError.current;
        if (!isOpen || activeTab !== 'quick' || !copyError || !panel || !field || !instructions || document.activeElement !== field) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const bottom = top + panel.clientHeight;
        const fieldTop = field.getBoundingClientRect().top;
        const instructionsEnd = instructions.getBoundingClientRect().bottom;
        const shift = fieldTop < top + 4 || instructionsEnd - fieldTop > panel.clientHeight - 8
            ? fieldTop - top - 4
            : Math.max(0, instructionsEnd - bottom + 4);
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [activeTab, copyError, isOpen]);
    useLayoutEffect(() => {
        const panel = sharePanelRef.current;
        const receipt = copyLinkReceipt.current;
        const button = copyLinkButton.current;
        if (!isOpen || activeTab !== 'quick' || (!copied && !copying) || !panel || !receipt || document.activeElement !== button) return;
        const bottom = panel.getBoundingClientRect().bottom - 4;
        const offset = receipt.getBoundingClientRect().bottom - bottom;
        if (offset > 0) panel.scrollBy({ top: offset, behavior: 'instant' });
    }, [activeTab, copied, copying, isOpen]);
    useLayoutEffect(() => {
        if (isOpen && sharePanelRef.current) sharePanelRef.current.scrollTop = 0;
    }, [activeTab, isOpen]);
    const [cardStatus, setCardStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [cardAttempt, setCardAttempt] = useState(0);
    const retryCardFocus = useRef(false);
    const cardIntroRef = useRef<HTMLParagraphElement>(null);
    const bookListRetryButton = useRef<HTMLButtonElement>(null);
    const cardRetryButton = useRef<HTMLButtonElement>(null);
    const cardDownloadButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!isOpen || activeTab !== 'card') { retryCardFocus.current = false; return; }
        if (!retryCardFocus.current || authorBooksStatus === 'loading' || authorBooksPartialRetry === 'checking'
            || (authorBooksStatus === 'ready' && cardStatus === 'loading')) return;
        retryCardFocus.current = false;
        if (document.activeElement !== cardIntroRef.current) return;
        const next = authorBooksStatus === 'error' || (cardStatus === 'ready' && authorBooksIncomplete) ? bookListRetryButton.current
            : cardStatus === 'error' ? cardRetryButton.current : cardDownloadButton.current;
        next?.focus();
    }, [activeTab, authorBooksIncomplete, authorBooksStatus, authorBooksPartialRetry, cardStatus, isOpen]);
    const preserveCardRetryFocus = (event: React.MouseEvent<HTMLButtonElement>) => {
        retryCardFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
        if (!retryCardFocus.current) return;
        const intro = cardIntroRef.current;
        intro?.focus({ preventScroll: true });
        requestAnimationFrame(() => {
            if (intro && document.activeElement === intro) intro.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
    };
    const retryAuthorBooks = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (authorBooksPartialRetry === 'checking') return;
        preserveCardRetryFocus(event);
        if (!authorBooksIncomplete) setCardStatus('loading');
        onRetryAuthorBooks?.();
    };

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const publicUrl = url || authorShareUrl(author.id);
    const publicCardBooks = useMemo(() => authorBooks.filter(book =>
        isPublicBook(book) && publicChapters(book).length > 0), [authorBooks]);
    const posterText = useMemo(() => getPosterText(author, publicCardBooks, authorBooksIncomplete), [author, publicCardBooks, authorBooksIncomplete]);
    useEffect(() => {
        if (isOpen) { setCopied(false); setCopyError(''); setCopying(false); }
        return () => { copyAttempt.current += 1; copyingRef.current = false; };
    }, [isOpen, publicUrl]);
    useEffect(() => {
        if (isOpen) { setNativeShareError(false); setNativeSharePending(false); }
        return () => { nativeShareAttempt.current += 1; nativeShareInFlight.current = false; };
    }, [isOpen, publicUrl]);

    const shareTitle = `${author.name} on WordWeft`;
    const shareText = publicCardBooks.length > 0
        ? `Discover ${author.name}'s stories on WordWeft!`
        : `View ${author.name}'s profile on WordWeft.`;

    useEffect(() => {
        const canvas = canvasRef.current;
        setCardStatus('loading');
        setCardDownloadMessage(null);
        if (!isOpen || activeTab !== 'card' || !canvas || authorBooksStatus !== 'ready') return;
        let active = true;
        const draftCanvas = document.createElement('canvas');
        drawAuthorPoster(draftCanvas, author, posterText).then(() => {
            if (!active) return;
            canvas.width = draftCanvas.width;
            canvas.height = draftCanvas.height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Card preview unavailable');
            context.drawImage(draftCanvas, 0, 0);
            setCardStatus('ready');
        }).catch(() => { if (active) setCardStatus('error'); });
        return () => { active = false; };
    }, [isOpen, activeTab, author, posterText, cardAttempt, authorBooksStatus]);

    const dialogRef = useDialog(isOpen, onClose);
    const backdropPress = useRef(false);
    const tabId = useId();
    const shareTabButtons = useRef<Record<'quick' | 'card', HTMLButtonElement | null>>({ quick: null, card: null });
    const handleShareTabKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const verticalArrow = stackShareTabs && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
        if (!verticalArrow && !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'quick' : event.key === 'End' ? 'card' : activeTab === 'card' ? 'quick' : 'card';
        setActiveTab(next);
        shareTabButtons.current[next]?.focus();
    };

    useLayoutEffect(() => {
        const panel = sharePanelRef.current;
        const button = cardDownloadButton.current;
        const notice = cardDownloadNotice.current;
        if (!isOpen || activeTab !== 'card' || !cardDownloadMessage || !panel || !button || !notice) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const buttonTop = button.getBoundingClientRect().top;
        const noticeEnd = notice.getBoundingClientRect().bottom;
        const shift = buttonTop < top + 4 || noticeEnd - buttonTop > panel.clientHeight - 8
            ? buttonTop - top - 4
            : Math.max(0, noticeEnd - (top + panel.clientHeight) + 4);
        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [activeTab, cardDownloadMessage, isOpen]);

    if (!isOpen) return null;

    const handleCopyLink = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (copyingRef.current) return;
        copyingRef.current = true;
        setCopying(true);
        const trigger = event.currentTarget;
        const attempt = ++copyAttempt.current;
        setCopyError('');
        try {
            await navigator.clipboard.writeText(publicUrl);
            if (attempt === copyAttempt.current) setCopied(true);
        } catch {
            if (attempt !== copyAttempt.current) return;
            setCopied(false);
            const publicLinkField = publicLinkInput.current;
            const focused = document.activeElement;
            if (trigger.isConnected && publicLinkField instanceof HTMLInputElement && publicLinkField.value === publicUrl
                && (focused === trigger || focused === publicLinkField || focused === document.body)) {
                publicLinkField.focus({ preventScroll: true });
                publicLinkField.select();
                publicLinkField.scrollIntoView({ block: 'center', behavior: 'instant' });
                if (publicLinkField.selectionStart === 0 && publicLinkField.selectionEnd === publicUrl.length) {
                    setCopyError('selected');
                    return;
                }
            }
            setCopyError('manual');
        }
        finally {
            if (attempt === copyAttempt.current) { copyingRef.current = false; setCopying(false); }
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
            const namePart = Array.from(author.name.normalize('NFKC')
                .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]+/gu, ' ').trim().toLocaleLowerCase().replace(/\s+/gu, '-'))
                .slice(0, 64).join('').replace(/^[.\-]+|[.\-]+$/g, '');
            link.download = `wordweft-author-${namePart || 'profile'}.png`;
            const png = canvasRef.current.toDataURL('image/png');
            if (!png.startsWith('data:image/png;base64,') || png.length <= 'data:image/png;base64,'.length) throw new Error('No card image was exported');
            link.href = png;
            link.click();
            setCardDownloadMessage('requested');
        } catch {
            setCardDownloadMessage('error');
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-300"
            onPointerDown={event => { backdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
            onPointerUp={event => {
                if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
                    backdropPress.current = false;
                }
            }}
            onPointerCancel={() => { backdropPress.current = false; }}
            onClick={event => {
                const dismiss = backdropPress.current && event.target === event.currentTarget;
                backdropPress.current = false;
                if (dismiss) onClose();
            }}>
            <div className="ww-author-share-dialog bg-white/95 dark:bg-dark-surface/95 backdrop-blur-xl border border-white/20 dark:border-white/10 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col transform transition-all" ref={dialogRef} id={dialogId} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Share ${author.name}'s portfolio`} onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="ww-author-share-heading flex items-center justify-between gap-2 border-b border-gray-200/50 p-6 pb-4 dark:border-dark-border/50 max-[480px]:px-[12px] max-[480px]:py-[12px]">
                    <h3 className="flex min-w-0 items-center gap-2 font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich max-[480px]:gap-[8px]">
                        <ShareIcon className="w-5 h-5 shrink-0 text-accent max-[480px]:size-[20px]" />
                        Share Profile
                    </h3>
                    <button onClick={onClose} aria-label="Close share dialog" className="inline-flex size-11 shrink-0 max-[480px]:size-[44px] items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors text-gray-500 dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">
                        <XMarkIcon className="w-6 h-6 max-[480px]:size-[24px]" />
                    </button>
                </div>

                {/* Tabs */}
                <div className="ww-author-share-tabs flex px-6 pt-2 border-b border-gray-200/50 dark:border-dark-border/50 max-[480px]:gap-[8px] max-[480px]:px-[12px]" role="tablist" aria-label="Profile sharing" aria-orientation={stackShareTabs ? "vertical" : undefined} onKeyDown={handleShareTabKey}>
                    <button ref={element => { shareTabButtons.current.quick = element; }} id={`${tabId}-quick`} type="button" role="tab" aria-selected={activeTab === 'quick'} aria-controls={`${tabId}-panel`} tabIndex={activeTab === 'quick' ? 0 : -1} onClick={() => setActiveTab('quick')} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex-1 pb-3 text-sm font-semibold transition-colors border-b-2 ${activeTab === 'quick' ? 'border-accent text-accent dark:border-[var(--ww-brand)] dark:text-[var(--ww-brand)]' : 'border-transparent text-[var(--ww-copy)] hover:text-text-rich dark:hover:text-dark-text-rich'}`}>
                        Quick Share
                    </button>
                    <button ref={element => { shareTabButtons.current.card = element; }} id={`${tabId}-card`} type="button" role="tab" aria-selected={activeTab === 'card'} aria-controls={`${tabId}-panel`} tabIndex={activeTab === 'card' ? 0 : -1} onClick={() => setActiveTab('card')} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex-1 pb-3 text-sm font-semibold transition-colors border-b-2 ${activeTab === 'card' ? 'border-accent text-accent dark:border-[var(--ww-brand)] dark:text-[var(--ww-brand)]' : 'border-transparent text-[var(--ww-copy)] hover:text-text-rich dark:hover:text-dark-text-rich'}`}>
                        Portfolio Card
                    </button>
                </div>

                {/* Content */}
                <div ref={sharePanelRef} id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${activeTab}`} className="p-6 overflow-y-auto max-h-[70vh] custom-scrollbar max-[480px]:px-[12px]">
                    {/* ========== QUICK SHARE TAB ========== */}
                    {activeTab === 'quick' && (
                        <div className="animate-fade-in flex flex-col gap-6">
                            <div className="flex items-center gap-4 bg-gray-50 dark:bg-dark-surface-alt p-4 rounded-2xl max-[480px]:gap-[8px] max-[480px]:p-[12px]">
                                {typeof author.avatarUrl === "string" && author.avatarUrl.trim() && <span className="w-16 h-16 shrink-0 overflow-hidden rounded-full shadow-sm max-[480px]:size-[48px]" aria-hidden="true"><ResilientImage src={author.avatarUrl} alt="" fallbackLabel={author.name} className="w-full h-full object-cover" /></span>}
                                <div className="flex-1 min-w-0">
                                    <h4 dir="auto" className="font-sans font-bold leading-tight text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{author.name}</h4>
                                    <p className="text-sm text-text-body dark:text-dark-text-body mt-1">{publicCardBooks.length > 0 ? 'WordWeft Author' : 'WordWeft profile'}</p>
                                </div>
                            </div>

                            {typeof navigator !== 'undefined' && navigator.share && (
                                <button ref={deviceShareButton} type="button" onClick={handleNativeShare} aria-describedby={nativeShareError ? `${tabId}-native-share-error` : undefined} aria-disabled={nativeSharePending || undefined} aria-busy={nativeSharePending || undefined} className="w-full min-h-11 rounded-xl bg-accent px-4 py-3 font-semibold text-white transition-colors hover:bg-primary flex items-center justify-center gap-2 max-[180px]:flex-col max-[180px]:gap-1 max-[180px]:px-1 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                                    <ShareIcon className="w-5 h-5 shrink-0" aria-hidden="true" /> {nativeSharePending ? 'Opening share options…' : 'Share via…'}
                                </button>
                            )}

                            {nativeShareError && <p ref={deviceShareError} id={`${tabId}-native-share-error`} role="alert" className="[overflow-wrap:anywhere] rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-text-body dark:text-dark-text-body">Sharing didn’t open. You can copy the profile link below instead.</p>}

                            <div className="ww-share-channels grid grid-cols-5 gap-3 max-[480px]:gap-x-[8px] max-[480px]:[&>a>div]:size-[44px] max-[480px]:[&>button>div]:size-[44px] max-[480px]:[&>a>div>svg]:size-[22px] max-[480px]:[&>button>div>svg]:size-[22px]">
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
                                <label htmlFor={`${tabId}-public-link`} className="cursor-text text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-[var(--ww-muted)]">Profile Link</label>
                                <div className="flex gap-2">
                                    <input ref={publicLinkInput} id={`${tabId}-public-link`} aria-describedby={copyError ? `${tabId}-copy-error` : undefined} readOnly value={publicUrl} onFocus={event => event.currentTarget.select()} onSelect={event => {
                                        const field = event.currentTarget;
                                        const selected = field.selectionStart === 0 && field.selectionEnd === field.value.length;
                                        setCopyError(previous => previous ? selected ? 'selected' : 'manual' : previous);
                                    }} onBlur={() => setCopyError(previous => previous === 'selected' ? 'manual' : previous)} className="min-w-0 flex-1 bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-xl px-4 py-3 text-sm text-text-body dark:text-dark-text-body" />
                                    <button ref={copyLinkButton} onClick={handleCopyLink} aria-describedby={copyError ? `${tabId}-copy-error` : undefined} aria-busy={copying || undefined} aria-disabled={copying || undefined} aria-label={copying ? 'Copying author link' : copied ? 'Author link copied' : 'Copy author link'} className={`px-4 py-2 rounded-xl font-semibold flex items-center justify-center gap-2 transition-colors ${copied ? 'bg-success/10 text-success dark:bg-green-300/10 dark:text-green-300' : 'bg-accent text-white hover:bg-primary'}`}>
                                        {copied ? <CheckCircleIcon className="w-5 h-5" /> : <DocumentDuplicateIcon className="w-5 h-5" />}
                                    </button>
                                </div>
                                <span ref={copyLinkReceipt} className={copying ? "text-sm text-text-body dark:text-dark-text-body" : copied ? "text-sm font-semibold text-success dark:text-green-300" : "sr-only"} role="status">{copying ? 'Copying author link…' : copied ? 'Author link copied' : ''}</span>
                                {copyError && <p ref={copyLinkError} id={`${tabId}-copy-error`} role="alert" className="text-sm max-[180px]:text-xs text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">{copyError === 'selected' ? 'Link selected. Use your keyboard or copy menu to copy it.' : 'Your browser could not copy the link. Select the link to copy it manually.'}</p>}
                            </div>
                        </div>
                    )}

                    {/* ========== PORTFOLIO CARD TAB ========== */}
                    {activeTab === 'card' && (
                        <div className="animate-fade-in flex flex-col items-center">
                            <p ref={cardIntroRef} id={`${tabId}-portfolio-story-note`} tabIndex={-1} className="text-center text-sm text-text-body dark:text-dark-text-body mb-4">
                                {authorBooksStatus === 'ready' && authorBooksIncomplete
                                    ? 'Some stories couldn’t be loaded. The card uses only the public stories WordWeft could check.'
                                    : authorBooksStatus === 'ready' && publicCardBooks.length === 0
                                    ? 'Download a profile card. There are no stories readers can open without signing in to include yet.'
                                    : 'Download a portfolio card featuring stories readers can find without signing in.'}
                            </p>

                            {authorBooksStatus === 'ready' && authorBooksIncomplete && <p id={`${tabId}-portfolio-partial-status`} role="status" className="mb-2 text-center text-sm">
                                {authorBooksPartialRetry === 'checking' ? 'Checking for missing stories…'
                                    : authorBooksPartialRetry === 'failed' ? 'Couldn’t load the missing stories. The card still shows the stories WordWeft checked.'
                                    : authorBooksPartialRetry === 'incomplete' ? 'Some stories are still unavailable. You can still use the card.' : ''}
                            </p>}
                            {authorBooksStatus === 'ready' && authorBooksIncomplete && onRetryAuthorBooks &&
                                <button type="button" ref={bookListRetryButton}
                                    aria-describedby={`${tabId}-portfolio-story-note ${tabId}-portfolio-partial-status`}
                                    aria-disabled={authorBooksPartialRetry === 'checking' || undefined} aria-busy={authorBooksPartialRetry === 'checking' || undefined}
                                    className="min-h-11 mb-3 rounded font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 aria-disabled:cursor-wait"
                                    onClick={retryAuthorBooks}>{authorBooksPartialRetry === 'checking' ? 'Checking stories…' : 'Retry stories'}</button>}
                            {authorBooksStatus === 'loading' && <p role="status" className="mb-3 text-sm">Waiting for published stories before building the card…</p>}
                            {authorBooksStatus === 'error' && <div className="mb-3 w-full text-sm">
                                <p role="alert" id={`${tabId}-portfolio-stories-error`}>Published stories couldn’t be loaded. You can still share the profile link.</p>
                                <div className="flex flex-wrap gap-x-4">
                                    {onRetryAuthorBooks && <button type="button" ref={bookListRetryButton} aria-describedby={`${tabId}-portfolio-stories-error`} className="min-h-11 rounded font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={retryAuthorBooks}>Retry stories</button>}
                                    <button type="button" className="min-h-11 rounded font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                        setActiveTab('quick');
                                        if (event.detail === 0) shareTabButtons.current.quick?.focus();
                                    }}>Go to Quick Share</button>
                                </div>
                            </div>}
                            {authorBooksStatus === 'ready' && cardStatus === 'error' && <p role="alert" className="mb-3 text-sm">The card image couldn’t load. You can still read it as text. <button ref={cardRetryButton} type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded px-2 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                preserveCardRetryFocus(event);
                                setCardAttempt(value => value + 1);
                            }}>Try again</button></p>}
                            {/* Canvas Preview */}
                            {authorBooksStatus === 'ready' && <><div hidden={cardStatus === 'error'} className="w-full relative rounded-2xl overflow-hidden shadow-lg border border-gray-200 dark:border-dark-border aspect-[4/5] bg-gray-900">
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

                            {cardStatus !== 'error' && <button
                                ref={cardDownloadButton}
                                onClick={handleDownloadCanvas}
                                aria-describedby={cardDownloadMessage ? `${tabId}-portfolio-download-result` : undefined}
                                disabled={cardStatus !== 'ready'}
                                className="mt-6 w-full min-h-11 rounded-xl bg-accent px-4 py-3 font-semibold max-[180px]:px-0 max-[180px]:text-[10px] [overflow-wrap:anywhere] text-white transition-colors hover:bg-primary disabled:opacity-50 flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                {cardStatus === 'loading' ? 'Preparing card…' : cardDownloadMessage === 'error' ? 'Retry card download' : 'Download Card'}
                            </button>}
                            {cardDownloadMessage === 'requested' && <p ref={cardDownloadNotice} id={`${tabId}-portfolio-download-result`} className="mt-3 text-sm text-text-body dark:text-dark-text-body" role="status">Download requested. Check your browser’s downloads.</p>}
                            {cardDownloadMessage === 'error' && <p ref={cardDownloadNotice} id={`${tabId}-portfolio-download-result`} className="mt-3 text-sm text-danger dark:text-red-300" role="alert">The card could not be downloaded. You can try again.</p>}
                            <details className="mt-3 w-full rounded-lg border border-border px-3 max-[480px]:px-[10px] max-[180px]:!px-[3px] text-sm text-text-body dark:border-dark-border dark:text-dark-text-body" onKeyDown={event => {
                                if (event.defaultPrevented || event.key !== 'Escape' || !event.currentTarget.open || event.nativeEvent.isComposing
                                    || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                event.preventDefault();
                                event.stopPropagation();
                                event.currentTarget.open = false;
                                const summary = event.currentTarget.querySelector('summary');
                                if (!summary) return;
                                summary.focus({ preventScroll: true });
                                const frame = sharePanelRef.current?.getBoundingClientRect();
                                const bounds = summary.getBoundingClientRect();
                                if (frame && (bounds.top < frame.top || bounds.bottom > frame.bottom)) {
                                    summary.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                                }
                            }}>
                                <summary tabIndex={0} className="min-h-11 cursor-pointer py-3 font-semibold [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2" onClick={event => {
                                    const summary = event.currentTarget;
                                    requestAnimationFrame(() => {
                                        const details = summary.closest('details');
                                        const introduction = details?.querySelector(':scope > div > p');
                                        const panel = sharePanelRef.current;
                                        if (!details?.open || !introduction || !panel || !summary.isConnected) return;
                                        const frame = panel.getBoundingClientRect();
                                        const intro = introduction.getBoundingClientRect();
                                        const summaryTop = summary.getBoundingClientRect().top;
                                        const start = frame.top + panel.clientTop;
                                        const end = start + panel.clientHeight;
                                        if (intro.bottom > end) {
                                            const shift = Math.min(intro.bottom - end + 6, Math.max(0, summaryTop - start - 6));
                                            if (shift > 0) panel.scrollBy({ top: shift, behavior: 'instant' });
                                        }
                                    });
                                }}>Read card as text</summary>
                                <div className="space-y-2 pb-3 [overflow-wrap:anywhere]">
                                    <p className="font-semibold"><bdi>{author.name}</bdi></p>
                                    {posterText.biography && <p dir="auto" className="whitespace-pre-line">{posterText.biography}</p>}
                                    <dl>
                                        {posterText.stats.map(({ label, value }) => <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-1" key={label}>
                                            <dt>{label}</dt><dd>{value}</dd>
                                        </div>)}
                                    </dl>
                                </div>
                            </details></>}
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};
