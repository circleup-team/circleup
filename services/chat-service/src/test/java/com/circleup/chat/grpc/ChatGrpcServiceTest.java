package com.circleup.chat.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.server.ChatGrpcService;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import com.circleup.proto.chat.v1.PostSystemMessageRequest;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

class ChatGrpcServiceTest {

    private final ChatRuleService ruleService = mock(ChatRuleService.class);
    private final MessageService messageService = mock(MessageService.class);
    private Server server;
    private ManagedChannel channel;
    private ChatServiceGrpc.ChatServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(new ChatGrpcService(ruleService, messageService)).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = ChatServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsAllThreeRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveChatRules(false, 500, 10));

        assertThat(stub.getRules(GetRulesRequest.newBuilder().setOrgId("org-1").setRegion("IN-KL").build()))
                .isEqualTo(GetRulesResponse.newBuilder()
                        .setChatEnabled(false)
                        .setMaxMessageLength(500)
                        .setMaxMessagesPerMinute(10)
                        .build());
    }

    @Test
    void hidesTheCauseOfAnUnexpectedFailure() {
        when(ruleService.getEffectiveRules("", "")).thenThrow(new IllegalStateException("redis password is wrong"));

        StatusRuntimeException ex = catchThrowableOfType(
                StatusRuntimeException.class, () -> stub.getRules(GetRulesRequest.getDefaultInstance()));

        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(ex.getStatus().getDescription()).isEqualTo("Could not load chat rules");
    }

    @Test

    @Tag("TC-CHAT-07")
    void postsASystemMessageAndReturnsItsId() {
        UUID group = UUID.randomUUID();
        MessageDto posted = new MessageDto(UUID.randomUUID(), group, null, MessageType.SYSTEM,
                "Video call started", Instant.parse("2026-12-24T10:00:00Z"), false);
        when(messageService.postSystemMessage(group, "Video call started")).thenReturn(posted);

        String id = stub.postSystemMessage(PostSystemMessageRequest.newBuilder()
                .setGroupId(group.toString()).setBody("Video call started").build()).getMessageId();

        assertThat(id).isEqualTo(posted.messageId().toString());
    }

    @Test
    void refusesABadGroupIdOrBody() {
        UUID group = UUID.randomUUID();
        when(messageService.postSystemMessage(any(), any()))
                .thenThrow(new ChatException(ChatException.Reason.BAD_REQUEST, "Message must not be empty"));

        StatusRuntimeException badBody = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.postSystemMessage(PostSystemMessageRequest.newBuilder()
                        .setGroupId(group.toString()).build()));
        assertThat(badBody.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
        assertThat(badBody.getStatus().getDescription()).isEqualTo("Message must not be empty");

        StatusRuntimeException badGroup = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.postSystemMessage(PostSystemMessageRequest.newBuilder()
                        .setGroupId("not-a-uuid").setBody("hi").build()));
        assertThat(badGroup.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void refusesWithoutTouchingStorageWhenTheGroupIdIsMissing() {
        StatusRuntimeException ex = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.postSystemMessage(PostSystemMessageRequest.newBuilder().setBody("hi").build()));
        assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
        verifyNoInteractions(messageService);
    }
}
