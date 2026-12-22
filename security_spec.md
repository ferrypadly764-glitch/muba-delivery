# Security Specification & Payload-First TDD (`MUBA.JEK`)

## 1. Data Invariants
1. **Admin Isolation**: Only the bootstrapped verified super-admin (`ferrypadly764@gmail.com` with `email_verified == true`) or UIDs listed in `/admins/{uid}` may modify `/appSettings/public` or grant `/admins/{uid}`. Customers and Drivers can never elevate their `/users/{uid}` role to `admin`.
2. **PII Split Collection**: User emails/phones/addresses live in `/users/{userId}/private/{docId}` (readable/writable only by `userId` or admin). Full order PII (`customerPhone`, exact addresses) lives in `/orders/{orderId}` (readable only by `customerUid`, `driverUid` after acceptance, or admin). `/openDispatch/{orderId}` holds zero phone/email PII.
3. **Atomic Order + Dispatch Creation**: Creating `/orders/{orderId}` MUST atomically create `/openDispatch/{orderId}` in the same `writeBatch` (`existsAfter`), with `status == 'menunggu'`, `driverUid == ''`, `serviceFeePaid == true`, and server timestamps (`request.time`).
4. **State Machine & Terminal Locking**:
   - `menunggu` -> `diproses` (Driver acceptance only; sets `driverUid = request.auth.uid`, atomically updates `/openDispatch/{orderId}` via `getAfter`, preserves `customerUid` and `createdAt`).
   - `diproses` -> `selesai` (Assigned `driverUid == request.auth.uid` only; atomically updates `/openDispatch/{orderId}`).
   - `selesai` is terminal; non-admin updates after `selesai` are always rejected.

## 2. The "Dirty Dozen" Payloads (Must All Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Signed-in user with `email: 'ferrypadly764@gmail.com'` and `email_verified: false` attempts `update` on `/appSettings/public` -> DENIED.
2. **Self-Assigned Admin Role**: Signed-in customer creates `/users/{uid}` with `role: 'admin'` -> DENIED.
3. **Ghost Field / Shadow Update**: Signed-in user updates `/users/{uid}` injecting `{ role: 'driver', isVerified: true }` -> DENIED (`hasOnly` blocks unknown fields).
4. **UID Spoofing on Order Create**: Attacker `uid_B` creates `/orders/ord_1` with `customerUid: 'uid_A'` -> DENIED.
5. **Orphan Order Without Atomic Dispatch**: Customer creates `/orders/ord_2` without creating `/openDispatch/ord_2` in the same batch -> DENIED (`existsAfter` fails).
6. **Pre-Accepted Order Spoof**: Customer creates `/orders/ord_3` with `status: 'selesai'` or `driverUid: 'uid_B'` -> DENIED.
7. **Timestamp Forgery**: Customer creates `/orders/ord_4` with client-supplied past `createdAt` instead of `request.time` -> DENIED.
8. **1MB Resource Poisoning / Unbounded Array**: Customer creates `/orders/ord_5` with `id` > 128 chars or `foodItems` array > 20 elements -> DENIED.
9. **PII Scraping List Query**: Signed-in non-admin user lists `/orders` without `where('customerUid', '==', uid)` or `where('driverUid', '==', uid)` -> DENIED (`allow list` enforces `resource.data` ownership).
10. **Other Driver Hijacking Accepted Order**: `driver_C` attempts `update` on `/orders/ord_1` (`status: 'diproses'`, `driverUid: 'driver_B'`) -> DENIED.
11. **Terminal State Re-opening**: Assigned driver attempts to revert `/orders/ord_1` from `status: 'selesai'` back to `'diproses'` -> DENIED.
12. **Customer Unpaid Order Bypass**: Customer creates `/orders/ord_6` with `serviceFeePaid: false` -> DENIED.
