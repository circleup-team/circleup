-- Whether members may pin and unpin messages. Until now only the owner could, so it starts off.
ALTER TABLE group_permissions
    ADD COLUMN allow_member_pins BOOLEAN NOT NULL DEFAULT FALSE;
