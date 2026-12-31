package com.circleup.chat.notify;

import static org.assertj.core.api.Assertions.assertThat;

import com.circleup.chat.messages.AttachmentDto;
import com.circleup.chat.messages.MessageDto;
import com.circleup.chat.messages.MessageType;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ViewOnceNotifyPreviewTest {

    @Test
    void hidesCaptionAndFilenameForViewOncePhotoAndVideo() {
        MessageDto photo = new MessageDto(
                UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), MessageType.PHOTO,
                "secret photo caption", Instant.parse("2026-12-31T05:00:00Z"), false,
                null, null, null, null, null, null, null, null, null,
                new AttachmentDto(UUID.randomUUID(), "IMAGE", "secret.jpg", "image/jpeg", 1000L,
                        "/api/v1/chat-attachments/1", null, null, true, false),
                null, null
        );
        MessageDto video = new MessageDto(
                UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), MessageType.FILE,
                "secret video caption", Instant.parse("2026-12-31T05:01:00Z"), false,
                null, null, null, null, null, null, null, null, null,
                new AttachmentDto(UUID.randomUUID(), "FILE", "secret.mp4", "video/mp4", 2000L,
                        "/api/v1/chat-attachments/2", null, null, true, false),
                null, null
        );

        assertThat(OfflineMemberNotifier.preview(photo)).isEqualTo("Sent a one-time photo");
        assertThat(OfflineMemberNotifier.preview(video)).isEqualTo("Sent a one-time video");
    }
}
