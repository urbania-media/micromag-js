interface FontLoader {
    load: (font: string) => Promise<unknown[]>;
    ready?: Promise<unknown>;
}

interface PreloadFontsOptions {
    /** `document.fonts` by default; nothing is loaded without it (server, old browsers) */
    fontLoader?: FontLoader | null;
    /** Delay before the first load, to let the current screen start its own requests */
    delay?: number;
    /** Fonts without a declared face yet are tried again after this delay… */
    retryDelay?: number;
    /** …this many times */
    retries?: number;
}

const loadedFontsByLoader = new WeakMap<FontLoader, Set<string>>();

const getDefaultFontLoader = (): FontLoader | null =>
    typeof document !== 'undefined' &&
    typeof document.fonts !== 'undefined' &&
    typeof document.fonts.load === 'function'
        ? (document.fonts as unknown as FontLoader)
        : null;

/**
 * Loads fonts in the background, one group after the other (ex.: the fonts of the next screen,
 * then those of the screen after), so the nearest screens get their fonts first. The fonts are CSS
 * font values (see `getScreenFonts`) of faces that are declared (`FontFaces`, `GoogleFonts`) but
 * that the browser would otherwise only download when text uses them, showing that text in a
 * fallback font meanwhile.
 *
 * It waits for the fonts that are already loading (those of the current screen) and never loads a
 * font twice. A font that matches no declared face yet (ex.: the Google Fonts stylesheet is still
 * loading) is tried again a few times. Returns a function that cancels what is not started.
 */
function preloadFonts(
    groups: string[][],
    {
        fontLoader = getDefaultFontLoader(),
        delay = 0,
        retryDelay = 1000,
        retries = 3,
    }: PreloadFontsOptions = {},
): () => void {
    if (fontLoader === null) {
        return () => {};
    }
    if (!loadedFontsByLoader.has(fontLoader)) {
        loadedFontsByLoader.set(fontLoader, new Set());
    }
    const loadedFonts = loadedFontsByLoader.get(fontLoader);

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const wait = (duration: number) =>
        new Promise<void>((resolve) => {
            timeoutId = setTimeout(resolve, duration);
        });

    // Resolves to true when a font matched no declared face
    const loadFont = (font: string): Promise<boolean> =>
        fontLoader.load(font).then(
            (faces) => {
                if (faces.length === 0) {
                    return true;
                }
                loadedFonts.add(font);
                return false;
            },
            // Network or syntax error: left for a next call
            () => false,
        );

    const loadGroups = (attempt: number): Promise<void> =>
        groups
            .reduce<Promise<boolean>>(
                (previous, group) =>
                    previous.then((missing) => {
                        const fonts = group.filter((font) => !loadedFonts.has(font));
                        if (cancelled || fonts.length === 0) {
                            return missing;
                        }
                        return Promise.all(fonts.map(loadFont)).then(
                            (results) => missing || results.some((it) => it),
                        );
                    }),
                Promise.resolve(false),
            )
            .then((missing) => {
                if (cancelled || !missing || attempt >= retries) {
                    return undefined;
                }
                return wait(retryDelay).then(() => loadGroups(attempt + 1));
            });

    wait(delay)
        .then(() => fontLoader.ready)
        .then(() => loadGroups(0))
        .catch(() => {});

    return () => {
        cancelled = true;
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
        }
    };
}

export default preloadFonts;
