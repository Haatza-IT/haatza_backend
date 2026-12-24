# HAATZA Live Expert Tracking — Flutter API Guide

**Base URL:** `https://haatza-backend.onrender.com`

---

## Important Basics

### Token Expiry & Renewal (Both Apps)
| Item | Value |
| --- | --- |
| Access token lifetime | **15 minutes** (`900` seconds) |
| Refresh token lifetime | **180 days** (`15552000` seconds), **sliding** — every successful refresh resets it to a new 180 days |
| Access token header for protected APIs | `Authorization: Bearer <accessToken>` |
| Refresh token storage on mobile | Secure storage only (Android Keystore / iOS Keychain) |

**How to renew tokens on mobile:**
1. Keep the latest `accessToken` in memory (and `refreshToken` in secure storage).
2. When any protected API returns `401`, call the app's **refresh** endpoint **once** (queue parallel `401` requests so two refreshes never fire at the same time).
3. Save the new `accessToken` **and** immediately replace the old `refreshToken` with the newly returned one.
4. Retry the original API call once with the new `accessToken`.
5. If refresh returns `401` or `403`, clear saved tokens and send the user to the login screen.

> **Important:** Expert tokens only work on Expert refresh/logout. Customer tokens only work on Customer refresh/logout. Reusing an old rotated refresh token revokes that app's sessions.

### Booking Status Table
| Database (`status_label`) | API / Socket Status Name | Meaning |
| --- | --- | --- |
| `pending payment` | `PENDING PAYMENT` *(NOT SURE if shown in tracking)* | Booking created, payment not done |
| `booked` | `BOOKED` | Paid, waiting for an expert |
| `assigned` | `ASSIGNED` | Expert assigned |
| `reschedule` / `rescheduled` | `ASSIGNED` *(in customer tracking)* | Booking moved to a new slot |
| `on the way` | `ON_THE_WAY` | Expert travelling to customer |
| `arrived` | `ARRIVED` | Expert reached customer location |
| `ongoing` | `ONGOING` | Service started after OTP verified |
| `completed` | `COMPLETED` | Service finished |
| `cancelled` | `CANCELLED` | Booking cancelled |

### Standard Error Format
Most errors return JSON shaped like:
```json
{
  "success": false,
  "message": "Reason for the error",
  "errors": []
}
```
*(Some guard/validation errors return the same structure via the global error handler.)*

---

# Part 1 — Expert App

## Step-by-Step Expert Flow
1. Log in (`POST /expert_login_email` or `POST /expert_verify_otp`) and save tokens.
2. Save device push token (`POST /expert/devices`).
3. On app open / resume, call `GET /expert/active-booking` to restore any active job.
4. Tap **Start Travel** → `POST /bookings/:id/start-travel`.
5. Every few seconds while travelling, send GPS batches → `POST /bookings/:id/location`.
6. Tap **Arrived** → `POST /bookings/:id/arrived`.
7. Upload visit selfie → `POST /bookings/:id/visit-selfie`.
8. Ask customer for 4-digit OTP and tap **Start Service** → `POST /bookings/:id/start-service`.
9. Tap **Complete** → `POST /bookings/:id/complete`.
10. On logout → `POST /api/auth/expert-logout` and delete local tokens.

---

### 1.1 Expert Email Login
- **What it is for:** Log in an expert using email and password.
- **When to call:** When the expert submits email and password on the login screen.
- **Method & URL:** `POST https://haatza-backend.onrender.com/expert_login_email`
- **Headers:** `Content-Type: application/json`
- **Where to read tokens:**
  - Access token: response header `x-access-token` (or `Authorization: Bearer <token>`)
  - Refresh token: response header `x-refresh-token` (or `Set-Cookie: expertRefreshToken=...`)

**Request Body:**
```json
{
  "email": "expert@example.com",
  "password": "your-password",
  "fcm_token": "optional-firebase-token"
}
```

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Expert login successful",
  "data": {
    "user_id": "USER_UUID",
    "name": "Expert Name",
    "email": "expert@example.com",
    "phone_number": "9876543210",
    "expert_fcm_token": "firebase-token-or-empty",
    "expert_id": "EXPERT_ID",
    "is_nest_expert": true
  }
}
```

**Errors:** `400` (invalid input — show validation message), `401` (wrong email/password, inactive account, or not an expert — show login error).

---

### 1.2 Expert OTP Login
- **What it is for:** Log in an expert using phone number and a 6-digit login OTP.
- **When to call:** After the expert enters the OTP sent to their phone.
- **Method & URL:** `POST https://haatza-backend.onrender.com/expert_verify_otp` *(alias: `/expertverifyotp`)*
- **Headers:** `Content-Type: application/json`
- **Where to read tokens:**
  - Access token: response header `x-access-token` (or `Authorization: Bearer <token>`)
  - Refresh token: response header `x-refresh-token` (or `Set-Cookie: expertRefreshToken=...`)

