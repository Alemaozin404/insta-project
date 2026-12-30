// Notificações automáticas e variadas para todos os usuários.
//
// Sem cron disponível, roda "lazy": na primeira requisição após o intervalo
// decorrido desde a última execução, envia uma notificação para todos os
// usuários ativos. O intervalo é de 1 hora durante a noite (18h-6h) e de
// 2 horas durante o dia (6h-18h), no fuso de Brasília (UTC-3).
//
// As mensagens vêm de um pool grande e avançam por índice, para que cada
// envio use uma frase nova; ao esgotar o pool, reinicia.

import { now, type Db } from "./db";
import { broadcastNotificationWithDb } from "./notifications";

const LAST_RUN_KEY = "auto_notif_last_run";
const INDEX_KEY = "auto_notif_index";

// Pool de mensagens motivacionais/incentivos. Cada entrada é única.
const MESSAGES: { title: string; body: string; link: string }[] = [
  { title: "Seu perfil pode crescer hoje", body: "Pequenos passos diários constroem audiências grandes. Que tal impulsionar um post agora?", link: "/catalogo" },
  { title: "Engajamento em alta", body: "Conteúdo consistente atrai mais interações. Aproveite para reforçar sua presença nas redes.", link: "/catalogo" },
  { title: "Novidade para você", body: "Temos pacotes pensados para cada etapa do seu crescimento. Confira o catálogo.", link: "/catalogo" },
  { title: "Cresça com estratégia", body: "Seguidores reais e engajamento de qualidade fazem a diferença. Veja as opções.", link: "/catalogo" },
  { title: "Seu próximo nível", body: "Cada publicação é uma chance de alcançar mais pessoas. Continue investindo em você.", link: "/catalogo" },
  { title: "Dica do dia", body: "Responda comentários e interaja com sua audiência: o algoritmo agradece.", link: "/catalogo" },
  { title: "Impulsione sua marca", body: "Mais visibilidade hoje significa mais oportunidades amanhã. Explore nossos serviços.", link: "/catalogo" },
  { title: "Consistência é chave", body: "Poste com frequência e mantenha o padrão. O crescimento vem com o tempo.", link: "/catalogo" },
  { title: "Aumente seu alcance", body: "Alcance mais pessoas com pacotes de visualizações e curtidas sob medida.", link: "/catalogo" },
  { title: "Você está no caminho certo", body: "Continue criando e investindo no seu perfil. Estamos aqui para ajudar.", link: "/catalogo" },
  { title: "Novas oportunidades", body: "Cada seguidor novo é uma porta aberta. Veja como acelerar seu crescimento.", link: "/catalogo" },
  { title: "Foque no que importa", body: "Produza conteúdo de valor e deixe a entrega com a gente. Confira o catálogo.", link: "/catalogo" },
  { title: "Seu perfil em destaque", body: "Destaque-se nas redes com mais seguidores e engajamento real.", link: "/catalogo" },
  { title: "Evolução constante", body: "Acompanhe seu progresso e ajuste sua estratégia. Estamos com você.", link: "/progresso" },
  { title: "Motivação do momento", body: "Grandes perfis começaram com um único post. Continue e cresça.", link: "/catalogo" },
  { title: "Aproveite as ofertas", body: "Confira as ofertas ativas e aproveite descontos em serviços selecionados.", link: "/catalogo" },
  { title: "Sua audiência merece", body: "Mais engajamento significa mais conexão com quem te segue. Veja as opções.", link: "/catalogo" },
  { title: "Resultados reais", body: "Invista em crescimento com pacotes pensados para resultados consistentes.", link: "/catalogo" },
  { title: "Planeje sua semana", body: "Defina metas de conteúdo e acompanhe o desempenho. Estamos aqui para impulsionar.", link: "/catalogo" },
  { title: "Mais curtidas, mais visibilidade", body: "Curtidas ajudam o algoritmo a distribuir seu conteúdo. Confira os pacotes.", link: "/catalogo" },
  { title: "Seguidores que importam", body: "Cresça com seguidores reais e qualificados para o seu nicho.", link: "/catalogo" },
  { title: "Visualizações em alta", body: "Mais visualizações = mais alcance. Impulsione seus vídeos hoje.", link: "/catalogo" },
  { title: "Seu sucesso é nosso foco", body: "Estamos aqui para ajudar você a alcançar seus objetivos nas redes.", link: "/catalogo" },
  { title: "Ação gera resultado", body: "Dê o próximo passo e veja seu perfil crescer. Confira o catálogo.", link: "/catalogo" },
  { title: "Mantenha o ritmo", body: "A constância é o segredo do crescimento. Continue postando.", link: "/catalogo" },
  { title: "Novo impulso", body: "Renove sua estratégia com pacotes de crescimento sob medida.", link: "/catalogo" },
  { title: "Audiência engajada", body: "Engajamento real constrói comunidade. Veja como aumentar o seu.", link: "/catalogo" },
  { title: "Crescimento inteligente", body: "Escolha os serviços certos para o seu momento. Confira o catálogo.", link: "/catalogo" },
  { title: "Seu perfil, sua marca", body: "Fortaleça sua presença digital com pacotes de crescimento.", link: "/catalogo" },
  { title: "Motivação para criar", body: "Crie, poste e cresça. Estamos aqui para dar o impulso que falta.", link: "/catalogo" },
  { title: "Alcance global", body: "Alcance pessoas além do seu círculo com mais visualizações.", link: "/catalogo" },
  { title: "Engajamento de qualidade", body: "Interações reais fortalecem sua autoridade nas redes.", link: "/catalogo" },
  { title: "Passo a passo", body: "Cada pacote é um passo rumo ao seu objetivo. Confira as opções.", link: "/catalogo" },
  { title: "Seu momento de brilhar", body: "Aproveite para impulsionar seu melhor conteúdo hoje.", link: "/catalogo" },
  { title: "Cresça com confiança", body: "Pacotes pensados para resultados consistentes e seguros.", link: "/catalogo" },
  { title: "Mais interações", body: "Comentários e curtidas aumentam seu alcance orgânico.", link: "/catalogo" },
  { title: "Seu perfil em evolução", body: "Acompanhe seu progresso e continue investindo no crescimento.", link: "/progresso" },
  { title: "Dica de crescimento", body: "Use hashtags relevantes e poste nos melhores horários.", link: "/catalogo" },
  { title: "Aproveite o fim de semana", body: "Ofertas especiais podem estar ativas. Confira o catálogo.", link: "/catalogo" },
  { title: "Impulso para seus vídeos", body: "Visualizações e curtidas para seus vídeos do TikTok e Instagram.", link: "/catalogo" },
  { title: "Seu conteúdo merece alcance", body: "Mais pessoas precisam ver o que você cria. Veja as opções.", link: "/catalogo" },
  { title: "Crescimento a cada dia", body: "Pequenas ações diárias geram grandes resultados ao longo do tempo.", link: "/catalogo" },
  { title: "Audiência em expansão", body: "Continue investindo e veja sua audiência crescer.", link: "/catalogo" },
  { title: "Seu próximo marco", body: "Defina metas e alcance novos patamares com nosso apoio.", link: "/catalogo" },
  { title: "Engaje mais hoje", body: "Responda, interaja e cresça. Estamos aqui para impulsionar.", link: "/catalogo" },
  { title: "Pacotes sob medida", body: "Escolha o pacote ideal para o seu momento de crescimento.", link: "/catalogo" },
  { title: "Seu perfil, mais forte", body: "Fortaleça sua presença digital com pacotes de crescimento.", link: "/catalogo" },
  { title: "Motivação para crescer", body: "Continue criando e investindo. O crescimento é uma jornada.", link: "/catalogo" },
  { title: "Mais seguidores, mais impacto", body: "Amplie seu impacto com mais seguidores reais.", link: "/catalogo" },
  { title: "Seu conteúdo em alta", body: "Impulsione seu melhor conteúdo e alcance mais pessoas.", link: "/catalogo" },
  { title: "Crescimento sustentável", body: "Pacotes pensados para resultados duradouros.", link: "/catalogo" },
  { title: "Seu perfil em destaque", body: "Destaque-se nas redes com mais engajamento.", link: "/catalogo" },
  { title: "Ação hoje, resultado amanhã", body: "Dê o próximo passo agora e veja os resultados.", link: "/catalogo" },
  { title: "Seu sucesso, nossa missão", body: "Estamos aqui para ajudar você a crescer.", link: "/catalogo" },
  { title: "Mais alcance, mais oportunidades", body: "Amplie seu alcance e abra novas portas.", link: "/catalogo" },
  { title: "Seu perfil evoluindo", body: "Acompanhe seu progresso e continue investindo.", link: "/progresso" },
  { title: "Crescimento inteligente", body: "Escolha os serviços certos para o seu momento.", link: "/catalogo" },
  { title: "Seu momento de crescer", body: "Aproveite para impulsionar seu perfil hoje.", link: "/catalogo" },
  { title: "Mais engajamento real", body: "Interações reais fortalecem sua comunidade.", link: "/catalogo" },
  { title: "Seu perfil em ascensão", body: "Continue investindo e veja seu perfil subir.", link: "/catalogo" },
  { title: "Cresça com a gente", body: "Estamos aqui para impulsionar seu crescimento.", link: "/catalogo" },
];

