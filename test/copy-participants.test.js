import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CAPACITY_STATUSES, planRegistrationCopy } from '../shared/registration-copy.js';

const root = new URL('../', import.meta.url);
const source = path => readFile(new URL(path, root), 'utf8');

test('copying takes every confirmed source participant when nobody is unticked', () => {
  const plan = planRegistrationCopy({ sourceConfirmedIds: [1, 2, 3], targetRegistrations: [] });
  assert.deepEqual(plan.add, [1, 2, 3]);
  assert.deepEqual(plan.skipped, []);
  assert.equal(plan.free, null);
  assert.equal(plan.overBy, 0);
});

test('people already registered on the target are skipped whatever their status', () => {
  const plan = planRegistrationCopy({
    sourceConfirmedIds: [1, 2, 3, 4],
    targetRegistrations: [
      { participant_id: 2, status: 'confirmed' },
      { participant_id: 3, status: 'cancelled' },
      { participant_id: 4, status: 'waitlisted' },
    ],
  });
  assert.deepEqual(plan.add, [1]);
  assert.deepEqual(plan.skipped.map(item => [item.participant_id, item.status]), [[2, 'confirmed'], [3, 'cancelled'], [4, 'waitlisted']]);
});

test('only the ticked people are added', () => {
  const plan = planRegistrationCopy({ sourceConfirmedIds: [1, 2, 3], requestedIds: [3, '1', 1, 'x', -4], targetRegistrations: [] });
  assert.deepEqual(plan.add, [3, 1]);
  assert.deepEqual(plan.invalid, []);
});

test('people who are not confirmed on the source are reported, not added', () => {
  const plan = planRegistrationCopy({ sourceConfirmedIds: [1, 2], requestedIds: [1, 9], targetRegistrations: [] });
  assert.deepEqual(plan.add, [1]);
  assert.deepEqual(plan.invalid, [9]);
});

test('capacity counts confirmed and pending places on the target', () => {
  assert.deepEqual(CAPACITY_STATUSES, ['confirmed', 'pending']);
  const plan = planRegistrationCopy({
    sourceConfirmedIds: [1, 2, 3],
    targetRegistrations: [
      { participant_id: 10, status: 'confirmed' },
      { participant_id: 11, status: 'pending' },
      { participant_id: 12, status: 'waitlisted' },
      { participant_id: 13, status: 'cancelled' },
    ],
    capacity: 4,
  });
  assert.equal(plan.free, 2);
  assert.equal(plan.overBy, 1);
});

test('a full target reports how many people are over, and unlimited capacity never is', () => {
  const full = planRegistrationCopy({ sourceConfirmedIds: [1, 2], targetRegistrations: [{ participant_id: 5, status: 'confirmed' }], capacity: 1 });
  assert.equal(full.free, 0);
  assert.equal(full.overBy, 2);
  const open = planRegistrationCopy({ sourceConfirmedIds: [1, 2], targetRegistrations: [{ participant_id: 5, status: 'confirmed' }], capacity: null });
  assert.equal(open.free, null);
  assert.equal(open.overBy, 0);
});

test('the copy action is scoped to the workspace, locks the target and keeps existing registrations', async () => {
  const ops = await source('netlify/functions/activity-operations.ts');
  const start = ops.indexOf("action === 'copy_registrations'");
  assert.ok(start > 0);
  const block = ops.slice(start, ops.indexOf("return json({ error: 'Unsupported activity operation.' }", start));
  assert.ok(ops.indexOf("if (!canMutate) return json({ error: 'Read-only role.' }, 403);") < start);
  assert.ok(ops.indexOf('isPreviewDeployment(request)') < start);
  assert.match(block, /sourceActivityId === activityId/);
  assert.match(block, /from activities where id=\$1 and organization_id=\$2 for update/);
  assert.match(block, /select id, title from activities where id=\$1 and organization_id=\$2/);
  assert.match(block, /r\.organization_id=\$1 and r\.activity_id=\$2 and r\.status='confirmed'/);
  assert.match(block, /'confirmed', now\(\)/);
  assert.match(block, /on conflict \(activity_id, participant_id\) do nothing/);
  assert.match(block, /planRegistrationCopy\(/);
  assert.match(block, /registrations\.copied/);
  assert.ok(block.indexOf('plan.overBy > 0') < block.indexOf('insert into registrations'), 'capacity is checked before anyone is added');
});

test('the Participants tab offers Add from another activity', async () => {
  const panel = await source('src/components/ActivityOperationsPanel.jsx');
  assert.match(panel, /Add from another activity/);
  assert.match(panel, /action: 'copy_registrations', sourceActivityId, participantIds/);
  assert.match(panel, /mergeRegistrations\(result\.registrations\)/);
  const dialog = await source('src/components/CopyParticipantsDialog.jsx');
  assert.match(dialog, /reg\.status === 'confirmed'/);
  assert.match(dialog, /disabled=\{Boolean\(status\) \|\| saving\}/);
  assert.match(dialog, /plan\.overBy > 0/);
});

test('copied people are confirmed even when the activity requires approval', async () => {
  const ops = await source('netlify/functions/activity-operations.ts');
  const start = ops.indexOf("action === 'copy_registrations'");
  const block = ops.slice(start, ops.indexOf("return json({ error: 'Unsupported activity operation.' }", start));
  assert.doesNotMatch(block, /registration_approval_required/);
  assert.doesNotMatch(block, /'pending'/);
  assert.match(block, /select \$1, \$2, chosen\.id, 'confirmed', now\(\)/);
});
