-- =====================================================================
-- Rode ANTES de importar o histórico (SQL Editor → New query → Run).
--
-- 1) Coluna "origem": diz de onde veio cada leitura.
--      ha           = enviada pelo HA direto ao Supabase (padrão)
--      planilha     = envio real do HA para a planilha Google (24/11 16:59 → 09/12)
--      reconstruido = reconstruída dos CSVs do HA repetindo o último valor
--                     conhecido (12/10 → 24/11 16:55). Declarar como
--                     aproximação na metodologia da dissertação.
-- 2) Apaga as leituras de teste de hoje que chegaram vazias (antes da
--    correção dos nomes dos sensores), para não sobrepor a planilha.
-- =====================================================================
alter table public.leituras
  add column if not exists origem text not null default 'ha';

alter table public.leituras drop constraint if exists leituras_origem_chk;
alter table public.leituras
  add constraint leituras_origem_chk check (origem in ('ha', 'planilha', 'reconstruido'));

delete from public.leituras
where origem = 'ha'
  and temperatura is null and umidade is null
  and medido_em < timestamptz '2026-12-09 17:05:00-03';
