/* Biotério IoT — lógica do site
 *
 * Fluxo:
 *  1. Cria o cliente Supabase com a URL e a chave pública (config.js).
 *  2. Se não há sessão, mostra o login (e-mail + senha via Supabase Auth).
 *  3. Com sessão, o Supabase passa a enviar o "token de acesso" do usuário
 *     em cada consulta; o banco reconhece o papel "authenticated" e o RLS
 *     libera a leitura.
 *  4. Carrega salas, últimas leituras e a série agregada para os gráficos.
 */
(() => {
  "use strict";

  const CFG = window.BIOTERIO_CONFIG;
  const TZ = CFG.fusoHorario || "America/Sao_Paulo";
  const PAGINA = 1000; // o Supabase devolve no máximo 1000 linhas por consulta
  const CORES = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#ff7f0e", "#8c564b", "#17becf"];

  const db = supabase.createClient(CFG.supabaseUrl, CFG.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });

  const $ = (id) => document.getElementById(id);
  const estado = {
    salas: [],          // linhas da tabela salas
    visiveis: new Set(),
    inicio: null, fim: null, relativoHoras: 24,
    intervalo: 5,
    graficos: {},
    timers: [],
  };

  // ---------- formatação de datas/números (sempre no fuso de Brasília) ----------
  const fmtHora = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const fmtDataHora = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const fmtCsvData = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
  const fmtCsvHora = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const num = (v, casas = 1) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas }));
  const minutosDesde = (d) => Math.round((Date.now() - new Date(d).getTime()) / 60000);
  const corDaSala = (id) => CORES[Math.max(0, estado.salas.findIndex((s) => s.id === id)) % CORES.length];

  // ======================= LOGIN =======================
  async function iniciar() {
    if (CFG.supabaseUrl.includes("SEU-PROJETO")) {
      document.body.insertAdjacentHTML("afterbegin",
        '<p class="status offline" style="margin:12px">Configure a URL e a chave do Supabase em config.js.</p>');
      return;
    }
    const { data } = await db.auth.getSession();
    mostrar(data.session);
    db.auth.onAuthStateChange((_evento, sessao) => mostrar(sessao));
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  let painelAtivo = false;
  function mostrar(sessao) {
    const logado = !!sessao;
    $("tela-login").hidden = logado;
    $("tela-painel").hidden = !logado;
    $("btn-sair").hidden = !logado;
    if (logado && !painelAtivo) { painelAtivo = true; abrirPainel(); }
    if (!logado) { painelAtivo = false; estado.timers.forEach(clearInterval); estado.timers = []; }
  }

  $("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const botao = e.submitter; botao.disabled = true;
    $("erro-login").textContent = "";
    const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("senha").value });
    botao.disabled = false;
    if (error) $("erro-login").textContent = error.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : error.message;
  });

  $("btn-sair").addEventListener("click", () => db.auth.signOut());

  // ======================= PAINEL =======================
  async function abrirPainel() {
    const { data, error } = await db.from("salas").select("*").order("ordem");
    if (error) return falha(error);
    estado.salas = data;
    estado.visiveis = new Set(data.map((s) => s.id));
    montarFiltroSalas();
    criarGraficos();
    definirPeriodoRelativo(24);
    await atualizarAgora();
    // cartões/status a cada 1 min; gráficos a cada 5 min (se o período for "últimas N horas")
    estado.timers.push(setInterval(atualizarAgora, 60 * 1000));
    estado.timers.push(setInterval(() => estado.relativoHoras && definirPeriodoRelativo(estado.relativoHoras), 5 * 60 * 1000));
  }

  function falha(error) {
    console.error(error);
    const s = $("status");
    s.className = "status offline";
    s.textContent = "Erro ao consultar o banco: " + (error.message || error);
  }

  // ---------- cartões + aviso de HA offline ----------
  async function atualizarAgora() {
    const { data, error } = await db.from("ultimas_leituras").select("*");
    if (error) return falha(error);
    const porSala = Object.fromEntries(data.map((l) => [l.sala, l]));

    // Status geral: hora da leitura mais recente recebida de qualquer sala
    const s = $("status");
    const maisRecente = data.reduce((m, l) => (!m || l.recebido_em > m ? l.recebido_em : m), null);
    if (!maisRecente) {
      s.className = "status offline"; s.textContent = "Ainda não há leituras no banco.";
    } else {
      const min = minutosDesde(maisRecente);
      if (min > CFG.minutosParaAlerta) {
        s.className = "status offline";
        s.textContent = `⚠ HA sem enviar dados desde ${fmtDataHora.format(new Date(maisRecente))} (há ${formatarDuracao(min)}). Os valores abaixo NÃO são atuais.`;
      } else {
        s.className = "status ok";
        s.textContent = `✓ Dados em dia — última leitura às ${fmtHora.format(new Date(maisRecente))}`;
      }
    }

    $("cartoes").innerHTML = estado.salas.map((sala) => {
      const l = porSala[sala.id];
      const classeT = classe(l?.temperatura, sala.temp_min, sala.temp_max);
      const classeU = classe(l?.umidade, sala.umid_min, sala.umid_max);
      const chips = [];
      if (sala.tem_aquecedor) chips.push(chip("Aquecedor", l?.aquecedor));
      if (sala.tem_umidificador) chips.push(chip("Umidificador", l?.umidificador));
      return `<article class="sala" style="--cor:${corDaSala(sala.id)}">
        <h3>${escapar(sala.nome)}</h3>
        <div class="valores">
          <span class="v ${classeT}" title="Faixa ${num(sala.temp_min)}–${num(sala.temp_max)} °C">${num(l?.temperatura)}<small> °C</small></span>
          <span class="v ${classeU}" title="Faixa ${num(sala.umid_min, 0)}–${num(sala.umid_max, 0)} %">${num(l?.umidade, 0)}<small> %</small></span>
        </div>
        ${chips.length ? `<div class="chips">${chips.join("")}</div>` : ""}
        <div class="hora">${l ? "leitura de " + fmtDataHora.format(new Date(l.medido_em)) : "sem leituras"}</div>
      </article>`;
    }).join("");
  }

  const classe = (v, min, max) => (v === null || v === undefined ? "sem" : v < min || v > max ? "fora" : "dentro");
  const chip = (nome, v) => `<span class="chip ${v ? "on" : ""}">${nome}: ${v === true ? "ligado" : v === false ? "desligado" : "—"}</span>`;
  const escapar = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function formatarDuracao(min) {
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    if (h < 48) return `${h} h ${min % 60} min`;
    return `${Math.floor(h / 24)} dias`;
  }

  // ---------- período ----------
  document.querySelectorAll(".botoes-periodo button").forEach((b) =>
    b.addEventListener("click", () => definirPeriodoRelativo(Number(b.dataset.horas))));

  $("btn-aplicar").addEventListener("click", () => {
    const i = $("inicio").value, f = $("fim").value;
    if (!i || !f || new Date(i) >= new Date(f)) return alertaPeriodo("Escolha um início anterior ao fim.");
    estado.relativoHoras = null;
    marcarBotao(null);
    carregarSerie(new Date(i), new Date(f));
  });
  const alertaPeriodo = (msg) => ($("info-agregacao").textContent = msg);

  function definirPeriodoRelativo(horas) {
    estado.relativoHoras = horas;
    marcarBotao(horas);
    const fim = new Date();
    const inicio = new Date(fim.getTime() - horas * 3600 * 1000);
    $("inicio").value = paraInputLocal(inicio);
    $("fim").value = paraInputLocal(fim);
    carregarSerie(inicio, fim);
  }
  function marcarBotao(horas) {
    document.querySelectorAll(".botoes-periodo button").forEach((b) => b.classList.toggle("ativo", Number(b.dataset.horas) === horas));
  }
  function paraInputLocal(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // Escolhe o tamanho do "balde" de agregação para ter ~300 pontos por sala.
  function escolherIntervalo(inicio, fim) {
    const minutos = (fim - inicio) / 60000;
    const opcoes = [5, 10, 15, 30, 60, 120, 240, 360, 720, 1440];
    return opcoes.find((o) => minutos / o <= 350) || 1440;
  }

  // Busca todas as páginas (o Supabase limita a 1000 linhas por resposta).
  async function buscarTudo(criarConsulta) {
    let todas = [];
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await criarConsulta().range(de, de + PAGINA - 1);
      if (error) throw error;
      todas = todas.concat(data);
      if (data.length < PAGINA) return todas;
    }
  }

  // ---------- gráficos ----------
  async function carregarSerie(inicio, fim) {
    estado.inicio = inicio; estado.fim = fim;
    estado.intervalo = escolherIntervalo(inicio, fim);
    $("info-agregacao").textContent = `Médias a cada ${estado.intervalo >= 60 ? estado.intervalo / 60 + " h" : estado.intervalo + " min"} · carregando…`;
    let linhas;
    try {
      linhas = await buscarTudo(() => db.rpc("serie_leituras", {
        inicio: inicio.toISOString(), fim: fim.toISOString(), intervalo_min: estado.intervalo,
      }));
    } catch (e) { return falha(e); }
    $("info-agregacao").textContent = `Médias a cada ${estado.intervalo >= 60 ? estado.intervalo / 60 + " h" : estado.intervalo + " min"} · ${linhas.length} pontos`;

    const porSala = {};
    for (const l of linhas) (porSala[l.sala] ||= []).push(l);

    const lacuna = estado.intervalo * 60000 * 2.5; // sem dado por mais de 2,5 intervalos = lacuna
    const serie = (pontos, campo) => {
      const out = [];
      pontos.forEach((p, i) => {
        const t = new Date(p.momento).getTime();
        if (i > 0 && t - new Date(pontos[i - 1].momento).getTime() > lacuna) out.push({ x: t - 1, y: null });
        out.push({ x: t, y: p[campo] === null ? null : Number(p[campo]) });
      });
      return out;
    };

    const ds = (campo, filtro = () => true) => estado.salas.filter(filtro).map((s) => ({
      label: s.nome, salaId: s.id,
      data: serie(porSala[s.id] || [], campo),
      borderColor: corDaSala(s.id), backgroundColor: corDaSala(s.id),
      borderWidth: 1.6, pointRadius: raioPonto, pointHitRadius: 6, spanGaps: false, tension: 0,
      hidden: !estado.visiveis.has(s.id),
    }));

    const g = estado.graficos;
    g.temp.data.datasets = ds("temperatura");
    g.umid.data.datasets = ds("umidade");
    g.atu.data.datasets = [
      ...ds("aquecedor_pct", (s) => s.tem_aquecedor).map((d) => ({ ...d, label: "Aquecedor · " + d.label, stepped: true })),
      ...ds("umidificador_pct", (s) => s.tem_umidificador).map((d) => ({ ...d, label: "Umidificador · " + d.label, stepped: true, borderDash: [5, 3] })),
    ];
    for (const k of ["temp", "umid", "atu"]) {
      g[k].options.scales.x.min = inicio.getTime();
      g[k].options.scales.x.max = fim.getTime();
      g[k].update("none");
    }
  }

  // Ponto isolado (sem vizinho com valor) não forma linha; desenha uma bolinha
  // para ele não sumir (ex.: primeira leitura, ou leitura solta entre lacunas).
  function raioPonto(ctx) {
    const d = ctx.dataset.data, i = ctx.dataIndex;
    if (!d[i] || d[i].y === null) return 0;
    const temViz = (j) => d[j] && d[j].y !== null;
    return temViz(i - 1) || temViz(i + 1) ? 0 : 3;
  }

  function faixa(min, max, alvo) {
    const a = {
      faixa: { type: "box", yMin: min, yMax: max, backgroundColor: "rgba(25,135,84,0.10)", borderColor: "rgba(25,135,84,0.35)", borderWidth: 1 },
    };
    if (alvo !== undefined) a.alvo = { type: "line", yMin: alvo, yMax: alvo, borderColor: "rgba(25,135,84,0.8)", borderWidth: 1, borderDash: [6, 4] };
    return a;
  }

  function criarGraficos() {
    const s0 = estado.salas[0] || { temp_min: 27, temp_max: 29, temp_alvo: 28, umid_min: 70, umid_max: 80 };
    const base = (unidade, anot, extraY = {}) => ({
      type: "line",
      data: { datasets: [] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, parsing: true,
        interaction: { mode: "nearest", axis: "x", intersect: false },
        scales: {
          x: { type: "time", time: { tooltipFormat: "dd/MM HH:mm", displayFormats: { minute: "HH:mm", hour: "HH:mm", day: "dd/MM" } }, grid: { color: "#eef1f0" } },
          y: { title: { display: true, text: unidade }, grid: { color: "#eef1f0" }, ...extraY },
        },
        plugins: {
          legend: { display: false },
          annotation: { annotations: anot },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y === null ? "—" : num(c.parsed.y)} ${unidade}` } },
        },
      },
    });
    const g = estado.graficos;
    g.temp = new Chart($("g-temp"), base("°C", faixa(Number(s0.temp_min), Number(s0.temp_max), Number(s0.temp_alvo)), { suggestedMin: 24, suggestedMax: 32 }));
    g.umid = new Chart($("g-umid"), base("%", faixa(Number(s0.umid_min), Number(s0.umid_max)), { suggestedMin: 50, suggestedMax: 100 }));
    g.atu = new Chart($("g-atu"), base("% ligado", {}, { min: 0, max: 100 }));
    g.atu.options.plugins.legend = { display: true, position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } };
  }

  function montarFiltroSalas() {
    $("filtro-salas").innerHTML = estado.salas.map((s) => `
      <label><input type="checkbox" value="${s.id}" checked>
        <span class="bolinha" style="background:${corDaSala(s.id)}"></span>${escapar(s.nome)}</label>`).join("");
    $("filtro-salas").addEventListener("change", (e) => {
      const id = e.target.value;
      e.target.checked ? estado.visiveis.add(id) : estado.visiveis.delete(id);
      for (const g of Object.values(estado.graficos)) {
        g.data.datasets.forEach((d) => (d.hidden = !estado.visiveis.has(d.salaId)));
        g.update("none");
      }
    });
  }

  // ---------- CSV ----------
  // Leituras brutas (sem média) do período escolhido, só das salas marcadas.
  // Formato pensado para o Excel em português: separador ";" e vírgula decimal.
  $("btn-csv").addEventListener("click", async () => {
    const botao = $("btn-csv"); botao.disabled = true;
    $("csv-status").textContent = "Preparando…";
    try {
      const salas = [...estado.visiveis];
      const linhas = await buscarTudo(() => db.from("leituras")
        .select("medido_em,sala,temperatura,umidade,aquecedor,umidificador,origem")
        .gte("medido_em", estado.inicio.toISOString()).lt("medido_em", estado.fim.toISOString())
        .in("sala", salas).order("medido_em").order("id"));
      const nome = Object.fromEntries(estado.salas.map((s) => [s.id, s.nome]));
      const dec = (v) => (v === null ? "" : String(v).replace(".", ","));
      const bool = (v) => (v === null ? "" : v ? "ligado" : "desligado");
      const csv = ["data;hora;sala;temperatura_C;umidade_pct;aquecedor;umidificador;origem"]
        .concat(linhas.map((l) => {
          const d = new Date(l.medido_em);
          return [fmtCsvData.format(d), fmtCsvHora.format(d), nome[l.sala] || l.sala, dec(l.temperatura), dec(l.umidade), bool(l.aquecedor), bool(l.umidificador), l.origem || ""].join(";");
        })).join("\r\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }); // BOM: acentos certos no Excel
      const a = document.createElement("a");
      const iso = (d) => paraInputLocal(d).replace("T", "_").replace(":", "h");
      a.href = URL.createObjectURL(blob);
      a.download = `bioterio_${iso(estado.inicio)}_a_${iso(estado.fim)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      $("csv-status").textContent = `${linhas.length} linhas exportadas (horário de Brasília).`;
    } catch (e) {
      $("csv-status").textContent = "Erro: " + (e.message || e);
    } finally {
      botao.disabled = false;
    }
  });

  iniciar();
})();
