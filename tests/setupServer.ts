// Node-only shared test infrastructure for the server project. Assertions stay in test files.

import type { PendingForm, PromptInterface, TerminalManagerInterface, WireEvent } from '@src/core'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { InputStreamInterface } from '@src/server'
import type {
	Matrix,
	MatrixCase,
	RecorderInterface,
	StateScenario,
	StateTransition,
	TLACase,
} from '@orkestrel/test'
import type { StreamTargetInterface } from '@orkestrel/console/server'
import {
	createPrompt,
	createTerminalManager,
	isTerminalError,
	Prompt,
	serializeExpire,
	serializePending,
	TerminalManager,
} from '@src/core'
import { createForm, isFormValues } from '@orkestrel/form'
import { createLoopback, readMatrix } from '@orkestrel/test/server'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { strip } from '@orkestrel/console'
import {
	createRecorder,
	filterMatrixDistinct,
	parseMatrix,
	resolveMatrix,
	resolveRoot,
} from '@orkestrel/test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'

/** Holds a recording output stream. */
export interface StreamTargetResult {
	readonly target: StreamTargetInterface
	readonly writes: RecorderInterface<readonly [text: string]>
}

/** Creates an injected output stream that records every written byte. */
export function createStreamTarget(options?: { readonly isTTY?: boolean }): StreamTargetResult {
	const writes = createRecorder<readonly [text: string]>()
	return {
		target: {
			write(text: string): boolean {
				writes.handler(text)
				return true
			},
			isTTY: options?.isTTY ?? false,
		},
		writes,
	}
}

/** Describes a recording TTY backed by a real EventEmitter. */
export interface FakeTTYInterface {
	readonly input: InputStreamInterface
	readonly output: StreamTargetInterface
	readonly writes: RecorderInterface<readonly [text: string]>
	readonly raw: boolean
	readonly enters: number
	readonly exits: number
	push(chunk: string | Uint8Array): void
	text(): string
	listeners(): number
}

/** Configures a recording TTY. */
export interface FakeTTYOptions {
	readonly isTTY?: boolean
	readonly scripts?: ReadonlyArray<ReadonlyArray<string | Uint8Array>>
}

/**
 * Creates a recording TTY. It is manually pushed by default; supplying `scripts` makes each listener
 * registration draw the next script and replay it off the host queue.
 */
export function createFakeTTY(options?: FakeTTYOptions): FakeTTYInterface {
	const fixture = new TerminalTTYFixture(options)
	return {
		input: {
			on: (event, listener) => fixture.on(event, listener),
			off: (event, listener) => fixture.off(event, listener),
			setRawMode: (mode) => fixture.mode(mode),
			resume() {},
			pause() {},
			isTTY: options?.isTTY ?? true,
		},
		output: {
			write(text: string): boolean {
				fixture.writes.handler(text)
				return true
			},
			isTTY: options?.isTTY ?? true,
		},
		writes: fixture.writes,
		push: (chunk) => fixture.push(chunk),
		text: () => strip(fixture.writes.calls.map(([text]) => text).join('')),
		get raw() {
			return fixture.raw
		},
		get enters() {
			return fixture.enters
		},
		get exits() {
			return fixture.exits
		},
		listeners: () => fixture.listeners(),
	}
}

/** Creates an ended readable stream containing scripted lines. */
export function createLineInput(lines: readonly string[], finalNewline = true): PassThrough {
	const input = new PassThrough()
	const text = lines.join('\n')
	input.end(finalNewline && text.length > 0 ? `${text}\n` : text)
	return input
}

/** Concatenates all raw output bytes. */
export function rawOutput(tty: FakeTTYInterface): string {
	return tty.writes.calls.map(([text]) => text).join('')
}

/** Owns the stream protocol and raw-mode state of a scripted terminal fixture. */
export class TerminalTTYFixture {
	readonly writes = createRecorder<readonly [text: string]>()
	readonly #emitter = new EventEmitter()
	readonly #scripts: FakeTTYOptions['scripts']
	#raw = false
	#enters = 0
	#exits = 0
	#index = 0

