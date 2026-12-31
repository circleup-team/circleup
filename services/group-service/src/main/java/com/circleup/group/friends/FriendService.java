package com.circleup.group.friends;

import com.circleup.common.error.ErrorCodes;
import com.circleup.group.friends.FriendAccessResponse.Relation;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupMemberRepository.SharedGroupPeer;
import com.circleup.group.group.GroupMemberResponse;
import com.circleup.group.group.UserContactLookup;
import com.circleup.group.group.UserProfileLookup;
import com.circleup.group.notifications.NotificationService;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * Friends and friend requests. Names and photos come from Auth Service, so nothing here holds a database
 * transaction open; {@link FriendStore} has them.
 */
@Service
public class FriendService {

    public static final String REQUEST_NOTIFICATION = "FRIEND_REQUEST";
    public static final String ACCEPTED_NOTIFICATION = "FRIEND_ACCEPTED";
    static final int MAX_SUGGESTIONS = 50;
    static final int MAX_ACCESS_IDS = 200;
    private static final int MAX_EMAIL_LENGTH = 255;
    private static final Pattern EMAIL = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    private static final Logger log = LoggerFactory.getLogger(FriendService.class);

    private final FriendStore store;
    private final FriendRequestLimiter limiter;
    private final UserContactLookup accounts;
    private final UserProfileLookup profiles;
    private final GroupMemberRepository members;
    private final NotificationService notifications;

    public FriendService(
            FriendStore store,
            FriendRequestLimiter limiter,
            UserContactLookup accounts,
            UserProfileLookup profiles,
            GroupMemberRepository members,
            NotificationService notifications
    ) {
        this.store = store;
        this.limiter = limiter;
        this.accounts = accounts;
        this.profiles = profiles;
        this.members = members;
        this.notifications = notifications;
    }

    /**
     * Asks someone to be friends, or accepts when they had asked already. For an address or number the answer is
     * the same whether or not somebody uses it.
     */
    public SendFriendRequestResponse send(UUID senderId, SendFriendRequest request) {
        String email = trimToNull(request.email());
        String phone = trimToNull(request.phone());
        if ((email == null ? 0 : 1) + (phone == null ? 0 : 1) + (request.userId() == null ? 0 : 1) != 1) {
            throw new IllegalArgumentException("Enter an email address or a phone number");
        }
        String contact = email != null ? normalizeEmail(email) : phone != null ? PhoneNumbers.toE164(phone) : null;
        if (!limiter.tryAcquire(senderId)) {
            throw new FriendException(HttpStatus.TOO_MANY_REQUESTS, ErrorCodes.TOO_MANY_REQUESTS,
                    "You sent many friend requests. Try again in an hour");
        }
        UUID receiverId = contact == null
                ? request.userId()
                : (email != null ? accounts.requireByEmail(contact) : accounts.requireByPhone(contact)).orElse(null);
        if (senderId.equals(receiverId)) {
            throw new FriendException(HttpStatus.UNPROCESSABLE_CONTENT, ErrorCodes.CANNOT_ADD_SELF,
                    "You cannot add yourself");
        }
        if (contact == null && !members.existsSharedGroup(senderId, receiverId)
                && !names(List.of(receiverId)).containsKey(receiverId)) {
            throw new FriendException(HttpStatus.NOT_FOUND, null, "This person was not found");
        }
        return switch (store.send(senderId, receiverId, contact)) {
            case DELIVERED -> {
                notify(receiverId, senderId, REQUEST_NOTIFICATION, "Friend request", " sent you a friend request.");
                yield SendFriendRequestResponse.SENT;
            }
            case KEPT -> SendFriendRequestResponse.SENT;
            case ACCEPTED -> {
                notifyAccepted(receiverId, senderId);
                yield SendFriendRequestResponse.ACCEPTED;
            }
        };
    }

    public FriendResponse accept(UUID userId, UUID requestId) {
        FriendStore.Request request = store.accept(userId, requestId);
        notifyAccepted(request.senderId(), userId);
        return friends(userId, null).stream()
                .filter(friend -> friend.userId().equals(request.senderId()))
                .findFirst()
                .orElseThrow(() -> new FriendException(HttpStatus.NOT_FOUND, null, "This person was not found"));
    }

    public void decline(UUID userId, UUID requestId) {
        store.decline(userId, requestId);
    }

    public void cancel(UUID userId, UUID requestId) {
        store.cancel(userId, requestId);
    }

    public void remove(UUID userId, UUID friendId) {
        if (!userId.equals(friendId)) {
            store.removeFriend(userId, friendId);
        }
    }

