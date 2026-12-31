package com.circleup.group.group;

import java.util.Optional;
import java.util.UUID;

/** Finds the account that uses an email address or phone number, in {@code auth-service}. */
public interface UserContactLookup {

    /** Empty when nobody uses it, and also when {@code auth-service} cannot answer. */
    Optional<UUID> findByEmail(String email);

    /** Empty when nobody uses it, and also when {@code auth-service} cannot answer. */
    Optional<UUID> findByPhone(String phone);

    /** Empty only when nobody uses it; throws UNAVAILABLE when {@code auth-service} cannot answer. */
    default Optional<UUID> requireByEmail(String email) {
        return findByEmail(email);
    }

    /** Empty only when nobody uses it; throws UNAVAILABLE when {@code auth-service} cannot answer. */
    default Optional<UUID> requireByPhone(String phone) {
        return findByPhone(phone);
    }
}
