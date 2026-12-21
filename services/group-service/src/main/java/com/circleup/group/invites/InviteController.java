package com.circleup.group.invites;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.PagedResponse;
import io.grpc.Status;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for creating, previewing, listing, revoking, accepting, and declining group invites.
 */
@RestController
public class InviteController {

    private static final int MAX_PAGE_SIZE = 100;

    private final InviteService inviteService;

    public InviteController(InviteService inviteService) {
        this.inviteService = Objects.requireNonNull(inviteService, "inviteService must not be null");
    }

    @PostMapping("/api/groups/{groupId}/invites")
    @ResponseStatus(HttpStatus.CREATED)
    public InviteResponse createInvite(
            @PathVariable UUID groupId,
            @Valid @RequestBody CreateInviteRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return inviteService.createInvite(groupId, request, requireActorId(currentUser));
    }

    @GetMapping("/api/groups/{groupId}/invites")
    public PagedResponse<InviteResponse> listGroupInvites(
            @PathVariable UUID groupId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) InviteStatus status,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return PagedResponse.from(inviteService.listGroupInvites(
                groupId,
                requireActorId(currentUser),
                status,
                buildPageRequest(page, size)
        ));
    }

    @DeleteMapping("/api/groups/{groupId}/invites/{inviteId}")
    public InviteResponse cancelInvite(
            @PathVariable UUID groupId,
            @PathVariable UUID inviteId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return inviteService.cancelInvite(groupId, inviteId, requireActorId(currentUser));
    }

    @GetMapping("/api/invites")
    public PagedResponse<InviteResponse> listMyInvites(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) InviteStatus status,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return PagedResponse.from(inviteService.listMyInvites(
                requireActorId(currentUser),
                status,
                buildPageRequest(page, size)
        ));
    }

    @GetMapping("/api/invites/{token}")
    public InvitePreviewResponse previewInvite(@PathVariable String token) {
        return inviteService.getInvitePreview(token);
    }

    @PostMapping("/api/invites/{tokenOrId}/accept")
    public InviteResponse acceptInvite(
            @PathVariable String tokenOrId,
            @RequestBody(required = false) AcceptInviteRequest request,
            @RequestHeader(value = "X-User-Created-At", required = false) Instant headerAccountCreatedAt,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        CurrentUser user = requireCurrentUser(currentUser);
        Instant createdAt = request != null && request.userAccountCreatedAt() != null
                ? request.userAccountCreatedAt()
                : headerAccountCreatedAt;
        if (createdAt == null) {
            throw new IllegalArgumentException("userAccountCreatedAt is required");
        }
        return inviteService.acceptInvite(
                tokenOrId,
                user.userId(),
                createdAt,
                user.orgId(),
                user.region()
        );
    }

    @PostMapping("/api/invites/{tokenOrId}/decline")
    public InviteResponse declineInvite(
            @PathVariable String tokenOrId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return inviteService.declineInvite(tokenOrId, requireActorId(currentUser));
    }

    private static PageRequest buildPageRequest(int page, int size) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }
        return PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "createdAt"));
    }

    private static UUID requireActorId(CurrentUser currentUser) {
        return requireCurrentUser(currentUser).userId();
    }

    private static CurrentUser requireCurrentUser(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED
                    .withDescription("Authenticated user is required")
                    .asRuntimeException();
        }
        return currentUser;
    }
}
