package com.circleup.auth.dto;

import java.util.List;

/**
 * Standard CircleUp paginated response contract ({@code items}, {@code page}, {@code size}, {@code total}).
 */
public record PagedResponse<T>(
        List<T> items,
        int page,
        int size,
        long total
) {
}
