-- =====================================================================================
-- DESCARGA INCREMENTAL: columna `synced_at` (pégalo una vez en Supabase → SQL Editor → Run)
-- La pone la base de datos en cada inserción o cambio, con su propia hora. Así /api/restore
-- puede devolver solo lo que cambió desde la última descarga, sin depender del reloj del
-- teléfono ni del `updated_at` que usa la app para decidir qué versión gana.
-- Se puede correr varias veces sin problema.
-- =====================================================================================
CREATE OR REPLACE FUNCTION public.mc_touch_synced_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.synced_at := now();
  RETURN NEW;
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'finance_accounts', 'finance_ledger', 'finance_debts', 'sleep_log', 'mood_daily',
    'neurons', 'memories', 'days', 'chat_history', 'app_modules'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ NOT NULL DEFAULT now()', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (synced_at)', t || '_synced_at_idx', t);
    EXECUTE format('DROP TRIGGER IF EXISTS mc_synced_at ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER mc_synced_at BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mc_touch_synced_at()',
      t
    );
  END LOOP;
END
$$;
