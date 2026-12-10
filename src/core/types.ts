import type { JSONRecord, Result } from '@orkestrel/contract'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type { FieldChoice, FieldError, FormInterface, FormValues } from '@orkestrel/form'
import type { Style, StylerInterface } from '@orkestrel/console'

// The PURE, UNIVERSAL terminal core. `@orkestrel/form` owns every form concept — the schema, the
// controls, the rules, the values, and the settle-once `answer` promise — and this package
// declares none of them a second time. What terminal owns is everything form has no opinion about:
// a key decoder, a presentation theme, the headless broker that PARKS a live form until somebody
// elsewhere answers it, the SSE bridge that carries one parked form to a machine with a keyboard,
// and the manager that routes parked forms between named endpoints. The server `Terminal` driver
// is the only impure part — it owns raw mode, stdin, and rendering, and it drives a form to
// settlement through {@link TerminalInterface}.

// === Key decoding

/**
 * Represents one decoded keypress — the TTY-agnostic representation of a single key, the output of
 * {@link import('./helpers.js').parseKey}. A driver reads `name` and the modifier flags to decide
 * its transition; `sequence` is preserved so a printable character round-trips and an unknown
 * escape is never lost.
 *
 * @remarks
 * - `name` — the canonical key name: a control or navigation key (`return`, `backspace`, `tab`,
 *   `escape`, `up` / `down` / `left` / `right`, `space`, `home`, `end`, `delete`), a named ctrl
 *   combo (`c` with `ctrl` true for ctrl-c, likewise `d` / `u` / `a` / `e`), or the printable
 *   character itself (`'a'`, `'7'`, `'?'`). An unrecognized sequence carries NO `name` — absence,
 *   never an empty string — and the decoder stays total and never throws.
 * - `sequence` — the exact input bytes as a string (a `Uint8Array` is decoded UTF-8). The driver
 *   writes this verbatim for a printable key.
 * - `ctrl` / `meta` / `shift` — the modifier flags. `ctrl` is true for a C0 control byte, `meta`
 *   for an ESC-prefixed (Alt) sequence, `shift` for an uppercase-letter printable.
 */
export interface KeyEvent {
	readonly name?: string
	readonly sequence: string
	readonly ctrl: boolean
	readonly meta: boolean
	readonly shift: boolean
}

// === Presentation

/**
 * Names one glyph slot a rendered field draws — the icon axis of a {@link PromptTheme}. A named value
 * set, not a toggle, so it stays a union.
 *
 * @remarks
 * - `question` — the leading mark on a field's label line.
 * - `pointer` — the cursor before the input or the focused choice row.
 * - `dot` / `selected` — an unfocused / focused row marker in a choice list.
 * - `checked` / `unchecked` — a checked / unchecked box in a multi-choice list.
 * - `success` / `error` — the mark on a settled field's line / on its failure line.
 */
export type PromptIcon =
	| 'question'
	| 'pointer'
	| 'dot'
	| 'selected'
	| 'checked'
	| 'unchecked'
	| 'success'
	| 'error'

/**
 * Names one styling slot a rendered field paints through — the semantic axis of a
 * {@link PromptTheme}. A role says what a fragment means; the theme decides what that meaning looks
 * like, so a consumer re-maps styled output by naming roles rather than reimplementing a renderer.
 *
 * @remarks
 * - `question` — the leading mark on an active field's line.
 * - `pointer` — the cursor before the input or the focused choice row.
 * - `message` — the field's own label text.
 * - `content` — the field's primary content: the typed value, the mask run, an unfocused choice
 *   label, or a committed editor line. Its default is the EMPTY style, so unthemed content renders
 *   as bare text.
 * - `success` / `error` — a settled field's mark / a failure mark and its message.
 * - `selected` — a chosen value: the checked box, the focused choice marker, the confirm default
 *   letter.
 * - `focus` — the label of the row the cursor is on.
 * - `hint` — dim supplementary text: a default value, a key hint, a selection count, a committed
 *   answer.
 * - `muted` — a dim off-state mark: an unfocused choice marker, an unchecked box, a fallback index.
 * - `description` — a choice's one-line help text.
 */
export type PromptRole =
	| 'question'
	| 'pointer'
	| 'message'
	| 'content'
	| 'success'
	| 'error'
	| 'selected'
	| 'focus'
	| 'hint'
	| 'muted'
	| 'description'

