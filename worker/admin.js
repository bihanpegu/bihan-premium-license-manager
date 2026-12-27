/**
 * BIHAN PREMIUM LICENSE MANAGER — Admin & Dashboard Analytics Module
 */

import { sanitizeString } from './auth.js';
import { syncExpiredLicenses } from './license.js';

/**
 * GET /api/dashboard/stats (Admin)
 */
export async function handleDashboardStats(env) {
  await syncExpiredLicenses(env.DB);

  const [
    licenseCounts,
    deletedCountRow,
    activationsCountRow,
    recentActivityRes,
    recentActivationsRes,
  ] = await Promise.all([
    env.DB.prepare(
      `SELECT
         COUNT(*) AS total_licenses,
         SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_licenses,
         SUM(CASE WHEN status = 'UNUSED' THEN 1 ELSE 0 END) AS unused_licenses,
         SUM(CASE WHEN status = 'EXPIRED' THEN 1 ELSE 0 END) AS expired_licenses,
         SUM(CASE WHEN status = 'REVOKED' THEN 1 ELSE 0 END) AS revoked_licenses
       FROM licenses`
    ).first(),
    env.DB.prepare('SELECT COUNT(*) AS deleted_licenses FROM deleted_licenses').first(),
    env.DB.prepare('SELECT COUNT(*) AS total_device_activations FROM device_activations').first(),
    env.DB.prepare(
      `SELECT id, admin_username, action, target_type, target_id, details, ip_address, created_at
       FROM audit_logs
       ORDER BY created_at DESC, id DESC
       LIMIT 15`
    ).all(),
    env.DB.prepare(
      `SELECT id, license_key, device_id, event_type, ip_address, details, created_at
       FROM activation_history
       ORDER BY created_at DESC, id DESC
       LIMIT 10`
    ).all(),
  ]);

  return {
    status: 200,
    body: {
      success: true,
      stats: {
        total_licenses: licenseCounts?.total_licenses || 0,
        active_licenses: licenseCounts?.active_licenses || 0,
        unused_licenses: licenseCounts?.unused_licenses || 0,
        expired_licenses: licenseCounts?.expired_licenses || 0,
        revoked_licenses: licenseCounts?.revoked_licenses || 0,
        deleted_licenses: deletedCountRow?.deleted_licenses || 0,
        total_device_activations: activationsCountRow?.total_device_activations || 0,
      },
      recent_activity: recentActivityRes.results || [],
      recent_activations: recentActivationsRes.results || [],
    },
  };
}

/**
 * GET /api/admin/deleted-licenses (Admin)
 */
export async function handleListDeletedLicenses(env, url) {
  const search = sanitizeString(url.searchParams.get('search') || '', 120);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 500);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);

  let whereClause = '';
  const bindings = [];
  if (search) {
    const like = `%${search}%`;
    whereClause =
      'WHERE license_key LIKE ? OR customer_name LIKE ? OR product_name LIKE ? OR deleted_by_username LIKE ? OR deletion_reason LIKE ?';
    bindings.push(like, like, like, like, like);
  }

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM deleted_licenses ${whereClause}`)
    .bind(...bindings)
    .first();

  const rows = await env.DB.prepare(
    `SELECT id, original_license_id, license_key, product_name, customer_name, description,
            max_devices, activations_at_deletion, previous_status, original_created_at,
            original_expires_at, deleted_by_username, deletion_reason, deleted_at
     FROM deleted_licenses
     ${whereClause}
     ORDER BY deleted_at DESC, id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, limit, offset)
    .all();

  return {
    status: 200,
    body: {
      success: true,
      total: totalRow?.total || 0,
      deleted_licenses: rows.results || [],
    },
  };
}

/**
 * GET /api/admin/audit-logs (Admin)
 */
export async function handleListAuditLogs(env, url) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);

  const rows = await env.DB.prepare(
    `SELECT id, admin_username, action, target_type, target_id, details, ip_address, created_at
     FROM audit_logs
     ORDER BY created_at DESC, id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(limit, offset)
    .all();

  return {
    status: 200,
    body: {
      success: true,
      audit_logs: rows.results || [],
    },
  };
}
