import { htmlToDOM } from 'html-react-parser';
import { DEFAULT_IMAGE, SITE_ORIGIN, staticPages, primaryDiscoveryLinks, featuredBookAnchor } from './content.mjs';
import { escapeHtml as h, plainText, excerpt, safeImage, serializeJson, parseRoute, metadataFor, renderHead, bookPath, chapterPath, authorPath, segment, isPublicBook, publicChapters, publicChapterTitle, publicAuthorProfileName, publicBookAuthor, publicBookTitle, catalogStoryRows, hasIncompleteCatalogStories, catalogTextValues, catalogDisplayLabel, contentWarningLabels } from './metadata.mjs';

const publicNavigation = [
  ['/', 'WordWeft'], ['/category', 'Browse stories'], ['/writing-tools', 'Writing tools'],
  ['/features', 'Features'], ['/auth', 'Sign in'],
];
const navigation = (currentPath, currentLocation, signInHref = '/auth') => `<nav class="seo-public-nav" aria-label="Main navigation">${publicNavigation.map(([href, label]) => {
  const current = href === currentPath ? 'page' : href === currentLocation ? 'location' : '';
  return `<a href="${h(href === '/auth' ? signInHref : href)}"${current ? ` aria-current="${current}" class="font-bold underline underline-offset-4"` : ''}>${label}</a>`;
}).join('')}</nav>`;
const footer = `<footer class="seo-related">${primaryDiscoveryLinks.map(link => `<a href="${link.href}">${h(link.label)}</a>`).join('')}<a href="/about">About</a><a href="/contact">Contact</a><a href="/terms">Terms of Service</a><a href="/privacy">Privacy</a><a href="/safety">Safety</a></footer>`;
export const wrapPublic = (body, currentPath, currentLocation, signInHref) => `<a class="seo-skip-link" href="#main-content">Skip to main content</a>` + navigation(currentPath, currentLocation, signInHref) + `<main id="main-content" tabindex="-1" class="seo-landing">${body}</main>` + footer;
const paragraphs = (text, { preserveLines = false, preserveHardBreaks = false, direction = 'auto', formatText = h } = {}) => {
  const source = String(text || '');
  const paragraphTag = direction === 'rtl' ? '<p dir="rtl">' : direction === 'ltr' ? '<p dir="ltr">' : '<p dir="auto">';
  if (preserveLines && !/<\/?[a-z][^>]*>/i.test(source)) {
    return source.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
      .map(part => part.trim().split('\n').map(line => formatText(plainText(line))).join('<br>'))
      .filter(Boolean).map(part => `${paragraphTag}${part}</p>`).join('');
  }
  if (preserveHardBreaks) {
    return source.split(/<\/(?:p|h[1-6]|div|li|blockquote)>|\n\s*\n/gi).flatMap(part => {
      const lines = part.split(/<br\s*\/?\s*>/gi).map(plainText);
      return lines.some(Boolean) ? [`${paragraphTag}${lines.map(formatText).join('<br>')}</p>`] : [];
    }).join('');
  }
  return source.split(/<\/(?:p|h[1-6]|div|li|blockquote)>|<br\s*\/?\s*>|\n\s*\n/gi).map(plainText).filter(Boolean).map(line => `${paragraphTag}${formatText(line)}</p>`).join('');
};
const chapterPreviewParagraphs = (content, currentChapterPath, linkedPassageIndex = null) => {
  const source = String(content ?? '');
  if (!/<(?:span|details|pre|table|ol|ul|a|img|blockquote|hr|h[1-6]|strong|b|em|i|s|strike|del|code|u)\b/i.test(source) && !/<p\b[^>]*\sdir\s*=/i.test(source) && !/<div\b[^>]*\sdata-mood\s*=/i.test(source)) {
    if (linkedPassageIndex === null) return { html: paragraphs(source, { preserveLines: true, preserveHardBreaks: true }), passageTarget: '' };
  }

  // Keep author-created reading structure without emitting original markup from the manuscript.
  let changed = false;
  let noteOrdinal = 0;
  let tokenSequence = 0;
  const inlineToken = /\uE000wwinline\d+\uE001/g;
  const literalInlineTokens = new Set(source.match(inlineToken) ?? []);
  const inlineLinks = new Map();
  const registerInlineLink = html => {
    let token;
    do {
      token = `\uE000wwinline${++tokenSequence}\uE001`;
    } while (literalInlineTokens.has(token));
    inlineLinks.set(token, html);
    return token;
  };
  const paragraphOptions = {
    preserveLines: true,
    preserveHardBreaks: true,
    formatText: value => h(value).replace(inlineToken, token => inlineLinks.get(token) ?? token),
  };
  const renderNotes = notes => !notes.length ? '' : `<section class="seo-preview-footnotes" aria-label="Footnotes"><h2>Footnotes</h2><ol>${notes.map(({ id, number, note }) =>
    `<li id="preview-footnote-${id}" value="${number}" tabindex="-1"><p dir="auto">${h(note)}</p><a href="#preview-note-ref-${id}">Return to text at note ${number}</a></li>`).join('')}</ol></section>`;
  const renderChunks = (chunks, options = paragraphOptions) => {
    let result = '', pending = '';
    for (const chunk of chunks) {
      if (typeof chunk === 'string') pending += chunk;
      else {
        result += paragraphs(pending, options) + chunk.html;
        pending = '';
      }
    }
    return result + paragraphs(pending, options);
  };
  const isInlineSpoiler = node => node.name === 'span' && (Object.hasOwn(node.attribs, 'data-spoiler')
    || (node.attribs.class ?? '').split(/\s+/).includes('spoiler-text'));
  const decodePreviewText = text => htmlToDOM(text.replaceAll('<', '&lt;')).map(part => part.type === 'text' ? part.data : '').join('');
  const tree = htmlToDOM(source, { decodeEntities: false });
  const manuscriptTargets = new Map();
  const manuscriptTargetByNode = new Map();
  let headingSequence = 0, passageSequence = 0;
  const collectManuscriptTargets = node => {
    if (node.type !== 'tag' || isInlineSpoiler(node)) return;
    const heading = /^h[1-6]$/.test(node.name);
    if ((heading || node.name === 'p') && node.attribs.id) {
      const authored = decodePreviewText(node.attribs.id).trim();
      if (authored && !manuscriptTargets.has(authored)) {
        const target = heading ? `preview-heading-${++headingSequence}` : `preview-passage-${++passageSequence}`;
        manuscriptTargets.set(authored, target);
        manuscriptTargetByNode.set(node, target);
      }
    }
    node.children.forEach(collectManuscriptTargets);
  };
  if (/<a\b/i.test(source)) tree.forEach(collectManuscriptTargets);
  const emphasisTags = new Map([['strong', 'strong'], ['b', 'b'], ['em', 'em'], ['i', 'i'], ['s', 's'], ['strike', 's'], ['del', 'del'], ['u', 'u']]);
  let passageTarget = '';
  // Only mirror the live reader’s index for a flat set of top-level paragraphs.
  // Rich/nested content may be indexed differently and should never jump to a guess.
  if (Number.isSafeInteger(linkedPassageIndex) && linkedPassageIndex >= 0) {
    const plainBlocks = tree.filter(node => node.type !== 'comment'
      && !(node.type === 'text' && !decodePreviewText(node.data).trim()));
    if (plainBlocks.every(node => node.type === 'tag' && node.name === 'p')) {
      const linked = plainBlocks[linkedPassageIndex];
      const simpleEmphasis = node => node.type === 'text'
        || (node.type === 'tag' && emphasisTags.has(node.name)
          && !Object.keys(node.attribs).length && node.children.every(simpleEmphasis));
      const inlineText = node => node.type === 'text' ? decodePreviewText(node.data)
        : node.children.map(inlineText).join('');
      const plain = linked && linked.children.every(child => child.type === 'text');
      // The guest and live readers count the same paragraphs when the only
      // nested elements are these supported inline marks. Don't guess offsets
      // in structured or masked manuscripts.
      const safelyFormatted = linked && plainBlocks.every(block => block.children.every(simpleEmphasis));
      if ((plain || safelyFormatted) && linked.children.map(inlineText).join('').trim()) {
        passageTarget = manuscriptTargetByNode.get(linked) || 'preview-passage-bookmark';
        manuscriptTargetByNode.set(linked, passageTarget);
      }
    }
  }
  const manuscriptFragment = hash => {
    try {
      const target = manuscriptTargets.get(decodeURIComponent(hash.slice(1)));
      return target ? '#' + target : '';
    } catch {
      return '';
    }
  };
  const previewLinkHref = rawValue => {
    const href = decodePreviewText(rawValue ?? '').trim();
    // The editor supports plain email links. Do not carry prefilled headers,
    // multiple recipients, or escaped control characters into public previews.
    if (/^mailto:/i.test(href)) return /^mailto:[a-z0-9._+!$&'*=^~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(href) ? href : '';
    // Preserve plain phone numbers supported by the editor, without URI options.
    if (/^tel:/i.test(href)) {
      const number = href.slice(4);
      if (!/^\+?[0-9(). -]+$/.test(number)) return '';
      const dial = number.replace(/[(). -]/g, '');
      return /^\+?[0-9]{3,15}$/.test(dial) ? `tel:${dial}` : '';
    }
    if (!/^(?:https?:\/\/|\/(?!\/)|#)/i.test(href) || /[\\\u0000-\u0020\u007f]/.test(href)) return '';
    if (href.startsWith('#')) return manuscriptFragment(href);
    try {
      const url = new URL(href, SITE_ORIGIN);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
      // A copied permalink into this same excerpt should reach the same
      // projected passage as the short fragment. Don't drop query intent.
      if (url.origin === SITE_ORIGIN && url.pathname === currentChapterPath && !url.search && url.hash) {
        return manuscriptFragment(url.hash) || href;
      }
      return href;
    } catch {
      return '';
    }
  };
  const withheldSpoilerLabel = '[Spoiler not shown in this preview]';
  const containsSpoiler = node => node.type === 'tag' && (isInlineSpoiler(node) || node.children.some(containsSpoiler));
  const codeText = node => {
    if (node.type === 'text') {
      // Decode authored code entities without flattening whitespace or interpreting code as markup.
      return decodePreviewText(node.data);
    }
    if (node.type !== 'tag') return '';
    if (isInlineSpoiler(node)) return '[Spoiler hidden]';
    if (node.name === 'br') return '\n';
    return node.children.map(codeText).join('');
  };
  const tableCellSpan = (attributes, name) => {
    const value = String(attributes[name] ?? '').trim();
    const span = /^\d{1,3}$/.test(value) ? Number(value) : 0;
    return span > 1 && span <= 100 ? ` ${name}="${span}"` : '';
  };
  let captionSequence = 0;
  const tableMarkup = (node, notes, captionId = '') => {
    if (node.type !== 'tag') return '';
    const tag = node.name;
    if (tag === 'td' || tag === 'th') {
      const scope = tag === 'th' && ['row', 'col', 'rowgroup', 'colgroup'].includes(node.attribs.scope) ? ` scope="${node.attribs.scope}"` : '';
      const spans = tableCellSpan(node.attribs, 'colspan') + tableCellSpan(node.attribs, 'rowspan');
      return `<${tag}${scope}${spans} dir="auto">${renderChunks(node.children.flatMap(child => project(child, notes)))}</${tag}>`;
    }
    if (tag === 'caption') {
      const declared = node.attribs.dir?.trim().toLowerCase();
      const direction = declared === 'rtl' || declared === 'ltr' ? declared : 'auto';
      const body = renderChunks(node.children.flatMap(child => project(child, notes)), { ...paragraphOptions, direction });
      return `<caption${captionId ? ` id="${captionId}"` : ''} dir="${direction}">${body}</caption>`;
    }
    if (['thead', 'tbody', 'tfoot', 'tr'].includes(tag)) return `<${tag}>${node.children.map(child => tableMarkup(child, notes)).join('')}</${tag}>`;
    return '';
  };
  const authoredOrdinal = (raw, name) => {
    const text = raw?.trim() ?? '';
    return /^-?\d{1,6}$/.test(text) ? ` ${name}="${Number(text)}"` : '';
  };
  const isFootnoteNode = node => node.type === 'tag' && node.name === 'span' && Object.hasOwn(node.attribs, 'data-footnote');
  const explicitFootnoteNumber = node => {
    const legacyMarker = node.children.filter(child => child.type === 'text').map(child => child.data).join('');
    return [node.attribs['data-footnote-index'], legacyMarker].map(value => {
      const marker = value?.trim() ?? '';
      return /^\d+$/.test(marker) ? Number(marker) : NaN;
    }).find(value => Number.isSafeInteger(value) && value > 0);
  };
  const authoredFootnoteNumbers = new Set();
  const fallbackFootnoteNumbers = new Set();
  const reserveFootnoteNumbers = node => {
    if (node.type !== 'tag' || isInlineSpoiler(node)) return;
    if (isFootnoteNode(node) && decodePreviewText(node.attribs['data-footnote']).trim()) {
      const number = explicitFootnoteNumber(node);
      if (number) authoredFootnoteNumbers.add(number);
    }
    node.children.forEach(reserveFootnoteNumbers);
  };
  if (/data-footnote/i.test(source)) tree.forEach(reserveFootnoteNumbers);
  const isOnlySpoilerOrSpacing = child => child.type === 'text' ? !decodePreviewText(child.data).trim()
    : child.type !== 'tag' || isInlineSpoiler(child) || (
      (['p', 'div', 'br', 'span'].includes(child.name) || emphasisTags.has(child.name))
      && !isFootnoteNode(child) && child.children.every(isOnlySpoilerOrSpacing)
    );
  // An excerpt made entirely of masked inline spoilers has no readable prose.
  // Distinguish this deliberate limit from an unavailable preview request.
  if (tree.some(containsSpoiler) && tree.every(isOnlySpoilerOrSpacing)) {
    return { html: '<p>This preview is hidden to avoid spoilers.</p>', passageTarget: '', spoilersOnly: true };
  }
  const linkedFootnotes = node => node.type !== 'tag' ? [] : isFootnoteNode(node) ? [node] : node.children.flatMap(linkedFootnotes);
  const project = (node, notes, linkLabel = false, keepLinkBreaks = false) => {
    if (node.type === 'text') return [node.data.replaceAll('<', '&lt;')];
    if (node.type !== 'tag') return [];
    if (isInlineSpoiler(node)) {
      changed = true;
      const label = withheldSpoilerLabel;
      return [notes && !linkLabel ? registerInlineLink(`<small class="seo-preview-spoiler-marker">${label}</small>`) : label];
    }
    if (linkLabel && isFootnoteNode(node)) return [];
    if (notes && isFootnoteNode(node)) {
      const note = decodePreviewText(node.attribs['data-footnote']).trim();
      if (note) {
        changed = true;
        const id = ++noteOrdinal;
        const authoredNumber = explicitFootnoteNumber(node);
        let number = authoredNumber ?? id;
        if (!authoredNumber) {
          while (authoredFootnoteNumbers.has(number) || fallbackFootnoteNumbers.has(number)) number++;
          fallbackFootnoteNumbers.add(number);
        }
        notes.push({ id, number, note });
        return [registerInlineLink(`<sup><a id="preview-note-ref-${id}" href="#preview-footnote-${id}" aria-label="Footnote ${number}">${number}</a></sup>`)];
      }
    }
    if (node.name === 'hr') {
      changed = true;
      return [{ html: '<hr class="seo-preview-scene-break" aria-label="Scene break">' }];
    }
    if (node.name === 'img') {
      const description = decodePreviewText(node.attribs.alt ?? '').trim();
      if (description) {
        changed = true;
        return [{ html: `<p class="seo-preview-illustration"><strong>Illustration:</strong> <bdi dir="auto">${h(description)}</bdi></p>` }];
      }
      if (node.attribs.src?.trim() && !Object.hasOwn(node.attribs, 'alt')) {
        changed = true;
        return [{ html: '<p class="seo-preview-illustration">Illustration not shown in this preview.</p>' }];
      }
      return [];
    }
    if (node.name === 'code' && (notes || linkLabel)) {
      const code = node.children.map(codeText).join('');
      if (!code.trim()) return [];
      changed = true;
      return [registerInlineLink(`<code class="seo-preview-inline-code" dir="ltr">${h(code)}</code>`)];
    }
    const emphasisTag = emphasisTags.get(node.name);
    if (emphasisTag && (notes || linkLabel)) {
      const children = node.children.flatMap(child => project(child, notes, linkLabel, keepLinkBreaks));
      if (!children.length || !children.every(part => typeof part === 'string') ||
          /<\/?(?:p|h[1-6]|div|li|blockquote)\b|\n\s*\n/i.test(children.join(''))) return children;
      changed = true;
      return [registerInlineLink(`<${emphasisTag}>`), ...children, registerInlineLink(`</${emphasisTag}>`)];
    }
    if (notes && node.name === 'a' && !node.children.some(containsSpoiler)) {
      const href = previewLinkHref(node.attribs.href);
      const label = href && plainText(node.children.flatMap(child => project(child, undefined, true, true)).filter(part => typeof part === 'string').join(''));
      const formattedLabel = label && paragraphOptions.formatText(label);
      if (formattedLabel && plainText(formattedLabel)) {
        changed = true;
        // Unlike a chapter bookmark, a deliberately new-tab external
        // reference should not replace the chapter the reader has open.
        const opensNewTab = node.attribs.target?.trim().toLowerCase() === '_blank'
          && !Object.hasOwn(node.attribs, 'download') && /^https?:\/\//i.test(href)
          && new URL(href).origin !== SITE_ORIGIN;
        const newTabAttrs = opensNewTab ? ' target="_blank" rel="noopener noreferrer"' : '';
        const newTabNote = opensNewTab ? '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false" class="inline-block align-baseline"><path d="M2 10L10 2M5 2h5v5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><span class="sr-only"> (opens in a new tab)</span>' : '';
        // Keep a footnote inside a marked passage as a separate control,
        // rather than rendering its number as part of the surrounding link.
        const noteRefs = node.children.flatMap(linkedFootnotes).flatMap(child => project(child, notes));
        return [registerInlineLink(`<a class="seo-preview-inline-link" href="${h(href)}" dir="auto"${newTabAttrs}>${formattedLabel}${newTabNote}</a>`), ...noteRefs];
      }
    }
    // Preserve the editor's known atmosphere boundaries without applying
    // the scripted, page-wide mood effect to the public HTML fallback.
    const mood = node.name === 'div' && node.attribs['data-mood'];
    if (['romantic', 'tense', 'melancholy', 'triumphant', 'eerie', 'serene'].includes(mood)) {
      const body = renderChunks(node.children.flatMap(child => project(child, notes)));
      if (!body) return [];
      changed = true;
      return [{ html: `<div class="seo-preview-mood" data-mood="${mood}">${body}</div>` }];
    }
    if (node.name === 'blockquote') {
      changed = true;
      const citation = Object.hasOwn(node.attribs, 'data-pullquote')
        ? node.children.find(child => child.type === 'tag' && child.name === 'cite') : undefined;
      const body = renderChunks(node.children.filter(child => child !== citation).flatMap(part => project(part, notes)));
      const attribution = citation && plainText(citation.children.flatMap(child => project(child, notes)).filter(part => typeof part === 'string').join(''));
      const visibleAttribution = attribution && paragraphOptions.formatText(attribution);
      const direction = node.attribs.dir?.trim().toLowerCase();
      const dir = direction === 'rtl' || direction === 'ltr' ? direction : 'auto';
      const quote = body ? `<blockquote class="seo-preview-quote" dir="${dir}">${body}</blockquote>` : '';
      const html = visibleAttribution && plainText(visibleAttribution) ? `<figure class="seo-preview-pullquote">${quote}<figcaption dir="auto"><cite>${visibleAttribution}</cite></figcaption></figure>` : quote;
      return html ? [{ html }] : [];
    }
    if (node.name === 'ol' || node.name === 'ul') {
      changed = true;
      const tag = node.name;
      let direction = '';
      for (let list = node; list; list = list.parent) {
        if (list.name !== 'ol' && list.name !== 'ul') continue;
        const authored = list.attribs.dir?.trim().toLowerCase();
        if (authored === 'rtl' || authored === 'ltr') {
          direction = authored;
          break;
        }
      }
      const dir = direction ? ` dir="${direction}"` : '';
      const items = node.children.filter(child => child.type === 'tag' && child.name === 'li').map(child => {
        const value = tag === 'ol' ? authoredOrdinal(child.attribs.value, 'value') : '';
        return `<li${value}${dir ? '' : ' dir="auto"'}>${renderChunks(child.children.flatMap(part => project(part, notes)))}</li>`;
      }).join('');
      if (!items) return [];
      const start = tag === 'ol' ? authoredOrdinal(node.attribs.start, 'start') : '';
      const reversed = tag === 'ol' && Object.hasOwn(node.attribs, 'reversed') ? ' reversed' : '';
      const markerTypes = { A: 'upper-alpha', a: 'lower-alpha', I: 'upper-roman', i: 'lower-roman' };
      const type = node.attribs.type;
      const hasMarkerType = tag === 'ol' && Object.hasOwn(markerTypes, type);
      const markerClass = hasMarkerType ? ' seo-preview-list-' + markerTypes[type] : '';
      const markerAttribute = hasMarkerType ? ` type="${type}"` : '';
      return [{ html: `<${tag} class="seo-preview-list${markerClass}"${dir}${markerAttribute}${start}${reversed}>${items}</${tag}>` }];
    }
    if (node.name === 'table') {
      changed = true;
      const caption = node.children.find(child => child.type === 'tag' && child.name === 'caption');
      const captionId = caption && caption.children.map(codeText).join('').trim() ? `preview-table-caption-${++captionSequence}` : '';
      const content = node.children.filter(child => child !== caption || captionId).map(child => tableMarkup(child, notes, child === caption ? captionId : '')).join('');
      if (!content) return [];
      const label = captionId ? '' : ' aria-label="Chapter table"';
      const regionLabel = captionId ? ` aria-labelledby="${captionId}"` : ' aria-label="Table in chapter preview"';
      const direction = node.attribs.dir?.trim().toLowerCase();
      // The scrollport and its table must start from the same reading edge.
      const dir = direction === 'rtl' || direction === 'ltr' ? ` dir="${direction}"` : '';
      return [{ html: `<div class="seo-preview-table"${dir} tabindex="0" role="region"${regionLabel}><table${label}>${content}</table></div>` }];
    }
    if (node.name === 'pre') {
      changed = true;
      const code = node.children.map(codeText).join('');
      // Preserve the writing direction of authored letters/verse while
      // keeping ordinary code left-to-right by default.
      const direction = node.attribs.dir?.trim().toLowerCase();
      const dir = direction === 'rtl' || direction === 'auto' ? direction : 'ltr';
      return code.trim() ? [{ html: `<pre dir="${dir}"><code>${h(code)}</code></pre>` }] : [];
    }
    if (/^h[1-6]$/.test(node.name)) {
      changed = true;
      // Keep author links and note controls in headings just as in prose.
      const headingText = child => {
        // Carry hard breaks through the plain-text label normalization.
        if (child.type === 'tag' && child.name === 'br') return [registerInlineLink('<br>')];
        // The link projector already emits a nested footnote as a separate control.
        if (child.type !== 'tag' || isInlineSpoiler(child)
            || isFootnoteNode(child) || child.name === 'a') return project(child, notes);
        const parts = child.children.flatMap(headingText);
        const mark = emphasisTags.get(child.name);
        return mark && parts.length && parts.every(part => typeof part === 'string')
          ? [registerInlineLink(`<${mark}>`), ...parts, registerInlineLink(`</${mark}>`)]
          : parts;
      };
      const label = plainText(node.children.flatMap(headingText).filter(part => typeof part === 'string').join(''));
      const formattedHeading = paragraphOptions.formatText(label);
      if (!plainText(formattedHeading)) return [];
      const heading = node.name === 'h1' ? 'h2' : node.name;
      const anchor = manuscriptTargetByNode.get(node);
      const focusTarget = anchor ? ` id="${anchor}" tabindex="-1"` : '';
      return [{ html: `<${heading} class="seo-manuscript-heading" dir="auto"${focusTarget}>${formattedHeading}</${heading}>` }];
    }
    if (node.name === 'details') {
      changed = true;
      const summary = node.children.find(child => child.type === 'tag' && child.name === 'summary');
      // Keep inline emphasis without putting nested links or controls inside the toggle.
      const label = summary && plainText(summary.children.flatMap(child => project(child, undefined, true)).filter(part => typeof part === 'string').join(''));
      const formattedLabel = label && paragraphOptions.formatText(label);
      const sectionNotes = [];
      const authoredBody = node.children.filter(child => child !== summary);
      const body = authoredBody.flatMap(child => project(child, sectionNotes));
      const hasLabel = formattedLabel && plainText(formattedLabel);
      const renderedBody = renderChunks(body);
      const onlyWithheldSpoilers = authoredBody.some(containsSpoiler) && authoredBody.every(isOnlySpoilerOrSpacing);
      if (onlyWithheldSpoilers) {
        const heading = hasLabel ? `<strong><bdi dir="auto">${formattedLabel}</bdi></strong><br>` : '';
        return [{ html: `<p>${heading}This section is hidden in the preview to avoid spoilers.</p>` }];
      }
      // The excerpt can end after a summary, before its collapsible body.
      if (!renderedBody) return hasLabel
        ? [{ html: `<p><strong><bdi dir="auto">${formattedLabel}</bdi></strong><br>This section isn’t included in the preview.</p>` }]
        : [];
      const open = Object.hasOwn(node.attribs, 'open') ? ' open' : '';
      // The summary remains a single native toggle. Preserve its authored
      // destinations as separate links once the disclosure is opened.
      const summaryAnchors = child => child.type !== 'tag' || isInlineSpoiler(child) ? []
        : child.name === 'a' ? (previewLinkHref(child.attribs.href) && !child.children.some(containsSpoiler) ? [child] : [])
        : child.children.flatMap(summaryAnchors);
      const projectedSummaryAnchors = new Set();
      const summaryLinks = summary ? renderChunks(summary.children.flatMap(summaryAnchors).flatMap(child => {
        const label = plainText(child.children.flatMap(item => project(item, undefined, true)).filter(part => typeof part === 'string').join(''));
        if (!label) return [];
        projectedSummaryAnchors.add(child);
        return project(child, sectionNotes);
      })) : '';
      const references = summaryLinks ? `<div><p>Links from this section heading:</p>${summaryLinks}</div>` : '';
      // Footnote controls must not sit inside the summary toggle. Keep
      // visible notes even if their surrounding link points beyond the
      // excerpt, but don't duplicate notes from projected links.
      const summaryFootnotes = child => child.type !== 'tag' || isInlineSpoiler(child)
        || projectedSummaryAnchors.has(child) || (child.name === 'a' && child.children.some(containsSpoiler))
        ? [] : isFootnoteNode(child) ? [child] : child.children.flatMap(summaryFootnotes);
      const summaryNoteRefs = summary ? summary.children.flatMap(summaryFootnotes)
        .flatMap(child => project(child, sectionNotes)).filter(part => typeof part === 'string') : [];
      const headingNotes = summaryNoteRefs.length ? renderChunks(['Footnotes for this heading: ', ...summaryNoteRefs]) : '';
      return [{ html: `<details${open}><summary dir="auto">${hasLabel ? formattedLabel : 'More details'}</summary>${references}${headingNotes}${renderedBody}${renderNotes(sectionNotes)}</details>` }];
    }
    if (node.name === 'br') return [keepLinkBreaks ? registerInlineLink('<br>') : '<br>'];
    const chunks = node.children.flatMap(child => project(child, notes, linkLabel, keepLinkBreaks));
    if (node.name === 'p' && notes) {
      const direction = node.attribs.dir?.trim().toLowerCase();
      const anchor = manuscriptTargetByNode.get(node);
      if (chunks.every(chunk => typeof chunk === 'string')) {
        if (anchor || direction === 'rtl' || direction === 'ltr') {
          const html = paragraphs(chunks.join(''), { ...paragraphOptions, direction });
          if (html) {
            changed = true;
            return [{ html: anchor ? html.replace('>', ` id="${anchor}" tabindex="-1">`) : html }];
          }
        }
      } else if (anchor) {
        // An illustrated paragraph becomes several blocks in the preview. Keep
        // the jump target on their wrapper instead of dropping it.
        const html = renderChunks(chunks);
        const dir = direction === 'rtl' || direction === 'ltr' ? ` dir="${direction}"` : '';
        if (html) {
          changed = true;
          return [{ html: `<div id="${anchor}" tabindex="-1"${dir}>${html}</div>` }];
        }
      }
    }
    if (/^(?:p|h[1-6]|div|li|blockquote)$/.test(node.name)) chunks.push('</' + node.name + '>');
    return chunks;
  };
  const notes = [];
  const chunks = tree.flatMap(node => project(node, notes));
  const html = changed ? renderChunks(chunks) + renderNotes(notes) : paragraphs(source, { preserveLines: true, preserveHardBreaks: true });
  return { html, passageTarget: passageTarget && html.includes(`id="${passageTarget}"`) ? passageTarget : '' };
};
const visibleCatalogLabel = value => plainText(value.replaceAll('<', '&lt;'))
  ? catalogDisplayLabel(value).trim() : '';
const links = (values, kind, anchorClass = '', currentValue = '') => [...new Set(catalogTextValues(values).map(value => value.trim()))]
  .flatMap(value => {
    const label = visibleCatalogLabel(value);
    if (!label) return [];
    if (value === currentValue) return [`<span dir="auto" aria-current="true" class="min-w-0 self-center font-semibold">${h(label)}</span>`];
    return [`<a dir="auto"${anchorClass ? ` class="${h(anchorClass)}"` : ''} href="/${kind}/${segment(value)}">${h(label)}</a>`];
  }).join(' ');
const cardByline = (book, currentAuthorId) => {
  const author = publicBookAuthor(book);
  const id = author?.id;
  const name = publicAuthorProfileName(author, '');
  return name && id && id !== currentAuthorId ? `<a dir="auto" href="${authorPath(id)}">${h(name)}</a>` : `<span dir="auto">${h(name || 'Author unavailable')}</span>`;
};
const storyByline = (book, prefix = 'By ', keepStoryContext = false) => {
  const author = publicBookAuthor(book);
  const name = publicAuthorProfileName(author, '');
  if (!name) return 'Author unavailable';
  const storyContext = keepStoryContext ? '?' + new URLSearchParams({ fromStory: book.id }) : '';
  return prefix + (author.id ? `<a dir="auto" href="${h(authorPath(author.id) + storyContext)}">${h(name)}</a>` : `<bdi dir="auto">${h(name)}</bdi>`);
};
const bookDisplayTitle = book => plainText(publicBookTitle(book).replaceAll('<', '&lt;')) || 'Untitled story';
const publicCover = (book, { decorative = false } = {}) => {
  const source = safeImage(book.coverUrl);
  if (source === DEFAULT_IMAGE) return `<span class="seo-missing-cover"${decorative ? ' aria-hidden="true"' : ''}>No cover available</span>`;
  return `<img src="${h(source)}" alt="${decorative ? '' : h(`Cover of ${bookDisplayTitle(book)}`)}" width="${decorative ? 200 : 240}" height="${decorative ? 300 : 360}"${decorative ? ' loading="lazy"' : ''}>`;
};
// A comparison such as 3 < 5 is plain authored prose, not an HTML tag.
const authoredProseSource = value => typeof value === 'string' ? value.replace(/<(?=[\s\d=]|$)/g, '&lt;') : '';
const synopsisPunctuation = new Set([0x00a0, 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2026]);
const cardSynopsisText = value => excerpt(authoredProseSource(value).replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (reference, digits) => {
  // Only restore common typography in legacy print imports. A double-escaped
  // literal reference stays literal; encoded angles must not become tags.
  const hexadecimal = digits[0].toLowerCase() === 'x';
  const codePoint = Number.parseInt(hexadecimal ? digits.slice(1) : digits, hexadecimal ? 16 : 10);
  return synopsisPunctuation.has(codePoint) ? String.fromCodePoint(codePoint) : reference;
}));
const cardSynopsis = book =>
  cardSynopsisText(book.summary) || cardSynopsisText(book.description) || 'No synopsis available.';
const bookCards = (books, { firstStoryId = '', currentAuthorId = '', currentGenre = '' } = {}) => `<div class="seo-book-grid">${books.map((book, index) => `<article><a${index === 0 && firstStoryId ? ` id="${h(firstStoryId)}" class="scroll-mt-24"` : ''} href="${bookPath(book.id)}">${publicCover(book, { decorative: true })}<h2 dir="auto">${h(bookDisplayTitle(book))}</h2></a>${book.ageRating === 'TEEN_13' ? '<div><span class="age-rating-badge age-rating-teen_13">Teen 13+</span></div>' : ''}${cardByline(book, currentAuthorId)}<p dir="auto">${h(cardSynopsis(book))}</p><div class="seo-tags">${links(book.genres, 'genre', '', currentGenre)}</div></article>`).join('')}</div>`;
const portfolioPath = (route, page, { shelfPreview = false, retry = false } = {}) => {
  const params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  if (shelfPreview) params.set('preview', 'shelves');
  if (retry) params.set('retry', '1');
  return route.path + (params.size ? '?' + params : '');
};
const pagination = (route, data, jumpId = '', shelfPreview = false) => {
  const hasPrevious = route.page > 1;
  const hasNext = (data.hasMore === true || data.hasMore === 'true') && route.page < 100000;
  const canCheckNextPage = (route.kind === 'catalog' || route.kind === 'author') && route.page < 100000 && data.books.length > 0
    && ![true, false, 'true', 'false'].includes(data.hasMore);
  if (!hasPrevious && !hasNext && !canCheckNextPage) return '';
  const storyListTarget = route.kind === 'author' ? '#author-published-stories' : '';
  const previous = hasPrevious ? `<a rel="prev" href="${h(portfolioPath(route, route.page - 1, { shelfPreview }))}${storyListTarget}">Previous page</a>` : '';
  const nextPath = h(portfolioPath(route, route.page + 1, { shelfPreview })) + storyListTarget;
  const next = hasNext ? `<a rel="next" href="${nextPath}">Next page</a>` : canCheckNextPage
    ? `<a href="${nextPath}" aria-describedby="catalogue-end-unconfirmed">Check page ${(route.page + 1).toLocaleString('en')}</a>` : '';
  const unknownEnd = canCheckNextPage ? `<p id="catalogue-end-unconfirmed">${route.kind === 'author' ? 'The end of this author’s story list hasn’t been confirmed.' : 'The end of this collection hasn’t been confirmed.'}</p>` : '';
  const first = route.kind === 'catalog' && route.page > 2
    ? `<a href="${h(route.path)}">First page</a>` : '';
  return `${unknownEnd}<nav class="seo-pagination${jumpId ? ' scroll-mt-24' : ''}" aria-label="Pagination"${jumpId ? ` id="${jumpId}" tabindex="-1"` : ''}>${previous}<strong aria-current="page">Page ${route.page.toLocaleString('en')}</strong>${next}${first}</nav>`;
};
const publishedChapterAnchor = id => `published-chapter-${segment(id)}`;
const chapterDisplayTitle = (chapter, index, numberUnconfirmed) => {
  const authoredTitle = typeof chapter.title === 'string' && chapter.title.trim()
    ? plainText(publicChapterTitle(chapter, index).replaceAll('<', '&lt;')) : '';
  return authoredTitle || (numberUnconfirmed ? 'Untitled chapter' : `Chapter ${(index + 1).toLocaleString('en')}`);
};
const chapterAuthQuery = (book, chapter, returnParagraph) => {
  const query = new URLSearchParams({ returnChapter: chapterPath(book.id, chapter.id) });
  if (Number.isSafeInteger(returnParagraph) && returnParagraph >= 0) query.set('returnParagraph', String(returnParagraph));
  return query;
};
const readerGate = (book, chapters, chapter, locked, previewUnavailable, listedTitle, returnParagraph, completedStoryEnding, latestPublishedChapter) => {
  const returnQuery = chapterAuthQuery(book, chapter, returnParagraph);
  const signIn = '/auth?' + returnQuery;
  returnQuery.set('view', 'signup');
  const signUp = '/auth?' + returnQuery;
  const availablePreview = locked ? chapters.find(item => item.access === 'PREVIEW') : undefined;
  return `<section class="reader-sign-in-gate" aria-labelledby="reader-sign-in-heading"><p>Continue reading on WordWeft</p><h2 id="reader-sign-in-heading" tabindex="-1">${locked || previewUnavailable ? 'Sign in to read this chapter' : 'Sign in to keep reading'}</h2><p>${locked ? `Continue <bdi dir="auto">${h(bookDisplayTitle(book))}</bdi> by signing in. You’ll return to this chapter after signing in.` : previewUnavailable ? 'Sign in to read the full chapter. You’ll return to this chapter after signing in.' : completedStoryEnding
    ? 'Sign in to finish the final chapter. You’ll return to this chapter after signing in.'
    : latestPublishedChapter
      ? 'Sign in to finish the latest published chapter. You’ll return to this chapter after signing in.'
      : 'Sign in to finish this chapter and continue through the story. You’ll return to this chapter after signing in.'}</p><noscript><p>Enable JavaScript to sign in or create an account. You can read chapter previews without it.</p></noscript><p><a href="${h(signIn)}">Sign in</a> <a href="${h(signUp)}">Create account</a></p>${availablePreview ? `<a class="seo-chapter-jump" href="${chapterPath(book.id, availablePreview.id)}"><span>Read the preview of another chapter: <bdi dir="auto">${h(listedTitle(availablePreview, chapters.indexOf(availablePreview)))}</bdi></span></a>` : ''}${completedStoryEnding ? '<a class="seo-chapter-jump" href="/category">Find your next story</a>' : ''}</section>`;
};

const warningRow = (label, values) => {
  const warnings = [...new Set(catalogTextValues(values).map(value => {
    const label = value.trim();
    return Object.hasOwn(contentWarningLabels, label) ? contentWarningLabels[label] : plainText(label.replaceAll('<', '&lt;'));
  }).filter(Boolean))];
  return warnings.length ? `<div><strong>${label}</strong> ${warnings.map(warning => `<bdi dir="auto">${h(warning)}</bdi>`).join(', ')}</div>` : '';
};
const readerAuthorNotes = (storyNote, chapterNote) => {
  const story = paragraphs(authoredProseSource(storyNote), { preserveLines: true });
  const chapter = paragraphs(authoredProseSource(chapterNote), { preserveLines: true });
  const note = (label, content) => content ? `<div><strong>${label}</strong>${content}</div>` : '';
  if (story && story === chapter) return note('Story and chapter note', story);
  return note('Story note', story) + note('Chapter note', chapter);
};


const catalogueResultsStart = 'seo-catalogue-first-story';
const searchGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const chapterPreviewRetryTail = (phase, passageIndex) => {
  const query = new URLSearchParams();
  if (passageIndex !== null) query.set('paragraph', String(passageIndex));
  query.set('previewRetry', phase === '1' ? '2' : '1');
  return '?' + query + '#chapter-preview';
};

export function renderPublicBody(route, data, { linkedPassageIndex = null, discussionRequested = false, reviewsRequested = false, chaptersRequested = false, storyGuideTab = null, featuredOrigin = null, shelfPreviewRequested = false, previewRetryPhase = null } = {}) {
  if (route.kind === 'catalog') {
    const genre = route.value ? `<bdi dir="auto">${h(catalogDisplayLabel(route.value))}</bdi>` : '';
    const label = genre ? (route.filter === 'tag' ? `Stories tagged ${genre}` : `${genre} stories`) : 'Stories and novels';
    const lead = genre
      ? route.filter === 'tag' ? `Explore published stories tagged ${genre} on WordWeft.` : `Read stories in ${genre} on WordWeft.`
      : h(metadataFor(route, data).description);
    const retryPath = route.path + (route.page > 1 ? `?page=${route.page}` : '');
    const retryMissing = data.incompleteStories ? `<p id="seo-catalogue-partial" role="status">Some stories on this page could not be shown.</p><p><a class="seo-chapter-jump" href="${h(retryPath)}" aria-describedby="seo-catalogue-partial">Retry missing stories</a></p>` : '';
    // On long partial pages, don't make readers go back above the whole
    // grid to recover the missing titles after browsing to the end.
    // Retrying from below the cards should load fresh results and let the
    // reader start at the refreshed list, not above the catalogue intro.
    const freshResultRetry = data.catalogRetryQuery === '1' ? '2' : '1';
    const endRetryPath = retryPath + (route.page > 1 ? '&retry=' : '?retry=') + freshResultRetry + '#' + catalogueResultsStart;
    const retryAtEnd = data.incompleteStories && data.books.length >= 8
      ? `<p><a class="seo-chapter-jump" href="${h(endRetryPath)}" aria-describedby="seo-catalogue-partial">Retry missing stories on this page</a></p>`
      : '';
    const isBrowseHome = route.path === '/category' && route.page === 1;
    const browseAll = genre ? '<p><a class="seo-chapter-jump" href="/category">Browse all stories</a></p>' : '';
    // The HTML-first catalogue has no interactive filter menu. Provide
    // routes for genres represented in these results without guessing counts.
    const pageGenres = isBrowseHome ? [...new Set(data.books.flatMap(book => catalogTextValues(book.genres)).filter(visibleCatalogLabel))].slice(0, 8) : [];
    const backToGenres = pageGenres.length > 1 && data.books.length >= 8 && !data.incompleteStories
      ? '<p><a class="seo-chapter-jump" href="#seo-catalogue-genres">Back to genres on this page</a></p>' : '';
    const genreShortcuts = pageGenres.length > 0
      ? `<nav class="seo-tags" aria-labelledby="seo-catalogue-genres"><h2 id="seo-catalogue-genres" tabindex="-1" class="scroll-mt-24">Genres on this page</h2>${links(pageGenres, 'genre', 'seo-chapter-jump')}</nav>`
      : '';
    const pageControlsId = data.books.length >= 8 ? 'seo-catalogue-page-controls' : '';
    const pageControls = pagination(route, data, pageControlsId);
    const jumpToPageControls = pageControlsId && pageControls
      ? `<noscript><p><a class="seo-chapter-jump" href="#${pageControlsId}">Jump to page controls</a></p></noscript>` : '';
    return wrapPublic(`<header class="seo-hero"><p class="ww-page-eyebrow">Read online</p><h1>${label}${route.page > 1 ? ` <span class="block text-xl font-semibold tracking-normal">Page ${route.page.toLocaleString('en')}</span>` : ''}</h1><p>${lead}</p><p>Browse published stories, meet their authors, and find a chapter to begin.</p>${browseAll}${jumpToPageControls}</header>${retryMissing}${genreShortcuts}${bookCards(data.books, { firstStoryId: catalogueResultsStart, currentGenre: route.filter === 'genre' ? route.value : '' })}${data.books.length ? '' : '<p>There are no published stories here yet.</p><p><a class="seo-chapter-jump" href="/features#feature-reader-heading">See a reading example</a></p>'}${retryAtEnd}${pageControls}${backToGenres}`, isBrowseHome ? route.path : undefined, !isBrowseHome ? '/category' : undefined);
  }
  if (route.kind === 'author') {
    const exitPreviewPath = portfolioPath(route, route.page);
    const retryPath = portfolioPath(route, route.page, { shelfPreview: shelfPreviewRequested });
    const retryPortfolio = `<a class="seo-chapter-jump" href="${h(retryPath)}">Retry published stories</a>`;
    // Keep a partial-list retry at the list while forcing a new request.
    const retryPartialPath = portfolioPath(route, route.page, { shelfPreview: shelfPreviewRequested, retry: !data.portfolioRetryQuery }) + '#author-published-stories';
    const previousPortfolio = route.page > 2
      ? `<a class="seo-chapter-jump" rel="prev" href="${h(portfolioPath(route, route.page - 1, { shelfPreview: shelfPreviewRequested }))}#author-published-stories">Previous: page ${h((route.page - 1).toLocaleString())}</a>`
      : '';
    const recoveryActions = route.page > 1
      ? `<div class="seo-story-actions">${retryPortfolio}${previousPortfolio}<a class="seo-chapter-jump" href="${h(portfolioPath(route, 1, { shelfPreview: shelfPreviewRequested }))}#author-published-stories">Go to first page of stories</a></div>`
      : retryPortfolio;
    const portfolio = data.portfolioUnavailable
      ? `<p>${data.portfolioWrongPage ? 'WordWeft returned a different page. Retry to load the requested stories.' : data.portfolioEmptyUnconfirmed ? 'WordWeft couldn’t confirm whether this page has published stories.' : 'Published stories couldn’t be loaded.'}</p>${recoveryActions}`
      : data.books.length
        ? (data.incompleteStories ? `<p role="status">Some published stories couldn’t be shown.</p><a class="seo-chapter-jump" href="${h(retryPartialPath)}">Retry missing stories</a>` : '') + bookCards(data.books, { currentAuthorId: route.id })
        : '<p>No published stories are visible here.</p><p>This view only shows stories with chapters available to guest readers.</p><a class="seo-chapter-jump" href="/category">Browse other stories</a>';
    const shelfPreviewFallback = shelfPreviewRequested
      ? `<noscript><aside class="seo-content-notes" aria-labelledby="seo-shelf-preview-help"><h2 id="seo-shelf-preview-help">Public shelf preview needs JavaScript</h2><p>Enable JavaScript and reload to preview public shelves.${data.portfolioUnavailable ? ' This author’s story list could not be confirmed.' : data.books.length ? ' You can still browse this author’s published stories.' : ' There are no published stories to browse on this profile.'}</p><a class="seo-chapter-jump" href="${h(exitPreviewPath)}#author-published-stories">Exit shelf preview</a>${!data.portfolioUnavailable && !data.books.length ? ' <a class="seo-chapter-jump" href="/category">Browse other stories</a>' : ''}</aside></noscript>`
      : '';
    const bioSource = authoredProseSource(data.author.bio);
    const longBio = plainText(bioSource).length > 300;
    const jumpToStories = longBio && (data.portfolioUnavailable || data.books.length)
      ? `<a class="seo-chapter-jump" href="#author-published-stories">${data.portfolioUnavailable ? 'Jump to story loading options' : 'Jump to published stories'}</a>`
      : '';
    const authorHeading = `<h1><bdi dir="auto">${h(publicAuthorProfileName(data.author))}</bdi></h1>`;
    const portraitValue = typeof data.author.avatarUrl === 'string' ? data.author.avatarUrl.trim() : '';
    const portraitSource = /^(?:https?:\/\/|\/(?!\/))/i.test(portraitValue) ? safeImage(portraitValue) : DEFAULT_IMAGE;
    const identity = portraitSource === DEFAULT_IMAGE ? authorHeading
      : `<div class="seo-author-identity"><img src="${h(portraitSource)}" alt="" width="56" height="56" decoding="async" referrerpolicy="no-referrer">${authorHeading}</div>`;
    const bio = paragraphs(bioSource, { preserveLines: true });
    const confirmedEmptyBeforeBio = route.page === 1 && longBio && !shelfPreviewRequested && !data.portfolioUnavailable && !data.books.length;
    const storiesHeading = `<h2 id="author-published-stories" class="scroll-mt-24" tabindex="-1">Published stories${route.page > 1 || (!data.portfolioUnavailable && (data.hasMore === true || data.hasMore === 'true')) ? ` · Page ${route.page.toLocaleString('en')}` : ''}</h2>`;
    const stories = storiesHeading + portfolio + (data.portfolioUnavailable ? '' : pagination(route, data, '', shelfPreviewRequested));
    const body = confirmedEmptyBeforeBio
      ? `<section aria-labelledby="author-published-stories">${stories}</section><section aria-label="About the author">${bio}</section>`
      : stories;
    return wrapPublic(`<header class="seo-hero"><p class="ww-page-eyebrow">Author on WordWeft</p>${identity}${shelfPreviewFallback}${jumpToStories}${confirmedEmptyBeforeBio ? '' : bio}</header>${body}`);
  }
  const book = data;
  const published = publicChapters(book).filter(item => typeof item.id === 'string' && item.id.trim());
  const seenChapterIds = new Set();
  const chapters = published.filter(chapter => {
    if (seenChapterIds.has(chapter.id)) return false;
    seenChapterIds.add(chapter.id);
    return true;
  });
  const incompleteChapterList = chapters.length !== published.length || book.chapters.some(row => !row
    || typeof row.id !== 'string' || !row.id.trim()
    || !['published', 'draft', 'scheduled'].includes(row.status));
  const listedTitle = (item, position) => chapterDisplayTitle(item, position, incompleteChapterList);
  if (route.kind === 'chapter') {
    const chapter = chapters.find(ch => ch.id === route.chapterId), index = chapters.indexOf(chapter);
    const warningRows = warningRow('Story content notes:', book.contentWarnings) + warningRow('Chapter content notes:', chapter.contentWarnings);
    const contentNotes = warningRows + readerAuthorNotes(book.customDisclaimer, chapter.disclaimerNote);
    const preview = chapter.access === 'PREVIEW';
    const previewBody = preview ? chapterPreviewParagraphs(chapter.content, chapterPath(book.id, chapter.id), contentNotes ? null : linkedPassageIndex) : null;
    const previewText = previewBody?.html ?? '';
    // Retain only a guest excerpt target already confirmed by the preview.
    const returnParagraph = previewBody?.passageTarget ? linkedPassageIndex : null;
    const linkedPassageShortcut = previewBody?.passageTarget
      ? `<noscript><p><a class="seo-chapter-jump" href="#${previewBody.passageTarget}">Go to linked passage</a></p></noscript>` : '';
    // An opening scene break can fit while the first text block cannot.
    // Treat markup without readable text as an empty excerpt, not as reading.
    const previewReadable = Boolean(plainText(previewText) && !previewBody?.spoilersOnly);
    const linkedPassageFallback = linkedPassageIndex !== null && !discussionRequested && !previewBody?.passageTarget
      ? `<noscript><p class="seo-reader-chapter-list-status">${previewReadable ? 'This preview couldn’t open the linked passage. You can read the available excerpt below.' : 'The linked passage isn’t shown here. See the reading options below.'}</p></noscript>`
      : '';
    const previewUnavailable = preview && !previewReadable;
    const latestPublishedChapter = !incompleteChapterList && index === chapters.length - 1;
    const completedStoryEnding = preview && !previewUnavailable && latestPublishedChapter
      && typeof book.readingStatus === 'string' && book.readingStatus.trim().toLowerCase() === 'completed';
    const longPreview = Boolean(previewReadable && Number.isSafeInteger(chapter.previewWordCount) && chapter.previewWordCount >= 120);
    const longContentNotes = plainText(contentNotes).length > 300;
    const longLockedNotes = !preview && longContentNotes;
    // The preview service keeps at least one word private. For a one-word
    // chapter an empty excerpt is deliberate, not a failed preview request.
    const tooShortToExcerpt = previewUnavailable && chapter.previewWordCount === 0 && chapter.fullWordCount === 1;
    // A successful excerpt can have zero words when it opens with an
    // indivisible block (for example, a table that would exceed the budget).
    const knownEmptyExcerpt = previewUnavailable && chapter.previewWordCount === 0
      && Number.isSafeInteger(chapter.fullWordCount) && chapter.fullWordCount > 1;
    const canRetryPreview = previewUnavailable && !previewBody?.spoilersOnly && !tooShortToExcerpt && !knownEmptyExcerpt;
    // A shared discussion link must not imply the guest preview is the discussion.
    const discussionReadingTarget = previewReadable || canRetryPreview
      ? contentNotes ? 'seo-discussion-content-notes' : 'seo-discussion-preview'
      : 'reader-sign-in-heading';
    const discussionFallback = discussionRequested
      ? `<noscript><aside class="seo-content-notes" aria-labelledby="seo-discussion-preview-help"><h2 id="seo-discussion-preview-help">Chapter discussion needs JavaScript</h2><p>Enable JavaScript and reload to open this chapter’s discussion.</p><a class="seo-chapter-jump" href="#${discussionReadingTarget}">${previewReadable ? 'Read the preview instead' : canRetryPreview ? 'See preview recovery options' : 'See reading options'}</a></aside></noscript>`
      : '';
    const discussionReadingAttrs = (target, classes) => discussionRequested && discussionReadingTarget === target
      ? ` class="${classes} scroll-mt-24" id="${target}" tabindex="-1"` : ` class="${classes}"`;
    const previewPath = chapterPath(book.id, chapter.id);
    const previewRetryPath = previewPath + chapterPreviewRetryTail(previewRetryPhase, linkedPassageIndex);
    const previewAttrs = discussionRequested
      ? discussionReadingAttrs('seo-discussion-preview', 'seo-manuscript')
      : ' class="seo-manuscript scroll-mt-24" id="chapter-preview" tabindex="-1"';
    const emptyPreview = tooShortToExcerpt
      ? '<p>This chapter is too short to excerpt.</p>'
      : knownEmptyExcerpt ? '<p>This chapter doesn’t have a text excerpt.</p>'
      : `<p id="seo-preview-retry-status">${previewRetryPhase ? "The preview is still unavailable. You can retry again or sign in to read the full chapter." : "No preview text is available for this chapter."}</p><p><a class="seo-chapter-jump" aria-describedby="seo-preview-retry-status" href="${h(previewRetryPath)}">Retry preview</a></p>`;
    const jump = (position, label) => {
      const target = chapters[position];
      return target ? `<a href="${chapterPath(book.id, target.id)}"><span>${label}: <bdi dir="auto">${h(listedTitle(target, position))}</bdi>${target.access === 'PREVIEW' ? '' : ' · Sign in required'}</span></a>` : '';
    };
    const publicChapterUrl = SITE_ORIGIN + chapterPath(book.id, chapter.id);
    const nativeChapterShare = `<noscript><details class="mt-4 rounded-lg border border-current px-4"><summary class="min-h-11 cursor-pointer py-2 font-semibold underline underline-offset-4">Share this chapter</summary><p id="seo-chapter-share-help">Select and copy this public link to share the chapter without any bookmark or discussion details.</p><div class="pb-4"><label class="block text-sm">Public chapter address<textarea dir="ltr" rows="2" wrap="soft" spellcheck="false" class="mt-1 min-h-11 w-full resize-none rounded-md border border-current bg-transparent px-2 py-1 text-sm [overflow-wrap:anywhere]" aria-describedby="seo-chapter-share-help" readonly>${h(publicChapterUrl)}</textarea></label></div></details></noscript>`;
    const locateChapter = index > 0
      ? `<noscript class="seo-locate-chapter"><a class="seo-chapter-jump" href="${bookPath(book.id)}?tab=chapters#${segment(publishedChapterAnchor(chapter.id))}">Find this chapter in the list</a></noscript>` : '';
    return wrapPublic(`<a class="seo-reader-story-link" href="${bookPath(book.id)}"><span>Back to story: <bdi dir="auto">${h(bookDisplayTitle(book))}</bdi></span></a><header class="seo-hero"><p>${incompleteChapterList ? 'Chapter number unconfirmed' : `Chapter ${(index + 1).toLocaleString('en')}`} · ${storyByline(book, 'by ')}${book.ageRating === 'TEEN_13' ? ' <span class="age-rating-badge age-rating-teen_13 ml-2">Teen 13+</span>' : ''}</p><h1 dir="auto">${h(listedTitle(chapter, index))}</h1></header>${discussionFallback}${linkedPassageShortcut}${linkedPassageFallback}${longPreview || longLockedNotes ? `<noscript><p class="seo-preview-sign-in-shortcut"><a class="seo-chapter-jump" href="#reader-sign-in-heading">${longLockedNotes ? 'Jump past content notes to reading options' : 'Jump to sign in for this chapter'}</a></p></noscript>` : ''}${chapters.length > 1 || longPreview || (preview && longContentNotes) ? '<p><a class="seo-chapter-jump" href="#chapter-links">Jump to chapter links</a></p>' : ''}${contentNotes ? `<aside${discussionReadingAttrs('seo-discussion-content-notes', 'seo-content-notes')} aria-label="Content notes">${contentNotes}</aside>` : ''}${preview ? `<article${previewAttrs}>${previewReadable || previewBody?.spoilersOnly ? previewText : emptyPreview}</article>` : ''}${readerGate(book, chapters, chapter, !preview, previewUnavailable, listedTitle, returnParagraph, completedStoryEnding, latestPublishedChapter)}<nav id="chapter-links" tabindex="-1" class="seo-pagination" aria-label="Chapters">${incompleteChapterList ? '<p class="seo-reader-chapter-list-status">The chapter list is incomplete. The links below skip any chapters WordWeft couldn’t confirm.</p>' : ''}${jump(index - 1, incompleteChapterList ? 'Previous listed chapter' : 'Previous chapter')}${longPreview ? `<a href="${bookPath(book.id)}">Story overview</a>` : ''}<a href="${bookPath(book.id)}?tab=chapters#published-chapters">All chapters</a>${locateChapter}${jump(index + 1, incompleteChapterList ? 'Next listed chapter' : 'Next chapter')}</nav>${nativeChapterShare}`, undefined, undefined, '/auth?' + chapterAuthQuery(book, chapter, returnParagraph));
  }
  const storyWarning = warningRow('Story content notes:', book.contentWarnings);
  const storyDisclaimer = paragraphs(authoredProseSource(book.customDisclaimer), { preserveLines: true });
  const storyGuidance = storyWarning || storyDisclaimer
    ? `<aside class="seo-content-notes" aria-label="Story guidance">${storyWarning}${storyDisclaimer ? `<div><strong>Note from the author</strong>${storyDisclaimer}</div>` : ''}</aside>`
    : '';
  const startsWithPreview = chapters[0]?.access === 'PREVIEW';
  const openPreview = startsWithPreview ? undefined : chapters.find(chapter => chapter.access === 'PREVIEW');
  const previewNote = startsWithPreview ? '<p id="seo-story-preview-note" class="seo-story-preview-note">Start with the opening preview. Sign in to keep reading.</p>' : '';
  const startReading = chapters.length ? `<a class="seo-cta" href="${chapterPath(book.id, chapters[0].id)}"${startsWithPreview ? ' aria-describedby="seo-story-preview-note"' : ''}>${incompleteChapterList
    ? startsWithPreview ? 'Preview first listed chapter' : 'Open first listed chapter (sign-in required)'
    : startsWithPreview ? 'Start reading →' : 'First chapter: sign in required'}</a>` : '';
  const chapterListShortcut = '<noscript><a class="seo-chapter-jump" href="#published-chapters">Jump to published chapters</a></noscript>';
  const jumpToRequestedChapters = chaptersRequested && chapters.length ? chapterListShortcut : '';
  const jumpToChapters = !chaptersRequested && chapters.length > 1 ? chapterListShortcut : '';
  const previewLink = openPreview
    ? `<a class="seo-chapter-jump" href="${chapterPath(book.id, openPreview.id)}"><span>Read an open preview: <bdi dir="auto">${h(listedTitle(openPreview, chapters.indexOf(openPreview)))}</bdi></span></a>`
    : '';
  const readingActions = previewLink || jumpToChapters
    ? `<div class="seo-story-actions">${startReading}${previewLink}${jumpToChapters}</div>`
    : startReading;
  const status = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
  const statusLabel = status === 'ongoing' ? 'Ongoing' : status === 'hiatus' ? 'Hiatus' : status === 'completed' ? 'Completed' : 'Status unavailable';
  const summarySource = authoredProseSource(book.summary);
  const descriptionSource = authoredProseSource(book.description);
  const summary = paragraphs(summarySource, { preserveLines: true });
  const longOverviewReadingJump = !chaptersRequested && !reviewsRequested && storyGuideTab !== 'characters' && storyGuideTab !== 'story-bible'
    && chapters.length > 0 && plainText(summarySource).length > 320;
  const overviewReadingShortcut = longOverviewReadingJump
    ? `<noscript><p><a class="seo-chapter-jump" href="#seo-story-reading-options">${chapters.length === 1 ? 'Jump to reading options' : 'Skip synopsis to reading options'}</a></p></noscript>` : '';
  const readingOptions = storyGuidance + readingActions + previewNote;
  const overviewReadingOptions = longOverviewReadingJump
    ? '<section aria-labelledby="seo-story-reading-options"><h2 id="seo-story-reading-options" class="scroll-mt-24" tabindex="-1">Reading options</h2>' + readingOptions + '</section>'
    : readingOptions;
  const synopsis = summary ? `<section aria-labelledby="seo-story-synopsis"><h2 id="seo-story-synopsis">Synopsis</h2>${summary}</section>` : '';
  const description = plainText(descriptionSource) !== plainText(summarySource) ? paragraphs(descriptionSource, { preserveLines: true }) : '';
  const about = description ? `<section><h2>About this story</h2>${description}</section>` : '';
  const noSynopsis = !summary && !description ? '<p>No synopsis available.</p>' : '';
  const chapterCount = `${incompleteChapterList ? 'At least ' : ''}${chapters.length.toLocaleString('en')} published ${chapters.length === 1 ? 'chapter' : 'chapters'}`;
  const chapterList = incompleteChapterList ? 'ul' : 'ol';
  const chapterListNotice = incompleteChapterList
    ? '<p>Some chapters couldn’t be confirmed. This list shows the published chapters WordWeft could verify.</p>' : '';
  const categoryLabel = catalogDisplayLabel(book.category).trim() || 'Published on WordWeft';
  const reviewsFallback = reviewsRequested
    ? `<noscript><aside class="seo-content-notes" aria-labelledby="seo-story-reviews-heading"><h2 id="seo-story-reviews-heading">Reviews need JavaScript</h2><p>Enable JavaScript and reload this page to read reviews. You can still browse this story’s published chapters.</p><a class="seo-chapter-jump" href="${bookPath(book.id)}?tab=chapters#published-chapters">View published chapters</a></aside></noscript>`
    : '';
  const storyGuideLabel = storyGuideTab === 'characters' ? 'Character guide' : storyGuideTab === 'story-bible' ? 'Story Bible' : '';
  const storyGuideFallback = storyGuideLabel
    ? `<noscript><aside class="seo-content-notes" aria-labelledby="seo-story-guide-help"><h2 id="seo-story-guide-help">${storyGuideLabel} needs JavaScript</h2><p>Enable JavaScript and reload to open this guide. You can still browse this story’s published chapters.</p><a class="seo-chapter-jump" href="${bookPath(book.id)}?tab=chapters#published-chapters">View published chapters</a></aside></noscript>`
    : '';
  // New stories use their genres as tags when the writer doesn't enter tags.
  // Keep the visible genre links, and reserve this section for distinct tags.
  const storyGenreValues = new Set(catalogTextValues(book.genres));
  const storyTags = links(catalogTextValues(book.tags).filter(tag => !storyGenreValues.has(tag)), 'tag');
  const aiDisclosure = book.isAIGenerated === true
    ? ' <span class="age-rating-badge ml-2" title="This book contains AI-generated content or structure.">Contains AI Content</span>'
    : '';
  const titleFrequency = new Map();
  chapters.forEach((ch, index) => {
    const label = listedTitle(ch, index);
    titleFrequency.set(label, (titleFrequency.get(label) ?? 0) + 1);
  });
  const chapterLabelPrefix = (ch, index) => titleFrequency.get(listedTitle(ch, index)) > 1
    ? [`chapter-number-${segment(ch.id)}`, `${incompleteChapterList ? 'Listed item' : 'Chapter'} ${(index + 1).toLocaleString('en')}:`] : null;
  const featuredReturn = featuredOrigin === 'novels' || featuredOrigin === 'poems' || featuredOrigin === 'stories'
    ? `<noscript><p><a class="seo-chapter-jump" href="/#${segment(featuredBookAnchor(featuredOrigin, book.id))}">Back to featured ${featuredOrigin}</a></p></noscript>`
    : '';
  return wrapPublic(`${featuredReturn}<header class="seo-book-header">${publicCover(book)}<div><p class="ww-page-eyebrow" dir="auto">${h(categoryLabel)}</p><h1 dir="auto">${h(bookDisplayTitle(book))}</h1><p>${storyByline(book, 'By ', true)}</p>${overviewReadingShortcut}<p>${statusLabel} · ${chapterCount}</p><p>${h(book.ageRating === 'ALL_AGES' ? 'All ages' : book.ageRating === 'TEEN_13' ? 'Teen 13+' : 'Age rating unavailable')}${aiDisclosure}</p>${reviewsFallback}${storyGuideFallback}${jumpToRequestedChapters}<div class="seo-tags">${links(book.genres, 'genre')}</div>${synopsis}${noSynopsis}${overviewReadingOptions}</div></header>${about}${storyTags ? `<section class="seo-tags"><h2>Story tags</h2>${storyTags}</section>` : ''}<section><h2 id="published-chapters" tabindex="-1">Published chapters</h2>${chapterListNotice}<${chapterList} class="seo-chapters">${chapters.map((ch, index) => {
    const prefix = chapterLabelPrefix(ch, index);
    return `<li><a id="${h(publishedChapterAnchor(ch.id))}" href="${chapterPath(book.id, ch.id)}" aria-labelledby="${prefix ? h(prefix[0]) + ' ' : ''}chapter-title-${h(segment(ch.id))}" aria-describedby="chapter-access-${h(segment(ch.id))}"><span>${prefix ? `<span id="${h(prefix[0])}"${incompleteChapterList ? '' : ' class="sr-only"'}>${h(prefix[1])}</span> ` : ''}<bdi id="chapter-title-${h(segment(ch.id))}" dir="auto">${h(listedTitle(ch, index))}</bdi> <span id="chapter-access-${h(segment(ch.id))}" class="seo-chapter-access">${ch.access === 'PREVIEW' ? 'Preview' : 'Sign in to read'}</span></span></a></li>`;
  }).join('')}</${chapterList}></section>`);
}

export function documentHtml(template, meta, body, { noindex = false, persistNoindex = false } = {}) {
  return template.replace('<!--SEO_HEAD-->', renderHead(meta, noindex) + (persistNoindex ? '<meta name="ww-indexing-policy" content="noindex">' : '')).replace('<!--SEO_BODY-->', body);
}

const xml = (entries, index = false) => `<?xml version="1.0" encoding="UTF-8"?>\n<${index ? 'sitemapindex' : 'urlset'} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map(entry => `<${index ? 'sitemap' : 'url'}><loc>${h(SITE_ORIGIN + entry.path)}</loc>${entry.lastmod ? `<lastmod>${h(entry.lastmod)}</lastmod>` : ''}</${index ? 'sitemap' : 'url'}>`).join('')}</${index ? 'sitemapindex' : 'urlset'}>`;

export async function buildResponse({ url: input, host = '', template, staticBodies = {}, fetchJson, renderHome, preview = false }) {
  const url = new URL(input, SITE_ORIGIN), route = parseRoute(url.href);
  const noindex = preview || (!!host && host !== new URL(SITE_ORIGIN).host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1'));
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...(noindex ? { 'X-Robots-Tag': 'noindex, follow' } : {}) };
  const redirect = path => ({ status: 308, headers: { ...headers, Location: path }, body: '' });
  const discussionRequested = route.kind === 'chapter' && url.searchParams.get('discussion') === 'all';
  const rawPassage = route.kind === 'chapter' && !discussionRequested ? url.searchParams.get('paragraph') : null;
  const passage = /^\d+$/.test(rawPassage ?? '') ? Number(rawPassage) : NaN;
  const linkedPassageIndex = Number.isSafeInteger(passage) ? passage : null;
  const rawPreviewRetry = route.kind === 'chapter' && !discussionRequested
    ? url.searchParams.get('previewRetry') : null;
  const previewRetryPhase = rawPreviewRetry === '1' || rawPreviewRetry === '2' ? rawPreviewRetry : null;
  const error = (status, title, message, { backToFirstPage = false, chapterListPath = null, chapterPreviewPath = null, searchCollection = false, retryLabel = 'Try again' } = {}) => {
    const canRetry = status === 503 && ['catalog', 'book', 'author', 'chapter', 'legacy-chapter'].includes(route.kind);
    const firstPageLink = backToFirstPage || (status === 404 && route.kind === 'catalog' && route.page === 0);
    // Change the query on retries so browsers make a request rather than only following the same fragment.
    const storyTab = route.kind === 'book' ? url.searchParams.get('tab') : null;
    const resultRetry = route.kind === 'catalog' ? url.searchParams.get('retry') : null;
    const catalogueRetryTail = resultRetry === '1' || resultRetry === '2'
      ? (route.page > 1 ? '?page=' + route.page + '&' : '?') + 'retry=' + (resultRetry === '1' ? '2' : '1') + '#' + catalogueResultsStart
      : '';
    const previewRetryTail = previewRetryPhase ? chapterPreviewRetryTail(previewRetryPhase, linkedPassageIndex) : '';
    const retryTail = catalogueRetryTail || previewRetryTail || (discussionRequested
      ? '?discussion=all'
      : linkedPassageIndex !== null
      ? '?paragraph=' + linkedPassageIndex
      : storyTab === 'chapters'
      ? `?tab=chapters${url.searchParams.get('retry') === '1' ? '' : '&retry=1'}#published-chapters`
      : storyTab === 'reviews' ? '?tab=reviews'
      : canRetry && route.kind === 'author' && route.page > 1
        ? `?page=${route.page}${url.searchParams.get('retry') === '1' ? '' : '&retry=1'}#author-published-stories`
      : route.page > 1 ? `?page=${route.page}` : '');
    // Author recovery should return to the same list as ordinary portfolio pagination.
    const portfolioTarget = firstPageLink && route.kind === 'author' ? '#author-published-stories' : '';
    const actionPath = canRetry ? route.path + retryTail : firstPageLink ? route.path + portfolioTarget : chapterListPath || '';
    const actionLabel = firstPageLink ? 'Go to first page' : chapterListPath && !canRetry ? 'View published chapters' : retryLabel;
    const retryCollectionLabel = canRetry && route.kind === 'catalog' && route.filter ? visibleCatalogLabel(route.value) : '';
    const retryCollectionContext = retryCollectionLabel
      ? `<p id="seo-collection-retry-context">${route.filter === 'tag' ? 'Tag' : 'Genre'}: <bdi dir="auto">${h(retryCollectionLabel)}</bdi>${route.page > 1 ? ` · Page ${route.page.toLocaleString('en')}` : ''}</p>`
      : '';
    const actionLink = actionPath ? `<p><a class="seo-cta" href="${h(actionPath)}"${retryCollectionContext ? ' aria-describedby="seo-collection-retry-context"' : ''}>${h(actionLabel)}</a></p>` : '';
    const canRecoverPrevious = status === 503 && route.kind === 'catalog' && (route.page > 2 || (route.page === 2 && route.path !== '/category'));
    const previousPage = (firstPageLink && ['catalog', 'author'].includes(route.kind) && route.page > 2) || canRecoverPrevious ? route.page - 1 : null;
    const previousLink = previousPage === null ? '' : `<a class="seo-recovery-browse" rel="prev" href="${h(route.path + (previousPage === 1 ? '' : '?page=' + previousPage) + portfolioTarget)}">Previous: page ${previousPage.toLocaleString('en')}</a>`;
    const browseLink = '<a class="seo-recovery-browse" href="/category">Browse stories</a>';
    const collectionSearch = searchCollection && route.value
      ? `<a class="seo-recovery-browse" href="/search?q=${h(encodeURIComponent(catalogDisplayLabel(route.value)))}"><span>Search for <bdi dir="auto">${h(catalogDisplayLabel(route.value))}</bdi><noscript> (needs JavaScript)</noscript></span></a>` : '';
    const previewLink = chapterPreviewPath ? `<a class="seo-recovery-browse" href="${h(chapterPreviewPath)}">Read an available preview</a>` : '';
    const sourceStoryId = status === 404 && route.kind === 'author' && !firstPageLink
      ? url.searchParams.get('fromStory') : null;
    const sourceStory = sourceStoryId ? parseRoute(bookPath(sourceStoryId)) : null;
    const backToStory = sourceStory?.kind === 'book'
      ? `<a class="seo-recovery-browse" href="${h(sourceStory.path)}">Back to this story</a>` : '';
    const recoveryLinks = status === 404
      ? `<nav class="seo-story-actions" aria-label="Other ways to recover">${previousLink}${previewLink}${backToStory}${actionPath === '/category' ? '' : browseLink}${collectionSearch}<a class="seo-recovery-browse" href="/contact">Help and contact</a></nav>`
      : status === 503 && route.kind === 'catalog' && ['/category', '/home'].includes(route.path) && route.page === 1
        ? '<nav class="seo-story-actions" aria-label="Other ways to recover"><a class="seo-recovery-browse" href="/read-online">Open the reading guide</a><a class="seo-recovery-browse" href="/contact">Help and contact</a></nav>'
      : canRecoverPrevious
        ? `<nav class="seo-story-actions" aria-label="Other ways to recover">${previousLink}${browseLink}</nav>`
      : canRetry && chapterListPath
        ? `<nav class="seo-story-actions" aria-label="Other ways to recover"><a class="seo-recovery-browse" href="${h(chapterListPath)}">View published chapters</a>${browseLink}</nav>`
        : browseLink;
    return { status, headers: { ...headers, 'X-Robots-Tag': 'noindex, follow', ...(status === 503 ? { 'Retry-After': '60' } : {}) }, body: documentHtml(template, { ...metadataFor({ kind: 'missing', path: route.path }), title }, wrapPublic(`<h1>${h(title)}</h1><p>${h(message)}</p>${retryCollectionContext}${actionLink}${recoveryLinks}`), { noindex: true, persistNoindex: noindex }) };
  };
  if (!['http:', 'https:'].includes(url.protocol)) return error(404, 'Page not found', 'This address is unavailable.');
  if (host === 'wordweftstudio.com') return redirect(SITE_ORIGIN + url.pathname + url.search);
  if (url.pathname.length > 1 && /\/$/.test(url.pathname)) return redirect(url.pathname.replace(/\/+$/, '') + url.search);
  if (url.pathname === '/index.html') return redirect('/' + url.search);
  if (url.pathname === '/challenges') return redirect('/events' + url.search);
  const share = url.pathname.match(/^\/share\/(book|author)\/([^/]+)$/);
  if (share) return redirect(`/${share[1]}/${share[2]}${url.search}`);
  try {
    if (url.pathname === '/sitemap.xml') {
      const counts = await fetchJson('/sitemap');
      const entries = [{ path: '/sitemaps/static.xml' }];
      for (const [kind, count] of Object.entries(counts)) for (let page = 1; page <= Math.ceil(Number(count) / 1000); page++) entries.push({ path: `/sitemaps/${kind}-${page}.xml` });
      if (entries.length > 50000) throw new Error('Sitemap index requires partitioning');
      return { status: 200, headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8' }, body: xml(entries, true) };
    }
    if (url.pathname === '/sitemaps/static.xml') return { status: 200, headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8' }, body: xml(Object.keys(staticPages).filter(path => metadataFor(parseRoute(path)).canonical === SITE_ORIGIN + path).map(path => ({ path }))) };
    const sitemap = url.pathname.match(/^\/sitemaps\/(books|chapters|authors|genres|tags)-([1-9]\d{0,5})\.xml$/);
    if (sitemap) {
      const entries = await fetchJson(`/sitemap/${sitemap[1]}?page=${sitemap[2]}`);
      if (!entries?.length) return error(404, 'Sitemap not found', 'This sitemap page does not exist.');
      return { status: 200, headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8' }, body: xml(entries) };
    }
    if (route.kind === 'catalog' && route.filter && !visibleCatalogLabel(route.value)) {
      return error(404, 'This collection link has no name', 'Browse published stories to find a genre or tag.');
    }
    if (route.kind === 'catalog' && route.page === 0) return error(404, 'This catalogue page number is invalid.', 'Open the first page to browse this collection.');
    if (route.kind === 'author' && route.page === 0) return error(404, 'This author page number is invalid.', 'Open the first page to see this author’s published stories.', { backToFirstPage: true });
    if (route.kind === 'missing' || route.page === 0) return error(404, 'Page not found', 'This page is unavailable.');
    if (route.kind === 'static' && route.path === '/' && renderHome) {
      let groups = { stories: [], novels: [], poems: [] };
      let featuredUnavailable = false;
      try {
        const catalog = await fetchJson('/hero');
        groups = Object.fromEntries(Object.keys(groups).map(group => [group,
          (Array.isArray(catalog?.[group]) ? catalog[group] : []).filter(isPublicBook).slice(0, 3),
        ]));
      } catch {
        featuredUnavailable = true; // Entry points remain useful even if featured titles could not load.
      }
      return { status: 200, headers, body: documentHtml(template, metadataFor(route), renderHome(groups, featuredUnavailable), { noindex, persistNoindex: noindex }) };
    }
    if (route.kind === 'static') return { status: 200, headers: { ...headers, ...(!noindex ? { 'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400' } : {}) }, body: documentHtml(template, metadataFor(route), staticBodies[route.path] || '', { noindex, persistNoindex: noindex }) };
    if (route.kind === 'private') {
      const authView = url.searchParams.get('view');
      const searchTerm = route.path === '/search' ? (url.searchParams.get('q') || '').trim() : '';
      const searchParts = searchGraphemes.segment(searchTerm)[Symbol.iterator]();
      const searchTooShort = searchTerm && !searchParts.next().done && searchParts.next().done;
      const searchHelp = searchTerm.length > 200
        ? 'This search is too long. Enable JavaScript, then shorten the search to 200 characters or fewer.'
        : searchTooShort ? 'This search uses fewer than two characters. Enable JavaScript, then enter at least two characters to search.'
        : searchTerm ? `Enable JavaScript and reload this page to search for <strong><bdi dir="auto">${h(searchTerm)}</bdi></strong>.`
        : 'Enable JavaScript to search for stories and authors.';
      const authTask = authView === 'signup' ? ['Creating an account needs JavaScript', 'create an account']
        : authView === 'forgot' ? ['Resetting a password needs JavaScript', 'request a password reset']
        : ['Sign-in needs JavaScript', 'sign in'];
      const returnChapter = url.searchParams.get('returnChapter') || '';
      const returnRoute = route.path === '/auth' && /^\/book\/[^/?#]+\/chapter\/[^/?#]+$/.test(returnChapter)
        ? parseRoute(returnChapter) : null;
      const returnParagraphParam = url.searchParams.get('returnParagraph');
      const returnParagraph = /^\d+$/.test(returnParagraphParam ?? '') ? Number(returnParagraphParam) : NaN;
      const returnTail = Number.isSafeInteger(returnParagraph) ? '?paragraph=' + returnParagraph : '';
      const chapterLink = returnRoute?.kind === 'chapter'
        ? `<a href="${h(chapterPath(returnRoute.id, returnRoute.chapterId) + returnTail)}">Back to the chapter</a>` : '';
      const body = route.path === '/auth'
        ? `<h1>${authTask[0]}</h1><p>Enable JavaScript in your browser to ${authTask[1]}. You can still browse published stories without signing in.</p><div class="seo-related">${chapterLink}<a href="/category">Browse stories</a><a href="/contact">Get help</a></div>`
        : route.path === '/reset-password'
          ? '<h1>Resetting your password needs JavaScript</h1><p>Enable JavaScript in your browser and reload this reset link. If the link has expired, you can request a new one.</p><div class="seo-related"><a href="/auth?view=forgot">Request a new reset link</a><a href="/contact">Get help</a></div>'
        : route.path === '/search'
          ? `<h1>Search needs JavaScript</h1><p>${searchHelp} You can still browse published stories without signing in.</p><div class="seo-related"><a href="/category">Browse stories</a><a href="/contact">Get help</a></div>`
          : route.path === '/feedback'
            ? '<h1>The feedback form needs JavaScript</h1><p>Enable JavaScript and reload to use the feedback form. You can still contact WordWeft without it.</p><div class="seo-related"><a href="/contact#help-note">Open contact options</a><a href="/category">Browse stories</a></div>'
            : route.path === '/write' || route.path.startsWith('/write/')
            ? '<h1>Writing Studio needs JavaScript</h1><p>Enable JavaScript to open the Writing Studio. You can read the writing guides without signing in.</p><div class="seo-related"><a href="/writing-tools">Explore the writing guide</a><a href="/contact">Get help</a></div>'
            : route.path === '/community' || route.path.startsWith('/community/')
              ? '<h1>Community discussions need JavaScript</h1><p>Enable JavaScript to browse conversations or take part. You can still open published stories and chapter previews without signing in.</p><div class="seo-related"><a href="/category">Browse stories</a><a href="/features#feature-reader-heading">See what readers can do</a></div>'
              : route.path === '/library'
                ? '<h1>Your library needs JavaScript</h1><p>Enable JavaScript and reload this page to open your saved stories and shelves. You can still browse published stories without signing in.</p><div class="seo-related"><a href="/category">Browse stories</a><a href="/contact">Get help</a></div>'
                : route.path === '/events'
                  ? '<h1>Reading events and challenges need JavaScript</h1><p>Enable JavaScript and reload this page to see WordWeft’s reading challenges and genre events. You can still discover published stories without signing in.</p><div class="seo-related"><a href="/category">Browse stories</a><a href="/contact">Get help</a></div>'
                  : route.path === '/hooks'
                    ? '<h1>Hook Feed needs JavaScript</h1><p>Enable JavaScript and reload to explore story openings in Hook Feed. You can still browse published stories and open chapter previews without signing in.</p><div class="seo-related"><a href="/category">Browse stories</a><a href="/read-online">Open the reading guide</a></div>'
                    : '<h1>WordWeft</h1><p>Open the reading and writing community, or sign in to your account.</p><a href="/auth">Sign in</a>';
      return { status: 200, headers: { ...headers, 'X-Robots-Tag': 'noindex, follow' }, body: documentHtml(template, metadataFor(route), wrapPublic(body), { noindex: true, persistNoindex: noindex }) };
    }
    let data;
    if (['book', 'chapter', 'legacy-chapter'].includes(route.kind)) {
      data = await fetchJson(`/book/${segment(route.id)}${route.kind === 'chapter' ? `?chapterId=${segment(route.chapterId)}` : ''}`);
      if (!data || !isPublicBook(data) || !publicChapters(data).some(ch => typeof ch.id === 'string' && ch.id.trim())) return error(404, 'Story unavailable', 'This story is not publicly available.');
      const availablePreview = publicChapters(data).find(chapter =>
        chapter.access === 'PREVIEW' && typeof chapter.id === 'string' && chapter.id.trim());
      const unavailableChapter = (message = 'This chapter is not publicly available. You can still browse this story’s published chapters.') => error(404, 'Chapter unavailable', message, {
        chapterListPath: bookPath(route.id) + '?tab=chapters#published-chapters',
        chapterPreviewPath: availablePreview ? chapterPath(route.id, availablePreview.id) : null,
      });
      if (route.kind === 'legacy-chapter') {
        const published = publicChapters(data);
        const chapter = published[route.index];
        if (!chapter) return unavailableChapter();
        // A repeated row can shift an older positional link. Don't redirect
        // permanently to an unconfirmed chapter; the ID-based list still works.
        const priorIds = new Set();
        for (const row of published.slice(0, route.index + 1)) {
          if (typeof row.id !== 'string' || !row.id.trim() || priorIds.has(row.id)) {
            return unavailableChapter('The chapter order couldn’t be confirmed for this older link. Browse the published chapter list to find the right chapter.');
          }
          priorIds.add(row.id);
        }
        const intent = new URLSearchParams();
        if (url.searchParams.get('discussion') === 'all') {
          intent.set('discussion', 'all');
        } else {
          const rawIndex = url.searchParams.get('paragraph');
          const index = /^\d+$/.test(rawIndex ?? '') ? Number(rawIndex) : NaN;
          if (Number.isSafeInteger(index)) intent.set('paragraph', String(index));
        }
        const search = intent.toString();
        return redirect(chapterPath(data.id, chapter.id) + (search ? '?' + search : ''));
      }
      if (route.kind === 'chapter' && !publicChapters(data).some(ch => ch.id === route.chapterId && ch.id.trim())) return unavailableChapter();
    } else if (route.kind === 'author') {
      data = await fetchJson(`/author/${segment(route.id)}?page=${route.page}`);
      if (!data) return error(404, 'Author page unavailable', 'This author page is unavailable.');
      const portfolioPage = typeof data.page === 'string' && /^\d+$/.test(data.page.trim()) ? Number(data.page) : data.page;
      const portfolioTotalPages = typeof data.totalPages === 'string' && /^\d+$/.test(data.totalPages.trim()) ? Number(data.totalPages) : data.totalPages;
      const portfolioEndConfirmed = data.hasMore === false || data.hasMore === 'false'
        || (data.hasMore == null && Number.isSafeInteger(portfolioTotalPages) && portfolioTotalPages >= 0 && portfolioTotalPages < route.page);
      if (!Array.isArray(data.books)) data = { ...data, books: [], portfolioUnavailable: true };
      else if (portfolioPage != null && portfolioPage !== route.page) {
        data = { ...data, books: [], portfolioUnavailable: true, portfolioWrongPage: true };
      } else if (!data.books.length && !portfolioEndConfirmed) {
        data = { ...data, portfolioUnavailable: true, portfolioEmptyUnconfirmed: true };
      } else {
        if (route.page > 1 && !data.books.length) {
          if (!data.author) return error(404, 'Author page unavailable', 'This author page is unavailable.');
          return error(404, 'No stories on this page', route.page > 2 ? 'Try the previous page or return to the first page of this author’s stories.' : 'Go to the first page to see this author’s published stories.', { backToFirstPage: true });
        }
        const books = catalogStoryRows(data.books);
        const incompleteStories = hasIncompleteCatalogStories(data.books);
        data = { ...data, books, incompleteStories, portfolioRetryQuery: url.searchParams.get('retry') === '1', portfolioUnavailable: incompleteStories && !books.length };
      }
    } else {
      data = await fetchJson(`/catalog?page=${route.page}${route.filter ? `&${route.filter}=${segment(route.value)}` : ''}`);
      if (data && !Array.isArray(data.books)) return error(503, 'Stories could not be loaded', 'Try loading this page again.');
      const responsePage = typeof data?.page === 'string' && /^\d+$/.test(data.page.trim()) ? Number(data.page) : data?.page;
      if (responsePage != null && responsePage !== route.page) {
        return error(503, 'The requested page could not be loaded', 'WordWeft received results for a different page. Try again to load this page.');
      }
      if (data && !data.books.length && data.hasMore !== false && data.hasMore !== 'false') {
        return error(503, 'Stories could not be loaded', 'WordWeft couldn’t confirm whether there are stories on this page. Try loading this page again.');
      }
      if (data && !data.books.length && route.page > 1) return error(404, 'No stories on this page', route.page > 2 ? 'Try the previous page or return to the first page of this collection.' : 'Go to the first page to browse this collection.', { backToFirstPage: true });
      if (!data || (!data.books.length && route.value)) {
        return error(404, 'No stories at this address', 'Explore the library to find published stories.', { searchCollection: !!data && !!route.value });
      }
      const books = catalogStoryRows(data.books);
      if (data.books.length && !books.length) return error(503, 'Stories could not be loaded', 'Try loading this page again.');
      data = { ...data, books, incompleteStories: hasIncompleteCatalogStories(data.books), catalogRetryQuery: url.searchParams.get('retry') };
    }
    const meta = metadataFor(route, data);
    // Thin, arbitrary tag pages can be browsed, but only tags shared by >=3 stories are indexable.
    if (route.filter === 'tag' && route.page === 1 && data.books.length < 3) meta.index = false;
    return { status: 200, headers: { ...headers, ...(!meta.index ? { 'X-Robots-Tag': 'noindex, follow' } : {}) }, body: documentHtml(template, meta, renderPublicBody(route, data, { linkedPassageIndex, discussionRequested, reviewsRequested: route.kind === 'book' && url.searchParams.get('tab') === 'reviews', featuredOrigin: route.kind === 'book' ? url.searchParams.get('featuredFrom') : null, storyGuideTab: route.kind === 'book' ? url.searchParams.get('tab') : null, chaptersRequested: route.kind === 'book' && url.searchParams.get('tab') === 'chapters', previewRetryPhase, shelfPreviewRequested: route.kind === 'author' && url.searchParams.get('preview') === 'shelves' }), { noindex, persistNoindex: noindex }) };
  } catch (failure) {
    if (failure?.status === 404 || failure?.status === 403) return error(404, 'Page unavailable', 'This content is not publicly available.');
    // An upstream outage does not establish that the requested content is gone.
    if (route.kind === 'catalog') return error(503, 'This collection couldn’t be loaded', 'Try loading the same page again in a moment.', {
      retryLabel: 'Retry this collection',
    });
    if (route.kind === 'book' && url.searchParams.get('tab') === 'chapters') {
      return error(503, 'This story’s chapter list couldn’t be loaded', 'Retry to go straight to the published chapters.', {
        retryLabel: 'Retry the chapter list',
      });
    }
    if (route.kind === 'author') return error(503, 'This author profile couldn’t be loaded', 'Try loading the same author page again in a moment.', {
      retryLabel: 'Retry this author profile',
    });
    if (route.kind === 'legacy-chapter') return error(503, 'This older chapter link couldn’t be opened', 'Retry the link, or find the chapter in this story’s published chapter list.', {
      retryLabel: 'Retry this chapter link',
      chapterListPath: bookPath(route.id) + '?tab=chapters#published-chapters',
    });
    if (route.kind === 'chapter') return error(503, 'This chapter couldn’t be loaded', 'Retry the chapter, or open this story’s published chapter list.', {
      retryLabel: 'Retry this chapter',
      chapterListPath: bookPath(route.id) + '?tab=chapters#published-chapters',
    });
    return error(503, 'WordWeft is temporarily unavailable', 'Please try again shortly. Your story may still be available.');
  }
}
