package com.circleup.group.friends;

import com.circleup.common.security.CurrentUser;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Who may message and call the signed-in user. */
@RestController
@RequestMapping("/api/v1/users/me/privacy")
public class PrivacyController {

    private final DirectContactService contacts;

    public PrivacyController(DirectContactService contacts) {
        this.contacts = contacts;
    }

    @GetMapping
    public PrivacySettings get(@AuthenticationPrincipal CurrentUser currentUser) {
        return contacts.privacyOf(FriendController.requireUser(currentUser));
    }

    @PutMapping
    public PrivacySettings update(
            @RequestBody PrivacySettings change,
            @AuthenticationPrincipal CurrentUser currentUser
    ) {
        return contacts.changePrivacy(FriendController.requireUser(currentUser), change);
    }
}
