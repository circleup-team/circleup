package com.circleup.chat.presence;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import com.circleup.common.security.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Who may see the caller's online status and last seen. 404 with FEATURE_LAST_SEEN_PRIVACY off. */
@RestController
@RequestMapping("/api/v1/chat/privacy")
public class ChatPrivacyController {

    private final LastSeenPrivacyStore store;
    private final boolean enabled;

    public ChatPrivacyController(
            LastSeenPrivacyStore store,
            @Value("${FEATURE_LAST_SEEN_PRIVACY:true}") boolean enabled
    ) {
        this.store = store;
        this.enabled = enabled;
    }

    @GetMapping
    public ChatPrivacy get(@AuthenticationPrincipal CurrentUser user) {
        requireEnabled();
        boolean hidden = !store.hiddenAmong(List.of(user.userId())).isEmpty();
        return new ChatPrivacy(hidden ? Audience.NOBODY : Audience.EVERYONE);
    }

    @PutMapping
    public ChatPrivacy put(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody ChatPrivacy privacy) {
        requireEnabled();
        if (privacy.lastSeen() == Audience.NOBODY) {
            store.hide(user.userId());
        } else {
            store.show(user.userId());
        }
        return privacy;
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new ChatException(Reason.NOT_FOUND, "Last seen privacy is switched off");
        }
    }

    /** EVERYONE means everyone who shares a group, who are the only ones who can ask. */
    public enum Audience { EVERYONE, NOBODY }

    public record ChatPrivacy(@NotNull(message = "lastSeen must be EVERYONE or NOBODY") Audience lastSeen) {
    }
}
