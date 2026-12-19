import {
	appendMatrixConflict,
	buildMatrixSubjects,
	collectMatrixOwed,
	dropMatrixRow,
	executeScenarios,
	renderMatrixFindings,
	renderTLAFindings,
	replaceMatrixOutcome,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { listTLASpecs, readTLASpec, scanTLA, scanTLACitations } from '@orkestrel/test/server'
import * as tla from 'tla'
import { describe, expect, it } from 'vitest'
import {
	appendRawManagerMatrixRow,
	appendRawPromptMatrixRow,
	buildManagerScenarios,
	buildPromptScenarios,
	collectManagerCases,
	collectPromptCases,
	createManagerScenarioContext,
	createPromptScenarioContext,
	MANAGER_OPERATIONS,
	MANAGER_SPOKEN_RULES,
	MANAGER_STATES,
	PACKAGE_ROOT,
	PROMPT_OPERATIONS,
	PROMPT_SPOKEN_RULES,
	PROMPT_STATES,
	readManagerMatrix,
	readPromptMatrix,
	TLA_CASES,
	TLA_DIRECTORY,
} from './setupServer.js'

const PROMPT_MATRIX = readPromptMatrix()
const MANAGER_MATRIX = readManagerMatrix()

describe('prompt lifecycle transition matrix proofs', () => {
	it('passes structural validation and has zero conflicts across ruled and today', () => {
		const findings = scanMatrix(PROMPT_MATRIX)

		expect(PROMPT_MATRIX.findings).toEqual([])
		expect(PROMPT_MATRIX.rows).toHaveLength(16)
		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
		expect(collectMatrixOwed([PROMPT_MATRIX])).toEqual([])
	})

	it('proves state-event completeness, determinism, reachability, terminal immutability, and zero sinks', () => {
		const ruled = scanMatrixTransitions(PROMPT_MATRIX, {
			states: [...PROMPT_STATES],
			events: [...PROMPT_OPERATIONS],
			initial: ['empty'],
			terminal: ['destroyed'],
			time: 'ruled',
		})
		const today = scanMatrixTransitions(PROMPT_MATRIX, {
			states: [...PROMPT_STATES],
			events: [...PROMPT_OPERATIONS],
			initial: ['empty'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(renderMatrixFindings(ruled)).toBe('')
		expect(renderMatrixFindings(today)).toBe('')
		expect(ruled).toEqual([])
		expect(today).toEqual([])
	})

	it('covers every declared Prompt state and event in condition columns', () => {
		const missingStates = scanMatrixUnlisted(PROMPT_MATRIX, 'from', [...PROMPT_STATES])
		const missingEvents = scanMatrixUnlisted(PROMPT_MATRIX, 'event', [...PROMPT_OPERATIONS])

		expect(renderMatrixFindings(missingStates)).toBe('')
		expect(renderMatrixFindings(missingEvents)).toBe('')
		expect(missingStates).toEqual([])
		expect(missingEvents).toEqual([])
	})

	it('grounds every rationale sentence in matching condition checks', () => {
		const findings = scanMatrixSpoken(PROMPT_MATRIX, PROMPT_SPOKEN_RULES)

		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
	})

	it('reaches every rule row and verifies all 18 real Prompt transitions without silent outcomes', () => {
		const subjects = buildMatrixSubjects({ from: PROMPT_STATES, event: PROMPT_OPERATIONS })
		const cases = collectPromptCases()

		expect(cases).toHaveLength(18)
		expect(renderMatrixFindings(scanMatrixIdle(PROMPT_MATRIX, subjects, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(PROMPT_MATRIX, subjects, 'to', 'today'))).toBe('')
		expect(
			renderMatrixFindings(scanMatrixSilent(PROMPT_MATRIX, subjects, 'outcome', 'today')),
		).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(PROMPT_MATRIX, cases, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(PROMPT_MATRIX, cases, 'ruled'))).toBe('')
	})

	it('drives all 18 Prompt StateScenario transitions sequentially through executeScenarios', async () => {
		const scenarios = buildPromptScenarios()

		await executeScenarios(scenarios, () => createPromptScenarioContext())

		expect(scenarios).toHaveLength(18)
	})
})

describe('manager lifecycle transition matrix proofs', () => {
	it('passes structural validation and has zero conflicts across ruled and today', () => {
		const findings = scanMatrix(MANAGER_MATRIX)

		expect(MANAGER_MATRIX.findings).toEqual([])
		expect(MANAGER_MATRIX.rows).toHaveLength(24)
		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
		expect(collectMatrixOwed([MANAGER_MATRIX])).toEqual([])
	})

	it('proves state-event completeness, determinism, reachability, terminal immutability, and zero sinks', () => {
		const ruled = scanMatrixTransitions(MANAGER_MATRIX, {
			states: [...MANAGER_STATES],
			events: [...MANAGER_OPERATIONS],
			initial: ['idle'],
			terminal: ['destroyed'],
			time: 'ruled',
		})
		const today = scanMatrixTransitions(MANAGER_MATRIX, {
			states: [...MANAGER_STATES],
			events: [...MANAGER_OPERATIONS],
			initial: ['idle'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(renderMatrixFindings(ruled)).toBe('')
		expect(renderMatrixFindings(today)).toBe('')
		expect(ruled).toEqual([])
		expect(today).toEqual([])
	})

	it('covers every declared TerminalManager state and event in condition columns', () => {
		const missingStates = scanMatrixUnlisted(MANAGER_MATRIX, 'from', [...MANAGER_STATES])
		const missingEvents = scanMatrixUnlisted(MANAGER_MATRIX, 'event', [...MANAGER_OPERATIONS])

		expect(renderMatrixFindings(missingStates)).toBe('')
		expect(renderMatrixFindings(missingEvents)).toBe('')
		expect(missingStates).toEqual([])
		expect(missingEvents).toEqual([])
	})

	it('grounds every rationale sentence in matching condition checks', () => {
		const findings = scanMatrixSpoken(MANAGER_MATRIX, MANAGER_SPOKEN_RULES)

		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
	})

	it('reaches every rule row and verifies all 28 real TerminalManager transitions without silent outcomes', async () => {
		const subjects = buildMatrixSubjects({ from: MANAGER_STATES, event: MANAGER_OPERATIONS })
		const cases = await collectManagerCases()

		expect(cases).toHaveLength(28)
		expect(renderMatrixFindings(scanMatrixIdle(MANAGER_MATRIX, subjects, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(MANAGER_MATRIX, subjects, 'to', 'today'))).toBe('')
		expect(
			renderMatrixFindings(scanMatrixSilent(MANAGER_MATRIX, subjects, 'outcome', 'today')),
		).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(MANAGER_MATRIX, cases, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(MANAGER_MATRIX, cases, 'ruled'))).toBe('')
	})

	it('drives all 28 TerminalManager StateScenario transitions sequentially through executeScenarios', async () => {
		const scenarios = buildManagerScenarios()

		await executeScenarios(scenarios, () => createManagerScenarioContext())

		expect(scenarios).toHaveLength(28)
	})
})

describe('terminal matrix planted negative controls', () => {
	it('flags a missing state-event cell with scanMatrixTransitions', () => {
		const partial = dropMatrixRow(PROMPT_MATRIX, 'prompt-5')

		expect(
			scanMatrixTransitions(partial, {
				states: [...PROMPT_STATES],
				events: [...PROMPT_OPERATIONS],
				initial: ['empty'],
				terminal: ['destroyed'],
				time: 'today',
			}),
		).not.toEqual([])
	})

	it('flags overlapping conflicting transition rules with scanMatrix', () => {
		const conflicted = appendMatrixConflict(
			PROMPT_MATRIX,
			'prompt-5',
			'outcome',
			'rejected',
			'prompt-conflict',
		)

		expect(scanMatrix(conflicted)).not.toEqual([])
	})

	it('flags a non-terminal self-transition or escape out of destroyed with scanMatrixTransitions', () => {
		const broken = replaceMatrixOutcome(MANAGER_MATRIX, 'manager-24', 'to', 'idle')

		expect(
			scanMatrixTransitions(broken, {
				states: [...MANAGER_STATES],
				events: [...MANAGER_OPERATIONS],
				initial: ['idle'],
				terminal: ['destroyed'],
				time: 'today',
			}),
		).not.toEqual([])
	})

	it('flags ungrounded state prose with scanMatrixSpoken', () => {
		const ungrounded = appendRawPromptMatrixRow(
			'| prompt-bad | | stopOne | empty | noOp | While parked, stopOne ignores state. | holds | |',
			['prompt-13', 'prompt-14', 'prompt-15'],
		)

		expect(scanMatrixSpoken(ungrounded, PROMPT_SPOKEN_RULES)).not.toEqual([])
	})

	it('flags an unreachable rule row with scanMatrixIdle', () => {
		const unused = appendRawManagerMatrixRow(
			'| manager-unused | mounted | ghost | idle | noOp | While mounted, ghost never executes. | holds | |',
		)
		const subjects = buildMatrixSubjects({ from: MANAGER_STATES, event: MANAGER_OPERATIONS })

		expect(scanMatrixIdle(unused, subjects, 'today')).not.toEqual([])
	})

	it('flags a code mismatch against expected matrix outcome with scanMatrixCases', () => {
		const mutated = replaceMatrixOutcome(PROMPT_MATRIX, 'prompt-5', 'outcome', 'rejected')
		const cases = collectPromptCases()

		expect(scanMatrixCases(mutated, cases, 'today')).not.toEqual([])
	})

	it('flags an unlisted matrix operation with scanMatrixUnlisted', () => {
		const findings = scanMatrixUnlisted(PROMPT_MATRIX, 'event', [...PROMPT_OPERATIONS, 'hibernate'])

		expect(findings).not.toEqual([])
	})
})

describe('TLA-ts concurrency models', () => {
	it('lists every tracked TLA-ts specification 1:1 with TLA_CASES', () => {
		const names = TLA_CASES.map((entry) => entry.name)
		expect(listTLASpecs(TLA_DIRECTORY)).toStrictEqual(
			names.toSorted((left, right) => left.localeCompare(right, 'en')),
		)
	})

	it.for(TLA_CASES)(
		'verifies $name TLA-ts model and negative controls',
		{ timeout: 60_000 },
		async (entry) => {
			const source = readTLASpec(TLA_DIRECTORY, entry.name)
			expect(renderTLAFindings(scanTLACitations(PACKAGE_ROOT, entry, source))).toBe('')
			const result = await scanTLA(tla, entry, source)
			expect(renderTLAFindings(result.findings)).toBe('')
			expect(result.distinct).toBeGreaterThan(0)
		},
	)
})
