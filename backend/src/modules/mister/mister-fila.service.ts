import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { FUSO_SQL } from '../../common/fuso-sql';
import { leiturasDeMidiaHoje } from '../../common/leituras-de-midia';
import { CITADAS_NO_BLOCO, MotivoSemResposta, NivelDoMister, NotaDaSaida, TETOS, TEXTOS_DO_AGENTE, TrocaDaMemoria, tetoDaPergunta } from './mister-agente.regras';
import { esconderSegredoDito, SEGREDO_ESCONDIDO, soUmNumeroDePin } from './mister-segredo-dito';
import type { PorOnde } from './mister-tela';
import { soDigitos } from './mister.regras';
import { lerAndamento } from './mister-andamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DAS PERGUNTAS DO MISTER (mig 418). Só banco: quem responde é o agente (`MisterAgenteService`), noutro módulo.
//
//  • O webhook da Meta não espera a IA: a pergunta é GRAVADA e o agente é acordado. A mesma mensagem nunca entra duas
//    vezes (a `chave` é única).
//  • Uma conversa (empresa + pessoa) é respondida por UM agente de cada vez, e as mensagens que ela mandou em seguida
//    saem juntas, como uma pergunta só (LIC-573): a pega trava a linha do vínculo da pessoa, que é a identidade da
//    conversa, e leva tudo o que ela tem na fila. Conversa já em resposta fica de fora NA CONSULTA (V84).
//  • Toda pega VENCE (LIC-580): se o processo cair no meio, a pergunta volta para a fila uma vez; na segunda, é
//    encerrada como interrompida e a pessoa é avisada por quem chama.
//  • O texto da pergunta e o da resposta saem em 30 dias; a linha, em 90 (a rotina diária da entrada chama `limpar`).

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
/** Os campos do pedido às consultas que trazem as palavras da pessoa: saem com o texto, em 30 dias. */
export const PALAVRAS_DA_PESSOA = ['busca', 'assunto'] as const;

export interface DonoDaPergunta {
  tenantId: string;
  colaboradorId: string;
  unidadeId: string | null;
  nivel: NivelDoMister;
  telefone: string;
}

export interface PerguntaNaFila {
  id: string;
  tenantId: string;
  colaboradorId: string;
  nivel: NivelDoMister;
  telefone: string;
  wamid: string | null;
  pergunta: string;
  tentativas: number;
  /** Há quantos segundos a pergunta chegou. */
  esperaS: number;
  /** MIS-H-04: o carimbo da pega (com os microssegundos) — o "dono" desta execução; o fim só grava com ele. */
  pegaEm?: string | null;
  /** H3 (mig 574): o id da mensagem do Mister que a pessoa citou ao responder (só a API oficial manda); null = não citou.
   * Na conversa da tela, `tela:<id>`: o assunto do cartão de "Para você" que ela abriu. */
  cita?: string | null;
  /** AG2 (mig 595): por onde a pessoa perguntou — é por onde a resposta volta. */
  origem?: PorOnde;
  /** A pergunta veio do aplicativo do Mister (a origem é a tela; a chave diz que é o celular). */
  doApp?: boolean;
  /** A loja da pessoa na hora da pergunta. */
  unidadeId?: string | null;
}

export interface Trilha {
  modelo?: string | null;
  chamadas?: number;
  tokensEntrada?: number;
  tokensSaida?: number;
  /**
   * O nome, o tempo, se deu certo e o que foi PEDIDO (período, loja, ordem) — nunca o que a ferramenta trouxe. H1: `chave` =
   * a identidade da chamada (12 letras do resumo do nome e dos campos); `repetida` = a guarda da repetição não a rodou.
   */
  ferramentas?: { nome: string; ms: number; ok: boolean; entrada?: Record<string, string | number>; chave?: string; repetida?: boolean }[];
  conferencia?: NotaDaSaida[];
  /** ERR-1791 (só o relatório): quantas respostas pararam pelo limite de tamanho (a 1ª ganha nova tentativa com menos esforço). */
  cortes?: number;
}

