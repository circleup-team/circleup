package com.circleup.location.controller;

import com.circleup.common.security.CurrentUser;
import com.circleup.location.service.LocationMapService;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
public class LocationMapController {
    private final LocationMapService maps;

    public LocationMapController(LocationMapService maps) { this.maps = maps; }

    @GetMapping("/api/v1/groups/{groupId}/location")
    public ResponseEntity<List<LocationMapService.Marker>> map(@AuthenticationPrincipal CurrentUser user,
                                                              @PathVariable String groupId) {
        return ResponseEntity.ok().header("Cache-Control", "no-store")
                .body(maps.map(user, ShareController.uuid(groupId)));
    }
}
