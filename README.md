# Phone Call Tracker

Your Android phone reports incoming calls to this small server. A web page shows them live
(big flashing banner, alarm sound, browser notification, history of answered/missed calls).

    Android phone  --(HTTP request on call events)-->  server.js  --(live stream)-->  dashboard in your browser

## 1. Run the server

Needs Node 18+. No packages to install.

    TOKEN=pick-a-long-random-secret node server.js

Open http://localhost:3000 and enter the TOKEN as the access key.

To use it from your phone and from inside your workplace, the server must be reachable on the internet.
Easiest free/cheap options (all just run `node server.js` with a TOKEN environment variable):

- Render.com: New > Web Service > connect a GitHub repo containing these files. Build command: (blank). Start command: `node server.js`. Add env var TOKEN.
- Railway.app or Fly.io: same idea.
- Any small VPS, or a home PC/Raspberry Pi with a Cloudflare Tunnel.

Notes: free tiers can sleep when idle (first call may lag; use a paid/always-on plan for reliability)
and may lose calls.json on restart (history resets, live alerts still work). Always use https.

## 2. Phone setup (MacroDroid, free version is enough)

Create three macros. Replace YOUR-SERVER and YOUR-TOKEN.

**Macro 1: Incoming call**
- Trigger: Call > Incoming Call (any number)
- Action: Connectivity > HTTP Request
  - Method: GET
  - URL: `https://YOUR-SERVER/api/call?token=YOUR-TOKEN&state=ringing&number=[call_number]&name=[contact_name]`
  - If a magic text name differs, tap the `{}` button in the URL box and pick the caller number / contact name entries from the list.

**Macro 2: Call answered**
- Trigger: Call > Call Active (or Outgoing/Incoming call answered)
- Action: HTTP GET `https://YOUR-SERVER/api/call?token=YOUR-TOKEN&state=answered`

**Macro 3: Call ended**
- Trigger: Call > Call Ended (or Call Missed)
- Action: HTTP GET `https://YOUR-SERVER/api/call?token=YOUR-TOKEN&state=ended`

Android permissions: allow Phone, Call logs and Contacts for MacroDroid when asked.
Turn off battery optimization for MacroDroid, and lock it in the recent-apps list, or Android may kill it.

Tasker works the same way: Event > Phone > Phone Ringing / Phone Offhook / Phone Idle,
Action > Net > HTTP Request with the same URLs (`%CNUM` is the number, `%CNAME` the contact name).

## 3. Dashboard setup (on the screen inside)

1. Open https://YOUR-SERVER and enter the TOKEN once (the browser remembers it).
2. Click "Enable sound & alerts" once (browsers need a click before playing sound) and allow notifications.
3. Keep the tab open. It reconnects automatically if the connection drops.

## Test it without the phone

    curl "https://YOUR-SERVER/api/call?token=YOUR-TOKEN&state=ringing&number=9999999999&name=Test"
    curl "https://YOUR-SERVER/api/call?token=YOUR-TOKEN&state=ended"

## API

`GET` or `POST /api/call` with `token`, `state` (ringing | answered | ended | missed), optional `number`, `name`.
Token can also be sent as `Authorization: Bearer <token>`. A ringing call with no update for 90 seconds is marked missed.
`ended` while still ringing = Missed. `ended` after answered = Ended with talk time.
