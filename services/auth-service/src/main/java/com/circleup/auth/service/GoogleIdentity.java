package com.circleup.auth.service;

/** The verified facts about a Google account, taken from a verified Google ID token. */
public record GoogleIdentity(String subject, String email, String name) {
}
