import type { FetchInit, PromptClientEventMap } from '@src/core'
import {
	TerminalCallFixture,
	createHostileWireSchema,
	createJSONResponse,
	createPendingForm,
	createRecordingTerminal,
	createSSEResponse,
} from '../../setup.js'
import { HEADER_TOKEN, createPromptClient } from '@src/core'
import { createRecorders, requireValue, waitForDelay } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('PromptClient', () => {
	it('parses, sanitizes, renders, and POSTs exactly {id, values}', async () => {
		const terminal = createRecordingTerminal({ answers: [{ name: 'Ada' }] })
		const pending = createPendingForm(
			{
				name: 'profile',
				fields: [
					{
						control: 'text',
						name: 'name',
						label: '\u001b[31mName\u001b[0m\u0000',
					},
				],
			},
			{ id: 'one' },
		)
		const posts: FetchInit[] = []
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async (_input, init) => {
				if (init?.method === 'POST') {
					posts.push(init)
					return createJSONResponse({ success: true, value: { name: 'Ada' } })
				}
				return createSSEResponse([{ event: 'pending', data: pending }])
			},
		})

		await client.connect()
		await waitForDelay()

		expect(terminal.calls.count).toBe(1)
		expect(
			requireValue(terminal.calls.calls[0], 'Missing first terminal call')[0].schema.fields[0]
				?.label,
		).toBe('Name')
		expect(posts).toHaveLength(1)
		expect(requireValue(posts[0], 'Missing answer POST').method).toBe('POST')
		expect(requireValue(posts[0], 'Missing answer POST').headers).toEqual({
			'Content-Type': 'application/json',
		})
		expect(requireValue(posts[0], 'Missing answer POST').body).toBe(
			JSON.stringify({ id: 'one', values: { name: 'Ada' } }),
		)
		client.destroy()
	})

	it('sanitizes the full hostile schema before any terminal-readable position is observed', async () => {
		const terminal = createRecordingTerminal({ defer: true })
		const schema = createHostileWireSchema()
		const pending = createPendingForm(schema, { id: 'hostile' })
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async () => createSSEResponse([{ event: 'pending', data: pending }]),
		})

		await client.connect()
		await waitForDelay()
		const observed = requireValue(terminal.calls.calls[0], 'Missing hostile terminal call')[0]
			.schema

		expect(observed.name).toBe(schema.name)
		expect(observed.groups?.map((group) => group.name)).toEqual(
			schema.groups?.map((group) => group.name),
		)
		expect(observed.fields.map((field) => field.name)).toEqual(
			schema.fields.map((field) => field.name),
		)
		expect(observed.fields.map((field) => field.group)).toEqual(
			schema.fields.map((field) => field.group),
		)
		expect(observed.label).toBe('Form')
		expect(observed.help).toBe('Form help')
		expect(observed.fields).toHaveLength(schema.fields.length)
		expect(observed.groups?.[0]).toEqual({
			name: schema.groups?.[0]?.name,
			label: 'Group',
			help: 'Group help',
		})
		const sourceText = requireValue(schema.fields[0], 'Missing hostile text field')
		const sourceSelect = requireValue(schema.fields[9], 'Missing hostile select field')
		if (sourceText.control !== 'text' || sourceSelect.control !== 'select') {
			throw new Error('The hostile schema fixture changed control order')
		}
		expect(observed.fields[0]).toMatchObject({
			default: sourceText.default,
			label: 'Text',
			help: 'Text help',
			placeholder: 'placeholder',
		})
		expect(observed.fields[9]).toMatchObject({
			choices: [{ value: sourceSelect.choices[0]?.value, label: 'One', help: 'One help' }],
			default: sourceSelect.default,
		})
		const sourceList = requireValue(schema.fields[12], 'Missing hostile list field')
		if (sourceList.control !== 'list') {
			throw new Error('The hostile schema fixture changed control order')
		}
		expect(observed.fields[12]).toMatchObject({
			control: 'list',
			label: 'List',
			help: 'List help',
			default: sourceList.default,
		})
		expect('meta' in requireValue(observed.fields[0], 'Missing observed text field')).toBe(false)
		client.destroy()
	})

	it('retries an authoritative rejection with seeded values and exact invalidations', async () => {
		const terminal = createRecordingTerminal({ answers: [{ word: 'bad' }, { word: 'good' }] })
		const pending = createPendingForm(
			{
				fields: [{ control: 'text', name: 'word', rule: { pattern: '^good$' } }],
			},
			{ id: 'retry' },
		)
		const bodies: string[] = []
		const message = 'Must\u0000 match\u007f the required pattern'
		const rejection = {
			success: false,
			error: {
				reason: 'rejected',
				errors: [{ field: 'word', message, rule: 'pattern' }],
			},
		}
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async (_input, init) => {
				if (init?.method !== 'POST') {
					return createSSEResponse([{ event: 'pending', data: pending }])
				}
				bodies.push(init.body ?? '')
				return bodies.length === 1
					? createJSONResponse(rejection)
					: createJSONResponse({ success: true, value: { word: 'good' } })
			},
		})

		await client.connect()
		await waitForDelay(10)

		expect(terminal.calls.count).toBe(2)
		const first = requireValue(terminal.calls.calls[0], 'Missing first terminal call')[0]
		const second = requireValue(terminal.calls.calls[1], 'Missing second terminal call')[0]
		expect(first.schema.fields[0]?.rule?.pattern).toBeUndefined()
		expect(second.schema.fields[0]?.rule?.pattern).toBeUndefined()
		expect(second.values).toEqual({ word: 'bad' })
		expect(second.errors).toEqual([{ field: 'word', message: 'Must match the required pattern' }])
		expect(message).not.toBe('Must match the required pattern')
		expect(bodies).toEqual([
			JSON.stringify({ id: 'retry', values: { word: 'bad' } }),
			JSON.stringify({ id: 'retry', values: { word: 'good' } }),
		])
		client.destroy()
	})

	it('ingests expire while a render is active and abandons the local form', async () => {
		const terminal = createRecordingTerminal({ defer: true })
		const pending = createPendingForm(undefined, { id: 'active' })
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async () =>
				createSSEResponse([
					{ event: 'pending', data: pending },
					{ event: 'expire', data: { id: 'active' } },
				]),
		})
		const events = createRecorders<PromptClientEventMap, 'expire' | 'error'>(client.emitter, [
			'expire',
			'error',
		])

		await client.connect()
		await waitForDelay()

		expect(terminal.calls.count).toBe(1)
		expect(terminal.active?.status).toBe('abandoned')
		expect(events.expire.calls).toEqual([['active']])
		expect(events.error.calls).toEqual([])
		client.destroy()
	})

	it('interrupts the active render, disconnects once, and stays reusable on a destroy frame', async () => {
		const terminal = createRecordingTerminal({ defer: true })
		const pending = createPendingForm(undefined, { id: 'active' })
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async () =>
				createSSEResponse([
					{ event: 'pending', data: pending },
					{ event: 'destroy', data: '' },
				]),
		})
		const events = createRecorders<PromptClientEventMap, 'connect' | 'disconnect'>(client.emitter, [
			'connect',
			'disconnect',
		])

		await client.connect()
		await waitForDelay()

		expect(terminal.active?.status).toBe('abandoned')
		expect(events.connect.count).toBe(1)
		expect(events.disconnect.count).toBe(1)
		expect(client.connected).toBe(false)
		client.destroy()
	})

	it('drops invalid envelopes and malformed schemas without rendering', async () => {
		const terminal = createRecordingTerminal()
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async () =>
				createSSEResponse([
					{ event: 'pending', data: { id: '', schema: {}, status: 'pending', time: 1 } },
					{
						event: 'pending',
						data: { id: 'bad-structure', schema: { fields: 'nope' }, status: 'pending', time: 1 },
					},
					{
						event: 'pending',
						data: {
							id: 'bad-schema',
							schema: {
								fields: [
									{ control: 'text', name: 'dup' },
									{ control: 'text', name: 'dup' },
								],
							},
							status: 'pending',
							time: 1,
						},
					},
				]),
		})
		const events = createRecorders<PromptClientEventMap, 'error'>(client.emitter, ['error'])

		await client.connect()

		expect(terminal.calls.count).toBe(0)
		expect(events.error.count).toBe(1)
		expect(events.error.calls[0]?.[0]).toEqual(
			expect.objectContaining({ message: 'broker sent an invalid form schema for bad-schema' }),
		)
		client.destroy()
	})

	it('deduplicates the same id while its local form is in flight', async () => {
		const terminal = createRecordingTerminal({ defer: true })
		const pending = createPendingForm(undefined, { id: 'same' })
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async () =>
				createSSEResponse([
					{ event: 'pending', data: pending },
					{ event: 'pending', data: pending },
				]),
		})

		await client.connect()
		await waitForDelay()
		expect(terminal.calls.count).toBe(1)
		client.destroy()
	})

	it('reports malformed answer responses and ends the local attempt', async () => {
		const terminal = createRecordingTerminal({ answers: [{ name: 'Ada' }] })
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async (_input, init) =>
				init?.method === 'POST'
					? createJSONResponse({ success: 'yes' })
					: createSSEResponse([{ event: 'pending', data: createPendingForm() }]),
		})
		const events = createRecorders<PromptClientEventMap, 'error'>(client.emitter, ['error'])

		await client.connect()
		await waitForDelay()

		expect(events.error.calls[0]?.[0]).toEqual(
			expect.objectContaining({ message: 'broker returned an invalid answer result for form-1' }),
		)
		client.destroy()
	})

	it('sends the token on GET and POST and warns once only for insecure remote HTTP', async () => {
		const terminal = createRecordingTerminal({ answers: [{ name: 'Ada' }] })
		const headers: Array<Readonly<Record<string, string>> | undefined> = []
		const client = createPromptClient({
			url: 'http://example.com/prompts',
			token: 'secret',
			terminal,
			reconnect: false,
			fetch: async (_input, init) => {
				headers.push(init?.headers)
				return init?.method === 'POST'
					? createJSONResponse({ success: true, value: { name: 'Ada' } })
					: createSSEResponse([{ event: 'pending', data: createPendingForm() }])
			},
		})
		const events = createRecorders<PromptClientEventMap, 'error'>(client.emitter, ['error'])

		await client.connect()
		await waitForDelay()

		expect(headers).toEqual([
			{ Accept: 'text/event-stream', [HEADER_TOKEN]: 'secret' },
			{ 'Content-Type': 'application/json', [HEADER_TOKEN]: 'secret' },
		])
		expect(events.error.count).toBe(1)
		client.destroy()
	})

	it('stays permanently destroyed so a later connect performs no fetch', async () => {
		const terminal = createRecordingTerminal()
		const fetches = new TerminalCallFixture()
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			fetch: async () => {
				fetches.add()
				return createSSEResponse([])
			},
		})
		client.destroy()
		await client.connect()
		expect(fetches.count).toBe(0)
	})
})
