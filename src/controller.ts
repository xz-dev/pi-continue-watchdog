/**
 * Pure lock and decision-window state machine.
 *
 * Runtime wiring owns activity generations, grace timers, Pi hooks, and
 * notifications. This controller owns only lock and decision accounting.
 */

export interface LockDecisionControllerConfig {
	readonly maxContinue: number;
}

export type ContinuationChargeKind = "primary" | "recovery";

export interface LockDecisionSnapshot {
	readonly locked: boolean;
	/** Compatibility alias for totalAttempt. */
	readonly attempt: number;
	/** Primary non-fallback units consumed: non-recovery continuations plus callback suspensions. */
	readonly primaryAttempt: number;
	/** Hard total automatic continuation units consumed, including recovery continuations. */
	readonly totalAttempt: number;
	readonly exhausted: boolean;
	/** Locked cycle is quietly waiting for external callback work; no inquiries. */
	readonly callbackSuspended: boolean;
	readonly decisionFailed: boolean;
	readonly invalidDecisionAttempts: number;
	readonly lastInvalidDecisionError: string | null;
	readonly decisionOpen: boolean;
}

export type ControllerEffect =
	| {
			readonly kind: "openDecisionWindow";
			readonly decisionId: number;
			readonly attempt: number;
	  }
	| { readonly kind: "restoreDecisionTools"; readonly decisionId: number }
	| {
			readonly kind: "reaskDecision";
			readonly decisionId: number;
			readonly invalidDecisionAttempt: 1 | 2;
			readonly error: string;
	  }
	| { readonly kind: "decisionFailed"; readonly error: string }
	| { readonly kind: "notify"; readonly notification: "locked" | "unlocked" };

export interface ControllerTransition {
	readonly applied: boolean;
	readonly snapshot: LockDecisionSnapshot;
	readonly effects: readonly ControllerEffect[];
}

export interface LockDecisionController {
	readonly snapshot: LockDecisionSnapshot;
	lock(): ControllerTransition;
	/** Unlocked => fresh lock; locked => strict no-op. */
	ensureLocked(): ControllerTransition;
	unlock(): ControllerTransition;
	onMainUserMessageStart(): ControllerTransition;
	beginDecision(nowMs: number): ControllerTransition;
	recordInvalidDecision(
		decisionId: number,
		error: unknown,
	): ControllerTransition;
	/** Undo a just-recorded non-terminal invalid decision after busy send defer. */
	rollbackInvalidDecision(
		decisionId: number,
		previousAttempts: number,
		previousError: string | null,
	): ControllerTransition;
	/**
	 * Restore charged invalid accounting onto a freshly reopened window.
	 * Used only to resume a preserved logical phase after ordinary busy
	 * deferral; never bypasses the exhaustion decision or authorizes a
	 * response the window has not earned.
	 */
	restoreInvalidDecisionAttempts(
		decisionId: number,
		invalidAttempts: number,
		lastInvalidError: string | null,
	): ControllerTransition;
	recordValidContinue(decisionId: number): ControllerTransition;
	recordValidRecoveryContinue(decisionId: number): ControllerTransition;
	/** Undo a just-recorded continue when its send raced a newly busy Pi. */
	rollbackValidContinue(
		chargeKind: ContinuationChargeKind,
		chargedPrimaryAttempt: number,
		chargedTotalAttempt: number,
	): ControllerTransition;
	/** Reapply only the exact rolled-back accepted continuation count. */
	reapplyValidContinue(
		chargeKind: ContinuationChargeKind,
		chargedPrimaryAttempt: number,
		chargedTotalAttempt: number,
	): ControllerTransition;
	recordValidUnlock(decisionId: number): ControllerTransition;
	/**
	 * Accept a final WAIT_CALLBACK result: close the decision, keep the lock,
	 * enter callback suspension, and spend one primary plus one hard-total unit.
	 */
	recordValidCallbackSuspension(decisionId: number): ControllerTransition;
	/** Actual ordinary work started: leave suspension in the same cycle (+0). */
	resumeFromCallback(delivery?: "late-native"): ControllerTransition;
	/** Close a stale decision without consuming attempts or unlocking. */
	invalidateDecision(decisionId: number): ControllerTransition;
}

const INVALID_DECISION_LIMIT = 3;
const GENERIC_INVALID_DECISION_ERROR = "Invalid decision.";

