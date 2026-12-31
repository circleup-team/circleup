package com.circleup.group.friends;

import com.circleup.common.error.ApiError;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Friends of the signed-in user. 404 when {@code FEATURE_FRIENDS} is switched off. */
@RestController
@RequestMapping("/api/v1/friends")
public class FriendController {

    private final FriendService friends;
    private final FriendStore store;
    private final boolean enabled;

    public FriendController(
            FriendService friends,
            FriendStore store,
            @Value("${FEATURE_FRIENDS:true}") boolean enabled
    ) {
        this.friends = friends;
        this.store = store;
        this.enabled = enabled;
    }

    @GetMapping
    public List<FriendResponse> list(
            @RequestParam(name = "q", required = false) String query,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return friends.friends(user(currentUser), query);
    }

    @DeleteMapping("/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@PathVariable UUID userId, @AuthenticationPrincipal CurrentUser currentUser) {
        friends.remove(user(currentUser), userId);
    }

    @GetMapping("/suggestions")
    public List<FriendSuggestionResponse> suggestions(@AuthenticationPrincipal CurrentUser currentUser) {
        return friends.suggestions(user(currentUser));
    }

    @GetMapping("/access")
    public List<FriendAccessResponse> access(
            @RequestParam List<UUID> userIds,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return friends.access(user(currentUser), userIds);
    }

    @PostMapping("/requests")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public SendFriendRequestResponse send(
            @RequestBody SendFriendRequest request,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return friends.send(user(currentUser), request);
    }

    @GetMapping("/requests")
    public List<FriendRequestResponse> requests(
            @RequestParam String direction,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        UUID userId = user(currentUser);
        return friends.requests(userId, switch (direction.toLowerCase(Locale.ROOT)) {
            case "incoming" -> FriendRequestDirection.INCOMING;
            case "outgoing" -> FriendRequestDirection.OUTGOING;
            default -> throw new IllegalArgumentException("direction must be incoming or outgoing");
        });
    }

    @PostMapping("/requests/{id}/accept")
    public FriendResponse accept(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser currentUser) {
        return friends.accept(user(currentUser), id);
    }

    @PostMapping("/requests/{id}/decline")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void decline(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser currentUser) {
        friends.decline(user(currentUser), id);
    }

    @DeleteMapping("/requests/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void cancel(@PathVariable UUID id, @AuthenticationPrincipal CurrentUser currentUser) {
        friends.cancel(user(currentUser), id);
    }

    @GetMapping("/onboarding")
    public OnboardingResponse onboarding(@AuthenticationPrincipal CurrentUser currentUser) {
        return new OnboardingResponse(store.onboardingDone(user(currentUser)));
    }

    /** Finished or skipped: the steps after sign-up are not shown again. */
    @PutMapping("/onboarding")
    public OnboardingResponse finishOnboarding(@AuthenticationPrincipal CurrentUser currentUser) {
        store.finishOnboarding(user(currentUser));
        return new OnboardingResponse(true);
    }

    @ExceptionHandler(FriendException.class)
    ResponseEntity<ApiError> refused(FriendException ex, HttpServletRequest request) {
        return ResponseEntity.status(ex.getStatus())
                .body(ApiError.of(ex.getStatus(), ex.getCode(), ex.getMessage(), request.getRequestURI()));
    }

    private UUID user(CurrentUser currentUser) {
        requireEnabled(enabled);
        return requireUser(currentUser);
    }

    static void requireEnabled(boolean enabled) {
        if (!enabled) {
            throw Status.NOT_FOUND.withDescription("Friends are switched off").asRuntimeException();
        }
    }

    static UUID requireUser(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED.withDescription("Authenticated user is required").asRuntimeException();
        }
        return currentUser.userId();
    }
}
