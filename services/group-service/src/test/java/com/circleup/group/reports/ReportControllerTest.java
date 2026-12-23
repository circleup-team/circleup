package com.circleup.group.reports;

import static org.hamcrest.Matchers.hasItem;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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

class ReportControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    private ReportService reportService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        reportService = mock(ReportService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(
                        new ReportController(reportService),
                        new AdminReportController(reportService)
                )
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
    void submitAndListMyReportsReturnCreatedAndPagedResponses() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID groupId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();
        authenticate(userId, "USER");

        ReportResponse created = new ReportResponse(
                reportId,
                userId,
                groupId,
                null,
                "Spam",
                "Repeated ads",
                ReportStatus.OPEN,
                FIXED_NOW,
                FIXED_NOW
        );
        when(reportService.submitReport(any(CreateReportRequest.class), eq(userId))).thenReturn(created);
        when(reportService.listMyReports(eq(userId), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(created), PageRequest.of(0, 20), 1));

        mockMvc.perform(post("/api/v1/reports")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"groupId":"%s","reason":"Spam","details":"Repeated ads"}
                                """.formatted(groupId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(reportId.toString()))
                .andExpect(jsonPath("$.status").value("OPEN"));

        mockMvc.perform(get("/api/reports"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(reportId.toString()))
                .andExpect(jsonPath("$.totalElements").value(1));

        mockMvc.perform(post("/api/v1/reports")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"groupId":"%s","reason":"  "}
                                """.formatted(groupId)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.fieldErrors[*].field", hasItem("reason")));
    }

    @Test
    void adminReportEndpointsEnforceAdminRoleAndMapErrors() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID adminId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();

        authenticate(userId, "USER");
        mockMvc.perform(get("/api/v1/admin/reports"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403));
        verifyNoInteractions(reportService);

        authenticate(adminId, "ADMIN");
        ReportResponse openReport = new ReportResponse(
                reportId, userId, UUID.randomUUID(), null, "Abuse", null, ReportStatus.OPEN, FIXED_NOW, FIXED_NOW
        );
        ReportResponse resolvedReport = new ReportResponse(
                reportId, userId, openReport.groupId(), null, "Abuse", null, ReportStatus.RESOLVED, FIXED_NOW, FIXED_NOW
        );
        when(reportService.listReports(eq(ReportStatus.OPEN), eq(null), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(openReport), PageRequest.of(0, 20), 1));
        when(reportService.updateReportStatus(reportId, ReportStatus.RESOLVED, "Handled", adminId))
                .thenReturn(resolvedReport);

        mockMvc.perform(get("/api/v1/admin/reports").param("status", "OPEN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(reportId.toString()));

        mockMvc.perform(patch("/api/v1/admin/reports/{reportId}", reportId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status":"RESOLVED","resolutionNote":"Handled"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RESOLVED"));

        when(reportService.updateReportStatus(reportId, ReportStatus.OPEN, null, adminId))
                .thenThrow(Status.ABORTED.withDescription("Cannot reopen report").asRuntimeException());

        mockMvc.perform(put("/api/admin/reports/{reportId}/status", reportId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"status":"OPEN"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));

        UUID missingId = UUID.randomUUID();
        when(reportService.getReport(missingId))
                .thenThrow(Status.NOT_FOUND.withDescription("Report not found: " + missingId).asRuntimeException());

        mockMvc.perform(get("/api/v1/admin/reports/{reportId}", missingId))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));
    }

    private static void authenticate(UUID userId, String role) {
        CurrentUser user = new CurrentUser(userId, role, "IN", "org-1");
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                user, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))
        ));
    }
}
