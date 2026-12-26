package com.circleup.group.settings;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.circleup.common.security.CurrentUser;
import com.circleup.group.group.GroupMemberRepository;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class GroupSettingsControllerTest {

    @Test
    void withTheFeatureOffTheEndpointsAreNotThere() {
        GroupSettingsStore store = mock(GroupSettingsStore.class);
        GroupMemberRepository members = mock(GroupMemberRepository.class);
        GroupSettingsController controller = new GroupSettingsController(store, members, false);
        CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "IN");

        assertThat(codeOf(() -> controller.list(user))).isEqualTo(Status.Code.NOT_FOUND);
        assertThat(codeOf(() -> controller.update(UUID.randomUUID(), new UpdateGroupSettingsRequest(true, null), user)))
                .isEqualTo(Status.Code.NOT_FOUND);
        verifyNoInteractions(store, members);
    }

    private static Status.Code codeOf(Runnable call) {
        return catchThrowableOfType(StatusRuntimeException.class, call::run).getStatus().getCode();
    }
}