	constructor(options?: FakeTTYOptions) {
		this.#scripts = options?.scripts
	}

	get raw(): boolean {
		return this.#raw
	}

	get enters(): number {
		return this.#enters
	}

	get exits(): number {
		return this.#exits
	}

	on(event: 'data', listener: (chunk: string | Uint8Array) => void): void {
		this.#emitter.on(event, listener)
		if (this.#scripts === undefined) return
		const script = this.#scripts[this.#index] ?? []
		this.#index += 1
		queueMicrotask(() => {
			for (const chunk of script) this.#emitter.emit('data', chunk)
		})
	}

	off(event: 'data', listener: (chunk: string | Uint8Array) => void): void {
		this.#emitter.off(event, listener)
	}

	mode(mode: boolean): void {
		if (mode && !this.#raw) this.#enters += 1
		if (!mode && this.#raw) this.#exits += 1
		this.#raw = mode
	}

	push(chunk: string | Uint8Array): void {
		this.#emitter.emit('data', chunk)
	}

	listeners(): number {
		return this.#emitter.listenerCount('data')
	}
}

/** Creates the minimal input stream boundary accepted by the server guard. */
export function createMinimalTerminalInput(): InputStreamInterface {
	return { on() {}, off() {} }
}

/** Creates the inert TTY boundary described by the injected-stream guide. */
export function createTerminalGuideInput(): InputStreamInterface {
	return {
		on: () => undefined,
		off: () => undefined,
		setRawMode: () => undefined,
		resume: () => undefined,
		pause: () => undefined,
		isTTY: true,
	}
}

/** Holds one live fixture connection. */
export interface TerminalFixtureClient {
	readonly response: ServerResponse
}

/** Describes the SSE broker endpoint exercised by the integration scenarios. */
export interface TerminalFixtureServer {
	readonly url: string
	readonly posts: number
	/** Resolve with the broker's `answer` result the next time a POST lands. */
	post(): Promise<unknown>
	close(): Promise<void>
}

/** Writes one wire frame to one open SSE connection. */
export function writeTerminalFrame(response: ServerResponse, frame: WireEvent): void {
	response.write(`event: ${frame.event}\ndata: ${frame.data}\n\n`)
}

/** Builds the listener that forwards each parked form to every open fixture client. */
export function createTerminalPendingHandler(
	clients: ReadonlySet<TerminalFixtureClient>,
): (form: PendingForm) => void {
	return (form) => {
		for (const client of clients) writeTerminalFrame(client.response, serializePending(form))
	}
}

/** Builds the listener that forwards each expiry to every open fixture client. */
export function createTerminalExpireHandler(
	clients: ReadonlySet<TerminalFixtureClient>,
): (id: string) => void {
	return (id) => {
		for (const client of clients) writeTerminalFrame(client.response, serializeExpire(id))
	}
}

/**
 * Starts a real `node:http` server that forwards a real {@link PromptInterface} broker over SSE and
 * lands every POST back through `prompt.answer` — the transport TU8 proves, built from the
 * package's own transport-neutral `serializePending` / `serializeExpire` wire seam.
 */
export async function startTerminalFixtureServer(
	prompt: PromptInterface,
): Promise<TerminalFixtureServer> {
	const state = new TerminalTransportFixture()
	const clients = state.clients
	const onPending = createTerminalPendingHandler(clients)
	const onExpire = createTerminalExpireHandler(clients)
	prompt.emitter.on('pending', onPending)
	prompt.emitter.on('expire', onExpire)

	const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
		if (request.method === 'GET') {
			response.writeHead(200, { 'Content-Type': 'text/event-stream' })
			for (const form of prompt.pending()) writeTerminalFrame(response, serializePending(form))
			const client: TerminalFixtureClient = { response }
			state.add(client)
			request.on('close', () => state.remove(client))
			return
		}
		if (request.method === 'POST') {
			const chunks: Buffer[] = []
			request.on('data', (chunk: Buffer) => chunks.push(chunk))
			request.on('end', () => {
				state.receive()
				const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
				const id =
					typeof parsed === 'object' && parsed !== null
						? Object.getOwnPropertyDescriptor(parsed, 'id')?.value
						: undefined
				const values =
					typeof parsed === 'object' && parsed !== null
						? Object.getOwnPropertyDescriptor(parsed, 'values')?.value
						: undefined
				if (typeof id !== 'string' || !isFormValues(values)) {
					response.writeHead(400)
					response.end()
					return
				}
				const result = prompt.answer(id, values)
				response.writeHead(200, { 'Content-Type': 'application/json' })
				response.end(JSON.stringify(result))
				state.answer(result)
			})
			return
		}
		response.writeHead(404)
		response.end()
	})

	const loopback = await createLoopback(server)
	return {
		get posts() {
			return state.posts
		},
		url: `${loopback.url}/prompts`,
		post: () => state.post(),
		close: async () => {
			prompt.emitter.off('pending', onPending)
			prompt.emitter.off('expire', onExpire)
			for (const client of clients) client.response.end()
			await loopback.destroy()
		},
	}
}

/**
 * Checks whether stripped text still carries a C0 control byte or DEL — the exact class
 * {@link createHostileText} injects. `\n` and `\r` are excluded: they are the terminal's own
 * legitimate line breaks and redraw carriage returns, present in every real render regardless of
 * schema content, so flagging them would make this instrument fail on clean output.
 */
export function hasTerminalControlBytes(text: string): boolean {
	return [...text].some((character) => {
		const code = character.charCodeAt(0)
		return (code < 32 && code !== 10 && code !== 13) || code === 127
	})
}

/** Owns the live connections, POST count, and response waiters of one fixture server. */
export class TerminalTransportFixture {
	readonly #clients = new Set<TerminalFixtureClient>()
	#posts = 0
	#waiters: Array<(result: unknown) => void> = []

