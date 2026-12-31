package com.circleup.chat.messages;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

public interface MessageRepository extends JpaRepository<MessageEntity, UUID> {

    Optional<MessageEntity> findByIdAndGroupId(UUID id, UUID groupId);

    Optional<MessageEntity> findByGroupIdAndSenderIdAndClientMessageId(
            UUID groupId,
            UUID senderId,
            UUID clientMessageId
    );

    /** The card about {@code referenceId}, deleted or not. */
    Optional<MessageEntity> findByGroupIdAndTypeAndReferenceId(UUID groupId, MessageType type, UUID referenceId);

    /** The newest messages of a group, newest first. */
    @Query("select m from MessageEntity m where m.groupId = :groupId order by m.createdAt desc, m.id desc")
    List<MessageEntity> findNewest(UUID groupId, Pageable page);

    /** The messages of a group that come before ({@code createdAt}, {@code id}), newest first. */
    @Query("""
            select m from MessageEntity m
            where m.groupId = :groupId
              and (m.createdAt < :createdAt or (m.createdAt = :createdAt and m.id < :id))
            order by m.createdAt desc, m.id desc""")
    List<MessageEntity> findBefore(UUID groupId, Instant createdAt, UUID id, Pageable page);

    /**
     * Members' messages that contain a text, before ({@code createdAt}, {@code id}), newest first.
     *
     * @param pattern a lower case LIKE pattern in which {@code !} escapes {@code %}, {@code _} and itself
     */
    @Query("""
            select m from MessageEntity m
            where m.groupId = :groupId
              and m.type <> com.circleup.chat.messages.MessageType.SYSTEM
              and m.deletedAt is null
              and m.attachmentViewOnce = false
              and m.e2eeVersion is null
              and m.body is not null
              and lower(m.body) like :pattern escape '!'
              and (m.createdAt < :createdAt or (m.createdAt = :createdAt and m.id < :id))
            order by m.createdAt desc, m.id desc""")
    List<MessageEntity> search(UUID groupId, String pattern, Instant createdAt, UUID id, Pageable page);

    /** The messages of these types before ({@code createdAt}, {@code id}), newest first. */
    @Query("""
            select m from MessageEntity m
            where m.groupId = :groupId
              and m.type in :types
              and m.deletedAt is null
              and m.attachmentViewOnce = false
              and (m.createdAt < :createdAt or (m.createdAt = :createdAt and m.id < :id))
            order by m.createdAt desc, m.id desc""")
    List<MessageEntity> findShared(
            UUID groupId, Collection<MessageType> types, Instant createdAt, UUID id, Pageable page);

    /** Voice messages and audio file attachments, excluding deleted and view-once items. */
    @Query("""
            select m from MessageEntity m
            where m.groupId = :groupId
              and m.deletedAt is null
              and m.attachmentViewOnce = false
              and (m.type = com.circleup.chat.messages.MessageType.VOICE
                   or (m.type = com.circleup.chat.messages.MessageType.FILE
                       and (lower(coalesce(m.attachmentContentType, '')) like 'audio/%'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.mp3'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.m4a'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.ogg'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.wav'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.aac'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.flac'
                            or lower(coalesce(m.attachmentFileName, '')) like '%.opus')))
              and (m.createdAt < :createdAt or (m.createdAt = :createdAt and m.id < :id))
            order by m.createdAt desc, m.id desc""")
    List<MessageEntity> findSharedAudio(UUID groupId, Instant createdAt, UUID id, Pageable page);

    /** One-time media message IDs already opened by {@code userId}. */
    @Query(nativeQuery = true, value = """
            SELECT message_id
            FROM message_view_once_opens
            WHERE user_id = :userId AND message_id IN (:messageIds)""")
    List<UUID> findViewOnceOpenedByUser(UUID userId, Collection<UUID> messageIds);

    /** Records that {@code userId} opened a one-time media message. Returns 1 on first open, 0 thereafter. */
    @Transactional
    @Modifying
    @Query(nativeQuery = true, value = """
            INSERT INTO message_view_once_opens (message_id, user_id, opened_at)
            VALUES (:messageId, :userId, :openedAt)
            ON CONFLICT (message_id, user_id) DO NOTHING""")
    int recordViewOnceOpen(UUID messageId, UUID userId, Instant openedAt);

    /** The reactions on these messages, oldest first. */
    @Query(nativeQuery = true, value = """
            SELECT message_id AS "messageId", user_id AS "userId", emoji AS "emoji"
            FROM message_reactions
            WHERE message_id IN (:messageIds)
            ORDER BY created_at, user_id""")
    List<ReactionRow> findReactions(Collection<UUID> messageIds);

    /** One row of {@code message_reactions}. */
    interface ReactionRow {

        UUID getMessageId();

        UUID getUserId();

        String getEmoji();
    }

    /**
     * Messages of a group that {@code userId} has not read: newer than {@code after}, not deleted and
     * not their own. SYSTEM messages count.
     */
    @Query("""
            select count(m) from MessageEntity m
            where m.groupId = :groupId
              and m.createdAt > :after
              and m.deletedAt is null
              and (m.senderId is null or m.senderId <> :userId)""")
    long countUnread(UUID groupId, UUID userId, Instant after);

    /** Currently pinned active messages in a group, newest pinned first. */
    @Query("""
            select m from MessageEntity m
            where m.groupId = :groupId
              and m.pinnedAt is not null
              and (m.pinnedUntil is null or m.pinnedUntil > :now)
              and m.deletedAt is null
            order by m.pinnedAt desc, m.id desc""")
    List<MessageEntity> findPinned(UUID groupId, Instant now);

    /** Pins whose time is over, the longest overdue first. */
    @Query("select m.id from MessageEntity m where m.pinnedUntil <= :now order by m.pinnedUntil")
    List<UUID> findExpiredPins(Instant now, Pageable page);

    /** Ends one pin. 1 for the instance that did it, 0 when it is gone or was pinned again meanwhile. */
    @Transactional
    @Modifying(clearAutomatically = true)
    @Query("""
            update MessageEntity m
            set m.pinnedAt = null, m.pinnedBy = null, m.pinnedUntil = null
            where m.id = :id and m.pinnedUntil <= :now""")
    int endPin(UUID id, Instant now);
}
