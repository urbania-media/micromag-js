import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import preloadFonts from '../preloadFonts';

interface Deferred {
    font: string;
    resolve: (faces: unknown[]) => void;
    reject: (error: Error) => void;
}

// Same API as `document.fonts`: load() resolves to the faces that matched the font
function createFontLoader({ ready = Promise.resolve() }: { ready?: Promise<unknown> } = {}) {
    const pending: Deferred[] = [];
    const load = vi.fn(
        (font: string) =>
            new Promise<unknown[]>((resolve, reject) => {
                pending.push({ font, resolve, reject });
            }),
    );
    return {
        fontLoader: { load, ready },
        load,
        pendingFonts: () => pending.map(({ font }) => font),
        // Settles the pending loads, with one face each by default
        settle: async (faces: unknown[] = [{}]) => {
            pending.splice(0).forEach(({ resolve }) => resolve(faces));
            await vi.advanceTimersByTimeAsync(0);
        },
        fail: async () => {
            pending.splice(0).forEach(({ reject }) => reject(new Error('NetworkError')));
            await vi.advanceTimersByTimeAsync(0);
        },
    };
}

describe('preloadFonts', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('does nothing without a font loader (server, old browsers)', () => {
        expect(preloadFonts([['16px "A"']], { fontLoader: null })).toBeTypeOf('function');
    });

    it('loads the groups one after the other, in order', async () => {
        const { fontLoader, load, pendingFonts, settle } = createFontLoader();
        preloadFonts([['16px "A"', 'bold 16px "A"'], ['16px "B"'], ['16px "C"']], { fontLoader });
        // Not during the render that asked for it
        expect(load).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(0);
        expect(pendingFonts()).toEqual(['16px "A"', 'bold 16px "A"']);

        await settle();
        expect(pendingFonts()).toEqual(['16px "B"']);

        await settle();
        expect(pendingFonts()).toEqual(['16px "C"']);

        await settle();
        expect(load).toHaveBeenCalledTimes(4);
    });

    it('waits for the delay and for the fonts that are already loading', async () => {
        let resolveReady: () => void = () => {};
        const ready = new Promise<void>((resolve) => {
            resolveReady = resolve;
        });
        const { fontLoader, load } = createFontLoader({ ready });
        preloadFonts([['16px "A"']], { fontLoader, delay: 200 });

        await vi.advanceTimersByTimeAsync(199);
        resolveReady();
        await vi.advanceTimersByTimeAsync(0);
        expect(load).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('never loads a font twice with the same loader', async () => {
        const { fontLoader, load, pendingFonts, settle } = createFontLoader();
        preloadFonts([['16px "A"'], ['16px "A"', '16px "B"']], { fontLoader });
        await vi.advanceTimersByTimeAsync(0);
        await settle();
        expect(pendingFonts()).toEqual(['16px "B"']);
        await settle();

        // Another call, ex.: after a change of screen
        preloadFonts([['16px "B"'], ['16px "A"', '16px "C"']], { fontLoader });
        await vi.advanceTimersByTimeAsync(0);
        expect(pendingFonts()).toEqual(['16px "C"']);
        await settle();
        expect(load).toHaveBeenCalledTimes(3);
    });

    it('stops at the group that is loading when it is cancelled', async () => {
        const { fontLoader, load, settle } = createFontLoader();
        const cancel = preloadFonts([['16px "A"'], ['16px "B"']], { fontLoader });
        await vi.advanceTimersByTimeAsync(0);
        cancel();
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('loads nothing when it is cancelled before its delay', async () => {
        const { fontLoader, load } = createFontLoader();
        const cancel = preloadFonts([['16px "A"']], { fontLoader, delay: 100 });
        cancel();
        await vi.advanceTimersByTimeAsync(1000);
        expect(load).not.toHaveBeenCalled();
    });

    it('tries again the fonts that have no declared face yet, a few times', async () => {
        const { fontLoader, load, pendingFonts, settle } = createFontLoader();
        preloadFonts([['16px "A"'], ['16px "B"']], { fontLoader, retryDelay: 500, retries: 2 });
        await vi.advanceTimersByTimeAsync(0);
        // The stylesheet that declares A is not loaded yet: no face matches
        await settle([]);
        await settle();
        expect(load).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(500);
        expect(pendingFonts()).toEqual(['16px "A"']);
        await settle([]);

        await vi.advanceTimersByTimeAsync(500);
        expect(pendingFonts()).toEqual(['16px "A"']);
        await settle([]);

        // No more than `retries`
        await vi.advanceTimersByTimeAsync(5000);
        expect(load).toHaveBeenCalledTimes(4);
    });

    it('continues after a font that failed to load and tries it again in a next call', async () => {
        const { fontLoader, load, pendingFonts, fail, settle } = createFontLoader();
        preloadFonts([['16px "A"'], ['16px "B"']], { fontLoader });
        await vi.advanceTimersByTimeAsync(0);
        await fail();
        expect(pendingFonts()).toEqual(['16px "B"']);
        await settle();
        await vi.advanceTimersByTimeAsync(5000);
        expect(load).toHaveBeenCalledTimes(2);

        preloadFonts([['16px "A"', '16px "B"']], { fontLoader });
        await vi.advanceTimersByTimeAsync(0);
        expect(pendingFonts()).toEqual(['16px "A"']);
    });
});
