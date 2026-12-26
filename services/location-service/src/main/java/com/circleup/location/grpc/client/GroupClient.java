package com.circleup.location.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.group.GetMemberIdsRequest;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.IsMemberRequest;
import com.circleup.proto.group.IsMemberResponse;
import io.grpc.StatusRuntimeException;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Who may use the locations of a group. Its ID may also be that of a direct chat, which Group Service
 * does not know: Chat Service is asked then, and a block ends the access of both people.
 */
@Component
public class GroupClient implements AutoCloseable {
    private final MtlsChannelFactory factory;
    private final GroupServiceGrpc.GroupServiceBlockingStub stub;
    private final ChatClient chat;

    @Autowired
    public GroupClient(@Value("${circleup.certs.dir}") String root,
                       @Value("${GROUP_GRPC_HOST:group-service}") String host,
                       @Value("${GROUP_GRPC_PORT:9087}") int port,
                       ChatClient chat) {
        this.chat = chat;
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "location-service");
        stub = GroupServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    GroupClient(GroupServiceGrpc.GroupServiceBlockingStub stub, ChatClient chat) {
        this.factory = null;
        this.stub = stub;
        this.chat = chat;
    }

    public boolean isMember(UUID group, UUID user) {
        return membership(group, user).getIsMember() || directPeople(group).contains(user.toString());
    }

    /** Whether the user is the owner or an admin of the group; a direct chat has neither. */
    public boolean isAdmin(UUID group, UUID user) {
        var membership = membership(group, user);
        return membership.getIsMember() && Set.of("OWNER", "ADMIN").contains(membership.getRole());
    }

    private IsMemberResponse membership(UUID group, UUID user) {
        return callWithRetry(() -> stub.withDeadlineAfter(5, TimeUnit.SECONDS)
                .isMember(IsMemberRequest.newBuilder()
                        .setGroupId(group.toString()).setUserId(user.toString()).build()));
    }

    public Set<String> memberIds(UUID group) {
        Set<String> members = callWithRetry(() -> {
            var request = GetMemberIdsRequest.newBuilder().setGroupId(group.toString()).build();
            try {
                return Set.copyOf(stub.withDeadlineAfter(5, TimeUnit.SECONDS)
                        .getMemberIds(request).getUserIdsList());
            } catch (StatusRuntimeException ex) {
                if (ex.getStatus().getCode() == io.grpc.Status.Code.NOT_FOUND) return Set.of();
                throw ex;
            }
        });
        return members.isEmpty() ? directPeople(group) : members;
    }

    private Set<String> directPeople(UUID conversation) {
        return callWithRetry(() -> chat.directPeople(conversation));
    }

    private <T> T callWithRetry(java.util.function.Supplier<T> call) {
        try {
            return call.get();
        } catch (StatusRuntimeException first) {
            if (first.getStatus().getCode() == io.grpc.Status.Code.UNAVAILABLE) {
                try {
                    return call.get();
                } catch (StatusRuntimeException retry) {
                    throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Membership unavailable");
                }
            }
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Membership unavailable");
        }
    }

    @Override
    public void close() { if (factory != null) factory.close(); }
}
