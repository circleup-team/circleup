package com.circleup.auth.grpc.server;

import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.rules.EffectiveAuthRulesResponse;
import com.circleup.proto.auth.v1.AuthServiceGrpc;
import com.circleup.proto.auth.v1.GetRulesRequest;
import com.circleup.proto.auth.v1.GetRulesResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * gRPC service adapter exposing Auth Service internal contracts from {@code auth.proto}.
 *
 * <p>Task C-04 implements {@link #getRules(GetRulesRequest, StreamObserver)} reusing
 * {@link AuthRuleService}. Remaining RPCs ({@code GetUser}, {@code GetUsersByIds},
 * {@code GetUserAge}, {@code FindByEmailOrPhone}) and port 9081 mTLS server lifecycle
 * belong to C-09.
 */
@Service
public class AuthGrpcService extends AuthServiceGrpc.AuthServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(AuthGrpcService.class);

    private final AuthRuleService authRuleService;

    public AuthGrpcService(AuthRuleService authRuleService) {
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
    }

    @Override
    public void getRules(GetRulesRequest request, StreamObserver<GetRulesResponse> responseObserver) {
        try {
            String region = request.hasRegion() ? request.getRegion() : null;
            String orgId = request.hasOrgId() ? request.getOrgId() : null;

            EffectiveAuthRulesResponse effective = authRuleService.getEffectiveRules(orgId, region);
            GetRulesResponse reply = GetRulesResponse.newBuilder()
                    .setMinAge(effective.minAge())
                    .setMaxAge(effective.maxAge())
                    .setRegistrationEnabled(effective.registrationEnabled())
                    .build();

            responseObserver.onNext(reply);
            responseObserver.onCompleted();
        } catch (IllegalArgumentException ex) {
            responseObserver.onError(Status.INVALID_ARGUMENT
                    .withDescription(ex.getMessage())
                    .asRuntimeException());
        } catch (RuntimeException ex) {
            log.error("Unexpected failure resolving Auth rules over gRPC", ex);
            responseObserver.onError(Status.INTERNAL
                    .withDescription("Failed to resolve auth rules")
                    .asRuntimeException());
        }
    }
}

