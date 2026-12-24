package com.circleup.payment;

import com.circleup.common.security.CurrentUser;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

@RestController
@RequestMapping("/api/v1")
class PaymentHistoryController {
    enum Direction { ALL, SENT, RECEIVED }
    record Entry(UUID paymentId, UUID groupId, UUID payerId, UUID payeeId, long amountPaise,
                 String currency, String receiptNumber, String status, Instant createdAt,
                 Instant paidAt, UUID settlementId) {}

    private final JdbcTemplate db;

    PaymentHistoryController(JdbcTemplate db) {
        this.db = db;
    }

    @GetMapping({"/payments", "/groups/{groupId}/payments"})
    List<Entry> history(@AuthenticationPrincipal CurrentUser user,
                        @PathVariable(required = false) UUID groupId,
                        @RequestParam(defaultValue = "ALL") Direction direction,
                        @RequestParam(required = false) String receiptNumber,
                        @RequestParam(defaultValue = "50") int limit,
                        @RequestParam(defaultValue = "0") int offset) {
        return query(user.userId(), groupId, direction, receiptNumber, null, limit, offset);
    }

    @GetMapping("/admin/payments")
    List<Entry> admin(@RequestParam(required = false) UUID groupId,
                      @RequestParam(required = false) String receiptNumber,
                      @RequestParam(required = false) String status,
                      @RequestParam(defaultValue = "50") int limit,
                      @RequestParam(defaultValue = "0") int offset) {
        return query(null, groupId, Direction.ALL, receiptNumber, status, limit, offset);
    }

    private List<Entry> query(UUID viewer, UUID group, Direction direction, String receipt, String status,
                              int limit, int offset) {
        if (limit < 1 || limit > 100 || offset < 0) throw new ResponseStatusException(BAD_REQUEST);
        String sql = """
                SELECT id, group_id, payer_id, payee_id, amount_cents, currency,
                       receipt_number, status, created_at, paid_at, settlement_id FROM payments WHERE true
                """;
        List<Object> args = new ArrayList<>();
        if (viewer != null) {
            sql += switch (direction) {
                case SENT -> " AND payer_id=?";
                case RECEIVED -> " AND payee_id=?";
                case ALL -> " AND (payer_id=? OR payee_id=?)";
            };
            args.add(viewer);
            if (direction == Direction.ALL) args.add(viewer);
        }
        if (group != null) {
            sql += " AND group_id=?";
            args.add(group);
        }
        if (receipt != null) {
            sql += " AND receipt_number=?";
            args.add(receipt);
        }
        if (status != null) {
            sql += " AND status=?";
            args.add(status);
        }
        args.add(limit);
        args.add(offset);
        return db.query(sql + " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?", (r, i) ->
                new Entry(r.getObject(1, UUID.class), r.getObject(2, UUID.class), r.getObject(3, UUID.class),
                        r.getObject(4, UUID.class), r.getLong(5), r.getString(6), r.getString(7), r.getString(8),
                        r.getTimestamp(9).toInstant(), r.getTimestamp(10) == null ? null : r.getTimestamp(10).toInstant(),
                        r.getObject(11, UUID.class)), args.toArray());
    }
}
