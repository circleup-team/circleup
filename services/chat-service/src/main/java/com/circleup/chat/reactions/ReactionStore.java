package com.circleup.chat.reactions;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Writes the {@code message_reactions} table: one emoji per member and message. */
@Repository
public class ReactionStore {

    private final JdbcTemplate jdbc;

    public ReactionStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** @return false if the user already had this emoji on the message */
    public boolean set(UUID messageId, UUID userId, String emoji) {
        return jdbc.update("""
                INSERT INTO message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)
                ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = NOW()
                WHERE message_reactions.emoji <> EXCLUDED.emoji""", messageId, userId, emoji) > 0;
    }

    /** @return false if the user had no reaction on the message */
    public boolean remove(UUID messageId, UUID userId) {
        return jdbc.update("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?",
                messageId, userId) > 0;
    }
}