**Request Body:**
```json
{
  "phone_number": "9876543210",
  "otp": "123456",
  "purpose": "login"
}
```

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "OTP verified successfully",
  "data": {
    "user_id": "USER_UUID",
    "name": "Expert Name",
    "email": "expert@example.com",
    "phone_number": "9876543210",
    "expert_fcm_token": "existing-token-or-empty",
    "expert_id": "EXPERT_ID",
    "is_nest_expert": true
  }
}
```

**Errors:** `400` (wrong, expired, used, or max-attempt OTP — ask user to re-enter or resend), `401` (account/profile missing), `403` (inactive or not an expert — block login).

> Note: This endpoint does **not** accept `fcm_token`. Always call `POST /expert/devices` right after OTP login.

---

### 1.3 Expert Refresh Token
- **What it is for:** Get a new access token and a new rotated refresh token.
- **When to call:** When an expert API returns `401` or on app startup if the access token expired.
- **Method & URL:** `POST https://haatza-backend.onrender.com/api/auth/expert-refresh`
- **Headers:** `x-refresh-token: <latest_expert_refresh_token>`
- **Where to read tokens:** `data.accessToken` (or `x-access-token` header) and `data.refreshToken` (or `x-refresh-token` header).

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Token refreshed successfully",
  "data": {
    "accessToken": "<new_access_token>",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "refreshToken": "<new_rotated_refresh_token>",
    "refreshTokenExpiresIn": 15552000
  }
}
```

**Errors:** `401` (missing, invalid, expired past 180 days, revoked, wrong-app, or concurrent rotation) or `403` (account inactive / no longer expert / missing `expertId`) → clear tokens and open login screen.

---

### 1.4 Expert Logout
- **What it is for:** Revoke the current expert refresh session on the server.
- **When to call:** When the expert taps Logout.
- **Method & URL:** `POST https://haatza-backend.onrender.com/api/auth/expert-logout`
- **Headers:** `x-refresh-token: <latest_expert_refresh_token>`

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Refresh token revoked successfully"
}
```

**Errors:** Always returns `200` even if token is missing/expired. Always clear local tokens on the device. *(Does not clear the FCM token on the server.)*

---

### 1.5 Save Expert Device Push Token
- **What it is for:** Save or update the expert phone's Firebase push token.
- **When to call:** Right after login and whenever Firebase triggers `onTokenRefresh`.
- **Method & URL:** `POST https://haatza-backend.onrender.com/expert/devices`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "token": "firebase-device-token",
  "platform": "android"
}
```
*(`platform` must be `"android"` or `"ios"`.)*

**Success Response (`200 OK`):**
```json
{
  "saved": true
}
```

**Errors:** `401` (refresh token then retry), `403` (not an active expert — log out), `422` (missing token or invalid platform — fix request).

---

### 1.6 Get Active Booking
- **What it is for:** Fetch the expert's currently active job (`ON_THE_WAY`, `ARRIVED`, or `ONGOING`).
- **When to call:** When the app opens or resumes so the expert returns to the right screen.
- **Method & URL:** `GET https://haatza-backend.onrender.com/expert/active-booking`
- **Headers:** `Authorization: Bearer <accessToken>`

**Request Body:** None.

**Success Response (`200 OK`) — active job found:**
```json
{
  "booking": {
    "bookingId": "BOOKING_UUID",
    "status": "ON_THE_WAY",
    "customerName": "Customer Name",
    "customerPhone": "9876543210",
    "address": "Full address",
    "flatNo": "A-101",
    "building": "Tower 1",
    "society": "Society Name",
    "lat": 12.9716,
    "lng": 77.5946
  }
}
```

**Success Response (`200 OK`) — no active job:**
```json
{
  "booking": null
}
```

**Errors:** `401` (refresh & retry), `403` (not an active expert — log out).

---

### 1.7 Start Travel
- **What it is for:** Mark that the expert has started travelling to the customer (and send customer push).
- **When to call:** When the expert taps **Start Travel**.
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/start-travel`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "lat": 12.9716,
  "lng": 77.5946
}
```

