package com.circleup.auth.controller;

import com.circleup.auth.dto.PagedResponse;
import com.circleup.auth.dto.UpdateUserRoleRequest;
import com.circleup.auth.dto.UpdateUserStatusRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.service.UserService;
import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Admin-only REST endpoints for listing users, blocking/unblocking accounts, and changing roles
 * (FR-AUTH-08).
 */
@RestController
@RequestMapping("/api/v1/admin/users")
@PreAuthorize("hasRole('ADMIN')")
public class AdminUserController {

    private final UserService userService;

    public AdminUserController(UserService userService) {
        this.userService = Objects.requireNonNull(userService, "userService must not be null");
    }

    @GetMapping
    public ResponseEntity<PagedResponse<UserSummaryDto>> listUsers(
            @RequestParam(value = "q", required = false) String query,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size
    ) {
        return ResponseEntity.ok(userService.listUsers(query, page, size));
    }

    @PatchMapping("/{userId}/status")
    public ResponseEntity<UserSummaryDto> updateUserStatus(
            @AuthenticationPrincipal CurrentUser currentUser,
            @PathVariable String userId,
            @Valid @RequestBody UpdateUserStatusRequest request
    ) {
        return ResponseEntity.ok(userService.updateUserStatus(currentUser.userId(), userId, request));
    }

    @PatchMapping("/{userId}/role")
    public ResponseEntity<UserSummaryDto> updateUserRole(
            @AuthenticationPrincipal CurrentUser currentUser,
            @PathVariable String userId,
            @Valid @RequestBody UpdateUserRoleRequest request
    ) {
        return ResponseEntity.ok(userService.updateUserRole(currentUser.userId(), userId, request));
    }
}