	get clients(): ReadonlySet<TerminalFixtureClient> {
		return this.#clients
	}

	get posts(): number {
		return this.#posts
	}

	add(client: TerminalFixtureClient): void {
		this.#clients.add(client)
	}

	remove(client: TerminalFixtureClient): void {
		this.#clients.delete(client)
	}

	receive(): void {
		this.#posts += 1
	}

	post(): Promise<unknown> {
		return new Promise((waiter) => this.#waiters.push(waiter))
	}

	answer(result: unknown): void {
		const waiters = this.#waiters
		this.#waiters = []
		for (const waiter of waiters) waiter(result)
	}
}

const WORKSPACE_ROOT = resolveRoot(import.meta)
/** Holds the package root directory path anchored from `tests/setupServer.ts`. */
export const PACKAGE_ROOT: string = fileURLToPath(WORKSPACE_ROOT)
/** Holds the TLA-ts fixtures directory path under `tests/fixtures/tla`. */
export const TLA_DIRECTORY: string = fileURLToPath(new URL('tests/fixtures/tla', WORKSPACE_ROOT))
const MATRIX_DIRECTORY = new URL('tests/fixtures/matrices/', WORKSPACE_ROOT)
const PROMPT_MATRIX_FILE = new URL('tests/fixtures/matrices/prompt.md', WORKSPACE_ROOT)
const MANAGER_MATRIX_FILE = new URL('tests/fixtures/matrices/manager.md', WORKSPACE_ROOT)

/** Lists all lifecycle states modeled for `Prompt`. */
export const PROMPT_STATES: readonly string[] = Object.freeze(['empty', 'parked', 'destroyed'])

/** Lists all lifecycle operations modeled for `Prompt`. */
export const PROMPT_OPERATIONS: readonly string[] = Object.freeze([
	'park',
	'answerValid',
	'answerInvalid',
	'answerUnknown',
	'stopOne',
	'destroy',
])

/** Lists all operation outcomes modeled for `Prompt`. */
export const PROMPT_OUTCOMES: readonly string[] = Object.freeze([
	'parked',
	'answered',
	'rejected',
	'unknown',
	'expired',
	'noOp',
	'destroyed',
])

/** Maps prose concepts in `prompt.md` to the condition columns that ground them. */
export const PROMPT_SPOKEN_RULES: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[/\bwhile empty\b|\bwhile parked\b|\bafter destroy\b/iu, ['from']],
	[/\banswerValid\b|\banswerInvalid\b|\banswerUnknown\b|\bstopOne\b/iu, ['event']],
])

