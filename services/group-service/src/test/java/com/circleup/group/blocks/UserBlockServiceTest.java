package com.circleup.group.blocks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.UserProfileLookup;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class UserBlockServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-25T15:00:00Z");

    private UserBlockRepository repository;
    private UserProfileLookup profileLookup;
    private UserBlockService service;

    @BeforeEach
    void setUp() {
        repository = mock(UserBlockRepository.class);
        profileLookup = mock(UserProfileLookup.class);
        service = new UserBlockService(repository, profileLookup, Clock.fixed(FIXED_NOW, ZoneOffset.UTC));
    }

    @Test
    void blockAndUnblockAreIdempotentAndRejectSelfTarget() {
        UUID actor = UUID.randomUUID();
        UUID target = UUID.randomUUID();

        when(repository.existsById(new UserBlockId(actor, target))).thenReturn(false).thenReturn(true);
        assertThat(service.blockUser(actor, target)).isTrue();
        assertThat(service.blockUser(actor, target)).isFalse();
        verify(repository).save(any(UserBlockEntity.class));

        service.unblockUser(actor, target);
        verify(repository).deleteByIdBlockerIdAndIdBlockedId(actor, target);

        assertThatThrownBy(() -> service.blockUser(actor, actor))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("yourself");
        assertThatThrownBy(() -> service.unblockUser(actor, actor))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("yourself");
        assertThat(service.isBlockedBy(actor, actor)).isFalse();
        verify(repository, never()).existsByIdBlockerIdAndIdBlockedId(actor, actor);
    }

    @Test
    void listBlockedUsersResolvesProfilesAndFallsBackGracefully() {
        UUID actor = UUID.randomUUID();
        UUID asha = UUID.randomUUID();
        UUID ravi = UUID.randomUUID();

        when(repository.findByIdBlockerIdOrderByCreatedAtDesc(actor)).thenReturn(List.of(
                new UserBlockEntity(actor, asha, FIXED_NOW),
                new UserBlockEntity(actor, ravi, FIXED_NOW.minusSeconds(60))
        ));
        when(profileLookup.findDisplayNames(List.of(asha, ravi))).thenReturn(Map.of(asha, "Asha Menon"));
        when(profileLookup.findAvatarUrls(List.of(asha, ravi))).thenReturn(Map.of(asha, "/api/v1/avatars/" + asha));

        List<BlockedUserResponse> rows = service.listBlockedUsers(actor);
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).userId()).isEqualTo(asha);
        assertThat(rows.get(0).displayName()).isEqualTo("Asha Menon");
        assertThat(rows.get(0).avatarUrl()).isEqualTo("/api/v1/avatars/" + asha);
        assertThat(rows.get(1).userId()).isEqualTo(ravi);
        assertThat(rows.get(1).displayName()).isEqualTo(GroupMemberResponse.UNKNOWN_DISPLAY_NAME);
        assertThat(rows.get(1).avatarUrl()).isNull();

        when(profileLookup.findDisplayNames(any())).thenThrow(new RuntimeException("auth offline"));
        List<BlockedUserResponse> fallback = service.listBlockedUsers(actor);
        assertThat(fallback).hasSize(2);
        assertThat(fallback).allSatisfy(item ->
                assertThat(item.displayName()).isEqualTo(GroupMemberResponse.UNKNOWN_DISPLAY_NAME));
    }
}
