import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
const studentAEmail = process.env.E2E_STUDENT_A_EMAIL;
const studentAPassword = process.env.E2E_STUDENT_A_PASSWORD;
const studentBEmail = process.env.E2E_STUDENT_B_EMAIL;
const studentBPassword = process.env.E2E_STUDENT_B_PASSWORD;

const canRunLiveAuthTest = Boolean(
  url && anonKey && studentAEmail && studentAPassword && studentBEmail && studentBPassword
);

describe('RLS Authorization Test', () => {
  it.skipIf(!canRunLiveAuthTest)(
    'proves Student B cannot read Student A private clues in item_private_details',
    async () => {
      const clientA = createClient(url!, anonKey!);
      const { data: authA, error: errA } = await clientA.auth.signInWithPassword({
        email: studentAEmail!,
        password: studentAPassword!,
      });
      expect(errA).toBeNull();
      expect(authA.user).toBeTruthy();

      // Ensure Student A has a private clue row
      const { data: lostItem, error: lostErr } = await clientA
        .from('lost_items')
        .insert({
          user_id: authA.user!.id,
          title: 'RLS Test Bottle',
          description: 'Authorization test item',
          category: 'bottles',
          location: 'Library',
          lost_at: new Date().toISOString(),
          is_demo: true,
        })
        .select('id')
        .single();
      expect(lostErr).toBeNull();

      const { data: privRow, error: privErr } = await clientA
        .from('item_private_details')
        .insert({
          item_type: 'lost',
          lost_item_id: lostItem!.id,
          owner_user_id: authA.user!.id,
          clues: [{ category: 'sticker_or_mark', answer: 'TOP_SECRET_CLUE_XYZ' }],
          is_demo: true,
        })
        .select('id')
        .single();
      expect(privErr).toBeNull();

      // Sign in as Student B and attempt to read Student A's private clue row
      const clientB = createClient(url!, anonKey!);
      const { error: errB } = await clientB.auth.signInWithPassword({
        email: studentBEmail!,
        password: studentBPassword!,
      });
      expect(errB).toBeNull();

      const { data: leakedRows, error: readErr } = await clientB
        .from('item_private_details')
        .select('*')
        .eq('id', privRow!.id);

      expect(readErr).toBeNull();
      expect(leakedRows).toEqual([]);

      // Clean up test row as Student A
      await clientA.from('lost_items').delete().eq('id', lostItem!.id);
    },
    15_000
  );
});