/** Names a modeled `Prompt` lifecycle state. */
export type PromptLifecycleState = 'empty' | 'parked' | 'destroyed'

/** Names a modeled `Prompt` lifecycle operation. */
export type PromptLifecycleEvent =
	| 'park'
	| 'answerValid'
	| 'answerInvalid'
	| 'answerUnknown'
	| 'stopOne'
	| 'destroy'

/** Names a modeled `Prompt` operation outcome. */
export type PromptLifecycleOutcome =
	| 'parked'
	| 'answered'
	| 'rejected'
	| 'unknown'
	| 'expired'
	| 'noOp'
	| 'destroyed'

function ignoreUnhandledRejection(): void {}

function createRequiredTextForm() {
	const form = createForm({
		fields: [{ control: 'text', name: 'answer', rule: { required: true } }],
	})
	form.answer.catch(ignoreUnhandledRejection)
	return form
}

function observePromptState(prompt: PromptInterface, destroyed: boolean): PromptLifecycleState {
	if (destroyed) return 'destroyed'
	if (prompt.count > 0) return 'parked'
	return 'empty'
}

/** Owns the arranged broker, executed operation, and observed outcome for one `Prompt` transition. */
export class PromptScenarioContext {
	readonly #prompt: PromptInterface
	#parkedId = ''
	#from: PromptLifecycleState = 'empty'
	#event: PromptLifecycleEvent = 'park'
	#outcome: PromptLifecycleOutcome = 'parked'
	#destroyed = false

	constructor(useFactory = false) {
		this.#prompt = useFactory ? createPrompt() : new Prompt()
	}

	get outcome(): PromptLifecycleOutcome {
		return this.#outcome
	}

	arrange(state: PromptLifecycleState): void {
		this.#from = state
		if (state === 'empty') return
		if (state === 'parked') {
			this.#parkedId = this.#prompt.park(createRequiredTextForm())
			return
		}
		this.#prompt.destroy()
		this.#destroyed = true
	}

	act(event: PromptLifecycleEvent): void {
		this.#event = event
		if (event === 'park') {
			this.#park()
			return
		}
		if (event === 'answerValid') {
			this.#answer(this.#parkedId || 'missing-id', { answer: 'Ada' })
			return
		}
		if (event === 'answerInvalid') {
			this.#answer(this.#parkedId || 'missing-id', {})
			return
		}
		if (event === 'answerUnknown') {
			this.#answer('unknown-id', { answer: 'Ada' })
			return
		}
		if (event === 'stopOne') {
			const stopped = this.#prompt.stop(this.#parkedId || 'missing-id')
			this.#outcome = stopped ? 'expired' : 'noOp'
			return
		}
		this.#prompt.destroy()
		this.#destroyed = true
		this.#outcome = 'destroyed'
	}

