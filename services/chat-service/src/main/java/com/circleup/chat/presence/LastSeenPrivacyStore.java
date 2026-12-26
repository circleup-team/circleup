package com.circleup.chat.presence;

import java.util.Collection;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** The {@code last_seen_hidden} table: the users who show nobody when they are online. */
@Repository
public class LastSeenPrivacyStore {

    private final JdbcTemplate jdbc;

    public LastSeenPrivacyStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void hide(UUID userId) {
        jdbc.update("INSERT INTO last_seen_hidden (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING", userId);
    }

    public void show(UUID userId) {
        jdbc.update("DELETE FROM last_seen_hidden WHERE user_id = ?", userId);
    }

    /** Those of the given users who hide it. */
    public Set<UUID> hiddenAmong(Collection<UUID> userIds) {
        return new HashSet<>(jdbc.query("SELECT user_id FROM last_seen_hidden WHERE user_id = ANY (?)",
                statement -> statement.setArray(1,
                        statement.getConnection().createArrayOf("uuid", userIds.toArray())),
                (rs, row) -> rs.getObject("user_id", UUID.class)));
    }
}
