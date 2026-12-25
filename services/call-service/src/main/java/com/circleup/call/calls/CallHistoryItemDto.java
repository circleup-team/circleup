package com.circleup.call.calls;

/**
 * One call in the history of the person asking.
 *
 * @param outcome  what the call was to them
 * @param answered whether anyone but the caller joined
 */
public record CallHistoryItemDto(CallDto call, CallOutcome outcome, boolean answered) {
}
