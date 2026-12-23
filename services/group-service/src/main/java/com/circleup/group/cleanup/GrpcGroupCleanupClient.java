package com.circleup.group.cleanup;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.events.v1.CancelGroupEventsRequest;
import com.circleup.proto.events.v1.EventsServiceGrpc;
import com.circleup.proto.location.v1.LocationServiceGrpc;
import com.circleup.proto.location.v1.StopUserSharesRequest;
import com.circleup.proto.media.v1.DeleteGroupMediaRequest;
import com.circleup.proto.media.v1.MediaServiceGrpc;
import io.grpc.ManagedChannel;
import java.nio.file.Path;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Best-effort mTLS gRPC implementation of {@link GroupCleanupClient} invoking
 * {@code LocationService.StopUserShares}, {@code MediaService.DeleteGroupMedia}, and
 * {@code EventsService.CancelGroupEvents}.
 *
 * <p>Downstream unavailability or missing local TLS artifacts are logged cleanly without failing
 * local member removal, leave, or group deletion transactions.
 */
@Component
@EnableConfigurationProperties(GroupCleanupProperties.class)
public class GrpcGroupCleanupClient implements GroupCleanupClient, DisposableBean {

    private static final String SERVICE_NAME = "group-service";
    private static final Logger log = LoggerFactory.getLogger(GrpcGroupCleanupClient.class);

    private final GroupCleanupProperties properties;
    private final Path certsDir;
    private final Object channelLock = new Object();

    private final LocationServiceGrpc.LocationServiceBlockingStub injectedLocationStub;
    private final MediaServiceGrpc.MediaServiceBlockingStub injectedMediaStub;
    private final EventsServiceGrpc.EventsServiceBlockingStub injectedEventsStub;

    private volatile MtlsChannelFactory channelFactory;
    private volatile boolean channelFactoryInitAttempted;
    private volatile LocationServiceGrpc.LocationServiceBlockingStub locationStub;
    private volatile MediaServiceGrpc.MediaServiceBlockingStub mediaStub;
    private volatile EventsServiceGrpc.EventsServiceBlockingStub eventsStub;

