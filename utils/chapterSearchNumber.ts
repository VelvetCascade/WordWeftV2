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
    const digits = normalizeDecimalDigits(query.replace(/^(?:chapter\s+|#\s*)/u, ''));
    const plain = /^\d+$/u.test(digits);
    const commaGrouped = /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/u.test(digits);
    // Accept matching thousands separators copied from Arabic or French labels.
    // Keep grouping strict so a decimal or a mixed separator isn't read as an ordinal.
    const localizedGrouped = /^\d{1,3}([\u066C\u00A0\u202F])\d{3}(?:\1\d{3})*$/u.test(digits);
    return plain || commaGrouped || localizedGrouped
        ? Number(digits.replace(/[,\u066C\u00A0\u202F]/gu, ''))
        : NaN;
}