// Expande o pool com combinações para garantir mensagens sempre novas por muito mais tempo.
const _subjects = ["Seu perfil", "Sua marca", "Seu conteúdo", "Sua audiência", "Seu crescimento", "Seu engajamento"];
const _verbs = ["pode ir mais longe", "merece mais alcance", "tem potencial", "está evoluindo", "pode brilhar mais", "está no caminho certo"];
const _tips = [
  "Poste com consistência e acompanhe os resultados.",
  "Interaja com seus seguidores diariamente.",
  "Use hashtags relevantes para o seu nicho.",
  "Aproveite as ofertas ativas no catálogo.",
  "Invista em pacotes de crescimento sob medida.",
  "Acompanhe seu progresso no painel.",
  "Crie conteúdo de valor para sua audiência.",
  "Renove sua estratégia de crescimento.",
];
const _links = ["/catalogo", "/progresso", "/planos"];
for (const s of _subjects) {
  for (const v of _verbs) {
    for (const t of _tips) {
      MESSAGES.push({ title: `${s} ${v}`, body: t, link: _links[(s.length + v.length + t.length) % _links.length] });
    }
  }
}

function brasilHour(): number {
  const now = new Date();
  // UTC-3
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const br = new Date(utc - 3 * 60 * 60_000);
  return br.getHours();
}

