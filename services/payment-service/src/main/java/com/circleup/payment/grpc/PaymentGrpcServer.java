package com.circleup.payment.grpc;

import com.circleup.common.grpc.MtlsServerConfig;
import io.grpc.Server;
import java.io.IOException;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class PaymentGrpcServer implements SmartLifecycle {
    private final Path certs;
    private final int port;
    private volatile Server server;

    public PaymentGrpcServer(@Value("${circleup.certs.dir}") String certs,
                              @Value("${circleup.grpc.port:9089}") int port) {
        if (port < 0 || port > 65535 || certs.isBlank()) {
            throw new IllegalArgumentException("Invalid Payment gRPC configuration");
        }
        this.certs = Path.of(certs);
        this.port = port;
    }

    @Override
    public synchronized void start() {
        if (server != null) {
            return;
        }
        Server candidate = MtlsServerConfig.fromServiceDirectory(certs, "payment-service")
                .createServerBuilder(port).build();
        try {
            server = candidate.start();
        } catch (IOException | RuntimeException ex) {
            candidate.shutdownNow();
            throw new IllegalStateException("Cannot start Payment gRPC with mandatory mTLS", ex);
        }
    }

    @Override
    public synchronized void stop() {
        if (server == null) {
            return;
        }
        try {
            if (!server.shutdown().awaitTermination(10, TimeUnit.SECONDS)) {
                server.shutdownNow();
            }
        } catch (InterruptedException ex) {
            server.shutdownNow();
            Thread.currentThread().interrupt();
        } finally {
            server = null;
        }
    }

    @Override
    public boolean isRunning() {
        return server != null;
    }

    public int boundPort() {
        return server.getPort();
    }
}
