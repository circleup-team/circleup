package com.circleup.group.settings;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** The {@code group_member_settings} table. */
@Repository
public class GroupSettingsStore {

    private static final RowMapper<GroupSettingsResponse> ROW = (rs, row) -> new GroupSettingsResponse(
            rs.getObject("group_id", UUID.class), rs.getBoolean("muted"), rs.getBoolean("archived"));

    private final JdbcTemplate jdbc;

    public GroupSettingsStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** The groups the user muted or archived. */
    public List<GroupSettingsResponse> findByUser(UUID userId) {
        return jdbc.query("""
                SELECT group_id, muted, archived FROM group_member_settings
                WHERE user_id = ? AND (muted OR archived)
                ORDER BY group_id""", ROW, userId);
    }

    /** Changes what is not null and returns the settings as they are now. */
    public GroupSettingsResponse update(UUID groupId, UUID userId, Boolean muted, Boolean archived) {
        return jdbc.queryForObject("""
                INSERT INTO group_member_settings AS s (group_id, user_id, muted, archived)
                VALUES (?, ?, COALESCE(?::boolean, FALSE), COALESCE(?::boolean, FALSE))
                ON CONFLICT (group_id, user_id) DO UPDATE
                SET muted = COALESCE(?::boolean, s.muted),
                    archived = COALESCE(?::boolean, s.archived),
                    updated_at = NOW()
                RETURNING group_id, muted, archived""", ROW, groupId, userId, muted, archived, muted, archived);
    }
}
