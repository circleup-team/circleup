package com.circleup.group.notifications;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.PagedResponse;
import io.grpc.Status;
import java.util.Objects;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for listing the authenticated user's notifications and marking them as read.
 */
@RestController
@RequestMapping({"/api/notifications", "/api/v1/notifications"})
public class NotificationController {

    private static final int MAX_PAGE_SIZE = 100;

    private final NotificationService notificationService;

    public NotificationController(NotificationService notificationService) {
        this.notificationService = Objects.requireNonNull(
                notificationService,
                "notificationService must not be null"
        );
    }

    @GetMapping
    public PagedResponse<NotificationResponse> listMyNotifications(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(defaultValue = "false") boolean unreadOnly,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }
        return PagedResponse.from(notificationService.listNotifications(
                requireActorId(currentUser),
                unreadOnly,
                PageRequest.of(page, size)
        ));
    }

    @GetMapping("/unread-count")
    public UnreadCountResponse getUnreadCount(@AuthenticationPrincipal CurrentUser currentUser) {
        return new UnreadCountResponse(notificationService.getUnreadCount(requireActorId(currentUser)));
    }

    @PostMapping("/{notificationId}/read")
    public NotificationResponse markAsReadPost(
            @PathVariable UUID notificationId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return notificationService.markAsRead(notificationId, requireActorId(currentUser));
    }

    @PatchMapping("/{notificationId}/read")
    public NotificationResponse markAsReadPatch(
            @PathVariable UUID notificationId,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return notificationService.markAsRead(notificationId, requireActorId(currentUser));
    }

    @PostMapping("/read-all")
    public MarkAllReadResponse markAllAsRead(@AuthenticationPrincipal CurrentUser currentUser) {
        return new MarkAllReadResponse(notificationService.markAllAsRead(requireActorId(currentUser)));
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
