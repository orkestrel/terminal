import {
	createDatabaseTerminalStore,
	createInMemoryTerminalStore,
	createPrompt,
	createPromptClient,
	createTerminalManager,
} from '@src/core'
import { createManualTimer, createRecordingTerminal } from '../../setup.js'
import { createForm } from '@orkestrel/form'
import { describe, expect, it } from 'vitest'

describe('core factories', () => {
	it('creates a working broker forwarding hooks and the timer seam with createPrompt', async () => {
		const timer = createManualTimer()
		const pending: string[] = []
		const prompt = createPrompt({
			timer: timer.handler,
			on: { pending: (form) => pending.push(form.id) },
		})
		const form = createForm({ fields: [{ control: 'text', name: 'name' }] })
		const id = prompt.park(form)

		expect(pending).toEqual([id])
		expect(timer.pending).toBe(1)
		prompt.answer(id, { name: 'Ada' })
		expect(await form.answer).toEqual({ name: 'Ada' })
	})

	it('returns a disconnected client with the supplied URL from createPromptClient', () => {
		const terminal = createRecordingTerminal()
		const client = createPromptClient({ url: 'http://localhost/prompts', terminal })
		expect(client.url).toBe('http://localhost/prompts')
		expect(client.connected).toBe(false)
		client.destroy()
	})

	it('returns a working registry from createTerminalManager', () => {
		const manager = createTerminalManager()
		const broker = manager.add('agent')
		expect(broker).toBe(manager.terminal('agent'))
		const mounted = manager.terminals()
		expect(mounted).toHaveLength(1)
		expect(mounted[0]).toBe(broker)
		manager.destroy()
	})

	it('returns working independent store implementations from store factories', async () => {
		for (const store of [createInMemoryTerminalStore(), createDatabaseTerminalStore()]) {
			await store.set({ id: 'agent', timeout: 20 })
			expect(await store.get('agent')).toEqual({ id: 'agent', timeout: 20 })
			await store.delete('agent')
			expect(await store.get('agent')).toBeUndefined()
		}
	})
})
