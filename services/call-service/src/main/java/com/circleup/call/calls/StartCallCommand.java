package com.circleup.call.calls;

import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * Everything {@link CallService#startCall} needs, whether the call came from the REST API or from
 * the {@code StartCall} gRPC method.
 *
 * @param eventId the event the call is for; null if none
 * @param region  region of {@code startedBy}; selects the rules with {@code orgId}
 * @param orgId   organisation of {@code startedBy}; null if none
 * @param memberIds the members to ring; null for every member
 * @throws IllegalArgumentException if a required value is missing
 */
public record StartCallCommand(
        UUID groupId,
        UUID startedBy,
        CallType type,
        UUID eventId,
        String region,
        String orgId,
        List<UUID> memberIds
) {

    public StartCallCommand {
        if (groupId == null) {
            throw new IllegalArgumentException("groupId is required");
        }
        if (startedBy == null) {
            throw new IllegalArgumentException("startedBy is required");
        }
        if (type == null) {
            throw new IllegalArgumentException("type is required");
        }
        if (region == null || region.isBlank()) {
            throw new IllegalArgumentException("region is required");
        }
        region = region.trim();
        orgId = (orgId == null || orgId.isBlank()) ? null : orgId.trim();
        memberIds = memberIds == null ? null : List.copyOf(memberIds);
    }

    /** A call that rings every member. */
    public StartCallCommand(UUID groupId, UUID startedBy, CallType type, UUID eventId, String region, String orgId) {
        this(groupId, startedBy, type, eventId, region, orgId, null);
    }

    /** A call the user starts from the group screen. */
    public static StartCallCommand byUser(CurrentUser user, UUID groupId, StartCallRequest request) {
        Objects.requireNonNull(user, "user must not be null");
        return new StartCallCommand(groupId, user.userId(), request.type(), null, user.region(), user.orgId(),
                request.memberIds());
    }
}
