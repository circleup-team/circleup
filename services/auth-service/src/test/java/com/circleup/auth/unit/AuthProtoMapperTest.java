package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.mapper.AuthProtoMapper;
import com.circleup.proto.auth.v1.UserSummary;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AuthProtoMapperTest {

    private final AuthProtoMapper mapper = new AuthProtoMapper();

    @Test
    void mapsFullUserSummaryPreservingPresenceEnumsAndUtcTimestampWithoutSecrets() {
        UUID userId = UUID.fromString("aaaaaaaa-1111-4111-8111-111111111111");
        Instant createdAt = Instant.parse("2026-12-20T09:15:30.123456789Z");

        UserEntity entity = new UserEntity();
        entity.setId(userId);
        entity.setName("Thithiksha");
        entity.setEmail("secret-email@example.com");
        entity.setPhone("+919876543210");
        entity.setPasswordHash("$2a$10$supersecrethash");
        entity.setDateOfBirth(LocalDate.of(2000, 5, 10));
        entity.setRegion("in-south");
        entity.setOrgId("  org-acme  ");
        entity.setAvatarUrl("  https://cdn.example.com/avatar.png  ");
        entity.setRole(UserRole.ADMIN);
        entity.setStatus(UserStatus.ACTIVE);
        entity.setCreatedAt(createdAt);

        UserSummary summary = mapper.toUserSummary(entity);

        assertThat(summary.getUserId()).isEqualTo(userId.toString());
        assertThat(summary.getName()).isEqualTo("Thithiksha");
        assertThat(summary.hasAvatarUrl()).isTrue();
        assertThat(summary.getAvatarUrl()).isEqualTo("https://cdn.example.com/avatar.png");
        assertThat(summary.getRegion()).isEqualTo("in-south");
        assertThat(summary.hasOrgId()).isTrue();
        assertThat(summary.getOrgId()).isEqualTo("org-acme");
        assertThat(summary.getRole()).isEqualTo(com.circleup.proto.auth.v1.UserRole.USER_ROLE_ADMIN);
        assertThat(summary.getStatus()).isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_ACTIVE);
        assertThat(summary.getCreatedAt().getSeconds()).isEqualTo(createdAt.getEpochSecond());
        assertThat(summary.getCreatedAt().getNanos()).isEqualTo(createdAt.getNano());

        String wireString = summary.toString();
        assertThat(wireString).doesNotContain("supersecrethash");
        assertThat(wireString).doesNotContain("secret-email@example.com");
        assertThat(wireString).doesNotContain("+919876543210");
        assertThat(wireString).doesNotContain("2000-05-10");
    }

    @Test
    void omitsOptionalFieldsWhenBlankOrNullAndMapsBlockedStatus() {
        UUID userId = UUID.fromString("bbbbbbbb-2222-4222-8222-222222222222");

        UserEntity entity = new UserEntity();
        entity.setId(userId);
        entity.setName("Blocked User");
        entity.setRegion("in-north");
        entity.setOrgId("   ");
        entity.setAvatarUrl(null);
        entity.setRole(UserRole.USER);
        entity.setStatus(UserStatus.BLOCKED);
        entity.setCreatedAt(Instant.parse("2026-12-21T01:00:00Z"));

        UserSummary summary = mapper.toUserSummary(entity);

        assertThat(summary.hasOrgId()).isFalse();
        assertThat(summary.hasAvatarUrl()).isFalse();
        assertThat(summary.getRole()).isEqualTo(com.circleup.proto.auth.v1.UserRole.USER_ROLE_USER);
        assertThat(summary.getStatus()).isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED);
    }
}

