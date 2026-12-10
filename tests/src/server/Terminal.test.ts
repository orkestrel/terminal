import { CTRL_C, CTRL_D, RETURN, createPromptClient, isTerminalError } from '@src/core'
import { createTerminal } from '@src/server'
import {
	createEveryControlSchema,
	createJSONResponse,
	createPendingForm,
	createSSEResponse,
} from '../../setup.js'
import { createFakeTTY, createLineInput, createStreamTarget, rawOutput } from '../../setupServer.js'
import { createForm, isFormError } from '@orkestrel/form'
import { CSI, strip } from '@orkestrel/console'
import { requireValue, waitForDelay } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('Terminal', () => {
	it('walks every control through real reducers and settles one whole form', async () => {
		const tty = createFakeTTY({
			scripts: [
				['Ada', RETURN],
				['s3cret', RETURN],
				['42', RETURN],
				['2026-08-15', RETURN],
				['12:30', RETURN],
				['2026-08-15T12:30', RETURN],
				['#112233', RETURN],
				['y'],
				[`${CSI}B`, RETURN],
				[' ', `${CSI}B`, ' ', RETURN],
				['ada@example.com', RETURN],
				['grace@example.com', RETURN],
				[RETURN],
				['a.txt', RETURN],
				['b.txt', RETURN],
				[RETURN],
				['first', RETURN, 'second', CTRL_D],
			],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm(createEveryControlSchema())

		expect(await terminal.ask(form)).toEqual({
			name: 'Ada',
			secret: 's3cret',
			age: 42,
			date: '2026-08-15',
			time: '12:30',
			meeting: '2026-08-15T12:30',
			color: '#112233',
			ready: true,
			role: 'viewer',
			scope: ['read', 'write'],
			recipients: ['ada@example.com', 'grace@example.com'],
			files: ['a.txt', 'b.txt'],
			notes: 'first\nsecond',
		})
		expect(form.status).toBe('settled')
		expect(tty.enters).toBe(17)
		expect(tty.exits).toBe(17)
		expect(tty.raw).toBe(false)
		expect(tty.listeners()).toBe(0)
		expect(rawOutput(tty)).not.toContain('s3cret')
	})

	it('binds a blank line as absence so required refuses and re-asks', async () => {
		const tty = createFakeTTY({ scripts: [[RETURN], ['Ada', RETURN]] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [{ control: 'text', name: 'name', label: 'Name', rule: { required: true } }],
		})

		expect(await terminal.ask(form)).toEqual({ name: 'Ada' })
		expect(tty.text()).toContain('Name: This field is required')
		expect(tty.enters).toBe(2)
		expect(tty.exits).toBe(2)
	})

	it('refuses a value the control cannot hold and accepts a later parseable value', async () => {
		const tty = createFakeTTY({
			scripts: [
				['old', RETURN],
				['42', RETURN],
			],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({ fields: [{ control: 'number', name: 'age', label: 'Age' }] })

		expect(await terminal.ask(form)).toEqual({ age: 42 })
		expect(tty.text()).toContain('Age: Enter a value this field accepts')
	})

	it('accepts an open select value outside its suggestion list', async () => {
		const tty = createFakeTTY({ scripts: [['operator', RETURN]] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [
				{
					control: 'select',
					name: 'role',
					label: 'Role',
					open: true,
					choices: [{ value: 'admin', label: 'Admin' }],
				},
			],
		})

		expect(await terminal.ask(form)).toEqual({ role: 'operator' })
		expect(tty.text()).toContain('Suggestions: admin')
	})

	it('sanitizes preserved values only when locked and suggestion lines echo them', async () => {
		const locked = 'fi\u0000xed\u007f'
		const offered = 'ad\u0000min\u007f'
		const tty = createFakeTTY({ scripts: [['operator', RETURN]] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [
				{ control: 'text', name: 'locked', label: 'Code', default: locked, locked: true },
				{
					control: 'select',
					name: 'role',
					label: 'Role',
					open: true,
					choices: [{ value: offered, label: 'Admin' }],
				},
			],
		})

		expect(await terminal.ask(form)).toEqual({ locked, role: 'operator' })
		expect(tty.text()).toContain('○ Code (locked) fixed')
		expect(tty.text()).toContain('Suggestions: admin')
		expect(tty.text()).not.toContain('\u0000')
		expect(tty.text()).not.toContain('\u007f')
		expect(`${locked}${offered}`).toContain('\u0000')
	})

	it('sanitizes field identity and failure text at the report boundary', async () => {
		const name = 'na\u0000me\u007f'
		const message = 'No\u0000pe\u007f'
		const tty = createFakeTTY({ scripts: [] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [{ control: 'text', name, hidden: true, rule: { required: true } }],
		})
		form.invalidate(name, message)

		const error = await terminal.ask(form).catch((reason: unknown) => reason)
		expect(isFormError(error) && error.code).toBe('ABANDONED')
		expect(tty.text()).toContain('name: Nope')
		expect(tty.text()).not.toContain('\u0000')
		expect(tty.text()).not.toContain('\u007f')

		const raw = createFakeTTY()
		raw.output.write(`${name}: ${message}`)
		expect(raw.text()).toContain('\u0000')
		expect(raw.text()).toContain('\u007f')
	})

	it('renders an authoritative refusal before posting the corrected retry', async () => {
		const tty = createFakeTTY({
			scripts: [
				['bad', RETURN],
				['good', RETURN],
			],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const pending = createPendingForm(
			{ fields: [{ control: 'text', name: 'word', label: 'Word' }] },
			{ id: 'retry' },
		)
		const message = 'Use\u0000 good\u007f'
		const bodies: string[] = []
		const outputAtPost: string[] = []
		const client = createPromptClient({
			url: 'http://localhost/prompts',
			terminal,
			reconnect: false,
			fetch: async (_input, init) => {
				if (init?.method !== 'POST') {
					return createSSEResponse([{ event: 'pending', data: pending }])
				}
				bodies.push(init.body ?? '')
				outputAtPost.push(tty.text())
				return bodies.length === 1
					? createJSONResponse({
							success: false,
							error: {
								reason: 'rejected',
								errors: [{ field: 'word', message }],
							},
						})
					: createJSONResponse({ success: true, value: { word: 'good' } })
			},
		})

		await client.connect()
		await waitForDelay(10)

		expect(bodies).toEqual([
			JSON.stringify({ id: 'retry', values: { word: 'bad' } }),
			JSON.stringify({ id: 'retry', values: { word: 'good' } }),
		])
		expect(requireValue(outputAtPost[0], 'Missing first answer output')).not.toContain(
			'Word: Use good',
		)
		expect(requireValue(outputAtPost[1], 'Missing second answer output')).toContain(
			'Word: Use good',
		)
		expect(requireValue(outputAtPost[1], 'Missing second answer output')).not.toContain('\u0000')
		expect(requireValue(outputAtPost[1], 'Missing second answer output')).not.toContain('\u007f')
		client.destroy()
	})

	it('collects multiple file paths until a blank line', async () => {
		const tty = createFakeTTY({ scripts: [['one.txt', RETURN], ['two.txt', RETURN], [RETURN]] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({ fields: [{ control: 'file', name: 'files', multiple: true }] })

		expect(await terminal.ask(form)).toEqual({ files: ['one.txt', 'two.txt'] })
		expect(tty.text()).toContain('One path per line, blank to finish')
	})

	it('collects list entries until a blank line and shows the entry cue and hint', async () => {
		const tty = createFakeTTY({
			scripts: [['ada@example.com', RETURN], ['grace@example.com', RETURN], [RETURN]],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [{ control: 'list', name: 'to', label: 'To', rule: { required: true, email: true } }],
		})

		expect(await terminal.ask(form)).toEqual({ to: ['ada@example.com', 'grace@example.com'] })
		expect(tty.text()).toContain('One entry per line, blank to finish')
		expect(tty.text()).toContain('To (entry)')
	})

	it('re-asks a required list answered blank, and a list keeps its default for a blank answer', async () => {
		const tty = createFakeTTY({
			scripts: [[RETURN], [RETURN], ['ada@example.com', RETURN], [RETURN]],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [
				{ control: 'list', name: 'to', label: 'To', rule: { required: true } },
				{ control: 'list', name: 'cc', label: 'Cc', default: ['grace@example.com'] },
			],
		})

		expect(await terminal.ask(form)).toEqual({
			to: ['ada@example.com'],
			cc: ['grace@example.com'],
		})
		expect(tty.text()).toContain('To: This field is required')
	})

	it('drains buffered list entries before asking the next field at EOF', async () => {
		const input = createLineInput(['a', 'b', '', 'next'])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({
			fields: [
				{ control: 'list', name: 'tags' },
				{ control: 'text', name: 'after' },
			],
		})

		expect(await terminal.ask(form)).toEqual({ tags: ['a', 'b'], after: 'next' })
	})

	it('accepts the exact required list minimum and maximum from buffered input at EOF', async () => {
		const input = createLineInput(['a', 'b', ''])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({
			fields: [{ control: 'list', name: 'tags', rule: { required: true, minimum: 2, maximum: 2 } }],
		})

		expect(await terminal.ask(form)).toEqual({ tags: ['a', 'b'] })
	})

	it('drains buffered list entries until actual EOF without a blank terminator', async () => {
		const input = createLineInput(['a', 'b'], false)
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({ fields: [{ control: 'list', name: 'tags' }] })

		expect(await terminal.ask(form)).toEqual({ tags: ['a', 'b'] })
	})

	it('settles an optional list on empty EOF as an omitted answer', async () => {
		const input = createLineInput([])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({ fields: [{ control: 'list', name: 'tags' }] })

		expect(await terminal.ask(form)).toEqual({})
	})

	it('drains buffered multiple file paths before asking the next field at EOF', async () => {
		const input = createLineInput(['one.txt', 'two.txt', '', 'next'])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({
			fields: [
				{ control: 'file', name: 'files', multiple: true },
				{ control: 'text', name: 'after' },
			],
		})

		expect(await terminal.ask(form)).toEqual({ files: ['one.txt', 'two.txt'], after: 'next' })
	})

	it('omits an optional list with no default when answered blank', async () => {
		const input = createLineInput([''])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({ fields: [{ control: 'list', name: 'tags' }] })

		expect(await terminal.ask(form)).toEqual({})
	})

	it('distinguishes an absent list default from an explicit empty default on blank answers', async () => {
		const input = createLineInput(['', ''])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({
			fields: [
				{ control: 'list', name: 'absent' },
				{ control: 'list', name: 'empty', default: [] },
			],
		})

		expect(await terminal.ask(form)).toEqual({ empty: [] })
	})

	it('skips hidden and disabled fields, renders locked fields and groups, and submits held values', async () => {
		const tty = createFakeTTY({ scripts: [['Ada', RETURN]] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			groups: [{ name: 'identity', label: 'Identity' }],
			fields: [
				{ control: 'text', name: 'hidden', default: 'secret', hidden: true },
				{ control: 'text', name: 'locked', label: 'Code', default: 'fixed', locked: true },
				{ control: 'text', name: 'disabled', default: 'drop', disabled: true },
				{ control: 'text', name: 'name', label: 'Name', group: 'identity' },
			],
		})

		expect(await terminal.ask(form)).toEqual({ hidden: 'secret', locked: 'fixed', name: 'Ada' })
		expect(tty.text()).toContain('○ Code (locked) fixed')
		expect(tty.text()).toContain('Identity')
		expect(tty.text()).not.toContain('drop')
	})

	it('writes a group heading again when an ungrouped field separates two runs of the same group', async () => {
		const tty = createFakeTTY({
			scripts: [
				['one', RETURN],
				['two', RETURN],
				['three', RETURN],
			],
		})
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			groups: [{ name: 'alpha', label: 'AlphaHeading' }],
			fields: [
				{ control: 'text', name: 'first', group: 'alpha' },
				{ control: 'text', name: 'middle' },
				{ control: 'text', name: 'last', group: 'alpha' },
			],
		})

		expect(await terminal.ask(form)).toEqual({ first: 'one', middle: 'two', last: 'three' })
		expect(tty.text().split('AlphaHeading').length - 1).toBe(2)
	})

	it('abandons an unanswerable hidden or locked required field after reporting it', async () => {
		const tty = createFakeTTY({ scripts: [] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [
				{
					control: 'text',
					name: 'hidden',
					label: 'Hidden',
					hidden: true,
					rule: { required: true },
				},
				{
					control: 'text',
					name: 'locked',
					label: 'Locked',
					locked: true,
					rule: { required: true },
				},
				{ control: 'text', name: 'disabled', disabled: true, rule: { required: true } },
			],
		})

		const error = await terminal.ask(form).catch((reason: unknown) => reason)
		expect(isFormError(error) && error.code).toBe('ABANDONED')
		expect(form.status).toBe('abandoned')
		expect(tty.text()).toContain('Hidden: This field is required')
		expect(tty.text()).toContain('Locked: This field is required')
		expect(tty.text()).not.toContain('disabled: This field is required')
	})

	it('submits a form containing only a runtime-disabled required field', async () => {
		const tty = createFakeTTY({ scripts: [] })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({
			fields: [{ control: 'text', name: 'disabled', disabled: true, rule: { required: true } }],
		})
		expect(await terminal.ask(form)).toEqual({})
	})

	it('rejects CANCEL on ctrl-c, cleans raw mode, and leaves the caller-owned form editing', async () => {
		const tty = createFakeTTY()
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({ fields: [{ control: 'text', name: 'name' }] })
		void form.answer.catch(() => undefined)
		const answer = terminal.ask(form).catch((reason: unknown) => reason)
		tty.push(CTRL_C)

		const error = await answer
		expect(isTerminalError(error) && error.code).toBe('CANCEL')
		expect(form.status).toBe('editing')
		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(1)
		expect(tty.raw).toBe(false)
		expect(tty.listeners()).toBe(0)
		form.destroy()
	})

	it('interrupts an active render with Form ABANDONED and cleans raw mode on external abandon', async () => {
		const tty = createFakeTTY()
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({ fields: [{ control: 'text', name: 'name' }] })
		const answer = terminal.ask(form).catch((reason: unknown) => reason)
		form.destroy()

		const error = await answer
		expect(isFormError(error) && error.code).toBe('ABANDONED')
		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(1)
		expect(tty.raw).toBe(false)
		expect(tty.listeners()).toBe(0)
	})

	it('drives the non-TTY fallback over one shared real readline stream', async () => {
		const input = createLineInput(['Ada', '2', '1,2', 'one.txt', ''])
		const output = createStreamTarget()
		const terminal = createTerminal({ input, output: output.target })
		const form = createForm({
			fields: [
				{ control: 'text', name: 'name', label: 'Name' },
				{
					control: 'select',
					name: 'role',
					label: 'Role',
					choices: [
						{ value: 'admin', label: 'Admin' },
						{ value: 'viewer', label: 'Viewer' },
					],
				},
				{
					control: 'checkbox',
					name: 'scope',
					label: 'Scope',
					choices: [
						{ value: 'read', label: 'Read' },
						{ value: 'write', label: 'Write' },
					],
				},
				{ control: 'file', name: 'files', multiple: true },
			],
		})

		expect(await terminal.ask(form)).toEqual({
			name: 'Ada',
			role: 'viewer',
			scope: ['read', 'write'],
			files: ['one.txt'],
		})
		const rendered = strip(output.writes.calls.map(([text]) => text).join(''))
		expect(rendered).toContain('  1) Admin')
		expect(rendered).toContain('Enter numbers separated by commas')
		expect(input.listenerCount('data')).toBe(0)
	})

	it('fails the fallback loudly when the injected input is not a Node readable', async () => {
		const tty = createFakeTTY({ isTTY: false })
		const terminal = createTerminal({ input: tty.input, output: tty.output })
		const form = createForm({ fields: [{ control: 'text', name: 'name' }] })
		void form.answer.catch(() => undefined)

		const error = await terminal.ask(form).catch((reason: unknown) => reason)
		expect(isTerminalError(error) && error.code).toBe('DRIVER')
		form.destroy()
	})
})
