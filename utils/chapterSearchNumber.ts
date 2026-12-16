/** Fold equivalent decimal glyphs for lookup without changing displayed text. */
export function normalizeDecimalDigits(value: string): string {
    return value.replace(/\p{Decimal_Number}/gu, digit => {
        const point = digit.codePointAt(0)!;
        if (point < 128) return digit;
        let first = point;
        while (/\p{Decimal_Number}/u.test(String.fromCodePoint(first - 1))) first--;
        // Adjacent Unicode decimal blocks contain multiple sets of ten.
        return String((point - first) % 10);
    });
}

export function chapterSearchNumber(query: string): number {
    const chapterNumberQuery = /^(?:chapter\s+|#\s*)?(\p{Decimal_Number}+|\p{Decimal_Number}{1,3}(?:,\p{Decimal_Number}{3})+|\p{Decimal_Number}{1,2}(?:,\p{Decimal_Number}{2})+,\p{Decimal_Number}{3})$/u.exec(query);
    return chapterNumberQuery ? Number(normalizeDecimalDigits(chapterNumberQuery[1].replaceAll(',', ''))) : NaN;
}