**Success Response (`200 OK`):**
```json
{
  "bookingId": "BOOKING_UUID",
  "status": "ON_THE_WAY"
}
```

**Errors:** `401` (refresh & retry), `403` (booking belongs to another expert), `404` (invalid or missing booking), `409` (wrong status, service already started, already travelling for another booking, or concurrent change — show message & refresh screen), `422` (invalid `lat`/`lng`).

---

### 1.8 Send Live Location
- **What it is for:** Upload GPS points while travelling and push the newest point to the customer's live map.
- **When to call:** Repeatedly while booking status is `ON_THE_WAY` (batch 1–200 points).
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/location`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "points": [
    {
      "lat": 12.9716,
      "lng": 77.5946,
      "heading": 90,
      "speed": 8.5,
      "accuracy": 12,
      "recordedAt": "2026-12-24T05:00:00.000Z"
    }
  ]
}
```
*(`heading` and `speed` are optional. `accuracy` must be `>= 0`. Bad points with accuracy > 50m, older than 60 min, > 1 min in the future, or impossible jump speed are silently skipped.)*

**Success Response (`200 OK`):**
```json
{
  "accepted": 1,
  "status": "ON_THE_WAY"
}
```

**Errors:** `401` (refresh & retry), `403` (not assigned), `404` (invalid/missing booking), `409` (booking is no longer `ON_THE_WAY` — stop sending GPS), `422` (invalid payload), `503` (location storage temporarily down — keep points and retry later).

---

### 1.9 Arrived
- **What it is for:** Mark that the expert reached the customer's location and end live tracking.
- **When to call:** When the expert taps **Arrived** (stop sending GPS after this succeeds).
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/arrived`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "lat": 12.9716,
  "lng": 77.5946
}
```
*(Validated for format; server does not yet check distance from the customer's address.)*

**Success Response (`200 OK`):**
```json
{
  "bookingId": "BOOKING_UUID",
  "status": "ARRIVED"
}
```

**Errors:** `401` (refresh & retry), `403` (not assigned), `404` (invalid/missing booking), `409` (booking is not `ON_THE_WAY` — refresh screen), `422` (invalid `lat`/`lng`).

---

### 1.10 Upload Visit Selfie
- **What it is for:** Upload the expert's arrival selfie photo (JPEG or PNG, max 5 MB).
- **When to call:** After marking `ARRIVED` and before starting service. *(Not currently enforced by `start-service` — the backend allows starting service even if no selfie was uploaded.)*
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/visit-selfie`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: multipart/form-data`

**Request Body (multipart form):**
- Field name: `selfie`
- File: JPEG or PNG image (checked by real file bytes, max `5 MB`, 1 file only)

**Success Response (`200 OK`):**
```json
{
  "selfieUrl": "https://<storage-endpoint>/<bucket>/visit-selfies/BOOKING_UUID/FILE_UUID.jpg"
}
```

**Errors:** `401` (refresh & retry), `403` (not assigned), `404` (invalid/missing booking), `409` (status is not `ARRIVED` or changed mid-upload), `413` (file larger than 5 MB — compress/resize photo), `422` (missing file or not a real JPEG/PNG), `503` (storage upload failed — let expert retry).

---

### 1.11 Start Service (with Customer OTP)
- **What it is for:** Verify the customer's 4-digit OTP and mark the service as started.
- **When to call:** When the expert enters the OTP shown in the customer's app.
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/start-service`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "otp": "1234"
}
```
*(Must be a **string** of exactly 4 digits, not a number.)*

**Success Response (`200 OK`):**
```json
{
  "bookingId": "BOOKING_UUID",
  "status": "ONGOING"
}
```
*(Safe to retry if already `ONGOING` and verified.)*

**Errors:**
- `401` — refresh & retry
- `403` — not assigned
- `404` — invalid/missing booking
- `409` — status is not `ARRIVED`, or booking has no valid stored OTP
- `422` — missing/badly formatted OTP, or `"Invalid OTP"` (show error; nothing changes)
- `429` — rate limit (5 attempts/minute) **or** locked for 15 minutes after 5 wrong OTPs
- `500` — NOT SURE / temporary Redis error if Redis is down (show retry message)

---

### 1.12 Complete Service
- **What it is for:** Mark an ongoing service as completed.
- **When to call:** When the expert taps **Complete**.
- **Method & URL:** `POST https://haatza-backend.onrender.com/bookings/:id/complete`
- **Headers:** `Authorization: Bearer <accessToken>`

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "bookingId": "BOOKING_UUID",
  "status": "COMPLETED"
}
```

**Errors:** `401` (refresh & retry), `403` (not assigned), `404` (invalid/missing booking), `409` (booking is not `ONGOING` — refresh screen).

---

# Part 2 — Customer App

## Step-by-Step Customer Flow
1. Log in (`POST /api/login_Haatza_Members/login_email` or `generate_otp` → `verify_otp`) and save tokens.
2. Save device push token (`POST /devices`).
3. Listen for `TRAVEL_STARTED` push notification.
4. Open the booking tracking screen → call `GET /bookings/:id/tracking` to get current status, expert info, destination, and latest GPS point.
5. Connect to the live Socket.IO server and emit `track:join` with the `bookingId`.
6. Update map pin on `location` events; update UI and stop live tracking on `status` events.
7. When expert arrives, open booking details (`GET /nestbooking-details?table_id=<bookingId>`) to read the 4-digit service `otp` and share it with the expert.
8. On logout → `POST /api/auth/logout` and delete local tokens.

---

### 2.1 Customer Email Login
- **What it is for:** Log in a customer using email and password.
- **When to call:** When the customer signs in with email and password.
- **Method & URL:** `POST https://haatza-backend.onrender.com/api/login_Haatza_Members/login_email` *(alias: `/login_Haatza_Members/login_email`)*
- **Headers:** `Content-Type: application/json`
- **Where to read tokens:**
  - Access token: response header `x-access-token` (or `Authorization: Bearer <token>`)
  - Refresh token: **response header `Set-Cookie: refreshToken=<value>; ...`** *(not sent in JSON body or `x-refresh-token` header)*

