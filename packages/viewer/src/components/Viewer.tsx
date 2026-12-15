import classNames from 'classnames';
import createDebug from 'debug';
import React, {
    RefObject,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';
// import FocusLock from 'react-focus-lock';
import { FormattedMessage, useIntl } from 'react-intl';
import EventEmitter from 'wolfy87-eventemitter';

import type {
    DeviceScreen,
    MediaElement,
    RenderContext,
    ScreenComponent,
    Story,
    ViewerTheme,
} from '@micromag/core';
import { FontFaces, GoogleFonts, Meta } from '@micromag/core/components';
import {
    ScreenSizeProvider,
    StoryProvider,
    VideoRenditionProvider,
    ViewerProvider,
    usePlaybackContext,
    useSetting,
} from '@micromag/core/contexts';
import {
    useActivityDetector,
    useDimensionObserver,
    useDragProgress,
    useFullscreen,
    useParsedStory,
    usePrefersReducedMotion,
    useScreenSizeFromElement,
    useTrackScreenView,
} from '@micromag/core/hooks';
import {
    getColorAsString,
    getDeviceScreens,
    getMediaFilename,
    getMediaIsPlaying,
    getMediaSrc,
    getScreenFonts,
    getVideoRendition,
    mergeRefs,
} from '@micromag/core/utils';
import type { VideoRendition } from '@micromag/core/utils';
import { ShareIncentive } from '@micromag/elements/all';

import useKeyboardShortcuts from '../hooks/useKeyboardShortcuts';
import useSafeAreaInsets from '../hooks/useSafeAreaInsets';
import useScreenInteraction from '../hooks/useScreenInteraction';
import useStableHandler from '../hooks/useStableHandler';
import useTransitionMetrics from '../hooks/useTransitionMetrics';
import type { ViewerTransitionMetric } from '../lib/TransitionMeasure';
import checkClickable from '../lib/checkClickable';
import checkDraggable from '../lib/checkDraggable';
import getVideoRenditionCommitDelay from '../lib/getVideoRenditionCommitDelay';
import getViewerFillsViewport from '../lib/getViewerFillsViewport';
import playMediaQuickly from '../lib/playMediaQuickly';
import preloadFonts from '../lib/preloadFonts';
import stopDragEventsPropagation from '../lib/stopDragEventsPropagation';
import waitForMediaCanPlay from '../lib/waitForMediaCanPlay';

import type { ScreenErrorInfo } from './ScreenErrorBoundary';
import ViewerMenu from './ViewerMenu';
import ViewerScreenSection from './ViewerScreenSection';
import Button from './buttons/Button';
import NavigationButton from './buttons/NavigationButton';
import ArrowHint from './partials/ArrowHint';
import HandTap from './partials/HandTap';
import OverscrollStyle from './partials/OverscrollStyle';
import PlaybackControls from './partials/PlaybackControls';
import WebView from './partials/WebView';

import styles from '../styles/viewer.module.css';

// @todo export from somewhere else; or use as props in possible component for screen transitions
const SPRING_CONFIG_TIGHT = { tension: 300, friction: 35 }; // tight
const DRAG_PROGRESS_ACTIVATION_THRESHOLD = 0.3;
const DRAG_VELOCITY_ACTIVATION_THRESHOLD = 0.3;
const DEFAULT_TRANSITION_TYPE_LANDSCAPE = 'carousel';
const DEFAULT_TRANSITION_TYPE_PORTRAIT = 'stack';
const SHARE_INCENTIVE_TIMEOUT = 6000;
// The sound comes back at the latest after this delay, when no transition follows a screen change
const UNMUTE_FALLBACK_DELAY = 1000;

const subscribeToNothing = () => () => {};

const debug = createDebug('micromag:viewer');

function updateMediaPlaying(
    currentMedia: MediaElement | null,
    lastMedia: MediaElement | null,
    playing: boolean,
    whenUnmute?: (callback: () => void) => unknown,
) {
    if (
        currentMedia !== null &&
        playing &&
        currentMedia.dataset.forcePlaying !== 'true' &&
        !getMediaIsPlaying(currentMedia)
    ) {
        if (lastMedia !== null) {
            debug('Pause media: %s', getMediaFilename(getMediaSrc(lastMedia)));
            lastMedia.dataset.forcePlaying = 'false';
            lastMedia.pause();
        }
        debug('Force playing media: %s', getMediaFilename(getMediaSrc(currentMedia)));
        playMediaQuickly(currentMedia, whenUnmute).catch(() => {});
        currentMedia.dataset.forcePlaying = 'true';
    }
}

interface ViewerProps {
    story?: Story | null;
    basePath?: string | null;
    theme?: ViewerTheme | null;
    width?: number | null;
    height?: number | null;
    screen?: string | null;
    screenState?: string | null;
    deviceScreens?: DeviceScreen[];
    renderContext?: RenderContext;
    onScreenChange?: ((screen: ScreenComponent, index: number) => void) | null;
    tapNextScreenWidthPercent?: number;
    tapMaximumDuration?: number;
    longPressPauseDelay?: number;
    storyIsParsed?: boolean;
    neighborScreensActive?: number;
    neighborScreenOffset?: number;
    neighborScreenScale?: number;
    /**
     * Delay before the other neighbours (backward, and forward beyond the next screen) start loading.
     * The next screen starts as soon as the media of the current screen can play, and at the latest
     * after this delay.
     */
    neighborPreloadDelay?: number;
    neighborPreloadBackward?: boolean;
    neighborPreloadScreens?: number | null;
    topSafezoneHeight?: number | null;
    bottomSafezoneHeight?: number | null;
    menuDotsButtons?: React.ReactNode | null;
    menuIsScreenWidth?: boolean;
    menuHeader?: React.ReactNode | null;
    menuFooter?: React.ReactNode | null;
    menuItems?: (string | React.ReactNode)[];
    shareBasePath?: string | null;
    shareOptions?: string[] | null;
    afterShareMenuButton?: React.ReactNode | null;
    beforeScreensMenuButton?: React.ReactNode | null;
    backToFirstScreenTimeout?: number | null;
    closeable?: boolean;
    readyWithoutSize?: boolean;
    withMetadata?: boolean;
    withMicromagBranding?: boolean;
    withoutGestures?: boolean;
    withoutMenu?: boolean;
    withoutScreensMenu?: boolean;
    withoutShareMenu?: boolean;
    withoutSkipLinks?: boolean;
    withoutMenuShadow?: boolean;
    withoutFullscreen?: boolean;
    withoutNavigationArrow?: boolean;
    withoutTransitions?: boolean;
    withNeighborScreens?: boolean;
    withFullscreenWebView?: boolean;
    withNavigationHint?: boolean | string;
    withoutPlaybackControls?: boolean;
    withoutAutoUnmute?: boolean;
    onClose?: ((...args: unknown[]) => void) | null;
    onInteraction?: ((...args: unknown[]) => void) | null;
    onEnd?: ((...args: unknown[]) => void) | null;
    onViewModeChange?: ((...args: unknown[]) => void) | null;
    onMenuChange?: ((...args: unknown[]) => void) | null;
    /** Called after each screen change in view mode with timings of the transition */
    onTransitionMetric?: ((metric: ViewerTransitionMetric) => void) | null;
    /** Called when a screen fails to render; the screen shows a fallback and the rest keeps working */
    onScreenError?:
        | ((
              error: Error,
              info: ScreenErrorInfo & { screen: ScreenComponent; index: number },
          ) => void)
        | null;
    currentScreenMedia?: RefObject<MediaElement> | null;
    screensMedias?: RefObject<MediaElement[]> | null;
    screenSizeOptions?: {
        withoutMaxSize?: boolean;
        desktopHeightRatio?: number;
        screenRatio?: number;
    } | null;
    className?: string | null;
}

const defaultMenuItems = ['share', 'main'];
const defaultDeviceScreens = getDeviceScreens();

function Viewer({
    story = null,
    basePath = null,
    theme: viewerTheme = null,
    width = null,
    height = null,
    screen: screenId = null,
    screenState = null,
    deviceScreens = defaultDeviceScreens,
    renderContext = 'view',
    tapNextScreenWidthPercent = 0.8,
    tapMaximumDuration = 1500,
    longPressPauseDelay = 500,
    storyIsParsed = false,
    neighborScreensActive = 1,
    neighborScreenOffset = 105,
    neighborScreenScale = 0.8,
    neighborPreloadDelay = 2000,
    neighborPreloadBackward = true,
    neighborPreloadScreens = null,
    topSafezoneHeight = null,
    bottomSafezoneHeight = null,
    menuIsScreenWidth = false,
    menuHeader = null,
    menuFooter = null,
    menuItems = defaultMenuItems,
    shareBasePath = null,
    shareOptions = null,
    afterShareMenuButton = null,
    beforeScreensMenuButton = null,
    backToFirstScreenTimeout = null,
    menuDotsButtons = null,
    closeable = false,
    readyWithoutSize = false,
    withMetadata = false,
    withMicromagBranding = false,
    withoutGestures = false,
    withoutMenu = false,
    withoutScreensMenu = false,
    withoutShareMenu = false,
    withoutSkipLinks = false,
    withoutMenuShadow = false,
    withoutNavigationArrow = false,
    withoutTransitions = false,
    withNeighborScreens = false,
    withFullscreenWebView = false,
    withNavigationHint = 'hand',
    withoutPlaybackControls = false,
    withoutAutoUnmute = false,
    onClose: onCloseViewer = null,
    onInteraction = null,
    onEnd = null,
    onScreenChange = null,
    onViewModeChange = null,
    onMenuChange = null,
    onTransitionMetric = null,
    onScreenError = null,
    currentScreenMedia = null,
    screensMedias = null,
    screenSizeOptions = null,
    className = null,
}: ViewerProps) {
    const intl = useIntl();
    /**
     * Screen Data + Processing
     */
    const parsedStory = useParsedStory(story, { disabled: storyIsParsed }) || {};
    const { components: screens = [], title = null, metadata = null, fonts = null } = parsedStory;
    const screensCount = screens.length;
    const [eventsManager] = useState(() => new EventEmitter());
    const screenIndex = Math.max(
        0,
        screens.findIndex((it) => `${it.id}` === `${screenId}`),
    );
    const currentScreen = screens[screenIndex] || null;
    const { parameters: screenParameters } = currentScreen || {};
    const { metadata: screenMetadata } = screenParameters || {};
    const { title: screenTitle = null, description: screenDescription = null } =
        screenMetadata || {};
    const finalTitle = screenTitle !== null ? screenTitle : title;
    const finalMetadata =
        screenDescription !== null ? { ...metadata, description: screenDescription } : metadata;

    const screensMediasRef = useRef<MediaElement[]>([]);

    useImperativeHandle(currentScreenMedia, () => screensMediasRef.current[screenIndex] || null, [
        screenIndex,
    ]);
    useImperativeHandle(screensMedias, () => screensMediasRef.current, [
        story,
        screens,
        screenIndex,
    ]);

    /**
     * Screen Layout
     */
    const { textStyles, colors } = viewerTheme || {};

    const { primary: primaryColor = null, focus: focusColor = null } = colors || {};
    const finalFocusColor = getColorAsString(focusColor || primaryColor);

    const { title: themeTextStyle = null } = textStyles || {};
    const { fontFamily: themeFont = null } = themeTextStyle || {};

    // Fonts: declared only, the browser downloads the files the mounted screens use. Those of the
    // other screens are loaded in the background (see the `preloadFonts` effect below)
    const finalFonts = [...(fonts || []), themeFont].filter((font) => font !== null);

    const isView = renderContext === 'view';
    const isStatic = renderContext === 'static';
    const isCapture = renderContext === 'capture';
    const isEditor = renderContext === 'edit';

    const withoutScreensTransforms = isStatic || isCapture;

    const {
        playing,
        setPlaying,
        // setControls,
        controls: playbackControls = false,
        controlsVisible: playbackControlsVisible = false,
        media: playbackMedia = null,
        completed: mediaCompleted = false,
        isBackground: isBackgroundVideo = false,
        setMuted = null,
    } = usePlaybackContext();

    const playbackHelpVisible = playbackControls && playbackControlsVisible;

    const { ref: playbackControlsContainerRef, height: playbackControlsContainerHeight = 0 } =
        useDimensionObserver();

    const trackScreenView = useTrackScreenView();

    const containerRef = useRef(null);
    const {
        ref: screenSizeRef,
        fullWidth: viewerWidth,
        fullHeight: viewerHeight,
        screenSize,
        scale: screenScale,
    } = useScreenSizeFromElement({
        width,
        height,
        screens: deviceScreens,
        ...screenSizeOptions,
    });

    const {
        width: screenWidth = null,
        height: screenHeight = null,
        landscape = false,
        menuOverScreen = false,
    } = screenSize || {};
    const screenContainerWidth =
        screenScale !== null && screenWidth !== null ? screenWidth * screenScale : screenWidth;
    const screenContainerHeight =
        screenScale !== null && screenHeight !== null ? screenHeight * screenScale : screenHeight;

    const hasSize = screenWidth > 0 && screenHeight > 0;
    const ready = hasSize || readyWithoutSize;

    /**
     * Fonts of the other screens: loaded in the background once the screens show, nearest screens
     * first (next before previous), so a screen does not appear in a fallback font and switch to
     * its own font after the transition. The current screen loads its fonts by rendering its text.
     */
    useEffect(() => {
        if (!ready || !isView) {
            return undefined;
        }
        const screensFonts = screens
            .map((screen, index) => ({
                fonts: index !== screenIndex ? getScreenFonts(screen) : [],
                distance: Math.abs(index - screenIndex) - (index > screenIndex ? 0.5 : 0),
            }))
            .filter(({ fonts }) => fonts.length > 0)
            .sort(({ distance: a }, { distance: b }) => a - b)
            .map(({ fonts }) => fonts);
        return screensFonts.length > 0 ? preloadFonts(screensFonts) : undefined;
    }, [ready, isView, screens, screenIndex]);

    /**
     * Video rendering: one H.264 file for every video of the session (see `getVideoRendition`).
     * `h264` by default, or the one forced by the setting `videoRendition`, and `h264` outside of
     * the view context: known from the first render, server included, so videos mount with their
     * `<source>`. In `auto` (chosen by the host), the frame and the connection are only known on
     * the client: the choice is made once with the measured frame and never changes (resize,
     * rotation or connection change).
     */
    const videoRenditionSetting = useSetting('videoRendition', 'h264');
    const [videoRendition, setVideoRendition] = useState<VideoRendition | null>(() =>
        videoRenditionSetting !== 'auto' || !isView
            ? getVideoRendition({ setting: isView ? videoRenditionSetting : 'h264' })
            : null,
    );
    // The choice waits for the measured frame, even when the screens show before it
    // (`readyWithoutSize`): the window width is only used if the frame never gets a size
    const videoRenditionCommitDelay = getVideoRenditionCommitDelay({ ready, hasSize });
    // False on the server and while hydrating its HTML, true in a client render
    const isClientRender = useSyncExternalStore(
        subscribeToNothing,
        () => true,
        () => false,
    );
    // In a client render, chosen during the render that measures the frame rather than in an
    // effect after it: the screens show with that render, so their videos never mount without
    // `<source>`. On iOS, a video that got its source after mounting and was played at once
    // sometimes stayed on its first frame. The server HTML has no source: hydration keeps it, the
    // effect below chooses after.
    if (videoRendition === null && videoRenditionCommitDelay === 0 && isClientRender) {
        setVideoRendition(
            getVideoRendition({
                setting: videoRenditionSetting,
                width: screenContainerWidth > 0 ? screenContainerWidth : null,
            }),
        );
    }
    useEffect(() => {
        if (
            videoRendition !== null ||
            videoRenditionCommitDelay === null ||
            (videoRenditionCommitDelay === 0 && isClientRender)
        ) {
            return undefined;
        }
        const commit = () =>
            setVideoRendition(
                getVideoRendition({
                    setting: videoRenditionSetting,
                    width: screenContainerWidth > 0 ? screenContainerWidth : null,
                }),
            );
        if (videoRenditionCommitDelay === 0) {
            commit();
            return undefined;
        }
        const timeout = setTimeout(commit, videoRenditionCommitDelay);
        return () => {
            clearTimeout(timeout);
        };
    }, [
        videoRendition,
        videoRenditionCommitDelay,
        videoRenditionSetting,
        screenContainerWidth,
        isClientRender,
    ]);

    const trackingEnabled = isView;
    useEffect(() => {
        if (trackingEnabled && currentScreen !== null) {
            trackScreenView(currentScreen, screenIndex);
        }
    }, [currentScreen, screenIndex, trackScreenView, trackingEnabled]);

    useEffect(() => {
        if (ready && onViewModeChange !== null) {
            onViewModeChange({ landscape, menuOverScreen });
        }
    }, [ready, landscape, menuOverScreen, onViewModeChange]);

    // CSS variable
    useEffect(() => {
        if (containerRef.current === null) {
            return;
        }

        if (finalFocusColor !== null) {
            containerRef.current.style.setProperty('--mm-focus-color', finalFocusColor);
        }
    }, [finalFocusColor, containerRef]);

    // The next screen preloads as soon as the current media can play, the other neighbours after
    // `neighborPreloadDelay`, so they don't compete with the next screen for bandwidth
    const [preloadNext, setPreloadNext] = useState(false);
    const [preloadNeighbors, setPreloadNeighbors] = useState(false);
    // They start again once the new screen is current, not at the tap: until the host passes the
    // new `screen`, the screen being navigated to is still the next one, and dropping its preload
    // removes the sources of its video. Safari then loads the video again from the start, so it
    // slides in black and only shows a picture after the transition.
    const [preloadScreenIndex, setPreloadScreenIndex] = useState(screenIndex);
    // The screen being left stays loaded: it is still visible during the transition, and
    // dropping its preload removed the sources of its video (or unmounted its video background)
    // in the first frame of the animation. On an iPhone the screen went black or its video
    // collapsed while it slid out.
    const [leftScreenIndex, setLeftScreenIndex] = useState<number | null>(null);
    if (preloadScreenIndex !== screenIndex) {
        setLeftScreenIndex(preloadScreenIndex);
        setPreloadScreenIndex(screenIndex);
        setPreloadNext(false);
        setPreloadNeighbors(false);
    }

    /**
     * Screen Transitions
     */
    const transitionType =
        landscape && withNeighborScreens
            ? DEFAULT_TRANSITION_TYPE_LANDSCAPE
            : DEFAULT_TRANSITION_TYPE_PORTRAIT;

    /**
     * Screen Navigation
     */
    const lastScreenMediaRef = useRef<MediaElement | null>(null);

    // The media of the new screen plays muted and gets its sound back once the transition is
    // over. Giving it back blocks the page for 300 to 700 ms on an iPhone (Safari timeline): two
    // frames after the tap, the slide froze about a third of the way.
    const pendingUnmuteRef = useRef<{
        unmute: () => void;
        transitionStarted: boolean;
        timeout: ReturnType<typeof setTimeout>;
    } | null>(null);
    const flushPendingUnmute = () => {
        const pending = pendingUnmuteRef.current;
        if (pending !== null) {
            pendingUnmuteRef.current = null;
            clearTimeout(pending.timeout);
            pending.unmute();
        }
    };
    const unmuteAfterTransition = (unmute: () => void) => {
        // A media left before its transition ended gets its sound back now, or it would stay
        // muted the next time it plays
        flushPendingUnmute();
        pendingUnmuteRef.current = {
            unmute,
            // A tap during a transition: its end is the one to wait for
            transitionStarted: transitioning,
            timeout: setTimeout(flushPendingUnmute, UNMUTE_FALLBACK_DELAY),
        };
    };

    const changeIndex = (index) => {
        if (index === screenIndex) {
            return;
        }

        const lastScreenMedia = lastScreenMediaRef.current;
        const screenMedia = screensMediasRef.current[index] || null;

        updateMediaPlaying(
            screenMedia,
            lastScreenMedia,
            playing,
            isView && !withoutTransitions ? unmuteAfterTransition : undefined,
        );

        lastScreenMediaRef.current = screenMedia;

        if (onScreenChange !== null) {
            onScreenChange(screens[index], index);
        }
    };

    const onScreenNavigate = ({ index, newIndex, end, direction }) => {
        if (end && onEnd !== null) {
            onEnd();
        }
        changeIndex(newIndex);
        eventsManager.emit('navigate', {
            index,
            newIndex,
            direction,
            end,
        });
        if (end) {
            eventsManager.emit('navigate_end');
        } else {
            eventsManager.emit(`navigate_${direction}`, newIndex);
        }
    };

    // Stable: they are in the viewer context, read by every screen
    const gotoPreviousScreen = useStableHandler(() => {
        changeIndex(Math.max(0, screenIndex - 1));
    });

    const gotoNextScreen = useStableHandler(() => {
        changeIndex(Math.min(screens.length - 1, screenIndex + 1));
    });

    const [hasInteracted, setHasInteracted] = useState(false);
    const [wasUnmuted, setWasUnmuted] = useState(false);
    const onInteractionPrivate = ({ target = null } = {}) => {
        if (onInteraction !== null) {
            onInteraction();
        }
        if (!hasInteracted) {
            setHasInteracted(true);
        }

        if (
            !withoutAutoUnmute &&
            !wasUnmuted &&
            setMuted !== null &&
            (target === null || !checkClickable(target))
        ) {
            setMuted(false);
            setWasUnmuted(true);
        }
    };

    const {
        interact: interactWithScreen,
        currentScreenInteractionEnabled,
        enableInteraction,
        disableInteraction,
    } = useScreenInteraction({
        screens,
        screenIndex,
        screenWidth: screenContainerWidth,
        disableCurrentScreenNavigation: !isView,
        nextScreenWidthPercent: tapNextScreenWidthPercent,
        onInteract: onInteractionPrivate,
        onNavigate: onScreenNavigate,
    });

    // Long press to pause playback. The press is a timer, not state: a state change on
    // pointerdown re-rendered the whole viewer in the frame where the transition starts.
    const [longPressPaused, setLongPressPaused] = useState(false);
    const [longPressScreenIndex, setLongPressScreenIndex] = useState(screenIndex);
    if (screenIndex !== longPressScreenIndex && longPressPaused) {
        setLongPressPaused(false);
    }
    const longPressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressCanPauseRef = useRef(false);
    const { tagName: playbackMediaTagName = null } = playbackMedia || {};
    const canLongPressPause = playing && playbackMediaTagName === 'VIDEO';
    useEffect(() => {
        longPressCanPauseRef.current = canLongPressPause;
    }, [canLongPressPause]);
    const cancelLongPress = () => {
        if (longPressTimeoutRef.current !== null) {
            clearTimeout(longPressTimeoutRef.current);
            longPressTimeoutRef.current = null;
        }
    };
    // A screen change or unmount cancels the press
    useEffect(
        () => () => {
            if (longPressTimeoutRef.current !== null) {
                clearTimeout(longPressTimeoutRef.current);
                longPressTimeoutRef.current = null;
            }
        },
        [screenIndex],
    );

    const onPointerDown = (e) => {
        if (checkClickable(e.target)) {
            return;
        }
        cancelLongPress();
        if (!longPressCanPauseRef.current) {
            return;
        }
        const pressScreenIndex = screenIndex;
        longPressTimeoutRef.current = setTimeout(() => {
            longPressTimeoutRef.current = null;
            if (!longPressCanPauseRef.current) {
                return;
            }
            setPlaying(false);
            setLongPressPaused(true);
            setLongPressScreenIndex(pressScreenIndex);
        }, longPressPauseDelay);
    };

    const onTap = ({
        currentTarget,
        event,
        target,
        xy: [x, y],
        elapsedTime,
        args: [bindState],
    }) => {
        cancelLongPress();
        const { playing: currentPlaying = false, longPressPaused: currentLongPressPaused = false } =
            bindState || {};
        if (!currentPlaying && currentLongPressPaused) {
            setPlaying(true);
            setLongPressPaused(false);
            return;
        }
        if (tapMaximumDuration !== null && elapsedTime > tapMaximumDuration) {
            return;
        }
        // if (event) {
        //     event.stopPropagation();
        // }
        interactWithScreen({
            event,
            target,
            currentTarget,
            index: screenIndex,
            x,
            y,
        });
    };

    const computeScreenProgress = ({ active, movement: [mx], velocity: [vx] }) => {
        const p = mx / screenContainerWidth; // drag "ratio": how much of the screen width has been swiped?
        const forwards = mx < 0; // true if swiping to left (to navigate forwards)
        const newIndex = !forwards ? screenIndex - 1 : screenIndex + 1; // which item index are we moving towards?
        const reachedThreshold =
            vx > DRAG_VELOCITY_ACTIVATION_THRESHOLD ||
            Math.abs(p) > DRAG_PROGRESS_ACTIVATION_THRESHOLD;
        const reachedBounds = newIndex < 0 || newIndex >= screensCount; // have we reached the end of the stack?
        const damper = reachedBounds ? 0.1 : 1;
        const progress = Math.max(-1, Math.min(1, p * damper));

        if (!active) {
            return reachedThreshold && !reachedBounds ? newIndex : screenIndex;
        }
        return screenIndex - progress;
    };

    const onScreenProgress = (progress, { active, args: [bindState] }) => {
        const { playing: currentPlaying = false, longPressPaused: currentLongPressPaused = false } =
            bindState || {};
        if (!active) {
            cancelLongPress();
        }
        if (!active && !currentPlaying && currentLongPressPaused) {
            setPlaying(true);
            setLongPressPaused(false);
        }
        const delta = Math.abs(progress - screenIndex);
        const reachedBounds = progress < 0 || progress >= screensCount; // have we reached the end of the stack?
        if (!active && delta === 1 && !reachedBounds) {
            onScreenNavigate({
                index: screenIndex,
                newIndex: progress,
                end: progress === screensCount - 1,
                direction: progress > screenIndex ? 1 : -1,
            });
        }
    };

    const menuVisible = screensCount === 0 || currentScreenInteractionEnabled;
    const navigationDisabled = currentScreenInteractionEnabled === false;

    // Stable callback, so that the screens are not rendered again when the host passes a new one
    const onScreenErrorPrivate = useStableHandler(
        (error: Error, info: ScreenErrorInfo & { screen: ScreenComponent; index: number }) => {
            if (onScreenError !== null) {
                onScreenError(error, info);
            }
        },
    );

    // With reduced motion, the screens change without animation (taps, swipes and keys)
    const prefersReducedMotion = usePrefersReducedMotion();
    const {
        dragging: isDragging,
        transitioning,
        progress: progressSpring,
        bind: dragContentBind,
        direction: transitionDirection,
    } = useDragProgress({
        progress: screenIndex,
        disabled: !isView || withoutTransitions,
        dragDisabled: withoutGestures || !currentScreenInteractionEnabled,
        computeProgress: computeScreenProgress,
        onProgress: onScreenProgress,
        onPointerDown,
        onTap,
        springParams: {
            config: SPRING_CONFIG_TIGHT,
            ...(prefersReducedMotion ? { immediate: true } : null),
        },
        dragOptions: {
            filterTaps: true,
            axis: 'x',
            pointer: {
                keys: false,
            },
        },
    });

    useEffect(() => {
        const pending = pendingUnmuteRef.current;
        if (pending === null) {
            return;
        }
        if (transitioning) {
            pending.transitionStarted = true;
        } else if (pending.transitionStarted) {
            flushPendingUnmute();
        }
    }, [transitioning]);

    useEffect(() => flushPendingUnmute, []);

    useTransitionMetrics({
        screens,
        screenIndex,
        progress: progressSpring,
        mediasRef: screensMediasRef,
        onMetric: onTransitionMetric,
        disabled: !isView,
    });

    const originalDragBindings = dragContentBind({ playing, longPressPaused });
    const dragBindings = {
        onClickCapture: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onClickCapture?.(e) : null,
        onLostPointerCapture: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onLostPointerCapture?.(e) : null,
        onPointerCancel: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onPointerCancel?.(e) : null,
        onPointerDown: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onPointerDown?.(e) : null,
        onPointerMove: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onPointerMove?.(e) : null,
        onPointerUp: (e) =>
            !checkClickable(e.target) ? originalDragBindings?.onPointerUp?.(e) : null,
        onScroll: (e) => (!checkClickable(e.target) ? originalDragBindings?.onScroll?.(e) : null),
    };

    const {
        ref: fullscreenRef,
        toggle: toggleFullscreen,
        active: fullscreenActive,
        enabled: fullscreenEnabled,
    } = useFullscreen();

    // Full page or fullscreen viewer: the page scrolling and the system areas (notch, home
    // indicator) concern it. An embedded viewer leaves them to the host page.
    const fillsViewport = fullscreenActive || getViewerFillsViewport(viewerWidth, viewerHeight);
    const { bottom: safeAreaBottom } = useSafeAreaInsets({ disabled: !fillsViewport });

    // Get element height
    const { ref: menuDotsContainerRef, height: menuDotsContainerHeight = 0 } =
        useDimensionObserver();

    // Stable, so that the menu doesn't render again with the viewer
    const onClickScreen = useStableHandler(({ screenId: itemScreenId }) => {
        onInteractionPrivate();

        const index = screens.findIndex(({ id }) => id === itemScreenId);
        changeIndex(index);
    });

    const onContextMenu = (e) => {
        if (!landscape) {
            e.preventDefault();
            return false;
        }
        return true;
    };

    const overscrollStyle = <OverscrollStyle active={fillsViewport} />;

    useKeyboardShortcuts(
        {
            f: () => toggleFullscreen(),
            arrowleft: () => {
                if (!checkDraggable(document.activeElement)) {
                    gotoPreviousScreen();
                }
            },
            arrowright: () => {
                if (!checkDraggable(document.activeElement)) {
                    gotoNextScreen();
                }
            },
            // ' ': () => gotoNextScreen(),
        },
        {
            disabled: renderContext !== 'view',
            containerRef,
        },
    );

    // const onClickSkipToContent = useCallback(() => {
    //     const contentElement = document.getElementById('content') || null;
    //     if (contentElement !== null) {
    //         contentElement.focus();
    //     }
    // }, []);

    const onClickSkipToPlaybackControls = () => {
        const controlsElement = document.getElementById('controls');

        if (controlsElement) {
            const buttons = controlsElement.querySelectorAll('button[tabindex]');
            const firstFocusableButton =
                Array.from(buttons).find((button: HTMLButtonElement) => button.tabIndex >= 0) ||
                null;

            if (firstFocusableButton !== null) {
                (firstFocusableButton as HTMLButtonElement).focus({ preventScroll: true });
            }
        }
    };

    const [currentShareIncentive, setCurrentShareIncentive] = useState(null);
    const [shareIncentiveVisible, setShareIncentiveVisible] = useState(false);
    const { header = null } = currentScreen || {};
    const { shareIncentive = null } = header || {};
    const { active: hasShareIncentive = false, label: shareIncentiveLabel = null } =
        shareIncentive || {};
    const { label: currentShareIncentiveLabel = null } = currentShareIncentive || {};
    const { body: incentiveLabel = null } = shareIncentiveLabel || {};
    const { body: currentIncentiveLabel = null } = currentShareIncentiveLabel || {};

    if (hasShareIncentive && incentiveLabel !== currentIncentiveLabel) {
        setCurrentShareIncentive(shareIncentive);
        setShareIncentiveVisible(true);
    }

    useEffect(() => {
        if (!shareIncentiveVisible || !isView) {
            return () => {};
        }
        const timeout = setTimeout(() => {
            setShareIncentiveVisible(false);
        }, SHARE_INCENTIVE_TIMEOUT);

        return () => {
            clearTimeout(timeout);
        };
    }, [shareIncentiveVisible, isView]);

    useEffect(() => {
        if (preloadNext || !ready) {
            return () => {};
        }
        return waitForMediaCanPlay(screensMediasRef.current[screenIndex] || null, {
            timeout: neighborPreloadDelay,
            onReady: () => setPreloadNext(true),
        });
    }, [preloadNext, ready, screenIndex, neighborPreloadDelay]);

    useEffect(() => {
        if (preloadNeighbors) {
            return () => {};
        }
        const timeout = setTimeout(() => {
            setPreloadNeighbors(true);
        }, neighborPreloadDelay);
        return () => {
            clearTimeout(timeout);
        };
    }, [preloadNeighbors, neighborPreloadDelay]);

    let topHeight = 0;
    if (topSafezoneHeight !== null) {
        topHeight = topSafezoneHeight / screenScale;
    } else if (menuOverScreen && currentScreenInteractionEnabled) {
        topHeight = menuDotsContainerHeight / screenScale;
    }

    let bottomHeight = 0;
    if (bottomSafezoneHeight !== null) {
        bottomHeight = bottomSafezoneHeight / screenScale;
    } else if (
        playbackControls &&
        (playbackControlsVisible || !playing) &&
        currentScreenInteractionEnabled
    ) {
        bottomHeight = playbackControlsContainerHeight / screenScale;
    } else if (safeAreaBottom > 0) {
        bottomHeight = safeAreaBottom / screenScale;
    }

    const NavigationHint = withNavigationHint === 'hand' ? HandTap : ArrowHint;

    const { ref: activityRef, detected: activityDetected } = useActivityDetector({
        disabled: !isView,
        timeout: 2000,
    });

    const hasMediaCompleted = playbackMedia !== null && !isBackgroundVideo ? mediaCompleted : true;
    const shouldStartBackToFirstScreenTimeout =
        backToFirstScreenTimeout !== null &&
        isView &&
        screensCount > 1 &&
        screenIndex !== 0 &&
        hasMediaCompleted &&
        !isDragging &&
        !activityDetected;
    useEffect(() => {
        if (!shouldStartBackToFirstScreenTimeout) {
            return () => {};
        }
        const timeout = setTimeout(() => {
            changeIndex(0);
        }, backToFirstScreenTimeout);
        return () => {
            clearTimeout(timeout);
        };
    }, [shouldStartBackToFirstScreenTimeout, backToFirstScreenTimeout, changeIndex]);

    return (
        <StoryProvider story={parsedStory}>
            <ScreenSizeProvider size={screenSize}>
                <VideoRenditionProvider rendition={videoRendition}>
                    <ViewerProvider
                        events={eventsManager}
                        menuVisible={menuVisible}
                        menuOverScreen={menuOverScreen}
                        width={viewerWidth}
                        height={viewerHeight}
                        topHeight={topHeight}
                        bottomHeight={bottomHeight}
                        activityDetected={activityDetected}
                        bottomSidesWidth={
                            (playbackControlsVisible || !playing || playbackMedia !== null) &&
                            currentScreenInteractionEnabled
                                ? 60 / screenScale
                                : 0
                        }
                        gotoPreviousScreen={gotoPreviousScreen}
                        gotoNextScreen={gotoNextScreen}
                        disableInteraction={disableInteraction}
                        enableInteraction={enableInteraction}
                    >
                        {withMetadata ? (
                            <Meta title={finalTitle} metadata={finalMetadata}>
                                {overscrollStyle}
                            </Meta>
                        ) : (
                            overscrollStyle
                        )}
                        <FontFaces fonts={finalFonts} />
                        <GoogleFonts fonts={finalFonts} />
                        <div
                            className={classNames([
                                styles.container,
                                screenSize.screens.map(
                                    (screenName) => `story-screen-${screenName}`,
                                ),
                                className,
                                {
                                    [styles.landscape]: landscape,
                                    [styles.withoutGestures]: withoutGestures,
                                    [styles.hideMenu]: !menuVisible,
                                    [styles.disableMenu]: navigationDisabled,
                                    [styles.fadeMenu]:
                                        playing && playbackControls && !playbackControlsVisible,
                                    [styles.ready]: ready || withoutScreensTransforms,
                                    [styles.hasInteracted]: hasInteracted,
                                    [styles.isDragging]: isDragging,
                                    [styles.fillsViewport]: fillsViewport,
                                },
                            ])}
                            ref={mergeRefs(containerRef, fullscreenRef, activityRef, screenSizeRef)}
                            data-micromag-viewer=""
                            onContextMenu={onContextMenu}
                        >
                            {/* Announce screen change on screen reader */}
                            <div
                                className={styles.ariaAnnouncement}
                                id="announce"
                                aria-live="polite"
                            >
                                <FormattedMessage
                                    defaultMessage="Screen {current} of {length}"
                                    description="Aria announcement"
                                    values={{
                                        current: screenIndex + 1,
                                        length: screens.length,
                                    }}
                                />
                            </div>
                            {!withoutSkipLinks ? (
                                <nav
                                    aria-label={intl.formatMessage({
                                        defaultMessage: 'Skip Links',
                                        description: 'Nav aria label',
                                    })}
                                    className={styles.accessibilityLinks}
                                >
                                    <a
                                        href="#content"
                                        className={classNames([
                                            styles.accessibilityLink,
                                            'skip-link',
                                        ])}
                                    >
                                        <FormattedMessage
                                            defaultMessage="Skip to content"
                                            description="Button label"
                                        />
                                    </a>
                                    {playbackHelpVisible ? (
                                        <>
                                            <Button
                                                onClick={onClickSkipToPlaybackControls}
                                                aria-disabled={
                                                    withoutPlaybackControls ||
                                                    !playbackControlsVisible
                                                }
                                                aria-describedby="disabledReason"
                                                className={classNames([
                                                    styles.accessibilityButton,
                                                    {
                                                        [styles.disabled]:
                                                            withoutPlaybackControls ||
                                                            !playbackControlsVisible,
                                                    },
                                                ])}
                                            >
                                                <FormattedMessage
                                                    defaultMessage="Skip to controls"
                                                    description="Button label"
                                                />
                                            </Button>
                                            {withoutPlaybackControls || !playbackControlsVisible ? (
                                                <div
                                                    role="tooltip"
                                                    className={styles.tooltipBox}
                                                    id="disabledReason"
                                                >
                                                    <span className={styles.tooltip}>
                                                        <FormattedMessage
                                                            defaultMessage="No controls available"
                                                            description="Tooltip"
                                                        />
                                                    </span>
                                                </div>
                                            ) : null}
                                        </>
                                    ) : null}
                                </nav>
                            ) : null}
                            {!withoutMenu ? (
                                <ViewerMenu
                                    story={parsedStory}
                                    currentScreenIndex={screenIndex}
                                    withShadow={menuOverScreen && !withoutMenuShadow}
                                    toggleFullscreen={toggleFullscreen}
                                    fullscreenActive={fullscreenActive}
                                    fullscreenEnabled={fullscreenEnabled}
                                    menuDotsButtons={menuDotsButtons}
                                    closeable={closeable}
                                    shareBasePath={shareBasePath || basePath}
                                    shareOptions={shareOptions}
                                    screenSize={screenSize}
                                    menuWidth={menuIsScreenWidth ? screenContainerWidth : null}
                                    theme={viewerTheme}
                                    previewHeader={menuHeader}
                                    previewFooter={menuFooter}
                                    trackingEnabled={trackingEnabled}
                                    onClickScreen={onClickScreen}
                                    onClickCloseViewer={onCloseViewer}
                                    onChange={onMenuChange}
                                    withDotItemClick={screenContainerWidth > 400}
                                    withoutScreensMenu={withoutScreensMenu}
                                    withoutShareMenu={withoutShareMenu}
                                    menuItems={menuItems}
                                    afterShareMenuButton={afterShareMenuButton}
                                    beforeScreensMenuButton={beforeScreensMenuButton}
                                    withMicromagBranding={withMicromagBranding}
                                    refDots={menuDotsContainerRef}
                                />
                            ) : null}
                            {ready || withoutScreensTransforms ? (
                                <div className={styles.content} {...dragBindings}>
                                    {!withoutNavigationArrow &&
                                    !withNeighborScreens &&
                                    !navigationDisabled &&
                                    screenIndex > 0 &&
                                    screens.length > 1 ? (
                                        <NavigationButton
                                            direction="previous"
                                            className={classNames([
                                                styles.navButton,
                                                styles.previous,
                                            ])}
                                            onClick={gotoPreviousScreen}
                                            ariaLabel={intl.formatMessage({
                                                defaultMessage: 'Go to previous screen',
                                                description: 'Button label',
                                            })}
                                        />
                                    ) : null}
                                    <main
                                        className={styles.screensFrame}
                                        style={{
                                            width: screenContainerWidth,
                                            height: screenContainerHeight,
                                            overflow: !withNeighborScreens ? 'hidden' : null,
                                        }}
                                    >
                                        {screens.map((screen, i) => {
                                            const current = screenIndex === i;
                                            const isBefore = i < screenIndex;
                                            const isAfter = i > screenIndex;
                                            const isNext =
                                                transitionDirection !== 0 &&
                                                i === screenIndex + transitionDirection;
                                            const activeRange = neighborScreensActive;
                                            const isInActiveRange =
                                                Math.abs(i - screenIndex) <= activeRange;
                                            const preloadRange =
                                                neighborPreloadScreens !== null
                                                    ? neighborPreloadScreens
                                                    : neighborScreensActive;
                                            const isInPreloadRange =
                                                Math.abs(i - screenIndex) <= preloadRange;
                                            const active = current || isInActiveRange || isNext;
                                            const preload =
                                                current ||
                                                (preloadNext &&
                                                    i === screenIndex + 1 &&
                                                    isInPreloadRange) ||
                                                (preloadNeighbors &&
                                                    ((isAfter && isInPreloadRange) ||
                                                        (neighborPreloadBackward &&
                                                            isBefore &&
                                                            isInPreloadRange))) ||
                                                (i === leftScreenIndex && isInPreloadRange) ||
                                                isNext;

                                            const isVisible =
                                                current ||
                                                (isDragging && isNext) ||
                                                (transitionDirection !== 0 &&
                                                    !isDragging &&
                                                    i === screenIndex - transitionDirection) ||
                                                (withNeighborScreens && active);

                                            return (
                                                <ViewerScreenSection
                                                    key={`screen-viewer-${screen.id || ''}-${i + 1}`}
                                                    screen={screen}
                                                    index={i}
                                                    screensCount={screensCount}
                                                    current={current}
                                                    active={active || current}
                                                    preload={preload || current}
                                                    visible={isVisible}
                                                    settled={current && !transitioning}
                                                    screenState={current ? screenState : null}
                                                    progress={progressSpring}
                                                    transitionType={transitionType}
                                                    neighborScreensActive={neighborScreensActive}
                                                    neighborScreenOffset={neighborScreenOffset}
                                                    neighborScreenScale={neighborScreenScale}
                                                    mediasRef={screensMediasRef}
                                                    renderContext={renderContext}
                                                    width={screenWidth}
                                                    height={screenHeight}
                                                    scale={screenScale}
                                                    onScreenError={onScreenErrorPrivate}
                                                />
                                            );
                                        })}
                                    </main>
                                    {!withoutNavigationArrow &&
                                    !withNeighborScreens &&
                                    !navigationDisabled &&
                                    screenIndex < screens.length - 1 ? (
                                        <NavigationButton
                                            direction="next"
                                            className={classNames([styles.navButton, styles.next])}
                                            onClick={gotoNextScreen}
                                            ariaLabel={intl.formatMessage({
                                                defaultMessage: 'Go to next screen',
                                                description: 'Button label',
                                            })}
                                        />
                                    ) : null}
                                    {!withoutPlaybackControls ? (
                                        <div
                                            className={styles.playbackControls}
                                            id="controls"
                                            ref={playbackControlsContainerRef}
                                            {...stopDragEventsPropagation}
                                        >
                                            <PlaybackControls
                                                className={styles.controls}
                                                withoutShadow={withoutMenuShadow}
                                            />
                                        </div>
                                    ) : null}
                                    {withNavigationHint !== false &&
                                    !withNeighborScreens &&
                                    !navigationDisabled &&
                                    screenIndex === 0 &&
                                    !hasInteracted ? (
                                        <NavigationHint
                                            className={styles.navigationHint}
                                            withoutShadow={withoutMenuShadow}
                                        />
                                    ) : null}
                                </div>
                            ) : null}
                            <div
                                className={classNames([
                                    styles.shareIncentiveContainer,
                                    {
                                        [styles.shareIncentiveVisible]:
                                            hasShareIncentive && shareIncentiveVisible,
                                    },
                                ])}
                                style={{
                                    top: isEditor ? 10 : menuDotsContainerHeight - 10,
                                }}
                            >
                                <ShareIncentive
                                    className={styles.shareIncentive}
                                    {...currentShareIncentive}
                                />
                            </div>
                            {/* @TODO: FocusLock breaks transition animation */}
                            {/* <FocusLock
                            disabled={!webViewOpened}
                            className={styles.focusLock}
                            group="webview"
                            returnFocus
                        > */}
                            <WebView
                                className={styles.webView}
                                trackingEnabled={trackingEnabled}
                                style={{
                                    maxWidth: withFullscreenWebView
                                        ? null
                                        : Math.max(screenContainerWidth, 600),
                                }}
                            />
                            {/* </FocusLock> */}
                        </div>
                    </ViewerProvider>
                </VideoRenditionProvider>
            </ScreenSizeProvider>
        </StoryProvider>
    );
}

export default Viewer;
