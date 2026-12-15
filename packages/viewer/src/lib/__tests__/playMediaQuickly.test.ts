import { describe, expect, it } from 'vitest';

import playMediaQuickly from '../playMediaQuickly';

const createMedia = (muted: boolean) => {
    const calls: string[] = [];
    const media = {
        muted,
        play: () => {
            calls.push(`play muted=${media.muted}`);
            return Promise.resolve();
        },
    };
    return { media, calls };
};

const createUnmute = () => {
    const callbacks: (() => void)[] = [];
    return {
        whenUnmute: (callback: () => void) => callbacks.push(callback),
        run: () => callbacks.splice(0).forEach((callback) => callback()),
    };
};

describe('playMediaQuickly', () => {
    it('plays a media with sound muted, and gives it back its sound when asked to', () => {
        const { media, calls } = createMedia(false);
        const unmute = createUnmute();
        playMediaQuickly(media, unmute.whenUnmute);
        expect(calls).toEqual(['play muted=true']);
        expect(media.muted).toBe(true);
        unmute.run();
        expect(media.muted).toBe(false);
    });

    it('plays a muted media as is, and keeps it muted', () => {
        const { media, calls } = createMedia(true);
        const unmute = createUnmute();
        playMediaQuickly(media, unmute.whenUnmute);
        unmute.run();
        expect(calls).toEqual(['play muted=true']);
        expect(media.muted).toBe(true);
    });
});
