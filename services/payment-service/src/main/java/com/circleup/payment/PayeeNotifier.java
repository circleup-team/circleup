package com.circleup.payment;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.group.GroupServiceGrpc;
import com.circleup.proto.group.NotifyUsersRequest;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class PayeeNotifier implements AutoCloseable {
    private final MtlsChannelFactory factory;
    private final GroupServiceGrpc.GroupServiceBlockingStub group;

    PayeeNotifier(@Value("${circleup.certs.dir}") String root,
                  @Value("${GROUP_GRPC_HOST:group-service}") String host,
                  @Value("${GROUP_GRPC_PORT:9087}") int port) {
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "payment-service");
        group = GroupServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    boolean send(UUID payee, UUID payment, UUID groupId, long amount) {
        var result = group.withDeadlineAfter(4, TimeUnit.SECONDS).notifyUsers(NotifyUsersRequest.newBuilder()
                .addUserIds(payee.toString()).setTitle("Payment received").setNotificationType("PAYMENT_RECEIVED")
                .setMessage("INR " + BigDecimal.valueOf(amount, 2) + " has been recorded against your group balance.")
                .putData("paymentId", payment.toString()).putData("groupId", groupId.toString()).build());
        return result.getSuccess() && result.getNotifiedCount() == 1;
    }

    boolean remind(UUID payer, UUID payee, UUID groupId, long amount) {
        var result = group.withDeadlineAfter(4, TimeUnit.SECONDS).notifyUsers(NotifyUsersRequest.newBuilder()
                .addUserIds(payer.toString()).setTitle("Payment requested").setNotificationType("PAYMENT_REQUEST")
                .setMessage("Please settle your outstanding balance of INR " + BigDecimal.valueOf(amount, 2) + ".")
                .putData("payeeId", payee.toString()).putData("groupId", groupId.toString()).build());
        return result.getSuccess() && result.getNotifiedCount() == 1;
    }

    @Override
    public void close() {
        factory.close();
    }
}
