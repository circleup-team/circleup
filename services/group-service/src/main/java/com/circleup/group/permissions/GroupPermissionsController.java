package com.circleup.group.permissions;

import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for reading and updating per-group owner permissions (#5).
 */
@RestController
@RequestMapping("/api/groups")
public class GroupPermissionsController {

    private final GroupPermissionsService permissionsService;

    public GroupPermissionsController(GroupPermissionsService permissionsService) {
        this.permissionsService = Objects.requireNonNull(
                permissionsService,
                "permissionsService must not be null"
        );
    }

    @GetMapping("/{groupId}/permissions")
    public GroupPermissionsDto getPermissions(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return permissionsService.getPermissions(groupId, requireActorId(currentUser));
    }

    @PutMapping("/{groupId}/permissions")
    public GroupPermissionsDto replacePermissions(
            @PathVariable UUID groupId,
            @RequestBody UpdateGroupPermissionsRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return permissionsService.updatePermissions(groupId, request, requireActorId(currentUser));
    }

    @PatchMapping("/{groupId}/permissions")
    public GroupPermissionsDto patchPermissions(
            @PathVariable UUID groupId,
            @RequestBody UpdateGroupPermissionsRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return permissionsService.updatePermissions(groupId, request, requireActorId(currentUser));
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
