// Traces: src/core/PromptClient.ts:197-328
interface PromptClientRenderState {
	draining: boolean
	queued: boolean
	active: boolean
	activeCount: 0 | 1 | 2
	stopped: boolean
	destroyed: boolean
	lastPost: 'none' | 'live' | 'afterStop'
	lastError: 'none' | 'live' | 'stopped'
}

const state: PromptClientRenderState = {
	draining: false,
	queued: false,
	active: false,
	activeCount: 0,
	stopped: false,
	destroyed: false,
	lastPost: 'none',
	lastError: 'none',
}

export function enqueue(): void {
	if (state.destroyed || state.queued) return
	state.queued = true
}

export function startDrain(): void {
	if (state.draining || state.destroyed || !state.queued) return
	state.draining = true
	state.queued = false
	state.active = true
	state.activeCount = state.activeCount === 0 ? 1 : 2
	state.stopped = false
}

export function expireActive(): void {
	if (!state.active) return
	state.stopped = true
}

export function submitAnswer(): void {
	if (!state.active) return
	if (state.stopped) return
	state.lastPost = state.stopped ? 'afterStop' : 'live'
}

export function renderThrow(): void {
	if (!state.active) return
	if (state.stopped) return
	state.lastError = state.stopped ? 'stopped' : 'live'
}

export function finishDrain(): void {
	if (!state.draining) return
	state.active = false
	state.activeCount = 0
	state.stopped = false
	state.draining = false
}

export function destroy(): void {
	if (state.destroyed) return
	state.destroyed = true
	state.queued = false
	if (state.active) state.stopped = true
}

export function singleActiveRender(): boolean {
	return state.activeCount === 0 || state.activeCount === 1
}

export function noPostAfterStop(): boolean {
	return state.lastPost !== 'afterStop'
}

export function activeClearedOnDrainExit(): boolean {
	return state.draining || !state.active
}

export function noErrorForStoppedActive(): boolean {
	return state.lastError !== 'stopped'
}
