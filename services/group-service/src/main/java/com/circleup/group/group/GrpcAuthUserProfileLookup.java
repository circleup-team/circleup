package com.circleup.group.group;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUserResponse;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsResponse;
import com.circleup.proto.auth.v1.UserSummary;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * mTLS gRPC client for {@code AuthService} profile lookups ({@link UserProfileLookup}) and
 * authoritative account age queries ({@link UserAccountLookup}), and for finding the account that
 * an invite is addressed to ({@link UserContactLookup}).
 */
@Component
public class GrpcAuthUserProfileLookup 
        implements UserProfileLookup, UserAccountLookup, UserContactLookup, DisposableBean {

    static final int MAX_BATCH_SIZE = 100;
    private static final String SERVICE_NAME = "group-service";
    private static final Logger log = LoggerFactory.getLogger(GrpcAuthUserProfileLookup.class);

    private final String host;
    private final int port;
    private final Duration deadline;
    private final Path certsDir;
    private final Object channelLock = new Object();
    private final AuthServiceGrpc.AuthServiceBlockingStub injectedStub;

    @Value("${FEATURE_PROFILE_PHOTO:true}")
    private boolean profilePhotos = true;

    private volatile MtlsChannelFactory channelFactory;
    private volatile boolean channelFactoryInitAttempted;
    private volatile AuthServiceGrpc.AuthServiceBlockingStub authStub;

    @Autowired
    public GrpcAuthUserProfileLookup(
            @Value("${circleup.certs.dir:/etc/circleup/certs}") String certsDir,
            @Value("${circleup.auth.host:auth-service}") String host,
            @Value("${circleup.auth.port:9081}") int port,
            @Value("${circleup.auth.deadline:PT3S}") Duration deadline
    ) {
        this.certsDir = (certsDir == null || certsDir.isBlank()) ? null : Path.of(certsDir.trim());
        this.host = (host == null || host.isBlank()) ? "auth-service" : host.trim();
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("circleup.auth.port must be between 1 and 65535");
        }
        this.port = port;
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
        if (deadline.isZero() || deadline.isNegative()) {
            throw new IllegalArgumentException("circleup.auth.deadline must be positive");
        }
        this.injectedStub = null;
    }

    GrpcAuthUserProfileLookup(AuthServiceGrpc.AuthServiceBlockingStub authStub, Duration deadline) {
        this.host = "in-process";
        this.port = 9081;
        this.certsDir = null;
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
        this.injectedStub = Objects.requireNonNull(authStub, "authStub must not be null");
    }

    @Override
    public Map<UUID, String> findDisplayNames(Collection<UUID> userIds) {
        return lookUp(userIds, UserSummary::getName);
    }

    /** Asks for nothing with FEATURE_PROFILE_PHOTO off. */
    @Override
    public Map<UUID, String> findAvatarUrls(Collection<UUID> userIds) {
        return profilePhotos ? lookUp(userIds, UserSummary::getAvatarUrl) : Map.of();
    }

    @Override
    public Instant getAccountCreatedAt(UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");
        AuthServiceGrpc.AuthServiceBlockingStub stub = resolveStub();
        if (stub == null) {
            throw Status.UNAVAILABLE
                    .withDescription("Auth service is unavailable")
                    .asRuntimeException();
        }
        try {
            GetUserResponse response = stub
                    .withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS)
                    .getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build());
            if (!response.hasUser()) {
                throw Status.NOT_FOUND
                        .withDescription("User account not found: " + userId)
                        .asRuntimeException();
            }
            UserSummary user = response.getUser();
            if (!user.hasCreatedAt()) {
                throw Status.UNAVAILABLE
                        .withDescription("Auth service did not provide account creation timestamp")
                        .asRuntimeException();
            }
            return Instant.ofEpochSecond(user.getCreatedAt().getSeconds(), user.getCreatedAt().getNanos());
        } catch (StatusRuntimeException ex) {
            Status.Code code = ex.getStatus().getCode();
            if (code == Status.Code.NOT_FOUND
                    || code == Status.Code.INVALID_ARGUMENT
                    || code == Status.Code.PERMISSION_DENIED) {
                throw ex;
            }
            log.warn("AuthService.GetUser failed ({}); rejecting request as unavailable", code);
            throw Status.UNAVAILABLE
                    .withDescription("Auth service is unavailable")
                    .withCause(ex)
                    .asRuntimeException();
        } catch (RuntimeException ex) {
            log.warn("Unexpected error querying AuthService.GetUser: {}", ex.getMessage());
            throw Status.UNAVAILABLE
                    .withDescription("Auth service is unavailable")
                    .withCause(ex)
                    .asRuntimeException();
        }
    }

    @Override
    public Optional<UUID> findByEmail(String email) {
        return findByContact(FindByEmailOrPhoneRequest.newBuilder().setEmail(email).build());
    }

    @Override
    public Optional<UUID> findByPhone(String phone) {
        return findByContact(FindByEmailOrPhoneRequest.newBuilder().setPhone(phone).build());
    }

    @Override
    public Optional<UUID> requireByEmail(String email) {
        return requireByContact(FindByEmailOrPhoneRequest.newBuilder().setEmail(email).build());
    }

    @Override
    public Optional<UUID> requireByPhone(String phone) {
        return requireByContact(FindByEmailOrPhoneRequest.newBuilder().setPhone(phone).build());
    }

    private Optional<UUID> findByContact(FindByEmailOrPhoneRequest request) {
        try {
            return requireByContact(request);
        } catch (StatusRuntimeException ex) {
            log.warn("AuthService.FindByEmailOrPhone failed ({}); the invite is a link only",
                    ex.getStatus().getCode());
            return Optional.empty();
        }
    }

    private Optional<UUID> requireByContact(FindByEmailOrPhoneRequest request) {
        AuthServiceGrpc.AuthServiceBlockingStub stub = resolveStub();
        if (stub == null) {
            throw Status.UNAVAILABLE.withDescription("Auth service is unavailable").asRuntimeException();
        }
        try {
            UserSummary user = stub
                    .withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS)
                    .findByEmailOrPhone(request)
                    .getUser();
            return Optional.of(UUID.fromString(user.getUserId()));
        } catch (StatusRuntimeException ex) {
            if (ex.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.empty();
            }
            throw Status.UNAVAILABLE.withDescription("Auth service is unavailable").withCause(ex).asRuntimeException();
        } catch (IllegalArgumentException ex) {
            log.warn("AuthService.FindByEmailOrPhone answered without a user ID");
            return Optional.empty();
        }
    }

    /** One text field of each user, trimmed; users where it is blank are left out. */
    private Map<UUID, String> lookUp(Collection<UUID> userIds, Function<UserSummary, String> field) {
        if (userIds == null || userIds.isEmpty()) {
            return Map.of();
        }

        Set<String> distinctIds = new LinkedHashSet<>(userIds.size());
        for (UUID userId : userIds) {
            if (userId != null) {
                distinctIds.add(userId.toString());
            }
        }
        if (distinctIds.isEmpty()) {
            return Map.of();
        }

        AuthServiceGrpc.AuthServiceBlockingStub stub = resolveStub();
        if (stub == null) {
            return Map.of();
        }

        List<String> idList = List.copyOf(distinctIds);
        Map<UUID, String> result = new LinkedHashMap<>(idList.size());
        try {
            for (int start = 0; start < idList.size(); start += MAX_BATCH_SIZE) {
                List<String> batch = idList.subList(start, Math.min(start + MAX_BATCH_SIZE, idList.size()));
                GetUsersByIdsResponse response = stub
                        .withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS)
                        .getUsersByIds(GetUsersByIdsRequest.newBuilder().addAllUserIds(batch).build());
                for (UserSummary summary : response.getUsersList()) {
                    String value = field.apply(summary);
                    if (value == null || value.isBlank()) {
                        continue;
                    }
                    try {
                        UUID parsedId = UUID.fromString(summary.getUserId());
                        result.putIfAbsent(parsedId, value.trim());
                    } catch (IllegalArgumentException ignored) {
                        log.debug("Ignoring invalid user_id '{}' from auth-service", summary.getUserId());
                    }
                }
            }
            return Map.copyOf(result);
        } catch (StatusRuntimeException ex) {
            log.warn("AuthService.GetUsersByIds failed ({}); falling back to default member labels",
                    ex.getStatus().getCode());
            return result.isEmpty() ? Map.of() : Map.copyOf(result);
        } catch (RuntimeException ex) {
            log.warn("Unexpected error querying AuthService.GetUsersByIds: {}", ex.getMessage());
            return result.isEmpty() ? Map.of() : Map.copyOf(result);
        }
    }

    @Override
    public void destroy() {
        if (channelFactory != null) {
            channelFactory.close();
        }
    }

    private AuthServiceGrpc.AuthServiceBlockingStub resolveStub() {
        if (injectedStub != null) {
            return injectedStub;
        }
        if (authStub != null) {
            return authStub;
        }
        synchronized (channelLock) {
            if (authStub != null) {
                return authStub;
            }
            MtlsChannelFactory factory = getOrCreateChannelFactory();
            if (factory == null) {
                return null;
            }
            ManagedChannel channel = factory.createChannel(host, port);
            authStub = AuthServiceGrpc.newBlockingStub(channel);
            return authStub;
        }
    }

    private MtlsChannelFactory getOrCreateChannelFactory() {
        if (channelFactory != null || channelFactoryInitAttempted) {
            return channelFactory;
        }
        channelFactoryInitAttempted = true;
        if (certsDir == null) {
            log.warn("circleup.certs.dir is not configured; member display name lookup disabled");
            return null;
        }
        try {
            channelFactory = MtlsChannelFactory.fromServiceDirectory(certsDir, SERVICE_NAME);
            return channelFactory;
        } catch (RuntimeException ex) {
            log.warn("Unable to initialize AuthService mTLS client from {}: {}", certsDir, ex.getMessage());
            return null;
        }
    }
}
