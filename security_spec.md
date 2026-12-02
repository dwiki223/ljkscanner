# Firestore Security Specification (`LJKScan`)

## 1. Data Invariants
1. Every document lives strictly under `/users/{userId}/...` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. Every `ExamDocument` under `/users/{userId}/exams/{examId}` must exist under a valid `UserWorkspace` (`/users/{userId}`) and have `ownerId == request.auth.uid`.
3. Every `StudentScanRecord` under `/users/{userId}/exams/{examId}/students/{studentId}` must pass the Master Gate (`exists(/databases/$(database)/documents/users/$(userId)/exams/$(examId))`), match `ownerId == request.auth.uid`, and match `examId == examId` from the path.
4. No base64 scan image blobs are persisted in Firestore documents; only bounded arrays (`pgQuestions.size() <= 100`, `essayQuestions.size() <= 30`, `pgResults.size() <= 100`, `essayResults.size() <= 30`) and bounded strings are permitted.
5. `ownerId`, `uid`, `examId`, and `createdAt` are immutable after document creation; `createdAt` and `updatedAt` must equal server `request.time`.

## 2. The "Dirty Dozen" Attack Payloads (Must Return `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: Request without `request.auth` to `/users/u1/exams/e1`.
2. **Unverified email write**: Request with `request.auth.uid == 'u1'` and `request.auth.token.email_verified == false`.
3. **Cross-tenant read/list**: User `u2` attempting `get` or `list` on `/users/u1/exams/e1/students`.
4. **Identity spoofing on create**: User `u1` creating an exam with `ownerId: 'u2'`.
5. **Shadow / ghost field injection**: User `u1` creating a student with an extra undeclared key `isAdmin: true`.
6. **ID poisoning**: Document ID exceeding 128 characters or containing spaces/slashes (`/users/u1/exams/bad id!`).
7. **Orphaned student write (Master Gate bypass)**: Creating `/users/u1/exams/nonexistent/students/s1` when parent exam does not exist.
8. **Path-body examId mismatch**: Creating a student at `/users/u1/exams/e1/students/s1` with `examId: 'e2'`.
9. **Client-forged timestamp**: Creating/updating a record with `createdAt` or `updatedAt` set to a client string instead of `request.time`.
10. **Immortal field mutation**: Updating `ownerId` or `createdAt` on an existing exam or student record.
11. **Array DoS / unbounded list**: Creating an exam with 150 `pgQuestions` (`> 100`) or 50 `essayQuestions` (`> 30`).
12. **Type/range poisoning on update**: Updating `passingGrade: 999` (`> 100`), `pgOptionsCount: 9`, or `status: 'hacked'` outside `['pending', 'graded']`.
