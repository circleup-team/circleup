# Test a call between a laptop and a phone browser (D-14)

This guide runs the CircleUp web app on a laptop and opens it on a phone on the same Wi-Fi, then
checks ringing, answering and a two-way video call in both directions.

## Why the setup is different from `npm run dev`

- A phone only allows the camera and microphone on an **HTTPS** page. `npm run dev` serves plain
  HTTP on `localhost`, which the phone cannot use.
- The phone cannot reach `localhost` addresses on the laptop: not APISIX (`https://localhost:9443`)
  and not LiveKit (`ws://localhost:7880`). An HTTPS page is also not allowed to open a plain `ws://`
  LiveKit address.
- Group Service's notification WebSocket and APISIX CORS accept `localhost` origins only.

`npm run dev:lan` handles all three. It serves the app over HTTPS on every network interface, and
the Vite server proxies the paths the app needs:

| Path on `https://<laptop-ip>:5173` | Goes to | Used for |
| --- | --- | --- |
| `/api/...` | APISIX `https://localhost:9443` | REST calls |
| `/ws/...` | APISIX `wss://localhost:9443` | Notification stream (rings, events) |
| `/livekit/...` | LiveKit `http://localhost:7880` | Call signalling |

Requests leave the proxy with the gateway's origin, so APISIX and Group Service accept them.
`frontend/web/.env.lan` points the app at these paths (`VITE_API_BASE_URL=/api/v1`,
`VITE_LIVEKIT_URL=/livekit`).

Call audio and video do not go through the proxy: they go straight to LiveKit on UDP 7882 (or TCP
7881), at the address set by `LIVEKIT_NODE_IP`.

## One-time setup

1. Find the laptop's Wi-Fi address: `ipconfig` (Windows) and look for the **Wi-Fi** adapter's IPv4
   address, for example `192.168.0.193`. `npm run dev:lan` also prints it as `Network: ... Wi-Fi`.
2. In the root `.env`, set `LIVEKIT_NODE_IP` to that address. Leave `LIVEKIT_WS_URL` as it is.
3. Allow LiveKit through the laptop's firewall. On Windows, in an administrator PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName "CircleUp LiveKit" -Direction Inbound -Protocol UDP -LocalPort 7882 -Action Allow -Profile Private
   New-NetFirewallRule -DisplayName "CircleUp LiveKit TCP" -Direction Inbound -Protocol TCP -LocalPort 7881 -Action Allow -Profile Private
   New-NetFirewallRule -DisplayName "CircleUp web dev" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
   ```

   The Wi-Fi network must be set to **Private** in Windows, and the phone and laptop must be on the
   same network (guest Wi-Fi often blocks devices from seeing each other).

## Start everything

From the repo root:

```powershell
docker compose up -d                 # postgres, redis, APISIX, auth, group, LiveKit ...
# Start Call Service and Events Service the way your setup runs them (they need the same .env).
cd frontend/web
npm run dev:lan
```

If LiveKit was already running before you changed `LIVEKIT_NODE_IP`, recreate it:
`docker compose up -d --force-recreate livekit`.

## Open the app

- **Laptop**: `https://localhost:5173` (or the Wi-Fi address). Accept the certificate warning once:
  the dev server uses a self-signed certificate.
- **Phone**: `https://<laptop-ip>:5173`. Accept the warning ("Advanced" → "Proceed" on Chrome, "Show
  Details" → "visit this website" on Safari).

Sign in with a different account on each device. Both accounts must be in the same group.

## Turn on call alerts

On each device, press **Turn on** on the "Hear group calls in the background" prompt, or go to
**Calls** → **Call alerts** → **Turn on notifications**, then **Send a test alert**.

| Browser | System notification | Notes |
| --- | --- | --- |
| Chrome / Edge / Firefox on a laptop | Yes | |
| Chrome on Android | Yes, with **Accept** / **Decline** buttons | Shown through the `ring-sw.js` service worker |
| Safari on iPhone / iPad | Only for a Home Screen web app (iOS 16.4+) | In a normal Safari tab there is no notification; the full-screen ring, ringtone and tab title still work while the page is open |

The ringtone plays only after you have tapped or clicked somewhere on the page once (browser rule).
The self-signed certificate can stop some browsers from registering the service worker; if the test
alert fails on the phone, check the browser's site settings first.

## Checklist

Do each direction: laptop calls phone, then phone calls laptop.

| # | Step | Expected |
| --- | --- | --- |
| 1 | On the laptop, open the group and press **Video call** | The laptop opens the call screen and shows "Ringing members..." |
| 2 | Look at the phone (app open) | Full-screen ring: group initials, "Incoming video call", the group name, who is calling, a red **Decline** and a green **Accept** at the bottom. Ringtone plays, the phone vibrates (Android). |
| 3 | Press **Accept** on the phone | The phone joins; both screens show "2 people" and two video tiles. The call screen fills the phone screen with icon-only controls, and **Leave** and **End for everyone** at the bottom. |
| 4 | Mute the mic and turn the camera off on the phone | The laptop shows "muted" on the phone's tile and the phone's initials instead of video |
| 5 | Rotate the phone | Landscape: the call room and the ring screen still fit without scrolling |
| 6 | Leave the phone screen on for over a minute | The screen does not dim (wake lock), where the browser supports it |
| 7 | Press **Leave** on the phone | The phone shows "You left the call" with **Rejoin**; the laptop shows 1 person |
| 8 | Start another call and switch the phone to another app before it rings | A system notification "Incoming video call · <group>" appears. On Android, **Accept** opens the call; **Decline** declines it. |
| 9 | Start a call and let it ring out with the phone app in the background | The ring notification is replaced by "Missed group call" |
| 10 | Start a call and press **Decline** on the phone | The ring disappears; the laptop shows a "Call declined" toast |
| 11 | Open **Events** and an event on the phone | The list, RSVP buttons, reminders and "Call the group" fit the screen with no sideways scrolling |
| 12 | On the laptop, open an event and press **Notify members** | The phone shows the "join now" bar along the bottom of the screen |

## When something does not work

| Symptom | Likely cause |
| --- | --- |
| Phone cannot open `https://<laptop-ip>:5173` | Firewall rule for 5173, or the Wi-Fi network is Public / guest |
| Phone loads the app but sign-in fails | APISIX or Auth Service not running on the laptop (`docker compose ps`) |
| No ring on the phone | Notification stream not connected: **Calls** shows "Connecting..." instead of "Ready for incoming calls" |
| Call screen shows "2 people" but no video from the other side | `LIVEKIT_NODE_IP` is still `127.0.0.1`, or UDP 7882 / TCP 7881 blocked by the firewall |
| "The connection to the call was lost" right after joining | `VITE_LIVEKIT_URL` not applied: restart `npm run dev:lan` after editing `.env.lan` |
| No sound for the ringtone | Tap the page once after loading it; check the phone is not on silent |