/**
 * Represents a resolved presentation — the glyph for every {@link PromptIcon} and the console
 * {@link Style} for every {@link PromptRole}. Plain JSON data with no functions, so it crosses the
 * wire with the form it decorates. Built by {@link import('./helpers.js').createPromptTheme}.
 *
 * @remarks
 * A role's value is the console module's own {@link Style} — the one style model the whole console
 * and terminal system shares — so a renderer paints a role through
 * {@link import('@orkestrel/console').StylerInterface} and this package holds no second style
 * vocabulary. A `Style` carries a foreground, a background, and an attribute list, so a role can
 * express a background color, which a styler's accessor chain cannot name.
 */
export interface PromptTheme {
	readonly icons: Readonly<Record<PromptIcon, string>>
	readonly roles: Readonly<Record<PromptRole, Style>>
}

/**
 * Represents the partial {@link PromptTheme} an option bag carries — every icon and every role is
 * optional, and {@link import('./helpers.js').createPromptTheme} merges what is supplied over
 * {@link import('./constants.js').DEFAULT_PROMPT_THEME} leaf by leaf. Supplying one icon or one
 * role leaves every other slot at its default.
 */
export interface PromptThemeOptions {
	readonly icons?: Readonly<Partial<Record<PromptIcon, string>>>
	readonly roles?: Readonly<Partial<Record<PromptRole, Style>>>
}

// === Reducer state

/**
 * Represents the immutable state a text field's reducer carries — built by
 * {@link import('./helpers.js').createInputState}, rendered by
 * {@link import('./helpers.js').renderInputView}, and advanced by
 * {@link import('./helpers.js').reduceInput}.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `default` — the declared default a bare return submits.
 * - `styler` — the console styler every role is painted through.
 * - `theme` — the resolved {@link PromptTheme}.
 * - `value` — the characters typed so far.
 */
export interface InputState {
	readonly message: string
	readonly default: string
	readonly styler: StylerInterface
	readonly theme: PromptTheme
	readonly value: string
}

/**
 * Represents the immutable state a password field's reducer carries — the text state with the mask glyph in
 * place of a default, because a secret is never seeded from the schema.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `mask` — the glyph each typed character renders as.
 * - `styler` / `theme` — the console styler and the resolved {@link PromptTheme}.
 * - `value` — the characters typed so far, rendered only as the mask repeated.
 */
export interface PasswordState {
	readonly message: string
	readonly mask: string
	readonly styler: StylerInterface
	readonly theme: PromptTheme
	readonly value: string
}

/**
 * Represents the immutable state a confirm field's reducer carries. It holds no typed value, because the
 * answer is the key itself.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `default` — the answer a bare return submits, and the letter the view capitalizes.
 * - `styler` / `theme` — the console styler and the resolved {@link PromptTheme}.
 */
export interface ConfirmState {
	readonly message: string
	readonly default: boolean
	readonly styler: StylerInterface
	readonly theme: PromptTheme
}

/**
 * Represents the immutable state a select field's reducer carries — the choices the list offers and
 * the index the cursor sits on.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `choices` — the choices the list offers, in declared order.
 * - `styler` / `theme` — the console styler and the resolved {@link PromptTheme}.
 * - `focused` — the index the cursor sits on, pre-placed on the declared default.
 */
export interface SelectState {
	readonly message: string
	readonly choices: readonly FieldChoice[]
	readonly styler: StylerInterface
	readonly theme: PromptTheme
	readonly focused: number
}

/**
 * Represents the immutable state a checkbox field's reducer carries — the select state plus the ticked set.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `choices` — the choices the list offers, in declared order.
 * - `styler` / `theme` — the console styler and the resolved {@link PromptTheme}.
 * - `focused` — the index the cursor sits on.
 * - `checked` — the ticked indices, in the order they were ticked; the reducer sorts them into
 *   choice order when it submits.
 */
export interface CheckboxState {
	readonly message: string
	readonly choices: readonly FieldChoice[]
	readonly styler: StylerInterface
	readonly theme: PromptTheme
	readonly focused: number
	readonly checked: readonly number[]
}

/**
 * Represents the immutable state an editor field's reducer carries — the committed lines and the line still
 * being typed, kept apart so a return commits one without ending the field.
 *
 * @remarks
 * - `message` — the sanitized label the header renders.
 * - `default` — the text an empty finish falls back to.
 * - `styler` / `theme` — the console styler and the resolved {@link PromptTheme}.
 * - `lines` — the lines already committed with a return.
 * - `current` — the line in progress.
 */
