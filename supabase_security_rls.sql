-- =========================================================================
-- STO TELKOM AKSES PAYAKUMBUH — SECURITY RLS, RPC AUTH & SCHEMA MIGRATION
-- Jalankan seluruh skrip ini di Supabase SQL Editor (Project Dashboard -> SQL Editor)
-- Aman dijalankan berulang kali (Idempotent).
-- =========================================================================

-- 0. Aktifkan ekstensi pgcrypto untuk verifikasi Bcrypt/SHA256 & token acak kriptografis
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =========================================================================
-- 1. PENYELARASAN KOLOM SCHEMA (BASTP, TIMESTAMP REAL, ODP, BATCH PERMOHONAN)
-- =========================================================================

-- 1a. Tabel users
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS status_verifikasi VARCHAR(40) DEFAULT 'Verified';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS telegram_chat_id VARCHAR(64);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS username_telegram VARCHAR(100);

-- 1b. Tabel tugas (Timestamp akurat, BASTP & rekonsiliasi kelebihan material)
ALTER TABLE public.tugas ALTER COLUMN teknisi_id DROP NOT NULL;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS odp_id BIGINT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS telegram_message_id VARCHAR(64);
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS broadcast_status VARCHAR(30) DEFAULT 'sent';
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS foto_sn TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS foto_opm TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS foto_rumah TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS foto_sisa TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS sn_ont VARCHAR(100);
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS redaman_dbm DECIMAL(6, 2);
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS port_odp VARCHAR(20);
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS catatan_selesai TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS waktu_selesai TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS reconciliation JSONB;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS kelebihan_material JSONB;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS ttd_teknisi TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS ttd_pelanggan TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS ttd_pimpinan TEXT;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS bastp_approved BOOLEAN DEFAULT FALSE;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS bastp_approved_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.tugas ADD COLUMN IF NOT EXISTS bastp_approved_by VARCHAR(150);

-- 1c. Tabel permohonan (Dukung batch multi-pelanggan & alokasi SN ONT)
ALTER TABLE public.permohonan ADD COLUMN IF NOT EXISTS tugas_ids BIGINT[];
ALTER TABLE public.permohonan ADD COLUMN IF NOT EXISTS catatan_teknisi TEXT;
ALTER TABLE public.permohonan ADD COLUMN IF NOT EXISTS catatan_pimpinan TEXT;
ALTER TABLE public.permohonan ADD COLUMN IF NOT EXISTS sn_allocations JSONB;

-- 1d. Tabel odp (Sinkronkan alamat & nama_lokasi + metadata redaman/keterangan)
ALTER TABLE public.odp ADD COLUMN IF NOT EXISTS alamat TEXT;
ALTER TABLE public.odp ADD COLUMN IF NOT EXISTS nama_lokasi TEXT;
ALTER TABLE public.odp ADD COLUMN IF NOT EXISTS redaman_dbm DECIMAL(5, 2) DEFAULT -18.50;
ALTER TABLE public.odp ADD COLUMN IF NOT EXISTS keterangan TEXT;
ALTER TABLE public.odp ALTER COLUMN alamat DROP NOT NULL;
ALTER TABLE public.odp ALTER COLUMN nama_lokasi DROP NOT NULL;
UPDATE public.odp SET alamat = COALESCE(alamat, nama_lokasi, 'Koto Nan IV Payakumbuh') WHERE alamat IS NULL;
UPDATE public.odp SET nama_lokasi = COALESCE(nama_lokasi, alamat, 'Koto Nan IV Payakumbuh') WHERE nama_lokasi IS NULL;

