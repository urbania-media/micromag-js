# AGENTS.md - Micromag JS

Micromag is a React monorepo for building interactive multi-screen story/magazine viewers and editors, published as `@micromag/*` packages.

## Repo layout

- `elements/*` — leaf UI components (audio, video, image, footer, etc.)
- `screens/*` — full-screen compositions built from elements
- `packages/*` — shared infrastructure (`core`, `editor`, `viewer`, `fields`, etc.)
- `.storybook/` — shared Storybook config and fixture data (`#.storybook/*` import alias)
- `scripts/` — build helpers (`prepare-package.sh`, etc.)

Each workspace publishes from `src/` to `es/` (ESM) via Rollup.

## Commands

- `npm run storybook` — dev server for component work
- `npm run build` — build all workspaces (Nx-orchestrated)
- `npm run lint` / `npm run typecheck` — verify before handing off
- `npm run format` — Prettier across the source tree

## Code conventions

- **TypeScript** for new code. Define an `interface` for component props; keep `unknown` for genuinely unknown shapes rather than `any`.
- **Function components only.** No class components, no `PropTypes`.
- **Default export the component**, with `index.ts` re-exporting it (`export { default } from './Foo'`).
- **CSS Modules** with PostCSS nesting. No SCSS/Sass — the codebase has fully migrated. Co-locate `*.module.css` next to the component if the package doesn't contains a styles folder with multiple stylesheets.
- **Classnames**: use the `classnames` package, never string concatenation.
- **i18n**: all user-facing strings go through `react-intl` (`FormattedMessage` / `useIntl`).

## Typescript / React

- This repo uses react-compiler. Don't use useMemo or useCallback since memoisation is automatically handled by react-compiler.

## Working in this repo

- **Stay scoped.** A bugfix in one element shouldn't touch unrelated packages. Cross-package refactors deserve their own PR.
- **Match the surrounding style** when editing a file — import order, prop destructuring, naming. Don't reformat unrelated lines.
- **Prefer composing existing primitives** from `@micromag/core` (hooks in `core/hooks`, components in `core/components`) over reimplementing.
- **Stories travel with components.** When you add or meaningfully change a component, update or add `*.stories.tsx`.
- **Public API is `index.ts`.** Anything imported from another package must be exported there; don't reach into a package's internals.
- **Don't bump versions or edit `CHANGELOG`** — releases are handled by Lerna.
- **Don't edit generated output** (`es/`, `lib/`, `dist/`, `assets/`). Only `src/` is source of truth.

## Viewer transitions and media (iOS)

On an iPhone, a screen transition freezes when media work lands while it animates. The iOS Simulator and desktop browsers do not show it. Rules learned from a Safari timeline recorded on a device (#85, #89):

- **Never give a media its sound during a transition.** On iOS, `play()` on an unmuted media and `media.muted = false` on a playing one each block the main thread for 300 to 700 ms. The viewer plays the new screen's media muted at the tap and unmutes it once the transition is over (`playMediaQuickly`).
- **Don't mount a screen or start loading a video while a transition animates.** Do it before or after.
- **Don't delay the preload of the neighbour screens.** A video that is not loaded at the tap slides in black, and its loading lands in the transition.
- **The screen being left keeps its media loaded until the transition ends.** Otherwise it goes black or its video collapses while it slides out.

A change to when media play, unmute, load or mount around a screen change must be checked on a real iPhone. To find what blocks, record a timeline with Safari's Web Inspector (iPhone plugged into a Mac, Timelines tab) before writing a fix: the block shows as a long `composite` record, not as script time, so screen recordings and desktop profiles point at the wrong cause.

## Verifying changes

Before declaring a task done:

1. `npm run typecheck` passes.
2. `npm run lint` passes for files you touched.
3. If UI changed, exercise the affected story in Storybook — type-checks don't catch visual regressions.

If a check fails, fix the root cause rather than suppressing it (no blanket `// eslint-disable`, no `any` to silence TS).
