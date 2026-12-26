package com.circleup.chat.polls;

import com.circleup.chat.exception.ChatException;
import com.circleup.chat.exception.ChatException.Reason;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Reads and updates {@code chat_polls}, {@code chat_poll_options}, and {@code chat_poll_votes}. */
@Repository
public class PollStore {

    private final JdbcTemplate jdbc;

    public PollStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public PollDto create(
            UUID messageId,
            UUID createdBy,
            String question,
            boolean allowMultiple,
            List<String> optionLabels,
            Instant now
    ) {
        Timestamp ts = Timestamp.from(now);
        jdbc.update("""
                INSERT INTO chat_polls (message_id, question, allow_multiple, is_closed, created_by, created_at)
                VALUES (?, ?, ?, FALSE, ?, ?)""",
                messageId, question, allowMultiple, createdBy, ts);

        List<PollOptionDto> options = new ArrayList<>(optionLabels.size());
        for (int i = 0; i < optionLabels.size(); i++) {
            UUID optionId = UUID.randomUUID();
            String label = optionLabels.get(i);
            jdbc.update("""
                    INSERT INTO chat_poll_options (id, message_id, label, position)
                    VALUES (?, ?, ?, ?)""",
                    optionId, messageId, label, i);
            options.add(new PollOptionDto(optionId, label, 0, false));
        }
        return new PollDto(messageId, question, allowMultiple, false, List.copyOf(options), 0);
    }

    public Optional<PollDto> findOne(UUID messageId, UUID viewerUserId) {
        return Optional.ofNullable(findByMessageIds(List.of(messageId), viewerUserId).get(messageId));
    }

