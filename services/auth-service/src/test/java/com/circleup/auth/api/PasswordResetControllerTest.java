package com.circleup.auth.api;

import static org.hamcrest.Matchers.equalTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.auth.config.AuthSecurityConfig;
import com.circleup.auth.controller.PasswordResetController;
import com.circleup.auth.exception.AuthExceptionHandler;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.exception.SecurityApiErrorHandlers;
import com.circleup.auth.service.PasswordResetService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(PasswordResetController.class)
@Import({AuthSecurityConfig.class, AuthExceptionHandler.class, SecurityApiErrorHandlers.class})
class PasswordResetControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private PasswordResetService service;

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "203.0.113.9                      | 203.0.113.9",  // straight to APISIX
            "203.0.113.9, 172.20.0.3          | 203.0.113.9",  // through Caddy
            "6.6.6.6, 203.0.113.9, 172.20.0.3 | 203.0.113.9",  // the caller made up the first one
            "10.0.0.8, 192.168.1.20           | 192.168.1.20", // a phone on the same Wi-Fi
            "2001:db8::7, ::1                 | 2001:db8::7",
    })
    void countsTheRealClientAddress(String forwardedFor, String expected) throws Exception {
        mockMvc.perform(post("/api/v1/auth/password/forgot").contentType(MediaType.APPLICATION_JSON)
                        .header("X-Forwarded-For", forwardedFor).content("{\"email\":\"a@example.com\"}"))
                .andExpect(status().isAccepted());
        verify(service).requestReset("a@example.com", expected);
    }

    @Test
    void refusesABadAddressAndAWeakPasswordBeforeTheService() throws Exception {
        mockMvc.perform(post("/api/v1/auth/password/forgot").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"nope\"}")).andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/v1/auth/password/reset").contentType(MediaType.APPLICATION_JSON)
                .content("{\"token\":\"t\",\"newPassword\":\"nodigitshere\"}")).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @Test
    void showsTheErrorCodeOfTheService() throws Exception {
        when(service.resetPassword(any())).thenThrow(new AuthRuleViolationException(
                HttpStatus.FORBIDDEN, PasswordResetService.CODE_FEATURE_DISABLED, "off"));
        mockMvc.perform(post("/api/v1/auth/password/reset").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"t\",\"newPassword\":\"NewPass34\"}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error", equalTo("FEATURE_DISABLED")));
    }
}
