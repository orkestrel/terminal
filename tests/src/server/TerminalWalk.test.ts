import { describe, expect, it } from 'vitest'
import { TerminalWalk } from '@src/server'

describe('TerminalWalk', () => {
	it('holds no group before the first enter', () => {
		expect(new TerminalWalk().group).toBeUndefined()
	})

	it('holds the group named by enter', () => {
		const walk = new TerminalWalk()
		walk.enter('Account')
		expect(walk.group).toBe('Account')
	})

	it('replaces the held group on a later enter', () => {
		const walk = new TerminalWalk()
		walk.enter('Account')
		walk.enter('Billing')
		expect(walk.group).toBe('Billing')
	})

	it('holds no group after clear', () => {
		const walk = new TerminalWalk()
		walk.enter('Account')
		walk.clear()
		expect(walk.group).toBeUndefined()
	})

	it('holds no group when clear runs before any enter', () => {
		const walk = new TerminalWalk()
		walk.clear()
		expect(walk.group).toBeUndefined()
	})
})
