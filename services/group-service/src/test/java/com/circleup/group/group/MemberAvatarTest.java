package com.circleup.group.group;

import static org.assertj.core.api.Assertions.assertThat;

import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsResponse;
import com.circleup.proto.auth.v1.UserSummary;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.json.JsonMapper;

/** Profile photo addresses in the member list. */
class MemberAvatarTest {

    private static final UUID WITH_PHOTO = UUID.randomUUID();
    private static final UUID WITHOUT_PHOTO = UUID.randomUUID();
    private static final String PHOTO = "https://localhost:9443/api/v1/avatars/a/b";

    @Test
    void addressesComeFromAuthServiceUnlessSwitchedOff() throws Exception {
        String name = InProcessServerBuilder.generateName();
        Server server = InProcessServerBuilder.forName(name).directExecutor().addService(new FakeAuth()).build().start();
        ManagedChannel channel = InProcessChannelBuilder.forName(name).directExecutor().build();
        try {
            GrpcAuthUserProfileLookup lookup =
                    new GrpcAuthUserProfileLookup(AuthServiceGrpc.newBlockingStub(channel), Duration.ofSeconds(2));
            List<UUID> ids = List.of(WITH_PHOTO, WITHOUT_PHOTO);

            assertThat(lookup.findAvatarUrls(ids)).isEqualTo(Map.of(WITH_PHOTO, PHOTO));

            ReflectionTestUtils.setField(lookup, "profilePhotos", false);
            assertThat(lookup.findAvatarUrls(ids)).isEmpty();
            assertThat(lookup.findDisplayNames(ids)).hasSize(2);
        } finally {
            channel.shutdownNow();
            server.shutdownNow();
        }
    }

    @Test
    void aMemberWithoutAPhotoHasTheSameJsonAsBefore() {
        JsonMapper json = JsonMapper.builder().build();
        GroupMemberResponse without = new GroupMemberResponse(
                UUID.randomUUID(), WITHOUT_PHOTO, "Ben", GroupRole.MEMBER, Instant.EPOCH);
        GroupMemberResponse with = new GroupMemberResponse(
                UUID.randomUUID(), WITH_PHOTO, "Anna", GroupRole.MEMBER, Instant.EPOCH, PHOTO);

        assertThat(json.readTree(json.writeValueAsString(without)).has("avatarUrl")).isFalse();
        assertThat(json.readTree(json.writeValueAsString(with)).get("avatarUrl").asString()).isEqualTo(PHOTO);
    }

    private static final class FakeAuth extends AuthServiceGrpc.AuthServiceImplBase {
        @Override
        public void getUsersByIds(GetUsersByIdsRequest request, StreamObserver<GetUsersByIdsResponse> observer) {
            observer.onNext(GetUsersByIdsResponse.newBuilder()
                    .addUsers(UserSummary.newBuilder()
                            .setUserId(WITH_PHOTO.toString()).setName("Anna").setAvatarUrl(PHOTO))
                    .addUsers(UserSummary.newBuilder().setUserId(WITHOUT_PHOTO.toString()).setName("Ben"))
                    .build());
            observer.onCompleted();
        }
    }
}
