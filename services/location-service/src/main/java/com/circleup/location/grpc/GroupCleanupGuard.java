package com.circleup.location.grpc;

import com.circleup.proto.location.v1.LocationServiceGrpc;
import io.grpc.*;
import java.security.cert.X509Certificate;
import java.util.List;
import javax.net.ssl.SSLSession;

/** The server already verifies the client chain. Authorize cleanup by the leaf DNS SAN. */
final class GroupCleanupGuard implements ServerInterceptor {
    @Override
    public <Q, R> ServerCall.Listener<Q> interceptCall(ServerCall<Q, R> call, Metadata headers,
                                                      ServerCallHandler<Q, R> next) {
        if (call.getMethodDescriptor().getFullMethodName().equals(
                LocationServiceGrpc.getStopUserSharesMethod().getFullMethodName())
                && !groupPeer(call.getAttributes().get(Grpc.TRANSPORT_ATTR_SSL_SESSION))) {
            call.close(Status.PERMISSION_DENIED.withDescription("Group Service required"), new Metadata());
            return new ServerCall.Listener<>() {};
        }
        return next.startCall(call, headers);
    }

    private static boolean groupPeer(SSLSession session) {
        try {
            if (session == null || !(session.getPeerCertificates()[0] instanceof X509Certificate leaf)) return false;
            // APISIX can have additional development DNS names. Require the C-01 subject too.
            var subject = new javax.naming.ldap.LdapName(leaf.getSubjectX500Principal().getName());
            return subject.getRdns().stream().anyMatch(rdn -> "CN".equalsIgnoreCase(rdn.getType())
                    && "group-service".equals(rdn.getValue()))
                    && leaf.getSubjectAlternativeNames().contains(List.of(2, "group-service"));
        } catch (javax.net.ssl.SSLPeerUnverifiedException | java.security.cert.CertificateParsingException
                 | javax.naming.InvalidNameException | RuntimeException invalid) {
            return false;
        }
    }
}
