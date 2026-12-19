// tests/setupServer.ts — the Node-only test infrastructure the server project loads. This proof
// covers the exported behavior the server suites depend on: the recording output target, the
// recording TTY's real emitter and its raw-mode transition counters, the split between the
// stripped and the raw transcript, the per-registration script delivery that same TTY replays when
// scripts are supplied, and the scripted line stream. Expectations are derived through routes the
// module cannot share — a real EventEmitter's own listener count, the console stripper, the host
// timer queue, and a real stream drain. Terminal's own rendering and key handling belong to the
// server suites.

import type { FakeTTYInterface } from './setupServer.js'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import {
	MANAGER_OPERATIONS,
	MANAGER_OUTCOMES,
	MANAGER_SPOKEN_RULES,
	MANAGER_STATES,
	ManagerScenarioContext,
	PACKAGE_ROOT,
	PROMPT_OPERATIONS,
	PROMPT_OUTCOMES,
	PROMPT_SPOKEN_RULES,
	PROMPT_STATES,
	PromptScenarioContext,
	TerminalTTYFixture,
	TerminalTransportFixture,
	appendRawManagerMatrixRow,
	appendRawPromptMatrixRow,
	buildManagerScenarios,
	buildManagerTransitions,
	buildPromptScenarios,
	buildPromptTransitions,
	collectManagerCases,
	collectPromptCases,
	createFakeTTY,
	createLineInput,
	createManagerScenarioContext,
	createMinimalTerminalInput,
	createPromptScenarioContext,
	createStreamTarget,
	createTerminalExpireHandler,
	createTerminalGuideInput,
	createTerminalPendingHandler,
	hasTerminalControlBytes,
	rawOutput,
	readManagerMatrix,
	readPromptMatrix,
	startTerminalFixtureServer,
	TLA_CASES,
	TLA_DIRECTORY,
	writeTerminalFrame,
} from './setupServer.js'
import { createFormSchema, createPendingForm } from './setup.js'
import { createPrompt, CTRL_D, RETURN } from '@src/core'
import { isInputStream } from '@src/server'
import { createLoopback } from '@orkestrel/test/server'
import { strip } from '@orkestrel/console'
import { collect, createRecorder, requireValue, scanMatrix, waitForDelay } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'

describe('createStreamTarget', () => {
	it('records every write in order and reports the requested TTY flag', () => {
		const plain = createStreamTarget()

		expect(plain.target.isTTY).toBe(false)
		expect(plain.target.write('first')).toBe(true)
		plain.target.write('second')
		expect(plain.writes.calls).toEqual([['first'], ['second']])

		// The flag is what a driver reads to decide whether it may drive raw mode at all, so the
		// fixture must be able to present an interactive sink as well as a piped one.
		const interactive = createStreamTarget({ isTTY: true })
		expect(interactive.target.isTTY).toBe(true)
		expect(interactive.writes.calls).toEqual([])
	})
})

