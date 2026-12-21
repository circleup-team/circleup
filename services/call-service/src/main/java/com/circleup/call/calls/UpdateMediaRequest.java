package com.circleup.call.calls;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.constraints.AssertTrue;

/**
 * Body of {@code PATCH /api/v1/calls/{callId}/media} (FR-CALL-07). A field left out keeps its value.
 */
public record UpdateMediaRequest(
        Boolean muted,
        Boolean videoOn
) {

    @JsonIgnore
    @AssertTrue(message = "Set muted or videoOn")
    public boolean isAnyFieldSet() {
        return muted != null || videoOn != null;
    }
}
