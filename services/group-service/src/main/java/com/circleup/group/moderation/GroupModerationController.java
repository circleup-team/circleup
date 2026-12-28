package com.circleup.group.moderation;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupMemberResponse;
import io.grpc.Status;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Owner-only moderation endpoints: bans (#9), join requests (#4), and member chat mutes (#7).
 */
@RestController
@RequestMapping("/api/groups")
public class GroupModerationController {

    private final GroupModerationService moderationService;

    public GroupModerationController(GroupModerationService moderationService) {
        this.moderationService = Objects.requireNonNull(moderationService, "moderationService must not be null");
    }

    @GetMapping("/{groupId}/bans")
    public List<GroupBanDto> listBans(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.listBans(groupId, requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/bans/{userId}")
    public GroupBanDto banMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @Valid @RequestBody(required = false) BanMemberRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.banMember(
                groupId,
                userId,
                request == null ? null : request.reason(),
                requireActorId(currentUser)
        );
    }

    @DeleteMapping("/{groupId}/bans/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unbanMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        moderationService.unbanMember(groupId, userId, requireActorId(currentUser));
    }

    @GetMapping("/{groupId}/join-requests")
    public List<GroupJoinRequestDto> listJoinRequests(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.listJoinRequests(groupId, requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/join-requests/{requestId}/approve")
    public GroupJoinRequestDto approveJoinRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID requestId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.approveJoinRequest(groupId, requestId, requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/join-requests/{requestId}/reject")
    public GroupJoinRequestDto rejectJoinRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID requestId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.rejectJoinRequest(groupId, requestId, requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/members/{userId}/mute")
    public GroupMemberResponse muteMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @RequestBody MuteMemberRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return moderationService.muteMember(groupId, userId, request, requireActorId(currentUser));
    }

    @DeleteMapping("/{groupId}/members/{userId}/mute")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unmuteMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        moderationService.unmuteMember(groupId, userId, requireActorId(currentUser));
    }

    private static UUID requireActorId(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED
                    .withDescription("Authenticated user is required")
                    .asRuntimeException();
        }
        return currentUser.userId();
    }
}
