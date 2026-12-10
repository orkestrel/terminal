// Server-local types for the interactive `Terminal` driver — the ONLY impure part of the terminal
// stack. `@orkestrel/form` owns the form, its controls, and its rules; `@src/core` owns the
// `TerminalInterface` contract the driver implements, the `parseKey` decoder, the `create*State`
// factories, the `reduce*` reducers, the theme, and `TerminalError`. None of those is redeclared
// here. What is genuinely server-only is the injectable input-stream shape (so a test drives the
// walk with a fake TTY) and the driver's own options; the output shape is the console module's own
// `StreamTargetInterface`, which this module reuses rather than redeclaring.

import type { PromptThemeOptions } from '@src/core'
import type { StreamTargetInterface } from '@orkestrel/console/server'

/**
 * Represents the minimal input-stream shape the driver reads — exactly the slice of a Node `tty.ReadStream` /
 * `process.stdin` it touches, and no more. A {@link TerminalOptions} `input` is narrowed to this
 * through {@link import('./helpers.js').isInputStream}, never an assertion, so a test drives a whole
 * form with a hand-built fake stream that emits scripted key chunks, never touches the real
 * `process.stdin`, and asserts that raw mode is entered once and always cleaned up.
 *
 * @remarks
 * - `on(event, listener)` / `off(event, listener)` — subscribe / unsubscribe a `'data'` chunk
 *   listener (the irreducible event seam; a `Buffer`, string, or `Uint8Array` chunk arrives). The
 *   required methods.
 * - `setRawMode(mode)` — switch the TTY in and out of raw mode (each keypress delivered
 *   immediately, no line buffering, no echo). Present on a real `tty.ReadStream`; ABSENT on a
 *   piped, non-TTY stream, and its absence (or `isTTY !== true`) selects the
 *   {@link import('node:readline').Interface} line-input fallback.
 * - `resume()` / `pause()` — start / stop the flow of `'data'` events. Raw mode `resume()`s on
 *   enter and `pause()`s on cleanup; both are optional, so a fake may omit them.
 * - `isTTY` — `true` on a real terminal, absent or `false` when piped to a file or another process.
 */
export interface InputStreamInterface {
	/** Subscribes a `'data'` chunk listener — the irreducible event seam. */
	on(event: 'data', listener: (chunk: string | Uint8Array) => void): void
	/** Unsubscribes that listener. The driver always pairs it, so no listener leaks. */
	off(event: 'data', listener: (chunk: string | Uint8Array) => void): void
	/** Switches the TTY in and out of raw mode. Absent on a piped stream. */
	setRawMode?(mode: boolean): void
	/** Starts the flow of `'data'` events. */
	resume?(): void
	/** Stops it again on cleanup. */
	pause?(): void
	/** Reports whether the stream is a real terminal; absent or false when piped. */
	readonly isTTY?: boolean
}

/**
 * Configures {@link import('./factories.js').createTerminal} — every member optional, so a bare
 * `createTerminal()` walks a form over the real `process.stdin` / `process.stdout` with the default
 * theme.
 *
 * @remarks
 * - `input` — the stream keystrokes are read from; defaults to `process.stdin`. Any
 *   {@link InputStreamInterface}-shaped stream is accepted, resolved through
 *   {@link import('./helpers.js').isInputStream}, so a test injects a fake TTY that emits scripted
 *   `'data'` chunks. A stream that is not a TTY falls back to `node:readline` line input.
 * - `output` — the stream each view is rendered to; defaults to `process.stdout`. Any
 *   {@link import('@orkestrel/console/server').StreamTargetInterface}-shaped stream is accepted,
 *   resolved through {@link import('@orkestrel/console/server').isStreamTarget}, so a test records
 *   the rendered output. That is the console module's own boundary shape, so one target drives a
 *   console sink and this driver alike.
 * - `theme` — the glyphs and role styles every rendered line is painted with, merged over
 *   {@link import('@src/core').DEFAULT_PROMPT_THEME} leaf by leaf by
 *   {@link import('@src/core').createPromptTheme}. Supplying one icon or one role leaves every
 *   other slot at its default.
 */
export interface TerminalOptions {
	readonly input?: InputStreamInterface
	readonly output?: StreamTargetInterface
	readonly theme?: PromptThemeOptions
}

/**
 * Configures a {@link TerminalReadInterface} — the one setting a read takes beside its primary
 * input, the reducer state.
 *
 * @remarks
 * - `lines` — how many lines the read's current view already occupies on the output. The domain is
 *   a non-negative safe integer (`isSafeInteger(value) && value >= 0`); `0` when omitted or
 *   `undefined`, a read that has painted nothing. A driver that has already written a view passes
 *   that view's line count so the next render erases exactly that many lines. The same domain
 *   governs {@link TerminalReadInterface.paint}.
 *
 * @throws {ContractError} From `@orkestrel/contract` when `options` is defined and not a plain
 *   record (`null` and an array included), when it carries a key other than `lines`, or when
 *   `options.lines` is defined and not a non-negative safe integer, as resolved by
 *   `resolveOptionFields` with `defaultOption`.
 */
export interface TerminalReadOptions {
	readonly lines?: number
}

/**
 * Declares the mutable record of one terminal read — the reducer state the driver last advanced to
 * and the line count of the view last painted. A driver holds one per field read, advances `state`
 * on each key, and records `lines` after each paint.
 *
 * @typeParam TState - The reducer state the read carries; defaults to `unknown`.
 *
 * @remarks
 * `state` and `lines` change independently: {@link advance} never touches `lines`, and
 * {@link paint} never touches `state`. {@link advance} never validates or throws; {@link paint}
 * validates `lines` against the same non-negative safe integer domain as
 * {@link TerminalReadOptions}.
 */
export interface TerminalReadInterface<TState = unknown> {
	/** Holds the reducer state the read last advanced to. */
	readonly state: TState
	/** Holds the line count of the view last painted; `0` before any paint. */
	readonly lines: number
	/** Replaces the held reducer state with `state`; the line count is unchanged. */
	advance(state: TState): void
	/**
	 * Records `lines` as the line count of the view the driver painted last; the state is unchanged.
	 *
	 * @param lines - The painted view's line count; a non-negative safe integer
	 *   (`isSafeInteger(value) && value >= 0`).
	 * @throws {ContractError} From `@orkestrel/contract` when `lines` is not a non-negative safe integer.
	 */
	paint(lines: number): void
}

/**
 * Declares the record of which group heading a form walk has displayed last, so a walk writes a
 * heading once when the group changes and again only after the group changes back.
 *
 * @remarks
 * - `group` — the group whose heading the walk last displayed; `undefined` before the first
 *   {@link enter} and again after {@link clear}, which is the state of a field with no group.
 * - {@link enter} takes a group name alone, and the ungrouped state is {@link clear} — a named
 *   group and the absence of one are different actions, so they are different methods and
 *   `undefined` is never an argument. Neither method throws.
 */
export interface TerminalWalkInterface {
	/** Holds the group whose heading was last displayed, or `undefined` when none is. */
	readonly group: string | undefined
	/** Records `group` as the group whose heading the walk has now displayed. */
	enter(group: string): void
	/** Clears the held group, so the walk stands outside every group. */
	clear(): void
}