	assert(to: PromptLifecycleState, matrix: Matrix): void {
		try {
			const expected = resolveMatrix(matrix, { from: this.#from, event: this.#event }, 'today')
			if (expected.to !== to || expected.outcome !== this.#outcome) {
				throw new Error(
					`Matrix mismatch for (${this.#from}, ${this.#event}): expected ${JSON.stringify(expected)}, got to=${to}, outcome=${this.#outcome}`,
				)
			}
			const observed = observePromptState(this.#prompt, this.#destroyed)
			if (observed !== to) {
				throw new Error(
					`State mismatch for (${this.#from}, ${this.#event}): expected ${to}, observed ${observed}`,
				)
			}
		} finally {
			this.#prompt.destroy()
		}
	}

	#park(): void {
		try {
			this.#prompt.park(createRequiredTextForm())
			this.#outcome = 'parked'
		} catch (error) {
			if (isTerminalError(error) && error.code === 'EXPIRE') {
				this.#outcome = 'rejected'
				return
			}
			throw error
		}
	}

	#answer(id: string, values: Record<string, string>): void {
		const result = this.#prompt.answer(id, values)
		if (result.success) {
			this.#outcome = 'answered'
			return
		}
		this.#outcome = result.error.reason === 'unknown' ? 'unknown' : 'rejected'
	}
}

/** Reads and parses the tracked `prompt` Markdown decision matrix fixture. */
export function readPromptMatrix(): Matrix {
	return readMatrix(MATRIX_DIRECTORY, 'prompt')
}

function narrowPromptState(value: string): PromptLifecycleState {
	if (value === 'empty' || value === 'parked' || value === 'destroyed') return value
	throw new Error(`Invalid prompt state: ${value}`)
}

function narrowPromptEvent(value: string): PromptLifecycleEvent {
	if (
		value === 'park' ||
		value === 'answerValid' ||
		value === 'answerInvalid' ||
		value === 'answerUnknown' ||
		value === 'stopOne' ||
		value === 'destroy'
	) {
		return value
	}
	throw new Error(`Invalid prompt event: ${value}`)
}

/** Builds typed `StateTransition` records for all 18 `Prompt` `(from × event)` cells. */
export function buildPromptTransitions(): ReadonlyArray<
	StateTransition<PromptLifecycleState, PromptLifecycleEvent>
> {
	const matrix = readPromptMatrix()
	return PROMPT_STATES.flatMap((fromValue) =>
		PROMPT_OPERATIONS.map((eventValue) => {
			const from = narrowPromptState(fromValue)
			const event = narrowPromptEvent(eventValue)
			const resolved = resolveMatrix(matrix, { from, event }, 'today')
			return {
				name: `${from} --(${event})--> ${String(resolved.to)}`,
				from,
				event,
				to: narrowPromptState(String(resolved.to)),
			}
		}),
	)
}

/** Builds executable `StateScenario` records covering all 18 `Prompt` transitions. */
export function buildPromptScenarios(): ReadonlyArray<
	StateScenario<PromptLifecycleState, PromptLifecycleEvent, PromptScenarioContext>
> {
	const matrix = readPromptMatrix()
	return buildPromptTransitions().map((transition) => ({
		transition,
		arrange(context, state) {
			context.arrange(state)
		},
		act(context, event) {
			context.act(event)
		},
		assert(context, state) {
			context.assert(state, matrix)
		},
	}))
}

/** Creates a fresh `PromptScenarioContext` alternating between `new Prompt()` and `createPrompt()`. */
export function createPromptScenarioContext(index = 0): PromptScenarioContext {
	return new PromptScenarioContext(index % 2 === 1)
}

/** Executes all 18 `Prompt` `(from × event)` transitions and returns distinct `MatrixCase` rows. */
export function collectPromptCases(): readonly MatrixCase[] {
	const matrix = readPromptMatrix()
	const cases: MatrixCase[] = []
	for (const [index, transition] of buildPromptTransitions().entries()) {
		const context = createPromptScenarioContext(index)
		context.arrange(transition.from)
		context.act(transition.event)
		context.assert(transition.to, matrix)
		cases.push({
			label: transition.name,
			subject: { from: transition.from, event: transition.event },
			observed: { to: transition.to, outcome: context.outcome },
		})
	}
	return filterMatrixDistinct(cases)
}

/** Appends a raw Markdown rule line to the `prompt` matrix text (optionally dropping row ids) and re-parses it. */
export function appendRawPromptMatrixRow(rawLine: string, dropIds: readonly string[] = []): Matrix {
	const lines = readFileSync(PROMPT_MATRIX_FILE, 'utf8')
		.trimEnd()
		.split(/\r?\n/u)
		.filter((line) => !dropIds.some((id) => line.startsWith(`| ${id} `)))
	return parseMatrix('prompt', `${lines.join('\n')}\n${rawLine}\n`)
}

/** Lists all lifecycle states modeled for `TerminalManager`. */
export const MANAGER_STATES: readonly string[] = Object.freeze([
	'idle',
	'mounted',
	'asking',
	'destroyed',
])

/** Lists all lifecycle operations modeled for `TerminalManager`. */
export const MANAGER_OPERATIONS: readonly string[] = Object.freeze([
	'add',
	'askValid',
	'askUnknown',
	'askCycle',
	'answerValid',
	'remove',
	'destroy',
])

/** Lists all operation outcomes modeled for `TerminalManager`. */
export const MANAGER_OUTCOMES: readonly string[] = Object.freeze([
	'added',
	'asked',
	'answered',
	'removed',
	'noOp',
	'unknown',
	'rejectedTarget',
	'rejectedDeadlock',
	'rejectedDestroyed',
	'destroyed',
])

/** Maps prose concepts in `manager.md` to the condition columns that ground them. */
export const MANAGER_SPOKEN_RULES: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[/\bwhile idle\b|\bwhile mounted\b|\bwhile asking\b|\bafter destroy\b/iu, ['from']],
	[/\baskValid\b|\baskUnknown\b|\baskCycle\b|\banswerValid\b/iu, ['event']],
])

