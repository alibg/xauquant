# Security Specification — Trade Journal Database

## 1. Data Invariants
1. **Default Deny:** Every path not explicitly matched is denied for both read and write.
2. **Verified Identity Only:** All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Owner Isolation (Zero PII Leak):** A user can only read, list, create, update, or delete their own `/users/{userId}` document and `/users/{userId}/journal/{entryId}` entries where `userId == request.auth.uid` and `data.ownerId == request.auth.uid`. No email, phone, or address is stored in Firestore documents.
4. **Master Gate Relational Sync:** Every journal entry operation (`create`, `update`) verifies that the parent `/users/{userId}` document exists and is owned by `request.auth.uid` via `get()`.
5. **Path Variable Hardening:** Single-document targets validate `isValidId(userId)` and `isValidId(entryId)` (`^[a-zA-Z0-9_\-]+$`, length `1..128`).
6. **Strict Schema & No Shadow Fields:** `create` enforces `hasAll` + `hasOnly`; `update` enforces `isValidEntity(incoming())` plus `affectedKeys().hasOnly(...)` action branches.
7. **Immutable Fields & Server Timestamps:** `ownerId`, `createdAt`, and `clientCreatedAt` cannot change after creation. `createdAt` (on create) and `updatedAt` (on create/update) must equal `request.time`.
8. **Terminal State Locking:** Once a journal entry reaches `WIN`, `LOSS`, or `BREAKEVEN`, users can only update `notes` and `updatedAt`; they cannot change `status`, `realizedR`, `realizedPnl`, or price/risk fields.
9. **Bounded Arrays & Safe Numbers:** `ifcaFingerprint` (when present) must be a list of exact size `6` with numeric element checks, and all prices/risk/sizing values must be positive finite bounds.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Create:** Write to `/users/u1/journal/j1` with `auth = null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof:** Write with `auth = { uid: "u1", token: { email_verified: false } }` -> `PERMISSION_DENIED`.
3. **Cross-User Read/List:** User `u2` reads or lists `/users/u1/journal` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Create:** User `u1` creates `/users/u1/journal/j1` with `ownerId: "u2"` -> `PERMISSION_DENIED`.
5. **Orphaned Journal Entry:** User `u1` creates `/users/u1/journal/j1` when `/users/u1` parent document does not exist -> `PERMISSION_DENIED`.
6. **Shadow Field Injection:** Create payload adds `"isAdmin": true` or `"verified": true` -> `PERMISSION_DENIED`.
7. **Path ID Poisoning:** Document ID `"bad/id$with spaces"` or 200-char ID -> `PERMISSION_DENIED`.
8. **Client Timestamp Forgery:** `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
9. **Immutable Field Mutation:** Update changes `ownerId`, `createdAt`, or `clientCreatedAt` -> `PERMISSION_DENIED`.
10. **Terminal Outcome Rewriting:** Update changes `status` from `"LOSS"` to `"WIN"` or alters `realizedR` after close -> `PERMISSION_DENIED`.
11. **Value Poisoning:** Update sets `notes` to a 2,000-char string or `entry` to `-100` -> `PERMISSION_DENIED`.
12. **Unbounded Array Injection:** Create sets `ifcaFingerprint` to a 50-element array or `[ "bad", 0, 0, 0, 0, 0 ]` -> `PERMISSION_DENIED`.