**Request Body:**
```json
{
  "email": "customer@example.com",
  "password": "your-password"
}
```

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "user": {
      "userId": "USER_UUID",
      "name": "Customer Name",
      "email": "customer@example.com",
      "phoneNumber": "9876543210",
      "referralCode": "CODE123",
      "status": true
    }
  }
}
```

**Errors:** `400` (bad input), `401` (wrong email/password or inactive account — show login error).

---

### 2.2 Customer OTP Login (Step 1: Generate OTP, Step 2: Verify OTP)
*(Note: `POST /api/login_Haatza_Members/login_phonenumber` only checks phone existence and does **not** return login tokens.)*

- **What it is for:** Log in a customer with phone number and 6-digit OTP.
- **When to call:** First call `generate_otp`, then `verify_otp` after user enters the OTP.
- **Method & URLs:**
  - Step 1: `POST https://haatza-backend.onrender.com/api/login_Haatza_Members/generate_otp`
  - Step 2: `POST https://haatza-backend.onrender.com/api/login_Haatza_Members/verify_otp`
- **Headers:** `Content-Type: application/json`
- **Where to read tokens (from `verify_otp`):**
  - Access token: response header `x-access-token` (or `Authorization: Bearer <token>`)
  - Refresh token: **response header `Set-Cookie: refreshToken=<value>; ...`** *(parse cookie value in Flutter and save securely)*

**Step 2 Request Body (`verify_otp`):**
```json
{
  "phoneNumber": "9876543210",
  "otp": "123456",
  "purpose": "login"
}
```

