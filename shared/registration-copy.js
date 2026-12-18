// Planning for "Add from another activity": copying confirmed participants
// from one activity onto another. Shared by the server action and the dialog
// so the preview the user sees and the rule the server applies are the same.

// Statuses that take up a place on the target. This matches the public
// registration form and the capacity figure shown on the Participants tab.
export const CAPACITY_STATUSES = ['confirmed', 'pending'];

export const MAX_COPY_PARTICIPANTS = 2000;

function ids(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(Number).filter(value => Number.isSafeInteger(value) && value > 0))];
}

/**
 * Decide who would be added to the target activity.
 *
 * @param {object} input
 * @param {number[]} input.sourceConfirmedIds participant ids confirmed on the source activity
 * @param {number[]} [input.requestedIds] ids the user ticked; defaults to every source id
 * @param {Array<{participant_id:number,status:string}>} input.targetRegistrations every registration on the target, any status
 * @param {number|null} [input.capacity] target registration_capacity; empty means unlimited
 * @returns {{ add:number[], skipped:{participant_id:number,status:string}[], invalid:number[], free:number|null, overBy:number }}
 */
export function planRegistrationCopy({ sourceConfirmedIds, requestedIds, targetRegistrations = [], capacity = null }) {
  const source = ids(sourceConfirmedIds);
  const sourceSet = new Set(source);
  const requested = requestedIds == null ? source : ids(requestedIds);
  const invalid = requested.filter(id => !sourceSet.has(id));

  const existing = new Map();
  for (const reg of targetRegistrations) existing.set(Number(reg.participant_id), String(reg.status || 'confirmed'));

  const add = [];
  const skipped = [];
  for (const id of requested) {
    if (!sourceSet.has(id)) continue;
    if (existing.has(id)) skipped.push({ participant_id: id, status: existing.get(id) });
    else add.push(id);
  }

  const limit = Number(capacity || 0);
  let free = null;
  let overBy = 0;
  if (limit > 0) {
    const used = targetRegistrations.filter(reg => CAPACITY_STATUSES.includes(String(reg.status || 'confirmed'))).length;
    free = Math.max(0, limit - used);
    overBy = Math.max(0, add.length - free);
  }
  return { add, skipped, invalid, free, overBy };
}
