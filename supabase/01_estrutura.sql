-- =====================================================================
-- Biotério IoT — estrutura do banco no Supabase (Postgres)
-- Cole este arquivo INTEIRO no "SQL Editor" do Supabase e clique em "Run".
-- Pode rodar de novo sem medo: tudo usa "if not exists"/"or replace".
--
-- Ideia geral (o "porquê"):
--   * O Home Assistant (HA) NÃO grava direto na tabela. Ele chama uma
--     função (registrar_leituras) e prova quem é com um token próprio,
--     enviado num cabeçalho HTTP. Assim a chave que o HA usa (a
--     "publishable key") não dá poder de escrita a mais ninguém.
--   * Quem lê os dados é o site, e só depois de login (papel
--     "authenticated"). Visitante sem login (papel "anon") não lê nada.
--   * Essas regras são o RLS (Row Level Security): filtros que o próprio
--     Postgres aplica em cada consulta, não importa de onde ela venha.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1) Salas e suas faixas ideais
--    Ficam numa tabela (e não no código do site) para você mudar a faixa
--    de uma sala sem mexer em programação: basta editar a linha aqui.
-- ---------------------------------------------------------------------
create table if not exists public.salas (
  id                text primary key,          -- identificador curto, igual ao que o HA envia
  nome              text not null,             -- nome que aparece no site
  ordem             int  not null default 0,   -- ordem dos cartões no site
  temp_min          numeric(4,1) not null default 27,
  temp_alvo         numeric(4,1) not null default 28,
  temp_max          numeric(4,1) not null default 29,
  umid_min          numeric(4,1) not null default 70,
  umid_max          numeric(4,1) not null default 80,
  tem_aquecedor     boolean not null default false,
  tem_umidificador  boolean not null default false,
  observacao        text
);

insert into public.salas (id, nome, ordem, tem_aquecedor, tem_umidificador, observacao) values
  ('barberario',  'Barberário',          1, false, false, 'Colônia Barbeiros — R. prolixus'),
  ('aedes_wolb',  'Aedes + Wolbachia',   2, true,  true,  'Sala teste no HA'),
  ('infectorio',  'Infectório',          3, false, true,  null),
  ('aedes_red',   'Aedes red',           4, false, false, 'Insetário — só monitora (comparação)'),
  ('aedes_white', 'Aedes white',         5, false, false, 'Insetário — controla o ar-condicionado')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2) Leituras (formato "longo": uma linha por sala a cada envio)
--    Formato longo facilita incluir salas novas sem mudar a tabela.
-- ---------------------------------------------------------------------
create table if not exists public.leituras (
  id            bigint generated always as identity primary key,
  medido_em     timestamptz not null default now(),  -- hora da leitura no HA
  recebido_em   timestamptz not null default now(),  -- hora em que chegou ao Supabase
  sala          text not null references public.salas(id),
  temperatura   numeric(4,1),   -- °C   (vazio = sensor indisponível)
  umidade       numeric(4,1),   -- % UR (vazio = sensor indisponível)
  aquecedor     boolean,        -- true = ligado; vazio = sala sem aquecedor/indisponível
  umidificador  boolean,
  origem        text not null default 'ha'  -- ha | planilha | reconstruido (ver 02_origem_e_limpeza.sql)
);

-- Índices: deixam rápidas as consultas "última leitura de cada sala"
-- e "leituras entre data X e Y".
create index if not exists leituras_sala_medido_idx on public.leituras (sala, medido_em desc);
create index if not exists leituras_medido_idx      on public.leituras (medido_em desc);

-- ---------------------------------------------------------------------
-- 3) Tokens do Home Assistant (num schema "privado", que a API não expõe)
--    Guardamos só o HASH (SHA-256) do token, como se faz com senhas:
--    mesmo quem conseguir ler esta tabela não descobre o token.
-- ---------------------------------------------------------------------
create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.tokens_ingestao (
  id         bigint generated always as identity primary key,
  nome       text not null,
  hash       text not null unique,
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);
-- Segunda camada: RLS ligado e nenhuma política = ninguém lê pela API,
-- mesmo que o schema "privado" seja exposto por engano. A função
-- registrar_leituras (security definer, dona da tabela) não é afetada.
alter table privado.tokens_ingestao enable row level security;

