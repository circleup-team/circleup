package com.circleup.auth.service;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.repository.UserRepository;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import java.time.Clock;
import java.time.LocalDate;
import java.time.Period;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service-layer query and age computation operations backing Auth Service gRPC lookups.
 */
@Service
@Transactional(readOnly = true)
public class AuthUserLookupService {

    private static final int MAX_EMAIL_LENGTH = 255;
    private static final int MAX_PHONE_LENGTH = 32;
    private static final Pattern CANONICAL_UUID = Pattern.compile(
            "[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}");
    private static final int MIN_PHONE_DIGITS = 6;
    private static final int MAX_PHONE_DIGITS = 15;
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final Pattern PHONE_PATTERN = Pattern.compile("^\\+?[0-9][0-9\\-\\s()]{5,31}$");

    private final UserRepository userRepository;
    private final Clock utcClock;

    public AuthUserLookupService(UserRepository userRepository, Clock authClock) {
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository must not be null");
        this.utcClock = Objects.requireNonNull(authClock, "authClock must not be null").withZone(ZoneOffset.UTC);
    }

    /**
     * Looks up a single user by UUID string, rejecting missing/malformed IDs or missing users.
     */
    public UserEntity getUser(String rawUserId) {
        UUID userId = parseRequiredUuid(rawUserId, "user_id");
        return userRepository.findById(userId)
                .orElseThrow(() -> new AuthNotFoundException("User not found"));
    }

    /**
     * Performs a single bulk repository query for deduplicated user UUIDs while preserving
     * deterministic ordering and tracking missing IDs.
     */
    public BulkUserLookupResult getUsersByIds(List<String> rawUserIds) {
        if (rawUserIds == null || rawUserIds.isEmpty()) {
            return new BulkUserLookupResult(List.of(), List.of());
        }

        Set<UUID> uniqueIds = new LinkedHashSet<>(rawUserIds.size());
        for (String rawUserId : rawUserIds) {
            uniqueIds.add(parseRequiredUuid(rawUserId, "user_ids"));
        }

        List<UserEntity> foundEntities = userRepository.findAllById(uniqueIds);
        Map<UUID, UserEntity> byId = new LinkedHashMap<>();
        if (foundEntities != null) {
            for (UserEntity entity : foundEntities) {
                if (entity != null && entity.getId() != null) {
                    byId.put(entity.getId(), entity);
                }
            }
        }

        List<UserEntity> users = new ArrayList<>(byId.size());
        List<String> missingUserIds = new ArrayList<>();
        for (UUID requestedId : uniqueIds) {
            UserEntity found = byId.get(requestedId);
            if (found != null) {
                users.add(found);
            } else {
                missingUserIds.add(requestedId.toString());
            }
        }
        return new BulkUserLookupResult(List.copyOf(users), List.copyOf(missingUserIds));
    }

    /**
     * Computes completed age in whole years in UTC from the user's {@code dateOfBirth}
     * without returning the date of birth itself.
     */
    public UserAgeResult getUserAge(String rawUserId) {
        UserEntity user = getUser(rawUserId);
        LocalDate dateOfBirth = user.getDateOfBirth();
        if (dateOfBirth == null) {
            throw new IllegalStateException("User date of birth is missing");
        }
        LocalDate todayUtc = LocalDate.now(utcClock);
        if (dateOfBirth.isAfter(todayUtc)) {
            throw new IllegalStateException("User date of birth is in the future");
        }
        int ageYears = Period.between(dateOfBirth, todayUtc).getYears();
        return new UserAgeResult(user.getId(), ageYears, user.getStatus());
    }

    /**
     * Finds a user by exact normalized email or trimmed phone number.
     */
    public UserEntity findByEmailOrPhone(FindByEmailOrPhoneRequest request) {
        Objects.requireNonNull(request, "request must not be null");
        return switch (request.getIdentifierCase()) {
            case EMAIL -> {
                String normalizedEmail = validateAndNormalizeEmail(request.getEmail());
                yield userRepository.findByEmailIgnoreCase(normalizedEmail)
                        .orElseThrow(() -> new AuthNotFoundException("User not found"));
            }
            case PHONE -> {
                String normalizedPhone = validateAndNormalizePhone(request.getPhone());
                yield userRepository.findByPhone(normalizedPhone)
                        .orElseThrow(() -> new AuthNotFoundException("User not found"));
            }
            case IDENTIFIER_NOT_SET -> throw new IllegalArgumentException(
                    "Either email or phone identifier must be provided");
        };
    }

    private static UUID parseRequiredUuid(String rawValue, String fieldName) {
        if (rawValue == null || rawValue.isBlank()) {
            throw new IllegalArgumentException(fieldName + " must be a valid non-blank UUID");
        }
        String trimmed = rawValue.trim();
        if (!CANONICAL_UUID.matcher(trimmed).matches()) {
            throw new IllegalArgumentException(fieldName + " must be a valid UUID");
        }
        try {
            return UUID.fromString(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(fieldName + " must be a valid UUID", ex);
        }
    }

    private static String validateAndNormalizeEmail(String rawEmail) {
        if (rawEmail == null || rawEmail.isBlank()) {
            throw new IllegalArgumentException("email must not be blank");
        }
        String normalized = rawEmail.trim().toLowerCase(Locale.ROOT);
        if (normalized.length() > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.matcher(normalized).matches()) {
            throw new IllegalArgumentException("email must be a valid email address");
        }
        return normalized;
    }

    private static String validateAndNormalizePhone(String rawPhone) {
        if (rawPhone == null || rawPhone.isBlank()) {
            throw new IllegalArgumentException("phone must not be blank");
        }
        String trimmed = rawPhone.trim();
        long digitCount = trimmed.chars().filter(Character::isDigit).count();
        if (trimmed.length() > MAX_PHONE_LENGTH
                || digitCount < MIN_PHONE_DIGITS
                || digitCount > MAX_PHONE_DIGITS
                || !PHONE_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("phone must be a valid phone number");
        }
        return trimmed;
    }

    public record BulkUserLookupResult(List<UserEntity> users, List<String> missingUserIds) {
    }

    public record UserAgeResult(UUID userId, int ageYears, UserStatus status) {
    }
}

