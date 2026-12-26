package com.circleup.call.calls;

import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;

/**
 * Remembers who a new call rang, so that a missed call shows in their history. Best effort: the
 * call stands without it. With FEATURE_CALL_HISTORY off, only rings to chosen members are kept.
 */
@Component
public class CallRingRecorder {

    private static final Logger log = LoggerFactory.getLogger(CallRingRecorder.class);

    private final GroupServiceClient groupService;
    private final CallRingStore store;
    private final boolean enabled;

    public CallRingRecorder(
            GroupServiceClient groupService,
            CallRingStore store,
            @Value("${FEATURE_CALL_HISTORY:true}") boolean enabled
    ) {
        this.groupService = groupService;
        this.store = store;
        this.enabled = enabled;
    }

    /** The caller chose whom to ring: they decide when "everyone" has declined. */
    public void callStarted(CallEntity call, Collection<UUID> chosen) {
        try {
            store.save(call.getId(), chosen, call.getStartedAt());
        } catch (DataAccessException ex) {
            log.warn("Could not record who call {} rang", call.getId(), ex);
        }
    }

    public void callStarted(CallEntity call) {
        if (!enabled) {
            return;
        }
        if (call.isDirect()) {
            try {
                if (call.getTargetUserId() != null) {
                    store.save(call.getId(), List.of(call.getTargetUserId()), call.getStartedAt());
                }
            } catch (DataAccessException ex) {
                log.warn("Could not record direct ring for call {}", call.getId(), ex);
            }
            return;
        }
        UUID groupId = call.getGroupId();
        try {
            store.save(call.getId(), groupService.getMemberIds(groupId).stream()
                    .filter(member -> !member.equals(call.getStartedBy()))
                    .toList(), call.getStartedAt());
        } catch (GroupServiceException | DataAccessException ex) {
            log.warn("Could not record who call {} rang in group {}", call.getId(), groupId, ex);
        }
    }
}
