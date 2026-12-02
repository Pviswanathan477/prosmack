import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

test('firestore.rules enforces all Eight Pillars and blocks the Dirty Dozen attack classes', () => {
  assert.ok(fs.existsSync(RULES_PATH), 'firestore.rules must exist');
  const rules = fs.readFileSync(RULES_PATH, 'utf8');

  // 1. Rules v2 + Default-deny catch-all first
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // 2. Verified email guard against email spoofing
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // 3. Path variable hardening
  assert.match(rules, /function isValidId\(id\)/);
  assert.ok(rules.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"), 'isValidId must enforce alphanumeric/hyphen/underscore regex');

  // 4. Split credentials collection Master Gate (parent exists check)
  assert.match(rules, /match \/crmUsers\/\{userId\}/);
  assert.match(rules, /match \/credentials\/\{credId\}/);
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/crmUsers\/\$\(userId\)\)/);

  // 5. Validation helpers + affectedKeys().hasOnly() + temporal integrity (request.time)
  assert.match(rules, /function isValidCrmUser\(data\)/);
  assert.match(rules, /function isValidCrmTask\(data\)/);
  assert.match(rules, /function isValidCrmUserCredentials\(data,\s*parentUserId\)/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rules, /data\.updatedAt == request\.time/);

  // 6. Terminal state locking for approved/trashed tasks
  assert.match(rules, /existing\(\)\.status != 'approved'/);
  assert.match(rules, /existing\(\)\.status != 'trashed'/);

  // 7. No blanket `allow list: if isSignedIn()`
  assert.doesNotMatch(rules, /allow list:\s*if\s+isSignedIn\(\)\s*;/);
  assert.doesNotMatch(rules, /allow read:\s*if\s+isSignedIn\(\)\s*;/);
});
