import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
const studentAEmail = process.env.E2E_STUDENT_A_EMAIL;
const studentAPassword = process.env.E2E_STUDENT_A_PASSWORD;
const studentBEmail = process.env.E2E_STUDENT_B_EMAIL;
const studentBPassword = process.env.E2E_STUDENT_B_PASSWORD;

const canRunLive = Boolean(
  url && anonKey && studentAEmail && studentAPassword && studentBEmail && studentBPassword
);

function makeStatelessClient() {
  return createClient(url!, anonKey!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

describe('Live Supabase Column Security, View Isolation & Edge Auth', () => {
  it.skipIf(!canRunLive)(
    'blocks owners from directly modifying system-managed columns (status, ai_confidence, is_demo)',
    async () => {
      const clientA = makeStatelessClient();
      const { data: authA, error: errA } = await clientA.auth.signInWithPassword({
        email: studentAEmail!,
        password: studentAPassword!,
      });
      expect(errA).toBeNull();

      const { data: created, error: insertErr } = await clientA
        .from('lost_items')
        .insert({
          user_id: authA.user!.id,
          title: 'Trigger Security Probe Item',
          description: 'Initial safe description',
          category: 'bottles',
          location: 'Library',
          lost_at: new Date().toISOString(),
          is_demo: true,
        })
        .select('id')
        .single();
      expect(insertErr).toBeNull();

      // Allowed column update succeeds
      const { error: allowedErr } = await clientA
        .from('lost_items')
        .update({ description: 'Updated safe description' })
        .eq('id', created!.id);
      expect(allowedErr).toBeNull();

      // Protected status update must fail via BEFORE UPDATE trigger
      const { error: statusErr } = await clientA
        .from('lost_items')
        .update({ status: 'returned' })
        .eq('id', created!.id);
      expect(statusErr).toBeTruthy();
      expect(statusErr!.message).toMatch(/Forbidden: system-managed columns/i);

      // Protected ai_confidence update must fail
      const { error: confErr } = await clientA
        .from('lost_items')
        .update({ ai_confidence: 0.99 })
        .eq('id', created!.id);
      expect(confErr).toBeTruthy();

      // Protected is_demo flag mutation must fail
      const { error: demoErr } = await clientA
        .from('lost_items')
        .update({ is_demo: false })
        .eq('id', created!.id);
      expect(demoErr).toBeTruthy();

      // Protected image_embedding & embedding_model mutation must fail
      const { error: embErr } = await clientA
        .from('lost_items')
        .update({ embedding_model: 'tampered-model' })
        .eq('id', created!.id);
      expect(embErr).toBeTruthy();

      await clientA.from('lost_items').delete().eq('id', created!.id);
    },
    15_000
  );

  it.skipIf(!canRunLive)(
    'prevents anon from reading user_id on lost_items/found_items while keeping public views readable',
    async () => {
      const anonClient = makeStatelessClient();

      const { error: directUserIdErr } = await anonClient
        .from('lost_items')
        .select('id, user_id')
        .limit(1);
      expect(directUserIdErr).toBeTruthy();

      const { error: directFoundUserIdErr } = await anonClient
        .from('found_items')
        .select('id, user_id')
        .limit(1);
      expect(directFoundUserIdErr).toBeTruthy();

      const { data: pubLost, error: pubLostErr } = await anonClient
        .from('public_lost_items')
        .select('id, title, is_own, campus_id')
        .limit(3);
      expect(pubLostErr).toBeNull();
      expect(Array.isArray(pubLost)).toBe(true);
      if (pubLost && pubLost.length > 0) {
        expect(pubLost[0].is_own).toBe(false);
        expect((pubLost[0] as Record<string, unknown>).user_id).toBeUndefined();
        expect((pubLost[0] as Record<string, unknown>).image_embedding).toBeUndefined();
      }
    }
  );

  it.skipIf(!canRunLive)(
    'blocks anon and authenticated students from directly executing find_candidate_counterparts RPC',
    async () => {
      const anonClient = makeStatelessClient();
      const { error: anonRpcErr } = await anonClient.rpc('find_candidate_counterparts', {
        p_report_type: 'lost',
        p_is_demo: true,
        p_exclude_user_id: '00000000-0000-0000-0000-000000000000',
      });
      expect(anonRpcErr).toBeTruthy();

      const clientB = makeStatelessClient();
      await clientB.auth.signInWithPassword({
        email: studentBEmail!,
        password: studentBPassword!,
      });
      const { error: authRpcErr } = await clientB.rpc('find_candidate_counterparts', {
        p_report_type: 'lost',
        p_is_demo: true,
        p_exclude_user_id: '00000000-0000-0000-0000-000000000000',
      });
      expect(authRpcErr).toBeTruthy();
    }
  );

  it.skipIf(!canRunLive)(
    'prevents Student B from self-elevating roles or calling get_claim_contact_details on unapproved/unrelated claims',
    async () => {
      const clientB = makeStatelessClient();
      const { data: authB, error: errB } = await clientB.auth.signInWithPassword({
        email: studentBEmail!,
        password: studentBPassword!,
      });
      expect(errB).toBeNull();

      const { error: roleInsertErr } = await clientB.from('user_roles').insert({
        user_id: authB.user!.id,
        role: 'admin',
      });
      expect(roleInsertErr).toBeTruthy();

      const { data: contacts, error: contactErr } = await clientB.rpc(
        'get_claim_contact_details',
        {
          p_claim_id: '00000000-0000-0000-0000-000000000000',
        }
      );
      expect(contactErr).toBeTruthy();
      expect(contacts).toBeNull();
    }
  );

  it.skipIf(!url)(
    'rejects unauthenticated requests to process-report and manage-claim with 401',
    async () => {
      const [r1, r2] = await Promise.all([
        fetch(`${url}/functions/v1/process-report`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reportType: 'lost', itemId: 'none' }),
        }),
        fetch(`${url}/functions/v1/manage-claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'start_claim', matchId: 'none' }),
        }),
      ]);

      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
    }
  );
});
