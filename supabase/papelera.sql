-- =====================================================================================
-- PAPELERA: lo que se borra en Supabase se puede recuperar durante 90 días
-- (pégalo una vez en Supabase → SQL Editor → Run; se puede correr varias veces)
--
-- La app borra filas de verdad. Estos disparadores guardan antes una copia completa:
--  * cada fila borrada de las tablas de MemoryCarl, 90 días;
--  * la primera versión de cada día de los módulos (app_modules), 14 días, porque esos no se
--    borran: se reemplazan enteros.
-- Si no se puede guardar la copia, el borrado tampoco se hace.
--
-- Recuperar neuronas borradas en un rango (no pisa las que existen):
--   INSERT INTO public.neurons
--   SELECT r.* FROM (
--     SELECT DISTINCT ON (row_id) row_data FROM public.papelera
--     WHERE table_name = 'neurons' AND op = 'delete'
--       AND saved_at BETWEEN '2026-12-15' AND '2026-12-16'
--     ORDER BY row_id, saved_at DESC
--   ) p, jsonb_populate_record(NULL::public.neurons, p.row_data) r
--   ON CONFLICT (id) DO NOTHING;
-- =====================================================================================
CREATE TABLE IF NOT EXISTS public.papelera (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('delete', 'version')),
  row_data JSONB NOT NULL,
  saved_on DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Lima')::date),
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS papelera_saved_at_idx ON public.papelera (saved_at);
CREATE INDEX IF NOT EXISTS papelera_row_idx ON public.papelera (table_name, row_id, saved_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS papelera_version_dia_idx
  ON public.papelera (table_name, row_id, saved_on) WHERE op = 'version';

-- Sin acceso público: solo el servidor
ALTER TABLE public.papelera ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.papelera FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mc_a_la_papelera()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.papelera (table_name, row_id, op, row_data)
    VALUES (TG_TABLE_NAME, OLD.id::text, 'delete', to_jsonb(OLD));
    RETURN OLD;
  END IF;
  INSERT INTO public.papelera (table_name, row_id, op, row_data)
  VALUES (TG_TABLE_NAME, OLD.id::text, 'version', to_jsonb(OLD))
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;

-- Lo vencido se quita solo cuando entra algo nuevo
CREATE OR REPLACE FUNCTION public.mc_vaciar_papelera()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.papelera
  WHERE saved_at < now() - interval '90 days'
     OR (op = 'version' AND saved_at < now() - interval '14 days');
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.mc_a_la_papelera() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mc_vaciar_papelera() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS mc_vaciar ON public.papelera;
CREATE TRIGGER mc_vaciar AFTER INSERT ON public.papelera
  FOR EACH STATEMENT EXECUTE FUNCTION public.mc_vaciar_papelera();

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'finance_accounts', 'finance_ledger', 'finance_debts', 'sleep_log', 'mood_daily',
    'neurons', 'memories', 'days', 'chat_history', 'app_modules'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS mc_papelera ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER mc_papelera BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mc_a_la_papelera()', t);
  END LOOP;
END
$$;

DROP TRIGGER IF EXISTS mc_papelera_version ON public.app_modules;
CREATE TRIGGER mc_papelera_version BEFORE UPDATE ON public.app_modules
  FOR EACH ROW WHEN (OLD.payload IS DISTINCT FROM NEW.payload)
  EXECUTE FUNCTION public.mc_a_la_papelera();