export interface EditorState {
	readonly message: string
	readonly default: string
	readonly styler: StylerInterface
	readonly theme: PromptTheme
	readonly lines: readonly string[]
	readonly current: string
}

// === Reducer output

/**
 * Names where one field's reducer stands after a key. `active`: keep asking, because the key was
 * consumed or the answer was refused. `submit`: the field resolved with its `value`. `cancel`: the
 * user aborted with ctrl-c. Names its axis, never `kind`.
 */
export type PromptStatus = 'active' | 'submit' | 'cancel'

/**
 * Represents the result of one reducer step — the next `state`, the rendered `view`, the `status`,
 * and, on `submit` alone, the candidate `value`. The whole contract between a pure reducer and the
 * impure driver: the driver applies the next `state`, writes the `view`, and reads `value` on
 * `submit`.
 *
 * @typeParam T - The value this field resolves to, as its control admits it.
 * @typeParam S - The reducer's concrete state shape, carried directly so `state` stays precisely
 *   typed with no union narrowing and no assertion.
 *
 * @remarks
 * - `state` — the next immutable state; feed it to the next reduce call. On `submit` or `cancel` it
 *   is the final state.
 * - `view` — the styled string to render, possibly multi-line. On a refused `submit` it carries
 *   the failure; the driver re-renders it each step.
 * - `value` — present only on a `submit` step.
 */
export interface PromptStep<T, S> {
	readonly state: S
	readonly view: string
	readonly status: PromptStatus
	readonly value?: T
}

// === Failure codes

/**
 * Names the machine-readable condition carried by a {@link import('./errors.js').TerminalError} — the
 * axis a `catch` branches on. Names its axis (the failure condition), never `kind`.
 *
 * @remarks
 * Every code here is terminal's own. A refusal that belongs to the form — a malformed schema, a
 * value a control cannot hold, a write to a settled form — arrives as the dependency's own
 * `FormError` and is never re-coded.
 *
 * - `EXPIRE` — `park` was called on an already-`destroy`ed broker: the given form is destroyed and
 *   the call throws before minting an id. A parked form that times out is abandoned instead, not
 *   coded `EXPIRE` — the broker destroys it and the caller's `answer` promise rejects on the
 *   form's own lifecycle with the Form package's `ABANDONED` error.
 * - `CANCEL` — the user aborted at the server `Terminal` driver with ctrl-c.
 * - `DRIVER` — the driver could not read the terminal it was given.
 * - `DEADLOCK` — an endpoint was asked to answer its own question.
 * - `TARGET` — the named endpoint cannot be reached.
 * - `LIMIT` — the broker's optional `cap` on concurrently parked forms was already reached. The
 *   new call is refused WITHOUT parking: no id, no `pending` event, no timer.
 * - `DESTROYED` — a call reached an already-destroyed {@link TerminalManagerInterface}.
 */
export type TerminalErrorCode =
	| 'EXPIRE'
	| 'CANCEL'
	| 'DRIVER'
	| 'DEADLOCK'
	| 'TARGET'
	| 'LIMIT'
	| 'DESTROYED'

// === The interactive driver

/**
 * Declares the contract for asking a form of a human at a keyboard — `ask` and nothing beside it,
 * because a form is one question however many fields it holds. The server `Terminal` implements it
 * against a real TTY; a {@link PromptClientInterface} holds one to answer forms parked elsewhere.
 *
 * @remarks
 * `ask` drives the form the caller passes: it walks the schema's fields in order, binds each
 * keystroke through the form's own `fill`, submits, and returns the settled values. The returned
 * promise is the form's `answer`, so a caller holding the form can await either one. Ctrl-c at an
 * interactive driver is the one exception: it rejects this promise with a `TerminalError` coded
 * `CANCEL` and leaves the form `editing`, so the form's own `answer` stays pending for its owner.
 *
 * A driver never owns the form's lifetime. To interrupt an active walk, destroy the form: it
 * abandons, `answer` rejects, and the driver stops rendering on the form's `abandon` event. That
 * is the only cancellation channel, which is why this contract needs no second method.
 */
export interface TerminalInterface {
	/**
	 * Walks the given form to settlement and resolves its values. The Contract section names the
	 * ctrl-c exception.
	 */
	ask(form: FormInterface): Promise<FormValues>
}

// === The headless broker

