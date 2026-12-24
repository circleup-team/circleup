package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import com.circleup.payment.grpc.ExpenseClient;
import com.circleup.proto.expense.v1.GetPairBalanceResponse;
import com.circleup.proto.expense.v1.RecordSettlementResponse;
import io.grpc.Status;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CheckoutTest {
    private final CurrentUser user = new CurrentUser(UUID.randomUUID(), "USER", "IN", "team");
    private final UUID key = UUID.randomUUID(), group = UUID.randomUUID(), payee = UUID.randomUUID();
    private final ExpenseClient expense = mock(ExpenseClient.class);
    private final RazorpayClient provider = mock(RazorpayClient.class);
    private final PayeeNotifier notifier = mock(PayeeNotifier.class);
    private JdbcTemplate db;
    private CheckoutService checkout;

    @BeforeEach
    void setup() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + key + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        // Translate PostgreSQL-only DDL for the in-memory fixture. Never edit applied migrations.
        var scripts = new ResourceDatabasePopulator();
        for (String file : new String[]{"V1__payment_schema.sql", "V2__payment_delivery.sql"}) {
            var sql = new ClassPathResource("db/migration/" + file)
                    .getContentAsString(java.nio.charset.StandardCharsets.UTF_8)
                    .replace(" DEFAULT gen_random_uuid()", "")
                    .replace("NOT NULL DEFAULT", "DEFAULT")
                    .replace("timestamptz", "timestamp with time zone")
                    .replace(" WHERE settlement_id IS NULL", "")
                    .replace("ON CONFLICT (scope_type, scope_id) DO NOTHING", "");
            scripts.addScript(new org.springframework.core.io.ByteArrayResource(
                    sql.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        }
        scripts.execute(source);
        db = new JdbcTemplate(source);
        db.update("UPDATE rules SET payments_enabled=true");
        checkout = new CheckoutService(db, new TransactionTemplate(new DataSourceTransactionManager(source)),
                expense, provider, notifier);
        when(expense.getPairBalance(any())).thenReturn(GetPairBalanceResponse.newBuilder()
                .setCurrency("INR").setAmountCents(12345).build());
        when(provider.keyId()).thenReturn("test");
        when(provider.create(eq(12345L), anyString())).thenReturn("order_1");
        when(provider.validSignature("order_1", "pay_1", "valid")).thenReturn(true);
    }

    private PaymentController.Verification start() {
        var order = checkout.create(user, key, group, payee);
        return new PaymentController.Verification(order.paymentId(), order.orderId(), "pay_1", "valid");
    }

    @Test
    void usesExpenseAmountAndReplaysOnlyTheSameRequest() {
        var first = start();
        assertEquals(first, start());
        verify(provider).create(eq(12345L), anyString());
        verify(expense).getPairBalance(argThat(r -> r.getPayerId().equals(user.userId().toString())
                && r.getPayeeId().equals(payee.toString()) && r.getGroupId().equals(group.toString())));
        assertThrows(ResponseStatusException.class, () -> checkout.create(user, key, group, UUID.randomUUID()));
    }

    @Test
    void scopedLimitsAndDisabledRulesBlockOrders() {
        db.update("INSERT INTO rules(scope_type,scope_id,payments_enabled,max_amount_cents) VALUES('REGION','IN',true,12344)");
        assertThrows(ResponseStatusException.class, this::start);
        db.update("INSERT INTO rules(scope_type,scope_id,payments_enabled,max_amount_cents) VALUES('ORG','team',false,12345)");
        assertEquals(403, assertThrows(ResponseStatusException.class, this::start).getStatusCode().value());
        verify(provider, never()).create(anyLong(), anyString());
        db.update("UPDATE rules SET payments_enabled=true WHERE scope_type='ORG'");
        assertNotNull(start());
    }

    @Test
    void ambiguousOrderFailureDoesNotCreateTwice() {
        when(provider.create(anyLong(), anyString())).thenThrow(new IllegalStateException("timeout"));
        assertThrows(IllegalStateException.class, this::start);
        assertThrows(ResponseStatusException.class, this::start);
        verify(provider).create(anyLong(), anyString());
    }

    @Test
    void rejectsWrongOwnerOrderOrSignatureBeforeCapture() {
        var v = start();
        assertThrows(ResponseStatusException.class, () -> checkout.verify(UUID.randomUUID(), v));
        for (var invalid : new PaymentController.Verification[]{
                new PaymentController.Verification(v.paymentId(), "order_2", "pay_1", "valid"),
                new PaymentController.Verification(v.paymentId(), "order_1", "pay_1", "invalid")}) {
            assertThrows(ResponseStatusException.class, () -> checkout.verify(user.userId(), invalid));
        }
        verify(provider, never()).verifyCapture(anyString(), anyString(), anyLong());
        assertEquals("CREATED", db.queryForObject("SELECT status FROM payments", String.class));
    }

    @Test
    void resumesAfterSettlementAndNotificationFailures() {
        var v = start();
        UUID settlement = UUID.randomUUID();
        when(expense.recordSettlement(any())).thenThrow(Status.UNAVAILABLE.asRuntimeException())
                .thenReturn(RecordSettlementResponse.newBuilder().setSettlementId(settlement.toString()).build());
        when(notifier.send(payee, v.paymentId(), group, 12345)).thenReturn(false, true);
        assertThrows(ResponseStatusException.class, () -> checkout.verify(user.userId(), v));
        assertEquals("PAID", db.queryForObject("SELECT status FROM payments", String.class));
        verifyNoInteractions(notifier);
        assertThrows(ResponseStatusException.class, () -> checkout.verify(user.userId(), v));
        var receipt = checkout.verify(user.userId(), v);
        assertEquals(settlement, receipt.settlementId());
        assertEquals(receipt, checkout.verify(user.userId(), v));
        verify(provider).verifyCapture("order_1", "pay_1", 12345);
        verify(expense, times(2)).recordSettlement(argThat(r -> r.getPaymentId().equals(v.paymentId().toString())
                && r.getAmountCents() == 12345));
        verify(notifier, times(2)).send(payee, v.paymentId(), group, 12345);
        assertEquals(4, db.queryForObject("SELECT count(*) FROM payment_events", Integer.class));
    }

    @Test
    void checksSignatureAndRejectsMismatchedOrIncompleteCapture() {
        var client = new RazorpayClient("test", "test_secret");
        String signature = "444ab3353f39d9a6cd042ce01e598f3a2819f46159b58f0ff40d4eed15d8e158";
        assertTrue(client.validSignature("order_1", "pay_1", signature));
        assertFalse(client.validSignature("order_2", "pay_1", signature));
        assertFalse(client.validSignature("order_1", "pay_1", "invalid"));
        var data = new ObjectMapper().createObjectNode().put("id", "pay_1").put("order_id", "order_1")
                .put("status", "captured").put("currency", "INR").put("amount", 12345)
                .put("captured", true).put("amount_refunded", 0);
        RazorpayClient.requireCaptured(data, "order_1", "pay_1", 12345);
        assertThrows(ResponseStatusException.class, () -> RazorpayClient.requireCaptured(data, "order_1", "pay_1", 1));
        data.put("captured", false);
        assertThrows(ResponseStatusException.class, () -> RazorpayClient.requireCaptured(data, "order_1", "pay_1", 12345));
    }
}