const COLUNAS = sql`q.id, q.tenant_id as "tenantId", q.colaborador_id as "colaboradorId", q.nivel, q.telefone, q.wamid, q.pergunta, q.tentativas,
                    extract(epoch from (now() - q.criado_em))::int as "esperaS", q.pega_em::text as "pegaEm", q.cita, q.origem, q.unidade_id::text as "unidadeId",
                    (q.origem = 'tela' and q.chave like 'app:%') as "doApp"`;
/**
 * Rodada 7, MIS-H-03 (ERR-660): quantas perguntas uma pessoa pode ter esperando (na fila ou sendo respondidas) — a rajada
 * passava inteira para a fila e para uma pega só (um `concluir` com dezenas de milhares de ids estourava o banco).
 */
export const PENDENTES_POR_PESSOA = 20;
/**
 * ERR-1092: quantas vezes a pega escolhe de novo quando a conversa escolhida foi levada por outra pega no meio. Cada volta só
 * acontece depois de uma conversa pega por outra execução — sem disputa, a primeira escolha já rende (ou não há nada).
 */
const VOLTAS_DA_PEGA = 5;

@Injectable()
export class MisterFilaService {
  private readonly logger = new Logger(MisterFilaService.name);
  private acordador: (() => void) | null = null;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** O agente se apresenta: é ele que a fila acorda quando chega pergunta. */
  registrar(acordador: () => void): void {
    this.acordador = acordador;
  }

  /** Acorda o agente. Nunca lança e não espera (V3): a entrada do WhatsApp segue. */
  acordar(): void {
    try {
      this.acordador?.();
    } catch (e: any) {
      this.logger.warn(`o agente do Mister não acordou: ${e?.message ?? e}`);
    }
  }

  /** Põe a pergunta na fila. Devolve `false` quando a mesma mensagem já tinha entrado. */
  async enfileirar(
    dono: DonoDaPergunta, texto: string, chave: string | null, wamid: string | null, cita: string | null = null, origem: PorOnde = 'whatsapp',
    // A loja aberta no aplicativo do Mister (mig 674): a coluna só entra na gravação quando a pergunta vem dele.
    lojaDoApp: string | null = null,
  ): Promise<boolean> {
    // ERR-1853: o PIN ou a senha que a pessoa escreveu sai AQUI, antes de gravar: não fica no banco, não vai à IA (nem como
    // memória das próximas perguntas) e não volta na resposta. Antes do corte, para o corte não deixar meio número.
    const semSegredo = esconderSegredoDito(texto);
    const pergunta = semSegredo.trim().slice(0, tetoDaPergunta(semSegredo));
    // Só um número: é o PIN digitado no lugar errado quando há um pedido esperando o PIN desta pessoa; sem isso, segue (pode ser
    // o número de um pedido). Conferido na MESMA instrução que grava.
    const gravada = soUmNumeroDePin(pergunta)
      ? sql`case when exists (select 1 from mister_proposta mp
                   where mp.tenant_id = ${dono.tenantId}::uuid and mp.link_para = ${dono.colaboradorId}::uuid and mp.nivel = 'pin'
                     and mp.situacao = 'proposta' and mp.vence_em > now())
                 then ${SEGREDO_ESCONDIDO}::text else ${pergunta}::text end`
      : sql`${pergunta}`;
    // H3: o id citado é o da Meta (`wamid.…`) — o estranho ou longo não entra (nunca vira texto na conversa: só a chave da busca).
    const citada = typeof cita === 'string' && /^[\w.=:+/-]{1,200}$/.test(cita.trim()) ? cita.trim() : null;
    // MIS-H-03: o teto de pendências da pessoa conferido na MESMA instrução que insere (V98).
    const novas = linhas(
      await this.db.execute(sql`
        insert into mister_pergunta (tenant_id, colaborador_id, unidade_id, nivel, telefone, chave, wamid, pergunta, cita, origem${lojaDoApp ? sql`, loja_do_app` : sql``})
        select ${dono.tenantId}::uuid, ${dono.colaboradorId}::uuid, ${dono.unidadeId}::uuid, ${dono.nivel}, ${dono.telefone},
               ${chave || randomUUID()}, ${wamid}, ${gravada}, ${citada}, ${origem}${lojaDoApp ? sql`, ${lojaDoApp}` : sql``}
         where (select count(*) from mister_pergunta p
                 where p.tenant_id = ${dono.tenantId}::uuid and p.colaborador_id = ${dono.colaboradorId}::uuid
                   and p.situacao in ('na_fila', 'respondendo')) < ${PENDENTES_POR_PESSOA}
        on conflict (chave) do nothing
        returning id`),
    );
    if (novas.length) this.acordar();
    return novas.length > 0;
  }

