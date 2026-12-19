import { manuscriptPlainText } from '../utils/manuscriptText';
import { useDialog } from '../hooks/useDialog';
import { createPortal } from 'react-dom';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ResilientImage } from './ResilientImage';
import type { Book } from '../types';
import { ShareIcon, LinkIcon, DocumentDuplicateIcon, XMarkIcon, CheckCircleIcon, TwitterIcon, InstagramIcon } from './icons/Icons';
import { useTheme } from '../contexts/ThemeContext';
import { storyShareUrl } from '../utils/shareLinks';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { chapterPath, publicBookTitle } from '../seo/metadata.mjs';
import { revealDisclosureOpening } from '../utils/revealReaderBlock';

const revealShareMessage = revealDisclosureOpening('.ww-share-content');

interface ShareModalProps {
    dialogId?: string;
    isOpen: boolean;
    onClose: () => void;
    book: Book & { chapterRosterIncomplete?: boolean };
    chapter?: Book['chapters'][0];
    url?: string;
    initialTab?: 'quick' | 'story' | 'quote';
    quoteText?: string;
    /** If true, only show the Quick Share tab (for author pages, etc.) */
    quickShareOnly?: boolean;
    /** Override default share text */
    shareTextOverride?: string;
}

// --- SVG Icons for Social Platforms ---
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

// --- Poster Theme Definitions ---
type PosterTheme = 'midnight' | 'ember' | 'frost' | 'blossom' | 'monochrome';

interface ThemeDef {
    label: string;
    bg: [string, string, string];
    accent: string;
    text: string;
    subtext: string;
    card: string;
    cardBorder: string;
    badgeBg: string;
    badgeText: string;
    previewBg: string;
}

const POSTER_THEMES: Record<PosterTheme, ThemeDef> = {
    midnight: {
        label: 'Obsidian',
        bg: ['#111317', '#1a1e26', '#0e1014'],
        accent: '#e2b16a',
        text: '#fdfdfd',
        subtext: '#a2a8b5',
        card: 'rgba(255,255,255,0.06)',
        cardBorder: 'rgba(255,255,255,0.14)',
        badgeBg: 'rgba(226,177,106,0.18)',
        badgeText: '#f5d6a7',
        previewBg: '#111317',
    },
    ember: {
        label: 'Espresso',
        bg: ['#181310', '#28201b', '#130e0b'],
        accent: '#e59a42',
        text: '#fcf8f2',
        subtext: '#c4b3a3',
        card: 'rgba(229,154,66,0.08)',
        cardBorder: 'rgba(229,154,66,0.22)',
        badgeBg: 'rgba(229,154,66,0.20)',
        badgeText: '#fcd9a8',
        previewBg: '#181310',
    },
    frost: {
        label: 'Linen',
        bg: ['#f7f4ed', '#eee8dc', '#e2dacb'],
        accent: '#991b1b',
        text: '#1c1917',
        subtext: '#57534e',
        card: 'rgba(0,0,0,0.04)',
        cardBorder: 'rgba(0,0,0,0.10)',
        badgeBg: 'rgba(153,27,27,0.10)',
        badgeText: '#991b1b',
        previewBg: '#f7f4ed',
    },
    blossom: {
        label: 'Rosewood',
        bg: ['#181014', '#291722', '#140b10'],
        accent: '#e8a5b8',
        text: '#fffbfa',
        subtext: '#beaab5',
        card: 'rgba(232,165,184,0.08)',
        cardBorder: 'rgba(232,165,184,0.22)',
        badgeBg: 'rgba(232,165,184,0.20)',
        badgeText: '#f7ced9',
        previewBg: '#181014',
    },
    monochrome: {
        label: 'Gallery',
        bg: ['#0f0f10', '#1c1c1e', '#0b0b0c'],
        accent: '#f3f4f6',
        text: '#ffffff',
        subtext: '#9ca3af',
        card: 'rgba(255,255,255,0.05)',
        cardBorder: 'rgba(255,255,255,0.15)',
        badgeBg: 'rgba(255,255,255,0.14)',
        badgeText: '#f3f4f6',
        previewBg: '#0f0f10',
    },
};

const THEME_KEYS: PosterTheme[] = ['midnight', 'ember', 'frost', 'blossom', 'monochrome'];

// --- Canvas Drawing Utilities ---

/** Draw a rounded rectangle path on the canvas context */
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

const canvasTextSegmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;

function canvasCharacters(text: string): string[] {
    return canvasTextSegmenter
        ? Array.from(canvasTextSegmenter.segment(text), ({ segment }) => segment)
        : Array.from(text);
}

/** Wrap text to fit within a max width, returns array of lines */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const lines: string[] = [];
    let currentLine = '';
    
    const chars = canvasCharacters(text.replace(/\r\n?/g, '\n'));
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