    /** By name; {@code query} keeps those whose name contains it. */
    public List<FriendResponse> friends(UUID userId, String query) {
        List<FriendStore.Friend> friends = store.friendsOf(userId);
        List<UUID> ids = friends.stream().map(FriendStore.Friend::userId).toList();
        Map<UUID, String> names = names(ids);
        Map<UUID, String> photos = photos(ids);
        String wanted = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        return friends.stream()
                .map(friend -> new FriendResponse(
                        friend.userId(), name(names, friend.userId()), photos.get(friend.userId()), friend.since()))
                .filter(friend -> friend.displayName().toLowerCase(Locale.ROOT).contains(wanted))
                .sorted(Comparator.comparing(FriendResponse::displayName, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(FriendResponse::userId))
                .toList();
    }

    /** The open ones, newest first. */
    public List<FriendRequestResponse> requests(UUID userId, FriendRequestDirection direction) {
        boolean incoming = direction == FriendRequestDirection.INCOMING;
        List<FriendStore.Request> requests = incoming ? store.incoming(userId) : store.outgoing(userId);
        // Of a request to an address only the address is shown: a name would tell that somebody uses it.
        Function<FriendStore.Request, UUID> shown = request -> incoming ? request.senderId()
                : request.contact() == null ? request.receiverId() : null;
        List<UUID> ids = requests.stream().map(shown).filter(id -> id != null).distinct().toList();
        Map<UUID, String> names = names(ids);
        Map<UUID, String> photos = photos(ids);
        return requests.stream().map(request -> {
            UUID other = shown.apply(request);
            return new FriendRequestResponse(request.id(), direction, other,
                    other == null ? request.contact() : name(names, other),
                    other == null ? null : photos.get(other), request.createdAt());
        }).toList();
    }

    /** People in the user's groups who are no friends yet and have no open request; most groups in common first. */
    public List<FriendSuggestionResponse> suggestions(UUID userId) {
        Set<UUID> known = new HashSet<>(store.blockedEitherWay(userId));
        store.friendsOf(userId).forEach(friend -> known.add(friend.userId()));
        store.incoming(userId).forEach(request -> known.add(request.senderId()));
        store.outgoing(userId).stream()
                .filter(request -> request.contact() == null)
                .forEach(request -> known.add(request.receiverId()));

        Map<UUID, String> firstGroup = new LinkedHashMap<>();
        Map<UUID, Integer> groups = new HashMap<>();
        for (SharedGroupPeer peer : members.findSharedGroupPeers(userId)) {
            if (!known.contains(peer.getUserId())) {
                firstGroup.putIfAbsent(peer.getUserId(), peer.getGroupName());
                groups.merge(peer.getUserId(), 1, Integer::sum);
            }
        }
        List<UUID> ids = firstGroup.keySet().stream()
                .sorted(Comparator.comparing(groups::get, Comparator.reverseOrder()))
                .limit(MAX_SUGGESTIONS)
                .toList();
        Map<UUID, String> names = names(ids);
        Map<UUID, String> photos = photos(ids);
        return ids.stream()
                .map(id -> new FriendSuggestionResponse(
                        id, name(names, id), photos.get(id), groups.get(id), firstGroup.get(id)))
                .toList();
    }

    /** How the user stands with each of {@code others}, and whether they may message and call them. */
    public List<FriendAccessResponse> access(UUID userId, Collection<UUID> others) {
        Set<UUID> ids = new LinkedHashSet<>(others);
        ids.remove(userId);
        if (ids.size() > MAX_ACCESS_IDS) {
            throw new IllegalArgumentException("Ask for at most " + MAX_ACCESS_IDS + " people at once");
        }
        if (ids.isEmpty()) {
            return List.of();
        }
        Set<UUID> blocked = store.blockedEitherWay(userId);
        Set<UUID> friends = store.friendsOf(userId).stream()
                .map(FriendStore.Friend::userId).collect(Collectors.toSet());
        Set<UUID> sharing = members.findSharedGroupPeers(userId).stream()
                .map(SharedGroupPeer::getUserId).collect(Collectors.toSet());
        Map<UUID, PrivacySettings> privacy = store.privacyOf(ids);
        Map<UUID, UUID> incoming = new HashMap<>();
        store.incoming(userId).forEach(request -> incoming.put(request.senderId(), request.id()));
        Map<UUID, UUID> outgoing = new HashMap<>();
        store.outgoing(userId).stream()
                .filter(request -> request.contact() == null)
                .forEach(request -> outgoing.put(request.receiverId(), request.id()));

        List<UUID> asked = List.copyOf(ids);
        Map<UUID, String> names = names(asked);
        Map<UUID, String> photos = photos(asked);
        return asked.stream().map(id -> {
            boolean friend = friends.contains(id);
            boolean isBlocked = blocked.contains(id);
            PrivacySettings theirs = privacy.getOrDefault(id, PrivacySettings.DEFAULTS);
            Relation relation = friend ? Relation.FRIEND
                    : incoming.containsKey(id) ? Relation.INCOMING
                    : outgoing.containsKey(id) ? Relation.OUTGOING : Relation.NONE;
            return new FriendAccessResponse(
                    id,
                    name(names, id),
                    photos.get(id),
                    relation,
                    incoming.getOrDefault(id, outgoing.get(id)),
                    !isBlocked && theirs.dmPolicy().allows(friend, sharing.contains(id)),
                    !isBlocked && theirs.callPolicy().allows(friend, sharing.contains(id)),
                    isBlocked);
        }).toList();
    }

    private void notifyAccepted(UUID receiverId, UUID actorId) {
        notify(receiverId, actorId, ACCEPTED_NOTIFICATION, "Friend request accepted", " accepted your friend request.");
    }

    /** The request is stored and listed by now, so a failure here is only logged. */
    private void notify(UUID receiverId, UUID actorId, String type, String title, String text) {
        try {
            notifications.notifyUsers(List.of(receiverId), title, name(names(List.of(actorId)), actorId) + text, type,
                    Map.of("userId", actorId.toString()));
        } catch (RuntimeException ex) {
            log.warn("Could not send a {} notification", type, ex);
        }
    }

    private static String normalizeEmail(String typed) {
        String email = typed.toLowerCase(Locale.ROOT);
        if (email.length() > MAX_EMAIL_LENGTH || !EMAIL.matcher(email).matches()) {
            throw new IllegalArgumentException("Enter a valid email address");
        }
        return email;
    }

    private static String trimToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String name(Map<UUID, String> names, UUID userId) {
        return names.getOrDefault(userId, GroupMemberResponse.UNKNOWN_DISPLAY_NAME);
    }

    private Map<UUID, String> names(List<UUID> userIds) {
        return userIds.isEmpty() ? Map.of() : profiles.findDisplayNames(userIds);
    }

    private Map<UUID, String> photos(List<UUID> userIds) {
        return userIds.isEmpty() ? Map.of() : profiles.findAvatarUrls(userIds);
    }
}
