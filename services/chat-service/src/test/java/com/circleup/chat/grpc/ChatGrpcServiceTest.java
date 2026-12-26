package com.circleup.chat.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.chat.direct.DirectConversation;
import com.circleup.chat.direct.DirectConversationStore;
import com.circleup.chat.exception.ChatException;
import com.circleup.chat.grpc.server.ChatGrpcService;
import com.circleup.chat.membership.MembershipGuard;
import com.circleup.chat.messages.CallInfo;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageService;
import com.circleup.chat.messages.MessageType;
import com.circleup.chat.messages.SendResult;
import com.circleup.chat.rules.ChatRuleService;
import com.circleup.chat.rules.EffectiveChatRules;
import com.circleup.proto.chat.v1.CallOutcome;
import com.circleup.proto.chat.v1.CardType;
import com.circleup.proto.chat.v1.CardsChangedRequest;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetDirectParticipantsRequest;
import com.circleup.proto.chat.v1.GetDirectParticipantsResponse;
import com.circleup.proto.chat.v1.GetRulesRequest;
import com.circleup.proto.chat.v1.GetRulesResponse;
import com.circleup.proto.chat.v1.IsDirectParticipantRequest;
import com.circleup.proto.chat.v1.PostCardMessageRequest;
import com.circleup.proto.chat.v1.PostCardMessageResponse;
import com.circleup.proto.chat.v1.PostDirectCallMessageRequest;
import com.circleup.proto.chat.v1.PostDirectCallSystemMessageRequest;
import com.circleup.proto.chat.v1.PostSystemMessageRequest;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

class ChatGrpcServiceTest {

    private final ChatRuleService ruleService = mock(ChatRuleService.class);
    private final MessageService messageService = mock(MessageService.class);
    private final DirectConversationStore directConversations = mock(DirectConversationStore.class);
    private final MembershipGuard membership = mock(MembershipGuard.class);
    private Server server;
    private ManagedChannel channel;
    private ChatServiceGrpc.ChatServiceBlockingStub stub;

    @BeforeEach
    void startServer() throws Exception {
        String name = InProcessServerBuilder.generateName();
        ChatGrpcService service = new ChatGrpcService(ruleService, messageService);
        service.setDirectConversations(directConversations);
        service.setMembership(membership);
        server = InProcessServerBuilder.forName(name).directExecutor()
                .addService(service).build().start();
        channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        stub = ChatServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void stopServer() {
        channel.shutdownNow();
        server.shutdownNow();
    }

    @Test
    void returnsAllFourRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL"))
                .thenReturn(new EffectiveChatRules(false, 500, 10, false));

        assertThat(stub.getRules(GetRulesRequest.newBuilder().setOrgId("org-1").setRegion("IN-KL").build()))
                .isEqualTo(GetRulesResponse.newBuilder()
                        .setChatEnabled(false)
                        .setMaxMessageLength(500)
                        .setMaxMessagesPerMinute(10)
                        .setDirectMessagesEnabled(false)
                        .build());
    }

    @Test
    void postsDirectCallSystemMessageToPairConversation() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        UUID convId = UUID.randomUUID();
        when(directConversations.getOrCreate(eq(a), eq(b), any()))
                .thenReturn(new DirectConversation(convId, b, Instant.parse("2026-12-25T10:00:00Z")));
        MessageDto posted = new MessageDto(UUID.randomUUID(), convId, null, MessageType.SYSTEM,
                "Missed call", Instant.parse("2026-12-25T10:00:00Z"), false);
        when(messageService.postSystemMessage(convId, "Missed call")).thenReturn(posted);

        String id = stub.postDirectCallSystemMessage(PostDirectCallSystemMessageRequest.newBuilder()
                .setUserA(a.toString()).setUserB(b.toString()).setBody("Missed call").build()).getMessageId();

