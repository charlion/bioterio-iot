# Guia de instalação — Biotério IoT (caminho B: Supabase + site)

Este guia é o protocolo para reproduzir o sistema do zero. Cada etapa diz **o que fazer** e **por quê**.

Regra de ouro dos segredos:

| Item | É segredo? | Onde fica |
|---|---|---|
| URL do projeto (`https://xxxx.supabase.co`) | Não | `site/config.js` e `secrets.yaml` do HA |
| Publishable key (`sb_publishable_...`) | Não (é feita para ir no navegador) | `site/config.js` e `secrets.yaml` do HA |
| Secret key (`sb_secret_...`) | **Sim** | Não usamos. Nunca copie para lugar nenhum |
| Token de ingestão do HA (64 caracteres) | **Sim** | Só no `secrets.yaml` do HA |
| Senha do banco (criada com o projeto) | **Sim** | Gerenciador de senhas |
| Senhas dos usuários do site | **Sim** | Cada usuário |

---

## Etapa 1 — Criar o projeto no Supabase (~5 min)

1. Acesse **supabase.com** e entre com a sua conta (pode usar "Continue with GitHub").
2. Crie uma organização (plano **Free**) e depois **New project**:
   - **Name:** `bioterio-iot`
   - **Database password:** clique em *Generate a password* e guarde num gerenciador de senhas. Não vamos usá-la no dia a dia, mas é ela que dá acesso total ao banco.
   - **Region:** *South America (São Paulo)* — `sa-east-1`. Perto do laboratório = menos atraso; e os dados ficam no Brasil.
   - Se aparecer a opção sobre a **Data API** (expor tabelas automaticamente), deixe a Data API **ligada**. O nosso SQL já dá as permissões certas explicitamente.
3. Espere o projeto terminar de subir (1–2 min).

## Etapa 2 — Criar as tabelas e as regras de acesso (~2 min)

1. No menu lateral, abra **SQL Editor** → **New query**.
2. Cole o conteúdo **inteiro** de [`supabase/01_estrutura.sql`](../supabase/01_estrutura.sql) e clique em **Run**.
   - Se o Supabase avisar que a consulta tem operações "destrutivas" (por causa dos `revoke`/`drop policy`), pode confirmar: elas só retiram permissões padrão.
3. Confira em **Table Editor**: devem aparecer as tabelas `salas` (com 5 linhas) e `leituras` (vazia), ambas com o selo de **RLS ativo**.

**O que esse SQL faz, em resumo:** cria a tabela de salas (com as faixas ideais editáveis), a tabela de leituras, uma função `registrar_leituras` que é a única porta de entrada de dados, e as regras: sem login ninguém lê nada; com login só se lê; ninguém grava direto na tabela.

## Etapa 3 — Gerar o token do Home Assistant (~1 min)

Ainda no **SQL Editor**, numa consulta nova, rode:

```sql
select privado.novo_token('home-assistant');
```

O resultado é um texto de 64 caracteres. **Copie agora** e cole direto no `secrets.yaml` do HA (etapa 5). O banco guarda só o *hash* dele; se você perder, gere outro e desative o antigo:

```sql
update privado.tokens_ingestao set ativo = false where nome = 'home-assistant' and id = <id_antigo>;
```

Por que um token próprio, e não a "secret key" do Supabase? A secret key ignora todas as regras de segurança e permite apagar o banco inteiro. Se o HA fosse invadido, o estrago seria total. O token só consegue fazer uma coisa: inserir leituras pela função. É o princípio do **menor privilégio**.

## Etapa 4 — Anotar a URL e a publishable key

1. Abra **Project Settings → API Keys**. Copie a **Publishable key** (começa com `sb_publishable_`).
2. Abra **Project Settings → Data API** (ou o botão **Connect** no topo) e copie a **Project URL** (`https://xxxxxxxx.supabase.co`).

Esses dois valores vão no site (`site/config.js`) e no HA.

## Etapa 5 — Configurar o Home Assistant (~10 min)

Use o editor de arquivos do HA (add-on *File editor* ou *Studio Code Server*).

1. **`secrets.yaml`** — acrescente as 3 linhas de [`homeassistant/secrets_exemplo.yaml`](../homeassistant/secrets_exemplo.yaml), trocando pelos seus valores:
   - `supabase_rpc_url`: a Project URL + `/rest/v1/rpc/registrar_leituras`
   - `supabase_publishable_key`: a publishable key
   - `supabase_ingest_token`: o token da etapa 3
