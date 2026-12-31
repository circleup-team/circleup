package com.circleup.group.friends;

/**
 * @param status {@code SENT}, or {@code ACCEPTED} when the other one had already asked, so they are friends now
 */
public record SendFriendRequestResponse(Status status, String message) {

    public enum Status {
        SENT,
        ACCEPTED
    }

    static final SendFriendRequestResponse SENT = new SendFriendRequestResponse(Status.SENT, "Friend request sent");
    static final SendFriendRequestResponse ACCEPTED = new SendFriendRequestResponse(Status.ACCEPTED, "Friend added");
}