  /** A loja aberta no aplicativo quando esta pergunta saiu: o id, 'todas', ou null. Sem conseguir ler, a pergunta segue sem ela. */
  async lojaDoApp(id: string): Promise<string | null> {
    const r = await this.db.execute(sql`select loja_do_app as loja from mister_pergunta where id = ${id}::uuid`).catch(() => null);
    return linhas(r)[0]?.loja ?? null;
  }

  /** Esta tentativa já entrou? (A tela manda de novo quando a resposta da rede se perde — V149.) */
  async jaEntrou(chave: string): Promise<boolean> {
    return linhas(await this.db.execute(sql`select 1 from mister_pergunta where chave = ${chave}`)).length > 0;
  }

  /**
   * Pega a próxima conversa que espera: TODAS as perguntas dela que estão na fila, da mais antiga para a mais nova — ou
   * null se não há o que pegar. A conversa que já está sendo respondida não entra. O lote é de UMA origem só (a da pergunta mais
   * antiga): o que foi perguntado na tela volta para a tela, e o do WhatsApp, para o WhatsApp.
   */
  async pegar(): Promise<PerguntaNaFila[] | null> {
    // ERR-647 (rodada 7, MIS-A-02): a pega junta as perguntas da PESSOA — a de um telefone que já não é o dela (trocou de celular,
    // desligou, ligou de novo) não pode ir no lote do telefone de agora. Sai como "sem acesso" antes de pegar.
    await this.db.execute(sql`
      update mister_pergunta q
         set situacao = 'falhou', motivo = 'sem_acesso', respondida_em = now(), atualizado_em = now()
       where q.situacao = 'na_fila'
         and not exists (
               select 1 from mister_vinculo v
                where v.tenant_id = q.tenant_id and v.colaborador_id = q.colaborador_id
                  and v.telefone = q.telefone and v.ligado_em is not null and q.criado_em >= v.ligado_em)`);
    // ERR-1092: a ESCOLHA da conversa (com a trava do vínculo) e a PEGA das perguntas dela são duas instruções numa transação, e
    // a escolha se refaz quando a conversa escolhida não rende nenhuma pergunta. Antes era uma instrução só: ela escolhia pelo
    // retrato do início e travava o vínculo depois — se outra pega gravasse "respondendo" no meio (e soltasse o vínculo), o
    // `skip locked` não pulava, o `update` reavaliado não achava nada e a pega voltava VAZIA com outra conversa esperando (o
    // teste das duas pegas caía no CI de vez em quando; em produção, a conversa esperava a próxima volta). A escolha seguinte
    // é uma instrução nova, com retrato novo: a conversa que outra pega levou sai pelo "respondendo".
    let pegas: (PerguntaNaFila & { criadoEm: unknown })[] = [];
    for (let volta = 0; volta < VOLTAS_DA_PEGA && !pegas.length; volta++) {
      const r = await this.db.transaction(async (tx: any) => {
        const [conversa] = linhas(
          await tx.execute(sql`
            select v.tenant_id::text as "tenantId", v.colaborador_id::text as "colaboradorId", fila.origem
              from mister_vinculo v
              join lateral (
                select p.criado_em as desde, p.origem
                  from mister_pergunta p
                 where p.tenant_id = v.tenant_id and p.colaborador_id = v.colaborador_id and p.situacao = 'na_fila'
                 order by p.criado_em, p.id
                 limit 1
              ) fila on true
             where not exists (
                     select 1 from mister_pergunta r
                      where r.tenant_id = v.tenant_id and r.colaborador_id = v.colaborador_id and r.situacao = 'respondendo')
             order by fila.desde
             limit 1
             for update of v skip locked`),
        );
        if (!conversa) return null; // nada esperando (ou o que espera está com outra pega agora)
        // A ordem sai do banco (criado_em com os microssegundos, e o id no empate): a ordenação de baixo, pelo `Date` do
        // JavaScript, só tem milissegundos — perguntas da mesma rajada empatam e ficariam na ordem em que o `update` as achou.
        return linhas(
          await tx.execute(sql`
            with pegas as (
              update mister_pergunta q
                 set situacao = 'respondendo', pega_em = now(), tentativas = q.tentativas + 1, atualizado_em = now()
               where q.tenant_id = ${conversa.tenantId}::uuid and q.colaborador_id = ${conversa.colaboradorId}::uuid and q.situacao = 'na_fila'
                 and q.origem = ${conversa.origem}
                 -- MIS-H-03: no máximo PENDENTES_POR_PESSOA por pega (as mais antigas); o resto espera a próxima.
                 and q.id in (select p.id from mister_pergunta p
                               where p.tenant_id = ${conversa.tenantId}::uuid and p.colaborador_id = ${conversa.colaboradorId}::uuid
                                 and p.situacao = 'na_fila' and p.origem = ${conversa.origem}
                               order by p.criado_em, p.id limit ${PENDENTES_POR_PESSOA})
              returning ${COLUNAS}, q.criado_em as "criadoEm"
            )
            select * from pegas order by "criadoEm", id`),
        ) as (PerguntaNaFila & { criadoEm: unknown })[];
      });
      if (r === null) return null;
      pegas = r;
    }
    if (!pegas.length) return null;
    return pegas
      .sort((a, b) => new Date(a.criadoEm as any).getTime() - new Date(b.criadoEm as any).getTime())
      .map(({ criadoEm: _fora, ...p }) => ({ ...p, pergunta: String(p.pergunta ?? ''), tentativas: Number(p.tentativas) || 0, esperaS: Number(p.esperaS) || 0 }));
  }