interface MutableState {
	locked: boolean;
	primaryAttempt: number;
	totalAttempt: number;
	exhausted: boolean;
	callbackSuspended: boolean;
	decisionFailed: boolean;
	invalidDecisionAttempts: number;
	lastInvalidDecisionError: string | null;
	decisionOpen: boolean;
	decisionId: number | null;
}

function snapshotOf(state: MutableState): LockDecisionSnapshot {
	return {
		locked: state.locked,
		attempt: state.totalAttempt,
		primaryAttempt: state.primaryAttempt,
		totalAttempt: state.totalAttempt,
		exhausted: state.exhausted,
		callbackSuspended: state.callbackSuspended,
		decisionFailed: state.decisionFailed,
		invalidDecisionAttempts: state.invalidDecisionAttempts,
		lastInvalidDecisionError: state.lastInvalidDecisionError,
		decisionOpen: state.decisionOpen,
	};
}

function normaliseInvalidDecisionError(error: unknown): string {
	return typeof error === "string" && error.length > 0
		? error
		: GENERIC_INVALID_DECISION_ERROR;
}

function continuationDeltas(
	chargeKind: ContinuationChargeKind,
): { readonly primary: number; readonly total: number } | null {
	if (chargeKind === "primary") return { primary: 1, total: 1 };
	if (chargeKind === "recovery") return { primary: 0, total: 1 };
	return null;
}

function hardTotalLimit(maxContinue: number): number {
	return maxContinue * 3;
}

function continuationExhausted(
	primaryAttempt: number,
	totalAttempt: number,
	maxContinue: number,
): boolean {
	return (
		primaryAttempt >= maxContinue || totalAttempt >= hardTotalLimit(maxContinue)
	);
}

function validChargedCounters(
	chargeKind: ContinuationChargeKind,
	chargedPrimaryAttempt: number,
	chargedTotalAttempt: number,
): boolean {
	const deltas = continuationDeltas(chargeKind);
	return (
		deltas !== null &&
		Number.isSafeInteger(chargedPrimaryAttempt) &&
		Number.isSafeInteger(chargedTotalAttempt) &&
		chargedPrimaryAttempt >= deltas.primary &&
		chargedTotalAttempt >= deltas.total
	);
}

function initialState(): MutableState {
	return {
		locked: false,
		primaryAttempt: 0,
		totalAttempt: 0,
		exhausted: false,
		callbackSuspended: false,
		decisionFailed: false,
		invalidDecisionAttempts: 0,
		lastInvalidDecisionError: null,
		decisionOpen: false,
		decisionId: null,
	};
}

class PureLockDecisionController implements LockDecisionController {
	private state = initialState();
	private nextDecisionId = 1;
	private readonly maxContinue: number;

	public constructor(config: LockDecisionControllerConfig) {
		this.maxContinue = config.maxContinue;
	}

	public get snapshot(): LockDecisionSnapshot {
		return snapshotOf(this.state);
	}

	public lock(): ControllerTransition {
		const effects = this.clearPendingIntents();
		this.state = { ...initialState(), locked: true };
		effects.push({ kind: "notify", notification: "locked" });
		return this.applied(effects);
	}

	public ensureLocked(): ControllerTransition {
		return this.state.locked ? this.noop() : this.lock();
	}

	/**
	 * Assign locked=false, clear a pending decision, and notify. Attempt,
	 * exhaustion, decisionFailed, and invalid counters remain visible.
	 */
	public unlock(): ControllerTransition {
		const effects = this.clearPendingIntents();
		this.state = {
			...this.state,
			locked: false,
			callbackSuspended: false,
			decisionOpen: false,
			decisionId: null,
		};
		effects.push({ kind: "notify", notification: "unlocked" });
		return this.applied(effects);
	}

	public onMainUserMessageStart(): ControllerTransition {
		return this.lock();
	}

	public beginDecision(nowMs: number): ControllerTransition {
		if (!this.isDecisionEligible(nowMs)) return this.noop();
		const decisionId = this.nextDecisionId++;
		this.state = {
			...this.state,
			decisionOpen: true,
			decisionId,
			invalidDecisionAttempts: 0,
			lastInvalidDecisionError: null,
		};
		return this.applied([
			{
				kind: "openDecisionWindow",
				decisionId,
				attempt: this.state.totalAttempt,
			},
		]);
	}

