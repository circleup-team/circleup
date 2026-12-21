package com.circleup.auth.exception;

/**
 * Thrown when a requested Auth user record cannot be found.
 */
public class AuthNotFoundException extends RuntimeException {

    public AuthNotFoundException(String message) {
        super(message);
    }
}