-- Gera um token novo, guarda o hash e MOSTRA o token uma única vez.
-- Uso (no SQL Editor):  select privado.novo_token('home-assistant');
create or replace function privado.novo_token(p_nome text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into privado.tokens_ingestao (nome, hash)
  values (p_nome, encode(extensions.digest(v_token, 'sha256'), 'hex'));
  return v_token;
end;
$$;
revoke all on function privado.novo_token(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) Função que o Home Assistant chama para gravar
--    POST https://<projeto>.supabase.co/rest/v1/rpc/registrar_leituras
--    cabeçalho  x-ingest-token: <token>
--    corpo      {"leituras": [ {"sala":"barberario","temperatura":28.1,...}, ... ]}
--
--    "security definer" = a função roda com permissão do dono (postgres),
--    por isso consegue inserir mesmo sem existir política de INSERT.
--    Ela só faz isso depois de conferir o token.
-- ---------------------------------------------------------------------
create or replace function public.registrar_leituras(leituras jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_n     integer;
begin
  -- O PostgREST (a API do Supabase) expõe os cabeçalhos HTTP para o Postgres.
  v_token := coalesce(current_setting('request.headers', true)::json ->> 'x-ingest-token', '');

  if not exists (
    select 1 from privado.tokens_ingestao t
    where t.ativo and t.hash = encode(extensions.digest(v_token, 'sha256'), 'hex')
  ) then
    raise exception 'token de ingestão inválido' using errcode = '42501';
  end if;

  if jsonb_typeof(leituras) <> 'array' or jsonb_array_length(leituras) > 50 then
    raise exception 'esperado um array com até 50 leituras' using errcode = '22023';
  end if;

  insert into public.leituras (medido_em, sala, temperatura, umidade, aquecedor, umidificador)
  select
    coalesce(nullif(x ->> 'medido_em', '')::timestamptz, now()),
    x ->> 'sala',
    -- só aceita número; "unavailable"/"unknown" viram vazio (NULL)
    case when x ->> 'temperatura' ~ '^-?[0-9]+(\.[0-9]+)?$' then (x ->> 'temperatura')::numeric end,
    case when x ->> 'umidade'     ~ '^-?[0-9]+(\.[0-9]+)?$' then (x ->> 'umidade')::numeric end,
    case x ->> 'aquecedor'    when 'true' then true when 'on' then true when 'false' then false when 'off' then false end,
    case x ->> 'umidificador' when 'true' then true when 'on' then true when 'false' then false when 'off' then false end
  from jsonb_array_elements(leituras) as x;

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.registrar_leituras(jsonb) from public, authenticated;
grant execute on function public.registrar_leituras(jsonb) to anon;

-- ---------------------------------------------------------------------
-- 5) Segurança (RLS) — quem lê o quê
-- ---------------------------------------------------------------------
alter table public.salas    enable row level security;
alter table public.leituras enable row level security;

-- Por padrão o Supabase dá permissões amplas aos papéis da API.
-- Tiramos escrita de todo mundo: só a função acima grava.
revoke insert, update, delete, truncate on public.leituras from anon, authenticated;
revoke insert, update, delete, truncate on public.salas    from anon, authenticated;
revoke select on public.leituras, public.salas from anon;
-- Leitura explícita para quem fez login (em projetos novos o Supabase pode
-- não conceder isso sozinho; deixar escrito também documenta a intenção).
grant usage on schema public to anon, authenticated;
grant select on public.leituras, public.salas to authenticated;

drop policy if exists "logados leem leituras" on public.leituras;
create policy "logados leem leituras" on public.leituras
  for select to authenticated using (true);

drop policy if exists "logados leem salas" on public.salas;
create policy "logados leem salas" on public.salas
  for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 6) Consultas prontas para o site
-- ---------------------------------------------------------------------

-- Última leitura de cada sala (cartões do topo do site).
-- security_invoker = a view respeita o RLS de quem consulta.
create or replace view public.ultimas_leituras
with (security_invoker = true) as
  select distinct on (sala) sala, medido_em, recebido_em, temperatura, umidade, aquecedor, umidificador
  from public.leituras
  order by sala, medido_em desc;

revoke all on public.ultimas_leituras from anon;
grant select on public.ultimas_leituras to authenticated;

-- Série agregada para os gráficos: médias por intervalo (5 min, 30 min, 2 h...).
-- Agregar no banco evita mandar dezenas de milhares de pontos ao celular.
-- aquecedor_pct / umidificador_pct = % do intervalo em que estava ligado.
create or replace function public.serie_leituras(
  inicio timestamptz,
  fim timestamptz,
  intervalo_min integer default 5
)
returns table (
  sala text,
  momento timestamptz,
  temperatura numeric,
  umidade numeric,
  aquecedor_pct numeric,
  umidificador_pct numeric,
  n integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    l.sala,
    date_bin(make_interval(mins => greatest(intervalo_min, 1)), l.medido_em, timestamptz '2000-01-01 00:00:00-03') as momento,
    round(avg(l.temperatura), 2),
    round(avg(l.umidade), 2),
    round(100 * avg(l.aquecedor::int), 0),
    round(100 * avg(l.umidificador::int), 0),
    count(*)::int
  from public.leituras l
  where l.medido_em >= inicio and l.medido_em < fim
  group by 1, 2
  order by 2, 1;
$$;

revoke all on function public.serie_leituras(timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.serie_leituras(timestamptz, timestamptz, integer) to authenticated;