  /** Fecha as perguntas de uma pega: respondidas (a resposta fica na última) ou sem resposta (com o motivo). */
  async concluir(
    ids: string[],
    fim: { resposta?: string | null; motivo?: MotivoSemResposta | null; trilha?: Trilha; perguntaJunta?: string; pegaEm?: string | null },
  ): Promise<void> {
    if (!ids.length) return;
    // MIS-H-04: com o carimbo da pega, só a execução DONA fecha as linhas (a vencida que outra pegou não fecha as da nova).
    const pega = fim.pegaEm ?? null;
    const respondida = !fim.motivo;
    const t = fim.trilha ?? {};
    const ultima = ids[ids.length - 1];
    // Várias mensagens respondidas juntas: a última linha fica com a pergunta inteira (é ela que a memória lê).
    const junta = ids.length > 1 && fim.perguntaJunta ? fim.perguntaJunta : null;
    await this.db.execute(sql`
      update mister_pergunta
         set situacao = ${respondida ? 'respondida' : 'falhou'},
             motivo = ${fim.motivo ?? null},
             pergunta = case when id = ${ultima}::uuid and ${junta}::text is not null then ${junta}::text else pergunta end,
             resposta = case when id = ${ultima}::uuid then ${fim.resposta ?? null} else null end,
             respondida_em = now(),
             modelo = ${t.modelo ?? null},
             chamadas = case when id = ${ultima}::uuid then ${Math.min(32767, t.chamadas ?? 0)} else 0 end,
             tokens_entrada = case when id = ${ultima}::uuid then ${t.tokensEntrada ?? 0} else 0 end,
             tokens_saida = case when id = ${ultima}::uuid then ${t.tokensSaida ?? 0} else 0 end,
             ferramentas = case when id = ${ultima}::uuid then ${JSON.stringify(t.ferramentas ?? [])}::jsonb else '[]'::jsonb end,
             conferencia = case when id = ${ultima}::uuid then ${JSON.stringify(t.conferencia ?? [])}::jsonb else '[]'::jsonb end,
             atualizado_em = now()
       where id in (${sql.join(
         ids.map((i) => sql`${i}::uuid`),
         sql`, `,
       )}) and situacao = 'respondendo' and (${pega}::timestamptz is null or pega_em = ${pega}::timestamptz)`);
  }

