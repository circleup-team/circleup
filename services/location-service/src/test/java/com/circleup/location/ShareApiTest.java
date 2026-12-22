package com.circleup.location;

import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.config.LocationSecurityConfig;
import com.circleup.location.controller.ShareController;
import com.circleup.location.rules.*;
import com.circleup.location.service.ShareService;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(ShareController.class)
@Import({LocationSecurityConfig.class, LocationExceptionHandler.class})
class ShareApiTest {
    @Autowired MockMvc mvc;
    @MockitoBean ShareService service;
    final CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "south");
    final UUID group = UUID.randomUUID();
    final String path = "/api/v1/groups/" + group + "/location/";
    final org.springframework.test.web.servlet.request.RequestPostProcessor auth =
            authentication(new UsernamePasswordAuthenticationToken(user, null, List.of()));

    @Test
    void invalidRequestsNeverReachService() throws Exception {
        for (String body : List.of("{}", "{\"lat\":1}", "{\"lat\":91,\"lng\":0}", "{\"lat\":0,\"lng\":-181}",
                "{\"lat\":1,\"lng\":2,\"label\":\"" + "a".repeat(256) + "\"}",
                "{\"lat\":1,\"lng\":2,\"userId\":\"other\"}")) {
            mvc.perform(post(path + "pins").with(auth).contentType("application/json").content(body))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/v1/groups/1-1-1-1-1/location/shares").with(auth)
                .contentType("application/json").content("{\"durationMinutes\":15}")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/location/shares/me")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test
    void usesAuthenticatedOwnerAndSharedErrors() throws Exception {
        mvc.perform(post(path + "pins").with(auth).contentType("application/json").content("{\"lat\":90,\"lng\":180}"))
                .andExpect(status().isCreated());
        verify(service).pin(user, group, 90, 180, null);
        when(service.start(user, group, 481)).thenThrow(new LocationRuleViolation("INVALID_SHARE_DURATION", "Too long"));
        mvc.perform(post(path + "shares").with(auth).contentType("application/json").content("{\"durationMinutes\":481}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value("INVALID_SHARE_DURATION"));
    }
}
