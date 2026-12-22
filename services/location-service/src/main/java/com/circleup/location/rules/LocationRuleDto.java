package com.circleup.location.rules;

import com.circleup.common.rules.RuleScope;
import java.time.Instant;
import java.util.UUID;

public record LocationRuleDto(UUID id, RuleScope scope, String scopeId, LocationRuleValues values,
                              UUID updatedBy, Instant updatedAt) {}
