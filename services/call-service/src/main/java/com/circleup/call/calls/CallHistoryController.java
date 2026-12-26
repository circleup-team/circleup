package com.circleup.call.calls;

import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The caller's own calls. 404 with FEATURE_CALL_HISTORY off. */
@RestController
@RequestMapping("/api/v1/calls/history")
public class CallHistoryController {

    static final int MAX_LIMIT = 100;

    private final CallHistoryStore store;
    private final boolean enabled;

    public CallHistoryController(
            CallHistoryStore store,
            @Value("${FEATURE_CALL_HISTORY:true}") boolean enabled
    ) {
        this.store = store;
        this.enabled = enabled;
    }

    /**
     * Calls the caller started, joined, declined or missed, newest first.
     *
     * @param before ID of the last call of the previous page
     * @param limit  brought into 1 to {@value #MAX_LIMIT}
     */
    @GetMapping
    public CallHistoryResponse list(
            @AuthenticationPrincipal CurrentUser user,
            @RequestParam(required = false) UUID before,
            @RequestParam(defaultValue = "30") int limit
    ) {
        if (!enabled) {
            throw new CallException(Reason.NOT_FOUND, "Call history is switched off");
        }
        int size = Math.clamp(limit, 1, MAX_LIMIT);
        List<CallHistoryItemDto> found = store.findByUser(user.userId(), before, size + 1);
        boolean hasMore = found.size() > size;
        return new CallHistoryResponse(hasMore ? found.subList(0, size) : found, hasMore);
    }
}