	public recordInvalidDecision(
		decisionId: number,
		error: unknown,
	): ControllerTransition {
		if (!this.isCurrentDecision(decisionId)) return this.noop();
		const normalisedError = normaliseInvalidDecisionError(error);
		const invalidDecisionAttempts = this.state.invalidDecisionAttempts + 1;
		if (invalidDecisionAttempts < INVALID_DECISION_LIMIT) {
			this.state = {
				...this.state,
				invalidDecisionAttempts,
				lastInvalidDecisionError: normalisedError,
			};
			return this.applied([
				{
					kind: "reaskDecision",
					decisionId,
					invalidDecisionAttempt: invalidDecisionAttempts as 1 | 2,
					error: normalisedError,
				},
			]);
		}

		this.state = {
			...this.state,
			decisionOpen: false,
			decisionId: null,
			decisionFailed: true,
			invalidDecisionAttempts: INVALID_DECISION_LIMIT,
			lastInvalidDecisionError: normalisedError,
		};
		return this.applied([
			{ kind: "restoreDecisionTools", decisionId },
			{ kind: "decisionFailed", error: normalisedError },
		]);
	}

	public rollbackInvalidDecision(
		decisionId: number,
		previousAttempts: number,
		previousError: string | null,
	): ControllerTransition {
		if (!this.isCurrentDecision(decisionId) || this.state.decisionFailed) {
			return this.noop();
		}
		this.state = {
			...this.state,
			invalidDecisionAttempts: previousAttempts,
			lastInvalidDecisionError: previousError,
		};
		return this.applied([]);
	}

	public restoreInvalidDecisionAttempts(
		decisionId: number,
		invalidAttempts: number,
		lastInvalidError: string | null,
	): ControllerTransition {
		// Restoration only ever writes accounting back onto the currently open
		// window it belongs to; a different decisionId or a closed window no-ops.
		if (
			!this.isCurrentDecision(decisionId) ||
			this.state.decisionFailed ||
			!Number.isInteger(invalidAttempts) ||
			invalidAttempts < 0 ||
			invalidAttempts >= INVALID_DECISION_LIMIT
		) {
			return this.noop();
		}
		this.state = {
			...this.state,
			invalidDecisionAttempts: invalidAttempts,
			lastInvalidDecisionError: lastInvalidError,
		};
		return this.applied([]);
	}

	public recordValidContinue(decisionId: number): ControllerTransition {
		return this.recordContinuationCharge(decisionId, "primary");
	}

	public recordValidRecoveryContinue(decisionId: number): ControllerTransition {
		return this.recordContinuationCharge(decisionId, "recovery");
	}

	private recordContinuationCharge(
		decisionId: number,
		chargeKind: ContinuationChargeKind,
	): ControllerTransition {
		if (!this.isCurrentDecision(decisionId)) return this.noop();
		const deltas = continuationDeltas(chargeKind);
		if (deltas === null) return this.noop();
		const primaryAttempt = this.state.primaryAttempt + deltas.primary;
		const totalAttempt = this.state.totalAttempt + deltas.total;
		this.state = {
			...this.state,
			primaryAttempt,
			totalAttempt,
			exhausted: continuationExhausted(
				primaryAttempt,
				totalAttempt,
				this.maxContinue,
			),
			invalidDecisionAttempts: 0,
			lastInvalidDecisionError: null,
			decisionOpen: false,
			decisionId: null,
		};
		return this.applied([{ kind: "restoreDecisionTools", decisionId }]);
	}

	public rollbackValidContinue(
		chargeKind: ContinuationChargeKind,
		chargedPrimaryAttempt: number,
		chargedTotalAttempt: number,
	): ControllerTransition {
		// A callback unit is never refunded; only an unsent continuation rolls back.
		const deltas = continuationDeltas(chargeKind);
		if (
			deltas === null ||
			!validChargedCounters(
				chargeKind,
				chargedPrimaryAttempt,
				chargedTotalAttempt,
			) ||
			this.state.decisionOpen ||
			this.state.callbackSuspended ||
			this.state.primaryAttempt !== chargedPrimaryAttempt ||
			this.state.totalAttempt !== chargedTotalAttempt
		)
			return this.noop();
		const primaryAttempt = this.state.primaryAttempt - deltas.primary;
		const totalAttempt = this.state.totalAttempt - deltas.total;
		this.state = {
			...this.state,
			primaryAttempt,
			totalAttempt,
			exhausted: continuationExhausted(
				primaryAttempt,
				totalAttempt,
				this.maxContinue,
			),
		};
		return this.applied([]);
	}