/**
 * Names the lifecycle status of a parked {@link PendingForm} — where the ticket stands, which is
 * not where the form stands. A ticket is `pending` until somebody answers it; the form it carries
 * has its own status, and each is a separate fact about a separate entity.
 *
 * @remarks
 * - `pending` — parked, awaiting {@link PromptInterface.answer}.
 * - `answered` — answered and accepted, so the parked form settled.
 * - `expired` — timed out, released by `stop`, or torn down by `destroy`, before an answer.
 */
export type PendingFormStatus = 'pending' | 'answered' | 'expired'

/**
 * Represents one form parked by the broker — an id-keyed, wire-safe record of a live form awaiting
 * a remote answer. The value a `pending` listener receives and the broker serializes over SSE to a
 * {@link PromptClientInterface}.
 *
 * @remarks
 * - `id` — the unique id, minted with `crypto.randomUUID()`; the key for
 *   {@link PromptInterface.answer}.
 * - `schema` — the parked form's schema projected to JSON by the dependency's own `serializeForm`.
 *   Every `custom` validator is dropped on the way out, so an authoritative rule the wire cannot
 *   carry stays server-side and is enforced when the answer comes back.
 * - `status` — the ticket's {@link PendingFormStatus}.
 * - `time` — the creation timestamp, ms since epoch.
 * - `from` / `to` — the attribution edge a {@link TerminalManagerInterface} stamps on a parked
 *   form: which endpoint asked, which endpoint must answer. Both absent for a bare broker used
 *   directly.
 */
export interface PendingForm {
	readonly id: string
	readonly schema: JSONRecord
	readonly status: PendingFormStatus
	readonly time: number
	readonly from?: string
	readonly to?: string
}

/**
 * Represents one injected timer — arms a deadline `callback` to fire after `ms`, returning a
 * {@link TimerCancelFunction} that cancels it. The broker's timeout seam: the default wraps the host
 * `setTimeout` and `clearTimeout`; a test injects a deterministic timer that captures the callback
 * and fires it on demand, with no real time and no global patching.
 */
export type TimerHandler = (callback: () => void, ms: number) => TimerCancelFunction

/** Cancels a pending {@link TimerHandler} deadline — idempotent, safe to call after the timer fired. */
export type TimerCancelFunction = () => void

/**
 * Represents one parked form's runtime state inside the broker — the live form, the wire-safe record the
 * broker exposes, and the cancel for its expiry timer.
 *
 * @remarks
 * `form` is the authoritative form the caller parked, not a copy: an answer fills and submits this
 * one, so a `custom` rule that never crossed the wire still decides. Expiry destroys it, which
 * abandons it and settles the caller's promise through the form's own lifecycle. `pending` is the
 * wire record, whose `status` tracks the ticket.
 */
export interface ParkedForm {
	readonly form: FormInterface
	/** Lists every parked record (`pending()`), or looks one up by id (`pending(id)`). */
	readonly pending: PendingForm
	readonly cancel: TimerCancelFunction
}

/**
 * Declares the broker's event map — lean, errors `unknown`, no listener-error event.
 *
 * @remarks
 * - `pending` — a form was parked; a transport forwards the wire record to remote clients.
 * - `answer` — a parked form was answered and accepted, carrying its id and the settled values.
 * - `expire` — a parked form timed out or was released unanswered, carrying its id.
 */
export type PromptEventMap = {
	readonly pending: readonly [form: PendingForm]
	/**
	 * Reports an accepted answer, carrying the parked form id and settled values.
	 */
	readonly answer: readonly [id: string, values: FormValues]
	readonly expire: readonly [id: string]
}

/**
 * Configures {@link import('./factories.js').createPrompt} and every {@link PromptInterface}
 * broker, including one a {@link TerminalManagerInterface} mounts per endpoint.
 *
 * @remarks
 * - `on` — initial {@link PromptEventMap} listeners.
 * - `error` — the emitter's listener-error handler.
 * - `timeout` — ms a parked form waits before it expires and is abandoned (default
 *   {@link import('./constants.js').DEFAULT_PROMPT_TIMEOUT_MS}).
 * - `timer` — the injected {@link TimerHandler}, default the host `setTimeout`; supply a
 *   deterministic timer to drive expiry in tests without real time.
 * - `cap` — the maximum number of forms this broker holds parked at once, default unbounded. After
 *   `count` reaches `cap`, a park call is refused with a
 *   {@link import('./errors.js').TerminalError} coded `LIMIT`, without parking, minting an id,
 *   emitting `pending`, or arming a timer. The runaway-asker memory ceiling.
 */