/** Names a modeled `TerminalManager` lifecycle state. */
export type ManagerLifecycleState = 'idle' | 'mounted' | 'asking' | 'destroyed'

/** Names a modeled `TerminalManager` lifecycle operation. */
export type ManagerLifecycleEvent =
	| 'add'
	| 'askValid'
	| 'askUnknown'
	| 'askCycle'
	| 'answerValid'
	| 'remove'
	| 'destroy'

/** Names a modeled `TerminalManager` operation outcome. */
export type ManagerLifecycleOutcome =
	| 'added'
	| 'asked'
	| 'answered'
	| 'removed'
	| 'noOp'
	| 'unknown'
	| 'rejectedTarget'
	| 'rejectedDeadlock'
	| 'rejectedDestroyed'
	| 'destroyed'

function observeManagerState(
	manager: TerminalManagerInterface,
	destroyed: boolean,
): ManagerLifecycleState {
	if (destroyed) return 'destroyed'
	if (manager.pending().length > 0) return 'asking'
	if (manager.count > 0) return 'mounted'
	return 'idle'
}

function yieldAskedOutcome(): Promise<ManagerLifecycleOutcome> {
	return new Promise((resolve) => queueMicrotask(() => resolve('asked')))
}

function resolveUnexpectedAsk(): ManagerLifecycleOutcome {
	return 'asked'
}

function mapAskFailureOutcome(error: unknown): ManagerLifecycleOutcome {
	if (isTerminalError(error) && error.code === 'DEADLOCK') return 'rejectedDeadlock'
	if (isTerminalError(error) && error.code === 'TARGET') return 'rejectedTarget'
	throw error
}

/** Owns the arranged manager, executed operation, and observed outcome for one `TerminalManager` transition. */
export class ManagerScenarioContext {
	readonly #manager: TerminalManagerInterface
	#pendingId = ''
	#from: ManagerLifecycleState = 'idle'
	#event: ManagerLifecycleEvent = 'add'
	#outcome: ManagerLifecycleOutcome = 'added'
	#destroyed = false

	constructor(useFactory = false) {
		this.#manager = useFactory ? createTerminalManager() : new TerminalManager()
	}

	get outcome(): ManagerLifecycleOutcome {
		return this.#outcome
	}

	arrange(state: ManagerLifecycleState): void {
		this.#from = state
		if (state === 'idle') return
		if (state === 'mounted') {
			this.#manager.add('user')
			this.#manager.add('agent')
			return
		}
		if (state === 'asking') {
			this.#manager.add('user')
			this.#manager.add('agent')
			const ask = this.#manager.ask('user', 'agent', createRequiredTextForm())
			ask.catch(ignoreUnhandledRejection)
			this.#pendingId = this.#manager.pending('agent')[0]?.id ?? ''
			return
		}
		this.#manager.destroy()
		this.#destroyed = true
	}

	async act(event: ManagerLifecycleEvent): Promise<void> {
		this.#event = event
		if (event === 'add') {
			this.#add()
			return
		}
		if (event === 'askValid') {
			const caller = this.#from === 'asking' ? 'observer' : 'user'
			await this.#ask(caller, 'agent')
			return
		}
		if (event === 'askUnknown') {
			await this.#ask('user', 'missing')
			return
		}
		if (event === 'askCycle') {
			const target = this.#from === 'asking' ? 'user' : 'user'
			const caller = this.#from === 'asking' ? 'agent' : 'user'
			await this.#ask(caller, target)
			return
		}
		if (event === 'answerValid') {
			this.#answer()
			return
		}
		if (event === 'remove') {
			const removed = this.#manager.remove(['user', 'agent'])
			this.#outcome = removed ? 'removed' : 'noOp'
			return
		}
		this.#manager.destroy()
		this.#destroyed = true
		this.#outcome = 'destroyed'
	}

