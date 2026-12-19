import { SITE_ORIGIN, SITE_NAME, DEFAULT_IMAGE, staticPages, landingPages } from './content.mjs';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const contentWarningLabels = Object.freeze({
    VIOLENCE: 'Violence', GORE: 'Graphic injury or gore', STRONG_LANGUAGE: 'Strong language',
    SEXUAL_CONTENT: 'Sexual content', ABUSE: 'Abuse or coercion', SELF_HARM: 'Self-harm',
    SUBSTANCE_USE: 'Substance use', GRIEF: 'Grief or bereavement', DISCRIMINATION: 'Discrimination or hate',
    FLASHING_IMAGES: 'Flashing images', OTHER: 'Other sensitive material',
});
export const plainText = value => String(value ?? '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
// Route values remain untouched for API filters and navigation. Only the display label is decoded.
export const catalogDisplayLabel = value =>
    typeof value === 'string' ? publicTitleText(plainText(value.replaceAll('<', '&lt;')) || value) : '';
const excerptSegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const excerpt = (value, max = 160) => {
    const text = plainText(value);
    if (text.length <= max) return text;
    const budget = Math.max(0, max - 1);
    let end = 0;
    for (const { segment, index } of excerptSegments.segment(text)) {
        const next = index + segment.length;
        if (next > budget) break;
        end = next;
    }
    return `${text.slice(0, end).replace(/\s+\S*$/, '')}…`;
};
export const safeImage = value => { if (typeof value !== 'string' || !value.trim()) return DEFAULT_IMAGE; try { const url = new URL(value, SITE_ORIGIN); return ['https:', 'http:'].includes(url.protocol) ? url.href : DEFAULT_IMAGE; } catch { return DEFAULT_IMAGE; } };
export const serializeJson = data => JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
export const segment = value => encodeURIComponent(String(value));
export const bookPath = id => `/book/${segment(id)}`;
export const chapterPath = (bookId, chapterId) => `${bookPath(bookId)}/chapter/${segment(chapterId)}`;
export const authorPath = id => `/author/${segment(id)}`;
export const publicAuthorProfileName = (author, fallback = 'Author unavailable') =>
    (typeof author?.name === 'string' ? publicTitleText(plainText(author.name.replaceAll('<', '&lt;'))).trim() : '') || fallback;
export const catalogTextValues = values =>
  (Array.isArray(values) ? values : [values]).filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
const validCatalogStory = book => typeof book?.id === 'string' && Boolean(book.id.trim());
export const hasIncompleteCatalogStories = books => Array.isArray(books) && books.some(book => !validCatalogStory(book));
export const catalogStoryRows = books => {
  if (!Array.isArray(books)) return [];
  const seen = new Set();
  return books.flatMap(book => {
    if (!validCatalogStory(book)) return [];
    const id = book.id.trim();
    if (seen.has(id)) return [];
    seen.add(id);
    return [id === book.id ? book : { ...book, id }];
  });
};
export const isPublicBook = book => book?.publicationStatus === 'published' && !book.isMature && [undefined, null, 'ALL_AGES', 'TEEN_13'].includes(book.ageRating);
export const publicChapters = book => (book?.chapters || []).filter(ch => ch?.status === 'published');
// Older imported titles and labels can store punctuation as decimal or hexadecimal character references.
const publicTitleText = title => title.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (reference, digits) => {
    const hexadecimal = digits[0].toLowerCase() === 'x';
    const point = Number.parseInt(hexadecimal ? digits.slice(1) : digits, hexadecimal ? 16 : 10);
    return point >= 0x20 && point <= 0x10ffff && !(point >= 0x7f && point <= 0x9f) && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point) : reference;
});
export const publicChapterTitle = (chapter, index) =>
  typeof chapter?.title === 'string' && chapter.title.trim() ? publicTitleText(chapter.title) : `Chapter ${index + 1}`;

export const publicBookTitle = book =>
    typeof book?.title === 'string' && book.title.trim() ? publicTitleText(book.title) : 'Untitled story';

export const publicBookAuthor = book => {
    const name = typeof book?.author?.name === 'string' ? book.author.name.trim() : '';
    if (!name) return null;
    const id = [book.author.id, book.authorId].find(value => typeof value === 'string' && value.trim());
    return { name, id: id?.trim() || null };
};

