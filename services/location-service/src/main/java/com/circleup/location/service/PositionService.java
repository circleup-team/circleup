package com.circleup.location.service;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.ShareType;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.repository.LocationShareRepository;
import com.circleup.location.rules.LocationRuleService;
import java.time.Clock;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PositionService {
    private final LocationShareRepository shares;
    private final GroupClient groups;
    private final LocationRuleService rules;
    private final PositionStream stream;
    private final Clock clock;

    public PositionService(LocationShareRepository shares, GroupClient groups, LocationRuleService rules,
                           PositionStream stream, Clock clock) {
        this.shares = shares;
        this.groups = groups;
        this.rules = rules;
        this.stream = stream;
        this.clock = clock;
    }

    // Hold the same row lock as stop until the single Redis operation completes.
    @Transactional
    public boolean update(CurrentUser user, UUID id, double lat, double lng) {
        if (!(Math.abs(lat) <= 85.05112878 && Math.abs(lng) <= 180))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        rules.lockPolicy();
        var row = shares.findByIdAndUserIdAndType(id, user.userId(), ShareType.LIVE)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!row.isActive() || !row.getExpiresAt().isAfter(clock.instant()))
            throw new ResponseStatusException(HttpStatus.GONE);
        if (!groups.isMember(row.getGroupId(), user.userId()))
            throw new AccessDeniedException("Membership required");
        var effective = rules.requireEnabled(user.orgId(), user.region());
        return stream.accept(id, row.getGroupId(), user.userId(), lat, lng, effective.minSecondsBetweenUpdates());
    }
}
