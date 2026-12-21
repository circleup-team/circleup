package com.circleup.auth.mapper;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.proto.auth.v1.UserSummary;
import com.google.protobuf.Timestamp;
import java.time.Instant;
import java.util.Objects;
import org.springframework.stereotype.Component;

/**
 * Maps Auth JPA entities and enums to {@code circleup.auth.v1} protobuf messages
 * without exposing password hashes, tokens, or uncontracted PII.
 */
@Component
public class AuthProtoMapper {

    public UserSummary toUserSummary(UserEntity entity) {
        Objects.requireNonNull(entity, "entity must not be null");
        UUIDRequired(entity);

        UserSummary.Builder builder = UserSummary.newBuilder()
                .setUserId(entity.getId().toString())
                .setName(requireText(entity.getName(), "name"))
                .setRegion(requireText(entity.getRegion(), "region"))
                .setRole(toProtoRole(entity.getRole()))
                .setStatus(toProtoStatus(entity.getStatus()));

        if (entity.getAvatarUrl() != null && !entity.getAvatarUrl().isBlank()) {
            builder.setAvatarUrl(entity.getAvatarUrl().trim());
        }
        if (entity.getOrgId() != null && !entity.getOrgId().isBlank()) {
            builder.setOrgId(entity.getOrgId().trim());
        }
        if (entity.getCreatedAt() != null) {
            builder.setCreatedAt(toProtoTimestamp(entity.getCreatedAt()));
        }

        return builder.build();
    }

    public com.circleup.proto.auth.v1.UserRole toProtoRole(UserRole role) {
        if (role == null) {
            return com.circleup.proto.auth.v1.UserRole.USER_ROLE_UNSPECIFIED;
        }
        return switch (role) {
            case USER -> com.circleup.proto.auth.v1.UserRole.USER_ROLE_USER;
            case ADMIN -> com.circleup.proto.auth.v1.UserRole.USER_ROLE_ADMIN;
        };
    }

    public com.circleup.proto.auth.v1.UserStatus toProtoStatus(UserStatus status) {
        if (status == null) {
            return com.circleup.proto.auth.v1.UserStatus.USER_STATUS_UNSPECIFIED;
        }
        return switch (status) {
            case ACTIVE -> com.circleup.proto.auth.v1.UserStatus.USER_STATUS_ACTIVE;
            case BLOCKED -> com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED;
        };
    }

    private static Timestamp toProtoTimestamp(Instant instant) {
        return Timestamp.newBuilder()
                .setSeconds(instant.getEpochSecond())
                .setNanos(instant.getNano())
                .build();
    }

    private static void UUIDRequired(UserEntity entity) {
        if (entity.getId() == null) {
            throw new IllegalStateException("User id is missing");
        }
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("User " + fieldName + " is missing");
        }
        return value;
    }
}

