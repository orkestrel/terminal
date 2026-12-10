import { describe, expect, it } from 'vitest'
import { ContractError, isContractError } from '@orkestrel/contract'
import { captureError } from '@orkestrel/test'
import { TerminalRead } from '@src/server'
import type { TerminalReadOptions } from '@src/server'

describe('TerminalRead', () => {
	it('holds the given state and zero lines when options are omitted', () => {
		const read = new TerminalRead('initial')
		expect(read.state).toBe('initial')
		expect(read.lines).toBe(0)
	})

	it('holds zero lines when options are an empty record', () => {
		expect(new TerminalRead('initial', {}).lines).toBe(0)
	})

	it('holds zero lines when lines is undefined', () => {
		const options: TerminalReadOptions = {}
		Object.defineProperty(options, 'lines', { value: undefined, enumerable: true })
		expect(new TerminalRead('initial', options).lines).toBe(0)
	})

	it('holds the lines named by options', () => {
		expect(new TerminalRead('initial', { lines: 3 }).lines).toBe(3)
	})

	it.for([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '3', null])(
		'refuses %s as lines with a ContractError',
		(lines) => {
			const error = captureError(() => Reflect.construct(TerminalRead, ['initial', { lines }]))
			expect(error).toBeInstanceOf(ContractError)
			expect(isContractError(error) && error.code).toBe('bound')
			expect(isContractError(error) && error.context?.path).toEqual(['lines'])
			expect(isContractError(error) && error.message).toContain('TerminalRead: lines must be')
		},
	)

	it.for([null, [], [3], 'lines', 3, true])(
		'refuses %s as options with a ContractError',
		(options) => {
			const error = captureError(() => Reflect.construct(TerminalRead, ['initial', options]))
			expect(error).toBeInstanceOf(ContractError)
			expect(isContractError(error) && error.code).toBe('structure')
			expect(isContractError(error) && error.context?.path).toEqual([])
			expect(isContractError(error) && error.message).toContain('TerminalRead: options must be')
		},
	)

	it('refuses an unknown option key with a ContractError', () => {
		const error = captureError(() =>
			Reflect.construct(TerminalRead, ['initial', { lines: 1, extra: 1 }]),
		)
		expect(error).toBeInstanceOf(ContractError)
		expect(isContractError(error) && error.code).toBe('structure')
		expect(isContractError(error) && error.context?.path).toEqual(['extra'])
		expect(isContractError(error) && error.message).toContain('TerminalRead: unknown option')
	})

	it('advances the state without touching the lines', () => {
		const read = new TerminalRead('initial', { lines: 2 })
		read.advance('next')
		expect(read.state).toBe('next')
		expect(read.lines).toBe(2)
	})

	it('advances to any state without validating it', () => {
		const read = new TerminalRead<unknown>('initial')
		read.advance(undefined)
		expect(read.state).toBeUndefined()
	})

	it('paints the lines without touching the state', () => {
		const read = new TerminalRead('initial')
		read.paint(4)
		expect(read.lines).toBe(4)
		expect(read.state).toBe('initial')
	})

	it('paints zero lines', () => {
		const read = new TerminalRead('initial', { lines: 2 })
		read.paint(0)
		expect(read.lines).toBe(0)
	})

	it.for([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
		'refuses %s as painted lines with a ContractError',
		(lines) => {
			const read = new TerminalRead('initial', { lines: 2 })
			const error = captureError(() => read.paint(lines))
			expect(error).toBeInstanceOf(ContractError)
			expect(isContractError(error) && error.code).toBe('bound')
			expect(isContractError(error) && error.context?.path).toEqual(['lines'])
			expect(read.lines).toBe(2)
		},
	)
})
