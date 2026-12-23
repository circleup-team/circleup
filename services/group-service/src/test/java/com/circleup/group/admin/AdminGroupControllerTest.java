package com.circleup.group.admin;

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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.common.error.GlobalExceptionHandler;
import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupRequestExceptionHandler;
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
import org.springframework.data.domain.Pageable;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AdminGroupControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private AdminGroupService adminGroupService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        adminGroupService = mock(AdminGroupService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new AdminGroupController(adminGroupService))
                .setControllerAdvice(
                        new GroupRequestExceptionHandler(FIXED_CLOCK),
                        new GlobalExceptionHandler(FIXED_CLOCK)
                )
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void rejectsNonAdminUserWith403AndUnauthenticatedWith401() throws Exception {
        mockMvc.perform(get("/api/v1/admin/groups"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));

        authenticate(UUID.randomUUID(), "USER");
        mockMvc.perform(get("/api/v1/admin/groups"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));

        verifyNoInteractions(adminGroupService);
    }

    @Test
    void adminCanListInspectFreezeUnfreezeAndDeleteGroups() throws Exception {
        UUID adminId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        authenticate(adminId, "ADMIN");

        AdminGroupResponse active = new AdminGroupResponse(
                groupId, "Hikers", ownerId, "Desc", Map.of(), 5L, 2L, false, null, null, FIXED_NOW, FIXED_NOW
        );
        AdminGroupResponse frozen = new AdminGroupResponse(
                groupId, "Hikers", ownerId, "Desc", Map.of(), 5L, 2L, true, FIXED_NOW, "Abuse", FIXED_NOW, FIXED_NOW
        );

        when(adminGroupService.listGroups(eq("Hike"), eq(false), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(active), PageRequest.of(0, 20), 1));
        when(adminGroupService.getGroup(groupId)).thenReturn(active);
        when(adminGroupService.freezeGroup(groupId, "Abuse", adminId)).thenReturn(frozen);
        when(adminGroupService.unfreezeGroup(groupId, adminId)).thenReturn(active);

        mockMvc.perform(get("/api/v1/admin/groups").param("search", "Hike").param("frozen", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(groupId.toString()))
                .andExpect(jsonPath("$.content[0].openReportCount").value(2));

        mockMvc.perform(get("/api/admin/groups/{groupId}", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(groupId.toString()));

        mockMvc.perform(patch("/api/v1/admin/groups/{groupId}/freeze", groupId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason":"Abuse"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.frozen").value(true))
                .andExpect(jsonPath("$.frozenReason").value("Abuse"));

        mockMvc.perform(put("/api/v1/admin/groups/{groupId}/unfreeze", groupId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.frozen").value(false));

        mockMvc.perform(delete("/api/v1/admin/groups/{groupId}", groupId))
                .andExpect(status().isNoContent());
        verify(adminGroupService).deleteGroup(groupId, adminId);

        UUID missingGroupId = UUID.randomUUID();
        doThrow(Status.NOT_FOUND.withDescription("Group not found: " + missingGroupId).asRuntimeException())
                .when(adminGroupService).getGroup(missingGroupId);

        mockMvc.perform(get("/api/v1/admin/groups/{groupId}", missingGroupId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));

        mockMvc.perform(get("/api/v1/admin/groups").param("sortBy", "invalidField"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    private static void authenticate(UUID userId, String role) {
        CurrentUser user = new CurrentUser(userId, role, "IN", "org-1");
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
