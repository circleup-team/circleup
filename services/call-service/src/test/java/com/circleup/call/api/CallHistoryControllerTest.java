package com.circleup.call.api;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.circleup.call.calls.CallDto;
import com.circleup.call.calls.CallHistoryController;
import com.circleup.call.calls.CallHistoryItemDto;
import com.circleup.call.calls.CallHistoryStore;
import com.circleup.call.calls.CallOutcome;
import com.circleup.call.calls.CallStatus;
import com.circleup.call.calls.CallType;
import com.circleup.call.config.CallSecurityConfig;
import com.circleup.call.exception.CallException;
import com.circleup.call.exception.SecurityErrorHandlers;
import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.assertj.core.api.Assertions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(CallHistoryController.class)
@Import({CallSecurityConfig.class, SecurityErrorHandlers.class})
class CallHistoryControllerTest {

    private static final CurrentUser USER = new CurrentUser(UUID.randomUUID(), "USER", "IN-KL", null);
    private static final String HISTORY = "/api/v1/calls/history";

    @Autowired
    private MockMvc mockMvc;
    @MockitoBean
    private CallHistoryStore store;

    @Test
    void aPageHasTheAskedNumberOfCallsAndSaysWhetherThereAreMore() throws Exception {
        UUID before = UUID.randomUUID();
        when(store.findByUser(USER.userId(), before, 3)).thenReturn(Stream.generate(this::missed).limit(3).toList());

        mockMvc.perform(get(HISTORY).param("before", before.toString()).param("limit", "2").with(login()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].outcome").value("MISSED"))
                .andExpect(jsonPath("$.items[0].call.type").value("AUDIO"))
                .andExpect(jsonPath("$.hasMore").value(true));
    }

    @Test
    void theLimitIsCapped() throws Exception {
        when(store.findByUser(USER.userId(), null, 101)).thenReturn(List.of(missed()));

        mockMvc.perform(get(HISTORY).param("limit", "5000").with(login()))
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.hasMore").value(false));
    }

    @Test
    void badCursorIs400AndNoLoginIs401() throws Exception {
        mockMvc.perform(get(HISTORY).param("before", "nope").with(login())).andExpect(status().isBadRequest());
        mockMvc.perform(get(HISTORY)).andExpect(status().isUnauthorized());
        verifyNoInteractions(store);
    }

    @Test
    void switchedOffItIsNotFound() {
        when(store.findByUser(any(), any(), anyInt())).thenReturn(List.of());

        Assertions.assertThatThrownBy(() -> new CallHistoryController(store, false).list(USER, null, 30))
                .isInstanceOfSatisfying(CallException.class,
                        ex -> Assertions.assertThat(ex.getReason()).isEqualTo(CallException.Reason.NOT_FOUND));
    }

    private CallHistoryItemDto missed() {
        Instant start = Instant.parse("2026-12-21T10:00:00Z");
        return new CallHistoryItemDto(new CallDto(UUID.randomUUID(), UUID.randomUUID(), CallType.AUDIO,
                CallStatus.ENDED, UUID.randomUUID(), null, start, start.plusSeconds(60), null),
                CallOutcome.MISSED, false);
    }

    private static org.springframework.test.web.servlet.request.RequestPostProcessor login() {
        return authentication(new UsernamePasswordAuthenticationToken(
                USER, null, List.of(new SimpleGrantedAuthority("ROLE_USER"))));
    }
}
