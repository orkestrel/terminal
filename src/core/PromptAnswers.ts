import type { FieldError, FormValues } from '@orkestrel/form'
import type { PromptAnswersInterface } from './types.js'

/**
 * Holds the answer and refusal carried between attempts of one remote prompt.
 *
 * @remarks
 * The last submitted answer and the broker's refusal for it change together, in one `replace`, so a
 * reader never sees an answer paired with the refusal of an earlier one. A `PromptClient` keeps one
 * per remote form and seeds each retry's fresh local form from it.
 *
 * @example
 * ```ts
 * import { PromptAnswers } from '@orkestrel/terminal'
 *
 * const answers = new PromptAnswers()
 * answers.values // undefined — nothing submitted yet
 * answers.replace({ name: 'root' }, [{ field: 'name', message: 'root is reserved' }])
 * answers.values // { name: 'root' }
 * answers.errors // [{ field: 'name', message: 'root is reserved' }]
 * ```
 */
export class PromptAnswers implements PromptAnswersInterface {
	#values: FormValues | undefined
	#errors: readonly FieldError[] = []

	get values(): FormValues | undefined {
		return this.#values
	}

	get errors(): readonly FieldError[] {
		return this.#errors
	}

	replace(values: FormValues, errors: readonly FieldError[]): void {
		this.#values = values
		this.#errors = errors
	}
}
