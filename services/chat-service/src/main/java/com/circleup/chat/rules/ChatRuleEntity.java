package com.circleup.chat.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Row of the {@code rules} table in {@code chat_db}: the chat rules set for one scope.
 */
@Entity
@Table(name = "rules")
public class ChatRuleEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Enumerated(EnumType.STRING)
    @Column(name = "scope", nullable = false, updatable = false, length = 16)
    private RuleScope scope;

    @Column(name = "scope_id", nullable = false, updatable = false, length = 128)
    private String scopeId;

    @Column(name = "chat_enabled")
    private Boolean chatEnabled;

    @Column(name = "max_message_length")
    private Integer maxMessageLength;

    @Column(name = "max_messages_per_minute")
    private Integer maxMessagesPerMinute;

    @Column(name = "direct_messages_enabled")
    private Boolean directMessagesEnabled;

    @Column(name = "updated_by")
    private UUID updatedBy;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected ChatRuleEntity() {
        // For JPA.
    }

    public ChatRuleEntity(RuleScope scope, String scopeId) {
        this.scope = scope;
        this.scopeId = scopeId;
    }

    public void update(ChatRuleValues values, UUID actorId, Instant now) {
        chatEnabled = values.chatEnabled();
        maxMessageLength = values.maxMessageLength();
        maxMessagesPerMinute = values.maxMessagesPerMinute();
        directMessagesEnabled = values.directMessagesEnabled();
        updatedBy = actorId;
        updatedAt = now;
    }

    public ChatRuleValues getValues() {
        return new ChatRuleValues(chatEnabled, maxMessageLength, maxMessagesPerMinute, directMessagesEnabled);
    }

    public UUID getId() {
        return id;
    }

    public RuleScope getScope() {
        return scope;
    }

    public String getScopeId() {
        return scopeId;
    }

    public UUID getUpdatedBy() {
        return updatedBy;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
