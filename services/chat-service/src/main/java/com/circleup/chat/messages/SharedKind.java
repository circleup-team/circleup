package com.circleup.chat.messages;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import java.util.Locale;

/** The lists of what was shared in a chat. */
public enum SharedKind {
    MEDIA,
    FILES,
    AUDIO,
    LINKS;

    /** @throws ChatException BAD_REQUEST for anything else */
    static SharedKind of(String value) {
        try {
            return valueOf(value == null ? "" : value.strip().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new ChatException(Reason.BAD_REQUEST, "kind must be MEDIA, FILES, AUDIO or LINKS");
        }
    }
}
