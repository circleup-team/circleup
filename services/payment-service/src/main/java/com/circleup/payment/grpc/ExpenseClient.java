package com.circleup.payment.grpc;

import com.circleup.common.grpc.MtlsChannelFactory;
import com.circleup.proto.expense.v1.ExpenseServiceGrpc;
import com.circleup.proto.expense.v1.GetPairBalanceRequest;
import com.circleup.proto.expense.v1.GetPairBalanceResponse;
import com.circleup.proto.expense.v1.RecordSettlementRequest;
import com.circleup.proto.expense.v1.RecordSettlementResponse;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ExpenseClient implements AutoCloseable {
    private final MtlsChannelFactory factory;
    private final ExpenseServiceGrpc.ExpenseServiceBlockingStub stub;

    public ExpenseClient(@Value("${circleup.certs.dir}") String root,
                         @Value("${EXPENSE_GRPC_HOST:expense-service}") String host,
                         @Value("${EXPENSE_GRPC_PORT:9086}") int port) {
        factory = MtlsChannelFactory.fromServiceDirectory(Path.of(root), "payment-service");
        stub = ExpenseServiceGrpc.newBlockingStub(factory.createChannel(host, port));
    }

    public GetPairBalanceResponse getPairBalance(GetPairBalanceRequest request) {
        return stub.withDeadlineAfter(5, TimeUnit.SECONDS).getPairBalance(request);
    }

    public RecordSettlementResponse recordSettlement(RecordSettlementRequest request) {
        return stub.withDeadlineAfter(5, TimeUnit.SECONDS).recordSettlement(request);
    }

    @Override
    public void close() {
        factory.close();
    }
}
