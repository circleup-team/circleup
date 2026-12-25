package com.circleup.chat.messages;

import java.util.UUID;

/**
 * Body of {@code POST /api/v1/groups/{groupId}/messages}.
 *
 * @param body            the text; leading and trailing white space is dropped
 * @param clientMessageId optional ID chosen by the app. Sending again with the same ID returns the
 *                        message already stored instead of storing it twice.
 * @param replyToId       optional: the message of this group that this one answers
 */
public record SendMessageRequest(String body, UUID clientMessageId, UUID replyToId) {
}
