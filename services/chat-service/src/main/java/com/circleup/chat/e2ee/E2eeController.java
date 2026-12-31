package com.circleup.chat.e2ee;

import com.circleup.chat.e2ee.E2eeDtos.ClaimKeyPackagesRequest;
import com.circleup.chat.e2ee.E2eeDtos.ClaimedKeyPackageDto;
import com.circleup.chat.e2ee.E2eeDtos.DeviceDto;
import com.circleup.chat.e2ee.E2eeDtos.GroupE2eeEventDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyBackupRequest;
import com.circleup.chat.e2ee.E2eeDtos.KeyPackageCountDto;
import com.circleup.chat.e2ee.E2eeDtos.KeyPackageUploadRequest;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitRequest;
import com.circleup.chat.e2ee.E2eeDtos.PublishCommitResponse;
import com.circleup.chat.e2ee.E2eeDtos.RegisterDeviceRequest;
import com.circleup.common.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for MLS E2EE device registration, KeyPackages, recovery passphrase backups, and
 * ordered MLS Commits/Welcomes.
 */
@RestController
public class E2eeController {

    private final E2eeService e2eeService;

    public E2eeController(E2eeService e2eeService) {
        this.e2eeService = e2eeService;
    }

    @PostMapping("/api/v1/e2ee/devices")
    public ResponseEntity<DeviceDto> registerDevice(
            @AuthenticationPrincipal CurrentUser user,
            @RequestBody RegisterDeviceRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(e2eeService.registerDevice(user.userId(), request));
    }

    @GetMapping("/api/v1/e2ee/devices/me")
    public List<DeviceDto> myDevices(@AuthenticationPrincipal CurrentUser user) {
        return e2eeService.listMyDevices(user.userId());
    }

    @GetMapping("/api/v1/e2ee/users/{userId}/devices")
    public List<DeviceDto> userDevices(@PathVariable UUID userId) {
        return e2eeService.listUserDevices(userId);
    }

    @DeleteMapping("/api/v1/e2ee/devices/{deviceId}")
    public ResponseEntity<Void> revokeDevice(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID deviceId
    ) {
        e2eeService.revokeDevice(user.userId(), deviceId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/e2ee/devices/{deviceId}/key-packages")
    public KeyPackageCountDto uploadKeyPackages(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID deviceId,
            @RequestBody KeyPackageUploadRequest request
    ) {
        return e2eeService.uploadKeyPackages(user.userId(), deviceId, request);
    }

    @GetMapping("/api/v1/e2ee/devices/{deviceId}/key-packages/count")
    public KeyPackageCountDto keyPackageCount(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID deviceId
    ) {
        return e2eeService.keyPackageCount(user.userId(), deviceId);
    }

    @PutMapping("/api/v1/e2ee/backup")
    public KeyBackupDto saveBackup(
            @AuthenticationPrincipal CurrentUser user,
            @RequestBody KeyBackupRequest request
    ) {
        return e2eeService.saveBackup(user.userId(), request);
    }

    @GetMapping("/api/v1/e2ee/backup")
    public KeyBackupDto getBackup(@AuthenticationPrincipal CurrentUser user) {
        return e2eeService.getBackup(user.userId());
    }

    @GetMapping({"/api/v1/groups/{groupId}/e2ee/devices", "/api/chat/groups/{groupId}/e2ee/devices"})
    public List<DeviceDto> groupDevices(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId
    ) {
        return e2eeService.listGroupDevices(user.userId(), groupId);
    }

    @PostMapping({
            "/api/v1/groups/{groupId}/e2ee/key-packages/claim",
            "/api/chat/groups/{groupId}/e2ee/key-packages/claim"
    })
    public List<ClaimedKeyPackageDto> claimGroupKeyPackages(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody(required = false) ClaimKeyPackagesRequest request
    ) {
        return e2eeService.claimGroupKeyPackages(user.userId(), groupId, request);
    }

    @PostMapping({"/api/v1/groups/{groupId}/e2ee/commits", "/api/chat/groups/{groupId}/e2ee/commits"})
    public ResponseEntity<PublishCommitResponse> publishCommit(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestBody PublishCommitRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(e2eeService.publishCommit(user.userId(), groupId, request));
    }

    @GetMapping({"/api/v1/groups/{groupId}/e2ee/events", "/api/chat/groups/{groupId}/e2ee/events"})
    public List<GroupE2eeEventDto> groupEvents(
            @AuthenticationPrincipal CurrentUser user,
            @PathVariable UUID groupId,
            @RequestParam(required = false) UUID deviceId,
            @RequestParam(defaultValue = "0") long afterSeq
    ) {
        return e2eeService.getGroupEvents(user.userId(), groupId, deviceId, afterSeq);
    }
}
