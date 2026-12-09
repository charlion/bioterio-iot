// Configuração pública do site.
// Estes dois valores NÃO são segredos: qualquer site Supabase precisa
// deles no navegador. A proteção dos dados vem do login + RLS no banco.
// (A "secret key" e o token do HA NUNCA entram aqui.)
window.BIOTERIO_CONFIG = {
  supabaseUrl: "https://SEU-PROJETO.supabase.co",
  supabasePublishableKey: "sb_publishable_COLE_AQUI",
  // Minutos sem dados novos até o site avisar "HA sem enviar".
  // O HA envia a cada 5 min; 15 min = 3 envios perdidos.
  minutosParaAlerta: 15,
  fusoHorario: "America/Sao_Paulo",
};
