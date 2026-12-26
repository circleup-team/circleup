package com.circleup.events.grpc.client;

import com.circleup.common.security.CurrentUser;
import com.circleup.proto.chat.v1.CardType;
import com.circleup.proto.chat.v1.CardsChangedRequest;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetDirectParticipantsRequest;
import com.circleup.proto.chat.v1.GetDirectParticipantsResponse;
import com.circleup.proto.chat.v1.PostCardMessageRequest;
import io.grpc.StatusRuntimeException;
import java.time.Duration;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/**
 * The Chat Service methods that Events Service uses: event cards, and the two people of a direct chat.
 */
public class ChatServiceClient {

    private final ChatServiceGrpc.ChatServiceBlockingStub stub;
    private final Duration deadline;

    public ChatServiceClient(ChatServiceGrpc.ChatServiceBlockingStub stub, Duration deadline) {
        this.stub = Objects.requireNonNull(stub, "stub must not be null");
        this.deadline = Objects.requireNonNull(deadline, "deadline must not be null");
    }

    /**
     * @param people   both of them; empty when there is no direct chat with the ID
     * @param canWrite false when one blocked the other or direct messages are off
     */
    public record DirectChat(Set<UUID> people, boolean canWrite) {
    }

    /** @throws StatusRuntimeException if Chat Service cannot answer */
    public DirectChat directChat(UUID conversationId) {
        GetDirectParticipantsResponse response = withDeadline().getDirectParticipants(
                GetDirectParticipantsRequest.newBuilder().setConversationId(conversationId.toString()).build());
        return new DirectChat(
                response.getUserIdsList().stream().map(UUID::fromString).collect(Collectors.toUnmodifiableSet()),
                response.getCanWrite());
    }

    /**
     * Posts the event's card; there is one per event.
     *
     * @throws StatusRuntimeException if Chat Service refuses it or cannot answer
     */
    public void postEventCard(UUID conversationId, UUID eventId, String preview, CurrentUser sender) {
        withDeadline().postCardMessage(PostCardMessageRequest.newBuilder()
                .setConversationId(conversationId.toString())
                .setType(CardType.CARD_TYPE_EVENT)
                .setReferenceId(eventId.toString())
                .setPreview(preview)
                .setSenderId(sender.userId().toString())
                .setSenderOrgId(sender.orgId() == null ? "" : sender.orgId())
                .setSenderRegion(sender.region() == null ? "" : sender.region())
                .build());
    }

    /** @throws StatusRuntimeException if Chat Service cannot answer */
    public void eventCardsChanged(UUID conversationId) {
        withDeadline().cardsChanged(CardsChangedRequest.newBuilder()
                .setConversationId(conversationId.toString())
                .setType(CardType.CARD_TYPE_EVENT)
                .build());
    }

    private ChatServiceGrpc.ChatServiceBlockingStub withDeadline() {
        return stub.withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
    }
}