	assert(to: ManagerLifecycleState, matrix: Matrix): void {
		try {
			const expected = resolveMatrix(matrix, { from: this.#from, event: this.#event }, 'today')
			if (expected.to !== to || expected.outcome !== this.#outcome) {
				throw new Error(
					`Matrix mismatch for (${this.#from}, ${this.#event}): expected ${JSON.stringify(expected)}, got to=${to}, outcome=${this.#outcome}`,
				)
			}
			const observed = observeManagerState(this.#manager, this.#destroyed)
			if (observed !== to) {
				throw new Error(
					`State mismatch for (${this.#from}, ${this.#event}): expected ${to}, observed ${observed}`,
				)
			}
		} finally {
			this.#manager.destroy()
		}
	}

	#add(): void {
		try {
			this.#manager.add('worker')
			this.#outcome = 'added'
		} catch (error) {
			if (isTerminalError(error) && error.code === 'DESTROYED') {
				this.#outcome = 'rejectedDestroyed'
				return
			}
			throw error
		}
	}

	async #ask(from: string, to: string): Promise<void> {
		const ask = this.#manager.ask(from, to, createRequiredTextForm())
		this.#outcome = await Promise.race([
			ask.then(resolveUnexpectedAsk, mapAskFailureOutcome),
			yieldAskedOutcome(),
		])
	}

	#answer(): void {
		const result = this.#manager.answer('agent', this.#pendingId || 'missing-id', {
			answer: 'Ada',
		})
		if (result.success) {
			this.#outcome = 'answered'
			return
		}
		this.#outcome = result.error.reason === 'target' ? 'rejectedTarget' : 'unknown'
	}
}

/** Reads and parses the tracked `manager` Markdown decision matrix fixture. */
export function readManagerMatrix(): Matrix {
	return readMatrix(MATRIX_DIRECTORY, 'manager')
}

function narrowManagerState(value: string): ManagerLifecycleState {
	if (value === 'idle' || value === 'mounted' || value === 'asking' || value === 'destroyed') {
		return value
	}
	throw new Error(`Invalid manager state: ${value}`)
}

function narrowManagerEvent(value: string): ManagerLifecycleEvent {
	if (
		value === 'add' ||
		value === 'askValid' ||
		value === 'askUnknown' ||
		value === 'askCycle' ||
		value === 'answerValid' ||
		value === 'remove' ||
		value === 'destroy'
	) {
		return value
	}
	throw new Error(`Invalid manager event: ${value}`)
}

/** Builds typed `StateTransition` records for all 28 `TerminalManager` `(from × event)` cells. */
export function buildManagerTransitions(): ReadonlyArray<
	StateTransition<ManagerLifecycleState, ManagerLifecycleEvent>
> {
	const matrix = readManagerMatrix()
	return MANAGER_STATES.flatMap((fromValue) =>
		MANAGER_OPERATIONS.map((eventValue) => {
			const from = narrowManagerState(fromValue)
			const event = narrowManagerEvent(eventValue)
			const resolved = resolveMatrix(matrix, { from, event }, 'today')
			return {
				name: `${from} --(${event})--> ${String(resolved.to)}`,
				from,
				event,
				to: narrowManagerState(String(resolved.to)),
			}
		}),
	)
}

/** Builds executable `StateScenario` records covering all 28 `TerminalManager` transitions. */
export function buildManagerScenarios(): ReadonlyArray<
	StateScenario<ManagerLifecycleState, ManagerLifecycleEvent, ManagerScenarioContext>
