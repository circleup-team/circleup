package com.circleup.location.service;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.*;
import com.circleup.location.grpc.client.GroupClient;
import com.circleup.location.repository.*;
import com.circleup.location.rules.LocationRuleService;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ShareService {
    public record Share(UUID id, UUID groupId, ShareType type, Instant startedAt, Instant expiresAt) {
        static Share of(LocationShareEntity row) {
            return new Share(row.getId(), row.getGroupId(), row.getType(), row.getStartedAt(), row.getExpiresAt());
        }
    }

    private final LocationShareRepository shares;
    private final PinRepository pins;
    private final GroupClient groups;
    private final LocationRuleService rules;
    private final SessionCache cache;
    private final Clock clock;
    private final ApplicationEventPublisher events;

    public ShareService(LocationShareRepository shares, PinRepository pins, GroupClient groups,
                        LocationRuleService rules, SessionCache cache, Clock clock, ApplicationEventPublisher events) {
        this.shares = shares;
        this.pins = pins;
        this.groups = groups;
        this.rules = rules;
        this.cache = cache;
        this.clock = clock;
        this.events = events;
    }

    private void requireMember(CurrentUser user, UUID group) {
        if (!groups.isMember(group, user.userId())) throw new AccessDeniedException("Membership required");
    }

    @Transactional
    public Share start(CurrentUser user, UUID group, int minutes) {
        rules.lockPolicy();
        requireMember(user, group);
        rules.validateDuration(user.orgId(), user.region(), minutes);
        shares.findByUserIdAndGroupIdAndTypeAndActiveTrue(user.userId(), group, ShareType.LIVE).ifPresent(old -> {
            if (old.getExpiresAt().isAfter(clock.instant())) throw new ResponseStatusException(HttpStatus.CONFLICT);
            end(old);
            shares.flush(); // Hibernate otherwise orders the replacement INSERT before the UPDATE.
        });
        Instant now = clock.instant();
        var row = new LocationShareEntity(user.userId(), group, ShareType.LIVE, now, now.plus(minutes, ChronoUnit.MINUTES));
        try {
            shares.saveAndFlush(row);
        } catch (DataIntegrityViolationException ex) {
            if (ex.getMostSpecificCause() instanceof java.sql.SQLException sql && "23505".equals(sql.getSQLState())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT);
            }
            throw ex;
        }
        cache.register(row.getId(), row.getExpiresAt());
        events.publishEvent(new LocationShared(row.getId(), group, user.userId(), user.orgId(), user.region(),
                ShareType.LIVE, minutes, null));
        return Share.of(row);
    }

    @Transactional
    public Share pin(CurrentUser user, UUID group, double lat, double lng, String label) {
        rules.lockPolicy();
        requireMember(user, group);
        rules.requireEnabled(user.orgId(), user.region());
        var row = shares.save(new LocationShareEntity(user.userId(), group, ShareType.PIN, clock.instant(), null));
        pins.save(new PinEntity(row, lat, lng, label));
        events.publishEvent(new LocationShared(row.getId(), group, user.userId(), user.orgId(), user.region(),
                ShareType.PIN, null, label));
        return Share.of(row);
    }

    public List<Share> mine(CurrentUser user) {
        rules.requireEnabled(user.orgId(), user.region());
        var membership = new HashMap<UUID, Boolean>();
        return shares.findByUserIdAndActiveTrue(user.userId()).stream()
                .filter(row -> membership.computeIfAbsent(row.getGroupId(), id -> groups.isMember(id, user.userId())))
                .filter(row -> row.getType() == ShareType.PIN || row.getExpiresAt().isAfter(clock.instant()))
                .map(Share::of).toList();
    }

    /** Ends a share of the user. A pin can also be deleted by the owner and the admins of its group. */
    @Transactional
    public void stop(CurrentUser user, UUID id, ShareType type) {
        var row = shares.findByIdAndUserIdAndType(id, user.userId(), type)
                .or(() -> type == ShareType.PIN ? pinToModerate(user, id) : Optional.empty())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!row.isActive()) return;
        end(row);
    }

    private Optional<LocationShareEntity> pinToModerate(CurrentUser user, UUID id) {
        return shares.findByIdAndType(id, ShareType.PIN)
                .filter(row -> groups.isAdmin(row.getGroupId(), user.userId()));
    }

    /**
     * Ends the active live shares and pins of a group: those of one user when they leave or are
     * removed, or everyone's when the group is deleted ({@code user} null). Called by Group Service
     * through the StopUserShares RPC.
     *
     * @return how many shares were ended
     */
    @Transactional
    public int stopGroupShares(UUID group, UUID user) {
        Objects.requireNonNull(group, "group must not be null");
        return stopGroup(group, user).count();
    }

    public record Stopped(int count, Instant at) {}

    @Transactional
    public Stopped stopGroup(UUID group, UUID owner) {
        // Serialize group cleanup against in-flight starts, including new rows.
        rules.lockForCleanup();
        var rows = shares.findByGroupIdAndActiveTrueOrderById(group);
        return terminate(rows, row -> owner == null || owner.equals(row.getUserId()));
    }

    Stopped terminate(List<LocationShareEntity> rows, java.util.function.Predicate<LocationShareEntity> affected) {
        Instant now = clock.instant();
        int count = 0;
        for (var row : rows) {
            if (row.isActive() && affected.test(row)) {
                end(row, now);
                count++;
            }
        }
        return new Stopped(count, now);
    }

    private void end(LocationShareEntity row) { end(row, clock.instant()); }

    private void end(LocationShareEntity row, Instant at) {
        if (row.getType() == ShareType.PIN) pins.deleteById(row.getId());
        row.stop(at);
        events.publishEvent(new ShareEnded(row.getId(), row.getGroupId(), row.getUserId(), row.getStoppedAt()));
    }

    @Transactional
    public int expireBatch() {
        var expired = shares.lockExpired(clock.instant());
        expired.forEach(this::end);
        return expired.size();
    }
}
