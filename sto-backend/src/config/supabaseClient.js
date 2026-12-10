require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL || 'https://placeholder.supabase.co';
// Prioritaskan SUPABASE_SERVICE_ROLE_KEY di sisi server agar RLS tabel sensitif (auth_tokens/users.password) tetap terkunci dari publik
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY ||
  'placeholder-anon-key';

if (!process.env.SUPABASE_URL || (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_KEY)) {
  console.warn('[Peringatan] SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY/SUPABASE_KEY belum diisi di .env.');
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

module.exports = supabase;