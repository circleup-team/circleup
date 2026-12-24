package com.circleup.call.grpc.client;

import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.PostSystemMessageRequest;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * The Chat Service methods that Call Service uses: posting "call started" and "call ended" lines
 * into a group's chat (D-20).
 */
public class ChatServiceClient {

    private final ChatServiceGrpc.ChatServiceBlockingStub stub;
    private final Duration deadline;

    public ChatServiceClient(ChatServiceGrpc.ChatServiceBlockingStub stub, Duration deadline) {
        this.stub = Objects.requireNonNull(stub, "stub must not be null");
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
    }

    /**
     * @throws StatusRuntimeException if Chat Service refuses it or cannot be reached
     */
    public void postSystemMessage(UUID groupId, String body) {
        stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS)
                .postSystemMessage(PostSystemMessageRequest.newBuilder()
                        .setGroupId(groupId.toString())
                        .setBody(body)
                        .build());
    }
}
