import type { TerminalReadInterface, TerminalReadOptions } from './types.js'
import {
	ContractError,
	defaultOption,
	isSafeInteger,
	preview,
	resolveOptionFields,
} from '@orkestrel/contract'

/**
 * Holds reducer state and the rendered line count for one terminal read.
 *
 * @typeParam TState - The reducer state the read carries
 *
 * @remarks
 * `state` and `lines` change independently: `advance` never touches `lines`, and `paint` never
 * touches `state`. The line count is a non-negative safe integer, `0` before any paint; the
 * constructor and `paint` refuse anything else with a `ContractError`.
 *
 * @example
 * ```ts
 * import { TerminalRead } from '@orkestrel/terminal/server'
 *
 * const read = new TerminalRead('initial', { lines: 3 })
 * read.lines // 3
 * read.advance('next')
 * read.paint(5)
 * read.state // 'next'
 * read.lines // 5
 * ```
 */
export class TerminalRead<TState> implements TerminalReadInterface<TState> {
	#state: TState
	#lines: number

	constructor(state: TState, options?: TerminalReadOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				lines: defaultOption((value): value is number => isSafeInteger(value) && value >= 0, 0, {
					limit: 'a non-negative integer',
				}),
			},
			{ door: 'TerminalRead' },
		)
		this.#state = state
		this.#lines = resolved.lines
	}

	get state(): TState {
		return this.#state
	}

	get lines(): number {
		return this.#lines
	}

	advance(state: TState): void {
		this.#state = state
	}

	paint(lines: number): void {
		if (!isSafeInteger(lines) || lines < 0) {
			throw new ContractError('TerminalRead.paint requires lines to be a non-negative integer', {
				code: 'bound',
				context: { path: ['lines'], limit: 'a non-negative integer', received: preview(lines) },
			})
		}
		this.#lines = lines
	}
}
