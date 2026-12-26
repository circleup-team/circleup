package com.circleup.location.grpc.client;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.location.entity.ShareType;
import com.circleup.location.service.LocationShared;
import com.circleup.proto.chat.v1.CardType;
import com.circleup.proto.chat.v1.ChatServiceGrpc;
import com.circleup.proto.chat.v1.GetDirectParticipantsRequest;
import com.circleup.proto.chat.v1.PostCardMessageRequest;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Calls Chat Service over mTLS gRPC to post a {@code LOCATION} card whenever a user starts a live
 * share or drops a pin in a group or direct chat, and to learn who is in a direct chat. Preview text
 * never contains coordinates.
 */
@Component
public class ChatClient implements AutoCloseable {
    static final int MAX_PREVIEW_CODE_POINTS = 300;

    private final MtlsChannelFactory factory;
    private final ChatServiceGrpc.ChatServiceBlockingStub stub;

    public ChatClient(@Value("${circleup.certs.dir}") String root,
                      @Value("${CHAT_GRPC_HOST:chat-service}") String host,
                      @Value("${CHAT_GRPC_PORT:9088}") int port) {
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "location-service");
        stub = ChatServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    public void postLocationCard(LocationShared shared) {
        var request = PostCardMessageRequest.newBuilder()
                .setConversationId(shared.groupId().toString())
                .setType(CardType.CARD_TYPE_LOCATION)
                .setReferenceId(shared.shareId().toString())
                .setPreview(previewFor(shared))
                .setSenderId(shared.userId().toString())
                .setSenderOrgId(shared.orgId() == null ? "" : shared.orgId())
                .setSenderRegion(shared.region() == null ? "" : shared.region())
                .build();
        stub.withDeadlineAfter(5, TimeUnit.SECONDS).postCardMessage(request);
    }

    /**
     * The two people of a direct chat; nobody if there is no such chat, or if they may not write to
     * each other (any more), for example because one blocked the other.
     *
     * @throws io.grpc.StatusRuntimeException if Chat Service cannot answer
     */
    public Set<String> directPeople(UUID conversation) {
        var response = stub.withDeadlineAfter(5, TimeUnit.SECONDS).getDirectParticipants(
                GetDirectParticipantsRequest.newBuilder().setConversationId(conversation.toString()).build());
        return response.getCanWrite() ? Set.copyOf(response.getUserIdsList()) : Set.of();
    }

    public static String previewFor(LocationShared shared) {
        String text;
        if (shared.type() == ShareType.LIVE) {
            int minutes = shared.durationMinutes() == null ? 0 : shared.durationMinutes();
            text = "Live location · " + formatDuration(minutes);
        } else {
            String label = shared.label() == null ? "" : shared.label().strip();
            text = label.isEmpty() ? "Pinned location" : "Pinned location · " + label;
        }
        return truncateCodePoints(text, MAX_PREVIEW_CODE_POINTS);
    }

    private static String formatDuration(int minutes) {
        if (minutes <= 0) return "active";
        if (minutes % 60 == 0) {
            int hours = minutes / 60;
            return hours == 1 ? "1 hour" : hours + " hours";
        }
        return minutes + " min";
    }

    private static String truncateCodePoints(String text, int maxCodePoints) {
        if (text.codePointCount(0, text.length()) <= maxCodePoints) return text;
        int end = text.offsetByCodePoints(0, maxCodePoints - 1);
        return text.substring(0, end) + "…";
    }

    @Override
    public void close() {
        factory.close();
    }
}

