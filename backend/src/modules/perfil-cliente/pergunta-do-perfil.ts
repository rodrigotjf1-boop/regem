import { sql, type SQL } from 'drizzle-orm';
import { chaveTelefone, formasDaChaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { perfilSoComAviso, sqlFoiAvisado, type RespostaDoAviso } from './aviso-do-perfil';
import { gravarPrivacidade } from './privacidade-do-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERGUNTA DO PERFIL PELO WHATSAPP (pedido do dono de 30/12/2026: "vamos ter que pôr o cliente para concordar com os termos";
// mig 665, só nuvem). O perfil só abre depois do aviso (`aviso-do-perfil.ts`), e o aviso só aparecia a quem entrava em "Minha
// conta" do cardápio com o código: em oito dias, 9 de 370 clientes. No WhatsApp a posse do número já está provada (V79), e 92%
// deles tinham a conversa aberta perto do pedido.
//  • UMA mensagem com "Concordo" e "Não quero", minutos depois de a loja aceitar o pedido do CARDÁPIO (nunca iFood, 99 nem Anota
//    AI), só dentro da janela de 24 h e sem ninguém da equipe na conversa — a rotina está em `whatsapp/pergunta-do-perfil.processor.ts`;
//  • sem resposta, mais uma vez, noutro pedido, uma semana depois; e para por aí enquanto o registro do envio dura (90 dias);
//  • "Concordo" grava a prova com o texto DESTE arquivo; "Não quero" é o "não quero ser analisado" de sempre. O pedido nunca
//    depende da resposta, e concordar aqui NÃO libera ofertas: a campanha tem a permissão dela (`common/consentimento-marketing.ts`).

export const ACAO_PERGUNTAR_PERFIL = 'perguntar_perfil';

export const PERGUNTA = {
  /** A pergunta sai entre 3 e 90 minutos depois do aceite, na primeira volta em que a conversa estiver parada. */
  depoisMin: 3,
  ateMin: 90,
  /** Ninguém escreveu na conversa há pelo menos isto (não entra no meio de outra pergunta). */
  quietaMin: 3,
  /** O pedido que o cliente está montando ou mudando pelo WhatsApp, tocado há menos disto, espera. */
  montandoMin: 30,
  maximo: 2,
  deNovoDias: 7,
  /** A resposta escrita ("sim", "não quero") só vale até aqui, e só se a pergunta foi a última mensagem da loja. */
  escritaHoras: 24,
} as const;

/** Mudou o texto, muda a versão: o histórico prova o que cada cliente leu. */
export const VERSAO_DA_PERGUNTA = '2026-12-30-whatsapp';

export const TITULO_DA_PERGUNTA = 'Posso guardar um resumo dos seus pedidos?';

/** O que o cliente recebe (até 1024 letras, o limite da mensagem com botões). Cada frase tem de valer em `calculo-do-perfil.ts`. */
export function textoDaPerguntaDoPerfil(linkDaPrivacidade: string): string {
  return [
    `📋 *${TITULO_DA_PERGUNTA}*`,
    'É para atender você melhor e sugerir o que combina com o seu gosto. Entra só o que você pede direto com a loja, inclusive os ' +
      'pedidos antigos: o que costuma pedir, os dias e horários, quanto gasta, como paga e suas avaliações e reclamações. Pedidos ' +
      'do iFood e da 99 não entram.',
    'Não vendemos seus dados nem enviamos sua lista para anúncios. Responder "não" não muda seu pedido, o preço nem os descontos comuns.',
    `Mude quando quiser: é só mandar PRIVACIDADE aqui. Saiba mais: ${linkDaPrivacidade}`,
  ].join('\n\n');
}

/** Os dois botões (o título cabe nos 20 caracteres do botão da Meta). O mesmo destaque para os dois. */
export const OPCOES_DO_PERFIL = [
  { id: 'perfil_concordo', titulo: 'Concordo' },
  { id: 'perfil_nao', titulo: 'Não quero' },
];

export const TEXTO_DEPOIS_DO_PERFIL: Record<RespostaDoAviso, string> = {
  continuou: 'Combinado! 😊 Seu resumo ajuda a gente a atender você melhor. Se mudar de ideia, é só mandar PRIVACIDADE aqui.',
  recusou: 'Tudo bem! Não vou guardar esse resumo, e o seu pedido segue normal.',
};

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const limpo = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A resposta: o botão (o id) ou uma frase curta que diz o mesmo. "Ok", "beleza" e "obrigado" ficam de fora: podem ser a resposta a
 * outra coisa, e um "concordo" não se presume — a IA pede o toque no botão (`dicaDaPerguntaDoPerfil`).
 */
export function classificarRespostaDoPerfil(texto: unknown, opcaoId?: string | null): { resposta: RespostaDoAviso; peloBotao: boolean } | null {
  if (opcaoId === 'perfil_concordo') return { resposta: 'continuou', peloBotao: true };
  if (opcaoId === 'perfil_nao') return { resposta: 'recusou', peloBotao: true };
  if (opcaoId) return null; // o botão de outra mensagem
  const t = limpo(texto).replace(/ (muito )?obrigad[oa]$/, '');
  if (!t || t.length > 40) return null;
  if (/^(1|(sim )?(eu )?(concordo|aceito|autorizo)( sim)?|sim( pode)?|pode( sim)?|(sim )?pode guardar( sim)?|claro( que sim)?)$/.test(t)) return { resposta: 'continuou', peloBotao: false };
  if (/^(2|nao|(nao )?(eu )?nao (quero|concordo|aceito|autorizo|pode|guarde)( guardar)?( nao)?|(eu )?(prefiro|melhor) (que )?nao|recuso)$/.test(t)) return { resposta: 'recusou', peloBotao: false };
  return null;
}

/** "Não quero ser analisado" valendo agora para este cliente (a última escolha). */
export const sqlNaoAnalisar = (tenant: SQL, cliente: SQL): SQL =>
  sql`coalesce((select x.valor from cliente_escolha x where x.cliente_id = ${cliente} and x.tenant_id = ${tenant}
                  and x.escolha = 'nao_analisar' order by x.em desc limit 1), false)`;

/** As perguntas que SAÍRAM para este cliente (em qualquer pedido dele). */
const sqlPerguntasDoCliente = (tenant: SQL, cliente: SQL): SQL =>
  sql`pedido_externo pe join pedido_envio e on e.pedido_id = pe.id and e.tenant_id = pe.tenant_id
                         and e.acao = ${ACAO_PERGUNTAR_PERFIL} and e.resultado = 'enviado'
       where pe.cliente_id = ${cliente} and pe.tenant_id = ${tenant}`;

/** Ainda cabe perguntar a este cliente? A MESMA condição na lista da rotina e na reserva (V74). */
export const sqlCabePerguntar = (tenant: SQL, cliente: SQL): SQL => sql`(
      not ${sqlFoiAvisado(tenant, cliente)}
  and not ${sqlNaoAnalisar(tenant, cliente)}
  and (select count(*) from ${sqlPerguntasDoCliente(tenant, cliente)}) < ${PERGUNTA.maximo}
  and not exists (select 1 from ${sqlPerguntasDoCliente(tenant, cliente)} and e.criado_em > now() - make_interval(days => ${PERGUNTA.deNovoDias})))`;

/** Uma pergunta (ou uma resposta) por vez para o mesmo cliente, entre réplicas; solta no fim da transação. */
const travarOCliente = (tx: any, clienteId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`pergunta-perfil:${clienteId}`}, 0))`);

/** Grava "perguntei" ANTES de mandar. `null` = outra volta já perguntou, ou o cliente respondeu nesse meio-tempo. */
export async function reservarPergunta(
  db: any,
  c: { tenantId: string; unidadeId: string | null; pedidoId: string; clienteId: string },
): Promise<string | null> {
  return db.transaction(async (tx: any) => {
    await travarOCliente(tx, c.clienteId);
    const r = await tx.execute(sql`
      insert into pedido_envio (tenant_id, unidade_id, pedido_id, destino, acao, resultado, servidor)
      select ${c.tenantId}::uuid, ${c.unidadeId}::uuid, ${c.pedidoId}::uuid, 'cliente_whatsapp', ${ACAO_PERGUNTAR_PERFIL}, 'enviado', 'nuvem'
       where ${sqlCabePerguntar(sql`${c.tenantId}::uuid`, sql`${c.clienteId}::uuid`)}
      on conflict do nothing
      returning id`);
    return linhas(r)[0]?.id ?? null;
  });
}

/** A última mensagem que a loja mandou a este número, nas últimas 24 h, foi a pergunta? */
async function aUltimaFoiAPergunta(db: any, tenantId: string, chave: string): Promise<boolean> {
  const formas = sql.join(formasDaChaveTelefone(chave).map((f) => sql`${f}`), sql`, `);
  const [m] = linhas(
    await db.execute(sql`
      select left(texto, 120) as texto from whatsapp_mensagem
       where tenant_id = ${tenantId}::uuid and telefone in (${formas}) and direcao = 'saida'
         and criado_em > now() - make_interval(hours => ${PERGUNTA.escritaHoras})
       order by criado_em desc
       limit 1`),
  );
  return String(m?.texto ?? '').includes(TITULO_DA_PERGUNTA);
}

/**
 * O PORTÃO da entrada: é a resposta à pergunta do perfil? `tratou` = sim (o atendente não recebe a mensagem); `responder` = o que
 * mandar ao cliente. O botão vale a qualquer hora enquanto a pergunta estiver registrada, e quem muda de ideia troca a resposta;
 * tocar duas vezes no mesmo botão não manda a frase de novo. Quem respondeu é o dono do número (V79), e a resposta vale para o
 * cadastro DESSE número — nunca para o de outra pessoa que pediu informando este telefone.
 */
export async function portaoDoPerfil(
  db: any,
  d: { tenantId: string; telefone: string; texto: string; opcaoId?: string | null; link: string },
): Promise<{ tratou: boolean; responder: string | null; resposta?: RespostaDoAviso }> {
  const nada = { tratou: false, responder: null };
  const lida = classificarRespostaDoPerfil(d.texto, d.opcaoId);
  const chave = lida ? chaveTelefone(d.telefone) : null;
  if (!lida || !chave) return nada;
  if (!lida.peloBotao && !(await aUltimaFoiAPergunta(db, d.tenantId, chave))) return nada;
  let [c] = linhas(
    await db.execute(sql`
      select c.id
        from pedido_envio e
        join pedido_externo p on p.id = e.pedido_id and p.tenant_id = e.tenant_id
        join cliente c on c.id = p.cliente_id and c.tenant_id = p.tenant_id
       where e.tenant_id = ${d.tenantId}::uuid and e.acao = ${ACAO_PERGUNTAR_PERFIL} and e.resultado = 'enviado'
         and ${sqlChaveTelefone(sql`c.telefone`)} = ${chave}
       order by e.criado_em desc
       limit 1`),
  );
  // O botão é nosso, mas o registro da pergunta já saiu (90 dias) ou ficou como "falhou" com a mensagem entregue: o cadastro do número.
  if (!c && lida.peloBotao) {
    const formas = sql.join(formasDaChaveTelefone(chave).map((f) => sql`${f}`), sql`, `);
    [c] = linhas(
      await db.execute(sql`
        select id from cliente where tenant_id = ${d.tenantId}::uuid and telefone in (${formas})
         order by ultimo_pedido_em desc nulls last, id limit 1`),
    );
  }
  // O cadastro saiu (o cliente excluiu a conta): não há resumo para guardar nem para apagar.
  if (!c) return lida.peloBotao ? { tratou: true, responder: TEXTO_DEPOIS_DO_PERFIL.recusou, resposta: lida.resposta } : nada;
  const alvo = { tenantId: d.tenantId, id: String(c.id) };
  const novidade = await db.transaction(async (tx: any) => {
    await travarOCliente(tx, alvo.id);
    const [antes] = linhas(
      await tx.execute(sql`
        select ${sqlNaoAnalisar(sql`${alvo.tenantId}::uuid`, sql`${alvo.id}::uuid`)} as nao_analisar,
               exists (select 1 from cliente_aviso_perfil av where av.cliente_id = ${alvo.id}::uuid and av.versao = ${VERSAO_DA_PERGUNTA}) as respondeu`),
    );
    const naoAnalisar = lida.resposta === 'recusou';
    const muda = !!antes?.nao_analisar !== naoAnalisar;
    if (antes?.respondeu && !muda) return false;
    await gravarPrivacidade(tx, alvo, {
      origem: 'whatsapp',
      escolhas: muda ? [{ escolha: 'nao_analisar', valor: naoAnalisar }] : [],
      declarado: [],
      avisoPerfil: lida.resposta,
      textoDoAviso: { versao: VERSAO_DA_PERGUNTA, texto: textoDaPerguntaDoPerfil(d.link) },
    });
    return true;
  });
  return { tratou: true, responder: novidade ? TEXTO_DEPOIS_DO_PERFIL[lida.resposta] : null, resposta: lida.resposta };
}

/**
 * A pergunta saiu depois da última resposta do atendente e o cliente escreveu outra coisa: a IA sabe explicar e sabe que não é ela
 * quem grava. `depois` é o bloco "o que aconteceu depois" que ela já recebe — sem consulta a mais.
 */
export function dicaDaPerguntaDoPerfil(depois: string): string {
  const d = String(depois ?? '');
  if (!d.includes(TITULO_DA_PERGUNTA) || d.includes(TEXTO_DEPOIS_DO_PERFIL.continuou.slice(0, 40)) || d.includes(TEXTO_DEPOIS_DO_PERFIL.recusou.slice(0, 40))) return '';
  return (
    '[aviso do sistema: a loja acabou de perguntar a este cliente se pode guardar um resumo dos pedidos dele. Se a mensagem dele for sobre isso, responda em até ' +
    'duas frases: é o que ele costuma pedir, os dias e horários, quanto gasta, como paga e as avaliações e reclamações dos pedidos feitos direto com a loja, para atender melhor; ' +
    'dizer não não muda o pedido nem o preço. Você não registra a resposta: peça para ele tocar em "Concordo" ou "Não quero", ou escrever uma dessas duas respostas. ' +
    'Se a mensagem for sobre outra coisa, responda só a ela e não toque no assunto do resumo.]'
  );
}

/** O cartão do ajuste na tela: ligado, o texto que sai, o que falta para sair e os números. Nunca lança. */
export async function lerPerguntaDoPerfil(db: any, tenantId: string, link: string) {
  const base = { ligada: false, texto: textoDaPerguntaDoPerfil(link), opcoes: OPCOES_DO_PERFIL.map((o) => o.titulo), regra: perfilSoComAviso() };
  const semNumeros = { modulo: null as boolean | null, perguntados: null as number | null, concordaram: null as number | null, naoQuiseram: null as number | null };
  try {
    // Pelo `to_jsonb`: num banco sem a mig 665 a tela do robô não cai (fica desligado).
    const [l] = linhas(
      await db.execute(sql`
        select coalesce((select (to_jsonb(rc) ->> 'pergunta_perfil')::boolean from robo_config rc where rc.tenant_id = ${tenantId}::uuid), false) as ligada,
               exists (select 1 from modulo_ativacao where tenant_id = ${tenantId}::uuid and modulo = 'perfil_cliente' and ativo) as modulo`),
    );
    const parte = { ...base, ligada: l?.ligada === true, modulo: l?.modulo === true };
    try {
      const [n] = linhas(
        await db.execute(sql`
          select (select count(distinct p.cliente_id)::int
                    from pedido_envio e join pedido_externo p on p.id = e.pedido_id and p.tenant_id = e.tenant_id
                   where e.tenant_id = ${tenantId}::uuid and e.acao = ${ACAO_PERGUNTAR_PERFIL} and e.resultado = 'enviado') as perguntados,
                 count(*) filter (where not r.nao)::int as concordaram,
                 count(*) filter (where r.nao)::int as nao_quiseram
            from (select ${sqlNaoAnalisar(sql`av.tenant_id`, sql`av.cliente_id`)} as nao
                    from cliente_aviso_perfil av
                   where av.tenant_id = ${tenantId}::uuid and av.versao like '%-whatsapp') r`),
      );
      return { ...parte, perguntados: Number(n?.perguntados ?? 0), concordaram: Number(n?.concordaram ?? 0), naoQuiseram: Number(n?.nao_quiseram ?? 0) };
    } catch {
      return { ...semNumeros, ...parte };
    }
  } catch {
    return { ...base, ...semNumeros };
  }
}

/** A ficha de quem ainda não viu o aviso: a pergunta está ligada? Já foi feita, e quando? `null` = não deu para ler. */
export async function perguntaNaFicha(db: any, tenantId: string, clienteId: string): Promise<{ ligada: boolean; perguntadoEm: string | null } | null> {
  try {
    const [r] = linhas(
      await db.execute(sql`
        select coalesce((select (to_jsonb(rc) ->> 'pergunta_perfil')::boolean from robo_config rc where rc.tenant_id = ${tenantId}::uuid), false) as ligada,
               (select max(e.criado_em) from ${sqlPerguntasDoCliente(sql`${tenantId}::uuid`, sql`${clienteId}::uuid`)}) as perguntado_em`),
    );
    const em = r?.perguntado_em ? new Date(r.perguntado_em) : null;
    return { ligada: r?.ligada === true, perguntadoEm: em && !Number.isNaN(em.getTime()) ? em.toISOString() : null };
  } catch {
    return null;
  }
}
