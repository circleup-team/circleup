package com.circleup.auth.controller;

import com.circleup.auth.dto.ChangePasswordRequest;
import com.circleup.auth.dto.MessageResponse;
import com.circleup.auth.dto.PublicUserProfileDto;
import com.circleup.auth.dto.SessionDto;
import com.circleup.auth.dto.UpdateProfileRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.service.UserService;
import com.circleup.auth.service.UserSessionService;
import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for own-profile management, password changes, public profiles, and exact user
 * search (FR-AUTH-06, FR-AUTH-07).
 */
@RestController
@RequestMapping("/api/v1/users")
public class UserController {

    private final UserService userService;
    private final UserSessionService userSessions;

    public UserController(UserService userService, UserSessionService userSessions) {
        this.userSessions = Objects.requireNonNull(userSessions, "userSessions must not be null");
        this.userService = Objects.requireNonNull(userService, "userService must not be null");
    }

    @GetMapping("/me")
    public ResponseEntity<UserSummaryDto> getMyProfile(@AuthenticationPrincipal CurrentUser currentUser) {
        return ResponseEntity.ok(userService.getMyProfile(currentUser.userId()));
    }

    @PutMapping("/me")
    public ResponseEntity<UserSummaryDto> updateMyProfile(
            @AuthenticationPrincipal CurrentUser currentUser,
            @Valid @RequestBody UpdateProfileRequest request
    ) {
        return ResponseEntity.ok(userService.updateMyProfile(currentUser.userId(), request));
    }

    @PutMapping("/me/password")
    public ResponseEntity<MessageResponse> changePassword(
            @AuthenticationPrincipal CurrentUser currentUser,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorizationHeader,
            @Valid @RequestBody ChangePasswordRequest request
    ) {
        return ResponseEntity.ok(userService.changePassword(currentUser.userId(), authorizationHeader, request));
    }

    /** Where the caller is signed in, the device used last first. */
    @GetMapping("/me/sessions")
    public List<SessionDto> mySessions(
            @AuthenticationPrincipal CurrentUser currentUser,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorizationHeader
    ) {
        return userSessions.list(currentUser.userId(), authorizationHeader);
    }

    /** Signs every other device of the caller out. */
    @DeleteMapping("/me/sessions")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void endOtherSessions(
            @AuthenticationPrincipal CurrentUser currentUser,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorizationHeader
    ) {
        userSessions.endOthers(currentUser.userId(), authorizationHeader);
    }

    @DeleteMapping("/me/sessions/{sessionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void endSession(@AuthenticationPrincipal CurrentUser currentUser, @PathVariable UUID sessionId) {
        userSessions.end(currentUser.userId(), sessionId);
    }

    @GetMapping("/search")
    public ResponseEntity<PublicUserProfileDto> searchUser(
            @RequestParam(value = "email", required = false) String email,
            @RequestParam(value = "phone", required = false) String phone
    ) {
        return ResponseEntity.ok(userService.searchUser(email, phone));
    }

    @GetMapping("/{userId}")
    public ResponseEntity<PublicUserProfileDto> getPublicProfile(@PathVariable String userId) {
        return ResponseEntity.ok(userService.getPublicProfile(userId));
    }
}
