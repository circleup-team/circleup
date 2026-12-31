package com.circleup.group.friends;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.blocks.UserBlockController;
import com.circleup.group.friends.DirectContactService.Decision;
import com.circleup.group.group.ContactResponse;
import com.circleup.group.group.CreateGroupRequest;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRequestExceptionHandler;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.GroupService;
import com.circleup.group.group.GrpcAuthUserProfileLookup;
import com.jayway.jsonpath.JsonPath;
import io.grpc.Status;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Friends, blocks and privacy through their REST endpoints, on real PostgreSQL and Redis. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"circleup.grpc.enabled=false", "circleup.cleanup.enabled=false"}
)
@Testcontainers(disabledWithoutDocker = true)
class FriendsIntegrationTest {

    private static final UUID ASHA = UUID.fromString("f1111111-1111-4111-8111-111111111111");
    private static final UUID RAVI = UUID.fromString("12222222-2222-4222-8222-222222222222");
    private static final UUID MEERA = UUID.fromString("83333333-3333-4333-8333-333333333333");
    private static final Map<UUID, String> NAMES = Map.of(ASHA, "Asha", RAVI, "Ravi", MEERA, "Meera");
    private static final String FRIENDS = "/api/v1/friends";
    private static final String REQUESTS = FRIENDS + "/requests";
    private static final String PRIVACY = "/api/v1/users/me/privacy";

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

    @MockitoBean
    private GrpcAuthUserProfileLookup auth;
    @Autowired
    private FriendController friendController;
    @Autowired
    private PrivacyController privacyController;
    @Autowired
    private UserBlockController blockController;
    @Autowired
    private DirectContactService contacts;
    @Autowired
    private FriendService friendService;
    @Autowired
    private GroupService groupService;
    @Autowired
    private GroupMemberRepository members;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private StringRedisTemplate redis;

    private MockMvc mvc;

    @BeforeEach
    void reset() {
        for (String table : List.of("friend_requests", "friendships", "privacy_settings", "user_onboarding",
                "user_blocks", "notifications", "groups")) {
            jdbc.update("DELETE FROM " + table);
        }
        redis.execute((RedisCallback<Void>) connection -> {
            connection.serverCommands().flushDb();
            return null;
        });
        when(auth.findDisplayNames(anyCollection())).thenAnswer(call -> {
            Map<UUID, String> found = new LinkedHashMap<>(NAMES);
            found.keySet().retainAll(call.<Collection<UUID>>getArgument(0));
            return found;
        });
        when(auth.findAvatarUrls(anyCollection())).thenReturn(Map.of());
        when(auth.getAccountCreatedAt(any())).thenReturn(Instant.parse("2024-01-01T00:00:00Z"));
        when(auth.requireByEmail(any())).thenReturn(Optional.empty());
        when(auth.requireByPhone(any())).thenReturn(Optional.empty());
        when(auth.requireByEmail("asha@example.com")).thenReturn(Optional.of(ASHA));
        when(auth.requireByEmail("ravi@example.com")).thenReturn(Optional.of(RAVI));
        when(auth.requireByPhone("+919876543210")).thenReturn(Optional.of(RAVI));

        mvc = MockMvcBuilders.standaloneSetup(friendController, privacyController, blockController)
                .setControllerAdvice(new GroupRequestExceptionHandler(), new GlobalExceptionHandler())
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    // ---- requests

    @Test
    void aRequestByEmailIsAnnouncedAndCanBeAccepted() throws Exception {
        add(ASHA, "{\"email\":\" Ravi@Example.com \"}").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("SENT"));
        assertThat(notificationsOf(RAVI)).containsExactly("FRIEND_REQUEST: Asha sent you a friend request.");

        as(RAVI, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].userId").value(ASHA.toString()))
                .andExpect(jsonPath("$[0].displayName").value("Asha"));
        as(RAVI, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$", hasSize(0)));

        // Only the receiver can answer, and only once.
        String id = requestId(RAVI, "incoming");
        as(ASHA, post(REQUESTS + "/" + id + "/accept")).andExpect(status().isNotFound());
        as(RAVI, post(REQUESTS + "/" + id + "/accept")).andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("Asha"));
        as(RAVI, post(REQUESTS + "/" + id + "/accept")).andExpect(status().isNotFound());

        assertThat(notificationsOf(ASHA)).containsExactly("FRIEND_ACCEPTED: Ravi accepted your friend request.");
        as(ASHA, get(FRIENDS)).andExpect(jsonPath("$[0].displayName").value("Ravi"));
        as(ASHA, get(FRIENDS + "?q=rAv")).andExpect(jsonPath("$", hasSize(1)));
        as(ASHA, get(FRIENDS + "?q=zoe")).andExpect(jsonPath("$", hasSize(0)));
        assertThat(contacts.areFriends(RAVI, ASHA)).isTrue();

        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("ALREADY_FRIENDS"));