> {
	const matrix = readManagerMatrix()
	return buildManagerTransitions().map((transition) => ({
		transition,
		arrange(context, state) {
			context.arrange(state)
		},
		async act(context, event) {
			await context.act(event)
		},
		assert(context, state) {
			context.assert(state, matrix)
		},
	}))
}

/** Creates a fresh `ManagerScenarioContext` alternating between `new TerminalManager()` and `createTerminalManager()`. */
export function createManagerScenarioContext(index = 0): ManagerScenarioContext {
	return new ManagerScenarioContext(index % 2 === 1)
}

/** Executes all 28 `TerminalManager` `(from × event)` transitions and returns distinct `MatrixCase` rows. */
export async function collectManagerCases(): Promise<readonly MatrixCase[]> {
	const matrix = readManagerMatrix()
	const cases: MatrixCase[] = []
	for (const [index, transition] of buildManagerTransitions().entries()) {
		const context = createManagerScenarioContext(index)
		context.arrange(transition.from)
		await context.act(transition.event)
		context.assert(transition.to, matrix)
		cases.push({
			label: transition.name,
			subject: { from: transition.from, event: transition.event },
			observed: { to: transition.to, outcome: context.outcome },
		})
	}
	return filterMatrixDistinct(cases)
}

/** Appends a raw Markdown rule line to the `manager` matrix text (optionally dropping row ids) and re-parses it. */
export function appendRawManagerMatrixRow(
	rawLine: string,
	dropIds: readonly string[] = [],
): Matrix {
	const lines = readFileSync(MANAGER_MATRIX_FILE, 'utf8')
		.trimEnd()
		.split(/\r?\n/u)
		.filter((line) => !dropIds.some((id) => line.startsWith(`| ${id} `)))
	return parseMatrix('manager', `${lines.join('\n')}\n${rawLine}\n`)
}

/** Declares the bounded TLA-ts concurrency models verified by `tests/tree.test.ts`. */
export const TLA_CASES: readonly TLACase[] = Object.freeze([
	{
		name: 'promptClientConnection',
		subjects: ['src/core/PromptClient.ts'],
		deadlock: false,
		invariants: [
			'reusableAfterCleanEnd',
			'atMostOneActiveStream',
			'noStaleDisconnectOfCurrentEpoch',
			'noConnectAfterDestroy',
		],
		states: 160,
		controls: [
			{
				target: 'reusableAfterCleanEnd',
				from: '\t\tstate.connected = false\n\t\tstate.connecting = false',
				to: '\t\tstate.connected = false',
			},
			{
				target: 'atMostOneActiveStream',
				from: '\tif (state.streamEpoch !== 0) return\n\tstate.streamEpoch',
				to: '\tstate.streamEpoch',
			},
			{
				target: 'noStaleDisconnectOfCurrentEpoch',
				from: '\tif (state.epoch !== 1) return\n\tstate.lastDisconnect',
				to: '\tstate.lastDisconnect',
			},
			{
				target: 'noConnectAfterDestroy',
				from: '\tif (state.destroyed || state.epoch === 0) return\n\tif (state.streamEpoch !== 0) return',
				to: '\tif (state.epoch === 0) return\n\tif (state.streamEpoch !== 0) return',
			},
		],
	},
	{
		name: 'promptClientRender',
		subjects: ['src/core/PromptClient.ts'],
		deadlock: false,
		invariants: [
			'singleActiveRender',
			'noPostAfterStop',
			'activeClearedOnDrainExit',
			'noErrorForStoppedActive',
		],
		states: 96,
		controls: [
			{
				target: 'singleActiveRender',
				from: '\tif (state.draining || state.destroyed || !state.queued) return',
				to: '\tif (state.destroyed || !state.queued) return',
			},
			{
				target: 'noPostAfterStop',
				from: '\tif (state.stopped) return\n\tstate.lastPost',
				to: '\tstate.lastPost',
			},
			{
				target: 'activeClearedOnDrainExit',
				from: '\tstate.active = false\n\tstate.activeCount = 0',
				to: '\tstate.activeCount = 0',
			},
			{
				target: 'noErrorForStoppedActive',
				from: '\tif (state.stopped) return\n\tstate.lastError',
				to: '\tstate.lastError',
			},
		],
	},
])
