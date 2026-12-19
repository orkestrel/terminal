// Traces: src/core/PromptClient.ts:110-194
// Traces: src/core/PromptClient.ts:330-355
interface PromptClientConnectionState {
	destroyed: boolean
	connecting: boolean
	connected: boolean
	epoch: 0 | 1 | 2
	streamEpoch: 0 | 1 | 2
	firstFetchPending: boolean
	endedClean: boolean
	activeStreams: 0 | 1 | 2
	lastManualReconnect: 'none' | 'allowed' | 'blocked'
	lastDisconnect: 'none' | 'owned' | 'stale'
}

const state: PromptClientConnectionState = {
	destroyed: false,
	connecting: false,
	connected: false,
	epoch: 0,
	streamEpoch: 0,
	firstFetchPending: false,
	endedClean: false,
	activeStreams: 0,
	lastManualReconnect: 'none',
	lastDisconnect: 'none',
}

export function connect(): void {
	if (state.destroyed || state.connecting) return
	state.endedClean = false
	state.connecting = true
	state.epoch = state.epoch === 0 ? 1 : 2
	if (state.epoch === 1) state.firstFetchPending = true
}

export function openStream(): void {
	if (state.destroyed || state.epoch === 0) return
	if (state.streamEpoch !== 0) return
	state.streamEpoch = state.epoch
	state.activeStreams = state.activeStreams === 0 ? 1 : 2
	state.connected = true
}

export function endClean(): void {
	if (state.streamEpoch === 0) return
	if (state.streamEpoch === state.epoch) {
		state.connected = false
		state.connecting = false
		state.endedClean = true
	}
	state.activeStreams = state.activeStreams === 2 ? 1 : 0
	state.streamEpoch = 0
}

export function retryAfterEnd(): void {
	if (state.destroyed || !state.endedClean) return
	if (state.connecting) {
		state.lastManualReconnect = 'blocked'
		return
	}
	state.endedClean = false
	state.lastManualReconnect = 'allowed'
	state.connecting = true
	state.epoch = state.epoch === 0 ? 1 : 2
}

export function staleFetchAbort(): void {
	if (!state.firstFetchPending) return
	state.firstFetchPending = false
	if (state.epoch !== 1) return
	state.lastDisconnect = state.epoch !== 1 ? 'stale' : 'owned'
}

export function disconnect(): void {
	state.epoch = state.epoch === 0 ? 1 : 2
	state.connecting = false
	state.connected = false
	state.endedClean = false
	state.activeStreams = 0
	state.streamEpoch = 0
}

export function destroy(): void {
	if (state.destroyed) return
	state.destroyed = true
	state.connecting = false
	state.connected = false
	state.endedClean = false
	state.activeStreams = 0
	state.streamEpoch = 0
}

export function reusableAfterCleanEnd(): boolean {
	return state.lastManualReconnect !== 'blocked'
}

export function atMostOneActiveStream(): boolean {
	return state.activeStreams === 0 || state.activeStreams === 1
}

export function noStaleDisconnectOfCurrentEpoch(): boolean {
	return state.lastDisconnect !== 'stale'
}

export function noConnectAfterDestroy(): boolean {
	return !state.destroyed || !state.connected
}