export interface PromptOptions {
	readonly on?: EmitterHooks<PromptEventMap>
	readonly error?: EmitterErrorHandler
	readonly timeout?: number
	readonly timer?: TimerHandler
	readonly cap?: number
}

/**
 * Represents the parking envelope — everything the broker needs about a park that the form itself does not
 * say.
 *
 * @remarks
 * `from` and `to` are the attribution edge, set only by a {@link TerminalManagerInterface}: which
 * endpoint asked, which endpoint must answer. A direct broker caller passes no request at all.
 */
export interface ParkRequest {
	readonly from?: string
	readonly to?: string
}

/**
 * Explains why {@link PromptInterface.answer} refused — `unknown` for an id no form is parked
 * under, `rejected` for values the authoritative form itself refused, carrying the `FieldError`
 * list it reported. Names its axis with `reason`.
 *
 * @remarks
 * - `unknown` — no form is parked under that id, or the one that was has already settled.
 * - `rejected` — the authoritative form refused the values, and `errors` is exactly what it
 *   reported. A client seeds its local form with the values it sent, applies each failure through
 *   the form's `invalidate`, and asks again; the parked form stays parked until it accepts or
 *   expires. This is the retry loop that makes a server-side `custom` rule enforceable, because
 *   that rule never crossed the wire and the client could not have checked it.
 */
export type AnswerError =
	| { readonly reason: 'unknown' }
	| { readonly reason: 'rejected'; readonly errors: readonly FieldError[] }

/**
 * Declares the headless form broker — parks a live form until somebody elsewhere answers it. The
 * headless arm of the local-TTY, headless, and remote trio: there is no terminal here, so a
 * transport forwards each `pending` record to whoever can answer, and {@link answer} drives the
 * parked form to settlement.
 *
 * @remarks
 * - **The form is the unit.** {@link park} takes a live form, mints an id, emits `pending`, and
 *   returns the id. It wraps no promise, because the caller already holds one: the form's own
 *   `answer`.
 * - **The parked form is authoritative.** {@link answer} fills and submits that form, so every rule
 *   it carries decides, including a `custom` validator the wire dropped. A refusal returns the
 *   form's own errors and leaves the form parked.
 * - **Timeout abandons.** An unanswered form is destroyed after `timeout` ms; `expire` fires and
 *   the caller's promise rejects on the form's own lifecycle. The timer is injectable.
 * - **Accessors.** `pending()` lists the parked records; `pending(id)` looks one up.
 * - **Batch stop.** The array overload is declared first: `stop(ids)` releases each listed parked
 *   form and reports whether all ids were parked; `stop(id)` releases one; `stop()` releases every
 *   parked form without destroying the broker. Release uses the existing expiry semantics.
 *
 * @example
 * ```ts
 * const prompt = createPrompt()
 * const first = prompt.park(createForm({ fields: [{ control: 'text', name: 'first' }] }))
 * const second = prompt.park(createForm({ fields: [{ control: 'text', name: 'second' }] }))
 * prompt.stop(first) // true
 * prompt.stop([second, 'missing']) // false; `second` was still released
 * prompt.stop() // release every remaining form; the broker stays usable
 * ```
 */
export interface PromptInterface {
	/** Holds the typed emitter every broker event is published on. */
	readonly emitter: EmitterInterface<PromptEventMap>
	/** Reports how many forms this broker holds parked. */
	readonly count: number
	/**
	 * Parks a live form, mints its id, emits `pending`, and arms the expiry deadline. Returns the id;
	 * the caller already holds the promise.
	 */
	park(form: FormInterface, request?: ParkRequest): string
	/** Lists every parked record (`pending()`), or looks one up by id (`pending(id)`). */
	pending(): readonly PendingForm[]
	pending(id: string): PendingForm | undefined
	/**
	 * Fills and submits the authoritative parked form. Accepted, it settles and the record is
	 * dropped; refused, the form stays parked.
	 */
	answer(id: string, values: FormValues): Result<FormValues, AnswerError>
	/**
	 * Releases a batch (`stop(ids)`, the array overload declared first), one id, or every parked
	 * form. The broker stays usable.
	 */
	stop(ids: readonly string[]): boolean
	stop(id: string): boolean
	stop(): void
	/**
	 * Tears the broker down — abandons every parked form, cancels every deadline, then destroys the
	 * emitter. Idempotent.
	 */
	destroy(): void
}