    public Map<UUID, PollDto> findByMessageIds(Collection<UUID> messageIds, UUID viewerUserId) {
        if (messageIds == null || messageIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = placeholders(messageIds.size());
        Object[] args = messageIds.toArray();

        Map<UUID, PollHeader> headers = new LinkedHashMap<>();
        jdbc.query("""
                SELECT message_id, question, allow_multiple, is_closed
                FROM chat_polls
                WHERE message_id IN (""" + placeholders + ")",
                rs -> {
                    UUID msgId = rs.getObject("message_id", UUID.class);
                    headers.put(msgId, new PollHeader(
                            rs.getString("question"),
                            rs.getBoolean("allow_multiple"),
                            rs.getBoolean("is_closed")));
                },
                args);
        if (headers.isEmpty()) {
            return Map.of();
        }

        Map<UUID, List<OptionRow>> optionsByMessage = new HashMap<>();
        jdbc.query("""
                SELECT id, message_id, label
                FROM chat_poll_options
                WHERE message_id IN (""" + placeholders + ") ORDER BY message_id, position",
                rs -> {
                    UUID msgId = rs.getObject("message_id", UUID.class);
                    optionsByMessage.computeIfAbsent(msgId, ignored -> new ArrayList<>())
                            .add(new OptionRow(rs.getObject("id", UUID.class), rs.getString("label")));
                },
                args);

        Map<UUID, Integer> countsByOption = new HashMap<>();
        jdbc.query("""
                SELECT option_id, COUNT(*) AS vote_count
                FROM chat_poll_votes
                WHERE message_id IN (""" + placeholders + ") GROUP BY option_id",
                rs -> {
                    countsByOption.put(
                            rs.getObject("option_id", UUID.class),
                            rs.getInt("vote_count"));
                },
                args);

        Set<UUID> viewerOptions = new LinkedHashSet<>();
        if (viewerUserId != null) {
            List<Object> voteArgs = new ArrayList<>(messageIds.size() + 1);
            voteArgs.addAll(messageIds);
            voteArgs.add(viewerUserId);
            jdbc.query("""
                    SELECT option_id
                    FROM chat_poll_votes
                    WHERE message_id IN (""" + placeholders + ") AND user_id = ?",
                    rs -> {
                        viewerOptions.add(rs.getObject("option_id", UUID.class));
                    },
                    voteArgs.toArray());
        }

        Map<UUID, PollDto> result = new LinkedHashMap<>(headers.size());
        headers.forEach((msgId, header) -> {
            List<OptionRow> rows = optionsByMessage.getOrDefault(msgId, List.of());
            List<PollOptionDto> options = new ArrayList<>(rows.size());
            int totalVotes = 0;
            for (OptionRow row : rows) {
                int count = countsByOption.getOrDefault(row.id(), 0);
                totalVotes += count;
                options.add(new PollOptionDto(row.id(), row.label(), count, viewerOptions.contains(row.id())));
            }
            result.put(msgId, new PollDto(
                    msgId,
                    header.question(),
                    header.allowMultiple(),
                    header.closed(),
                    List.copyOf(options),
                    totalVotes));
        });
        return result;
    }

    public List<UUID> findSelectedOptionIds(UUID messageId, UUID userId) {
        if (userId == null) {
            return List.of();
        }
        return jdbc.queryForList("""
                SELECT o.id
                FROM chat_poll_votes v
                JOIN chat_poll_options o ON o.id = v.option_id
                WHERE v.message_id = ? AND v.user_id = ?
                ORDER BY o.position""",
                UUID.class, messageId, userId);
    }

    /**
     * Applies a vote change for {@code userId} and returns the updated poll plus their selected
     * option IDs.
     */
    @Transactional
    public VoteOutcome applyVote(
            UUID messageId,
            UUID userId,
            UUID optionId,
            List<UUID> optionIds,
            Instant now
    ) {
        PollHeader header = findHeader(messageId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such poll in this group"));
        if (header.closed()) {
            throw new ChatException(Reason.BAD_REQUEST, "Poll is closed");
        }
        Set<UUID> validOptionIds = findOptionIds(messageId);
        List<UUID> currentVotes = findSelectedOptionIds(messageId, userId);
        Timestamp ts = Timestamp.from(now);

        if (!header.allowMultiple()) {
            UUID chosen = optionId;
            if (chosen == null && optionIds != null) {
                if (optionIds.size() > 1) {
                    throw new ChatException(Reason.BAD_REQUEST, "This poll allows only one choice");
                }
                chosen = optionIds.isEmpty() ? null : optionIds.getFirst();
            }
            if (chosen == null || !validOptionIds.contains(chosen)) {
                throw new ChatException(Reason.BAD_REQUEST, "optionId is not part of this poll");
            }
            if (currentVotes.size() == 1 && currentVotes.getFirst().equals(chosen)) {
                jdbc.update("DELETE FROM chat_poll_votes WHERE message_id = ? AND user_id = ?", messageId, userId);
            } else {
                jdbc.update("DELETE FROM chat_poll_votes WHERE message_id = ? AND user_id = ?", messageId, userId);
                jdbc.update("""
                        INSERT INTO chat_poll_votes (message_id, option_id, user_id, voted_at)
                        VALUES (?, ?, ?, ?)""",
                        messageId, chosen, userId, ts);
            }
        } else if (optionId != null) {
            if (!validOptionIds.contains(optionId)) {
                throw new ChatException(Reason.BAD_REQUEST, "optionId is not part of this poll");
            }
            if (currentVotes.contains(optionId)) {
                jdbc.update("""
                        DELETE FROM chat_poll_votes
                        WHERE message_id = ? AND option_id = ? AND user_id = ?""",
                        messageId, optionId, userId);
            } else {
                jdbc.update("""
                        INSERT INTO chat_poll_votes (message_id, option_id, user_id, voted_at)
                        VALUES (?, ?, ?, ?)""",
                        messageId, optionId, userId, ts);
            }
        } else if (optionIds != null) {
            Set<UUID> next = new LinkedHashSet<>(optionIds);
            for (UUID candidate : next) {
                if (candidate == null || !validOptionIds.contains(candidate)) {
                    throw new ChatException(Reason.BAD_REQUEST, "optionIds must belong to this poll");
                }
            }
            jdbc.update("DELETE FROM chat_poll_votes WHERE message_id = ? AND user_id = ?", messageId, userId);
            for (UUID candidate : next) {
                jdbc.update("""
                        INSERT INTO chat_poll_votes (message_id, option_id, user_id, voted_at)
                        VALUES (?, ?, ?, ?)""",
                        messageId, candidate, userId, ts);
            }
        } else {
            throw new ChatException(Reason.BAD_REQUEST, "Send optionId or optionIds");
        }

        PollDto updated = findOne(messageId, userId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such poll in this group"));
        List<UUID> selected = findSelectedOptionIds(messageId, userId);
        return new VoteOutcome(updated, selected);
    }

    @Transactional
    public VoteOutcome removeVotes(UUID messageId, UUID userId) {
        PollHeader header = findHeader(messageId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such poll in this group"));
        if (header.closed()) {
            throw new ChatException(Reason.BAD_REQUEST, "Poll is closed");
        }
        jdbc.update("DELETE FROM chat_poll_votes WHERE message_id = ? AND user_id = ?", messageId, userId);
        PollDto updated = findOne(messageId, userId)
                .orElseThrow(() -> new ChatException(Reason.NOT_FOUND, "There is no such poll in this group"));
        return new VoteOutcome(updated, List.of());
    }

    private Optional<PollHeader> findHeader(UUID messageId) {
        List<PollHeader> rows = jdbc.query("""
                SELECT question, allow_multiple, is_closed
                FROM chat_polls
                WHERE message_id = ?""",
                (rs, rowNum) -> new PollHeader(
                        rs.getString("question"),
                        rs.getBoolean("allow_multiple"),
                        rs.getBoolean("is_closed")),
                messageId);
        return rows.stream().findFirst();
    }

    private Set<UUID> findOptionIds(UUID messageId) {
        return new LinkedHashSet<>(jdbc.queryForList(
                "SELECT id FROM chat_poll_options WHERE message_id = ?",
                UUID.class, messageId));
    }

    private static String placeholders(int count) {
        return java.util.Collections.nCopies(count, "?").stream().collect(Collectors.joining(", "));
    }

    public record VoteOutcome(PollDto poll, List<UUID> selectedOptionIds) {
    }

    private record PollHeader(String question, boolean allowMultiple, boolean closed) {
    }

    private record OptionRow(UUID id, String label) {
    }
}
