package com.circleup.group.invites;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import io.grpc.Status;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application service managing group invite creation, preview, listing, and revocation
 * (FR-GRP-03, FR-GRP-04).
 */
@Service
public class InviteService {

    static final Duration DEFAULT_INVITE_TTL = Duration.ofDays(7);
    static final int MAX_INVITE_TTL_HOURS = 24 * 365;
    private static final int TOKEN_BYTE_LENGTH = 24;
    private static final Pattern EMAIL_PATTERN =
            Pattern.compile("^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$");
    private static final Pattern PHONE_PATTERN = Pattern.compile("^\\+?[1-9]\\d{6,14}$");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final InviteRepository inviteRepository;
    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final Clock clock;
    private final Supplier<String> tokenGenerator;

    @Autowired
    public InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository
    ) {
        this(inviteRepository, groupRepository, groupMemberRepository, Clock.systemUTC(), InviteService::generateSecureToken);
    }

    InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            Clock clock,
            Supplier<String> tokenGenerator
    ) {
        this.inviteRepository = Objects.requireNonNull(inviteRepository, "inviteRepository must not be null");
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.tokenGenerator = Objects.requireNonNull(tokenGenerator, "tokenGenerator must not be null");
    }

    /**
     * Creates a new invite by link, email, or phone for the target group after verifying owner or
     * admin permissions.
     */
    @Transactional
    public InviteResponse createInvite(UUID groupId, CreateInviteRequest request, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");
        if (request.channel() == null) {
            throw new IllegalArgumentException("channel is required");
        }

        GroupEntity group = findGroupOrThrow(groupId);
        requireOwnerOrAdmin(group, actorId, "create invites");

        String normalizedContact = normalizeContact(request.channel(), request.contact(), request.inviteeUserId());
        if (request.inviteeUserId() != null) {
            if (request.inviteeUserId().equals(actorId)) {
                throw new IllegalArgumentException("Cannot invite yourself");
            }
            if (groupMemberRepository.existsByGroupIdAndUserId(groupId, request.inviteeUserId())) {
                throw Status.ALREADY_EXISTS
                        .withDescription("User is already a member of group: " + groupId)
                        .asRuntimeException();
            }
        }

        Instant now = Instant.now(clock);
        Instant expiresAt = resolveExpiration(request, now);
        String token = requireNonBlankToken(tokenGenerator.get());

        InviteEntity invite = new InviteEntity(
                groupId,
                actorId,
                request.inviteeUserId(),
                normalizedContact,
                token,
                InviteStatus.PENDING,
                expiresAt
        );
        invite.setCreatedAt(now);

        InviteEntity saved = inviteRepository.save(invite);
        return InviteResponse.from(saved, group.getName(), now);
    }

    /**
     * Returns a public-safe preview of an invite by its token without exposing inviter or
     * invitee contact details.
     */
    @Transactional(readOnly = true)
    public InvitePreviewResponse getInvitePreview(String token) {
        String normalizedToken = requireNonBlankToken(token);
        InviteEntity invite = inviteRepository.findByToken(normalizedToken)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Invite not found")
                        .asRuntimeException());
        GroupEntity group = findGroupOrThrow(invite.getGroupId());
        long memberCount = groupMemberRepository.countByGroupId(group.getId());
        Instant now = Instant.now(clock);

        return new InvitePreviewResponse(
                group.getId(),
                group.getName(),
                group.getDescription(),
                memberCount,
                invite.effectiveStatus(now),
                invite.getExpiresAt()
        );
    }

    /**
     * Lists invites addressed to the authenticated user, optionally filtered by status.
     */
    @Transactional(readOnly = true)
    public Page<InviteResponse> listMyInvites(UUID actorId, InviteStatus statusFilter, Pageable pageable) {
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(pageable, "pageable must not be null");

        Instant now = Instant.now(clock);
        Page<InviteEntity> page = findInviteePage(actorId, statusFilter, now, pageable);
        List<InviteEntity> content = page.getContent();
        if (content.isEmpty()) {
            return page.map(invite -> InviteResponse.from(invite, "", now));
        }

        List<UUID> groupIds = content.stream().map(InviteEntity::getGroupId).distinct().toList();
        Map<UUID, String> groupNames = groupRepository.findAllById(groupIds).stream()
                .collect(Collectors.toMap(GroupEntity::getId, GroupEntity::getName));

        return page.map(invite -> InviteResponse.from(
                invite,
                groupNames.getOrDefault(invite.getGroupId(), ""),
                now
        ));
    }

    /**
     * Lists invites belonging to a group for an authorized group owner or admin.
     */
    @Transactional(readOnly = true)
    public Page<InviteResponse> listGroupInvites(
            UUID groupId,
            UUID actorId,
            InviteStatus statusFilter,
            Pageable pageable
    ) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");
        Objects.requireNonNull(pageable, "pageable must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireOwnerOrAdmin(group, actorId, "list invites");

        Instant now = Instant.now(clock);
        Page<InviteEntity> page = findGroupPage(groupId, statusFilter, now, pageable);
        return page.map(invite -> InviteResponse.from(invite, group.getName(), now));
    }

    /**
     * Cancels (revokes) an active pending invite after verifying group owner or admin permissions.
     */
    @Transactional
    public InviteResponse cancelInvite(UUID groupId, UUID inviteId, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(inviteId, "inviteId must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");

        GroupEntity group = findGroupOrThrow(groupId);
        requireOwnerOrAdmin(group, actorId, "cancel invites");

        InviteEntity invite = inviteRepository.findByIdAndGroupId(inviteId, groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Invite not found: " + inviteId)
                        .asRuntimeException());

        Instant now = Instant.now(clock);
        InviteStatus effectiveStatus = invite.effectiveStatus(now);
        if (effectiveStatus != InviteStatus.PENDING) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Only pending invites can be revoked; current status is " + effectiveStatus)
                    .asRuntimeException();
        }

        invite.setStatus(InviteStatus.REVOKED);
        InviteEntity saved = inviteRepository.save(invite);
        return InviteResponse.from(saved, group.getName(), now);
    }

    private Page<InviteEntity> findGroupPage(
            UUID groupId,
            InviteStatus statusFilter,
            Instant now,
            Pageable pageable
    ) {
        if (statusFilter == null) {
            return inviteRepository.findByGroupId(groupId, pageable);
        }
        return switch (statusFilter) {
            case PENDING -> inviteRepository.findByGroupIdAndStatusAndExpiresAtAfter(
                    groupId,
                    InviteStatus.PENDING,
                    now,
                    pageable
            );
            case EXPIRED -> inviteRepository.findExpiredByGroupId(groupId, now, pageable);
            case ACCEPTED, DECLINED, REVOKED ->
                    inviteRepository.findByGroupIdAndStatus(groupId, statusFilter, pageable);
        };
    }

    private Page<InviteEntity> findInviteePage(
            UUID inviteeUserId,
            InviteStatus statusFilter,
            Instant now,
            Pageable pageable
    ) {
        if (statusFilter == null) {
            return inviteRepository.findByInviteeUserId(inviteeUserId, pageable);
        }
        return switch (statusFilter) {
            case PENDING -> inviteRepository.findByInviteeUserIdAndStatusAndExpiresAtAfter(
                    inviteeUserId,
                    InviteStatus.PENDING,
                    now,
                    pageable
            );
            case EXPIRED -> inviteRepository.findExpiredByInviteeUserId(inviteeUserId, now, pageable);
            case ACCEPTED, DECLINED, REVOKED ->
                    inviteRepository.findByInviteeUserIdAndStatus(inviteeUserId, statusFilter, pageable);
        };
    }

    private GroupEntity findGroupOrThrow(UUID groupId) {
        return groupRepository.findById(groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Group not found: " + groupId)
                        .asRuntimeException());
    }

    private void requireOwnerOrAdmin(GroupEntity group, UUID actorId, String action) {
        if (group.getOwnerId().equals(actorId)) {
            return;
        }
        boolean isPrivilegedMember = groupMemberRepository.findByGroupIdAndUserId(group.getId(), actorId)
                .map(member -> member.getRole() == GroupRole.OWNER || member.getRole() == GroupRole.ADMIN)
                .orElse(false);
        if (!isPrivilegedMember) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only a group owner or admin can " + action)
                    .asRuntimeException();
        }
    }

    private static String normalizeContact(InviteChannel channel, String contact, UUID inviteeUserId) {
        String trimmed = contact == null ? null : contact.trim();
        return switch (channel) {
            case LINK -> {
                if (trimmed != null && !trimmed.isEmpty()) {
                    throw new IllegalArgumentException("contact must be omitted for LINK invites");
                }
                if (inviteeUserId != null) {
                    throw new IllegalArgumentException("inviteeUserId must be omitted for LINK invites");
                }
                yield null;
            }
            case EMAIL -> {
                if (trimmed == null || trimmed.isEmpty()) {
                    throw new IllegalArgumentException("contact email is required for EMAIL invites");
                }
                if (!EMAIL_PATTERN.matcher(trimmed).matches()) {
                    throw new IllegalArgumentException("contact must be a valid email address");
                }
                yield trimmed.toLowerCase(Locale.ROOT);
            }
            case PHONE -> {
                if (trimmed == null || trimmed.isEmpty()) {
                    throw new IllegalArgumentException("contact phone number is required for PHONE invites");
                }
                String compact = trimmed.replaceAll("[\\s\\-()]+", "");
                if (!PHONE_PATTERN.matcher(compact).matches()) {
                    throw new IllegalArgumentException("contact must be a valid E.164 phone number");
                }
                yield compact;
            }
        };
    }

    private static Instant resolveExpiration(CreateInviteRequest request, Instant now) {
        if (request.expiresAt() != null && request.expiresInHours() != null) {
            throw new IllegalArgumentException("Specify either expiresAt or expiresInHours, not both");
        }
        if (request.expiresAt() != null) {
            if (!request.expiresAt().isAfter(now)) {
                throw new IllegalArgumentException("expiresAt must be in the future");
            }
            return request.expiresAt();
        }
        if (request.expiresInHours() != null) {
            int hours = request.expiresInHours();
            if (hours < 1 || hours > MAX_INVITE_TTL_HOURS) {
                throw new IllegalArgumentException(
                        "expiresInHours must be between 1 and " + MAX_INVITE_TTL_HOURS
                );
            }
            return now.plus(Duration.ofHours(hours));
        }
        return now.plus(DEFAULT_INVITE_TTL);
    }

    private static String requireNonBlankToken(String token) {
        if (token == null || token.isBlank()) {
            throw new IllegalArgumentException("token must not be blank");
        }
        return token.trim();
    }

    private static String generateSecureToken() {
        byte[] randomBytes = new byte[TOKEN_BYTE_LENGTH];
        SECURE_RANDOM.nextBytes(randomBytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);
    }
}
