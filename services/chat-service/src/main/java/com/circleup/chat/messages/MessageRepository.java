package com.circleup.chat.messages;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface MessageRepository extends JpaRepository<MessageEntity, UUID> {

    Optional<MessageEntity> findByIdAndGroupId(UUID id, UUID groupId);

    Optional<MessageEntity> findByGroupIdAndSenderIdAndClientMessageId(
            UUID groupId,
            UUID senderId,
            UUID clientMessageId
    );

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
}
