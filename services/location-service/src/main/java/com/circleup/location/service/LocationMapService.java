package com.circleup.location.service;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.*;
import com.circleup.location.grpc.client.*;
import com.circleup.location.repository.*;
import com.circleup.location.rules.LocationRuleService;
import com.circleup.proto.auth.v1.UserStatus;
import com.circleup.proto.auth.v1.UserSummary;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.context.event.EventListener;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class LocationMapService {
    public record Marker(UUID shareId, UUID userId, String name, ShareType type, double lat,
                         double lng, String label, Instant expiresAt) {
        @Override public String toString() { return "Marker[redacted]"; }
    }

    private final LocationShareRepository shares;
    private final PinRepository pins;
    private final AuthClient auth;
    private final GroupClient groups;
    private final LocationRuleService rules;
    private final ShareService lifecycle;
    private final StringRedisTemplate redis;
    private final Clock clock;

    public LocationMapService(LocationShareRepository shares, PinRepository pins, AuthClient auth,
                              GroupClient groups, LocationRuleService rules, ShareService lifecycle,
                              StringRedisTemplate redis, Clock clock) {
        this.shares = shares;
        this.pins = pins;
        this.auth = auth;
        this.groups = groups;
        this.rules = rules;
        this.lifecycle = lifecycle;
        this.redis = redis;
        this.clock = clock;
    }

    private boolean enabled(UserSummary profile) {
        return rules.effective(profile.hasOrgId() ? profile.getOrgId() : null, profile.getRegion()).locationEnabled();
    }

    private Map<UUID, UserSummary> profiles(List<LocationShareEntity> rows) {
        return auth.profiles(rows.stream().map(LocationShareEntity::getUserId).collect(Collectors.toSet()));
    }

    // Synchronous with the admin write. A missing scope must not silently bypass cleanup.
    @EventListener
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void enforce(LocationRuleService.EnablementChanged event) {
        var rows = shares.findByActiveTrueOrderById();
        var owners = profiles(rows);
        var disabled = new HashSet<UUID>();
        for (var row : rows) {
            var owner = owners.get(row.getUserId());
            if (owner == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            if (event.appliesTo(owner.hasOrgId() ? owner.getOrgId() : null, owner.getRegion())
                    && !enabled(owner)) disabled.add(row.getUserId());
        }
        lifecycle.terminate(rows, row -> disabled.contains(row.getUserId()));
    }

    @Transactional
    public List<Marker> map(CurrentUser viewer, UUID group) {
        if (!groups.isMember(group, viewer.userId())) throw new AccessDeniedException("Membership required");
        rules.lockPolicy();
        rules.requireEnabled(viewer.orgId(), viewer.region());
        var rows = shares.findByGroupIdAndActiveTrue(group).stream()
                .filter(row -> row.isActive() && group.equals(row.getGroupId()))
                .filter(row -> row.getType() == ShareType.PIN || row.getExpiresAt().isAfter(clock.instant()))
                .toList();
        if (rows.isEmpty()) return List.of();
        var owners = profiles(rows);
        var enabled = new HashMap<UUID, String>();
        owners.forEach((id, owner) -> {
            if (owner.getStatus() == UserStatus.USER_STATUS_ACTIVE && !owner.getName().isBlank() && enabled(owner))
                enabled.put(id, owner.getName());
        });
        var locations = new HashMap<UUID, PinEntity>();
        pins.findByShareGroupIdAndShareActiveTrue(group).forEach(pin -> locations.put(pin.getId(), pin));
        var live = rows.stream().filter(row -> row.getType() == ShareType.LIVE)
                .map(row -> row.getId().toString()).toArray(String[]::new);
        var points = positions(group, live);
        var members = groups.memberIds(group);
        if (!members.contains(viewer.userId().toString())) throw new AccessDeniedException("Membership revoked");
        var result = new ArrayList<Marker>();
        Instant now = clock.instant();
        for (var row : rows) {
            UUID id = row.getId(), user = row.getUserId();
            String name = enabled.get(user);
            if (name == null || !members.contains(user.toString())) continue;
            if (row.getType() == ShareType.PIN) {
                var pin = locations.get(id);
                if (pin != null) result.add(new Marker(id, user, name, ShareType.PIN,
                        pin.getLat(), pin.getLng(), pin.getLabel(), null));
            } else {
                var point = points.get(id.toString());
                if (point != null && row.getExpiresAt().isAfter(now))
                    result.add(new Marker(id, user, name, ShareType.LIVE,
                            point.getY(), point.getX(), null, row.getExpiresAt()));
            }
        }
        return result;
    }

    private Map<String, Point> positions(UUID group, String[] ids) {
        if (ids.length == 0) return Map.of();
        try {
            var points = redis.opsForGeo().position("location:pos:" + group, ids);
            if (points == null || points.size() != ids.length) throw new IllegalStateException();
            var result = new HashMap<String, Point>();
            for (int i = 0; i < ids.length; i++) result.put(ids[i], points.get(i));
            return result;
        } catch (RuntimeException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Positions unavailable");
        }
    }
}
