package com.circleup.group.group;

import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import io.grpc.Status;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class GroupControllerEdgeCasesTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-21T10:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private static final UUID USER_ID = UUID.fromString("11111111-1111-1111-1111-111111111111");

    private GroupService groupService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        groupService = mock(GroupService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new GroupController(groupService))
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void listGroupsSupportsSortingAndSearchAndRejectsInvalidQueryParameters() throws Exception {
        authenticate(USER_ID);
        UUID groupId = UUID.randomUUID();
        GroupResponse response = new GroupResponse(
                groupId, "Alpha", USER_ID, "Desc", Map.of(), 2L, FIXED_NOW, FIXED_NOW
        );
        PageRequest expectedPageRequest = PageRequest.of(1, 5, Sort.by(Sort.Direction.ASC, "name"));
        when(groupService.listGroups(USER_ID, "alp", expectedPageRequest))
                .thenReturn(new PageImpl<>(List.of(response), expectedPageRequest, 6));

        mockMvc.perform(get("/api/groups")
                        .param("page", "1")
                        .param("size", "5")
                        .param("sortBy", "name")
                        .param("sortDir", "asc")
                        .param("search", "  alp "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page").value(1))
                .andExpect(jsonPath("$.size").value(5))
                .andExpect(jsonPath("$.totalElements").value(6))
                .andExpect(jsonPath("$.content[0].name").value("Alpha"));

        verify(groupService).listGroups(USER_ID, "alp", expectedPageRequest);

        mockMvc.perform(get("/api/groups").param("page", "-1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.path").value("/api/groups"));

        mockMvc.perform(get("/api/groups").param("size", "101"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));

        mockMvc.perform(get("/api/groups").param("sortBy", "ownerId"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("Unsupported sortBy")));

        mockMvc.perform(get("/api/groups").param("sortDir", "sideways"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("Unsupported sortDir")));
    }

    @Test
    void invalidUuidPathAndMalformedJsonReturn400ApiError() throws Exception {
        authenticate(USER_ID);

        mockMvc.perform(get("/api/groups/not-a-uuid"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.error").value("Bad Request"))
                .andExpect(jsonPath("$.path").value("/api/groups/not-a-uuid"));

        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{invalid-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Malformed JSON request body"))
                .andExpect(jsonPath("$.path").value("/api/groups"));

        verifyNoInteractions(groupService);
    }

    @Test
    void createGroupWithOverlongNameReturnsValidationApiError() throws Exception {
        authenticate(USER_ID);
        String overlongName = "n".repeat(121);

        mockMvc.perform(post("/api/groups")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"" + overlongName + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("Validation failed"))
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("name")));

        verifyNoInteractions(groupService);
    }

    @Test
    void putRequiresNameAndPatchPropagates404And400ApiError() throws Exception {
        authenticate(USER_ID);
        UUID groupId = UUID.randomUUID();

        mockMvc.perform(put("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\"missing name\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.message").value("name is required for PUT"));

        when(groupService.updateGroup(eq(groupId), any(UpdateGroupRequest.class), eq(USER_ID)))
                .thenThrow(Status.NOT_FOUND.withDescription("Group not found: " + groupId).asRuntimeException());

        mockMvc.perform(patch("/api/groups/{groupId}", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\"updated\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.error").value("Not Found"))
                .andExpect(jsonPath("$.path").value("/api/groups/" + groupId));
    }

    @Test
    void deleteMissingGroupReturns404AndUnauthenticatedRequestsReturn401() throws Exception {
        UUID groupId = UUID.randomUUID();

        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.error").value("Unauthorized"));

        authenticate(USER_ID);
        doThrow(Status.NOT_FOUND.withDescription("Group not found: " + groupId).asRuntimeException())
                .when(groupService).deleteGroup(groupId, USER_ID);

        mockMvc.perform(delete("/api/groups/{groupId}", groupId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.path").value("/api/groups/" + groupId));
    }

    private static void authenticate(UUID userId) {
        CurrentUser principal = new CurrentUser(userId, "USER", "EU");
        var auth = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_USER"))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);
    }
}
