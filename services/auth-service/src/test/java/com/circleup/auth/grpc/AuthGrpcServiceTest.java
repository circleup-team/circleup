package com.circleup.auth.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.grpc.server.AuthGrpcService;
import com.circleup.auth.mapper.AuthProtoMapper;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.service.AuthUserLookupService;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneResponse;
import com.circleup.proto.auth.v1.GetRulesRequest;
import com.circleup.proto.auth.v1.GetUserAgeRequest;
import com.circleup.proto.auth.v1.GetUserAgeResponse;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUserResponse;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsResponse;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AuthGrpcServiceTest {

    private static final Clock FIXED_UTC_CLOCK =
            Clock.fixed(Instant.parse("2026-06-15T10:00:00Z"), ZoneOffset.UTC);

    private UserRepository userRepository;
    private AuthRuleService authRuleService;
    private Server server;
    private ManagedChannel channel;
    private AuthServiceGrpc.AuthServiceBlockingStub stub;

    @BeforeEach
    void setUp() throws Exception {
        userRepository = mock(UserRepository.class);
        authRuleService = mock(AuthRuleService.class);
        AuthUserLookupService lookupService = new AuthUserLookupService(userRepository, FIXED_UTC_CLOCK);
        AuthGrpcService grpcService = new AuthGrpcService(authRuleService, lookupService, new AuthProtoMapper());

        String serverName = InProcessServerBuilder.generateName();
        server = InProcessServerBuilder.forName(serverName)
                .directExecutor()
                .addService(grpcService)
                .build()
                .start();
        channel = InProcessChannelBuilder.forName(serverName)
                .directExecutor()
                .build();
        stub = AuthServiceGrpc.newBlockingStub(channel);
    }

    @AfterEach
    void tearDown() throws Exception {
        channel.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
        server.shutdownNow().awaitTermination(5, TimeUnit.SECONDS);
    }

    @Test
    void getUserReturnsSummaryPreservingOptionalFieldsAndRejectsInvalidOrMissing() {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserEntity alice = user(userId, "Alice", "alice@example.com", "+919876543210",
                LocalDate.of(2000, 6, 15), "org-1", "https://cdn.example.com/a.png",
                UserRole.ADMIN, UserStatus.ACTIVE);
        when(userRepository.findById(userId)).thenReturn(Optional.of(alice));

        GetUserResponse response = stub.getUser(GetUserRequest.newBuilder().setUserId(userId.toString()).build());
        assertThat(response.getUser().getUserId()).isEqualTo(userId.toString());
        assertThat(response.getUser().getName()).isEqualTo("Alice");
        assertThat(response.getUser().getOrgId()).isEqualTo("org-1");
        assertThat(response.getUser().getAvatarUrl()).isEqualTo("https://cdn.example.com/a.png");
        assertThat(response.getUser().getRole()).isEqualTo(com.circleup.proto.auth.v1.UserRole.USER_ROLE_ADMIN);
        assertThat(response.getUser().getStatus()).isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_ACTIVE);

        UUID missingId = UUID.fromString("99999999-9999-4999-8999-999999999999");
        when(userRepository.findById(missingId)).thenReturn(Optional.empty());
        assertStatusCode(() -> stub.getUser(GetUserRequest.newBuilder().setUserId(missingId.toString()).build()),
                Status.Code.NOT_FOUND);
        assertStatusCode(() -> stub.getUser(GetUserRequest.newBuilder().setUserId("not-a-uuid").build()),
                Status.Code.INVALID_ARGUMENT);
        assertStatusCode(() -> stub.getUser(GetUserRequest.getDefaultInstance()),
                Status.Code.INVALID_ARGUMENT);
    }

    @Test
    void getUsersByIdsReturnsBulkResultsHandlesDuplicatesEmptyListAndMissingIds() {
        GetUsersByIdsResponse emptyRes = stub.getUsersByIds(GetUsersByIdsRequest.getDefaultInstance());
        assertThat(emptyRes.getUsersList()).isEmpty();
        assertThat(emptyRes.getMissingUserIdsList()).isEmpty();
        verifyNoInteractions(userRepository);

        UUID id1 = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID id2 = UUID.fromString("22222222-2222-4222-8222-222222222222");
        UUID missing = UUID.fromString("33333333-3333-4333-8333-333333333333");

        UserEntity u1 = user(id1, "User One", "u1@example.com", "+919800000001",
                LocalDate.of(1999, 1, 1), null, null, UserRole.USER, UserStatus.ACTIVE);
        UserEntity u2 = user(id2, "User Two", "u2@example.com", "+919800000002",
                LocalDate.of(2002, 5, 5), "org-2", null, UserRole.USER, UserStatus.BLOCKED);
        when(userRepository.findAllById(anyIterable())).thenReturn(List.of(u2, u1));

        GetUsersByIdsResponse bulkRes = stub.getUsersByIds(GetUsersByIdsRequest.newBuilder()
                .addUserIds(id1.toString())
                .addUserIds(missing.toString())
                .addUserIds(id1.toString())
                .addUserIds(id2.toString())
                .build());

        verify(userRepository, times(1)).findAllById(anyIterable());
        assertThat(bulkRes.getUsersList()).hasSize(2);
        assertThat(bulkRes.getUsers(0).hasOrgId()).isFalse();
        assertThat(bulkRes.getUsers(0).hasAvatarUrl()).isFalse();
        assertThat(bulkRes.getUsers(1).getOrgId()).isEqualTo("org-2");
        assertThat(bulkRes.getUsers(1).getStatus())
                .isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED);
        assertThat(bulkRes.getMissingUserIdsList()).containsExactly(missing.toString());
    }

    @Test
    void getUserAgePreservesBlockedStatusOmitsDateOfBirthAndHandlesBoundaries() {
        UUID blockedId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        UserEntity blocked = user(blockedId, "Blocked", "b@example.com", "+919800000003",
                LocalDate.of(2006, 6, 16), null, null, UserRole.USER, UserStatus.BLOCKED);
        when(userRepository.findById(blockedId)).thenReturn(Optional.of(blocked));

        GetUserAgeResponse res = stub.getUserAge(GetUserAgeRequest.newBuilder().setUserId(blockedId.toString()).build());
        assertThat(res.getUserId()).isEqualTo(blockedId.toString());
        assertThat(res.getAgeYears()).isEqualTo(19);
        assertThat(res.getStatus()).isEqualTo(com.circleup.proto.auth.v1.UserStatus.USER_STATUS_BLOCKED);
        assertThat(res.toString()).doesNotContain("2006-06-16");
    }

    @Test
    void findByEmailOrPhoneLooksUpUsersAndSanitizesUnexpectedInternalErrors() {
        UUID id = UUID.fromString("55555555-5555-4555-8555-555555555555");
        UserEntity found = user(id, "Invite User", "invite@example.com", "+919876500000",
                LocalDate.of(1998, 2, 10), null, null, UserRole.USER, UserStatus.ACTIVE);
        when(userRepository.findByEmailIgnoreCase("invite@example.com")).thenReturn(Optional.of(found));
        when(userRepository.findByPhone("+919876500000")).thenReturn(Optional.of(found));

        FindByEmailOrPhoneResponse byEmail = stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder()
                .setEmail("  INVITE@Example.COM ")
                .build());
        assertThat(byEmail.getUser().getUserId()).isEqualTo(id.toString());

        FindByEmailOrPhoneResponse byPhone = stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder()
                .setPhone(" +919876500000 ")
                .build());
        assertThat(byPhone.getUser().getUserId()).isEqualTo(id.toString());

        assertStatusCode(() -> stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.getDefaultInstance()),
                Status.Code.INVALID_ARGUMENT);
        assertStatusCode(() -> stub.findByEmailOrPhone(FindByEmailOrPhoneRequest.newBuilder().setEmail("bad").build()),
                Status.Code.INVALID_ARGUMENT);

        when(userRepository.findByPhone("+919999999999")).thenReturn(Optional.empty());
        assertStatusCode(() -> stub.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setPhone("+919999999999").build()),
                Status.Code.NOT_FOUND);

        when(userRepository.findById(id)).thenThrow(new RuntimeException("SELECT * FROM users DB password=secret"));
        assertThatThrownBy(() -> stub.getUser(GetUserRequest.newBuilder().setUserId(id.toString()).build()))
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> {
                    StatusRuntimeException sre = (StatusRuntimeException) ex;
                    assertThat(sre.getStatus().getCode()).isEqualTo(Status.Code.INTERNAL);
                    assertThat(sre.getStatus().getDescription()).doesNotContain("SELECT * FROM users");
                });
    }

    @Test
    void rejectsNullRequestsWithInvalidArgumentStatus() {
        AuthGrpcService service = new AuthGrpcService(
                authRuleService, new AuthUserLookupService(userRepository, FIXED_UTC_CLOCK), new AuthProtoMapper());
        @SuppressWarnings("unchecked")
        StreamObserver<GetUserResponse> observer = mock(StreamObserver.class);

        service.getUser(null, observer);

        var captor = org.mockito.ArgumentCaptor.forClass(Throwable.class);
        verify(observer).onError(captor.capture());
        assertThat(captor.getValue())
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(Status.Code.INVALID_ARGUMENT));
    }

    @Test
    void preservesGetRulesBehavior() {
        when(authRuleService.getEffectiveRules(null, "in-west"))
                .thenReturn(new EffectiveAuthRulesResponse(13, 100, true, null, "in-west"));

        var rules = stub.getRules(GetRulesRequest.newBuilder().setRegion("in-west").build());
        assertThat(rules.getMinAge()).isEqualTo(13);
        assertThat(rules.getMaxAge()).isEqualTo(100);
        assertThat(rules.getRegistrationEnabled()).isTrue();
    }

    @Test
    void rejectsNonCanonicalIdsBeforeQueryingEvenInMixedBatches() {
        for (String bad : List.of("", " ", "000000000-000-0000-0000-000000000000",
                "1-2-3-4-5", "abcdefab-1234-4567-89ab-abcdefabcdeg")) {
            assertStatusCode(() -> stub.getUser(GetUserRequest.newBuilder().setUserId(bad).build()),
                    Status.Code.INVALID_ARGUMENT);
            assertStatusCode(() -> stub.getUserAge(GetUserAgeRequest.newBuilder().setUserId(bad).build()),
                    Status.Code.INVALID_ARGUMENT);
            assertStatusCode(() -> stub.getUsersByIds(GetUsersByIdsRequest.newBuilder()
                    .addUserIds(UUID.randomUUID().toString()).addUserIds(bad).build()), Status.Code.INVALID_ARGUMENT);
        }
        verifyNoInteractions(userRepository);
        assertStatusCode(() -> stub.getUserAge(GetUserAgeRequest.newBuilder()
                .setUserId(UUID.randomUUID().toString()).build()), Status.Code.NOT_FOUND);
    }

    private static void assertStatusCode(Runnable action, Status.Code expectedCode) {
        assertThatThrownBy(action::run)
                .isInstanceOf(StatusRuntimeException.class)
                .satisfies(ex -> assertThat(((StatusRuntimeException) ex).getStatus().getCode())
                        .isEqualTo(expectedCode));
    }

    private static UserEntity user(
            UUID id,
            String name,
            String email,
            String phone,
            LocalDate dob,
            String orgId,
            String avatarUrl,
            UserRole role,
            UserStatus status
    ) {
        UserEntity e = new UserEntity();
        e.setId(id);
        e.setName(name);
        e.setEmail(email);
        e.setPhone(phone);
        e.setPasswordHash("$2a$10$secretHashValue");
        e.setDateOfBirth(dob);
        e.setRegion("in-south");
        e.setOrgId(orgId);
        e.setAvatarUrl(avatarUrl);
        e.setRole(role);
        e.setStatus(status);
        e.setCreatedAt(Instant.parse("2026-12-20T08:00:00Z"));
        return e;
    }
}

