package com.circleup.location.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class GroupClient implements AutoCloseable {
    private final MtlsChannelFactory factory;
    private final GroupServiceGrpc.GroupServiceBlockingStub stub;

    public GroupClient(@Value("${circleup.certs.dir}") String root,
                       @Value("${GROUP_GRPC_HOST:group-service}") String host,
                       @Value("${GROUP_GRPC_PORT:9087}") int port) {
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "location-service");
        stub = GroupServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    public boolean isMember(UUID group, UUID user) {
        try {
            return stub.withDeadlineAfter(2, TimeUnit.SECONDS).isMember(IsMemberRequest.newBuilder()
                    .setGroupId(group.toString()).setUserId(user.toString()).build()).getIsMember();
        } catch (StatusRuntimeException unavailable) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Membership unavailable");
        }
    }

    public java.util.Set<String> memberIds(UUID group) {
        try {
            var request = com.circleup.proto.group.GetMemberIdsRequest.newBuilder()
                    .setGroupId(group.toString()).build();
            return java.util.Set.copyOf(stub.withDeadlineAfter(2, TimeUnit.SECONDS)
                    .getMemberIds(request).getUserIdsList());
        } catch (StatusRuntimeException unavailable) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Membership unavailable");
        }
    }

    @Override
    public void close() { factory.close(); }
}