/** Load an image with CORS, returns null on failure */
function loadImage(src: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

/** Genre-based fallback gradient colors when cover image CORS fails */
function getGenreFallbackColors(genres: string[]): [string, string] {
    const genre = (genres[0] || '').toLowerCase();
    if (genre.includes('romance') || genre.includes('love')) return ['#be185d', '#9d174d'];
    if (genre.includes('fantasy') || genre.includes('magic')) return ['#7c3aed', '#5b21b6'];
    if (genre.includes('sci-fi') || genre.includes('science')) return ['#0891b2', '#0e7490'];
    if (genre.includes('horror') || genre.includes('thriller')) return ['#991b1b', '#7f1d1d'];
    if (genre.includes('mystery') || genre.includes('detective')) return ['#4338ca', '#3730a3'];
    if (genre.includes('adventure') || genre.includes('action')) return ['#b45309', '#92400e'];
    if (genre.includes('comedy') || genre.includes('humor')) return ['#ca8a04', '#a16207'];
    return ['#475569', '#334155'];
}

// --- Main Drawing Functions ---

async function drawStoryPoster(
    canvas: HTMLCanvasElement,
    book: Book,
    chapter: Book['chapters'][0] | undefined,
    themeName: PosterTheme
) {
    // ── Fixed 9:16 Story dimensions (Instagram / TikTok standard) ──
    const W = 1080;
    const H = 1920;

    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const t = POSTER_THEMES[themeName];

    // ── 1. Sophisticated organic editorial background (no synthetic AI glows) ──
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, t.bg[0]);
    bgGrad.addColorStop(0.5, t.bg[1]);
    bgGrad.addColorStop(1, t.bg[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle overhead ambient light falloff (natural publication lighting)
    const ambientLight = ctx.createRadialGradient(W / 2, 120, 60, W / 2, 220, W * 0.95);
    if (themeName === 'frost') {
        ambientLight.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
        ambientLight.addColorStop(1, 'rgba(0, 0, 0, 0.04)');
    } else {
        ambientLight.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
        ambientLight.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    }
    ctx.fillStyle = ambientLight;
    ctx.fillRect(0, 0, W, H);

    // Editorial inset framing hairline border (authentic gallery/book jacket finish)
    ctx.save();
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1.5;
    roundRect(ctx, 44, 44, W - 88, H - 88, 28);
    ctx.stroke();
    ctx.restore();

    // ── 2. Top publication badge ──
    const topTag = chapter ? 'CURRENTLY READING' : 'FEATURED STORY';
    ctx.font = '700 22px "Inter", sans-serif';
    const tagTextW = ctx.measureText(topTag).width;
    const tagPadX = 28;
    const tagH = 44;
    const tagW = tagTextW + tagPadX * 2;
    const tagX = Math.round((W - tagW) / 2);
    const tagY = 100;

    roundRect(ctx, tagX, tagY, tagW, tagH, tagH / 2);
    ctx.fillStyle = t.card;
    ctx.fill();
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = t.badgeText || t.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topTag, W / 2, tagY + tagH / 2);

    // ── 3. Uncropped 3D Floating Book (Hero) ──
    // Rebalanced height to 650px (was 820px) to unlock ~250px vertical room for large readable text
    const coverImg = await loadImage(book.coverUrl);
    const maxBookH = 650;
    const maxBookW = 460;
    let bookH = maxBookH;
    let bookW = 433; // standard 2:3 ratio fallback

    if (coverImg && coverImg.naturalWidth && coverImg.naturalHeight) {
        const naturalAspect = coverImg.naturalWidth / coverImg.naturalHeight;
        // Clamp aspect ratio between 0.58 and 0.82 to retain realistic book proportions
        const clampedAspect = Math.min(Math.max(naturalAspect, 0.58), 0.82);
        bookW = Math.round(bookH * clampedAspect);
        if (bookW > maxBookW) {
            bookW = maxBookW;
            bookH = Math.round(bookW / clampedAspect);
        }
    }

    const bookX = Math.round((W - bookW) / 2);
    const bookY = 175;

    // Realistic natural drop shadow behind book
    ctx.save();
    ctx.shadowColor = themeName === 'frost' ? 'rgba(30, 20, 10, 0.25)' : 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 48;
    ctx.shadowOffsetY = 24;
    ctx.shadowOffsetX = 0;
    roundRect(ctx, bookX, bookY, bookW, bookH, 16);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.restore();

    // Draw cover artwork
    ctx.save();
    roundRect(ctx, bookX, bookY, bookW, bookH, 16);
    ctx.clip();

    if (coverImg) {
        ctx.drawImage(coverImg, bookX, bookY, bookW, bookH);
    } else {
        const [fc1, fc2] = getGenreFallbackColors(book.genres);
        const fgrad = ctx.createLinearGradient(bookX, bookY, bookX + bookW, bookY + bookH);
        fgrad.addColorStop(0, fc1);
        fgrad.addColorStop(1, fc2);
        ctx.fillStyle = fgrad;
        ctx.fillRect(bookX, bookY, bookW, bookH);

        // Fallback title on cover
        ctx.font = 'bold 44px "Newsreader", "Literata", Georgia, serif';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const fallbackLines = wrapText(ctx, book.title, bookW - 60);
        fallbackLines.slice(0, 3).forEach((line, idx) => {
            ctx.fillText(line, bookX + bookW / 2, bookY + bookH * 0.42 + idx * 54);
        });
    }

    // Book spine crease effect on left edge
    const spineW = 28;
    const spineGrad = ctx.createLinearGradient(bookX, 0, bookX + spineW, 0);
    spineGrad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
    spineGrad.addColorStop(0.35, 'rgba(255, 255, 255, 0.12)');
    spineGrad.addColorStop(0.7, 'rgba(0, 0, 0, 0.22)');
    spineGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = spineGrad;
    ctx.fillRect(bookX, bookY, spineW, bookH);

    // Subtle lighting sheen across the cover
    const sheenGrad = ctx.createLinearGradient(bookX, bookY, bookX + bookW, bookY + bookH);
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    sheenGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    sheenGrad.addColorStop(1, 'rgba(0, 0, 0, 0.15)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(bookX, bookY, bookW, bookH);

    ctx.restore();

    // Crisp book edge border
    roundRect(ctx, bookX, bookY, bookW, bookH, 16);
    ctx.strokeStyle = themeName === 'frost' ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // ── 4. Story information section (below book) — High Legibility ──
    let currentY = bookY + bookH + 48;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    // Title (Large, prominent editorial serif)
    const displayTitle = chapter ? chapter.title : book.title;
    let titleFontSize = 68;
    ctx.font = `bold ${titleFontSize}px "Newsreader", "Literata", Georgia, serif`;
    let titleLines = wrapText(ctx, displayTitle, W - 140);
    if (titleLines.length > 2) {
        titleFontSize = 58;
        ctx.font = `bold ${titleFontSize}px "Newsreader", "Literata", Georgia, serif`;
        titleLines = wrapText(ctx, displayTitle, W - 140);
    }
    titleLines = titleLines.slice(0, 2);

    ctx.fillStyle = t.text;
    const titleLineH = titleFontSize * 1.20;
    titleLines.forEach((line) => {
        ctx.fillText(line, W / 2, currentY);
        currentY += titleLineH;
    });
    currentY += 6;

    // Chapter or Book context
    if (chapter) {
        ctx.font = '500 32px "Inter", sans-serif';
        ctx.fillStyle = t.subtext;
        ctx.fillText(`from "${book.title}"`, W / 2, currentY);
        currentY += 44;
    }

    // Author (Crisp and legible)
    ctx.font = '600 36px "Inter", sans-serif';
    ctx.fillStyle = t.subtext;
    ctx.fillText(`by ${book.author?.name || 'Unknown Author'}`, W / 2, currentY);
    currentY += 50;

    // Rating stars (vector geometry - large and distinct)
    if (book.rating > 0) {
        const starCount = 5;
        const starSize = 34;
        const starSpacing = 46;
        const filledStars = Math.round(book.rating);
        const totalStarsWidth = starCount * starSpacing;
        const starsStartX = (W - totalStarsWidth) / 2;
        const starCenterY = currentY + starSize / 2;

        for (let s = 0; s < starCount; s++) {
            const sx = starsStartX + s * starSpacing + starSize / 2;
            const rOuter = starSize / 2;
            const rInner = rOuter * 0.42;
            ctx.beginPath();
            for (let pt = 0; pt < 10; pt++) {
                const angle = (pt * Math.PI) / 5 - Math.PI / 2;
                const r = pt % 2 === 0 ? rOuter : rInner;
                const px = sx + r * Math.cos(angle);
                const py = starCenterY + r * Math.sin(angle);
                if (pt === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.fillStyle = s < filledStars ? (themeName === 'frost' ? '#d97706' : t.accent) : (t.accent + '25');
            ctx.fill();
        }

        ctx.font = '700 32px "Inter", sans-serif';
        ctx.fillStyle = t.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(book.rating.toFixed(1), starsStartX + totalStarsWidth + 12, starCenterY);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        currentY += 52;
    }

    // Genre pills (clean minimal chips with readable 24px typography)
    const genres = (book.genres || []).slice(0, 3);
    if (genres.length > 0) {
        ctx.font = '600 24px "Inter", sans-serif';
        const pillH = 48;
        const pillGap = 14;
        const pillPadX = 26;

        const pillWidths = genres.map(g => ctx.measureText(g).width + pillPadX * 2);
        const totalPillsWidth = pillWidths.reduce((sum, w) => sum + w, 0) + (genres.length - 1) * pillGap;
        let pillX = Math.round((W - totalPillsWidth) / 2);

        genres.forEach((genre, idx) => {
            const pW = pillWidths[idx];
            roundRect(ctx, pillX, currentY, pW, pillH, pillH / 2);
            ctx.fillStyle = t.card;
            ctx.fill();
            ctx.strokeStyle = t.cardBorder;
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.fillStyle = t.accent;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(genre, pillX + pW / 2, currentY + pillH / 2);

            pillX += pW + pillGap;
        });

        currentY += pillH + 30;
    }

    // Summary excerpt (if space permits, rendered with elegant 32px book serif)
    if (!chapter && book.summary && currentY < 1720) {
        ctx.font = 'italic 32px "Newsreader", "Literata", Georgia, serif';
        ctx.fillStyle = themeName === 'frost' ? '#44403c' : (t.text + 'd9');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const summaryLines = wrapText(ctx, book.summary, W - 200);
        const linesToDraw = summaryLines.slice(0, 2);
        linesToDraw.forEach((line, idx) => {
            const lineText = idx === 0 && linesToDraw.length === 1 ? `"${line}"` : (idx === 0 ? `"${line}` : (idx === linesToDraw.length - 1 ? `${line}"` : line));
            ctx.fillText(lineText, W / 2, currentY + idx * 46);
        });
    }

    // ── 5. Clean footer branding ──
    const footerY = 1800;

    // Subtle divider
    ctx.beginPath();
    ctx.moveTo(80, footerY);
    ctx.lineTo(W - 80, footerY);
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Brand name
    ctx.font = '700 30px "Inter", sans-serif';
    ctx.fillStyle = t.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('WORDWEFT', 80, footerY + 44);

    // Domain
    ctx.font = '500 24px "Inter", sans-serif';
    ctx.fillStyle = t.subtext;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('wordweftstudio.com', W - 80, footerY + 44);
}

const quoteCredit = (value: unknown) => typeof value === 'string'
    ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : '';

const quoteCardCreditDetails = (book: Book, chapter?: Book['chapters'][0]) => ({
    story: quoteCredit(publicBookTitle(book)) || 'Untitled story',
    chapter: chapter ? quoteCredit(chapter.title) || 'Untitled chapter' : null,
    author: quoteCredit(book.author?.name) || 'Unknown Author',
});

async function drawQuoteCard(
    canvas: HTMLCanvasElement,
    quoteText: string,
    book: Book,
    chapter: Book['chapters'][0] | undefined,
    themeName: PosterTheme
) {
    const W = 1080, H = 1080;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const t = POSTER_THEMES[themeName];

    // --- Background ---
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, t.bg[0]);
    bgGrad.addColorStop(0.5, t.bg[1]);
    bgGrad.addColorStop(1, t.bg[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Natural light falloff (no neon glow)
    const ambientLight = ctx.createRadialGradient(W / 2, 100, 50, W / 2, 200, W * 0.9);
    if (themeName === 'frost') {
        ambientLight.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
        ambientLight.addColorStop(1, 'rgba(0, 0, 0, 0.04)');
    } else {
        ambientLight.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
        ambientLight.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    }
    ctx.fillStyle = ambientLight;
    ctx.fillRect(0, 0, W, H);

    // Editorial inset border
    ctx.save();
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1.5;
    roundRect(ctx, 36, 36, W - 72, H - 72, 24);
    ctx.stroke();
    ctx.restore();

    // --- Large opening quote mark ---
    ctx.font = '220px "Newsreader", "Literata", Georgia, serif';
    ctx.fillStyle = t.accent + '2e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('\u201C', W / 2, 65);

    // --- Quote text ---
    const textDirection = (text: string): 'rtl' | 'ltr' => {
        const firstLetter = text.match(/\p{Letter}/u)?.[0] ?? '';
        return /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u.test(firstLetter) ? 'rtl' : 'ltr';
    };
    const quoteDirection = textDirection(quoteText);
    ctx.save();
    ctx.direction = quoteDirection;
    const maxQuoteLines = 7;
    const quoteWidth = W - 200;
    let quoteFontSize = 46;
    const setQuoteFont = () => { ctx.font = `italic ${quoteFontSize}px "Newsreader", "Literata", Georgia, serif`; };
    setQuoteFont();
    let quoteLines = wrapText(ctx, quoteText, quoteWidth);
    while (quoteLines.length > maxQuoteLines && quoteFontSize > 36) {
        quoteFontSize -= 2;
        setQuoteFont();
        quoteLines = wrapText(ctx, quoteText, quoteWidth);
    }
    const truncated = quoteLines.length > maxQuoteLines;
    const displayedQuote = quoteLines.slice(0, maxQuoteLines);
    if (truncated) {
        const ending = canvasCharacters(displayedQuote[maxQuoteLines - 1].trimEnd());
        while (ending.length && ctx.measureText(ending.join('') + '…').width > quoteWidth) ending.pop();
        displayedQuote[maxQuoteLines - 1] = ending.join('').trimEnd() + '…';
    }
    const lineHeight = Math.round(quoteFontSize * 62 / 46);
    const totalQuoteHeight = displayedQuote.length * lineHeight;
    ctx.restore();

    // Measure wrapped credits before positioning the quote, leaving the footer clear.
    const creditWidth = W - 160;
    const measureCredit = (text: string, weight: number, initialSize: number, spacing: number, color: string) => {
        let size = initialSize;
        const font = () => `${weight} ${size}px "Inter", sans-serif`;
        const direction = textDirection(text);
        ctx.save();
        ctx.direction = direction;
        ctx.font = font();
        let lines = wrapText(ctx, text, creditWidth);
        while (lines.length > 2 && size > 22) {
            size -= 2;
            ctx.font = font();
            lines = wrapText(ctx, text, creditWidth);
        }
        const visible = lines.slice(0, 2);
        if (lines.length > 2) {
            const tail = canvasCharacters(visible[1].trimEnd());
            while (tail.length && ctx.measureText(tail.join('') + '…').width > creditWidth) tail.pop();
            visible[1] = tail.join('').trimEnd() + '…';
        }
        ctx.restore();
        return { lines: visible, font: font(), spacing, color, direction };
    };
    const source = quoteCardCreditDetails(book, chapter);
    const credits = source.chapter ? [
        measureCredit(source.chapter, 600, 32, 42, t.subtext),
        measureCredit(`from "${source.story}"`, 500, 28, 38, t.subtext),
    ] : [
        measureCredit(source.story, 600, 34, 42, t.text),
    ];
    credits.push(measureCredit(`by ${source.author}`, 500, 28, 35, t.subtext));

    const footerTop = H - 84;
    const dividerGap = 44;
    const creditGap = 36;
    const creditsHeight = credits.reduce((height, credit) => height + credit.lines.length * credit.spacing, 0);
    const preferredQuoteY = Math.max(240, (H / 2) - (totalQuoteHeight / 2) - 30);
    const lastSafeQuoteY = footerTop - 16 - creditsHeight - creditGap - dividerGap - totalQuoteHeight;
    const quoteStartY = Math.min(preferredQuoteY, lastSafeQuoteY);

    ctx.save();
    ctx.direction = quoteDirection;
    setQuoteFont();
    ctx.fillStyle = t.text;
    displayedQuote.forEach((line, i) => {
        ctx.fillText(line, W / 2, quoteStartY + i * lineHeight);
    });
    ctx.restore();

    // --- Divider line ---
    const divY = quoteStartY + totalQuoteHeight + dividerGap;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 60, divY);
    ctx.lineTo(W / 2 + 60, divY);
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    let infoY = divY + creditGap;
    ctx.save();
    for (const credit of credits) {
        ctx.direction = credit.direction;
        ctx.font = credit.font;
        ctx.fillStyle = credit.color;
        for (const line of credit.lines) {
            ctx.fillText(line, W / 2, infoY);
            infoY += credit.spacing;
        }
    }

    ctx.restore();

    // --- Footer branding ---
    const brandText = 'WORDWEFT';
    ctx.font = 'bold 22px "Inter", sans-serif';
    const bm = ctx.measureText(brandText);
    const pW = bm.width + 52, pH = 42, pX = (W - pW) / 2, pY = footerTop;
    roundRect(ctx, pX, pY, pW, pH, pH / 2);
    ctx.fillStyle = t.card;
    ctx.fill();
    ctx.strokeStyle = t.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = t.text;
    ctx.textBaseline = 'middle';
    ctx.fillText(brandText, W / 2, pY + pH / 2);
    return truncated;
}


// ============================
// ShareModal Component
// ============================

export const ShareModal: React.FC<ShareModalProps> = ({
    dialogId, isOpen, onClose, book, chapter, url,
    initialTab = 'quick', quoteText, quickShareOnly = false, shareTextOverride,
}) => {
    const { theme } = useTheme();
    const shareBackdropPress = useRef(false);
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState('');
    const copyAttempt = useRef(0);
    const copyPendingRef = useRef(false);
    const [copyPending, setCopyPending] = useState(false);
    const pageLinkInput = useRef<HTMLInputElement>(null);
    const pageLinkWarning = useRef<HTMLParagraphElement>(null);
    const [nativeShareError, setNativeShareError] = useState('');
    const nativeShareFeedback = useRef<HTMLParagraphElement>(null);
    const nativeShareOrigin = useRef<{ trigger: HTMLButtonElement; focused: Element | null; keyboard: boolean } | null>(null);
    const [nativeSharePending, setNativeSharePending] = useState(false);
    const nativeShareActive = useRef(false);
    const nativeShareAttempt = useRef(0);
    const [activeTab, setActiveTab] = useState<'quick' | 'story' | 'quote'>(initialTab);
    const [posterTheme, setPosterTheme] = useState<PosterTheme>('midnight');
    const [isGenerating, setIsGenerating] = useState(false);
    const [imageExportError, setImageExportError] = useState('');
    const [imageExportNotice, setImageExportNotice] = useState('');
    const [quoteCardTruncated, setQuoteCardTruncated] = useState(false);
    const [quotePreview, setQuotePreview] = useState<'loading' | 'ready' | 'error'>('loading');
    const [quotePreviewAttempt, retryQuotePreview] = useState(0);
    const quoteRetryTarget = React.useRef<HTMLButtonElement>(null);
    const quoteRetrySource = React.useRef<HTMLButtonElement>(null);
    const quoteRetryKeyboard = React.useRef(false);
    const imageExportAttempt = useRef(0);
    const imageExportFeedback = useRef<HTMLParagraphElement>(null);
    const imageExportOrigin = useRef<{ trigger: HTMLButtonElement; focused: Element | null; keyboard: boolean } | null>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const quoteCanvasRef = useRef<HTMLCanvasElement>(null);
    const shareLinkId = React.useId();
    const shareTabsId = React.useId();
    const shareTabListRef = useRef<HTMLDivElement>(null);
    const sharePanelRef = useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        // The formats share a scroll container, not a reading position.
        if (isOpen && sharePanelRef.current) sharePanelRef.current.scrollTop = 0;
    }, [activeTab, isOpen]);
    React.useLayoutEffect(() => {
        const input = pageLinkInput.current;
        const warning = pageLinkWarning.current;
        const panel = sharePanelRef.current;
        if (!copyError || !input || !warning || !panel || document.activeElement !== input) return;
        // Place the instructions beside the selected field after React lays out the alert.
        const clipTop = panel.getBoundingClientRect().top + panel.clientTop;
        const clipBottom = clipTop + panel.clientHeight;
        const warningTop = warning.getBoundingClientRect().top;
        const inputBox = input.getBoundingClientRect();
        const span = inputBox.bottom - warningTop;
        if (warningTop >= clipTop && inputBox.bottom <= clipBottom) return;
        // If both cannot fit, keep the selected link visible along with as much guidance as possible.
        const delta = span <= panel.clientHeight
            ? warningTop - clipTop - Math.min(8, (panel.clientHeight - span) / 2)
            : inputBox.bottom - clipBottom + 2;
        panel.scrollBy({ top: delta, behavior: 'instant' });
    }, [copyError]);
    const revealInSharePanel = useCallback((target: HTMLElement, group?: HTMLElement | null) => {
        const panel = sharePanelRef.current;
        if (!panel) return;
        const clipTop = panel.getBoundingClientRect().top + panel.clientTop;
        const box = target.getBoundingClientRect();
        const content = group?.getBoundingClientRect();
        const bounds = content && content.height + 8 <= panel.clientHeight ? content : box;
        if (bounds.top < clipTop || bounds.bottom > clipTop + panel.clientHeight) {
            panel.scrollBy({
                top: (bounds.top + bounds.bottom) / 2 - (clipTop + panel.clientHeight / 2),
                behavior: 'instant',
            });
        }
    }, []);
    React.useEffect(() => {
        if (!isOpen || activeTab !== 'quote') { quoteRetryKeyboard.current = false; return; }
        if (quotePreview === 'loading' || !quoteRetryKeyboard.current) return;
        quoteRetryKeyboard.current = false;
        const focused = document.activeElement;
        if (focused === document.body || focused === quoteRetrySource.current) {
            const target = quotePreview === 'ready' ? quoteRetryTarget.current : quoteRetrySource.current;
            if (!target) return;
            target.focus({ preventScroll: true });
            revealInSharePanel(target);
        }
    }, [isOpen, activeTab, quotePreview, revealInSharePanel]);
    const copyLinkButton = useRef<HTMLButtonElement>(null);
    const copyLinkStatus = useRef<HTMLSpanElement>(null);
    React.useLayoutEffect(() => {
        const button = copyLinkButton.current;
        const status = copyLinkStatus.current;
        if (!isOpen || activeTab !== 'quick' || (!copied && !copyPending)
            || !button || !status || document.activeElement !== button) return;
        revealInSharePanel(status, status.parentElement);
    }, [activeTab, copied, copyPending, isOpen, revealInSharePanel]);
    React.useLayoutEffect(() => {
        const warning = nativeShareFeedback.current;
        const origin = nativeShareOrigin.current;
        if (!nativeShareError || !warning || !origin) return;
        nativeShareOrigin.current = null;
        if (document.activeElement !== origin.trigger && document.activeElement !== origin.focused) return;
        if (origin.keyboard) warning.focus({ preventScroll: true });
        revealInSharePanel(warning, warning.parentElement);
    }, [nativeShareError, revealInSharePanel]);
    React.useLayoutEffect(() => {
        const receipt = imageExportFeedback.current;
        const origin = imageExportOrigin.current;
        const panel = sharePanelRef.current;
        if (!isOpen || activeTab !== 'quote' || (!imageExportNotice && !imageExportError) || !receipt || !origin || !panel) return;
        imageExportOrigin.current = null;
        if (document.activeElement !== origin.trigger && document.activeElement !== origin.focused) return;
        const bounds = receipt.getBoundingClientRect();
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        if (bounds.top >= top && bounds.bottom <= top + panel.clientHeight) return;
        if (origin.keyboard) receipt.focus({ preventScroll: true });
        revealInSharePanel(receipt);
    }, [activeTab, imageExportError, imageExportNotice, isOpen, revealInSharePanel]);
    const closeShareDisclosureOnEscape = (event: React.KeyboardEvent<HTMLDetailsElement>) => {
        const disclosure = event.currentTarget;
        if (!disclosure.open || event.key !== 'Escape' || event.defaultPrevented || event.repeat ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const summary = disclosure.querySelector('summary');
        if (!summary) return;
        event.preventDefault();
        event.stopPropagation();
        disclosure.open = false;
        summary.focus({ preventScroll: true });
        revealInSharePanel(summary);
    };
    const chapterId = chapter?.status === 'published' ? chapter.id : '';
    // An excerpt may still credit the source chapter even when the only
    // verified destination for a quick share is the public story.
    const linkChapter = chapterId ? chapter : undefined;
    const displayedChapter = activeTab === 'quote' ? chapter : linkChapter;
    const storyLink = storyShareUrl(book.id);
    const publicUrl = url || (chapterId ? new URL(chapterPath(book.id, chapterId), storyLink).href : storyLink);
    const linkLabel = chapterId ? 'Chapter link' : 'Story link';

    const storyTitle = getStoryDisplayTitle(book);
    const chapterTitle = (typeof chapter?.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '') || 'Untitled chapter';
    const shareTitle = chapter ? `${storyTitle} - ${chapterTitle}` : storyTitle;
    const realAuthorName = quoteCredit(book.author?.name);
    const authorName = realAuthorName || 'an unknown author';

    // Context-aware share text
    const getShareText = () => {
        if (shareTextOverride) return shareTextOverride;
        if (quoteText && activeTab === 'quote') {
            const quoteCharacters = canvasCharacters(quoteText);
            const excerpt = quoteCharacters.slice(0, 200).join('');
            return `"${excerpt}${quoteCharacters.length > 200 ? '...' : ''}" — ${storyTitle} by ${authorName} #WordWeft #BookQuotes`;
        }
        if (linkChapter) {
            const chapterIndex = !book.chapterRosterIncomplete && Array.isArray(book.chapters)
                ? book.chapters.findIndex(item => item?.id === linkChapter.id) : -1;
            return chapterIndex < 0 ? `Reading '${chapterTitle}' from '${storyTitle}'. #WordWeft`
                : `Reading Chapter ${(chapterIndex + 1).toLocaleString()}: '${chapterTitle}' from '${storyTitle}'. #WordWeft`;
        }
        const stats = [];
        if (Number.isFinite(book.rating) && book.rating > 0 && book.rating <= 5) stats.push(`${book.rating.toLocaleString()} out of ${(5).toLocaleString()} stars`);
        if (Number.isSafeInteger(book.viewCount) && book.viewCount > 0) stats.push(`${book.viewCount.toLocaleString()} story ${book.viewCount === 1 ? 'view' : 'views'}`);
        const statsStr = stats.length > 0 ? ` — ${stats.join(', ')}` : '';
        return `I just discovered '${storyTitle}' by ${authorName} on WordWeft${statsStr}.`;
    };

    const shareText = getShareText();
    const quoteSource = quoteText && activeTab === 'quote' ? quoteCardCreditDetails(book, chapter) : null;

    // Reset state on open
    useEffect(() => {
        if (isOpen) {
            setCopied(false);
            setCopyError('');
            setCopyPending(false);
            setImageExportError('');
            setImageExportNotice('');
            setQuoteCardTruncated(false);
            setIsGenerating(false);
            setNativeShareError('');
            setNativeSharePending(false);
            const targetTab = (quickShareOnly || initialTab === 'story') ? 'quick' : initialTab;
            setActiveTab(targetTab);
        }
        return () => { copyAttempt.current += 1; copyPendingRef.current = false; imageExportAttempt.current += 1; imageExportOrigin.current = null; nativeShareAttempt.current += 1; nativeShareActive.current = false; };
    }, [isOpen, initialTab, quickShareOnly, publicUrl]);

    // Draw poster/quote card whenever relevant state changes
    const drawPoster = useCallback(async () => {
        if (!canvasRef.current || activeTab !== 'story') return;
        await drawStoryPoster(canvasRef.current, book, chapter, posterTheme);
    }, [book, chapter, posterTheme, activeTab]);

    useEffect(() => {
        if (isOpen && activeTab === 'story') drawPoster();
    }, [isOpen, drawPoster, activeTab]);

    useEffect(() => {
        const canvas = quoteCanvasRef.current;
        if (!isOpen || activeTab !== 'quote' || !quoteText || !canvas) return;
        let active = true;
        setQuotePreview('loading');
        setQuoteCardTruncated(false);
        drawQuoteCard(canvas, quoteText, book, chapter, posterTheme).then(truncated => {
            if (!active) return;
            setQuoteCardTruncated(truncated);
            setQuotePreview('ready');
        }).catch(() => { if (active) setQuotePreview('error'); });
        return () => { active = false; };
    }, [isOpen, activeTab, book, chapter, posterTheme, quoteText, quotePreviewAttempt]);

    const dialogRef = useDialog(isOpen, onClose);

    if (!isOpen) return null;

    const handleCopyLink = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (copyPendingRef.current) return;
        copyPendingRef.current = true;
        setCopyPending(true);
        const trigger = event.currentTarget;
        const attempt = ++copyAttempt.current;
        setCopyError('');
        setNativeShareError('');
        try {
            await navigator.clipboard.writeText(publicUrl);
            if (attempt === copyAttempt.current) setCopied(true);
        } catch {
            if (attempt !== copyAttempt.current) return;
            setCopied(false);
            const input = pageLinkInput.current;
            const focused = document.activeElement;
            if (input?.isConnected && input.value === publicUrl &&
                (focused === trigger || focused === input || focused === document.body)) {
                input.focus({ preventScroll: true });
                input.select();
                if (input.selectionStart === 0 && input.selectionEnd === publicUrl.length) {
                    setCopyError('Link selected. Copy it.');
                    return;
                }
            }
            setCopyError(`Your browser could not copy the link. Select the ${linkLabel.toLowerCase()} to copy it manually.`);
        } finally {
            if (attempt === copyAttempt.current) {
                copyPendingRef.current = false;
                setCopyPending(false);
            }
        }
    };

    const shareLinks = {
        twitter: `https://twitter.com/intent/tweet?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(shareText)}`,
        facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(publicUrl)}`,
        whatsapp: `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText + ' ' + publicUrl)}`,
        telegram: `https://t.me/share/url?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(shareText)}`
    };

    const handleNativeShare = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!navigator.share || nativeShareActive.current) return;
        const attempt = ++nativeShareAttempt.current;
        nativeShareActive.current = true;
        nativeShareOrigin.current = { trigger: event.currentTarget, focused: document.activeElement, keyboard: event.detail === 0 };
        setNativeSharePending(true);
        setNativeShareError('');
        try {
            await navigator.share({ title: linkChapter ? shareTitle : storyTitle, text: shareText, url: publicUrl });
        } catch (error) {
            if (attempt === nativeShareAttempt.current && (error as { name?: string } | null)?.name !== 'AbortError') {
                setNativeShareError('Couldn’t share.');
            }
        } finally {
            if (attempt === nativeShareAttempt.current) {
                nativeShareActive.current = false;
                setNativeSharePending(false);
            }
        }
    };

    const handleDownloadCanvas = async (canvas: HTMLCanvasElement | null, filenamePrefix: string, shareOnDevice = false) => {
        if (isGenerating) return;
        setImageExportError('');
        setImageExportNotice('');
        const attempt = ++imageExportAttempt.current;
        if (!canvas) {
            setImageExportError('The image isn’t ready to download. Try again.');
            return;
        }
        setIsGenerating(true);
        try {
            const dataUrl = canvas.toDataURL('image/png');
            if (!dataUrl.startsWith('data:image/png')) throw new Error('No image was exported');

            // Try Web Share API with files first
            if (shareOnDevice && navigator.canShare && navigator.share) {
                try {
                    const blob = await (await fetch(dataUrl)).blob();
                    if (attempt !== imageExportAttempt.current) return;
                    const file = new File([blob], `${filenamePrefix}.png`, { type: 'image/png' });
                    if (navigator.canShare({ files: [file] })) {
                        await navigator.share({ files: [file], title: shareTitle, text: shareText });
                        return;
                    }
                } catch (e) {
                    if (attempt !== imageExportAttempt.current) return;
                    if ((e as { name?: string } | null)?.name === 'AbortError') {
                        if (attempt === imageExportAttempt.current) setImageExportNotice('Sharing canceled. No card was downloaded.');
                        return;
                    }
                    console.log('Web share not supported', e);
                }
            }

            if (shareOnDevice) {
                if (attempt === imageExportAttempt.current) setImageExportError('Your device couldn’t share this card. You can download the PNG instead.');
                return;
            }

            // A closed share dialog must not download a file on a late response.
            if (attempt !== imageExportAttempt.current) return;
            const link = document.createElement('a');
            const originalStoryTitle = publicBookTitle(book);
            const cleanTitle = (quoteCredit(originalStoryTitle) || originalStoryTitle).normalize('NFKC')
                .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]+/gu, ' ').trim().toLocaleLowerCase().replace(/\s+/gu, '-');
            const label = canvasCharacters(cleanTitle).slice(0, 64).join('').replace(/^[.\-]+|[.\-]+$/g, '') || 'story';
            link.download = `wordweft-${label}-${filenamePrefix}.png`;
            link.href = dataUrl;
            link.click();
            if (filenamePrefix === 'quote') setImageExportNotice('Quote card download started. Check your browser’s downloads.');
        } catch (error) {
            console.error('Error generating image:', error);
            if (attempt === imageExportAttempt.current) setImageExportError('The quote card couldn’t be downloaded. Try again.');
        } finally {
            if (attempt === imageExportAttempt.current) setIsGenerating(false);
        }
    };

    const tabConfig = quickShareOnly
        ? [{ key: 'quick' as const, label: 'Share' }]
        : [
            { key: 'quick' as const, label: 'Quick Share' },
            // Story poster temporarily disabled
            // { key: 'story' as const, label: 'Story Poster' },
            ...(quoteText ? [{ key: 'quote' as const, label: 'Quote Card' }] : []),
          ];

    return createPortal(
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-300"
            onPointerDown={event => { shareBackdropPress.current = event.target === event.currentTarget; }}
            onPointerUp={event => { if (event.target !== event.currentTarget) shareBackdropPress.current = false; }}
            onPointerCancel={() => { shareBackdropPress.current = false; }}
            onClick={event => {
                const pressedBackdrop = shareBackdropPress.current;
                shareBackdropPress.current = false;
                if (event.target === event.currentTarget && pressedBackdrop) onClose();
            }}
        >
            <div
                ref={dialogRef} id={dialogId} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Share ${storyTitle}`} aria-describedby={displayedChapter ? `${shareLinkId}-chapter` : undefined}
                className={`ww-share-dialog bg-white/95 dark:bg-dark-surface/95 backdrop-blur-xl border border-white/20 dark:border-white/10 w-full rounded-3xl shadow-2xl overflow-hidden flex flex-col transform transition-all ${activeTab === 'story' ? 'ww-share-dialog-poster' : ''}`}
                onClick={(e) => e.stopPropagation()}
            >
                {displayedChapter && <p id={`${shareLinkId}-chapter`} className="sr-only">Chapter: <bdi dir="auto">{chapterTitle}</bdi></p>}
                {/* Header */}
                <div className="ww-share-heading flex justify-between items-center p-6 pb-4 border-b border-gray-200/50 dark:border-dark-border/50">
                    <h3 className="font-sans font-bold text-xl flex items-center gap-2 text-text-rich dark:text-dark-text-rich">
                        <ShareIcon className="w-5 h-5 text-accent" />
                        {displayedChapter ? 'Share Chapter' : 'Share Book'}
                    </h3>
                    <button onClick={onClose} aria-label="Close share dialog" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors text-text-rich dark:text-dark-text-rich">
                        <XMarkIcon className="w-6 h-6" />
                    </button>
                </div>

                {/* Tabs */}
                {tabConfig.length > 1 && (
                    <div ref={shareTabListRef} role="tablist" aria-label="Share format" className="flex px-6 pt-2 border-b border-gray-200/50 dark:border-dark-border/50" onKeyDown={event => {
                        const index = tabConfig.findIndex(tab => tab.key === activeTab);
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabConfig.length - 1
                            : event.key === 'ArrowRight' ? (index + 1) % tabConfig.length
                                : event.key === 'ArrowLeft' ? (index - 1 + tabConfig.length) % tabConfig.length : -1;
                        if (next < 0 || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        setActiveTab(tabConfig[next].key);
                        shareTabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                    }}>
                        {tabConfig.map(tab => (
                            <button
                                type="button"
                                key={tab.key}
                                id={`${shareTabsId}-${tab.key}`}
                                role="tab"
                                tabIndex={activeTab === tab.key ? 0 : -1}
                                aria-selected={activeTab === tab.key}
                                aria-controls={`${shareTabsId}-panel`}
                                onClick={() => setActiveTab(tab.key)}
                                className={`flex-1 pb-3 text-sm font-semibold transition-colors border-b-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 ${activeTab === tab.key ? 'border-accent text-accent dark:border-dark-text-rich dark:text-dark-text-rich' : 'border-transparent text-text-body hover:text-text-rich dark:text-dark-text-body dark:hover:text-dark-text-rich'}`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                )}

                {/* Content */}
                <div ref={sharePanelRef} className="ww-share-content p-6 overflow-y-auto max-h-[78vh] custom-scrollbar" role={tabConfig.length > 1 ? "tabpanel" : undefined}
                    id={tabConfig.length > 1 ? `${shareTabsId}-panel` : undefined} aria-labelledby={tabConfig.length > 1 ? `${shareTabsId}-${activeTab}` : undefined}>

                    {/* ========== QUICK SHARE TAB ========== */}
                    {activeTab === 'quick' && (
                        <div className="ww-share-quick animate-fade-in flex flex-col gap-6">

                            <div className="ww-share-summary flex items-center gap-4 bg-gray-50 dark:bg-dark-surface-alt p-4 rounded-2xl max-[480px]:gap-[12px] max-[480px]:p-[12px]">
                                <ResilientImage src={book.coverUrl} className="ww-share-summary-cover w-16 h-24 shrink-0 object-cover rounded-lg shadow-sm max-[480px]:w-[56px] max-[480px]:h-[84px]" alt="" variant="cover" fallbackLabel={book.title} />
                                <div className="flex-1 min-w-0">
                                    <h4 className="font-sans font-bold text-text-rich dark:text-dark-text-rich whitespace-normal [overflow-wrap:anywhere]"><bdi dir="auto">{storyTitle}</bdi>{linkChapter ? <> · <bdi dir="auto">{chapterTitle}</bdi></> : null}</h4>
                                    <p className="text-sm text-text-body dark:text-dark-text-body mt-1 line-clamp-2">{realAuthorName ? <>By <bdi dir="auto">{realAuthorName}</bdi></> : 'Author unavailable'}</p>
                                </div>
                            </div>

                            {/* Native Share (mobile) */}
                            {typeof navigator !== 'undefined' && navigator.share && (
                                <button
                                    onClick={handleNativeShare} aria-busy={nativeSharePending || undefined} aria-disabled={nativeSharePending || undefined}
                                    aria-describedby={nativeShareError ? `${shareLinkId}-device-error` : undefined}
                                    className="w-full py-3.5 rounded-xl font-bold text-white bg-gradient-to-r from-accent to-primary hover:from-accent/90 hover:to-primary/90 transition-all shadow-md flex items-center justify-center gap-2"
                                >
                                    <ShareIcon className="w-5 h-5" />
                                    {nativeSharePending ? 'Opening share options…' : 'Share via…'}
                                </button>
                            )}
                            {nativeShareError && <div className="-mt-3 text-sm text-text-body dark:text-dark-text-body">
                                <p ref={nativeShareFeedback} id={`${shareLinkId}-device-error`} role="alert" tabIndex={-1} className="rounded-sm leading-tight focus-visible:outline focus-visible:outline-2">{nativeShareError}</p>
                                <button type="button" className="mt-1 min-h-11 text-xs leading-tight underline underline-offset-4" onClick={() => {
                                    const field = pageLinkInput.current;
                                    if (!field) return;
                                    field.focus({ preventScroll: true });
                                    revealInSharePanel(field);
                                }}>Use {linkLabel.toLowerCase()}</button>
                            </div>}

                            <div className="ww-share-channels grid grid-cols-4 gap-3 [&>a]:min-h-[44px] [&>a>div]:size-12 [&>a>div]:max-w-full max-[600px]:[&>a>div]:size-[44px]">
                                <a href={shareLinks.twitter} target="_blank" rel="noopener noreferrer" aria-label="X (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]">
                                    <div className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><TwitterIcon className="w-5 h-5" /></div>
                                    <span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">X</span>
                                </a>
                                <a href={shareLinks.facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]">
                                    <div className="w-12 h-12 bg-[#1877F2] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><FacebookIconSvg /></div>
                                    <span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Facebook</span>
                                </a>
                                <a href={shareLinks.whatsapp} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]">
                                    <div className="w-12 h-12 bg-[#25D366] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><WhatsAppIconSvg /></div>
                                    <span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">WhatsApp</span>
                                </a>
                                <a href={shareLinks.telegram} target="_blank" rel="noopener noreferrer" aria-label="Telegram (opens in a new tab)" className="flex min-w-0 flex-col items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&>span]:max-w-full [&>span]:[overflow-wrap:anywhere]">
                                    <div className="w-12 h-12 bg-[#229ED9] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><TelegramIconSvg /></div>
                                    <span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Telegram</span>
                                </a>
                                {/* Story poster button temporarily disabled
                                {!quickShareOnly && (
                                    <button onClick={() => setActiveTab('story')} className="flex flex-col items-center gap-2 group">
                                        <div className="w-12 h-12 bg-gradient-to-tr from-[#f09433] via-[#e6683c] to-[#bc1888] text-white rounded-full flex items-center justify-center group-hover:-translate-y-1 transition-transform shadow-md"><InstagramIcon className="w-6 h-6"/></div>
                                        <span className="text-[10px] font-semibold text-gray-600 dark:text-gray-400 group-hover:text-text-rich dark:group-hover:text-dark-text-rich transition-colors">Instagram</span>
                                    </button>
                                )}
                                */}
                            </div>

                            <details onKeyDown={closeShareDisclosureOnEscape} className="rounded-xl border border-gray-200 p-3 text-sm text-text-body dark:border-dark-border dark:text-dark-text-body">
                                <summary onClick={revealShareMessage} className="min-h-11 cursor-pointer content-center font-semibold focus-visible:outline focus-visible:outline-2">Preview share message</summary>
                                <p dir="auto" className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{shareText}</p>
                            </details>
                            <hr className="border-gray-200 dark:border-dark-border" />

                            <div className="flex flex-col gap-[8px]">
                                <label htmlFor={shareLinkId} className="text-xs font-semibold uppercase tracking-wider text-text-body dark:text-dark-text-body">{linkLabel}</label>
                                {copyError && <p ref={pageLinkWarning} role="alert" id={`${shareLinkId}-copy-error`} className="-mb-[4px] text-sm text-text-body dark:text-dark-text-body">{copyError}</p>}
                                <div className="flex gap-2 max-[480px]:flex-wrap max-[480px]:gap-[8px]">
                                    <input id={shareLinkId} ref={pageLinkInput} dir="ltr" readOnly value={publicUrl} aria-describedby={copyError ? `${shareLinkId}-copy-error` : undefined} onFocus={event => event.currentTarget.select()} className="min-w-0 flex-1 bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-xl px-4 py-3 text-sm max-[480px]:w-full max-[480px]:flex-none max-[480px]:px-[10px] max-[480px]:py-[8px] text-text-body dark:text-dark-text-body" />
                                    <button
                                        ref={copyLinkButton} onClick={handleCopyLink} aria-disabled={copyPending || undefined} aria-busy={copyPending || undefined}
                                        aria-describedby={copyError ? `${shareLinkId}-copy-error` : undefined}
                                        aria-label={copyPending ? `Copying ${linkLabel.toLowerCase()}` : copied ? `${linkLabel} copied` : `Copy ${linkLabel.toLowerCase()}`}
                                        className={`px-4 py-2 rounded-xl font-semibold max-[480px]:min-h-[44px] max-[480px]:min-w-[44px] max-[480px]:px-[10px] max-[480px]:py-[6px] max-[480px]:[&>svg]:size-[20px] flex items-center justify-center gap-2 transition-colors ${copied ? 'bg-success/10 text-success dark:bg-green-300/10 dark:text-green-300' : 'bg-accent text-white hover:bg-primary'}`}
                                    >
                                        {copied ? <CheckCircleIcon className="w-5 h-5" /> : <DocumentDuplicateIcon className="w-5 h-5" />}
                                        <span className="hidden text-xs max-[480px]:inline">{copyPending ? 'Copying…' : copied ? 'Copied' : `Copy ${linkLabel.toLowerCase()}`}</span>
                                    </button>
                                </div>
                                <span ref={copyLinkStatus} className={copyPending ? "text-sm text-text-body dark:text-dark-text-body" : copied ? "text-sm font-semibold text-success dark:text-green-300" : "sr-only"} role="status">{copyPending ? 'Copying link…' : copied ? `${linkLabel} copied` : ''}</span>
                            </div>
                        </div>
                    )}

                    {/* ========== STORY POSTER TAB (Temporarily disabled) ========== */}
                    {/* {activeTab === 'story' && (
                        <div className="ww-poster-workspace animate-fade-in">
                            <div className="ww-poster-controls">
                                <div>
                                    <h4>Make it yours</h4>
                                    <p>Choose a look, preview it, then share the finished poster.</p>
                                </div>
                                <div className="ww-poster-themes" aria-label="Poster theme">
                                    {THEME_KEYS.map(tk => (
                                        <button
                                            key={tk}
                                            onClick={() => { if (posterTheme !== tk) setQuotePreview('loading'); setPosterTheme(tk); }}
                                            className={posterTheme === tk ? 'active' : ''}
                                            aria-pressed={posterTheme === tk}
                                        >
                                            <i style={{ backgroundColor: POSTER_THEMES[tk].accent }} />
                                            {POSTER_THEMES[tk].label}
                                        </button>
                                    ))}
                                </div>
                                <button
                                    onClick={() => handleDownloadCanvas(canvasRef.current, 'poster')}
                                    disabled={isGenerating}
                                    className="ww-poster-share-button"
                                >
                                    <ShareIcon className="w-5 h-5" /> {isGenerating ? 'Preparing…' : 'Share poster'}
                                </button>
                                <small>On supported phones this opens the share sheet with the poster attached.</small>
                            </div>

                            <div className="ww-poster-preview relative rounded-2xl overflow-hidden shadow-lg border border-gray-200 dark:border-dark-border aspect-[9/16]"
                                style={{ backgroundColor: POSTER_THEMES[posterTheme].previewBg }}
                            >
                                <canvas
                                    ref={canvasRef}
                                    className="w-full h-full object-contain"
                                    style={{ display: 'block' }}
                                />
                            </div>
                        </div>
                    )} */}

                    {/* ========== QUOTE CARD TAB ========== */}
                    {activeTab === 'quote' && quoteText && (
                        <div className="animate-fade-in flex flex-col items-center">
                            <p className="text-center text-sm text-text-body dark:text-dark-text-body mb-4">
                                Download a memorable passage as a beautiful quote card.
                            </p>

                            {/* Theme Picker */}
                            <div role="group" aria-label="Quote card theme" className="flex gap-2 mb-4 flex-wrap justify-center">
                                {THEME_KEYS.map(tk => (
                                    <button
                                        key={tk}
                                        type="button"
                                        aria-pressed={posterTheme === tk}
                                        aria-disabled={isGenerating || undefined}
                                        onClick={() => { if (isGenerating || posterTheme === tk) return; setImageExportError(''); setImageExportNotice(''); setQuotePreview('loading'); setPosterTheme(tk); }}
                                        className={`inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${posterTheme === tk
                                            ? 'bg-accent text-white shadow-md scale-105'
                                            : 'bg-gray-100 dark:bg-dark-surface-alt text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-dark-border'
                                        }`}
                                    >
                                        {posterTheme === tk && <CheckCircleIcon aria-hidden="true" className="h-3.5 w-3.5" />}
                                        {POSTER_THEMES[tk].label}
                                    </button>
                                ))}
                            </div>

                            <details onKeyDown={closeShareDisclosureOnEscape} className="mb-4 w-full rounded-xl border border-border px-3 py-2 text-sm text-text-body dark:border-dark-border dark:text-dark-text-body">
                                <summary onClick={revealShareMessage} className="min-h-11 cursor-pointer content-center py-1 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Read selected passage</summary>
                                <blockquote dir="auto" className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{quoteText}</blockquote>
                                {quoteSource && <p data-quote-text-credits className="mt-3 border-t border-border pt-2 text-left [overflow-wrap:anywhere] dark:border-dark-border">
                                    {quoteSource.chapter && <>Chapter: <bdi dir="auto">{quoteSource.chapter}</bdi><br /></>}
                                    Story: <bdi dir="auto">{quoteSource.story}</bdi><br />
                                    Author: <bdi dir="auto">{quoteSource.author}</bdi>
                                </p>}
                            </details>

                            {quoteCardTruncated && <p role="status" className="mb-3 w-full rounded-lg border border-border p-3 text-sm text-text-body dark:border-dark-border dark:text-dark-text-body">This quote is shortened on the card. Select a shorter passage to include it all.</p>}
                            <p id={`${shareTabsId}-quote-preview-caption`} className="mb-2 w-full text-sm font-semibold">Card preview · {POSTER_THEMES[posterTheme].label}</p>
                            {/* Canvas Preview */}
                            <div className="w-full relative rounded-2xl overflow-hidden shadow-lg border border-gray-200 dark:border-dark-border aspect-square"
                                style={{ backgroundColor: POSTER_THEMES[posterTheme].previewBg }}
                            >
                                <canvas
                                    ref={quoteCanvasRef}
                                    role="img" aria-labelledby={`${shareTabsId}-quote-preview-caption`}
                                    aria-hidden={quotePreview !== 'ready' || undefined}
                                    className="w-full h-full"
                                    style={{ display: 'block' }}
                                />
                                {quotePreview === 'error' && <p role="alert" className="absolute inset-x-4 bottom-4 rounded-lg border border-danger/30 bg-[var(--ww-paper-strong)] p-3 text-sm text-[var(--ww-ink)]">The quote card preview couldn’t load. <button type="button" className="min-h-11 font-semibold underline" ref={quoteRetrySource} onClick={event => { quoteRetryKeyboard.current = event.detail === 0; retryQuotePreview(value => value + 1); }}>Retry preview</button></p>}
                            </div>
                            {imageExportNotice && <p ref={imageExportFeedback} role="status" tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 mt-3 w-full rounded-lg border border-gray-200 dark:border-dark-border p-3 text-sm text-text-body dark:text-dark-text-body">{imageExportNotice}</p>}
                            {imageExportError && <p ref={imageExportFeedback} role="alert" tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 mt-3 w-full rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-text-body dark:text-dark-text-body">{imageExportError}</p>}
                            <button
                                ref={quoteRetryTarget}
                                onClick={() => { if (quotePreview === 'ready') void handleDownloadCanvas(quoteCanvasRef.current, 'quote'); }}
                                disabled={quotePreview !== 'ready'}
                                aria-disabled={isGenerating || undefined}
                                aria-busy={isGenerating || undefined}
                                className="mt-6 w-full py-4 rounded-xl font-bold text-white bg-gradient-to-r from-accent to-primary hover:from-accent/90 hover:to-primary/90 transition-all shadow-lg hover:shadow-xl aria-disabled:opacity-50 aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex items-center justify-center gap-2"
                            >
                                {isGenerating ? 'Generating…' : quotePreview === 'loading' ? 'Preparing quote card…' : 'Download Quote Card'}
                            </button>
                            {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && <button
                                type="button"
                                className="mt-2 min-h-11 w-full rounded-xl border border-gray-200 px-3 text-sm font-semibold text-text-body outline-offset-2 focus-visible:outline dark:border-dark-border dark:text-dark-text-body"
                                disabled={quotePreview !== 'ready'}
                                aria-disabled={isGenerating || undefined}
                                onClick={event => {
                                    if (quotePreview !== 'ready' || isGenerating) return;
                                    imageExportOrigin.current = { trigger: event.currentTarget, focused: document.activeElement, keyboard: event.detail === 0 };
                                    void handleDownloadCanvas(quoteCanvasRef.current, 'quote', true);
                                }}
                            >Share Quote Card…</button>}
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};
