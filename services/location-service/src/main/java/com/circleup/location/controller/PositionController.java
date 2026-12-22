package com.circleup.location.controller;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.service.PositionService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
public class PositionController {
    public record Point(@NotNull Double lat, @NotNull Double lng) {
        @Override public String toString() { return "Point[redacted]"; }
    }
    public record Result(boolean accepted) {}

    private final PositionService service;

    public PositionController(PositionService service) { this.service = service; }

    @PutMapping("/api/v1/location/shares/{shareId}/position")
    public Result update(@AuthenticationPrincipal CurrentUser user, @PathVariable String shareId,
                         @Valid @RequestBody Point point) {
        return new Result(service.update(user, ShareController.uuid(shareId), point.lat(), point.lng()));
    }
}
