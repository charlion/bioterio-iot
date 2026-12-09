# Biotério IoT — monitoramento de temperatura e umidade

[![DOI](https://zenodo.org/badge/github/1490280596.svg)](https://doi.org/10.5281/zenodo.25024687)

Sistema de monitoramento das salas de criação de insetos (*Aedes aegypti*, *Aedes aegypti* com *Wolbachia* e *Rhodnius prolixus*) do Laboratório de Bioquímica de Artrópodes Hematófagos, Instituto de Bioquímica Médica Leopoldo de Meis (IBqM-LM/UFRJ).

Produto técnico do Mestrado Profissional em Ensino, Gestão e Difusão em Biociências (MP-EGeD).

## Arquitetura

```
Sensores/controladores Tuya ──► Home Assistant (VM no laboratório)
                                     │  a cada 5 min, POST HTTPS (só saída)
                                     ▼
                         Supabase (Postgres, região São Paulo)
                         · tabela leituras + salas (faixas ideais)
                         · RLS: HA só grava (via função + token),
                           usuários logados só leem
                                     │
                                     ▼
                Site estático (GitHub Pages), instalável como app (PWA)
                · login e-mail + senha (Supabase Auth)
                · valores atuais, gráficos com faixas 27–29 °C / 70–80 % UR
                · estado do aquecedor e umidificadores
                · aviso "HA sem enviar desde HH:MM"
                · download CSV (horário de Brasília)
```

Por que assim:

- **O HA não fica exposto na internet.** Ele só *envia* dados; ninguém de fora acessa o laboratório.
- **Se o HA ou a internet do prédio caírem, o site continua no ar**, mostrando os dados até a queda e um aviso vermelho com o horário do último envio. Gráfico parado nunca parece temperatura estável: lacunas aparecem como buracos, sem interpolação.
- **Segurança no banco, não no site.** A chave que vai no site é pública por definição; quem decide o que cada um pode fazer é o Row Level Security (RLS) do Postgres.

## Estrutura do repositório

| Pasta | Conteúdo |
|---|---|
| `supabase/01_estrutura.sql` | Tabelas, função de gravação, regras de acesso (RLS) e consultas do site |
| `homeassistant/` | `rest_command`, automação de envio e modelo do `secrets.yaml` |
| `site/` | O site (HTML/CSS/JS puro, sem etapa de build) |
| `docs/GUIA.md` | Passo a passo de instalação, para reproduzir o sistema |
| `.github/workflows/pages.yml` | Publicação automática no GitHub Pages |

## Bibliotecas usadas (copiadas em `site/vendor/`)

- [supabase-js](https://github.com/supabase/supabase-js) 2.120.0 — MIT
- [Chart.js](https://www.chartjs.org/) 4.6.3 — MIT
- [chartjs-adapter-date-fns](https://github.com/chartjs/chartjs-adapter-date-fns) 3.0.0 — MIT
- [chartjs-plugin-annotation](https://github.com/chartjs/chartjs-plugin-annotation) 3.1.0 — MIT

Ficam dentro do repositório (e não num CDN) para o app funcionar mesmo que um CDN externo saia do ar ou seja bloqueado pela rede da universidade.

## Como replicar em outro local

1. Siga o [docs/GUIA.md](docs/GUIA.md): criar um projeto Supabase, rodar `supabase/01_estrutura.sql` e `supabase/02_origem_e_limpeza.sql`, gerar o token do HA.
2. Ajuste a tabela `salas` (nomes, faixas ideais, quais têm aquecedor/umidificador) e a lista `salas:` em `homeassistant/automacao_supabase.yaml` com os `entity_id` do seu Home Assistant.
3. Faça um fork deste repositório, preencha `site/config.js` com a URL e a publishable key do seu projeto e ative o GitHub Pages (Source: GitHub Actions).
4. Crie os usuários em Authentication → Users e desligue o cadastro aberto.

Nenhum segredo fica no repositório: o token do HA e a senha do banco ficam só no `secrets.yaml` do HA e num gerenciador de senhas.

## Como citar

Use o botão **"Cite this repository"** do GitHub (gerado a partir de `CITATION.cff`) e indique a versão usada.

- DOI de todas as versões (sempre aponta para a mais recente): [10.5281/zenodo.25024687](https://doi.org/10.5281/zenodo.25024687)
- DOI da versão 1.0.1: [10.5281/zenodo.25024688](https://doi.org/10.5281/zenodo.25024688)

## Limitações conhecidas

- Plano gratuito do Supabase: 500 MB de banco (estimativa: ~80–100 MB/ano para 5 salas a cada 5 min), sem backup automático, e o projeto é pausado após 7 dias sem atividade (o envio do HA a cada 5 min evita isso, exceto se o HA ficar uma semana fora).
- O registro oficial continua sendo o Home Assistant; o Supabase é um espelho para visualização.