	public reapplyValidContinue(
		chargeKind: ContinuationChargeKind,
		chargedPrimaryAttempt: number,
		chargedTotalAttempt: number,
	): ControllerTransition {
		const deltas = continuationDeltas(chargeKind);
		if (
			deltas === null ||
			!validChargedCounters(
				chargeKind,
				chargedPrimaryAttempt,
				chargedTotalAttempt,
			) ||
			!this.state.locked ||
			this.state.callbackSuspended ||
			this.state.exhausted ||
			this.state.decisionFailed ||
			this.state.decisionOpen
		)
			return this.noop();
		const expectedPrimaryAttempt = chargedPrimaryAttempt - deltas.primary;
		const expectedTotalAttempt = chargedTotalAttempt - deltas.total;
		if (
			this.state.primaryAttempt !== expectedPrimaryAttempt ||
			this.state.totalAttempt !== expectedTotalAttempt
		)
			return this.noop();
		this.state = {
			...this.state,
			primaryAttempt: chargedPrimaryAttempt,
			totalAttempt: chargedTotalAttempt,
			exhausted: continuationExhausted(
				chargedPrimaryAttempt,
				chargedTotalAttempt,
				this.maxContinue,
			),
		};
		return this.applied([]);
	}

	public invalidateDecision(decisionId: number): ControllerTransition {
		if (!this.isCurrentDecision(decisionId)) return this.noop();
		this.state = {
			...this.state,
			decisionOpen: false,
			decisionId: null,
		};
		return this.applied([{ kind: "restoreDecisionTools", decisionId }]);
	}

	public recordValidCallbackSuspension(
		decisionId: number,
	): ControllerTransition {
		if (!this.isCurrentDecision(decisionId)) return this.noop();
		const primaryAttempt = this.state.primaryAttempt + 1;
		const totalAttempt = this.state.totalAttempt + 1;
		this.state = {
			...this.state,
			primaryAttempt,
			totalAttempt,
			exhausted: continuationExhausted(
				primaryAttempt,
				totalAttempt,
				this.maxContinue,
			),
			callbackSuspended: true,
			invalidDecisionAttempts: 0,
			lastInvalidDecisionError: null,
			decisionOpen: false,
			decisionId: null,
		};
		return this.applied([{ kind: "restoreDecisionTools", decisionId }]);
	}

	public resumeFromCallback(delivery?: "late-native"): ControllerTransition {
		// A matching parent turn may start after an incomplete pause. It already paid both units.
		const late =
			delivery === "late-native" &&
			!this.state.locked &&
			this.state.primaryAttempt > 0;
		if (!late && (!this.state.locked || !this.state.callbackSuspended))
			return this.noop();
		this.state = { ...this.state, locked: true, callbackSuspended: false };
		return this.applied([]);
	}

	public recordValidUnlock(decisionId: number): ControllerTransition {
		if (!this.isCurrentDecision(decisionId)) return this.noop();
		this.state = {
			...this.state,
			locked: false,
			decisionOpen: false,
			decisionId: null,
		};
		return this.applied([
			{ kind: "restoreDecisionTools", decisionId },
			{ kind: "notify", notification: "unlocked" },
		]);
	}

	private isDecisionEligible(nowMs: number): boolean {
		return (
			Number.isFinite(nowMs) &&
			this.state.locked &&
			!this.state.callbackSuspended &&
			!this.state.exhausted &&
			!this.state.decisionFailed &&
			!this.state.decisionOpen
		);
	}

	private isCurrentDecision(decisionId: number): boolean {
		return this.state.decisionOpen && this.state.decisionId === decisionId;
	}

	private clearPendingIntents(): ControllerEffect[] {
		return this.state.decisionOpen && this.state.decisionId !== null
			? [
					{
						kind: "restoreDecisionTools",
						decisionId: this.state.decisionId,
					},
				]
			: [];
	}

	private applied(effects: readonly ControllerEffect[]): ControllerTransition {
		return { applied: true, snapshot: this.snapshot, effects: [...effects] };
	}

	private noop(): ControllerTransition {
		return { applied: false, snapshot: this.snapshot, effects: [] };
	}
}

/** Construct an in-memory controller from already validated runtime config. */
export function createLockDecisionController(
	config: LockDecisionControllerConfig,
): LockDecisionController {
	return new PureLockDecisionController({ maxContinue: config.maxContinue });
}
