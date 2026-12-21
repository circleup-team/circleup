package com.circleup.auth.grpc.server;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.mapper.AuthProtoMapper;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.auth.service.AuthUserLookupService;
import com.circleup.auth.service.AuthUserLookupService.BulkUserLookupResult;
import com.circleup.auth.service.AuthUserLookupService.UserAgeResult;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneResponse;
import com.circleup.proto.auth.v1.GetRulesRequest;
import com.circleup.proto.auth.v1.GetRulesResponse;
import com.circleup.proto.auth.v1.GetUserAgeRequest;
import com.circleup.proto.auth.v1.GetUserAgeResponse;
import com.circleup.proto.auth.v1.GetUserRequest;
import com.circleup.proto.auth.v1.GetUserResponse;
import com.circleup.proto.auth.v1.GetUsersByIdsRequest;
import com.circleup.proto.auth.v1.GetUsersByIdsResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.Objects;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

/**
 * gRPC service adapter exposing Auth Service internal contracts from {@code auth.proto}.
 */
@Service
public class AuthGrpcService extends AuthServiceGrpc.AuthServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(AuthGrpcService.class);

    private final AuthRuleService authRuleService;
    private final AuthUserLookupService authUserLookupService;
    private final AuthProtoMapper authProtoMapper;

    public AuthGrpcService(
            AuthRuleService authRuleService,
            AuthUserLookupService authUserLookupService,
            AuthProtoMapper authProtoMapper
    ) {
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
        this.authUserLookupService = Objects.requireNonNull(
                authUserLookupService, "authUserLookupService must not be null");
        this.authProtoMapper = Objects.requireNonNull(authProtoMapper, "authProtoMapper must not be null");
    }

    @Override
    public void getUser(GetUserRequest request, StreamObserver<GetUserResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing GetUser over gRPC", () -> {
            GetUserRequest safeRequest = requireRequest(request);
            UserEntity user = authUserLookupService.getUser(safeRequest.getUserId());
            return GetUserResponse.newBuilder()
                    .setUser(authProtoMapper.toUserSummary(user))
                    .build();
        });
    }

    @Override
    public void getUsersByIds(GetUsersByIdsRequest request, StreamObserver<GetUsersByIdsResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing GetUsersByIds over gRPC", () -> {
            GetUsersByIdsRequest safeRequest = requireRequest(request);
            BulkUserLookupResult result = authUserLookupService.getUsersByIds(safeRequest.getUserIdsList());
            GetUsersByIdsResponse.Builder builder = GetUsersByIdsResponse.newBuilder()
                    .addAllMissingUserIds(result.missingUserIds());
            for (UserEntity user : result.users()) {
                builder.addUsers(authProtoMapper.toUserSummary(user));
            }
            return builder.build();
        });
    }

    @Override
    public void getUserAge(GetUserAgeRequest request, StreamObserver<GetUserAgeResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure executing GetUserAge over gRPC", () -> {
            GetUserAgeRequest safeRequest = requireRequest(request);
            UserAgeResult result = authUserLookupService.getUserAge(safeRequest.getUserId());
            return GetUserAgeResponse.newBuilder()
                    .setUserId(result.userId().toString())
                    .setAgeYears(result.ageYears())
                    .setStatus(authProtoMapper.toProtoStatus(result.status()))
                    .build();
        });
    }

    @Override
    public void findByEmailOrPhone(
            FindByEmailOrPhoneRequest request,
            StreamObserver<FindByEmailOrPhoneResponse> responseObserver
    ) {
        executeUnary(responseObserver, "Unexpected failure executing FindByEmailOrPhone over gRPC", () -> {
            FindByEmailOrPhoneRequest safeRequest = requireRequest(request);
            UserEntity user = authUserLookupService.findByEmailOrPhone(safeRequest);
            return FindByEmailOrPhoneResponse.newBuilder()
                    .setUser(authProtoMapper.toUserSummary(user))
                    .build();
        });
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> responseObserver) {
        executeUnary(responseObserver, "Unexpected failure resolving Auth rules over gRPC", () -> {
            GetRulesRequest safeRequest = requireRequest(request);
            String region = safeRequest.hasRegion() ? safeRequest.getRegion() : null;
            String orgId = safeRequest.hasOrgId() ? safeRequest.getOrgId() : null;

            EffectiveAuthRulesResponse effective = authRuleService.getEffectiveRules(orgId, region);
            return GetRulesResponse.newBuilder()
                    .setMinAge(effective.minAge())
                    .setMaxAge(effective.maxAge())
                    .setRegistrationEnabled(effective.registrationEnabled())
                    .build();
        });
    }

    private static <T> T requireRequest(T request) {
        if (request == null) {
            throw new IllegalArgumentException("Request must not be null");
        }
        return request;
    }

    private <T> void executeUnary(
            StreamObserver<T> responseObserver,
            String unexpectedErrorLogMessage,
            Supplier<T> operation
    ) {
        try {
            T reply = operation.get();
            responseObserver.onNext(reply);
            responseObserver.onCompleted();
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT
                    .withDescription(sanitizeDescription(ex.getMessage(), "Invalid request parameter"))
                    .asRuntimeException());
        } catch (AuthNotFoundException ex) {
            responseObserver.onError(Status.NOT_FOUND
                    .withDescription(sanitizeDescription(ex.getMessage(), "Requested resource not found"))
                    .asRuntimeException());
        } catch (AccountBlockedException | AccessDeniedException ex) {
            responseObserver.onError(Status.PERMISSION_DENIED
                    .withDescription(sanitizeDescription(ex.getMessage(), "Access denied"))
                    .asRuntimeException());
        } catch (AuthRuleViolationException ex) {
            responseObserver.onError(Status.FAILED_PRECONDITION
                    .withDescription(sanitizeDescription(ex.getMessage(), "Rule precondition failed"))
                    .asRuntimeException());
        } catch (RuntimeException ex) {
            log.error(unexpectedErrorLogMessage, ex);
            responseObserver.onError(Status.INTERNAL
                    .withDescription("Internal auth gRPC server error")
                    .asRuntimeException());
        }
    }

    private static String sanitizeDescription(String message, String fallback) {
        return (message == null || message.isBlank()) ? fallback : message;
    }
}
