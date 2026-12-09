// Configuração pública do site.
// Estes dois valores NÃO são segredos: qualquer site Supabase precisa
// deles no navegador. A proteção dos dados vem do login + RLS no banco.
// (A "secret key" e o token do HA NUNCA entram aqui.)
window.BIOTERIO_CONFIG = {
  supabaseUrl: "https://ornfwfexymuugybwogqv.supabase.co",
  supabasePublishableKey: "sb_publishable_zSW8a8kqiEv3N_h0dtAPtQ_cyGgskrF",
  // Minutos sem dados novos até o site avisar "HA sem enviar".
  // O HA envia a cada 5 min; 15 min = 3 envios perdidos.
  minutosParaAlerta: 15,
  fusoHorario: "America/Sao_Paulo",
};
