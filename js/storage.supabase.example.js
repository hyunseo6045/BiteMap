/**
 * Phase 2 Reference Adapter: Supabase PostgreSQL persistence.
 * Replace js/storage.js with this module after provisioning your Supabase project
 * and applying supabase/schema.sql.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = window.__BITEMAP_CONFIG__?.SUPABASE_URL || "";
const SUPABASE_ANON_KEY = window.__BITEMAP_CONFIG__?.SUPABASE_ANON_KEY || "";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export function getStorageStatus() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return {
      available: false,
      warning: "Supabase credentials are not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.",
    };
  }
  return { available: true, warning: null };
}

export async function listMeals() {
  const { data, error } = await supabase
    .from("meals")
    .select("*")
    .order("eaten_at", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data;
}

export async function createMeal(meal) {
  const { data, error } = await supabase.from("meals").insert(meal).select().single();
  if (error) throw error;
  return data;
}

export async function updateMeal(id, meal) {
  const { data, error } = await supabase
    .from("meals")
    .update({ ...meal, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteMeal(id) {
  const { error } = await supabase.from("meals").delete().eq("id", id);
  if (error) throw error;
}