**Step 2 Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "OTP verified successfully",
  "data": {
    "user": {
      "userId": "USER_UUID",
      "name": "Customer Name",
      "email": "customer@example.com",
      "phoneNumber": "9876543210",
      "referralCode": "CODE123",
      "status": true
    }
  }
}
```

**Errors:** `400` (invalid/expired/max-attempt OTP), `401` (inactive account), `404` (no active OTP request / phone not found).

> Note: Neither customer login API accepts an FCM token. Call `POST /devices` right after login.

---

### 2.3 Customer Refresh Token
- **What it is for:** Get a new customer access token and rotated refresh token.
- **When to call:** When a customer API returns `401` or on app startup if the access token expired.
- **Method & URL:** `POST https://haatza-backend.onrender.com/api/auth/refresh`
- **Headers:** `x-refresh-token: <latest_customer_refresh_token>` *(do **not** attach an old `Cookie: refreshToken=...` header alongside it, because the cookie takes priority on this endpoint)*
- **Where to read tokens:**
  - Access token: `data.accessToken` (or `x-access-token` header)
  - New rotated refresh token: **response header `Set-Cookie: refreshToken=<new_value>; ...`** *(NOT included in JSON body or `x-refresh-token` header)*

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Token refreshed successfully",
  "data": {
    "accessToken": "<new_access_token>",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "refreshTokenExpiresIn": 15552000
  }
}
```

**Errors:** `401` (missing, invalid, expired past 180 days, revoked, wrong-app, concurrent rotation, or inactive account) → clear tokens and open login screen.

---

### 2.4 Customer Logout
- **What it is for:** Revoke the current customer refresh session on the server.
- **When to call:** When the customer taps Logout.
- **Method & URL:** `POST https://haatza-backend.onrender.com/api/auth/logout` *(alias: `/api/auth/revoke`)*
- **Headers:** `x-refresh-token: <latest_customer_refresh_token>`

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Refresh token revoked successfully"
}
```

**Errors:** Always returns `200`. Clear local tokens on device. *(Does not clear the FCM token on the server.)*

---

### 2.5 Save Customer Device Push Token
- **What it is for:** Save or update the customer phone's Firebase push token.
- **When to call:** Right after login and whenever Firebase triggers `onTokenRefresh`.
- **Method & URL:** `POST https://haatza-backend.onrender.com/devices`
- **Headers:**
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Request Body:**
```json
{
  "token": "firebase-device-token",
  "platform": "android"
}
```
*(`platform` must be `"android"` or `"ios"`.)*

**Success Response (`200 OK`):**
```json
{
  "saved": true
}
```

**Errors:** `401` (refresh & retry), `422` (missing token or invalid platform).

---

### 2.6 Get Booking Tracking (Initial Snapshot)
- **What it is for:** Load current tracking status, expert info, destination, and latest GPS point.
- **When to call:** When opening the tracking screen and after socket reconnects.
- **Method & URL:** `GET https://haatza-backend.onrender.com/bookings/:id/tracking`
- **Headers:** `Authorization: Bearer <accessToken>`

**Request Body:** None.

**Success Response (`200 OK`):**
```json
{
  "status": "ON_THE_WAY",
  "destination": {
    "lat": 12.9716,
    "lng": 77.5946
  },
  "expert": {
    "name": "Expert Name",
    "photoUrl": "https://example.com/photo.jpg",
    "phone": "9876543210"
  },
  "location": {
    "lat": 12.9690,
    "lng": 77.5910,
    "heading": 90,
    "recordedAt": "2026-12-24T05:00:00.000Z"
  },
  "route": null
}
```
*(Rules: `expert.phone` is returned only when status is `ON_THE_WAY` or `ARRIVED`, otherwise `null`. `location` is returned only when status is `ON_THE_WAY`, otherwise `null`. `route` is always `null` for now.)*

**Errors:** `401` (refresh & retry), `403` (booking belongs to another customer), `404` (invalid/missing booking).

---

### 2.7 Live Tracking Socket (Socket.IO)
- **What it is for:** Receive real-time expert GPS moves and arrival status updates.
- **When to call:** While the customer is viewing the tracking screen for an `ON_THE_WAY` booking.
- **URL:** `https://haatza-backend.onrender.com` *(default Socket.IO path `/socket.io`)*
- **Auth on connect:** Pass the customer access token in `auth: { token: "<accessToken>" }` (or header `Authorization: Bearer <accessToken>`). Invalid/expired tokens disconnect with error `"Unauthorized"` — refresh token and reconnect.

**Events:**
| Direction | Event Name | Payload / Ack | Notes |
| --- | --- | --- | --- |
| App → Server | `track:join` | Send: `"BOOKING_UUID"` (plain string)<br>Ack: `{ "joined": true }` or `{ "joined": false }` | Server checks booking ownership before joining |
| Server → App | `location` | `{ "bookingId": "BOOKING_UUID", "location": { "lat": 12.97, "lng": 77.59, "heading": 90, "recordedAt": "2026-12-24T05:00:00.000Z" } }` | `heading` can be `null` |
| Server → App | `status` | `{ "bookingId": "BOOKING_UUID", "status": "ARRIVED" }` | Server removes the socket from the room right after emitting |

> Note: Currently `status` event is emitted when the expert taps **Arrived** (`"ARRIVED"`). It is **not** emitted for `ONGOING` or `COMPLETED` yet — call `GET /bookings/:id/tracking` on resume/refresh for those updates.

---

