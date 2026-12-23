package com.circleup.group.admin;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.PagedResponse;
import jakarta.validation.Valid;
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
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Admin REST endpoints for inspecting, searching, freezing/unfreezing, and deleting groups
 * (FR-GRP-12).
 */
@RestController
@RequestMapping({"/api/admin/groups", "/api/v1/admin/groups"})
public class AdminGroupController {

    private static final Map<String, String> ALLOWED_SORT_FIELDS = Map.of(
            "createdat", "createdAt",
            "created_at", "createdAt",
            "updatedat", "updatedAt",
            "updated_at", "updatedAt",
            "name", "name"
    );

    private final AdminGroupService adminGroupService;

    public AdminGroupController(AdminGroupService adminGroupService) {
        this.adminGroupService = Objects.requireNonNull(adminGroupService, "adminGroupService must not be null");
    }

    @GetMapping
    public PagedResponse<AdminGroupResponse> listGroups(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(defaultValue = "updatedAt") String sortBy,
            @RequestParam(defaultValue = "desc") String sortDir,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) Boolean frozen,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        AdminControllerSupport.requireAdminActorId(currentUser);
        AdminControllerSupport.validatePagination(page, size);
        String resolvedSortField = resolveSortField(sortBy);
        Sort.Direction direction = resolveSortDirection(sortDir);
        PageRequest pageRequest = PageRequest.of(page, size, Sort.by(direction, resolvedSortField));
        return PagedResponse.from(adminGroupService.listGroups(search, frozen, pageRequest));
    }

    @GetMapping("/{groupId}")
    public AdminGroupResponse getGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        AdminControllerSupport.requireAdminActorId(currentUser);
        return adminGroupService.getGroup(groupId);
    }

    @PatchMapping("/{groupId}/freeze")
    public AdminGroupResponse patchFreezeGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody(required = false) FreezeGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return adminGroupService.freezeGroup(groupId, request == null ? null : request.reason(), adminId);
    }

    @PutMapping("/{groupId}/freeze")
    public AdminGroupResponse putFreezeGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody(required = false) FreezeGroupRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return adminGroupService.freezeGroup(groupId, request == null ? null : request.reason(), adminId);
    }

    @PatchMapping("/{groupId}/unfreeze")
    public AdminGroupResponse patchUnfreezeGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return adminGroupService.unfreezeGroup(groupId, adminId);
    }

    @PutMapping("/{groupId}/unfreeze")
    public AdminGroupResponse putUnfreezeGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        return adminGroupService.unfreezeGroup(groupId, adminId);
    }

    @DeleteMapping("/{groupId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID adminId = AdminControllerSupport.requireAdminActorId(currentUser);
        adminGroupService.deleteGroup(groupId, adminId);
    }

    private static String resolveSortField(String sortBy) {
        if (sortBy == null || sortBy.isBlank()) {
            throw new IllegalArgumentException("sortBy must not be blank");
        }
        String resolved = ALLOWED_SORT_FIELDS.get(sortBy.trim().toLowerCase(Locale.ROOT));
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
        return switch (sortDir.trim().toLowerCase(Locale.ROOT)) {
            case "asc" -> Sort.Direction.ASC;
            case "desc" -> Sort.Direction.DESC;
            default -> throw new IllegalArgumentException(
                    "Unsupported sortDir '" + sortDir + "'. Allowed values: asc, desc"
            );
        };
    }
}
