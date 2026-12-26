package com.circleup.chat.messages;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import java.time.Duration;
import java.time.Instant;

/** How long a pin lasts, as the app asks for it. */
public enum PinDuration {

    DAY("24h", Duration.ofHours(24)),
    WEEK("7d", Duration.ofDays(7)),
    ALWAYS("always", null);

    private final String code;
    private final Duration length;

    PinDuration(String code, Duration length) {
        this.code = code;
        this.length = length;
    }

    /** {@code null} is what apps send that do not know about durations: the pin stays. */
    public static PinDuration of(String code) {
        if (code == null) {
            return ALWAYS;
        }
        for (PinDuration duration : values()) {
            if (duration.code.equals(code)) {
                return duration;
            }
        }
        throw new ChatException(Reason.BAD_REQUEST, "duration must be 24h, 7d or always");
    }

    /** Null when the pin does not end by itself. */
    public Instant endsAt(Instant pinnedAt) {
        return length == null ? null : pinnedAt.plus(length);
    }
}