-- 1e. Tabel auth_tokens (Token magic link Telegram & sesi login terverifikasi)
CREATE TABLE IF NOT EXISTS public.auth_tokens (
    id BIGSERIAL PRIMARY KEY,
    token VARCHAR(128) UNIQUE NOT NULL,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    tugas_id BIGINT,
    is_used BOOLEAN NOT NULL DEFAULT FALSE,
    expired_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
ALTER TABLE public.auth_tokens ADD COLUMN IF NOT EXISTS is_used BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.auth_tokens ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

-- 1f. Tabel ont_serials (Audit Nomor Seri ONT Realtime Gudang -> Teknisi -> Pelanggan)
CREATE TABLE IF NOT EXISTS public.ont_serials (
    id BIGSERIAL PRIMARY KEY,
    sn VARCHAR(100) UNIQUE NOT NULL,
    barang_id BIGINT REFERENCES public.barang(id) ON DELETE SET NULL,
    model VARCHAR(150) NOT NULL,
    status VARCHAR(40) NOT NULL DEFAULT 'Di Gudang',
    lokasi TEXT,
    tugas_id BIGINT REFERENCES public.tugas(id) ON DELETE SET NULL,
    pelanggan VARCHAR(150),
    bastp_no VARCHAR(100),
    teknisi VARCHAR(150),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 1g. Tabel pelanggan (Direktori Pelanggan & Aset Terpasang Sinkron 2 Arah dengan Tabel Tugas)
CREATE TABLE IF NOT EXISTS public.pelanggan (
    id BIGSERIAL PRIMARY KEY,
    id_pelanggan VARCHAR(40) UNIQUE NOT NULL,
    tugas_id BIGINT UNIQUE REFERENCES public.tugas(id) ON DELETE CASCADE,
    nama VARCHAR(150) NOT NULL,
    no_telp VARCHAR(50),
    alamat TEXT NOT NULL,
    patokan TEXT,
    latitude DECIMAL(10, 8),
    longitude DECIMAL(11, 8),
    odp_id VARCHAR(50),
    port_odp VARCHAR(20),
    sn_ont VARCHAR(100),
    model_ont VARCHAR(150),
    tanggal_pasang TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    status_langganan VARCHAR(100) DEFAULT 'Aktif Terpasang',
    foto_rumah TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
ALTER TABLE public.pelanggan ADD COLUMN IF NOT EXISTS tugas_id BIGINT REFERENCES public.tugas(id) ON DELETE CASCADE;
ALTER TABLE public.pelanggan ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE public.pelanggan ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
CREATE UNIQUE INDEX IF NOT EXISTS uq_pelanggan_tugas_id ON public.pelanggan (tugas_id) WHERE tugas_id IS NOT NULL;

-- Backfill otomatis: sinkronkan seluruh tiket riil yang sudah ada di tabel tugas ke tabel pelanggan
INSERT INTO public.pelanggan (
    id_pelanggan,
    tugas_id,
    nama,
    no_telp,
    alamat,
    latitude,
    longitude,
    odp_id,
    port_odp,
    sn_ont,
    tanggal_pasang,
    status_langganan,
    foto_rumah,
    updated_at
)
SELECT
    'PLG-PYK-' || LPAD(t.id::TEXT, 4, '0'),
    t.id,
    COALESCE(NULLIF(TRIM(SPLIT_PART(t.lokasi, '-', 1)), ''), 'Pelanggan Tiket #' || t.id::TEXT),
    '-',
    COALESCE(NULLIF(TRIM(t.lokasi), ''), 'Payakumbuh'),
    o.latitude,
    o.longitude,
    COALESCE(o.kode_odp, CASE WHEN t.odp_id IS NOT NULL THEN 'ODP #' || t.odp_id::TEXT ELSE NULL END),
    t.port_odp,
    t.sn_ont,
    COALESCE(t.waktu_selesai, t.created_at, NOW()),
    CASE WHEN LOWER(TRIM(COALESCE(t.status, ''))) IN ('done', 'selesai', 'closed') THEN 'Aktif Terpasang' ELSE 'Dalam Proses' END,
    COALESCE(t.foto_rumah, t.foto_bukti),
    NOW()
FROM public.tugas t
LEFT JOIN public.odp o ON o.id = t.odp_id
WHERE NOT EXISTS (
    SELECT 1 FROM public.pelanggan p WHERE p.tugas_id = t.id OR p.id_pelanggan = 'PLG-PYK-' || LPAD(t.id::TEXT, 4, '0')
);

-- =========================================================================
-- 2. PENGAMANAN ROW LEVEL SECURITY (RLS) & PROTEKSI KOLOM SENSITIF
-- =========================================================================

-- 2a. KUNCI TOTAL TABEL auth_tokens dari public anon key (anti pencurian token via JS bundle!)
ALTER TABLE public.auth_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auth_tokens FROM anon;
REVOKE ALL ON TABLE public.auth_tokens FROM authenticated;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'auth_tokens' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.auth_tokens', pol.policyname);
  END LOOP;
END $$;

-- Hanya service_role (backend server) dan fungsi SECURITY DEFINER yang boleh mengakses auth_tokens
CREATE POLICY "auth_tokens_deny_public"
  ON public.auth_tokens
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

-- 2b. KUNCI KOLOM users.password dari pembacaan langsung oleh anon/authenticated!
REVOKE SELECT (password) ON TABLE public.users FROM anon;
REVOKE SELECT (password) ON TABLE public.users FROM authenticated;
GRANT SELECT (id, nama_lengkap, role, email, status_verifikasi, telegram_chat_id, username_telegram)
  ON TABLE public.users TO anon, authenticated;

-- Pastikan RLS aktif di tabel operasional utama
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.odp ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barang ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tugas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permohonan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detail_permohonan ENABLE ROW LEVEL SECURITY;

-- Policy users: baca profil non-password & registrasi teknisi saja (tanpa bisa baca kolom password karena REVOKE di atas)
DROP POLICY IF EXISTS "users_read_safe_profile" ON public.users;
CREATE POLICY "users_read_safe_profile"
  ON public.users
  FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "users_insert_register" ON public.users;
CREATE POLICY "users_insert_register"
  ON public.users
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (role = 'teknisi');

DROP POLICY IF EXISTS "users_update_ops" ON public.users;
-- Cegah eskalasi role ke 'pimpinan' melalui public anon key!
CREATE POLICY "users_update_ops"
  ON public.users
  FOR UPDATE
  TO anon, authenticated
  USING (role <> 'pimpinan')
  WITH CHECK (role IN ('teknisi', 'gudang'));

DROP POLICY IF EXISTS "users_delete_ops" ON public.users;
CREATE POLICY "users_delete_ops"
  ON public.users
  FOR DELETE
  TO anon, authenticated
  USING (role <> 'pimpinan');

-- Policy tabel operasional (memungkinkan sinkronisasi realtime Supabase + backend service_role)
ALTER TABLE public.ont_serials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ont_serials_all_ops" ON public.ont_serials;
CREATE POLICY "ont_serials_all_ops" ON public.ont_serials FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

ALTER TABLE public.pelanggan ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "pelanggan_all_ops" ON public.pelanggan;
CREATE POLICY "pelanggan_all_ops" ON public.pelanggan FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);
DROP POLICY IF EXISTS "odp_all_ops" ON public.odp;
CREATE POLICY "odp_all_ops" ON public.odp FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS "barang_all_ops" ON public.barang;
CREATE POLICY "barang_all_ops" ON public.barang FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS "tugas_all_ops" ON public.tugas;
CREATE POLICY "tugas_all_ops" ON public.tugas FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS "permohonan_all_ops" ON public.permohonan;
CREATE POLICY "permohonan_all_ops" ON public.permohonan FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS "detail_permohonan_all_ops" ON public.detail_permohonan;
CREATE POLICY "detail_permohonan_all_ops" ON public.detail_permohonan FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

-- =========================================================================
-- 3. FUNGSI RPC AUTENTIKASI AMAN (SECURITY DEFINER — PASSWORD & TOKEN TETAP DI SERVER)
-- =========================================================================

-- 3a. Login aman tanpa pernah mengirim kolom password ke browser
CREATE OR REPLACE FUNCTION public.login_sto_user(p_email TEXT, p_password TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user RECORD;
  v_clean_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_clean_pw TEXT := TRIM(COALESCE(p_password, ''));
  v_stored_pw TEXT;
  v_valid BOOLEAN := FALSE;
  v_status TEXT;
  v_token TEXT;
BEGIN
  IF v_clean_email = '' OR v_clean_pw = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Email dan kata sandi wajib diisi.');
  END IF;

  SELECT id, nama_lengkap, email, role, password,
         COALESCE(status_verifikasi, 'Verified') AS status_verifikasi,
         telegram_chat_id, username_telegram
  INTO v_user
  FROM public.users
  WHERE LOWER(TRIM(email)) = v_clean_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Akun dengan email tersebut belum terdaftar di sistem STO.');
  END IF;

  v_stored_pw := TRIM(COALESCE(v_user.password, ''));

  -- 1. Plain-text legacy match
  IF v_stored_pw = v_clean_pw THEN
    v_valid := TRUE;
  -- 2. Bcrypt hash match ($2a$, $2b$, $2y$)
  ELSIF v_stored_pw ~ '^\$2[aby]\$[0-9]{2}\$' THEN
    BEGIN
      IF crypt(v_clean_pw, LEFT(v_stored_pw, 60)) = LEFT(v_stored_pw, 60) THEN
        v_valid := TRUE;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_valid := FALSE;
    END;
  -- 3. MD5 / SHA-256 fallback
  ELSIF LOWER(v_stored_pw) = md5(v_clean_pw) OR LOWER(v_stored_pw) = encode(digest(v_clean_pw, 'sha256'), 'hex') THEN
    v_valid := TRUE;
  END IF;

  IF NOT v_valid THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Kata sandi yang Anda masukkan salah!');
  END IF;

  v_status := LOWER(TRIM(v_user.status_verifikasi));
  IF v_status = 'pending approval' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Akun Anda sedang menunggu persetujuan (approval) Pimpinan STO.');
  ELSIF v_status IN ('rejected', 'ditolak') THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Pengajuan akun Anda telah ditolak oleh Pimpinan STO.');
  END IF;

  -- Terbitkan token sesi kriptografis di sisi server (berlaku 12 jam)
  v_token := 'sto_rpc_' || encode(gen_random_bytes(24), 'hex');
  INSERT INTO public.auth_tokens (token, user_id, tugas_id, is_used, expired_at)
  VALUES (v_token, v_user.id, NULL, FALSE, NOW() + INTERVAL '12 hours');

  RETURN jsonb_build_object(
    'success', TRUE,
    'token', v_token,
    'user', jsonb_build_object(
      'id', v_user.id,
      'nama_lengkap', v_user.nama_lengkap,
      'email', v_user.email,
      'role', LOWER(TRIM(v_user.role)),
      'status_verifikasi', v_user.status_verifikasi,
      'telegram_chat_id', v_user.telegram_chat_id,
      'username_telegram', v_user.username_telegram
    )
  );
END;
$$;

-- 3b. Verifikasi token sesi aktif (anti pemalsuan role via DevTools sessionStorage)
CREATE OR REPLACE FUNCTION public.verify_sto_session(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
BEGIN
  IF TRIM(COALESCE(p_token, '')) = '' THEN
    RETURN jsonb_build_object('valid', FALSE, 'message', 'Token kosong');
  END IF;

  SELECT u.id, u.nama_lengkap, u.email, u.role,
         COALESCE(u.status_verifikasi, 'Verified') AS status_verifikasi,
         u.telegram_chat_id, u.username_telegram
  INTO v_rec
  FROM public.auth_tokens t
  JOIN public.users u ON u.id = t.user_id
  WHERE t.token = TRIM(p_token)
    AND t.expired_at > NOW()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', FALSE, 'message', 'Sesi tidak ditemukan atau sudah kedaluwarsa');
  END IF;

  IF LOWER(TRIM(v_rec.status_verifikasi)) IN ('pending approval', 'rejected', 'ditolak') THEN
    RETURN jsonb_build_object('valid', FALSE, 'message', 'Akun tidak aktif');
  END IF;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'user', jsonb_build_object(
      'id', v_rec.id,
      'nama_lengkap', v_rec.nama_lengkap,
      'email', v_rec.email,
      'role', LOWER(TRIM(v_rec.role)),
      'status_verifikasi', v_rec.status_verifikasi,
      'telegram_chat_id', v_rec.telegram_chat_id,
      'username_telegram', v_rec.username_telegram
    )
  );
END;
$$;

-- 3c. Verifikasi Magic Link Telegram (Sekali pakai / Anti-Replay)
CREATE OR REPLACE FUNCTION public.verify_sto_magic_token(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_tok RECORD;
  v_user RECORD;
  v_session_token TEXT;
BEGIN
  IF TRIM(COALESCE(p_token, '')) = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Token magic link wajib disertakan.');
  END IF;

  UPDATE public.auth_tokens
  SET is_used = TRUE
  WHERE token = TRIM(p_token)
    AND is_used = FALSE
    AND expired_at > NOW()
  RETURNING id, user_id, tugas_id INTO v_tok;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Token akses Telegram tidak valid, sudah pernah digunakan, atau kedaluwarsa.');
  END IF;

  SELECT id, nama_lengkap, email, role,
         COALESCE(status_verifikasi, 'Verified') AS status_verifikasi,
         telegram_chat_id, username_telegram
  INTO v_user
  FROM public.users
  WHERE id = v_tok.user_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Akun teknisi terkait token tidak ditemukan.');
  END IF;

  v_session_token := 'sto_rpc_' || encode(gen_random_bytes(24), 'hex');
  INSERT INTO public.auth_tokens (token, user_id, tugas_id, is_used, expired_at)
  VALUES (v_session_token, v_user.id, v_tok.tugas_id, FALSE, NOW() + INTERVAL '12 hours');

  RETURN jsonb_build_object(
    'success', TRUE,
    'tugas_id', v_tok.tugas_id,
    'token', v_session_token,
    'user', jsonb_build_object(
      'id', v_user.id,
      'nama_lengkap', v_user.nama_lengkap,
      'email', v_user.email,
      'role', LOWER(TRIM(v_user.role)),
      'status_verifikasi', v_user.status_verifikasi,
      'telegram_chat_id', v_user.telegram_chat_id,
      'username_telegram', v_user.username_telegram
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.login_sto_user(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_sto_session(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_sto_magic_token(TEXT) TO anon, authenticated;

-- 3d. Registrasi / Tambah Pegawai Aman (Bcrypt di sisi DB + Otorisasi Token Pimpinan untuk role pimpinan/gudang)
CREATE OR REPLACE FUNCTION public.create_sto_user(
  p_session_token TEXT,
  p_nama_lengkap TEXT,
  p_email TEXT,
  p_password TEXT,
  p_role TEXT DEFAULT 'teknisi',
  p_status_verifikasi TEXT DEFAULT 'Pending Approval',
  p_kode_otorisasi TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_nama TEXT := TRIM(COALESCE(p_nama_lengkap, ''));
  v_clean_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_clean_pw TEXT := TRIM(COALESCE(p_password, ''));
  v_req_role TEXT := LOWER(TRIM(COALESCE(p_role, 'teknisi')));
  v_caller_role TEXT := NULL;
  v_final_role TEXT := 'teknisi';
  v_final_status TEXT := 'Pending Approval';
  v_hashed_pw TEXT;
  v_inserted RECORD;
BEGIN
  IF v_clean_nama = '' OR v_clean_email = '' OR v_clean_pw = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Nama lengkap, email, dan kata sandi wajib diisi.');
  END IF;
  IF LENGTH(v_clean_pw) < 6 THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Kata sandi minimal 6 karakter.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE LOWER(TRIM(email)) = v_clean_email) THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Email ini sudah terdaftar di sistem STO.');
  END IF;

  -- Cek apakah pemanggil adalah Pimpinan dengan token sesi aktif di auth_tokens
  IF TRIM(COALESCE(p_session_token, '')) <> '' THEN
    SELECT LOWER(TRIM(u.role)) INTO v_caller_role
    FROM public.auth_tokens t
    JOIN public.users u ON u.id = t.user_id
    WHERE t.token = TRIM(p_session_token)
      AND t.expired_at > NOW()
    LIMIT 1;
  END IF;

  IF v_caller_role = 'pimpinan' THEN
    v_final_role := CASE WHEN v_req_role IN ('pimpinan', 'teknisi', 'gudang') THEN v_req_role ELSE 'teknisi' END;
    v_final_status := CASE WHEN p_status_verifikasi IN ('Verified', 'Pending Approval') THEN p_status_verifikasi ELSE 'Verified' END;
  ELSE
    -- Registrasi publik HANYA boleh membuat akun teknisi
    v_final_role := 'teknisi';
    v_final_status := CASE WHEN UPPER(TRIM(COALESCE(p_kode_otorisasi, ''))) = 'STO-PYK-2026' THEN 'Verified' ELSE 'Pending Approval' END;
  END IF;

  v_hashed_pw := crypt(v_clean_pw, gen_salt('bf', 10));

  INSERT INTO public.users (nama_lengkap, email, password, role, status_verifikasi)
  VALUES (v_clean_nama, v_clean_email, v_hashed_pw, v_final_role, v_final_status)
  RETURNING id, nama_lengkap, email, role, status_verifikasi, telegram_chat_id, username_telegram
  INTO v_inserted;

  RETURN jsonb_build_object(
    'success', TRUE,
    'user', jsonb_build_object(
      'id', v_inserted.id,
      'nama_lengkap', v_inserted.nama_lengkap,
      'email', v_inserted.email,
      'role', v_inserted.role,
      'status_verifikasi', v_inserted.status_verifikasi,
      'telegram_chat_id', v_inserted.telegram_chat_id,
      'username_telegram', v_inserted.username_telegram
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_sto_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- =========================================================================
-- 4. AKTIFKAN SUPABASE REALTIME PUBLICATION & INDEX PERFORMA QUERY CEPAT
-- =========================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['tugas', 'permohonan', 'detail_permohonan', 'barang', 'odp', 'ont_serials', 'pelanggan'] LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    WHEN undefined_object THEN
      NULL;
    END;
  END LOOP;
END $$;

-- Index performa tinggi untuk respons query Supabase < 50ms
CREATE INDEX IF NOT EXISTS idx_tugas_status ON public.tugas (status);
CREATE INDEX IF NOT EXISTS idx_tugas_teknisi_id ON public.tugas (teknisi_id);
CREATE INDEX IF NOT EXISTS idx_tugas_odp_id ON public.tugas (odp_id);
CREATE INDEX IF NOT EXISTS idx_tugas_created_at ON public.tugas (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_permohonan_status ON public.permohonan (status);
CREATE INDEX IF NOT EXISTS idx_permohonan_tugas_id ON public.permohonan (tugas_id);
CREATE INDEX IF NOT EXISTS idx_detail_permohonan_perm_id ON public.detail_permohonan (permohonan_id);
CREATE INDEX IF NOT EXISTS idx_detail_permohonan_barang_id ON public.detail_permohonan (barang_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_token ON public.auth_tokens (token);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expired_at ON public.auth_tokens (expired_at);
CREATE INDEX IF NOT EXISTS idx_odp_kode ON public.odp (kode_odp);
CREATE INDEX IF NOT EXISTS idx_ont_serials_status ON public.ont_serials (status);
CREATE INDEX IF NOT EXISTS idx_pelanggan_odp_id ON public.pelanggan (odp_id);
CREATE INDEX IF NOT EXISTS idx_pelanggan_sn_ont ON public.pelanggan (sn_ont);
CREATE INDEX IF NOT EXISTS idx_tugas_bastp_approved ON public.tugas (bastp_approved);
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));
