export function manuscriptChapterLabel(title: string | null | undefined, number: number): string {
    return title?.trim() || `Chapter ${number}`;
}

// Fold Latin accents for discovery without stripping marks that distinguish
// letters and vowels in other writing systems.
function chapterSearchText(value: string): string {
    return value.toLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{Mark}+/gu, '$1').normalize('NFC');
}

export function manuscriptChapterMatcher(query: string) {
    const normalizedQuery = chapterSearchText(query.trim());
    const exactChapter = /^chapter\s+#?(\d+)$/.exec(normalizedQuery);
    if (exactChapter) {
        const target = Number(exactChapter[1]);
        return (_label: string, number: number) => number === target;
    }
    return (label: string, number: number) => !normalizedQuery
        || chapterSearchText(label).includes(normalizedQuery)
        || `chapter ${number}`.includes(normalizedQuery);
}