  /**
   * MIS-H-04: a pega ainda é desta execução? Confere (e marca o sinal de vida) ANTES de enviar: a execução que passou do prazo
   * e foi devolvida à fila — e pega de novo por outra — não manda a resposta em dobro nem repete as ações.
   */
  async aindaEDaPega(ids: string[], pegaEm: string | null | undefined): Promise<boolean> {
    if (!ids.length || !pegaEm) return true;
    const minhas = linhas(
      await this.db.execute(sql`
        update mister_pergunta set atualizado_em = now()
         where id in (${sql.join(
           ids.map((i) => sql`${i}::uuid`),
           sql`, `,
         )}) and situacao = 'respondendo' and pega_em = ${pegaEm}::timestamptz
        returning id`),
    );
    return minhas.length === ids.length;
  }

  /**
   * As pegas que venceram (o processo caiu no meio da resposta): quem ainda tem tentativa volta para a fila; quem não
   * tem é encerrado como interrompido e devolvido — quem chama avisa a pessoa.
   */
  async devolverVencidas(): Promise<PerguntaNaFila[]> {
    await this.db.execute(sql`
      update mister_pergunta
         set situacao = 'na_fila', pega_em = null, atualizado_em = now()
       where situacao = 'respondendo' and pega_em < now() - make_interval(secs => ${TETOS.pegaValeS}) and tentativas < ${TETOS.tentativas}`);
    const fora = linhas(
      await this.db.execute(sql`
        update mister_pergunta q
           set situacao = 'falhou', motivo = 'interrompida', respondida_em = now(), atualizado_em = now()
         where q.situacao = 'respondendo' and q.pega_em < now() - make_interval(secs => ${TETOS.pegaValeS}) and q.tentativas >= ${TETOS.tentativas}
        returning ${COLUNAS}`),
    ) as PerguntaNaFila[];
    return fora;
  }

  /**
   * Rodada 7, MIS-H-06 (ERR-660): a frase do teto quando a foto/documento/áudio NÃO deve ser lido — o teto de perguntas da
   * pessoa ou da empresa, ou o de leituras de mídia da empresa no dia (pelo medidor `ia_uso_dia`) — ou null (pode ler).
   */
  async limiteDeMidia(tenantId: string, colaboradorId: string): Promise<string | null> {
    const uso = await this.usoEm24h(tenantId, colaboradorId);
    if (uso.pessoa >= TETOS.porPessoaEm24h) return TEXTOS_DO_AGENTE.limite(TETOS.porPessoaEm24h);
    if (uso.empresa >= TETOS.porEmpresaEm24h) return TEXTOS_DO_AGENTE.limiteDaEmpresa;
    // A contagem é a mesma da tela de Vencimentos (o papel lido pela foto conta junto): `common/leituras-de-midia.ts`.
    const leituras = await leiturasDeMidiaHoje(this.db, tenantId);
    return leituras >= TETOS.leiturasDeMidiaPorEmpresaNoDia ? TEXTOS_DO_AGENTE.limiteDeMidia : null;
  }