describe('createFakeTTY', () => {
	it('delivers a pushed chunk through a real emitter that on and off register against', () => {
		const tty = createFakeTTY()
		const received = createRecorder<readonly [chunk: string | Uint8Array]>()

		expect(tty.input.isTTY).toBe(true)
		expect(tty.output.isTTY).toBe(true)
		// The count is the emitter's own, so a listener the module failed to register cannot be
		// reported as registered.
		expect(tty.listeners()).toBe(0)

		tty.input.on('data', received.handler)
		expect(tty.listeners()).toBe(1)

		const bytes = new TextEncoder().encode('bytes')
		tty.push('typed')
		tty.push(bytes)
		expect(received.calls).toEqual([['typed'], [bytes]])

		tty.input.off('data', received.handler)
		expect(tty.listeners()).toBe(0)
		tty.push('after the release')
		expect(received.calls).toEqual([['typed'], [bytes]])
	})

	it('counts raw-mode transitions rather than setRawMode calls', () => {
		const tty = createFakeTTY()
		const setRawMode = requireValue(tty.input.setRawMode, 'The fake TTY exposes no setRawMode')

		expect(tty.raw).toBe(false)

		setRawMode(true)
		setRawMode(true)
		expect(tty.raw).toBe(true)
		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(0)

		setRawMode(false)
		setRawMode(false)
		expect(tty.raw).toBe(false)
		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(1)

		setRawMode(true)
		expect(tty.enters).toBe(2)
		expect(tty.exits).toBe(1)
	})

	it('splits the transcript into a stripped reading and the raw bytes', () => {
		const tty = createFakeTTY()
		const styled = '\u001b[31mName\u001b[0m'
		tty.output.write(styled)
		tty.output.write(' Ada')

		// `text` is the assertion surface, so it must equal what the real stripper returns over the
		// concatenated writes. `rawOutput` is the escape-sequence surface and keeps every byte.
		expect(tty.text()).toBe(strip(`${styled} Ada`))
		expect(tty.text()).toBe('Name Ada')
		expect(rawOutput(tty)).toBe(`${styled} Ada`)
		expect(rawOutput(tty)).not.toBe(tty.text())
	})

	it('stays manually pushed when no scripts are supplied', async () => {
		const tty = createFakeTTY()
		const received = createRecorder<readonly [chunk: string | Uint8Array]>()

		tty.input.on('data', received.handler)
		await waitForDelay()
		// Registration alone delivers nothing without a script list, so the push is the only source.
		expect(received.calls).toEqual([])

		tty.push('typed')
		expect(received.calls).toEqual([['typed']])
	})

	it('delivers one supplied script per listener registration, in order and off the host queue', async () => {
		const tty = createFakeTTY({ scripts: [['Ada', RETURN], [CTRL_D]] })
		const first = createRecorder<readonly [chunk: string | Uint8Array]>()
		const second = createRecorder<readonly [chunk: string | Uint8Array]>()

		tty.input.on('data', first.handler)
		// Nothing arrives inside the registration call, so a field that registers and then reads
		// its own state synchronously still sees an empty stream.
		expect(first.calls).toEqual([])

		await waitForDelay()
		expect(first.calls).toEqual([['Ada'], [RETURN]])

		// The next registration draws the next script rather than replaying the first.
		tty.input.on('data', second.handler)
		await waitForDelay()
		expect(second.calls).toEqual([[CTRL_D]])

		// A registration past the last script delivers nothing at all.
		const spent = createFakeTTY({ scripts: [['only']] })
		const after = createRecorder<readonly [chunk: string | Uint8Array]>()
		spent.input.on('data', after.handler)
		await waitForDelay()
		spent.input.on('data', after.handler)
		await waitForDelay()
		expect(after.calls).toEqual([['only']])
	})

	it('carries the same recording contract with an empty script list as with none', async () => {
		const tty: FakeTTYInterface = createFakeTTY({ scripts: [] })
		const setRawMode = requireValue(tty.input.setRawMode, 'The scripted TTY exposes no setRawMode')
		const received = createRecorder<readonly [chunk: string | Uint8Array]>()

		tty.input.on('data', received.handler)
		await waitForDelay()
		// An empty script list registers the listener and delivers nothing to it.
		expect(received.calls).toEqual([])

		tty.output.write('\u001b[32mdone\u001b[0m')
		expect(tty.input.isTTY).toBe(true)
		expect(tty.text()).toBe('done')
		expect(rawOutput(tty)).toBe('\u001b[32mdone\u001b[0m')

		setRawMode(true)
		setRawMode(false)
		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(1)
	})
})

describe('createLineInput', () => {
	it('ends a real stream carrying the lines under the requested trailing newline', async () => {
		const terminated = createLineInput(['Ada', 'Grace'])
		terminated.setEncoding('utf8')
		expect((await collect<string>(terminated)).join('')).toBe('Ada\nGrace\n')

		const open = createLineInput(['Ada', 'Grace'], false)
		open.setEncoding('utf8')
		expect((await collect<string>(open)).join('')).toBe('Ada\nGrace')

		// An empty script still ends, so a reader waiting on it resolves rather than hanging.
		const empty = createLineInput([])
		empty.setEncoding('utf8')
		expect((await collect<string>(empty)).join('')).toBe('')
	})
})

describe('TerminalTTYFixture and stream boundary inputs', () => {
	it('tracks raw-mode transitions, listeners, and valid input stream boundaries', () => {
		const tty = new TerminalTTYFixture()
		const listener = createRecorder<readonly [chunk: string | Uint8Array]>()

		tty.on('data', listener.handler)
		expect(tty.listeners()).toBe(1)
		tty.push('key')
		expect(listener.calls).toEqual([['key']])
		tty.mode(true)
		tty.mode(false)
		tty.off('data', listener.handler)

		expect(tty.enters).toBe(1)
		expect(tty.exits).toBe(1)
		expect(tty.raw).toBe(false)
		expect(tty.listeners()).toBe(0)
		expect(isInputStream(createMinimalTerminalInput())).toBe(true)
		expect(isInputStream(createTerminalGuideInput())).toBe(true)
	})
})

