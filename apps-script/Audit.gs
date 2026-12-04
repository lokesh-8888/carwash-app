/**
 * File: apps-script/Audit.gs
 * Purpose: Append-only audit log writer for the Audit tab
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: Append-only; every write records who and when (N-7, D-1).
 */

function logAudit(actorRole, actorId, action, target, detail, deviceId) {
  var row = {
    audit_id: generateId('AUD'),
    at: nowIstString(),
    actor_role: String(actorRole || ''),
    actor_id: String(actorId || ''),
    action: String(action || ''),
    target: String(target || ''),
    detail: String(detail || ''),
    device_id: String(deviceId || '')
  };
  appendRows('Audit', [row]);
  return row.audit_id;
}