  /** Quantas perguntas a pessoa e a empresa já tiveram RESPONDIDAS pela IA nas últimas 24 horas. */
  async usoEm24h(tenantId: string, colaboradorId: string): Promise<{ pessoa: number; empresa: number }> {
    const [l] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where colaborador_id = ${colaboradorId}::uuid)::int as pessoa, count(*)::int as empresa
          from mister_pergunta
         where tenant_id = ${tenantId}::uuid and criado_em > now() - interval '24 hours'
           -- MIS-H-02 (ERR-660): a execução interrompida (o processo caiu no meio) também gastou IA — conta no teto.
           and (chamadas > 0 or motivo = 'interrompida')`),
    );
    return { pessoa: Number(l?.pessoa) || 0, empresa: Number(l?.empresa) || 0 };
  }

  /**
   * A memória da conversa: as últimas perguntas respondidas (com o texto ainda guardado), da mais antiga para a mais
   * nova, cada uma com a hora da resposta e as consultas feitas para ela.
   */
  async memoria(tenantId: string, colaboradorId: string): Promise<TrocaDaMemoria[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select pergunta, resposta, ferramentas,
               not coalesce(conferencia @> '["valor_sem_origem"]'::jsonb, false) as "valoresConferidos",
               to_char(coalesce(respondida_em, criado_em) at time zone ${FUSO_SQL}, 'HH24:MI') as hora
          from mister_pergunta
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and situacao = 'respondida'
           and pergunta is not null and resposta is not null
           and criado_em > now() - make_interval(mins => ${TETOS.memoriaMin})
           -- ERR-647: a memória é da ligação de AGORA — o celular ligado de novo não vê as respostas do anterior.
           and criado_em >= coalesce((select ligado_em from mister_vinculo where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid), 'infinity'::timestamptz)
         order by criado_em desc
         limit ${TETOS.memoria}`),
    );
    // Com a hora e as consultas que deram certo: é o que diz ao modelo que a resposta antiga saiu de dado lido na hora.
    return lidas.reverse().map((l) => ({
      pergunta: String(l.pergunta),
      resposta: String(l.resposta),
      hora: String(l.hora ?? ''),
      consultas: (Array.isArray(l.ferramentas) ? l.ferramentas : []).filter((f: any) => f?.ok === true).map((f: any) => String(f?.nome ?? '')),
      // ERR-742: o R$ da resposta que passou na conferência tem origem quando o Mister o repete na próxima.
      valoresConferidos: l.valoresConferidos === true,
    }));
  }

  /** ERR-588: os documentos e as listas desta pessoa nas últimas horas, que não passam pela fila de perguntas. */
  andamento(tenantId: string, colaboradorId: string) {
    return lerAndamento(this.db, tenantId, colaboradorId);
  }

  /** AG2 (mig 595): o cartão de "Para você" sobre o qual a pessoa está falando, como a mensagem do Mister que ela responde. */
  private async assuntosDaTela(quem: { tenantId: string; colaboradorId: string }, ids: string[]): Promise<{ quando: string; texto: string }[]> {
    try {
      return linhas(
        await this.db.execute(sql`
          select t.texto, to_char(t.em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
            from mister_tela t
           where t.id in (${sql.join(
             ids.map((i) => sql`${i}::uuid`),
             sql`, `,
           )})
             and t.tenant_id = ${quem.tenantId}::uuid and t.colaborador_id = ${quem.colaboradorId}::uuid and t.de = 'mister'
           order by t.em`),
      ).map((l) => ({ quando: String(l.quando ?? ''), texto: String(l.texto ?? '') }));
    } catch (e: any) {
      this.logger.warn(`mister: o assunto do cartão não foi lido, a resposta vai sem ele (${e?.code ?? 'sem código'})`);
      return [];
    }
  }

  /**
   * A limpeza diária: o texto com mais de 30 dias sai; a linha com mais de 90 também. Devolve quantas linhas mudaram.
   * Com o texto saem as PALAVRAS da pessoa que a trilha guardou no pedido às consultas (`busca` do estoque, `assunto` do
   * guia de uso — até 40 letras); o resto do pedido (período, loja, tema da lista fechada) fica até a linha sair.
   */
  async limpar(): Promise<number> {
    const trilha = sql`case when jsonb_typeof(ferramentas) = 'array' then ferramentas else '[]'::jsonb end`;
    const semTexto = linhas(
      await this.db.execute(sql`
        update mister_pergunta
           set pergunta = null, resposta = null,
               ferramentas = (select coalesce(jsonb_agg(case when jsonb_typeof(f -> 'entrada') = 'object' then jsonb_set(f, '{entrada}', (f -> 'entrada') - ${PALAVRAS_DA_PESSOA[0]}::text - ${PALAVRAS_DA_PESSOA[1]}::text) else f end order by o), '[]'::jsonb)
                                from jsonb_array_elements(${trilha}) with ordinality as e(f, o)),
               atualizado_em = now()
         where criado_em < now() - interval '30 days'
           and (pergunta is not null or resposta is not null
                or exists (select 1 from jsonb_array_elements(${trilha}) f
                            where jsonb_typeof(f -> 'entrada') = 'object' and (f -> 'entrada') ?| array[${PALAVRAS_DA_PESSOA[0]}::text, ${PALAVRAS_DA_PESSOA[1]}::text]))
        returning id`),
    );
    const fora = linhas(await this.db.execute(sql`delete from mister_pergunta where criado_em < now() - interval '90 days' returning id`));
    // H3 (mig 574): a cópia do que o Mister mandou fica 30 dias, como o texto das perguntas.
    let enviadas: any[] = [];
    try {
      enviadas = linhas(await this.db.execute(sql`delete from mister_enviada where enviada_em < now() - interval '30 days' returning wamid`));
    } catch (e: any) {
      if (e?.code !== '42P01') throw e;
    }
    // A conversa na tela (mig 595): 30 dias, como o texto das perguntas. Sem a tabela, não há conversa na tela.
    let daTela: any[] = [];
    try {
      daTela = linhas(await this.db.execute(sql`delete from mister_tela where em < now() - interval '30 days' returning id`));
    } catch (e: any) {
      if (e?.code !== '42P01') throw e;
    }
    return semTexto.length + fora.length + enviadas.length + daTela.length;
  }

  /**
   * H3 (mig 574): o texto das mensagens do Mister que a pessoa citou ao responder (até `CITADAS_NO_BLOCO`), da mais antiga
   * para a mais nova. Só a que foi mandada a ESTE telefone, desta empresa, para esta pessoa (ou sem pessoa), da loja dela
   * (ou sem loja) e depois da ligação de agora (ERR-647, como a memória); 30 dias no máximo. A leitura que falha não segura a
   * resposta: volta vazia (V3). Quem chama aplica a régua dos valores e do PIN de agora (V126).
   */
  async citadas(
    quem: { tenantId: string; colaboradorId: string; presa: string | null },
    telefone: string,
    wamids: ReadonlyArray<string | null | undefined>,
  ): Promise<{ quando: string; texto: string }[]> {
    const ids = [...new Set(wamids.filter((w): w is string => typeof w === 'string' && w.length > 0))].slice(0, CITADAS_NO_BLOCO);
    if (!ids.length) return [];
    const daTela = ids.map((i) => /^tela:([0-9a-f-]{36})$/i.exec(i)?.[1]).filter((i): i is string => !!i);
    if (daTela.length) return this.assuntosDaTela(quem, daTela);
    try {
      const lidas = linhas(
        await this.db.execute(sql`
          select e.texto, to_char(e.enviada_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
            from mister_enviada e
           where e.wamid in (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})
             and e.tenant_id = ${quem.tenantId}::uuid
             and e.telefone = ${soDigitos(telefone)}
             and (e.colaborador_id is null or e.colaborador_id = ${quem.colaboradorId}::uuid)
             and (e.unidade_id is null or ${quem.presa}::uuid is null or e.unidade_id = ${quem.presa}::uuid)
             and e.enviada_em > now() - interval '30 days'
             and e.enviada_em >= coalesce((select ligado_em from mister_vinculo where tenant_id = ${quem.tenantId}::uuid and colaborador_id = ${quem.colaboradorId}::uuid), 'infinity'::timestamptz)
           order by e.enviada_em
           limit ${CITADAS_NO_BLOCO}`),
      );
      return lidas.map((l) => ({ quando: String(l.quando ?? ''), texto: String(l.texto ?? '') }));
    } catch (e: any) {
      if (e?.code !== '42P01' && e?.code !== '42703') this.logger.warn(`mister: a mensagem citada não foi lida, a resposta vai sem ela (${e?.code ?? 'sem código'})`);
      return [];
    }
  }
}
