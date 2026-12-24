package com.circleup.location.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.auth.v1.*;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class AuthClient implements AutoCloseable {
    private final MtlsChannelFactory factory;
    private final AuthServiceGrpc.AuthServiceBlockingStub stub;

    public AuthClient(@Value("${circleup.certs.dir}") String root,
                      @Value("${AUTH_GRPC_HOST:auth-service}") String host,
                      @Value("${AUTH_GRPC_PORT:9081}") int port) {
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "location-service");
        stub = AuthServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    public Map<UUID, UserSummary> profiles(Set<UUID> owners) {
        if (owners.isEmpty()) return Map.of();
        var result = new HashMap<UUID, UserSummary>();
        var ids = owners.stream().map(UUID::toString).toList();
        try {
            for (int i = 0; i < ids.size(); i += 100) {
                var request = GetUsersByIdsRequest.newBuilder()
                        .addAllUserIds(ids.subList(i, Math.min(i + 100, ids.size()))).build();
                var batch = getUsersWithRetry(request);
                for (var profile : batch.getUsersList()) {
                    UUID id = UUID.fromString(profile.getUserId());
                    if (!id.toString().equalsIgnoreCase(profile.getUserId()) || !owners.contains(id)
                            || result.putIfAbsent(id, profile) != null) throw new IllegalArgumentException();
                }
            }
            return result;
        } catch (StatusRuntimeException | IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Profiles unavailable");
        }
    }

    private GetUsersByIdsResponse getUsersWithRetry(GetUsersByIdsRequest request) {
        try {
            return stub.withDeadlineAfter(5, TimeUnit.SECONDS).getUsersByIds(request);
        } catch (StatusRuntimeException first) {
            if (first.getStatus().getCode() == io.grpc.Status.Code.UNAVAILABLE) {
                return stub.withDeadlineAfter(5, TimeUnit.SECONDS).getUsersByIds(request);
            }
            throw first;
        }
    }

    @Override public void close() { factory.close(); }
}
