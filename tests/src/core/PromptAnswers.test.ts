import { describe, expect, it } from 'vitest'
import { PromptAnswers } from '@src/core'

describe('PromptAnswers', () => {
	it('holds no answer and no refusal before the first replace', () => {
		const answers = new PromptAnswers()
		expect(answers.values).toBeUndefined()
		expect(answers.errors).toEqual([])
	})

	it('returns exactly the arguments after replace', () => {
		const answers = new PromptAnswers()
		const values = { name: 'root' }
		const errors = [{ field: 'name', message: 'root is reserved' }]
		answers.replace(values, errors)
		expect(answers.values).toBe(values)
		expect(answers.errors).toBe(errors)
	})

	it('replaces the answer and the refusal together on a second replace', () => {
		const answers = new PromptAnswers()
		answers.replace({ name: 'root' }, [{ field: 'name', message: 'root is reserved' }])
		answers.replace({ name: 'Ada' }, [])
		expect(answers.values).toEqual({ name: 'Ada' })
		expect(answers.errors).toEqual([])
	})
})