### 2.8 Existing API That Gives the Customer the Service OTP
- **What it is for:** Fetch full booking details including the 4-digit `otp` the customer gives the expert.
- **When to call:** When showing the booking details / arrival screen so the customer can read out the OTP.
- **Method & URL:** `GET https://haatza-backend.onrender.com/nestbooking-details?table_id=<BOOKING_ID_UUID>` *(query parameter name is `table_id`, but its value must be the booking's `booking_id` UUID)*
- **Headers:** `Authorization: Bearer <accessToken>`
- **OTP field in response:** `data.otp` (4-digit string, e.g. `"1234"`; `""` if not set).

**Success Response (`200 OK`, trimmed to key fields):**
```json
{
  "success": true,
  "message": "Booking details retrieved successfully",
  "data": {
    "booking_id": "BOOKING_UUID",
    "status_label": "arrived",
    "otp": "1234",
    "...": "other booking fields"
  }
}
```

**Errors:** `400` (invalid UUID), `401` (refresh & retry), `403` (not your booking), `404` (booking not found).

---

## Push Notification Types & Data Fields

| Who Receives | Title | Data Fields | Trigger |
| --- | --- | --- | --- |
| Customer | `Expert On The Way` | `{ "bookingId": "BOOKING_UUID", "type": "TRAVEL_STARTED" }` | First time expert calls `start-travel` |
| Expert (same) | `Booking Rescheduled` | `{ "type": "BOOKING_RESCHEDULED", "booking_id": "...", "expert_id": "...", "booking_date": "YYYY-MM-DD", "booking_time": "HH:mm" }` | Booking rescheduled, same expert |
| Expert (old) | `Booking Reassigned` | `{ "type": "BOOKING_REASSIGNED", "booking_id": "...", "expert_id": "..." }` | Booking rescheduled to another expert |
| Expert (new) | `New Booking Assigned` | `{ "type": "NEW_BOOKING_ASSIGNED", "booking_id": "...", "expert_id": "...", "booking_date": "YYYY-MM-DD", "booking_time": "HH:mm" }` | Booking reassigned to new expert |

*(Note: Notice the key casing differs — `TRAVEL_STARTED` uses `bookingId`; reschedule pushes use `booking_id`.)*

---

## Not Built Yet
- **Cancel booking API** (with tracking stop, refund, and pass restore rules)
- **Arrived push notification** to the customer (`TODO` in backend)
- **Initial booking-assignment push** to the expert (only reschedule/reassign sends push today)
- **Route polyline & ETA** (Google Routes/Directions — `route` is always `null` right now)
- **2-minute alert** (stale GPS / arrival reminder)
- **Socket `status` events for `ONGOING` and `COMPLETED`** (only `ARRIVED` emits today)
- **Distance/geofence check on `arrived`** (coordinates are accepted but not verified against customer address)
- **Clearing FCM token on logout** (and cleaning up dead Firebase tokens)
- **Old visit-selfie cleanup** when an expert re-uploads a selfie while still `ARRIVED`
- **Earnings / `total_jobs` update on `complete`** (not implemented yet)

---

## Not Tested on Live
The following should be verified end-to-end on `https://haatza-backend.onrender.com` before production release (**NOT SURE** if live env vars like `REDIS_URL`, Neon storage bucket `public_read`, Socket.IO WebSocket proxy, and Firebase sender match are all live):
- `POST /expert_login_email` & `POST /expert_verify_otp` (live)
- `POST /api/auth/expert-refresh` & `POST /api/auth/expert-logout` (tested offline with mocks only)
- `POST /api/auth/refresh` & `POST /api/auth/logout` (180-day sliding version tested offline with mocks only)
- `POST /expert/devices` & `POST /devices` (not tested live)
- `GET /expert/active-booking` (not tested live)
- `POST /bookings/:id/start-travel` (live FCM push delivery not verified on a real customer device)
- `POST /bookings/:id/location` (live Redis + Socket.IO emit not tested)
- `POST /bookings/:id/arrived` (tested offline with mocks only; live Redis expiry not tested)
- `POST /bookings/:id/visit-selfie` (tested offline with mocks only; live Neon upload & public URL access not tested)
- `POST /bookings/:id/start-service` (tested offline with mocks only; live Redis lock & 5/min throttle not tested)
- `POST /bookings/:id/complete` (tested offline with mocks only)
- `GET /bookings/:id/tracking` & Socket.IO (`track:join`, `location`, `status`) (not tested live)
