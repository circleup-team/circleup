package com.circleup.auth.dto;

/**
 * Result of the first Google step. {@code SIGNED_IN} carries a normal CircleUp session. {@code PROFILE_REQUIRED}
 * means the Google account is verified but no CircleUp account exists yet: the browser must collect date of
 * birth, phone and region and send them with {@code signupToken} to {@code /auth/google/complete}.
 */
public record GoogleSignInResponse(
        String status,
        AuthResponse session,
        String signupToken,
        String email,
        String name
) {

    public static final String SIGNED_IN = "SIGNED_IN";
    public static final String PROFILE_REQUIRED = "PROFILE_REQUIRED";

    public static GoogleSignInResponse signedIn(AuthResponse session) {
        return new GoogleSignInResponse(SIGNED_IN, session, null, null, null);
    }

    public static GoogleSignInResponse profileRequired(String signupToken, String email, String name) {
        return new GoogleSignInResponse(PROFILE_REQUIRED, null, signupToken, email, name);
    }
}