// === The SSE bridge

/**
 * Represents a minimal `fetch` — the subset of the global `fetch` a {@link PromptClientInterface} uses: open
 * the SSE stream, POST an answer. Injected so a test drives the client with a scripted `Response`
 * instead of a real network.
 */
export type FetchHandler = (input: string, init?: FetchInit) => Promise<Response>

/**
 * Represents the request init a {@link PromptClientInterface} passes to its {@link FetchHandler} — the
 * `RequestInit` fields it actually sets.
 */
export interface FetchInit {
	readonly method?: string
	readonly headers?: Readonly<Record<string, string>>
	readonly body?: string
	readonly signal?: AbortSignal
}

/**
 * Declares the client's event map — lean, errors `unknown`, no listener-error event.
 *
 * @remarks
 * - `connect` — the SSE stream opened.
 * - `disconnect` — the SSE stream closed, by the server or by
 *   {@link PromptClientInterface.disconnect}.
 * - `expire` — the remote broker signalled that a parked form expired, carrying its id. The client
 *   destroys the local form rendering it, or drops it from the queue if it has not started.
 * - `error` — a connection, render, or POST fault.
 */
export type PromptClientEventMap = {
	readonly connect: readonly []
	readonly disconnect: readonly []
	readonly expire: readonly [id: string]
	readonly error: readonly [error: unknown]
}

/**
 * Configures {@link import('./factories.js').createPromptClient} and the
 * {@link PromptClientInterface}.
 *
 * @remarks
 * - `url` — the remote broker's SSE endpoint. A GET opens the stream; answers POST back to it.
 * - `terminal` — the local {@link TerminalInterface} each remote form is driven through, so a human
 *   at this machine answers a form parked elsewhere.
 * - `token` — an optional auth token, sent as the {@link import('./constants.js').HEADER_TOKEN}
 *   header on every request.
 * - `reconnect` — whether to reconnect after the stream drops, default true.
 * - `delay` — ms to wait before each reconnect attempt (default
 *   {@link import('./constants.js').DEFAULT_RECONNECT_DELAY_MS}).
 * - `on` — initial {@link PromptClientEventMap} listeners.
 * - `error` — the emitter's listener-error handler.
 * - `fetch` — the injected {@link FetchHandler}, default the global `fetch`.
 * - `timer` — the injected {@link TimerHandler} for the reconnect backoff, default the host
 *   `setTimeout`.
 */
export interface PromptClientOptions {
	readonly url: string
	readonly terminal: TerminalInterface
	readonly token?: string
	readonly reconnect?: boolean
	readonly delay?: number
	readonly on?: EmitterHooks<PromptClientEventMap>
	readonly error?: EmitterErrorHandler
	readonly fetch?: FetchHandler
	readonly timer?: TimerHandler
}

/**
 * Declares the SSE form bridge — the client-side counterpart to {@link PromptInterface}. It
 * receives serialized {@link PendingForm} records from a remote broker, rebuilds each schema
 * locally, drives it through a {@link TerminalInterface}, and POSTs the answer back, so a human at
 * this machine answers forms a broker parked elsewhere.
 *
 * @remarks
 * - **Connect.** {@link connect} opens the SSE stream through the injected `fetch` and resolves
 *   when the stream ends. It reconnects on the `delay` backoff unless `reconnect` is false or the
 *   client was destroyed.
 * - **Ingest, then render.** Ingestion never waits on a render. Each decoded record is narrowed,
 *   its schema parsed and sanitized, and queued; one form is driven at a time while the stream
 *   keeps reading, so an unanswered form never starves the connection.
 * - **Never trust the wire.** Every rendered string is sanitized, and a `pattern` that arrived over
 *   the wire is never executed locally. The authoritative form decides.
 * - **Refusal retries.** A rejected answer comes back with the parked form's own errors; the client
 *   applies them to the local form and asks again until the answer is accepted or the form expires.
 * - **`connected`** reflects whether the stream is open.
 */