export function parseRoute(input) {
  try {
    const url = new URL(input, SITE_ORIGIN);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const rawParts = path.split('/').slice(1);
    const parts = rawParts.map(decodeURIComponent);
    // A genre or tag is a data value, not a route segment after decoding.
    const singleCollection = rawParts.length === 2 && ['tag', 'genre'].includes(rawParts[0]);
    if (parts.some((p, index) => /[\\\u0000-\u001f]/.test(p) || (p.includes('/') && !(singleCollection && index === 1)))) return { kind: 'missing', path };
    const rawPage = url.searchParams.get('page') || '1';
    const page = /^[1-9]\d{0,5}$/.test(rawPage) && Number(rawPage) <= 100000 ? Number(rawPage) : 0;
    if (staticPages[path]) return { kind: 'static', path };
    if (parts.length === 2 && parts[0] === 'book') return { kind: 'book', path, id: parts[1] };
    if (parts.length === 4 && parts[0] === 'book' && parts[2] === 'chapter') return { kind: 'chapter', path, id: parts[1], chapterId: parts[3] };
    if (parts.length === 5 && parts[0] === 'read' && parts[1] === 'book' && parts[3] === 'chapter' && /^\d+$/.test(parts[4])) return { kind: 'legacy-chapter', path, id: parts[2], index: Number(parts[4]) };
    if (parts.length === 2 && parts[0] === 'author') return { kind: 'author', path, id: parts[1], page };
    if (parts.length === 2 && ['genre', 'tag'].includes(parts[0])) return { kind: 'catalog', path, filter: parts[0], value: parts[1], page };
    if (path === '/category' || path === '/home') return { kind: 'catalog', path, page };
    if (/^\/(auth|reset-password|profile|library|edit-profile|notifications|search|feedback|hooks|events|challenges|community|admin)(\/|$)/.test(path) || /^\/write(?:\/|$)/.test(path)) return { kind: 'private', path };
    return { kind: 'missing', path };
  } catch { return { kind: 'missing', path: '/' }; }
}

const breadcrumbs = items => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE_ORIGIN + path })) });
const website = { '@type': 'WebSite', '@id': `${SITE_ORIGIN}/#website`, name: SITE_NAME, alternateName: 'WordWeft Studio', url: SITE_ORIGIN + '/' };

// Browser tabs and Back history should distinguish the account screens
// without revealing names, searches, drafts, or notification contents.
const privatePanelTitles = new Map([
    ['admin', 'Administration'], ['auth', 'Sign In or Create an Account'],
    ['challenges', 'Reading Challenges'], ['community', 'Community'],
    ['edit-profile', 'Account Settings'], ['events', 'Genre Events'],
    ['feedback', 'Feedback'], ['hooks', 'Hook Feed'], ['library', 'Library'],
    ['notifications', 'Notifications'], ['profile', 'Your Profile'],
    ['reset-password', 'Reset Password'], ['search', 'Search Stories & Authors'],
    ['write', 'Writing Studio'],
]);
function privatePanelTitle(path) {
    const section = path.split('/')[1];
    const title = privatePanelTitles.get(section);
    return title ? `${title} | WordWeft` : 'Your WordWeft';
}

