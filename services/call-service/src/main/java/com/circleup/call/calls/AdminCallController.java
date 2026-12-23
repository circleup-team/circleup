package com.circleup.call.calls;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Calls across all groups, for the admin portal. {@code SecurityConfigBase} limits
 * {@code /api/v1/admin/**} to admins, and APISIX's {@code call-admin} route checks the role too.
 */
@RestController
@RequestMapping("/api/v1/admin/calls")
public class AdminCallController {

    private final CallService callService;

    public AdminCallController(CallService callService) {
        this.callService = callService;
    }

    /**
     * Every ringing or active call, newest first, with who is in it now.
     *
     * @param limit how many calls to return; values outside 1 to {@value CallService#MAX_ADMIN_CALLS}
     *              are brought into that range
     */
    @GetMapping("/active")
    public AdminCallsResponse listActiveCalls(
            @RequestParam(defaultValue = "" + CallService.DEFAULT_ADMIN_CALLS) int limit
    ) {
        return callService.listOpenCalls(limit);
    }
}
