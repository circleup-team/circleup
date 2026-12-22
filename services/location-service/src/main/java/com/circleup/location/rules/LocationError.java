package com.circleup.location.rules;

import com.circleup.common.error.ApiError;
import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** Add the build plan's machine-readable code without removing shared ApiError fields. */
public record LocationError(@JsonUnwrapped ApiError details, String code) {
    public static LocationError from(ApiError error) {
        String code = switch (error.status()) {
            case 400 -> "INVALID_REQUEST";
            case 401 -> "UNAUTHORIZED";
            case 403 -> "FORBIDDEN";
            case 404 -> "NOT_FOUND";
            case 503 -> "SERVICE_UNAVAILABLE";
            default -> "HTTP_" + error.status();
        };
        return new LocationError(error, code);
    }
}
