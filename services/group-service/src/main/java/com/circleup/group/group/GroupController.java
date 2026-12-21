package com.circleup.group.group;

import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import jakarta.validation.Valid;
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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for core group CRUD operations.
 */
@RestController
@RequestMapping("/api/groups")
public class GroupController {

    private static final int MAX_PAGE_SIZE = 100;

    private final GroupService groupService;

    public GroupController(GroupService groupService) {
        this.groupService = Objects.requireNonNull(groupService, "groupService must not be null");
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public GroupResponse createGroup(
            @Valid @RequestBody CreateGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.createGroup(request, requireActorId(currentUser));
    }

    @GetMapping
    public PagedResponse<GroupResponse> listGroups(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, size));
        PageRequest pageRequest = PageRequest.of(
                safePage,
                safeSize,
                Sort.by(Sort.Direction.DESC, "updatedAt")
        );
        return PagedResponse.from(groupService.listGroups(requireActorId(currentUser), pageRequest));
    }

    @GetMapping("/{groupId}")
    public GroupResponse getGroup(@PathVariable UUID groupId) {
        return groupService.getGroup(groupId);
    }

    @RequestMapping(value = "/{groupId}", method = {RequestMethod.PUT, RequestMethod.PATCH})
    public GroupResponse updateGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody UpdateGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.updateGroup(groupId, request, requireActorId(currentUser));
    }

    @DeleteMapping("/{groupId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        groupService.deleteGroup(groupId, requireActorId(currentUser));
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