export function metadataFor(route, data = null) {
  // These two routes intentionally display the same public feature showcase.
  if (route.kind === 'static' && route.path === '/features') return metadataFor({ kind: 'static', path: '/' });
  let title = 'WordWeft', description = 'Read and write stories on WordWeft.', image = DEFAULT_IMAGE, type = 'website', index = true;
  let path = route.path + (['catalog', 'author'].includes(route.kind) && route.page > 1 ? `?page=${route.page}` : ''), graph = [];
  if (route.kind === 'static') {
    ({ title, description } = staticPages[path]);
    const landing = landingPages[path];
    graph = path === '/' ? [website, { '@type': 'Organization', '@id': `${SITE_ORIGIN}/#organization`, name: 'WordWeft Studio', url: SITE_ORIGIN + '/', logo: `${SITE_ORIGIN}/logo.svg` }] : [
      { '@type': 'WebPage', '@id': `${SITE_ORIGIN + path}#webpage`, name: title, headline: landing?.heading || title.split(' | ')[0], description, url: SITE_ORIGIN + path, inLanguage: 'en', isPartOf: { '@id': website['@id'] } },
      breadcrumbs([['Home', '/'], [title.split(' | ')[0], path]]),
      ...(landing?.faqs?.length ? [{ '@type': 'FAQPage', '@id': `${SITE_ORIGIN + path}#faq`, url: SITE_ORIGIN + path, mainEntity: landing.faqs.map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) }] : []),
    ];
  } else if ((route.kind === 'book' || route.kind === 'chapter') && data) {
    const book = data;
    const storyTitle = publicBookTitle(book);
    const author = publicBookAuthor(book);
    const authorSuffix = author ? ` by ${author.name}` : '';
    title = `${storyTitle}${authorSuffix} | WordWeft`;
    description = excerpt(book.summary || book.description || `Read ${storyTitle}${authorSuffix} on WordWeft.`);
    image = safeImage(book.coverUrl); type = 'book'; index = isPublicBook(book) && publicChapters(book).length > 0;
    const entity = { '@type': 'Book', '@id': SITE_ORIGIN + bookPath(book.id) + '#book', name: storyTitle, description, url: SITE_ORIGIN + bookPath(book.id), image, ...(author ? { author: { '@type': 'Person', name: author.name, ...(author.id ? { url: SITE_ORIGIN + authorPath(author.id) } : {}) } } : {}), genre: catalogTextValues(book.genres), keywords: catalogTextValues(book.tags).join(', '), ...(book.publishedDate ? { datePublished: book.publishedDate } : {}) };
    const crumbs = [['Home', '/'], ['Stories', '/category'], [storyTitle, bookPath(book.id)]];
    if (route.kind === 'chapter') {
      const chapters = publicChapters(book);
      const index = chapters.findIndex(ch => ch.id === route.chapterId);
      if (index < 0) return metadataFor({ kind: 'missing', path });
      const chapter = chapters[index];
      const chapterTitle = publicChapterTitle(chapter, index);
      title = `${chapterTitle} — ${storyTitle} | WordWeft`;
      // Use the synopsis for snippets so chapter spoilers aren't used as the description.
      description = excerpt(`Read ${chapterTitle} from ${storyTitle}${authorSuffix}. ${plainText(book.summary)}`);
      type = 'article';
      graph = [{
        '@type': 'Chapter',
        name: chapterTitle,
        url: SITE_ORIGIN + path,
        isPartOf: entity,
        author: entity.author,
        isAccessibleForFree: false,
        hasPart: { '@type': 'WebPageElement', cssSelector: '.reader-sign-in-gate', isAccessibleForFree: false },
        ...(chapter.wordCount > 0 ? { wordCount: chapter.wordCount } : {}),
      }];
      crumbs.push([chapterTitle, path]);
    } else graph = [entity];
    graph.push(breadcrumbs(crumbs));
  } else if (route.kind === 'author' && data) {
    const author = data.author || data;
    const authorName = publicAuthorProfileName(author);
    title = `${authorName} — Stories & Author Profile | WordWeft`;
    description = excerpt(author.bio || `Read published stories by ${authorName} on WordWeft.`);
    image = safeImage(author.avatarUrl); type = 'profile';
    index = (data.books || []).some(isPublicBook);
    graph = [{ '@type': 'ProfilePage', url: SITE_ORIGIN + path, mainEntity: { '@type': 'Person', name: authorName, description, url: SITE_ORIGIN + authorPath(author.id), image } }, breadcrumbs([['Home', '/'], [authorName, authorPath(author.id)]])];
  } else if (route.kind === 'catalog') {
    const label = catalogDisplayLabel(route.value) || 'Original';
    title = route.value ? `${label} Stories & Novels to Read Online | WordWeft` : route.path === '/home' ? 'Discover Stories & Independent Writers | WordWeft' : 'Browse Stories & Novels by Genre | WordWeft';
    description = route.filter === 'tag' ? `Explore published stories tagged ${label} on WordWeft. Browse book descriptions, meet their authors, and open a chapter to start reading.` : `Read ${label.toLowerCase()} stories online on WordWeft. Discover novels and fiction from independent writers and explore their published chapters.`;
    index = !!data?.books?.length;
    graph = [{ '@type': 'CollectionPage', name: title, url: SITE_ORIGIN + path, mainEntity: { '@type': 'ItemList', itemListElement: (data?.books || []).map((book, i) => ({ '@type': 'ListItem', position: (route.page - 1) * 24 + i + 1, url: SITE_ORIGIN + bookPath(book.id), name: publicBookTitle(book) })) } }, breadcrumbs([['Home', '/'], [catalogDisplayLabel(route.value) || 'Stories', route.path]])];
  } else {
    index = false;
    title = route.kind === 'missing' ? 'Page Not Found | WordWeft' : privatePanelTitle(route.path);
    description = route.kind === 'missing' ? 'This page is unavailable. Explore published stories and writing tools on WordWeft.' : 'Sign in or explore WordWeft’s reading and writing community.';
  }
  if (['catalog', 'author'].includes(route.kind) && route.page > 1) { title = title.replace(' | WordWeft', ` — Page ${route.page} | WordWeft`); }
  return { title, description, canonical: SITE_ORIGIN + path, image, imageAlt: image === DEFAULT_IMAGE ? 'WordWeft — read and write stories' : title, type, index, graph };
}

export function renderHead(meta, noindex = false) {
  const tag = (key, value) => `<meta ${key.startsWith('og:') ? 'property' : 'name'}="${key}" content="${escapeHtml(value)}">`;
  return `<title>${escapeHtml(meta.title)}</title>${tag('description', meta.description)}<link rel="canonical" href="${escapeHtml(meta.canonical)}">${tag('robots', noindex || !meta.index ? 'noindex, follow' : 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1')}${tag('og:site_name', SITE_NAME)}${tag('og:locale', 'en_US')}${tag('og:title', meta.title)}${tag('og:description', meta.description)}${tag('og:type', meta.type)}${tag('og:url', meta.canonical)}${tag('og:image', meta.image)}${tag('og:image:alt', meta.imageAlt)}${tag('twitter:card', 'summary_large_image')}${tag('twitter:title', meta.title)}${tag('twitter:description', meta.description)}${tag('twitter:image', meta.image)}${tag('twitter:image:alt', meta.imageAlt)}${meta.image === DEFAULT_IMAGE ? tag('og:image:width', '1200') + tag('og:image:height', '630') : ''}<script id="ww-seo-schema" type="application/ld+json">${serializeJson({ '@context': 'https://schema.org', '@graph': meta.index ? meta.graph : [] })}</script>`;
}
