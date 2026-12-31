# UI gaps

## 1. Shared close button below 44px on phones

- **Gap:** the "×" button in the header of every dialog is 38px high on phones (28px on desktop). Touch targets should be at least 44px.
- **Where:** the close button of `Modal` in `frontend/web/src/components/ui/`, styled in `ui.css`.
- **Fix:** make the touch area 44px without making the icon bigger, and check the header height of all dialogs, since they share it.
- **Test:** open a few dialogs at 360px and 375px and measure the button.
