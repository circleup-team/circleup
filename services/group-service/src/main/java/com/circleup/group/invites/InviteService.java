package com.circleup.group.invites;

import com.circleup.group.group.GroupEntity;
import com.circleup.group.group.GroupMemberEntity;
import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
import com.circleup.group.group.GroupRole;
import com.circleup.group.group.UserAccountLookup;
import com.circleup.group.grpc.GroupMemberCache;
import com.circleup.group.moderation.GroupBanRepository;
import com.circleup.group.moderation.GroupJoinRequestEntity;
import com.circleup.group.moderation.GroupJoinRequestRepository;
import com.circleup.group.moderation.GroupJoinRequestStatus;
import com.circleup.group.permissions.GroupAccessMode;
import com.circleup.group.permissions.GroupPermissionsService;
import com.circleup.group.rules.RulesService;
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
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Application service managing group invite creation, preview, listing, revocation,
 * acceptance, and decline (FR-GRP-03 to FR-GRP-06).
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
    private final RulesService rulesService;
    private final GroupMemberCache groupMemberCache;
    private final UserAccountLookup userAccountLookup;
    private final TransactionOperations transactionOperations;
    private final Clock clock;
    private final Supplier<String> tokenGenerator;
    private InviteeContacts inviteeContacts;
    private GroupPermissionsService groupPermissionsService;
    private GroupBanRepository groupBanRepository;
    private GroupJoinRequestRepository groupJoinRequestRepository;

    @Autowired
    public InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache,
            UserAccountLookup userAccountLookup,
            PlatformTransactionManager transactionManager
    ) {
        this(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache,
                userAccountLookup,
                new TransactionTemplate(Objects.requireNonNull(
                        transactionManager, "transactionManager must not be null")),
                Clock.systemUTC(),
                InviteService::generateSecureToken
        );
    }

    public InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService
    ) {
        this(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                null,
                unavailableAccountLookup(),
                TransactionOperations.withoutTransaction(),
                Clock.systemUTC(),
                InviteService::generateSecureToken
        );
    }

    public InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache
    ) {
        this(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache,
                unavailableAccountLookup()
        );
    }

    public InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache,
            UserAccountLookup userAccountLookup
    ) {
        this(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                groupMemberCache,
                userAccountLookup,
                TransactionOperations.withoutTransaction(),
                Clock.systemUTC(),
                InviteService::generateSecureToken
        );
    }

    InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService,
            Clock clock,
            Supplier<String> tokenGenerator
    ) {
        this(
                inviteRepository,
                groupRepository,
                groupMemberRepository,
                rulesService,
                null,
                unavailableAccountLookup(),
                TransactionOperations.withoutTransaction(),
                clock,
                tokenGenerator
        );
    }

    InviteService(
            InviteRepository inviteRepository,
            GroupRepository groupRepository,
            GroupMemberRepository groupMemberRepository,
            RulesService rulesService,
            GroupMemberCache groupMemberCache,
            UserAccountLookup userAccountLookup,
            TransactionOperations transactionOperations,
            Clock clock,
            Supplier<String> tokenGenerator
    ) {
        this.inviteRepository = Objects.requireNonNull(inviteRepository, "inviteRepository must not be null");
        this.groupRepository = Objects.requireNonNull(groupRepository, "groupRepository must not be null");
        this.groupMemberRepository = Objects.requireNonNull(
                groupMemberRepository,
                "groupMemberRepository must not be null"
        );
        this.rulesService = Objects.requireNonNull(rulesService, "rulesService must not be null");
        this.groupMemberCache = groupMemberCache;
        this.userAccountLookup = Objects.requireNonNull(userAccountLookup, "userAccountLookup must not be null");
        this.transactionOperations = Objects.requireNonNull(
                transactionOperations,
                "transactionOperations must not be null"
        );
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.tokenGenerator = Objects.requireNonNull(tokenGenerator, "tokenGenerator must not be null");
    }

    /** Not a constructor argument, so that code built without Spring makes plain invites. */
    @Autowired(required = false)
    void setInviteeContacts(InviteeContacts inviteeContacts) {
        this.inviteeContacts = inviteeContacts;
    }

    /** Optional dependency so existing constructors remain compatible in unit tests. */
    @Autowired(required = false)
    public void setGroupPermissionsService(GroupPermissionsService groupPermissionsService) {
        this.groupPermissionsService = groupPermissionsService;
    }

    @Autowired(required = false)
    public void setGroupBanRepository(GroupBanRepository groupBanRepository) {
        this.groupBanRepository = groupBanRepository;
    }

    @Autowired(required = false)
    public void setGroupJoinRequestRepository(GroupJoinRequestRepository groupJoinRequestRepository) {
        this.groupJoinRequestRepository = groupJoinRequestRepository;
    }

    private static UserAccountLookup unavailableAccountLookup() {
        return userId -> {
            throw Status.UNAVAILABLE
                    .withDescription("Auth service is unavailable")
                    .asRuntimeException();
        };
    }

    /**
     * Creates a new invite by link, email, or phone for the target group after verifying owner or
     * admin permissions. An email or phone invite goes to the account that uses it, if there is one:
     * it is listed among their invites and they get a notification. The gRPC lookup runs before the
     * database transaction, as in {@link #acceptInvite}.
     */
    public InviteResponse createInvite(UUID groupId, CreateInviteRequest request, UUID actorId) {
        Objects.requireNonNull(groupId, "groupId must not be null");
        Objects.requireNonNull(request, "request must not be null");
        Objects.requireNonNull(actorId, "actorId must not be null");
        if (request.channel() == null) {
            throw new IllegalArgumentException("channel is required");
        }

        CreateInviteRequest addressed = addressToAccount(groupId, request, actorId);
        InviteResponse created = transactionOperations.execute(
                status -> createInviteInTransaction(groupId, addressed, actorId));
        if (inviteeContacts != null && created.inviteeUserId() != null) {
            inviteeContacts.notifyInvitee(created);
        }
        return request.inviteeUserId() == null ? created.withoutPendingInvitee() : created;
    }

    private CreateInviteRequest addressToAccount(UUID groupId, CreateInviteRequest request, UUID actorId) {
        if (inviteeContacts == null || request.channel() == InviteChannel.LINK || request.inviteeUserId() != null) {
            return request;
        }
        // Only those who may invite can make the service look an account up.
        requireInvitePermission(findGroupOrThrow(groupId), actorId, "create invites");
        String contact = normalizeContact(request.channel(), request.contact(), null);
        UUID inviteeId = inviteeContacts.find(request.channel(), contact, actorId);
        return new CreateInviteRequest(
                request.channel(), contact, inviteeId, request.expiresAt(), request.expiresInHours());
    }

    private InviteResponse createInviteInTransaction(UUID groupId, CreateInviteRequest request, UUID actorId) {
        GroupEntity group = findGroupOrThrow(groupId);
        if (group.isFrozen()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group is currently frozen: " + group.getId())
                    .asRuntimeException();
        }
        requireInvitePermission(group, actorId, "create invites");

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
            if (groupBanRepository != null
                    && groupBanRepository.existsByGroupIdAndUserId(groupId, request.inviteeUserId())) {
                throw Status.PERMISSION_DENIED
                        .withDescription("User is banned from this group")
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
        requireInvitePermission(group, actorId, "list invites");

        Instant now = Instant.now(clock);
        Page<InviteEntity> page = findGroupPage(groupId, statusFilter, now, pageable);
        return page.map(invite -> InviteResponse.from(invite, group.getName(), now).withoutPendingInvitee());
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
        GroupAccessMode inviteMode = resolveInviteMembersMode(group.getId());
        boolean isOwner = group.getOwnerId().equals(actorId);
        boolean isMember = isOwner || groupMemberRepository.existsByGroupIdAndUserId(groupId, actorId);
        if (!isOwner && !(inviteMode == GroupAccessMode.EVERYONE && isMember)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the group owner can cancel invites")
                    .asRuntimeException();
        }

        InviteEntity invite = inviteRepository.findByIdAndGroupId(inviteId, groupId)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Invite not found: " + inviteId)
                        .asRuntimeException());
        if (!isOwner && !invite.getInvitedBy().equals(actorId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the group owner or invite creator can cancel this invite")
                    .asRuntimeException();
        }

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

    /**
     * Accepts an active pending invite by ID or token after fetching the caller's account creation
     * timestamp from Auth Service and enforcing effective group rules from {@link RulesService}.
     */
    public InviteResponse acceptInvite(String inviteIdOrToken, UUID userId) {
        return acceptInvite(inviteIdOrToken, userId, null, null);
    }

    /**
     * Accepts an active pending invite by ID or token using caller org/region fallback context
     * when the group metadata does not specify an organization or region. The gRPC lookup runs
     * before opening the database transaction so no connection is held across network I/O.
     */
    public InviteResponse acceptInvite(
            String inviteIdOrToken,
            UUID userId,
            String callerOrgId,
            String callerRegionId
    ) {
        Objects.requireNonNull(userId, "userId must not be null");

        Instant accountCreatedAt = userAccountLookup.getAccountCreatedAt(userId);
        if (accountCreatedAt == null) {
            throw Status.UNAVAILABLE
                    .withDescription("Auth service did not provide account creation timestamp")
                    .asRuntimeException();
        }

        return transactionOperations.execute(status -> acceptInviteInTransaction(
                inviteIdOrToken,
                userId,
                accountCreatedAt,
                callerOrgId,
                callerRegionId
        ));
    }

    /**
     * Backwards-compatible overload; {@code ignoredClientCreatedAt} is never used for rule checks.
     */
    public InviteResponse acceptInvite(String inviteIdOrToken, UUID userId, Instant ignoredClientCreatedAt) {
        return acceptInvite(inviteIdOrToken, userId, null, null);
    }

    /**
     * Backwards-compatible overload; {@code ignoredClientCreatedAt} is never used for rule checks.
     */
    public InviteResponse acceptInvite(
            String inviteIdOrToken,
            UUID userId,
            Instant ignoredClientCreatedAt,
            String callerOrgId,
            String callerRegionId
    ) {
        return acceptInvite(inviteIdOrToken, userId, callerOrgId, callerRegionId);
    }

    private InviteResponse acceptInviteInTransaction(
            String inviteIdOrToken,
            UUID userId,
            Instant accountCreatedAt,
            String callerOrgId,
            String callerRegionId
    ) {
        Instant now = Instant.now(clock);

        InviteEntity invite = findInviteByIdOrToken(inviteIdOrToken);
        requireIntendedRecipient(invite, userId, "accept");

        InviteStatus effectiveStatus = invite.effectiveStatus(now);
        if (effectiveStatus != InviteStatus.PENDING) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Invite cannot be accepted; current status is " + effectiveStatus)
                    .asRuntimeException();
        }

        GroupEntity group = findGroupOrThrow(invite.getGroupId());
        if (group.isFrozen()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group is currently frozen: " + group.getId())
                    .asRuntimeException();
        }
        if (groupMemberRepository.existsByGroupIdAndUserId(group.getId(), userId)) {
            throw Status.ALREADY_EXISTS
                    .withDescription("User is already a member of group: " + group.getId())
                    .asRuntimeException();
        }
        if (groupBanRepository != null
                && groupBanRepository.existsByGroupIdAndUserId(group.getId(), userId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("You are banned from this group")
                    .asRuntimeException();
        }

        String effectiveOrgId = firstNonBlank(metadataString(group.getMetadata(), "orgId"), callerOrgId);
        String effectiveRegionId = firstNonBlank(metadataString(group.getMetadata(), "region"), callerRegionId);
        RulesService.GroupJoinRules rules = rulesService.getEffectiveJoinRules(effectiveOrgId, effectiveRegionId);

        long memberCount = groupMemberRepository.countByGroupId(group.getId());
        if (memberCount >= rules.maxGroupSize()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Group has reached maximum size of " + rules.maxGroupSize())
                    .asRuntimeException();
        }

        Duration accountAge = Duration.between(accountCreatedAt, now);
        if (!rules.minAccountAge().isZero() && accountAge.compareTo(rules.minAccountAge()) < 0) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Account does not meet minimum join age of " + rules.minAccountAge())
                    .asRuntimeException();
        }

        long userGroupCount = groupMemberRepository.countByUserId(userId);
        if (userGroupCount >= rules.maxGroupsPerUser()) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("User has reached maximum group limit of " + rules.maxGroupsPerUser())
                    .asRuntimeException();
        }

        boolean link = invite.isLink();
        boolean requiresApproval = groupJoinRequestRepository != null
                && groupPermissionsService != null
                && groupPermissionsService.getPermissionsInternal(group.getId()).approveNewMembers();
        if (requiresApproval) {
            if (groupJoinRequestRepository.findByGroupIdAndUserIdAndStatus(
                    group.getId(), userId, GroupJoinRequestStatus.PENDING).isEmpty()) {
                groupJoinRequestRepository.save(
                        new GroupJoinRequestEntity(group.getId(), userId, link ? null : invite.getId(), now)
                );
            }
            if (!link && invite.getInviteeUserId() == null) {
                invite.setInviteeUserId(userId);
                inviteRepository.save(invite);
            }
            return InviteResponse.from(invite, group.getName(), now).withPendingApproval(true);
        }

        if (!link) {
            invite.setInviteeUserId(userId);
            invite.setStatus(InviteStatus.ACCEPTED);
            inviteRepository.save(invite);
        }

        GroupMemberEntity member = new GroupMemberEntity(group.getId(), userId, GroupRole.MEMBER);
        member.setJoinedAt(now);
        groupMemberRepository.save(member);
        if (groupMemberCache != null) {
            groupMemberCache.addMember(group.getId(), userId);
        }

        InviteResponse response = InviteResponse.from(invite, group.getName(), now);
        return link ? response.answeredBy(userId, InviteStatus.ACCEPTED) : response;
    }

    /**
     * Declines an active pending invite by ID or token after validating state and ownership. A link
     * stays open: one person's no does not close it for the others.
     */
    @Transactional
    public InviteResponse declineInvite(String inviteIdOrToken, UUID userId) {
        Objects.requireNonNull(userId, "userId must not be null");

        InviteEntity invite = findInviteByIdOrToken(inviteIdOrToken);
        requireIntendedRecipient(invite, userId, "decline");
        if (invite.getInvitedBy().equals(userId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Invite creator cannot decline their own invite; cancel it instead")
                    .asRuntimeException();
        }

        Instant now = Instant.now(clock);
        InviteStatus effectiveStatus = invite.effectiveStatus(now);
        if (effectiveStatus != InviteStatus.PENDING) {
            throw Status.FAILED_PRECONDITION
                    .withDescription("Only pending invites can be declined; current status is " + effectiveStatus)
                    .asRuntimeException();
        }

        GroupEntity group = findGroupOrThrow(invite.getGroupId());
        if (invite.isLink()) {
            return InviteResponse.from(invite, group.getName(), now).answeredBy(userId, InviteStatus.DECLINED);
        }
        invite.setStatus(InviteStatus.DECLINED);
        InviteEntity saved = inviteRepository.save(invite);
        return InviteResponse.from(saved, group.getName(), now);
    }

    private InviteEntity findInviteByIdOrToken(String inviteIdOrToken) {
        String trimmed = requireNonBlankToken(inviteIdOrToken);
        UUID parsedId = tryParseUuid(trimmed);
        if (parsedId != null) {
            Optional<InviteEntity> byId = inviteRepository.findById(parsedId);
            if (byId.isPresent()) {
                return byId.get();
            }
        }
        return inviteRepository.findByToken(trimmed)
                .orElseThrow(() -> Status.NOT_FOUND
                        .withDescription("Invite not found")
                        .asRuntimeException());
    }

    private static void requireIntendedRecipient(InviteEntity invite, UUID userId, String action) {
        if (invite.getInviteeUserId() != null && !invite.getInviteeUserId().equals(userId)) {
            throw Status.PERMISSION_DENIED
                    .withDescription("Only the intended recipient can " + action + " this invite")
                    .asRuntimeException();
        }
    }

    private static UUID tryParseUuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static String metadataString(Map<String, Object> metadata, String key) {
        if (metadata == null) {
            return null;
        }
        Object raw = metadata.get(key);
        if (raw == null) {
            return null;
        }
        String str = raw.toString().trim();
        return str.isEmpty() ? null : str;
    }

    private static String firstNonBlank(String primary, String fallback) {
        if (primary != null && !primary.isBlank()) {
            return primary.trim();
        }
        return (fallback == null || fallback.isBlank()) ? null : fallback.trim();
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

    private GroupAccessMode resolveInviteMembersMode(UUID groupId) {
        if (groupPermissionsService == null) {
            return GroupAccessMode.OWNER_ONLY;
        }
        return groupPermissionsService.getPermissionsInternal(groupId).inviteMembersMode();
    }

    private void requireInvitePermission(GroupEntity group, UUID actorId, String action) {
        if (group.getOwnerId().equals(actorId)) {
            return;
        }
        GroupAccessMode mode = resolveInviteMembersMode(group.getId());
        if (mode == GroupAccessMode.EVERYONE
                && groupMemberRepository.existsByGroupIdAndUserId(group.getId(), actorId)) {
            return;
        }
        String message = mode == GroupAccessMode.EVERYONE
                ? "Only group members can " + action
                : "Only the group owner can " + action;
        throw Status.PERMISSION_DENIED.withDescription(message).asRuntimeException();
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
