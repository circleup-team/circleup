package com.circleup.chat.messages;

/**
 * @param created false when the send was a retry of a message already stored
 */
public record SendResult(MessageDto message, boolean created) {
}
