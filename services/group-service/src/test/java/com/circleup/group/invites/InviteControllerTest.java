package com.circleup.group.invites;

import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupRequestExceptionHandler;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class InviteControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-21T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private static final UUID USER_ID = UUID.fromString("11111111-1111-1111-1111-111111111111");

    private InviteService inviteService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        inviteService = mock(InviteService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new InviteController(inviteService))
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void createInviteReturnsCreatedAndRejectsInvalidOrUnauthenticatedRequests() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        InviteResponse response = new InviteResponse(
                inviteId,
                groupId,
                "Weekend Hikers",
                USER_ID,
                null,
                null,
                InviteChannel.LINK,
                "tok-abc",
                InviteStatus.PENDING,
                FIXED_NOW.plusSeconds(3600),
                FIXED_NOW
        );

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"LINK\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(USER_ID);
        when(inviteService.createInvite(eq(groupId), any(CreateInviteRequest.class), eq(USER_ID)))
                .thenReturn(response);

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"LINK\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(inviteId.toString()))
                .andExpect(jsonPath("$.token").value("tok-abc"))
                .andExpect(jsonPath("$.channel").value("LINK"))
                .andExpect(jsonPath("$.status").value("PENDING"));

        mockMvc.perform(post("/api/groups/{groupId}/invites", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("channel")));

        mockMvc.perform(post("/api/groups/{groupId}/invites", "not-a-uuid")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"LINK\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void previewInviteReturnsOnlyPublicSafeFieldsWithoutAuthentication() throws Exception {
        UUID groupId = UUID.randomUUID();
        when(inviteService.getInvitePreview("share-tok"))
                .thenReturn(new InvitePreviewResponse(
                        groupId,
                        "Design Guild",
                        "Weekly critiques",
                        9L,
                        InviteStatus.PENDING,
                        FIXED_NOW.plusSeconds(7200)
                ));

        mockMvc.perform(get("/api/invites/share-tok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").value(groupId.toString()))
                .andExpect(jsonPath("$.groupName").value("Design Guild"))
                .andExpect(jsonPath("$.groupDescription").value("Weekly critiques"))
                .andExpect(jsonPath("$.memberCount").value(9))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.invitedBy").doesNotExist())
                .andExpect(jsonPath("$.inviteeUserId").doesNotExist())
                .andExpect(jsonPath("$.inviteeContact").doesNotExist())
                .andExpect(jsonPath("$.token").doesNotExist());

        when(inviteService.getInvitePreview("missing-tok"))
                .thenThrow(Status.NOT_FOUND.withDescription("Invite not found").asRuntimeException());

        mockMvc.perform(get("/api/invites/missing-tok"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));
    }

    @Test
    void listMyInvitesAndGroupInvitesValidatePaginationAndAuth() throws Exception {
        mockMvc.perform(get("/api/invites"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(USER_ID);
        UUID groupId = UUID.randomUUID();
        PageRequest expectedPageable = PageRequest.of(0, 20, Sort.by(Sort.Direction.DESC, "createdAt"));
        InviteResponse item = new InviteResponse(
                UUID.randomUUID(),
                groupId,
                "Book Club",
                UUID.randomUUID(),
                USER_ID,
                "reader@example.com",
                InviteChannel.EMAIL,
                "tok-email",
                InviteStatus.PENDING,
                FIXED_NOW.plusSeconds(3600),
                FIXED_NOW
        );

        when(inviteService.listMyInvites(USER_ID, InviteStatus.PENDING, expectedPageable))
                .thenReturn(new PageImpl<>(List.of(item), expectedPageable, 1));

        mockMvc.perform(get("/api/invites").param("status", "PENDING"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].groupName").value("Book Club"))
                .andExpect(jsonPath("$.content[0].channel").value("EMAIL"));

        when(inviteService.listGroupInvites(groupId, USER_ID, null, expectedPageable))
                .thenThrow(Status.PERMISSION_DENIED
                        .withDescription("Only a group owner or admin can list invites")
                        .asRuntimeException());

        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId).param("page", "-1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(get("/api/groups/{groupId}/invites", groupId).param("status", "INVALID_STATUS"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void cancelInviteReturnsRevokedInviteAndPropagatesPreconditionFailure() throws Exception {
        authenticate(USER_ID);
        UUID groupId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();
        InviteResponse revoked = new InviteResponse(
                inviteId,
                groupId,
                "Chess",
                USER_ID,
                null,
                null,
                InviteChannel.LINK,
                "tok-rev",
                InviteStatus.REVOKED,
                FIXED_NOW.plusSeconds(3600),
                FIXED_NOW
        );

        when(inviteService.cancelInvite(groupId, inviteId, USER_ID)).thenReturn(revoked);

        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, inviteId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REVOKED"));

        verify(inviteService).cancelInvite(groupId, inviteId, USER_ID);

        UUID acceptedId = UUID.randomUUID();
        when(inviteService.cancelInvite(groupId, acceptedId, USER_ID))
                .thenThrow(Status.FAILED_PRECONDITION
                        .withDescription("Only pending invites can be revoked; current status is ACCEPTED")
                        .asRuntimeException());

        mockMvc.perform(delete("/api/groups/{groupId}/invites/{inviteId}", groupId, acceptedId))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void acceptInviteValidatesAuthIgnoresClientCreatedAtAndMapsErrors() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "accept-code-1"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        CurrentUser orgUser = new CurrentUser(USER_ID, "USER", "EU", "org-42");
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                orgUser,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        ));

        InviteResponse accepted = new InviteResponse(
                inviteId,
                groupId,
                "Weekend Hikers",
                UUID.randomUUID(),
                USER_ID,
                null,
                InviteChannel.LINK,
                "accept-code-1",
                InviteStatus.ACCEPTED,
                FIXED_NOW.plusSeconds(3600),
                FIXED_NOW.minusSeconds(60)
        );
        when(inviteService.acceptInvite("accept-code-1", USER_ID, "org-42", "EU"))
                .thenReturn(accepted);

        // Requests with userAccountCreatedAt, empty JSON {}, or no body all delegate without using client date.
        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "accept-code-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"userAccountCreatedAt\":\"2020-01-01T00:00:00Z\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"))
                .andExpect(jsonPath("$.inviteeUserId").value(USER_ID.toString()));

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "accept-code-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"));

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "accept-code-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACCEPTED"));

        when(inviteService.acceptInvite("auth-down", USER_ID, "org-42", "EU"))
                .thenThrow(Status.UNAVAILABLE
                        .withDescription("Auth service is unavailable")
                        .asRuntimeException());

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "auth-down"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value(503));

        when(inviteService.acceptInvite("unknown-user", USER_ID, "org-42", "EU"))
                .thenThrow(Status.NOT_FOUND
                        .withDescription("User account not found")
                        .asRuntimeException());

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "unknown-user"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        when(inviteService.acceptInvite("already-member", USER_ID, "org-42", "EU"))
                .thenThrow(Status.ALREADY_EXISTS
                        .withDescription("User is already a member of group: " + groupId)
                        .asRuntimeException());

        mockMvc.perform(post("/api/invites/{tokenOrId}/accept", "already-member"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));
    }

    @Test
    void declineInviteValidatesAuthAndReturnsDeclinedOrError() throws Exception {
        UUID groupId = UUID.randomUUID();
        UUID inviteId = UUID.randomUUID();

        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", inviteId))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(USER_ID);
        InviteResponse declined = new InviteResponse(
                inviteId,
                groupId,
                "Book Club",
                UUID.randomUUID(),
                USER_ID,
                "user@example.com",
                InviteChannel.EMAIL,
                "decline-code-1",
                InviteStatus.DECLINED,
                FIXED_NOW.plusSeconds(3600),
                FIXED_NOW.minusSeconds(60)
        );
        when(inviteService.declineInvite(inviteId.toString(), USER_ID)).thenReturn(declined);

        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", inviteId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DECLINED"));

        when(inviteService.declineInvite("wrong-user", USER_ID))
                .thenThrow(Status.PERMISSION_DENIED
                        .withDescription("Only the intended recipient can decline this invite")
                        .asRuntimeException());

        mockMvc.perform(post("/api/invites/{tokenOrId}/decline", "wrong-user"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
    }

    private static void authenticate(UUID userId) {
        CurrentUser principal = new CurrentUser(userId, "USER", "EU");
        var auth = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);
    }
}
