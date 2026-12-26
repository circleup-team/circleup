package com.circleup.call.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.call.calls.CallDetailsDto;
import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallEndReason;
import com.circleup.call.calls.CallEndAnnouncer;
import com.circleup.call.calls.CallEntity;
import com.circleup.call.calls.CallLifecycleService;
import com.circleup.call.calls.CallParticipantEntity;
import com.circleup.call.calls.CallPresence;
import com.circleup.call.calls.CallRepository;
import com.circleup.call.calls.CallStateStore;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.calls.JoinCallRequest;
import com.circleup.call.calls.JoinCallResponse;
import com.circleup.call.calls.ParticipantDto;
import com.circleup.call.calls.UpdateMediaRequest;
import com.circleup.call.exception.CallException;
import com.circleup.call.exception.CallException.Reason;
import com.circleup.call.grpc.client.GroupServiceClient;
import com.circleup.call.grpc.client.GroupServiceException;
import com.circleup.call.livekit.LiveKitException;
import com.circleup.call.livekit.LiveKitProperties;
import com.circleup.call.livekit.LiveKitRoomClient;
import com.circleup.call.livekit.LiveKitTokenSigner;
import com.circleup.call.rules.CallRuleService;
import com.circleup.call.rules.EffectiveCallRules;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class CallLifecycleServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-21T10:15:30Z");
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID CALLER = UUID.randomUUID();
    private static final UUID MEMBER_ID = UUID.randomUUID();
    private static final CurrentUser MEMBER = new CurrentUser(MEMBER_ID, "USER", "IN-TN", "org-2");
    private static final EffectiveCallRules DEFAULTS = new EffectiveCallRules(true, 8, 60, true);

    private final JsonMapper jsonMapper = JsonMapper.builder().build();
    private final CallStateStore store = mock(CallStateStore.class);
    private final CallRepository callRepository = mock(CallRepository.class);
    private final CallRuleService ruleService = mock(CallRuleService.class);
    private final GroupServiceClient groupService = mock(GroupServiceClient.class);
    private final LiveKitRoomClient liveKit = mock(LiveKitRoomClient.class);
    private final CallPresence presence = mock(CallPresence.class);
    private final LiveKitTokenSigner signer = new LiveKitTokenSigner("devkey", "x".repeat(32), jsonMapper,
            Clock.fixed(NOW, ZoneOffset.UTC));
    private final LiveKitProperties liveKitProperties = new LiveKitProperties("http://livekit:7880",
            "wss://livekit.example.com", "devkey", "x".repeat(32), Duration.ofMinutes(5), Duration.ofSeconds(3),
            Duration.ofMinutes(10));

    private CallLifecycleService lifecycle;
    private CallEntity call;

    @BeforeEach
    void setUp() {
        lifecycle = new CallLifecycleService(store, callRepository, ruleService, groupService, liveKit, signer,
                liveKitProperties, presence, new CallEndAnnouncer(liveKit, groupService, presence),
                Clock.fixed(NOW, ZoneOffset.UTC));
        call = call(CallType.VIDEO);
        when(callRepository.findById(call.getId())).thenReturn(Optional.of(call));
        when(groupService.memberRole(GROUP, MEMBER_ID)).thenReturn(Optional.of("MEMBER"));
        when(groupService.memberRole(GROUP, CALLER)).thenReturn(Optional.of("MEMBER"));
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(DEFAULTS);
        when(ruleService.getEffectiveRules("org-2", "IN-TN")).thenReturn(DEFAULTS);
    }

    // FR-CALL-03 join token

    @Test
    @Tag("TC-CALL-04")
    void joiningGivesATokenForTheCallsRoomOnly() {
        CallParticipantEntity participant = new CallParticipantEntity(call.getId(), MEMBER_ID, NOW, false, true);
        call.answer();
        when(store.join(eq(call.getId()), eq(MEMBER_ID), eq(JoinCallRequest.DEFAULTS), eq(8), eq(true), eq(NOW)))
                .thenReturn(new CallStateStore.Joined(call, participant));

        JoinCallResponse joined = lifecycle.join(call.getId(), MEMBER, null);

        assertThat(joined.url()).isEqualTo("wss://livekit.example.com");
        assertThat(joined.roomName()).isEqualTo(call.getRoomName());
        assertThat(joined.call().status()).isEqualTo(CallStatus.ACTIVE);
        assertThat(joined.participant()).isEqualTo(new ParticipantDto(MEMBER_ID, NOW, false, true));
        assertThat(joined.tokenExpiresAt()).isEqualTo(NOW.plus(Duration.ofMinutes(10)));
        assertThat(joined.toString()).doesNotContain(joined.token());

        JsonNode claims = claims(joined.token());
        assertThat(claims.get("iss").asString()).isEqualTo("devkey");
        assertThat(claims.get("sub").asString()).isEqualTo(MEMBER_ID.toString());
        assertThat(claims.get("exp").asLong()).isEqualTo(NOW.getEpochSecond() + 600);
        JsonNode video = claims.get("video");
        assertThat(video.get("room").asString()).isEqualTo(call.getRoomName());
        assertThat(video.get("roomJoin").asBoolean()).isTrue();
        assertThat(video.get("canSubscribe").asBoolean()).isTrue();
        assertThat(video.get("canPublish").asBoolean()).isTrue();
        assertThat(video.has("roomAdmin")).isFalse();
        assertThat(video.has("roomCreate")).isFalse();
        assertThat(sources(video)).containsExactly("microphone", "camera", "screen_share", "screen_share_audio");
        JsonNode metadata = jsonMapper.readTree(claims.get("metadata").asString());
        assertThat(metadata.get("callId").asString()).isEqualTo(call.getId().toString());
        verify(presence).joined(call.getId(), MEMBER_ID);
    }

    @Test
    @Tag("TC-CALL-04")
    void anAudioCallTokenCannotPublishTheCamera() {
        CallEntity audio = call(CallType.AUDIO);
        when(callRepository.findById(audio.getId())).thenReturn(Optional.of(audio));
        when(store.join(eq(audio.getId()), eq(MEMBER_ID), any(), anyInt(), eq(false), any()))
                .thenReturn(new CallStateStore.Joined(audio,
                        new CallParticipantEntity(audio.getId(), MEMBER_ID, NOW, false, false)));

        JoinCallResponse joined = lifecycle.join(audio.getId(), MEMBER, new JoinCallRequest(true, null));

        assertThat(sources(claims(joined.token()).get("video"))).containsExactly("microphone");
    }

    @Test
    void videoIsOnlyPermittedWhenTheJoinersAndTheCallsRulesBothAllowIt() {
        when(ruleService.getEffectiveRules("org-2", "IN-TN")).thenReturn(new EffectiveCallRules(true, 8, 60, false));
        when(store.join(any(), any(), any(), anyInt(), anyBoolean(), any())).thenReturn(new CallStateStore.Joined(
                call, new CallParticipantEntity(call.getId(), MEMBER_ID, NOW, false, false)));

        JoinCallResponse joined = lifecycle.join(call.getId(), MEMBER, null);

        verify(store).join(any(), any(), any(), eq(8), eq(false), any());
        assertThat(sources(claims(joined.token()).get("video"))).containsExactly("microphone");
    }

    @Test
    @Tag("TC-CALL-04")
    void theCallsOwnRulesSetHowManyMayBeInIt() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 3, 60, true));
        when(store.join(any(), any(), any(), anyInt(), anyBoolean(), any())).thenReturn(new CallStateStore.Joined(
                call, new CallParticipantEntity(call.getId(), MEMBER_ID, NOW, false, true)));

        lifecycle.join(call.getId(), MEMBER, null);

        verify(store).join(any(), any(), any(), eq(3), eq(true), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"org-1", "org-2"})
    void nobodyJoinsWhereCallsAreTurnedOff(String orgWithCallsOff) {
        String region = orgWithCallsOff.equals("org-1") ? "IN-KL" : "IN-TN";
        when(ruleService.getEffectiveRules(orgWithCallsOff, region))
                .thenReturn(new EffectiveCallRules(false, 8, 60, true));

        assertRefused(() -> lifecycle.join(call.getId(), MEMBER, null), Reason.FORBIDDEN, "Calls are turned off");
        verifyNoInteractions(store);
    }

    @Test
    void onlyMembersMayJoinOrSeeACall() {
        when(groupService.memberRole(GROUP, MEMBER_ID)).thenReturn(Optional.empty());

        assertRefused(() -> lifecycle.join(call.getId(), MEMBER, null), Reason.FORBIDDEN,
                "You are not a member of this group");
        assertRefused(() -> lifecycle.getCall(call.getId(), MEMBER_ID), Reason.FORBIDDEN,
                "You are not a member of this group");
        verifyNoInteractions(store, presence);
    }

    @Test
    void anUnknownCallIsNotFound() {
        UUID unknown = UUID.randomUUID();
        when(callRepository.findById(unknown)).thenReturn(Optional.empty());

        assertRefused(() -> lifecycle.join(unknown, MEMBER, null), Reason.NOT_FOUND, "Call not found");
        assertRefused(() -> lifecycle.decline(unknown, MEMBER_ID), Reason.NOT_FOUND, "Call not found");
        assertRefused(() -> lifecycle.leave(unknown, MEMBER_ID), Reason.NOT_FOUND, "Call not found");
        assertRefused(() -> lifecycle.end(unknown, MEMBER_ID), Reason.NOT_FOUND, "Call not found");
        assertRefused(() -> lifecycle.updateMedia(unknown, MEMBER, new UpdateMediaRequest(true, null)),
                Reason.NOT_FOUND, "Call not found");
        verifyNoInteractions(groupService);
    }

    @Test
    void answersUnavailableWhenMembershipCannotBeChecked() {
        when(groupService.memberRole(GROUP, MEMBER_ID))
                .thenThrow(new GroupServiceException("IsMember", Status.UNAVAILABLE.asRuntimeException()));

        assertRefused(() -> lifecycle.join(call.getId(), MEMBER, null), Reason.UNAVAILABLE,
                "Could not reach Group Service. Try again");
    }

    @Test
    void returnsTheCallWithTheParticipants() {
        CallDetailsDto details = new CallDetailsDto(CallDto.from(call),
                List.of(new ParticipantDto(CALLER, NOW, true, false)));
        when(store.details(call.getId())).thenReturn(Optional.of(details));

        assertThat(lifecycle.getCall(call.getId(), MEMBER_ID)).isEqualTo(details);
    }

    // FR-CALL-04 decline

    @Test
    void decliningTellsTheCaller() {
        Set<UUID> members = Set.of(CALLER, MEMBER_ID, UUID.randomUUID());
        when(groupService.getMemberIds(GROUP)).thenReturn(members);
        when(store.decline(call.getId(), MEMBER_ID, members, NOW))
                .thenReturn(new CallStateStore.Outcome(call, true, false));

        CallDto result = lifecycle.decline(call.getId(), MEMBER_ID);

        assertThat(result.status()).isEqualTo(CallStatus.RINGING);
        verify(groupService).notifyUsers(List.of(CALLER), CallLifecycleService.DECLINED_NOTIFICATION_TYPE,
                "Call declined", "A member declined your call", Map.of(
                        "callId", call.getId().toString(),
                        "groupId", GROUP.toString(),
                        "userId", MEMBER_ID.toString()));
        verifyNoInteractions(liveKit);
        verify(groupService, never()).notifyGroup(any(), any(), any(), any(), any(), any());
    }

    @Test
    @Tag("TC-CALL-05")
    void whenTheLastMemberDeclinesTheCallEndsAndItsRoomCloses() {
        when(groupService.getMemberIds(GROUP)).thenReturn(Set.of(CALLER, MEMBER_ID));
        when(store.decline(any(), any(), any(), any())).thenAnswer(invocation -> {
            ReflectionTestUtils.setField(call, "status", CallStatus.ENDED);
            ReflectionTestUtils.setField(call, "endedAt", NOW);
            ReflectionTestUtils.setField(call, "endReason", CallEndReason.EVERYONE_DECLINED);
            return new CallStateStore.Outcome(call, true, true);
        });

        CallDto result = lifecycle.decline(call.getId(), MEMBER_ID);

        assertThat(result.endReason()).isEqualTo(CallEndReason.EVERYONE_DECLINED);
        verify(liveKit).deleteRoom(call.getRoomName());
        verify(groupService).notifyGroup(GROUP, CallLifecycleService.ENDED_NOTIFICATION_TYPE, "Call ended",
                "The group call has ended", List.of(), Map.of(
                        "callId", call.getId().toString(),
                        "groupId", GROUP.toString(),
                        "endReason", "EVERYONE_DECLINED"));
    }

    @Test
    void aDeclineIsStillRecordedWhenTheMembersCannotBeListed() {
        when(groupService.getMemberIds(GROUP))
                .thenThrow(new GroupServiceException("GetMemberIds", Status.UNAVAILABLE.asRuntimeException()));
        when(store.decline(eq(call.getId()), eq(MEMBER_ID), isNull(), eq(NOW)))
                .thenReturn(new CallStateStore.Outcome(call, true, false));

        assertThat(lifecycle.decline(call.getId(), MEMBER_ID).status()).isEqualTo(CallStatus.RINGING);
    }

    @Test
    void anActiveCallDoesNotNeedTheMemberList() {
        call.answer();
        when(store.decline(eq(call.getId()), eq(MEMBER_ID), isNull(), eq(NOW)))
                .thenReturn(new CallStateStore.Outcome(call, true, false));

        lifecycle.decline(call.getId(), MEMBER_ID);

        verify(groupService, never()).getMemberIds(any());
    }

    @Test
    @Tag("TC-CALL-05")
    void decliningAgainTellsNobody() {
        when(store.decline(any(), any(), any(), any())).thenReturn(new CallStateStore.Outcome(call, false, false));

        lifecycle.decline(call.getId(), MEMBER_ID);

        verify(groupService, never()).notifyUsers(any(), any(), any(), any(), any());
    }

    // FR-CALL-05 leave

    @Test
    @Tag("TC-CALL-06")
    void leavingDisconnectsTheUserFromTheRoom() {
        call.answer();
        when(store.leave(call.getId(), MEMBER_ID, NOW)).thenReturn(new CallStateStore.Outcome(call, true, false));

        assertThat(lifecycle.leave(call.getId(), MEMBER_ID).status()).isEqualTo(CallStatus.ACTIVE);

        verify(liveKit).removeParticipant(call.getRoomName(), MEMBER_ID.toString());
        verify(presence).left(call.getId(), MEMBER_ID);
        verify(presence, never()).callEnded(any());
        verify(liveKit, never()).deleteRoom(any());
        verify(groupService, never()).notifyGroup(any(), any(), any(), any(), any(), any());
    }

    @Test
    @Tag("TC-CALL-06")
    void theLastOneOutEndsTheCall() {
        when(store.leave(call.getId(), CALLER, NOW)).thenAnswer(invocation -> {
            call.end(NOW, CallEndReason.EVERYONE_LEFT, null);
            return new CallStateStore.Outcome(call, true, true);
        });

        CallDto result = lifecycle.leave(call.getId(), CALLER);

        assertThat(result.status()).isEqualTo(CallStatus.ENDED);
        assertThat(result.endReason()).isEqualTo(CallEndReason.EVERYONE_LEFT);
        verify(liveKit).deleteRoom(call.getRoomName());
        verify(groupService).notifyGroup(eq(GROUP), eq(CallLifecycleService.ENDED_NOTIFICATION_TYPE), any(), any(),
                eq(List.of()), any());
        verify(presence).callEnded(call.getId());
        verify(presence, never()).left(any(), any());
    }

    @Test
    void aLeaveStandsWhenLiveKitCannotBeReached() {
        when(store.leave(call.getId(), MEMBER_ID, NOW)).thenReturn(new CallStateStore.Outcome(call, true, false));
        doThrow(new LiveKitException("down", null)).when(liveKit).removeParticipant(any(), any());

        assertThat(lifecycle.leave(call.getId(), MEMBER_ID).callId()).isEqualTo(call.getId());
    }

    @Test
    void someoneNotInTheCallMustBeAMemberToHearAboutIt() {
        UUID stranger = UUID.randomUUID();
        when(groupService.memberRole(GROUP, stranger)).thenReturn(Optional.empty());
        when(store.leave(call.getId(), stranger, NOW)).thenReturn(new CallStateStore.Outcome(call, false, false));

        assertRefused(() -> lifecycle.leave(call.getId(), stranger), Reason.FORBIDDEN,
                "You are not a member of this group");
        verifyNoInteractions(liveKit, presence);
    }

    @Test
    void someoneRemovedFromTheGroupCanStillLeaveACallTheyAreIn() {
        when(groupService.memberRole(GROUP, MEMBER_ID)).thenReturn(Optional.empty());
        when(store.leave(call.getId(), MEMBER_ID, NOW)).thenReturn(new CallStateStore.Outcome(call, true, false));

        lifecycle.leave(call.getId(), MEMBER_ID);

        verify(liveKit).removeParticipant(call.getRoomName(), MEMBER_ID.toString());
    }

    // FR-CALL-06 end

    @Test
    @Tag("TC-CALL-07")
    void theCallerEndsTheCallForEveryone() {
        when(store.endByUser(call.getId(), CALLER, NOW)).thenAnswer(invocation -> {
            call.end(NOW, CallEndReason.ENDED_BY_USER, CALLER);
            return new CallStateStore.Outcome(call, true, true);
        });

        CallDto result = lifecycle.end(call.getId(), CALLER);

        assertThat(result.status()).isEqualTo(CallStatus.ENDED);
        assertThat(result.endedAt()).isEqualTo(NOW);
        verify(liveKit).deleteRoom(call.getRoomName());
        verify(groupService).notifyGroup(GROUP, CallLifecycleService.ENDED_NOTIFICATION_TYPE, "Call ended",
                "The group call has ended", List.of(CALLER), Map.of(
                        "callId", call.getId().toString(),
                        "groupId", GROUP.toString(),
                        "endReason", "ENDED_BY_USER"));
        verify(presence).callEnded(call.getId());
    }

    @ParameterizedTest
    @ValueSource(strings = {"OWNER", "ADMIN"})
    @Tag("TC-CALL-07")
    void aGroupOwnerOrAdminMayEndSomeoneElsesCall(String role) {
        when(groupService.memberRole(GROUP, MEMBER_ID)).thenReturn(Optional.of(role));
        when(store.endByUser(call.getId(), MEMBER_ID, NOW)).thenReturn(new CallStateStore.Outcome(call, true, true));
        call.end(NOW, CallEndReason.ENDED_BY_USER, MEMBER_ID);

        lifecycle.end(call.getId(), MEMBER_ID);

        verify(store).endByUser(call.getId(), MEMBER_ID, NOW);
    }

    @Test
    @Tag("TC-CALL-07")
    void anOrdinaryMemberMayNotEndSomeoneElsesCall() {
        assertRefused(() -> lifecycle.end(call.getId(), MEMBER_ID), Reason.FORBIDDEN,
                "Only the person who started the call or a group admin can end it for everyone");
        verifyNoInteractions(store, liveKit);
    }

    @Test
    void aCallerWhoLeftTheGroupMayNotEndTheCall() {
        when(groupService.memberRole(GROUP, CALLER)).thenReturn(Optional.empty());

        assertRefused(() -> lifecycle.end(call.getId(), CALLER), Reason.FORBIDDEN,
                "You are not a member of this group");
        verifyNoInteractions(store);
    }

    @Test
    @Tag("TC-CALL-07")
    void endingAnEndedCallChangesNothing() {
        call.end(NOW.minusSeconds(5), CallEndReason.EVERYONE_LEFT, null);
        when(store.endByUser(call.getId(), CALLER, NOW)).thenReturn(new CallStateStore.Outcome(call, false, false));

        CallDto result = lifecycle.end(call.getId(), CALLER);

        assertThat(result.endReason()).isEqualTo(CallEndReason.EVERYONE_LEFT);
        verifyNoInteractions(liveKit, presence);
        verify(groupService, never()).notifyGroup(any(), any(), any(), any(), any(), any());
    }

    @Test
    void theCallEndsEvenWhenItsRoomCannotBeClosedOrTheGroupTold() {
        when(store.endByUser(call.getId(), CALLER, NOW)).thenAnswer(invocation -> {
            call.end(NOW, CallEndReason.ENDED_BY_USER, CALLER);
            return new CallStateStore.Outcome(call, true, true);
        });
        doThrow(new LiveKitException("down", null)).when(liveKit).deleteRoom(any());
        when(groupService.notifyGroup(any(), any(), any(), any(), any(), any()))
                .thenThrow(new GroupServiceException("NotifyGroup", Status.UNAVAILABLE.asRuntimeException()));

        assertThat(lifecycle.end(call.getId(), CALLER).status()).isEqualTo(CallStatus.ENDED);
    }

    // FR-CALL-07 mute and video

    @Test
    void mutingNeedsNoRules() {
        CallParticipantEntity participant = new CallParticipantEntity(call.getId(), MEMBER_ID, NOW, true, true);
        when(store.updateMedia(call.getId(), MEMBER_ID, true, null, true)).thenReturn(participant);

        ParticipantDto result = lifecycle.updateMedia(call.getId(), MEMBER, new UpdateMediaRequest(true, null));

        assertThat(result.muted()).isTrue();
        verifyNoInteractions(ruleService);
    }

    @Test
    void turningTheCameraOnIsCheckedAgainstTheRules() {
        when(ruleService.getEffectiveRules("org-1", "IN-KL")).thenReturn(new EffectiveCallRules(true, 8, 60, false));
        when(store.updateMedia(call.getId(), MEMBER_ID, null, true, false))
                .thenThrow(new CallException(Reason.FORBIDDEN, "Video is not allowed in this call"));

        assertRefused(() -> lifecycle.updateMedia(call.getId(), MEMBER, new UpdateMediaRequest(null, true)),
                Reason.FORBIDDEN, "Video is not allowed in this call");
    }

    @Test
    void aCallEndsOnlyOnce() {
        call.end(NOW, CallEndReason.ENDED_BY_USER, CALLER);

        assertThatThrownBy(() -> call.end(NOW, CallEndReason.EVERYONE_LEFT, null))
                .isInstanceOf(IllegalStateException.class);
    }

    private CallEntity call(CallType type) {
        CallEntity entity = new CallEntity(GROUP, "call-" + UUID.randomUUID(), type, CALLER, "IN-KL", "org-1", null,
                NOW.minusSeconds(30));
        ReflectionTestUtils.setField(entity, "id", UUID.randomUUID());
        return entity;
    }

    private JsonNode claims(String token) {
        String payload = token.split("\\.")[1];
        return jsonMapper.readTree(new String(Base64.getUrlDecoder().decode(payload), StandardCharsets.UTF_8));
    }

    private static List<String> sources(JsonNode video) {
        return video.get("canPublishSources").valueStream().map(JsonNode::asString).toList();
    }

    private static void assertRefused(Runnable action, Reason reason, String message) {
        CallException ex = catchThrowableOfType(CallException.class, action::run);
        assertThat(ex).as("expected a CallException").isNotNull();
        assertThat(ex.getReason()).isEqualTo(reason);
        assertThat(ex.getMessage()).isEqualTo(message);
    }
}
