import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type {
  AgentLogPayload,
  AuditLogPayload,
  CoordinatorDbClient,
  NotificationPayload,
} from './agents/recoveryCoordinator.ts';
import { getCorsHeaders } from './cors.ts';
export { isValidUuid } from './validation.ts';

export { getCorsHeaders };

export function jsonResponse(body: unknown, status = 200, req?: Request): Response {
  const extraOrigin =
    typeof Deno !== 'undefined' ? Deno.env.get('ALLOWED_ORIGIN') : undefined;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req, extraOrigin),
      'Content-Type': 'application/json',
    },
  });
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in Edge Function runtime.');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function requireAuthenticatedUser(req: Request): Promise<{
  id: string;
  email: string;
  isAdmin: boolean;
}> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED: Missing bearer token.');
  }
  const token = authHeader.slice(7).trim();
  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const authClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    throw new Error('UNAUTHORIZED: Invalid or expired session token.');
  }

  const service = createServiceClient();
  const { data: roleRow } = await service
    .from('user_roles')
    .select('role')
    .eq('user_id', data.user.id)
    .maybeSingle();

  return {
    id: data.user.id,
    email: data.user.email ?? '',
    isAdmin: roleRow?.role === 'admin',
  };
}

export function detectImageMimeType(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function makeCoordinatorDb(service: SupabaseClient): CoordinatorDbClient {
  return {
    async insertNotifications(rows: NotificationPayload[]) {
      if (rows.length === 0) return;
      const { error } = await service.from('notifications').insert(rows);
      if (error) throw new Error(`Failed to insert notifications: ${error.message}`);
    },
    async insertAuditLog(row: AuditLogPayload) {
      const { error } = await service.from('audit_logs').insert(row);
      if (error) throw new Error(`Failed to insert audit log: ${error.message}`);
    },
    async insertAgentLog(row: AgentLogPayload) {
      const { error } = await service.from('agent_logs').insert(row);
      if (error) throw new Error(`Failed to insert agent log: ${error.message}`);
    },
    async insertAgentLogs(rows: AgentLogPayload[]) {
      if (rows.length === 0) return;
      const { error } = await service.from('agent_logs').insert(rows);
      if (error) throw new Error(`Failed to insert agent logs: ${error.message}`);
    },
  };
}