export interface PromptClientInterface {
	/** Holds the typed emitter every client event is published on. */
	readonly emitter: EmitterInterface<PromptClientEventMap>
	/** Holds the remote broker's SSE endpoint this client reads from and answers to. */
	readonly url: string
	/** Reports whether the SSE stream is open. */
	readonly connected: boolean
	/**
	 * Opens the stream and pumps it, queueing each received form for the local terminal; reconnects
	 * on the `delay` backoff.
	 */
	connect(): Promise<void>
	/**
	 * Stops the current connection and the reconnect loop. An active local render continues, and a
	 * later `connect()` can restart the stream.
	 */
	disconnect(): void
	/**
	 * Tears the client down permanently — disconnects, drops the queue, abandons the active local
	 * form, and destroys the emitter.
	 */
	destroy(): void
}

// === The retry ledger

/**
 * Declares the ledger a {@link PromptClientInterface} keeps for one remote prompt — the answer the
 * human last submitted and the refusal the authoritative broker returned for it, carried between
 * attempts so each retry seeds a fresh local form from what the human already typed.
 *
 * @remarks
 * - `values` — the last submitted answer; `undefined` until the first {@link replace}.
 * - `errors` — the refusal for that answer, in the order the broker reported it; empty until the
 *   first {@link replace}.
 * - Both members change together, in one {@link replace}, so a reader never sees an answer paired
 *   with the refusal of an earlier one.
 */
export interface PromptAnswersInterface {
	/** Holds the last submitted answer, or `undefined` before the first {@link replace}. */
	readonly values: FormValues | undefined
	/** Holds the refusal for that answer — empty before the first {@link replace}. */
	readonly errors: readonly FieldError[]
	/**
	 * Replaces the held answer and its refusal as one step. Never throws; the next read of `values`
	 * and `errors` returns exactly the arguments.
	 */
	replace(values: FormValues, errors: readonly FieldError[]): void
}

// === The terminal manager

/**
 * Declares the manager's event map — the name-attributed re-emission of every mounted broker's
 * events, so a caller subscribes once for every endpoint instead of once per broker.
 *
 * @remarks
 * - `pending` — an endpoint parked a form; the record itself carries `from` and `to`.
 * - `answer` — an endpoint's parked form was answered; `to` names the endpoint.
 * - `expire` — an endpoint's parked form expired; `to` names the endpoint.
 */
export type TerminalManagerEventMap = {
	readonly pending: readonly [form: PendingForm]
	readonly answer: readonly [to: string, id: string, values: FormValues]
	readonly expire: readonly [to: string, id: string]
}

/**
 * Configures {@link import('./factories.js').createTerminalManager} and the
 * {@link TerminalManagerInterface}.
 *
 * @remarks
 * - `store` — the optional {@link TerminalStoreInterface} backing `open` and `save`.
 * - `timeout` / `timer` / `cap` — the manager-wide default for each endpoint's broker, overridable
 *   per {@link TerminalManagerInterface.add} call.
 * - `on` / `error` — the manager's own emitter hooks and listener-error handler.
 */