function intervalMs(): number {
  const h = brasilHour();
  // noite: 18h-6h => 1h; dia: 6h-18h => 2h
  const night = h >= 18 || h < 6;
  return night ? 60 * 60_000 : 2 * 60 * 60_000;
}

async function getSetting(db: Db, key: string): Promise<string | null> {
  const row = await db.first<{ value: string }>(
    "SELECT value FROM platform_settings WHERE key = ?",
    key,
  );
  return row?.value ?? null;
}

async function setSetting(db: Db, key: string, value: string) {
  const t = now();
  await db.run(
    "INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    value,
    t,
  );
}

export async function maybeAutoNotifyWithDb(db: Db): Promise<void> {
  try {
    const lastRunRaw = await getSetting(db, LAST_RUN_KEY);
    const lastRun = lastRunRaw ? new Date(lastRunRaw).getTime() : 0;
    const elapsed = Date.now() - lastRun;
    if (elapsed < intervalMs()) return;

    // Atualiza last_run antes de enviar (evita duplicação em concorrência).
    await setSetting(db, LAST_RUN_KEY, now());

    const idxRaw = await getSetting(db, INDEX_KEY);
    let idx = Number(idxRaw ?? "0");
    if (!Number.isFinite(idx) || idx < 0) idx = 0;

    const msg = MESSAGES[idx % MESSAGES.length];
    idx = (idx + 1) % MESSAGES.length;

    await broadcastNotificationWithDb(db, {
      type: "news",
      title: msg.title,
      body: msg.body,
      link: msg.link,
      channel: null,
    });

    await setSetting(db, INDEX_KEY, String(idx));
  } catch {
    // best-effort: nunca quebra o fluxo principal
  }
}