    @Autowired
    public GrpcGroupCleanupClient(
            GroupCleanupProperties properties,
            @Value("${circleup.certs.dir:/etc/circleup/certs}") String certsDir
    ) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.certsDir = (certsDir == null || certsDir.isBlank()) ? null : Path.of(certsDir.trim());
        this.injectedLocationStub = null;
        this.injectedMediaStub = null;
        this.injectedEventsStub = null;
    }

    public GrpcGroupCleanupClient(
            GroupCleanupProperties properties,
            LocationServiceGrpc.LocationServiceBlockingStub locationStub,
            MediaServiceGrpc.MediaServiceBlockingStub mediaStub,
            EventsServiceGrpc.EventsServiceBlockingStub eventsStub
    ) {
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.certsDir = null;
        this.injectedLocationStub = locationStub;
        this.injectedMediaStub = mediaStub;
        this.injectedEventsStub = eventsStub;
    }

    @Override
    public void stopUserShares(UUID groupId, UUID userId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(userId, "userId must not be null");
        if (!properties.isEnabled()) {
            return;
        }
        StopUserSharesRequest request = StopUserSharesRequest.newBuilder()
                .setGroupId(groupId.toString())
                .setUserId(userId.toString())
                .build();
        invokeLocationStopShares(request, "userId=" + userId);
    }

    @Override
    public void cleanupDeletedGroup(UUID groupId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        if (!properties.isEnabled()) {
            return;
        }

        StopUserSharesRequest stopAllSharesRequest = StopUserSharesRequest.newBuilder()
                .setGroupId(groupId.toString())
                .build();
        invokeLocationStopShares(stopAllSharesRequest, "all group members");
        invokeDeleteGroupMedia(groupId);
        invokeCancelGroupEvents(groupId);
    }

    @Override
    public void destroy() {
        MtlsChannelFactory factory;
        synchronized (channelLock) {
            factory = this.channelFactory;
            this.channelFactory = null;
            this.locationStub = null;
            this.mediaStub = null;
            this.eventsStub = null;
        }
        if (factory != null) {
            factory.close();
        }
    }

    private void invokeLocationStopShares(StopUserSharesRequest request, String targetLabel) {
        runSafely("LocationService.StopUserShares", request.getGroupId(), targetLabel, () -> {
            LocationServiceGrpc.LocationServiceBlockingStub stub = resolveLocationStub();
            if (stub == null) {
                return;
            }
            stub.withDeadlineAfter(properties.deadline().toMillis(), TimeUnit.MILLISECONDS)
                    .stopUserShares(request);
        });
    }

    private void invokeDeleteGroupMedia(UUID groupId) {
        runSafely("MediaService.DeleteGroupMedia", groupId.toString(), "group media", () -> {
            MediaServiceGrpc.MediaServiceBlockingStub stub = resolveMediaStub();
            if (stub == null) {
                return;
            }
            stub.withDeadlineAfter(properties.deadline().toMillis(), TimeUnit.MILLISECONDS)
                    .deleteGroupMedia(DeleteGroupMediaRequest.newBuilder()
                            .setGroupId(groupId.toString())
                            .build());
        });
    }

    private void invokeCancelGroupEvents(UUID groupId) {
        runSafely("EventsService.CancelGroupEvents", groupId.toString(), "group events", () -> {
            EventsServiceGrpc.EventsServiceBlockingStub stub = resolveEventsStub();
            if (stub == null) {
                return;
            }
            stub.withDeadlineAfter(properties.deadline().toMillis(), TimeUnit.MILLISECONDS)
                    .cancelGroupEvents(CancelGroupEventsRequest.newBuilder()
                            .setGroupId(groupId.toString())
                            .build());
        });
    }

    private void runSafely(String operation, String groupId, String targetLabel, Runnable call) {
        try {
            call.run();
        } catch (RuntimeException ex) {
            log.warn("Downstream cleanup call {} failed for groupId={} ({}): {}",
                    operation, groupId, targetLabel, ex.getMessage());
        }
    }

    private LocationServiceGrpc.LocationServiceBlockingStub resolveLocationStub() {
        if (injectedLocationStub != null) {
            return injectedLocationStub;
        }
        return resolveOrCreateStub(
                () -> locationStub,
                () -> {
                    ManagedChannel ch = createChannel(properties.location());
                    locationStub = ch == null ? null : LocationServiceGrpc.newBlockingStub(ch);
                    return locationStub;
                }
        );
    }

    private MediaServiceGrpc.MediaServiceBlockingStub resolveMediaStub() {
        if (injectedMediaStub != null) {
            return injectedMediaStub;
        }
        return resolveOrCreateStub(
                () -> mediaStub,
                () -> {
                    ManagedChannel ch = createChannel(properties.media());
                    mediaStub = ch == null ? null : MediaServiceGrpc.newBlockingStub(ch);
                    return mediaStub;
                }
        );
    }

    private EventsServiceGrpc.EventsServiceBlockingStub resolveEventsStub() {
        if (injectedEventsStub != null) {
            return injectedEventsStub;
        }
        return resolveOrCreateStub(
                () -> eventsStub,
                () -> {
                    ManagedChannel ch = createChannel(properties.events());
                    eventsStub = ch == null ? null : EventsServiceGrpc.newBlockingStub(ch);
                    return eventsStub;
                }
        );
    }

    private <T> T resolveOrCreateStub(Supplier<T> reader, Supplier<T> creator) {
        T current = reader.get();
        if (current != null) {
            return current;
        }
        synchronized (channelLock) {
            current = reader.get();
            if (current != null) {
                return current;
            }
            return creator.get();
        }
    }

    private ManagedChannel createChannel(GroupCleanupProperties.Endpoint endpoint) {
        MtlsChannelFactory factory = getOrCreateChannelFactory();
        if (factory == null) {
            return null;
        }
        return factory.createChannel(endpoint.host(), endpoint.port());
    }

    private MtlsChannelFactory getOrCreateChannelFactory() {
        if (channelFactory != null || channelFactoryInitAttempted) {
            return channelFactory;
        }
        channelFactoryInitAttempted = true;
        if (certsDir == null) {
            log.warn("circleup.certs.dir is not configured; downstream gRPC cleanup calls are skipped");
            return null;
        }
        try {
            channelFactory = MtlsChannelFactory.fromServiceDirectory(certsDir, SERVICE_NAME);
            return channelFactory;
        } catch (RuntimeException ex) {
            log.warn("Unable to initialize mTLS gRPC cleanup client from {}: {}", certsDir, ex.getMessage());
            return null;
        }
    }
}