        as(ASHA, delete(FRIENDS + "/" + RAVI)).andExpect(status().isNoContent());
        as(RAVI, get(FRIENDS)).andExpect(jsonPath("$", hasSize(0)));
        assertThat(contacts.areFriends(ASHA, RAVI)).isFalse();
    }

    @Test
    void aPhoneNumberIsFoundHoweverItIsWritten() throws Exception {
        for (String phone : List.of("98765 43210", "+91 98765-43210", "098765 43210", "919876543210", "0091 9876543210")) {
            jdbc.update("DELETE FROM friend_requests");
            add(ASHA, "{\"phone\":\"" + phone + "\"}").andExpect(status().isAccepted());
            assertThat(requestId(RAVI, "incoming")).as(phone).isNotNull();
        }
        add(ASHA, "{\"phone\":\"12345\"}").andExpect(status().isBadRequest());
        add(ASHA, "{\"email\":\"not an address\"}").andExpect(status().isBadRequest());
        add(ASHA, "{}").andExpect(status().isBadRequest());
        add(ASHA, "{\"phone\":\"9876543210\",\"email\":\"ravi@example.com\"}").andExpect(status().isBadRequest());
    }

    @Test
    void aRequestCanBeDeclinedOrCancelledAndSentAgain() throws Exception {
        add(ASHA, "{\"email\":\"ravi@example.com\"}");
        as(RAVI, post(REQUESTS + "/" + requestId(RAVI, "incoming") + "/decline")).andExpect(status().isNoContent());
        as(RAVI, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(0)));
        assertThat(notificationsOf(ASHA)).isEmpty();

        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isAccepted());
        String id = requestId(ASHA, "outgoing");
        as(RAVI, delete(REQUESTS + "/" + id)).andExpect(status().isNotFound());
        as(ASHA, delete(REQUESTS + "/" + id)).andExpect(status().isNoContent());
        as(RAVI, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(0)));
        assertThat(contacts.areFriends(ASHA, RAVI)).isFalse();
        assertThat(jdbc.queryForList("SELECT status FROM friend_requests ORDER BY created_at", String.class))
                .containsExactly("DECLINED", "CANCELLED");
    }

    @Test
    void nobodyLearnsWhetherAnAccountExists() throws Exception {
        for (String email : List.of("ravi@example.com", "nobody@example.com")) {
            String body = "{\"email\":\"" + email + "\"}";
            add(ASHA, body).andExpect(status().isAccepted())
                    .andExpect(content().json("{\"status\":\"SENT\",\"message\":\"Friend request sent\"}"));
            add(ASHA, body).andExpect(status().isConflict())
                    .andExpect(jsonPath("$.error").value("REQUEST_ALREADY_PENDING"));
            // The list only has what was typed.
            as(ASHA, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$", hasSize(1)))
                    .andExpect(jsonPath("$[0].displayName").value(email))
                    .andExpect(jsonPath("$[0].userId").doesNotExist());
            as(ASHA, delete(REQUESTS + "/" + requestId(ASHA, "outgoing"))).andExpect(status().isNoContent());
        }
        // The phone number of someone who was asked by email answers like any other.
        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isAccepted());
        add(ASHA, "{\"phone\":\"9876543210\"}").andExpect(status().isAccepted());
        as(RAVI, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(1)));
    }

    @Test
    void withoutAuthServiceNothingIsKept() throws Exception {
        when(auth.requireByEmail(any())).thenThrow(Status.UNAVAILABLE.asRuntimeException());
        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isServiceUnavailable());
        as(ASHA, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void askingSomeoneWhoAskedFirstMakesFriends() throws Exception {
        add(RAVI, "{\"email\":\"asha@example.com\"}");
        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("ACCEPTED"));
        assertThat(contacts.areFriends(ASHA, RAVI)).isTrue();
        assertThat(notificationsOf(RAVI)).containsExactly("FRIEND_ACCEPTED: Asha accepted your friend request.");
        as(ASHA, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(0)));
        as(RAVI, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void requestsCrossingEachOtherEndInOneFriendship() throws Exception {
        for (int round = 0; round < 10; round++) {
            jdbc.update("DELETE FROM friend_requests");
            jdbc.update("DELETE FROM friendships");
            Callable<Object> asha = () -> friendService.send(ASHA, new SendFriendRequest("ravi@example.com", null, null));
            Callable<Object> ravi = () -> friendService.send(RAVI, new SendFriendRequest("asha@example.com", null, null));
            try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
                for (Future<Object> sent : pool.invokeAll(List.of(asha, ravi))) {
                    sent.get();
                }
            }
            assertThat(contacts.areFriends(ASHA, RAVI)).isTrue();
        }
    }

    @Test
    void addingOneselfIsRefused() throws Exception {
        add(ASHA, "{\"email\":\"asha@example.com\"}").andExpect(status().is(422))
                .andExpect(jsonPath("$.error").value("CANNOT_ADD_SELF"));
        add(ASHA, "{\"userId\":\"" + ASHA + "\"}").andExpect(status().is(422));
    }

    @Test
    void onlyTwentyRequestsAnHour() throws Exception {
        for (int i = 0; i < 20; i++) {
            add(ASHA, "{\"email\":\"person" + i + "@example.com\"}").andExpect(status().isAccepted());
        }
        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("TOO_MANY_REQUESTS"));
        assertThat(redis.getExpire(FriendRequestLimiter.KEY_PREFIX + ASHA)).isBetween(3500L, 3600L);
        add(RAVI, "{\"email\":\"asha@example.com\"}").andExpect(status().isAccepted());
    }

    // ---- suggestions and access

    @Test
    void suggestsPeopleFromMyGroupsWhoAreNoFriendsYet() throws Exception {
        group("Goa trip", ASHA, RAVI, MEERA);
        group("Book club", ASHA, MEERA);
        as(ASHA, get(FRIENDS + "/suggestions")).andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].displayName").value("Meera"))
                .andExpect(jsonPath("$[0].sharedGroupCount").value(2))
                .andExpect(jsonPath("$[1].displayName").value("Ravi"))
                .andExpect(jsonPath("$[1].sharedGroupName").value("Goa trip"));

        add(ASHA, "{\"userId\":\"" + MEERA + "\"}").andExpect(status().isAccepted());
        add(ASHA, "{\"userId\":\"" + MEERA + "\"}").andExpect(status().isConflict());
        as(ASHA, get(FRIENDS + "/suggestions")).andExpect(jsonPath("$", hasSize(1)));
        as(MEERA, get(FRIENDS + "/suggestions")).andExpect(jsonPath("$", hasSize(1)));
        as(ASHA, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$[0].displayName").value("Meera"));

        as(ASHA, post("/api/v1/blocks/" + RAVI)).andExpect(status().isCreated());
        as(ASHA, get(FRIENDS + "/suggestions")).andExpect(jsonPath("$", hasSize(0)));
        as(RAVI, get(FRIENDS + "/suggestions")).andExpect(jsonPath("$", hasSize(1)));

        add(ASHA, "{\"userId\":\"" + UUID.randomUUID() + "\"}").andExpect(status().isNotFound());
    }

    @Test
    void accessSaysHowTwoPeopleStand() throws Exception {
        group("Goa trip", ASHA, RAVI, MEERA);
        privacy(RAVI, "{\"dmPolicy\":\"FRIENDS_ONLY\"}");
        add(ASHA, "{\"userId\":\"" + RAVI + "\"}");
        add(MEERA, "{\"userId\":\"" + ASHA + "\"}");
        as(ASHA, get(FRIENDS + "/access?userIds=" + RAVI + "," + MEERA + "," + ASHA)).andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].relation").value("OUTGOING"))
                .andExpect(jsonPath("$[0].displayName").value("Ravi"))
                .andExpect(jsonPath("$[0].canMessage").value(false))
                .andExpect(jsonPath("$[0].canCall").value(true))
                .andExpect(jsonPath("$[1].relation").value("INCOMING"))
                .andExpect(jsonPath("$[1].requestId").value(requestId(ASHA, "incoming")))
                .andExpect(jsonPath("$[1].canMessage").value(true));
        add(RAVI, "{\"userId\":\"" + ASHA + "\"}").andExpect(jsonPath("$.status").value("ACCEPTED"));
        as(ASHA, get(FRIENDS + "/access?userIds=" + RAVI)).andExpect(jsonPath("$[0].relation").value("FRIEND"))
                .andExpect(jsonPath("$[0].canMessage").value(true));
        as(RAVI, post("/api/v1/blocks/" + ASHA));
        as(ASHA, get(FRIENDS + "/access?userIds=" + RAVI)).andExpect(jsonPath("$[0].relation").value("NONE"))
                .andExpect(jsonPath("$[0].blocked").value(true))
                .andExpect(jsonPath("$[0].canCall").value(false));
    }

    @Test
    void aFriendWhoSharesNoGroupIsAContactToo() throws Exception {
        group("Goa trip", ASHA, MEERA);
        befriend(ASHA, RAVI);
        befriend(ASHA, MEERA);
        assertThat(groupService.listContacts(ASHA))
                .extracting(ContactResponse::displayName, ContactResponse::sharedGroupCount, ContactResponse::primarySharedGroupName)
                .containsExactly(tuple("Meera", 1, "Goa trip"), tuple("Ravi", 0, null));
    }

    // ---- blocks

    @Test
    void aBlockEndsTheFriendshipAndOpenRequests() throws Exception {
        befriend(ASHA, RAVI);
        as(ASHA, post("/api/v1/blocks/" + RAVI)).andExpect(status().isCreated());
        assertThat(contacts.areFriends(ASHA, RAVI)).isFalse();
        as(ASHA, get("/api/v1/blocks")).andExpect(jsonPath("$[0].displayName").value("Ravi"));

        // Whoever blocked has to unblock first; the other one is not told by a request to an address.
        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("USER_BLOCKED"));
        add(RAVI, "{\"email\":\"asha@example.com\"}").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("SENT"));
        as(ASHA, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(0)));
        assertThat(notificationsOf(ASHA)).noneMatch(text -> text.startsWith("FRIEND_REQUEST"));

        // Unblocking brings nothing back.
        as(ASHA, delete("/api/v1/blocks/" + RAVI)).andExpect(status().isOk());
        assertThat(contacts.areFriends(ASHA, RAVI)).isFalse();

        add(ASHA, "{\"email\":\"ravi@example.com\"}").andExpect(status().isAccepted());
        as(RAVI, post("/api/v1/blocks/" + ASHA)).andExpect(status().isCreated());
        as(RAVI, get(REQUESTS + "?direction=incoming")).andExpect(jsonPath("$", hasSize(0)));
        as(ASHA, get(REQUESTS + "?direction=outgoing")).andExpect(jsonPath("$", hasSize(0)));
    }

    // ---- who may message and call

    @Test
    void theThreePoliciesDecideWhoMayContactMe() throws Exception {
        UUID stranger = UUID.randomUUID();
        group("Goa trip", ASHA, MEERA);
        befriend(ASHA, RAVI);

        // The default: friends and people in my groups.
        as(ASHA, get(PRIVACY)).andExpect(jsonPath("$.dmPolicy").value("FRIENDS_AND_GROUPS"))
                .andExpect(jsonPath("$.callPolicy").value("FRIENDS_AND_GROUPS"));
        assertMayContactAsha(RAVI, true);
        assertMayContactAsha(MEERA, true);
        assertMayContactAsha(stranger, false);

        privacy(ASHA, "{\"dmPolicy\":\"FRIENDS_ONLY\",\"callPolicy\":\"FRIENDS_ONLY\"}");
        assertMayContactAsha(RAVI, true);
        assertMayContactAsha(MEERA, false);
        assertMayContactAsha(stranger, false);
        // It is about being contacted only.
        assertThat(contacts.canDirectMessage(ASHA, MEERA)).isEqualTo(new Decision(true, false));

        privacy(ASHA, "{\"dmPolicy\":\"EVERYONE\",\"callPolicy\":\"EVERYONE\"}");
        assertMayContactAsha(MEERA, true);
        assertMayContactAsha(stranger, true);

        // Each one on its own.
        privacy(ASHA, "{\"callPolicy\":\"FRIENDS_ONLY\"}").andExpect(jsonPath("$.dmPolicy").value("EVERYONE"));
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isTrue();
        assertThat(contacts.canDirectCall(MEERA, ASHA).allowed()).isFalse();

        privacy(ASHA, "{}").andExpect(status().isBadRequest());
        privacy(ASHA, "{\"dmPolicy\":\"NOBODY\"}").andExpect(status().isBadRequest());
        assertThat(contacts.canDirectMessage(ASHA, ASHA).allowed()).isFalse();
    }

    @Test
    void everyChangeCountsAtOnceAlthoughAnswersAreCached() throws Exception {
        UUID group = group("Goa trip", ASHA);
        privacy(ASHA, "{\"dmPolicy\":\"FRIENDS_AND_GROUPS\"}");
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isFalse();
        members.saveAndFlush(new GroupMemberEntity(group, MEERA, GroupRole.MEMBER));
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isTrue();
        assertThat(redis.hasKey(DirectContactCache.pairKey(ASHA, MEERA))).isTrue();
        assertThat(redis.hasKey(DirectContactCache.PRIVACY_PREFIX + ASHA)).isTrue();

        privacy(ASHA, "{\"dmPolicy\":\"FRIENDS_ONLY\"}");
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isFalse();
        befriend(ASHA, MEERA);
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isTrue();
        as(ASHA, delete(FRIENDS + "/" + MEERA));
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isFalse();

        privacy(ASHA, "{\"dmPolicy\":\"EVERYONE\"}");
        as(MEERA, post("/api/v1/blocks/" + ASHA));
        assertThat(contacts.canDirectMessage(MEERA, ASHA)).isEqualTo(new Decision(false, true));
        assertThat(contacts.canDirectCall(ASHA, MEERA)).isEqualTo(new Decision(false, true));
        as(MEERA, delete("/api/v1/blocks/" + ASHA));
        assertThat(contacts.canDirectMessage(MEERA, ASHA).allowed()).isTrue();
    }

    // ---- steps after sign-up

    @Test
    void theStepsAfterSignUpAreRememberedPerUser() throws Exception {
        as(ASHA, get(FRIENDS + "/onboarding")).andExpect(jsonPath("$.done").value(false));
        as(ASHA, put(FRIENDS + "/onboarding")).andExpect(jsonPath("$.done").value(true));
        as(ASHA, put(FRIENDS + "/onboarding")).andExpect(status().isOk());
        as(ASHA, get(FRIENDS + "/onboarding")).andExpect(jsonPath("$.done").value(true));
        as(RAVI, get(FRIENDS + "/onboarding")).andExpect(jsonPath("$.done").value(false));
    }

    @Test
    void everythingNeedsASignedInUserAndTheFeature() throws Exception {
        mvc.perform(get(FRIENDS)).andExpect(status().isUnauthorized());
        mvc.perform(get(PRIVACY)).andExpect(status().isUnauthorized());
        MockMvc off = MockMvcBuilders.standaloneSetup(new FriendController(friendService, null, false))
                .setControllerAdvice(new GlobalExceptionHandler())
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
        off.perform(get(FRIENDS)).andExpect(status().isNotFound());
    }

    private void assertMayContactAsha(UUID who, boolean allowed) {
        assertThat(contacts.canDirectMessage(who, ASHA)).isEqualTo(new Decision(allowed, false));
        assertThat(contacts.canDirectCall(who, ASHA)).isEqualTo(new Decision(allowed, false));
    }

    private ResultActions add(UUID user, String body) throws Exception {
        return as(user, post(REQUESTS).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions privacy(UUID user, String body) throws Exception {
        return as(user, put(PRIVACY).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions as(UUID user, MockHttpServletRequestBuilder request) throws Exception {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new CurrentUser(user, "USER", "IN"), null, List.of()));
        return mvc.perform(request);
    }

    private String requestId(UUID user, String direction) throws Exception {
        String json = as(user, get(REQUESTS + "?direction=" + direction)).andReturn().getResponse().getContentAsString();
        return JsonPath.read(json, "$[0].id");
    }

    private void befriend(UUID one, UUID other) {
        friendService.send(one, new SendFriendRequest(null, null, other));
        friendService.send(other, new SendFriendRequest(null, null, one));
        assertThat(contacts.areFriends(one, other)).isTrue();
    }

    private UUID group(String name, UUID owner, UUID... others) {
        UUID id = groupService.createGroup(new CreateGroupRequest(name, null, null), owner).id();
        for (UUID other : others) {
            members.saveAndFlush(new GroupMemberEntity(id, other, GroupRole.MEMBER));
        }
        return id;
    }

    private List<String> notificationsOf(UUID user) {
        return jdbc.queryForList(
                "SELECT notification_type || ': ' || message FROM notifications WHERE user_id = ? ORDER BY created_at",
                String.class, user);
    }
}