export interface TerminalManagerOptions {
	readonly store?: TerminalStoreInterface
	readonly timeout?: number
	readonly timer?: TimerHandler
	readonly cap?: number
	readonly on?: EmitterHooks<TerminalManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/**
 * Explains why a {@link TerminalManagerInterface.answer} call refused — an {@link AnswerError} from the
 * endpoint's own broker, or `target` when no endpoint is mounted under that name. That is the same
 * condition {@link TerminalErrorCode}'s `TARGET` names for {@link TerminalManagerInterface.ask}, so
 * one word carries it on both doors. One discriminant, `reason`, across every member.
 */
export type TerminalAnswerError = AnswerError | { readonly reason: 'target' }

/**
 * Declares a registry of named {@link PromptInterface} brokers, one per endpoint, so several
 * parties (agents, tools, humans) can ask forms of each other by name, attributed with a `from` →
 * `to` edge on every parked record.
 *
 * @remarks
 * - **Accessors.** `terminal(name)` looks up one endpoint's broker; `terminals()` lists every
 *   mounted broker, in insertion order. `terminals()` returns brokers, not keys; a name is an
 *   argument the `terminal`, `add`, `ask`, `pending`, `answer`, `open`, `save`, and `remove`
 *   methods take.
 * - **`add`** mints, or returns, the broker for `name`. Idempotent; it never clobbers a live
 *   endpoint.
 * - **`ask`** is the attributed convenience: it parks `form` from `from` to `to` and resolves with
 *   the settled values. It never mounts `to` — an unmounted target rejects with a
 *   {@link import('./errors.js').TerminalError} coded `TARGET`, so `add` the endpoint first.
 * - **`pending()`** lists every endpoint's parked records; `pending(to)` scopes to one endpoint.
 * - **`answer`** routes to the named endpoint's broker.
 * - **`open`** restores, or returns the live, broker for `name` from the `store`.
 * - **`save`** persists an endpoint's config snapshot; false when there is no store, or `name` is
 *   unknown.
 * - **Batch `remove`.** The array overload is declared first: `remove(names)` removes every listed
 *   endpoint and reports true only when all of them were mounted; `remove(name)` removes one;
 *   `remove()` removes every endpoint without destroying the manager.
 * - **`destroy`** tears down every broker, then the manager's own emitter.
 */
export interface TerminalManagerInterface {
	/**
	 * Holds the typed emitter every mounted broker's events are re-published on, attributed by name.
	 */
	readonly emitter: EmitterInterface<TerminalManagerEventMap>
	/** Reports how many endpoints are mounted. */
	readonly count: number
	/** Looks up one endpoint's broker by name. */
	terminal(name: string): PromptInterface | undefined
	/** Lists every mounted broker, in insertion order. */
	terminals(): readonly PromptInterface[]
	/**
	 * Mints, or returns unchanged, the broker for `name`. Idempotent; it never clobbers a live
	 * endpoint.
	 */
	add(name: string, options?: PromptOptions): PromptInterface
	/**
	 * Parks `form` from `from` to `to` and resolves with the settled values. Rejects `TARGET` or
	 * `DEADLOCK`.
	 */
	ask(from: string, to: string, form: FormInterface): Promise<FormValues>
	/**
	 * Lists every endpoint's parked records (`pending()`), or scopes to one endpoint (`pending(to)`).
	 */
	pending(): readonly PendingForm[]
	pending(to: string): readonly PendingForm[]
	/**
	 * Routes an answer to the named endpoint's broker; `{ reason: 'target' }` when no endpoint
	 * carries that name.
	 */
	answer(to: string, id: string, values: FormValues): Result<FormValues, TerminalAnswerError>
	/**
	 * Returns the live broker for `name`, or restores an empty one from the `store`. Parked forms are
	 * never resurrected.
	 */
	open(name: string): Promise<PromptInterface | undefined>
	/** Persists an endpoint's config snapshot; false with no store, or an unknown name. */
	save(name: string): Promise<boolean>
	/**
	 * Removes a batch (`remove(names)`, the array overload declared first, true only when every name
	 * was mounted), one endpoint, or every endpoint.
	 */
	remove(names: readonly string[]): boolean
	remove(name: string): boolean
	remove(): void
	/** Tears down every broker, then the manager's own emitter. */
	destroy(): void
}

// === Transport-neutral wire seam

/**
 * Represents one SSE-shaped wire frame — the `event` name, its already-stringified `data` payload, and an
 * optional `id`. The transport-neutral shape {@link import('./helpers.js').serializePending},
 * {@link import('./helpers.js').serializeExpire}, and
 * {@link import('./helpers.js').serializeDestroy} build, with no `http` dependency.
 */
export interface WireEvent {
	readonly event: string
	readonly data: string
	readonly id?: string
}

// === Terminal store

/**
 * Represents one endpoint's persisted config snapshot — `id` is the endpoint name and `timeout` its
 * configured default. Parked forms are process-bound and are never resurrected, so `open` always
 * restores an empty broker.
 */
export interface TerminalSnapshot {
	readonly id: string
	readonly timeout?: number
}

/**
 * Represents one opaque persisted row — the shape a table-backed store reads and writes. The store
 * is a `TableInterface<TerminalSnapshotRow>`, and `snapshot` is narrowed with
 * {@link import('./validators.js').isTerminalSnapshot} on read.
 */
export interface TerminalSnapshotRow {
	readonly id: string
	readonly snapshot: unknown
}

/**
 * Declares the point-access persistence seam for a {@link TerminalManagerInterface}'s endpoint configs.
 * Every primitive is async; deleting an absent id is a no-op.
 */
export interface TerminalStoreInterface {
	/** Resolves the snapshot stored for `id`, or `undefined` when none is. */
	get(id: string): Promise<TerminalSnapshot | undefined>
	/** Inserts or replaces under the snapshot's own `id`; there is no id argument. */
	set(snapshot: TerminalSnapshot): Promise<void>
	/** Drops a snapshot by id. An absent id is a no-op, never a throw. */
	delete(id: string): Promise<void>
}
