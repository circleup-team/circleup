package com.circleup.call.rules;

import com.circleup.common.rules.RuleScope;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface CallRuleRepository extends JpaRepository<CallRuleEntity, UUID> {

    Optional<CallRuleEntity> findByScopeAndScopeId(RuleScope scope, String scopeId);

    /** Locks the row, so that the old value written to the audit log is the one being replaced. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from CallRuleEntity r where r.scope = :scope and r.scopeId = :scopeId")
    Optional<CallRuleEntity> findForUpdate(RuleScope scope, String scopeId);

    List<CallRuleEntity> findAllByOrderByScopeAscScopeIdAsc();
}
