package com.circleup.group.settings;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupMemberRepository;
import io.grpc.Status;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Muting and archiving groups, for the caller only. 404 with FEATURE_GROUP_MUTE_ARCHIVE off.
 */
@RestController
@RequestMapping("/api/groups")
public class GroupSettingsController {

    private final GroupSettingsStore store;
    private final GroupMemberRepository members;
    private final boolean enabled;

    public GroupSettingsController(
            GroupSettingsStore store,
            GroupMemberRepository members,
            @Value("${FEATURE_GROUP_MUTE_ARCHIVE:true}") boolean enabled
    ) {
        this.store = store;
        this.members = members;
        this.enabled = enabled;
    }

    /** Only the groups that are muted or archived; every other group is neither. */
    @GetMapping("/settings")
    public List<GroupSettingsResponse> list(@AuthenticationPrincipal CurrentUser currentUser) {
        requireEnabled();
        return store.findByUser(requireUser(currentUser));
    }

    /** 403 for a group the caller is not a member of. */
    @PatchMapping("/{groupId}/settings")
    public GroupSettingsResponse update(
            @PathVariable UUID groupId,
            @RequestBody UpdateGroupSettingsRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        requireEnabled();
        UUID userId = requireUser(currentUser);
        if (request.muted() == null && request.archived() == null) {
            throw new IllegalArgumentException("Send muted, archived or both");
        }
        if (!members.existsByGroupIdAndUserId(groupId, userId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("You are not a member of this group")
                    .asRuntimeException();
        }
        return store.update(groupId, userId, request.muted(), request.archived());
    }

    private void requireEnabled() {
        if (!enabled) {
            throw Status.NOT_FOUND.withDescription("Muting and archiving are switched off").asRuntimeException();
        }
    }

    private static UUID requireUser(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED.withDescription("Authenticated user is required").asRuntimeException();
        }
        return currentUser.userId();
    }
}
