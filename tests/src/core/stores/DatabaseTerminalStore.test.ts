import { DatabaseTerminalStore } from '@src/core'
import {
	TERMINAL_STORE_SCENARIOS,
	buildTerminalDatabaseTable,
	createTerminalDatabaseStore,
} from '../../../setup.js'
import { describe, expect, it } from 'vitest'

// src/core/stores/DatabaseTerminalStore.ts — the one-table twin behind the TerminalStoreInterface
// persistence seam (get / set / delete, async, keyed by a snapshot's own id), exercised over a
// real memory driver. The snapshot is CONFIG-ONLY (`id` + optional `timeout`) — no live broker
// state ever crosses this seam. This file runs the shared contract matrix both twins satisfy,
// then adds the twin-specific read-boundary guard on an off-shape stored row.

describe('DatabaseTerminalStore', () => {
	it.for(TERMINAL_STORE_SCENARIOS)('passes shared store scenario $label', async (scenario) => {
		expect(await scenario.act(createTerminalDatabaseStore())).toEqual(scenario.expected)
	})
})

describe('DatabaseTerminalStore — read-boundary guard', () => {
	it('resolves undefined on get when a stored row has a malformed snapshot column', async () => {
		const table = buildTerminalDatabaseTable()
		// Plant a poisoned row directly on the table — a snapshot missing its required `id`.
		await table.set({ id: 'poisoned', snapshot: { timeout: 5000 } })

		const store = new DatabaseTerminalStore(table)
		expect(await store.get('poisoned')).toBeUndefined()
	})
})
