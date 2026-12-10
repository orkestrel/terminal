import type { TerminalWalkInterface } from './types.js'

/**
 * Tracks the group whose heading one form walk has displayed.
 *
 * @remarks
 * A walk writes a heading once when the group changes and again only after the group changes back.
 * `enter` records a named group and `clear` records the absence of one, so `undefined` is never an
 * argument.
 *
 * @example
 * ```ts
 * import { TerminalWalk } from '@orkestrel/terminal/server'
 *
 * const walk = new TerminalWalk()
 * walk.enter('Account')
 * walk.group // 'Account'
 * walk.clear()
 * walk.group // undefined
 * ```
 */
export class TerminalWalk implements TerminalWalkInterface {
	#group: string | undefined

	get group(): string | undefined {
		return this.#group
	}

	enter(group: string): void {
		this.#group = group
	}

	clear(): void {
		this.#group = undefined
	}
}
