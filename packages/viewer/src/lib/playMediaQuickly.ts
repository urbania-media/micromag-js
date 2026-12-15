type PlayableMedia = Pick<HTMLMediaElement, 'muted' | 'play'>;

const afterTwoFrames = (callback: () => void) => {
    requestAnimationFrame(() => requestAnimationFrame(callback));
};

/**
 * Plays a media without blocking the page. On iOS, play() on a media with sound blocks the main
 * thread for ~700 ms (measured on an iPhone), so a screen change waited that long before its
 * transition started; play() on a muted media returns at once. The media starts muted and gets
 * its sound back when `whenUnmute` calls back.
 *
 * Giving the sound back blocks the page too (300 to 700 ms on an iPhone), so `whenUnmute` should
 * wait until nothing is animating: two frames later, the default, is in the middle of a screen
 * transition.
 */
export default function playMediaQuickly(
    media: PlayableMedia,
    whenUnmute: (callback: () => void) => unknown = afterTwoFrames,
): Promise<void> {
    if (media.muted) {
        return media.play();
    }
    media.muted = true;
    const played = media.play();
    whenUnmute(() => {
        media.muted = false;
    });
    return played;
}