        assertThat(id).isEqualTo(posted.messageId().toString());
    }

    @Test
    void knowsWhoIsInADirectChat() {
        UUID asha = UUID.randomUUID();
        UUID ravi = UUID.randomUUID();
        UUID conversation = UUID.randomUUID();
        when(directConversations.findParticipants(any())).thenReturn(Optional.empty());
        when(directConversations.findParticipants(conversation))
                .thenReturn(Optional.of(DirectConversationStore.canonicalPair(asha, ravi)));

        assertThat(isParticipant(conversation.toString(), asha)).isTrue();
        assertThat(isParticipant(conversation.toString(), ravi)).isTrue();
        assertThat(isParticipant(conversation.toString(), UUID.randomUUID())).isFalse();
        assertThat(isParticipant(UUID.randomUUID().toString(), asha)).isFalse();
        assertThat(catchThrowableOfType(StatusRuntimeException.class, () -> isParticipant("nope", asha))
                .getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void namesThePeopleOfADirectChatAndWhetherTheyMayWrite() {
        UUID asha = UUID.randomUUID();
        UUID ravi = UUID.randomUUID();
        UUID conversation = UUID.randomUUID();
        when(directConversations.findParticipants(any())).thenReturn(Optional.empty());
        when(directConversations.findParticipants(conversation))
                .thenReturn(Optional.of(DirectConversationStore.canonicalPair(asha, ravi)));
        when(ruleService.getEffectiveRules("", "")).thenReturn(new EffectiveChatRules(true, 500, 10, true));

        GetDirectParticipantsResponse open = participants(conversation);
        assertThat(open.getUserIdsList()).containsExactlyInAnyOrder(asha.toString(), ravi.toString());
        assertThat(open.getCanWrite()).isTrue();

        when(membership.isDirectBlocked(conversation)).thenReturn(true);
        assertThat(participants(conversation).getCanWrite()).isFalse();
        when(membership.isDirectBlocked(conversation)).thenReturn(false);
        when(ruleService.getEffectiveRules("", "")).thenReturn(new EffectiveChatRules(true, 500, 10, false));
        assertThat(participants(conversation).getCanWrite()).isFalse();

        GetDirectParticipantsResponse group = participants(UUID.randomUUID());
        assertThat(group.getUserIdsList()).isEmpty();
        assertThat(group.getCanWrite()).isFalse();
    }

    private GetDirectParticipantsResponse participants(UUID conversationId) {
        return stub.getDirectParticipants(
                GetDirectParticipantsRequest.newBuilder().setConversationId(conversationId.toString()).build());
    }

    @Test
    void postsACallToThePairsConversation() {
        UUID caller = UUID.randomUUID();
        UUID callee = UUID.randomUUID();
        UUID conversation = UUID.randomUUID();
        UUID call = UUID.randomUUID();
        when(directConversations.getOrCreate(eq(caller), eq(callee), any()))
                .thenReturn(new DirectConversation(conversation, callee, Instant.parse("2026-12-25T10:00:00Z")));
        MessageDto posted = new MessageDto(UUID.randomUUID(), conversation, caller, MessageType.CALL,
                "Missed call", Instant.parse("2026-12-25T10:00:00Z"), false);
        when(messageService.postCall(conversation, caller, call,
                new CallInfo(true, CallInfo.Outcome.MISSED, 0), "Missed call")).thenReturn(posted);
        PostDirectCallMessageRequest good = PostDirectCallMessageRequest.newBuilder()
                .setCallId(call.toString()).setCallerId(caller.toString()).setCalleeId(callee.toString())
                .setVideo(true).setOutcome(CallOutcome.CALL_OUTCOME_MISSED).setText("Missed call").build();

        assertThat(stub.postDirectCallMessage(good).getMessageId()).isEqualTo(posted.messageId().toString());

        for (PostDirectCallMessageRequest bad : List.of(
                good.toBuilder().clearCallId().build(),
                good.toBuilder().setCalleeId(caller.toString()).build(),
                good.toBuilder().clearOutcome().build(),
                good.toBuilder().setDurationSeconds(-1).build(),
                good.toBuilder().setText(" ").build())) {
            assertThat(catchThrowableOfType(StatusRuntimeException.class, () -> stub.postDirectCallMessage(bad))
                    .getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
        }
    }

    private boolean isParticipant(String conversationId, UUID userId) {
        return stub.isDirectParticipant(IsDirectParticipantRequest.newBuilder()
                .setConversationId(conversationId).setUserId(userId.toString()).build()).getParticipant();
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

    @Test
    void refreshesTheCardsOfAConversation() {
        UUID group = UUID.randomUUID();
        stub.cardsChanged(CardsChangedRequest.newBuilder()
                .setConversationId(group.toString()).setType(CardType.CARD_TYPE_EXPENSE).build());
        verify(messageService).cardsChanged(group, MessageType.EXPENSE);

        StatusRuntimeException noType = catchThrowableOfType(StatusRuntimeException.class,
                () -> stub.cardsChanged(CardsChangedRequest.newBuilder().setConversationId(group.toString()).build()));
        assertThat(noType.getStatus().getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void postsACardOfEachTypeForItsSender() {
        UUID group = UUID.randomUUID();
        UUID sender = UUID.randomUUID();
        UUID reference = UUID.randomUUID();
        for (CardType type : CardType.values()) {
            if (type == CardType.CARD_TYPE_UNSPECIFIED || type == CardType.UNRECOGNIZED) {
                continue;
            }
            MessageType expected = MessageType.valueOf(type.name().substring("CARD_TYPE_".length()));
            MessageDto posted = new MessageDto(UUID.randomUUID(), group, sender, expected, "preview",
                    Instant.parse("2026-12-25T10:00:00Z"), false);
            when(messageService.postCard(sender, "org-1", "IN-KL", group, expected, reference, "preview"))
                    .thenReturn(new SendResult(posted, true));

            PostCardMessageResponse response = stub.postCardMessage(card(group, sender, reference, type));

            assertThat(response.getMessageId()).isEqualTo(posted.messageId().toString());
            assertThat(response.getCreated()).isTrue();
        }
    }

    @Test
    void refusesACardWithABadIdOrTypeWithoutTouchingStorage() {
        PostCardMessageRequest good =
                card(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), CardType.CARD_TYPE_EXPENSE);
        for (PostCardMessageRequest bad : List.of(
                good.toBuilder().clearType().build(),
                good.toBuilder().setTypeValue(99).build(),
                good.toBuilder().setConversationId("nope").build(),
                good.toBuilder().clearSenderId().build(),
                good.toBuilder().setReferenceId("12").build())) {
            assertThat(cardError(bad)).isEqualTo(Status.Code.INVALID_ARGUMENT);
        }
        verifyNoInteractions(messageService);
    }

    @Test
    void tellsTheCallerWhyACardWasRefused() {
        PostCardMessageRequest request =
                card(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), CardType.CARD_TYPE_PHOTO);
        Map<ChatException.Reason, Status.Code> codes = Map.of(
                ChatException.Reason.FORBIDDEN, Status.Code.PERMISSION_DENIED,
                ChatException.Reason.TOO_MANY_REQUESTS, Status.Code.RESOURCE_EXHAUSTED,
                ChatException.Reason.UNAVAILABLE, Status.Code.UNAVAILABLE);
        codes.forEach((reason, code) -> {
            doThrow(new ChatException(reason, "no")).when(messageService)
                    .postCard(any(), any(), any(), any(), any(), any(), any());
            assertThat(cardError(request)).isEqualTo(code);
        });
    }

    private Status.Code cardError(PostCardMessageRequest request) {
        return catchThrowableOfType(StatusRuntimeException.class, () -> stub.postCardMessage(request))
                .getStatus().getCode();
    }

    private static PostCardMessageRequest card(UUID group, UUID sender, UUID reference, CardType type) {
        return PostCardMessageRequest.newBuilder()
                .setConversationId(group.toString())
                .setSenderId(sender.toString())
                .setSenderOrgId("org-1")
                .setSenderRegion("IN-KL")
                .setType(type)
                .setReferenceId(reference.toString())
                .setPreview("preview")
                .build();
    }
}