describe('hasTerminalControlBytes', () => {
	it('ignores line breaks and flags unexpected C0 control bytes', () => {
		expect(hasTerminalControlBytes('plain\r\ntext')).toBe(false)
		expect(hasTerminalControlBytes('hostile\u0007bell')).toBe(true)
	})
})

describe('TerminalTransportFixture and SSE fixture server helpers', () => {
	it('tracks live clients, waiter resolution, and SSE frame serialization', async () => {
		const transport = new TerminalTransportFixture()
		const pending = createTerminalPendingHandler(transport.clients)
		const expire = createTerminalExpireHandler(transport.clients)
		pending(createPendingForm(createFormSchema(), { id: 'p1' }))
		expire('p1')

		transport.receive()
		expect(transport.posts).toBe(1)
		const waiter = transport.post()
		transport.answer({ accepted: true })
		await expect(waiter).resolves.toEqual({ accepted: true })

		const server = createServer((_request, response) => {
			response.writeHead(200, { 'Content-Type': 'text/event-stream' })
			writeTerminalFrame(response, { event: 'expire', data: '{"id":"p1"}' })
			response.end()
		})
		const loopback = await createLoopback(server)
		try {
			const response = await fetch(loopback.url)
			expect(await response.text()).toBe('event: expire\ndata: {"id":"p1"}\n\n')
		} finally {
			await loopback.destroy()
		}

		const prompt = createPrompt()
		const fixture = await startTerminalFixtureServer(prompt)
		try {
			expect(fixture.posts).toBe(0)
			expect(fixture.url.startsWith('http://')).toBe(true)
		} finally {
			await fixture.close()
			prompt.destroy()
		}
	})
})

describe('Prompt and TerminalManager matrix helpers', () => {
	it('builds transitions, executes scenarios, and collects cases cleanly', async () => {
		const promptMatrix = readPromptMatrix()
		const managerMatrix = readManagerMatrix()

		expect(scanMatrix(promptMatrix)).toEqual([])
		expect(scanMatrix(managerMatrix)).toEqual([])
		expect(PROMPT_STATES).toHaveLength(3)
		expect(PROMPT_OPERATIONS).toHaveLength(6)
		expect(PROMPT_OUTCOMES).toHaveLength(7)
		expect(PROMPT_SPOKEN_RULES).toHaveLength(2)
		expect(MANAGER_STATES).toHaveLength(4)
		expect(MANAGER_OPERATIONS).toHaveLength(7)
		expect(MANAGER_OUTCOMES).toHaveLength(10)
		expect(MANAGER_SPOKEN_RULES).toHaveLength(2)
		expect(buildPromptTransitions()).toHaveLength(18)
		expect(buildPromptScenarios()).toHaveLength(18)
		expect(collectPromptCases()).toHaveLength(18)
		expect(buildManagerTransitions()).toHaveLength(28)
		expect(buildManagerScenarios()).toHaveLength(28)
		expect(await collectManagerCases()).toHaveLength(28)

		const promptContext = createPromptScenarioContext()
		expect(promptContext).toBeInstanceOf(PromptScenarioContext)
		const managerContext = createManagerScenarioContext()
		expect(managerContext).toBeInstanceOf(ManagerScenarioContext)

		const extraPrompt = appendRawPromptMatrixRow(
			'| prompt-extra | parked | stopOne | empty | expired | While parked, stopOne expires extra. | holds | |',
		)
		const extraManager = appendRawManagerMatrixRow(
			'| manager-extra | idle | add | mounted | added | While idle, add mounts extra. | holds | |',
		)
		expect(extraPrompt.rows.length).toBeGreaterThan(promptMatrix.rows.length)
		expect(extraManager.rows.length).toBeGreaterThan(managerMatrix.rows.length)
	})
})

describe('TLA_CASES', () => {
	it('freezes TLA_CASES with one control per invariant and resolves existing fixture directories', () => {
		expect(Object.isFrozen(TLA_CASES)).toBe(true)
		expect(existsSync(PACKAGE_ROOT)).toBe(true)
		expect(existsSync(TLA_DIRECTORY)).toBe(true)
		expect(TLA_DIRECTORY.endsWith('tla')).toBe(true)
		expect(TLA_CASES.map((entry) => entry.name)).toStrictEqual([
			'promptClientConnection',
			'promptClientRender',
		])
		for (const entry of TLA_CASES) {
			expect(entry.controls.map((control) => control.target)).toStrictEqual([...entry.invariants])
		}
	})
})
