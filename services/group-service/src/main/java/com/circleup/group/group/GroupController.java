package com.circleup.group.group;

import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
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
    private static final int MAX_SEARCH_LENGTH = 120;
    private static final Map<String, String> ALLOWED_SORT_FIELDS = Map.of(
            "createdat", "createdAt",
            "created_at", "createdAt",
            "updatedat", "updatedAt",
            "updated_at", "updatedAt",
            "name", "name"
    );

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
            @RequestParam(defaultValue = "updatedAt") String sortBy,
            @RequestParam(defaultValue = "desc") String sortDir,
            @RequestParam(required = false) String search,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }

        String resolvedSortField = resolveSortField(sortBy);
        Sort.Direction direction = resolveSortDirection(sortDir);
        PageRequest pageRequest = PageRequest.of(page, size, Sort.by(direction, resolvedSortField));
        UUID actorId = requireActorId(currentUser);

        if (search == null || search.isBlank()) {
            return PagedResponse.from(groupService.listGroups(actorId, pageRequest));
        }

        String trimmedSearch = search.trim();
        if (trimmedSearch.length() > MAX_SEARCH_LENGTH) {
            throw new IllegalArgumentException("search must not exceed " + MAX_SEARCH_LENGTH + " characters");
        }
        return PagedResponse.from(groupService.listGroups(actorId, trimmedSearch, pageRequest));
    }

    @GetMapping("/contacts")
    public List<ContactResponse> listContacts(@AuthenticationPrincipal CurrentUser currentUser) {
        return groupService.listContacts(requireActorId(currentUser));
    }

    @GetMapping("/{groupId}")
    public GroupResponse getGroup(@PathVariable UUID groupId) {
        return groupService.getGroup(groupId);
    }

    @GetMapping("/{groupId}/members")
    public List<GroupMemberResponse> listMembers(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.listMembers(groupId, requireActorId(currentUser));
    }

    @PutMapping("/{groupId}")
    public GroupResponse replaceGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody UpdateGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        if (request.name() == null || request.name().isBlank()) {
            throw new IllegalArgumentException("name is required for PUT");
        }
        return groupService.updateGroup(groupId, request, requireActorId(currentUser));
    }

    @PatchMapping("/{groupId}")
    public GroupResponse patchGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody UpdateGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.updateGroup(groupId, request, requireActorId(currentUser));
    }

    @PutMapping("/{groupId}/avatar")
    public GroupResponse updateGroupAvatar(
            @PathVariable UUID groupId,
            @Valid @RequestBody UpdateGroupAvatarRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.updateGroupAvatar(groupId, request, requireActorId(currentUser));
    }

    @DeleteMapping("/{groupId}/avatar")
    public GroupResponse deleteGroupAvatar(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.updateGroupAvatar(groupId, new UpdateGroupAvatarRequest(null), requireActorId(currentUser));
    }

    @DeleteMapping("/{groupId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        groupService.deleteGroup(groupId, requireActorId(currentUser));
    }

    @DeleteMapping("/{groupId}/members/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        groupService.removeMember(groupId, userId, requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/transfer")
    public GroupResponse transferOwnership(
            @PathVariable UUID groupId,
            @Valid @RequestBody TransferOwnershipRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return groupService.transferOwnership(groupId, request.newOwnerId(), requireActorId(currentUser));
    }

    @PostMapping("/{groupId}/leave")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void leaveGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        groupService.leaveGroup(groupId, requireActorId(currentUser));
    }

    private static String resolveSortField(String sortBy) {
        if (sortBy == null || sortBy.isBlank()) {
            throw new IllegalArgumentException("sortBy must not be blank");
        }
        String normalized = sortBy.trim().toLowerCase(Locale.ROOT);
        String resolved = ALLOWED_SORT_FIELDS.get(normalized);
        if (resolved == null) {
            throw new IllegalArgumentException(
                    "Unsupported sortBy '" + sortBy + "'. Allowed values: createdAt, updatedAt, name"
            );
        }
        return resolved;
    }

    private static Sort.Direction resolveSortDirection(String sortDir) {
        if (sortDir == null || sortDir.isBlank()) {
            throw new IllegalArgumentException("sortDir must not be blank");
        }
        String normalized = sortDir.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "asc" -> Sort.Direction.ASC;
            case "desc" -> Sort.Direction.DESC;
            default -> throw new IllegalArgumentException(
                    "Unsupported sortDir '" + sortDir + "'. Allowed values: asc, desc"
            );
        };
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
