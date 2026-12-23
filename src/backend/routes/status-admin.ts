import { Router } from 'express';
import type {
  AuthUser,
  ExtensionApprovalStatus,
  ExtensionBrowserId,
  PublicStatusResponse,
  ServiceHealthStatus,
} from '../../shared/types.js';
import { asyncHandler, checkOllamaStatus, type AppConfig } from '../config.js';
import type { SystemStatusStore } from '../storage/system-status-store.js';

const VALID_SERVICE_STATUS = new Set<ServiceHealthStatus>([
  'operational',
  'degraded',
  'maintenance',
]);
const VALID_EXT_STATUS = new Set<ExtensionApprovalStatus>([
  'approved',
  'pending_review',
  'in_development',
  'rejected',
]);
const VALID_BROWSERS: ExtensionBrowserId[] = ['chrome', 'edge', 'firefox'];

export function createStatusAdminRouter(
  statusStore: SystemStatusStore,
  config: AppConfig,
): Router {
  const router = Router();

  function requireOwner(
    res: { locals: Record<string, unknown>; status: (code: number) => { json: (body: unknown) => void } },
  ): boolean {
    const authUser = res.locals.authUser as AuthUser | null | undefined;
    const hasUsers = Boolean(res.locals.hasUsers);
    if (!authUser) {
      if (!hasUsers) {
        // Pre-registration local single-user mode
        return true;
      }
      res.status(401).json({
        ok: false,
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return false;
    }
    if (authUser.role !== 'owner') {
      res.status(403).json({
        ok: false,
        error: 'Admin access is restricted to the site owner.',
        code: 'FORBIDDEN',
      });
      return false;
    }
    return true;
  }

  // Public status & version endpoint: GET /api/status
  router.get(
    '/status',
    asyncHandler(async (_req, res) => {
      const [statusConfig, dbHealth, ollamaHealth] = await Promise.all([
        statusStore.getSystemStatus(),
        statusStore.checkDatabaseHealth(),
        checkOllamaStatus(config.ollamaBaseUrl, Math.min(config.ollamaTimeoutMs, 2500)).catch(
          () => ({ reachable: false }),
        ),
      ]);

      const hostOllamaStatus: ServiceHealthStatus = ollamaHealth.reachable
        ? 'operational'
        : 'degraded';

      const payload: PublicStatusResponse = {
        ok: true,
        service: 'JobsLeft',
        ...statusConfig,
        uptimeSeconds: statusStore.getUptimeSeconds(),
        checkedAt: new Date().toISOString(),
        components: {
          api: 'operational',
          database: dbHealth,
          hostOllama: hostOllamaStatus,
        },
      };

      res.json(payload);
    }),
  );

  // Owner-only Admin overview & stats: GET /api/admin/overview?range=24h|7d|30d|all
  router.get(
    '/admin/overview',
    asyncHandler(async (req, res) => {
      if (!requireOwner(res)) return;
      const rawRange = typeof req.query.range === 'string' ? req.query.range : '7d';
      const range =
        rawRange === '24h' || rawRange === '7d' || rawRange === '30d' || rawRange === 'all'
          ? rawRange
          : '7d';
      const [stats, systemStatus] = await Promise.all([
        statusStore.getAdminOverviewStats(range),
        statusStore.getSystemStatus(),
      ]);
      res.json({
        ok: true,
        stats,
        systemStatus,
      });
    }),
  );

  // Owner-only Admin status & extension version updater: PUT /api/admin/status
  router.put(
    '/admin/status',
    asyncHandler(async (req, res) => {
      if (!requireOwner(res)) return;
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (body.status !== undefined && !VALID_SERVICE_STATUS.has(body.status as ServiceHealthStatus)) {
        res.status(400).json({
          ok: false,
          error: 'status must be operational, degraded, or maintenance',
          code: 'VALIDATION_ERROR',
        });
        return;
      }

      const patch: Parameters<SystemStatusStore['updateSystemStatus']>[0] = {};
      if (body.status !== undefined) {
        patch.status = body.status as ServiceHealthStatus;
      }
      if (typeof body.statusMessage === 'string') {
        patch.statusMessage = body.statusMessage.trim().slice(0, 300);
      }
      if (typeof body.appVersion === 'string' && body.appVersion.trim()) {
        patch.appVersion = body.appVersion.trim().slice(0, 40);
      }

      if (body.extensions && typeof body.extensions === 'object') {
        const rawExts = body.extensions as Record<string, Record<string, unknown>>;
        const extPatch: NonNullable<typeof patch.extensions> = {};
        for (const browser of VALID_BROWSERS) {
          const item = rawExts[browser];
          if (!item || typeof item !== 'object') continue;
          if (
            item.approvalStatus !== undefined &&
            !VALID_EXT_STATUS.has(item.approvalStatus as ExtensionApprovalStatus)
          ) {
            res.status(400).json({
              ok: false,
              error: `Invalid approvalStatus for ${browser}`,
              code: 'VALIDATION_ERROR',
            });
            return;
          }
          extPatch[browser] = {
            ...(item.approvalStatus !== undefined
              ? { approvalStatus: item.approvalStatus as ExtensionApprovalStatus }
              : {}),
            ...(typeof item.submittedVersion === 'string'
              ? { submittedVersion: item.submittedVersion.trim().slice(0, 40) }
              : {}),
            ...(typeof item.approvedVersion === 'string'
              ? { approvedVersion: item.approvedVersion.trim().slice(0, 40) }
              : {}),
            ...(typeof item.storeUrl === 'string'
              ? { storeUrl: item.storeUrl.trim().slice(0, 500) }
              : {}),
            ...(typeof item.notes === 'string'
              ? { notes: item.notes.trim().slice(0, 300) }
              : {}),
          };
        }
        patch.extensions = extPatch;
      }

      if (body.announcement && typeof body.announcement === 'object') {
        const ann = body.announcement as Record<string, unknown>;
        patch.announcement = {
          ...(typeof ann.enabled === 'boolean' ? { enabled: ann.enabled } : {}),
          ...(ann.severity === 'info' || ann.severity === 'success' || ann.severity === 'warning'
            ? { severity: ann.severity }
            : {}),
          ...(ann.displayMode === 'once' || ann.displayMode === 'always'
            ? { displayMode: ann.displayMode }
            : {}),
          ...(typeof ann.title === 'string' ? { title: ann.title.trim().slice(0, 140) } : {}),
          ...(typeof ann.message === 'string' ? { message: ann.message.trim().slice(0, 600) } : {}),
          ...(typeof ann.ctaLabel === 'string'
            ? { ctaLabel: ann.ctaLabel.trim().slice(0, 60) }
            : {}),
          ...(ann.ctaTab === '' ||
          ann.ctaTab === 'settings' ||
          ann.ctaTab === 'profile' ||
          ann.ctaTab === 'resume' ||
          ann.ctaTab === 'jobs' ||
          ann.ctaTab === 'status'
            ? { ctaTab: ann.ctaTab }
            : {}),
        };
      }

      const systemStatus = await statusStore.updateSystemStatus(patch);
      res.json({ ok: true, systemStatus });
    }),
  );

  return router;
}
