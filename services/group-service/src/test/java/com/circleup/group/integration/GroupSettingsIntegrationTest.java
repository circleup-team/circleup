package com.circleup.group.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.CreateGroupRequest;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.notifications.NotificationResponse;
import com.circleup.group.notifications.NotificationService;
import com.circleup.group.settings.GroupSettingsController;
import com.circleup.group.settings.GroupSettingsResponse;
import com.circleup.group.settings.UpdateGroupSettingsRequest;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Mute and archive against the V3 migration on real PostgreSQL. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.grpc.enabled=false", "circleup.cleanup.enabled=false"}
)
@Testcontainers(disabledWithoutDocker = true)
class GroupSettingsIntegrationTest {

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:16-alpine");

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void containerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired
    private GroupSettingsController settings;
    @Autowired
    private GroupService groupService;
    @Autowired
    private GroupMemberRepository members;
    @Autowired
    private NotificationService notifications;

    private final CurrentUser asha = new CurrentUser(UUID.randomUUID(), "USER", "IN");
    private final CurrentUser ravi = new CurrentUser(UUID.randomUUID(), "USER", "IN");
    private UUID group;

    @BeforeEach
    void groupOfTwo() {
        group = groupService.createGroup(new CreateGroupRequest("Goa trip", null, null), asha.userId()).id();
        members.saveAndFlush(new GroupMemberEntity(group, ravi.userId(), GroupRole.MEMBER));
    }

    @Test
    void eachMemberKeepsTheirOwnSettingsAndChangesOneAtATime() {
        assertThat(settings.list(ravi)).isEmpty();

        assertThat(settings.update(group, new UpdateGroupSettingsRequest(true, null), ravi))
                .isEqualTo(new GroupSettingsResponse(group, true, false));
        assertThat(settings.update(group, new UpdateGroupSettingsRequest(null, true), ravi))
                .isEqualTo(new GroupSettingsResponse(group, true, true));
        assertThat(settings.list(ravi)).containsExactly(new GroupSettingsResponse(group, true, true));
        assertThat(settings.list(asha)).isEmpty();

        settings.update(group, new UpdateGroupSettingsRequest(false, false), ravi);
        assertThat(settings.list(ravi)).isEmpty();
    }

    @Test
    void aMutedGroupIsQuietAboutMessagesOnly() {
        settings.update(group, new UpdateGroupSettingsRequest(true, null), ravi);

        assertThat(notified("CHAT_MESSAGE")).containsExactly(asha.userId());
        assertThat(notified("CALL_STARTED")).containsExactlyInAnyOrder(asha.userId(), ravi.userId());

        settings.update(group, new UpdateGroupSettingsRequest(false, true), ravi);
        assertThat(notified("CHAT_MESSAGE")).containsExactlyInAnyOrder(asha.userId(), ravi.userId());
    }

    @Test
    void onlyMembersCanAndLeavingForgetsIt() {
        CurrentUser outsider = new CurrentUser(UUID.randomUUID(), "USER", "IN");
        assertThatThrownBy(() -> settings.update(group, new UpdateGroupSettingsRequest(true, null), outsider))
                .isInstanceOfSatisfying(StatusRuntimeException.class,
                        ex -> assertThat(ex.getStatus().getCode()).isEqualTo(Status.Code.PERMISSION_DENIED));
        assertThatThrownBy(() -> settings.update(group, new UpdateGroupSettingsRequest(null, null), ravi))
                .isInstanceOf(IllegalArgumentException.class);

        settings.update(group, new UpdateGroupSettingsRequest(true, true), ravi);
        groupService.leaveGroup(group, ravi.userId());
        assertThat(settings.list(ravi)).isEmpty();
    }

    private List<UUID> notified(String type) {
        return notifications.notifyGroup(group, "Title", "Text", type, List.of(), Map.of()).stream()
                .map(NotificationResponse::userId)
                .toList();
    }
}
