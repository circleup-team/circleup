package com.circleup.location.controller;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.entity.ShareType;
import com.circleup.location.service.ShareService;
import com.circleup.location.service.ShareService.Share;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1")
public class ShareController {
    public record Start(@NotNull Integer durationMinutes) {}
    public record Pin(@NotNull Double lat, @NotNull Double lng, @Size(max = 255) String label) {
        @Override public String toString() { return "Pin[redacted]"; }
    }

    private final ShareService service;

    public ShareController(ShareService service) { this.service = service; }

    private static UUID uuid(String raw) {
        try {
            UUID value = UUID.fromString(raw);
            if (value.toString().equalsIgnoreCase(raw)) return value;
        } catch (IllegalArgumentException ignored) {
            // Treat malformed and abbreviated UUIDs alike.
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    @PostMapping("/groups/{groupId}/location/shares")
    @ResponseStatus(HttpStatus.CREATED)
    public Share start(@AuthenticationPrincipal CurrentUser user, @PathVariable String groupId,
                       @Valid @RequestBody Start body) {
        return service.start(user, uuid(groupId), body.durationMinutes());
    }

    @PostMapping("/groups/{groupId}/location/pins")
    @ResponseStatus(HttpStatus.CREATED)
    public Share pin(@AuthenticationPrincipal CurrentUser user, @PathVariable String groupId,
                     @Valid @RequestBody Pin body) {
        if (!(Math.abs(body.lat()) <= 90 && Math.abs(body.lng()) <= 180)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return service.pin(user, uuid(groupId), body.lat(), body.lng(), body.label());
    }

    @GetMapping("/location/shares/me")
    public List<Share> mine(@AuthenticationPrincipal CurrentUser user) { return service.mine(user); }

    @DeleteMapping("/location/shares/{shareId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void stop(@AuthenticationPrincipal CurrentUser user, @PathVariable String shareId) {
        service.stop(user, uuid(shareId), ShareType.LIVE);
    }

    @DeleteMapping("/location/pins/{pinId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@AuthenticationPrincipal CurrentUser user, @PathVariable String pinId) {
        service.stop(user, uuid(pinId), ShareType.PIN);
    }
}