2. **`configuration.yaml`** — cole o bloco de [`homeassistant/configuration_trecho.yaml`](../homeassistant/configuration_trecho.yaml). Se já existir `rest_command:`, coloque só o item novo dentro dele.
3. **Ferramentas de desenvolvedor → YAML → Verificar configuração**. Se estiver OK, clique em **Ações REST** (ou reinicie o HA) para carregar o `rest_command`.
4. **Configurações → Automações → Criar automação → ⋮ → Editar em YAML**, cole [`homeassistant/automacao_supabase.yaml`](../homeassistant/automacao_supabase.yaml) e salve.
   - **Antes de salvar, confira os `entity_id` da lista `salas`.** Abra a automação do Google Sheets ("Biotério: envio para planilha Google") em YAML e copie de lá os nomes exatos dos sensores e tomadas.
5. Teste: na automação, **⋮ → Executar ações**. Depois, no Supabase, **Table Editor → leituras**: devem aparecer 5 linhas novas.
   - Se não aparecer nada: **Configurações → Sistema → Logs**, procure `bioterio.supabase`. Erro `401`/`42501` = token ou chave errados; `404` = URL errada.

## Etapa 6 — Criar os usuários do site (login por senha)

1. **Authentication → Sign In / Providers**: confirme que **Email** está habilitado e **desligue "Allow new users to sign up"**. Assim ninguém cria conta sozinho; só entra quem você cadastrar.
2. **Authentication → Users → Add user → Create new user**: informe e-mail e senha e marque **Auto Confirm User**.
3. Repita para cada pessoa da equipe.

Como o login funciona por baixo: o site envia e-mail + senha ao Supabase Auth, que confere a senha (guardada como *hash* bcrypt, nunca em texto) e devolve um **token de acesso (JWT)** válido por 1 hora, renovado automaticamente. Em cada consulta o site manda esse token; o Postgres lê o papel `authenticated` de dentro dele e o RLS libera a leitura.

## Etapa 7 — Publicar o site (GitHub Pages)

1. Em `site/config.js`, preencha `supabaseUrl` e `supabasePublishableKey`.
2. Repositório **público** no GitHub (no plano gratuito, o Pages só publica repositórios públicos). Não há segredo no repositório: veja a tabela no topo.
3. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. A cada push na `main`, o workflow `.github/workflows/pages.yml` publica a pasta `site/`. Endereço: `https://<usuario>.github.io/bioterio-iot/`.

## Etapa 8 — Instalar como app no celular

- **Android (Chrome):** abra o site → menu ⋮ → **Instalar app** / **Adicionar à tela inicial**.
- **iPhone (Safari):** botão Compartilhar → **Adicionar à Tela de Início**.

## Manutenção

- **Mudar a faixa ideal de uma sala:** Table Editor → `salas` → edite `temp_min`, `temp_alvo`, `temp_max`, `umid_min`, `umid_max`. O site usa a faixa da primeira sala para desenhar a área verde; os cartões usam a faixa de cada sala.
- **Ver espaço usado:** Project Settings → Usage (limite do plano Free: 500 MB).
- **Backup:** o plano Free não tem backup automático. Exporte periodicamente pelo próprio site (CSV) ou pelo Table Editor.

## Importar o histórico da planilha Google (feito uma vez, em 09/12/2026)

1. Rode [`supabase/02_origem_e_limpeza.sql`](../supabase/02_origem_e_limpeza.sql) no SQL Editor. Ele cria a coluna `origem` e apaga as leituras de teste vazias.
2. Baixe a planilha em CSV e converta para o formato longo, uma linha por sala, com as colunas `medido_em,sala,temperatura,umidade,aquecedor,umidificador,origem`.
3. **Table Editor → leituras → Insert → Import data from CSV** e confirme.

Valores de `origem`: `ha` (envio direto ao Supabase), `planilha` (envio real do HA para o Google Sheets, 24/11/2026 16:59 → 09/12/2026 17:00) e `reconstruido` (12/10 → 24/11/2026, reconstruído dos CSVs do HA repetindo o último valor conhecido; tratar como aproximação na análise).
