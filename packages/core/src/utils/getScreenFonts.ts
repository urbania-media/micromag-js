import isArray from 'lodash-es/isArray';
import isObject from 'lodash-es/isObject';

// Size of the CSS font values: it is required by the syntax but does not change the file loaded
const FONT_SIZE = '16px';

const BOLD_MARK_PATTERN = /<(strong|b)[\s>]/i;
const ITALIC_MARK_PATTERN = /<(em|i)[\s>]/i;
const WEIGHT_PATTERN = /^(normal|bold|[0-9]{1,4})$/;

const getFontValue = (name: string, weight: string | null, italic: boolean) =>
    [italic ? 'italic' : null, weight, FONT_SIZE, `"${name.replace(/["\\]/g, '\\$&')}"`]
        .filter((it) => it !== null)
        .join(' ');

const getTextStyleFonts = (textStyle: Record<string, unknown>, body: unknown): string[] => {
    const { fontFamily = null, fontStyle = null, fontWeight = null } = textStyle;
    if (!isObject(fontFamily)) {
        return [];
    }
    const { type = null, name = null } = fontFamily as { type?: unknown; name?: unknown };
    if ((type !== 'custom' && type !== 'google') || typeof name !== 'string' || name.length === 0) {
        return [];
    }
    const { bold = false, italic = false } = (isObject(fontStyle) ? fontStyle : {}) as {
        bold?: boolean;
        italic?: boolean;
    };
    // Same precedence as `getStyleFromText`: the weight wins over the bold style
    const styleWeight = fontWeight !== null ? `${fontWeight}` : null;
    const weight =
        styleWeight !== null && WEIGHT_PATTERN.test(styleWeight)
            ? styleWeight
            : (bold && 'bold') || null;
    const withBoldMarks = typeof body === 'string' && BOLD_MARK_PATTERN.test(body);
    const withItalicMarks = typeof body === 'string' && ITALIC_MARK_PATTERN.test(body);
    return [
        getFontValue(name, weight, italic === true),
        withBoldMarks ? getFontValue(name, 'bold', italic === true) : null,
        withItalicMarks ? getFontValue(name, weight, true) : null,
    ].filter((it) => it !== null);
};

const getFontsFromValue = (value: unknown): string[] => {
    if (isArray(value)) {
        return value.flatMap((it) => getFontsFromValue(it));
    }
    if (!isObject(value)) {
        return [];
    }
    const { textStyle = null, body = null } = value as { textStyle?: unknown; body?: unknown };
    return Object.keys(value).flatMap((key) => {
        const child = value[key];
        if (key === 'fontFamily') {
            return [];
        }
        return [
            // The text style of a text (`{ body, textStyle }`) is read with its body
            ...(isObject(child) && 'fontFamily' in child
                ? getTextStyleFonts(
                      child as Record<string, unknown>,
                      child === textStyle ? body : null,
                  )
                : []),
            ...getFontsFromValue(child),
        ];
    });
};

/**
 * Returns the custom and Google fonts a screen uses, as CSS font values (`italic 700 16px "Name"`)
 * that `document.fonts.load()` accepts: one per family, weight and style found in the text styles
 * of the screen, with the bold and the italic of a text whose body has bold or italic marks.
 * System fonts are left out, there is nothing to load for them.
 */
const getScreenFonts = (screen: unknown = null): string[] => [
    ...new Set(getFontsFromValue(screen)),
];

export default getScreenFonts;
