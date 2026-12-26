package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.cleanup.GroupCleanupClient;
import com.circleup.group.group.GroupMemberRepository.SharedGroupPeer;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class GroupContactsTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-25T10:00:00Z");

    @AfterEach
    void clearAuth() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void listContactsDeduplicatesPeersExcludesCallerSortsAlphabeticallyAndFallsBackGracefully() {
        GroupRepository groupRepo = mock(GroupRepository.class);
        GroupMemberRepository memberRepo = mock(GroupMemberRepository.class);
        UserProfileLookup lookup = mock(UserProfileLookup.class);

        GroupService service = new GroupService(
                groupRepo, memberRepo, null, GroupCleanupClient.NOOP, lookup, Clock.fixed(FIXED_NOW, ZoneOffset.UTC));

        UUID me = UUID.randomUUID();
        UUID zoya = UUID.randomUUID();
        UUID asha = UUID.randomUUID();
        UUID groupRecent = UUID.randomUUID();
        UUID groupOlder = UUID.randomUUID();

        when(memberRepo.findSharedGroupPeers(me)).thenReturn(List.of(
                peer(me, groupRecent, "Goa Trip"),
                peer(zoya, groupRecent, "Goa Trip"),
                peer(zoya, groupOlder, "Weekend Club"),
                peer(asha, groupOlder, "Weekend Club")
        ));
        when(lookup.findDisplayNames(any())).thenReturn(Map.of(
                zoya, "Zoya Nair",
                asha, "Asha Menon"
        ));

        List<ContactResponse> contacts = service.listContacts(me);

        assertThat(contacts).hasSize(2);
        assertThat(contacts.get(0).userId()).isEqualTo(asha);
        assertThat(contacts.get(0).displayName()).isEqualTo("Asha Menon");
        assertThat(contacts.get(0).sharedGroupCount()).isEqualTo(1);
        assertThat(contacts.get(0).primarySharedGroupId()).isEqualTo(groupOlder);

        assertThat(contacts.get(1).userId()).isEqualTo(zoya);
        assertThat(contacts.get(1).displayName()).isEqualTo("Zoya Nair");
        assertThat(contacts.get(1).sharedGroupCount()).isEqualTo(2);
        assertThat(contacts.get(1).primarySharedGroupId()).isEqualTo(groupRecent);
        assertThat(contacts.get(1).primarySharedGroupName()).isEqualTo("Goa Trip");

        // Graceful fallback when Auth lookup fails.
        when(lookup.findDisplayNames(any())).thenThrow(new RuntimeException("Auth down"));
        List<ContactResponse> degraded = service.listContacts(me);
        assertThat(degraded).hasSize(2);
        assertThat(degraded).allSatisfy(
                c -> assertThat(c.displayName()).isEqualTo(GroupMemberResponse.UNKNOWN_DISPLAY_NAME));
    }

    @Test
    void contactsEndpointReturnsContactsWhenAuthenticatedAnd401WhenAnonymous() throws Exception {
        GroupService groupService = mock(GroupService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new GroupController(groupService))
                .setControllerAdvice(new GlobalExceptionHandler(Clock.fixed(FIXED_NOW, ZoneOffset.UTC)))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();

        mockMvc.perform(get("/api/groups/contacts"))
                .andExpect(status().isUnauthorized());

        UUID me = UUID.randomUUID();
        UUID friend = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        new CurrentUser(me, "USER", "IN-KL"), null, List.of(new SimpleGrantedAuthority("ROLE_USER"))));

        when(groupService.listContacts(me)).thenReturn(List.of(
                new ContactResponse(friend, "Ravi Kumar", 2, groupId, "Goa Trip")
        ));

        mockMvc.perform(get("/api/groups/contacts"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].userId").value(friend.toString()))
                .andExpect(jsonPath("$[0].displayName").value("Ravi Kumar"))
                .andExpect(jsonPath("$[0].sharedGroupCount").value(2))
                .andExpect(jsonPath("$[0].primarySharedGroupId").value(groupId.toString()))
                .andExpect(jsonPath("$[0].primarySharedGroupName").value("Goa Trip"));
    }

    private static SharedGroupPeer peer(UUID userId, UUID groupId, String groupName) {
        return new SharedGroupPeer() {
            @Override
            public UUID getUserId() {
                return userId;
            }

            @Override
            public UUID getGroupId() {
                return groupId;
            }

            @Override
            public String getGroupName() {
                return groupName;
            }
        };
    }
}
