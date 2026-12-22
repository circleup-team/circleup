package com.circleup.location.rules;

public class LocationRuleViolation extends RuntimeException {
    private final String code;

    public LocationRuleViolation(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }
}
