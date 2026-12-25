package com.circleup.group.blocks;

import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Caller-scoped endpoints to list, check, block, and unblock users silently. Returns 404 when
 * {@code FEATURE_USER_BLOCKS} is switched off.
 */
@RestController
@RequestMapping("/api/v1/blocks")
public class UserBlockController {

    private final UserBlockService blockService;
    private final boolean enabled;

    public UserBlockController(
            UserBlockService blockService,
            @Value("${FEATURE_USER_BLOCKS:true}") boolean enabled
    ) {
        this.blockService = Objects.requireNonNull(blockService, "blockService must not be null");
        this.enabled = enabled;
    }

    @GetMapping
    public List<BlockedUserResponse> listBlockedUsers(@AuthenticationPrincipal CurrentUser currentUser) {
        requireEnabled();
        return blockService.listBlockedUsers(requireUser(currentUser));
    }

    @GetMapping("/{targetUserId}/status")
    public BlockStatusResponse getStatus(
            @PathVariable UUID targetUserId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        requireEnabled();
        return new BlockStatusResponse(blockService.isBlockedBy(requireUser(currentUser), targetUserId));
    }

    @PostMapping("/{targetUserId}")
    public ResponseEntity<BlockStatusResponse> blockUser(
            @PathVariable UUID targetUserId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        requireEnabled();
        boolean created = blockService.blockUser(requireUser(currentUser), targetUserId);
        return ResponseEntity.status(created ? HttpStatus.CREATED : HttpStatus.OK)
                .body(new BlockStatusResponse(true));
    }

    @DeleteMapping("/{targetUserId}")
    public BlockStatusResponse unblockUser(
            @PathVariable UUID targetUserId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        requireEnabled();
        blockService.unblockUser(requireUser(currentUser), targetUserId);
        return new BlockStatusResponse(false);
    }

    private void requireEnabled() {
        if (!enabled) {
            throw Status.NOT_FOUND.withDescription("User blocking is switched off").asRuntimeException();
        }
    }

    private static UUID requireUser(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED.withDescription("Authenticated user is required").asRuntimeException();
        }
        return currentUser.userId();
    }
}
