package com.circleup.group.admin;

import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.util.Objects;
import java.util.UUID;

/**
 * Shared validation and admin authorization helpers for admin controllers.
 */
public final class AdminControllerSupport {

    public static final int MAX_PAGE_SIZE = 100;

    private AdminControllerSupport() {
    }

    public static UUID requireAdminActorId(CurrentUser currentUser) {
        if (currentUser == null) {
            throw Status.UNAUTHENTICATED
                    .withDescription("Authenticated user is required")
                    .asRuntimeException();
        }
        if (!currentUser.isAdmin()) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Admin role required")
                    .asRuntimeException();
        }
        return Objects.requireNonNull(currentUser.userId(), "userId must not be null");
    }

    public static void validatePagination(int page, int size) {
        if (page < 0) {
            throw new IllegalArgumentException("page must be greater than or equal to 0");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("size must be between 1 and " + MAX_PAGE_SIZE);
        }
    }
}
