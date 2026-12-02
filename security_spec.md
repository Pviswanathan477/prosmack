# Prosmack Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is explicitly denied for both `read` and `write`.
2. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Admin & Owner Isolation**: Sensitive credential hashes live in `/crmUsers/{userId}/credentials/{credId}` (split collection) and require both an existing parent `/crmUsers/{userId}` document (Master Gate) and verified admin/owner authorization.
4. **No Shadow Fields**: Every `create` validates exact required and allowed keys via `data.keys().hasAll(...) && data.keys().hasOnly(...)`; every `update` wraps `isValid[Entity](incoming())` and validates `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
5. **Path ID & Size Hardening**: Single-document operations validate `isValidId(docId)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and every string/list field has explicit `.size()` limits.
6. **Temporal & Immutable Integrity**: `updatedAt == request.time` on every write; `id` and `createdAt` remain immutable on update.
7. **Secure List Queries**: Every `allow list` checks `isBootstrappedAdmin() || resource.data.updatedByUid == request.auth.uid` with zero `get()` or `exists()` lookups inside `allow list`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `request.auth == null` attempting to read `/crmUsers/emp-1` or write `/crmTasks/tsk-1` -> `PERMISSION_DENIED`.
2. **Unverified Admin Email Spoof**: `request.auth.token.email == 'prosmacksubscriptions@gmail.com'` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Create**: Creating `/crmUsers/emp-99` with extra ghost field `isSuperAdmin: true` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Update**: Updating `/crmTasks/tsk-1` with extra field `bypassReview: true` -> `PERMISSION_DENIED`.
5. **Identity Spoofing (`updatedByUid`)**: Verified user `uid-A` creating `/crmTasks/tsk-2` with `updatedByUid: 'uid-B'` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `/crmTasks/../../evil$id` or a 200-character document ID -> `PERMISSION_DENIED`.
7. **Orphaned Credential Write**: Creating `/crmUsers/nonexistent-user/credentials/auth` when parent `/crmUsers/nonexistent-user` does not exist -> `PERMISSION_DENIED`.
8. **Cross-Tenant Credential Read (PII/Secret Blanket Test)**: Verified non-admin user `uid-B` calling `get` on `/crmUsers/emp-1/credentials/auth` owned by `uid-A` -> `PERMISSION_DENIED`.
9. **Value Poisoning**: Updating `/crmTasks/tsk-1` `progressPercent` to `9999` or `title` to a 50KB string -> `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: Updating `/crmUsers/emp-1` to mutate `id` or `createdAt` -> `PERMISSION_DENIED`.
11. **Client Timestamp Forgery**: Creating `/crmTasks/tsk-3` with a fake client `updatedAt` instead of `serverTimestamp()` (`request.time`) -> `PERMISSION_DENIED`.
12. **Terminal State Mutation by Non-Admin**: Non-admin attempting to mutate an already `approved` or `trashed` task without admin privilege -> `PERMISSION_DENIED`.
