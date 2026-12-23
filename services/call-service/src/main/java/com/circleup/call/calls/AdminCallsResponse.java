package com.circleup.call.calls;

import java.util.List;

/**
 * Response of {@code GET /api/v1/admin/calls/active}.
 *
 * @param items the newest open calls, at most the limit asked for
 * @param total how many calls are open in all; more than {@code items.size()} when the list was cut
 */
public record AdminCallsResponse(List<AdminCallDto> items, long total) {
}
