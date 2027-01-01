import { createHash } from 'node:crypto';
import { BadGatewayException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../../common/data';
import { exigirBooleano } from '../../../common/exigir';
import { diaCurto } from '../../../common/horario-da-data';
import { instanteDeSaoPaulo } from '../../../common/pedido-agendado';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { googleNoAr } from '../../avaliacoes-resposta/google/google-config';
import { GoogleLigacaoService } from '../../avaliacoes-resposta/google/google-ligacao.service';
import { GoogleRecusou, type MotivoDoGoogle } from '../../avaliacoes-resposta/google/google-perfil';
import { conflito, linhas, listaPg, naoAchei, recusa, sqlInstante, UUID } from '../../compras-prontas/compras-prontas.comum';
import { IaDoDonoPinService } from '../../ia-do-dono/pin.service';
import { lerCorpo } from '../../mister/autorizacoes/comum';
import { RegemDaVitrineService } from '../regem-da-vitrine.service';
import type { Fato } from '../vitrine.contas';
import {
  comOGoogle, DIAS_CONFERINDO, DIAS_DE_GUARDA, ehItemDoGoogle, igual, lerOVisto, marcaDosDois, mudancaDe, proximaLeitura, seDeixaAssim, textoDoGoogle, textoDoRegem,
  type DoRegem, type ItemDoGoogle, type ItemQueSeDeixa, type MudancaNoGoogle, type NaoDaParaMudar, type VistoNoGoogle,
} from './o-que-o-google-mostra';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA NO GOOGLE, AO LADO DO CADASTRO (fase VI2, mig 669). Usa a MESMA ligação das avaliações (mig 647), e só lê e escreve três coisas do perfil: o horário,
// os feriados e o telefone.
//
// As regras: ler é da rotina (uma vez por mês, na semana do feriado e no dia seguinte a uma correção), e nunca de quem abre a tela; o que veio do Google sai
// em 30 dias; nada muda lá sem o PIN do presidente NAQUELA correção, com o antes e o depois na tela; e o que se leu numa página nunca entra no cadastro.
// O horário comparado é o da entrega, e o Google costuma mostrar o do balcão: os dois podem estar certos, e o presidente deixa a diferença como está.
// A falha daqui fica aqui: a ligação continua como estava, e as avaliações seguem sendo lidas.

const MIN = 60_000;
const DIA_MS = 24 * 60 * MIN;
/** A rotina olha cada loja uma vez por dia, de madrugada. Se o Google não respondeu, de hora em hora. */
const HORA_DA_CONFERENCIA = '05:00';
const DE_NOVO_EM_MS = 60 * MIN;
/** O que ficou "mandando" além disto é de um processo que morreu no meio: pode ter ido. */
const MANDANDO_NO_MAXIMO_MS = 10 * MIN;
const GUARDA_DAS_CORRECOES = 90;

const em = (ms: number): SQL => sql`${new Date(ms).toISOString()}::timestamptz`;
const amanhaCedo = (ms: number): number => (instanteDeSaoPaulo(`${somarDias(dataNoFuso(new Date(ms)), 1)}T${HORA_DA_CONFERENCIA}`) as Date).getTime();

const NOME: Readonly<Record<ItemDoGoogle, string>> = { horario: 'Horário da semana', feriado: 'Próximo feriado', telefone: 'Telefone' };
const NAO_DA: Readonly<Record<NaoDaParaMudar, string>> = {
  sem_cadastro: 'Falta preencher isto no Regem. Preencha antes de mandar ao Google.',
  sem_horario: 'O Google só aceita o feriado de quem já tem o horário da semana lá. Corrija o horário primeiro.',
  telefone: 'O telefone do cadastro não está inteiro, com o DDD. Arrume antes, em Configurações › Loja.',
};
const FRASE: Readonly<Record<MotivoDoGoogle, string>> = {
  esperando: 'O Google ainda não liberou o perfil das lojas para o Regem. Assim que liberar, dá para corrigir daqui.',
  acesso: 'O Google não deixou o Regem mexer neste perfil. Ligue de novo em Delivery › Avaliações, com a conta que administra a loja.',
  fora: 'O Google não respondeu agora. Nada mudou. Tente de novo em instantes.',
  incerta: 'O Google não respondeu depois de receber o pedido. Confiro amanhã se mudou.',
  sumiu: 'O Google não mostra mais este perfil. Confira se ele ainda existe e ligue de novo, em Delivery › Avaliações.',
  texto: 'O Google não aceitou esta mudança. Confira no Perfil da Empresa o que ele pede.',
};

export type SituacaoDaCorrecao = 'mandando' | 'mandada' | 'incerta' | 'recusada' | 'confirmada' | 'nao_mudou';
export type Correcao = { item: ItemDoGoogle; situacao: SituacaoDaCorrecao; dito: string; em: string; quem: string };
/** O que o presidente deixou como está, item a item: a marca dos dois lados, quem e quando. */
type Deixados = Partial<Record<ItemQueSeDeixa, { marca: string; por: string; em: string }>>;
export type NoGoogle = {
  /** `nao_ligada`: falta ligar a loja ao Google. `escolher`: falta dizer qual é o perfil. `caiu`: o Google não aceita mais o acesso. */
  situacao: 'nao_ligada' | 'escolher' | 'caiu' | 'ligada';
  lidaEm: string | null;
  falha: 'esperando' | 'acesso' | 'fora' | null;
  visto: VistoNoGoogle | null;
  correcoes: Correcao[];
  perfil: string | null;
  deixados: Deixados;
};
/** Uma correção pronta para mandar: o antes, o depois e o pedido. */
type Pronta = { perfil: string; acesso: string; regem: DoRegem; de: string | null; para: string; mudanca: MudancaNoGoogle; marca: string };

@Injectable()
export class GoogleDaVitrineService {
  private readonly log = new Logger('GoogleDaVitrine');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ligacao: GoogleLigacaoService,
    private readonly regem: RegemDaVitrineService,
    private readonly pin: IaDoDonoPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── o que já se leu, para o cartão ─────────────────────────────────────

  /** O estado de cada loja. Nada vai ao Google por aqui. `null` = a peça está desligada, e o cartão é o de sempre. */
  async dasLojas(tenantId: string, lojas: readonly string[], agora = Date.now()): Promise<Map<string, NoGoogle> | null> {
    if (!googleNoAr()) return null;
    const [estado, correcoes] = await Promise.all([
      this.db.execute(sql`
        select l.id::text as id, g.situacao, g.perfil, a.visto, a.falha, a.deixados, ${sqlInstante(sql`a.lida_em`)} as "lidaEm", a.lida_em >= ${em(agora - DIAS_DE_GUARDA * DIA_MS)} as vale
          from unidade l
          left join avaliacao_google g on g.unidade_id = l.id and g.tenant_id = l.tenant_id
          left join assistente_google a on a.unidade_id = g.unidade_id and a.tenant_id = g.tenant_id and a.perfil = g.perfil
         where l.tenant_id = ${tenantId}::uuid and l.id = any(${listaPg(lojas)}::uuid[])`),
      this.db.execute(sql`
        select distinct on (k.unidade_id, k.item) k.unidade_id::text as loja, k.item, k.situacao, k.dito, ${sqlInstante(sql`k.criado_em`)} as em, c.nome as quem
          from assistente_google_correcao k left join colaborador c on c.id = k.por and c.tenant_id = k.tenant_id
         where k.tenant_id = ${tenantId}::uuid and k.unidade_id = any(${listaPg(lojas)}::uuid[]) and k.criado_em >= ${em(agora - DIAS_DE_GUARDA * DIA_MS)}
         order by k.unidade_id, k.item, k.criado_em desc`),
    ]);
    const dela = linhas(correcoes);
    return new Map(
      linhas(estado).map((l) => [
        l.id as string,
        {
          situacao: l.situacao ?? 'nao_ligada', falha: l.falha ?? null, lidaEm: l.vale ? l.lidaEm : null, visto: l.vale ? (l.visto as VistoNoGoogle) : null,
          correcoes: dela.filter((k) => k.loja === l.id).map((k) => ({ item: k.item, situacao: k.situacao, dito: k.dito, em: k.em, quem: k.quem ?? 'Quem já saiu' })),
          perfil: l.perfil ?? null, deixados: (l.deixados as Deixados) ?? {},
        },
      ]),
    );
  }

  /**
   * O cartão com o lado do Google. A diferença que o presidente deixou como está sai da conta, enquanto os dois lados forem os mesmos. A que ele ainda
   * pode deixar leva a marca do que está na tela: é com ela que a porta confere se continua igual.
   */
  aoLado(u: AuthUser, fatos: readonly Fato[], r: DoRegem, n: NoGoogle): (Fato & { marca?: string })[] {
    if (!n.visto || !n.perfil) return [...fatos];
    return comOGoogle(fatos, r, n.visto).map((f) => {
      const marca = seDeixaAssim(f.item) && f.google !== undefined ? marcaDosDois(n.perfil!, f.item, r, n.visto!) : null;
      if (!marca) return f;
      const d = n.deixados[f.item as ItemQueSeDeixa];
      if (d?.marca !== marca) return u.categoria === 'presidente' ? { ...f, marca } : f;
      const quem = d.por === u.colaboradorId ? 'Você' : 'O presidente';
      return { ...f, deixado: true, nota: `${quem} deixou assim em ${diaCurto(dataNoFuso(new Date(d.em)))}: no Google está o horário do balcão.` };
    });
  }

  /** Quando a loja volta a ser lida. Quem ainda não foi lida é hoje. */
  proxima(n: Pick<NoGoogle, 'lidaEm' | 'correcoes'>, feriado: string | null, hoje: string): { dia: string; porFeriado: boolean } {
    if (!n.lidaEm) return { dia: hoje, porFeriado: false };
    const aberta = n.correcoes.filter((k) => k.situacao === 'mandada' || k.situacao === 'incerta').map((k) => dataNoFuso(new Date(k.em))).sort().pop() ?? null;
    const p = proximaLeitura(dataNoFuso(new Date(n.lidaEm)), feriado, aberta);
    return { dia: p.dia < hoje ? hoje : p.dia, porFeriado: p.porque === 'feriado' };
  }

  // ─── a leitura ──────────────────────────────────────────────────────────

  /** As lojas cuja vez chegou, da que espera há mais tempo para a que espera há menos. */
  async aVez(agora: number, limite: number, soDaEmpresa?: string): Promise<{ tenantId: string; lojaId: string }[]> {
    return linhas(
      await this.db.execute(sql`
        select g.tenant_id::text as "tenantId", g.unidade_id::text as "lojaId"
          from avaliacao_google g join unidade l on l.id = g.unidade_id and l.deleted_at is null
          left join assistente_google a on a.unidade_id = g.unidade_id
         where g.situacao = 'ligada' and g.perfil is not null and (a.unidade_id is null or a.avaliar_em <= ${em(agora)} or a.perfil <> g.perfil)
               ${soDaEmpresa ? sql`and g.tenant_id = ${soDaEmpresa}::uuid` : sql``}
         order by a.avaliar_em nulls first, g.unidade_id limit ${limite}`),
    );
  }

  /** Olha uma loja e, se for o dia, lê o Google. `true` = leu. A vez é reservada no banco: duas instâncias não leem a mesma loja (V151). */
  async olhar(tenantId: string, lojaId: string, agora = Date.now()): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`
        insert into assistente_google as a (unidade_id, tenant_id, perfil, avaliar_em)
        select g.unidade_id, g.tenant_id, g.perfil, ${em(agora + DE_NOVO_EM_MS)} from avaliacao_google g
         where g.unidade_id = ${lojaId}::uuid and g.tenant_id = ${tenantId}::uuid and g.situacao = 'ligada' and g.perfil is not null
        on conflict (unidade_id) do update
           set avaliar_em = excluded.avaliar_em, perfil = excluded.perfil, falha = case when a.perfil = excluded.perfil then a.falha end,
               visto = case when a.perfil = excluded.perfil then a.visto end, lida_em = case when a.perfil = excluded.perfil then a.lida_em end,
               deixados = case when a.perfil = excluded.perfil then a.deixados else '{}' end
         where a.avaliar_em <= ${em(agora)} or a.perfil <> excluded.perfil
        returning a.perfil, ${sqlInstante(sql`a.lida_em`)} as "lidaEm"`),
    );
    if (!l) return false;
    const hoje = dataNoFuso(new Date(agora));
    const lado = await this.ladoDoRegem(tenantId, lojaId, hoje);
    const [aberta] = linhas(
      await this.db.execute(sql`
        select ${sqlInstante(sql`max(criado_em)`)} as em from assistente_google_correcao
         where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and situacao in ('mandada', 'incerta')`),
    );
    const lida = l.lidaEm ? dataNoFuso(new Date(l.lidaEm)) : null;
    const chegou = !lida || proximaLeitura(lida, lado?.feriado ?? null, aberta?.em ? dataNoFuso(new Date(aberta.em)) : null).dia <= hoje;
    if (!lado || !chegou) {
      await this.db.execute(sql`update assistente_google set avaliar_em = ${em(amanhaCedo(agora))} where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and perfil = ${l.perfil}`);
      return false;
    }
    try {
      const { lido } = await this.lerLa(tenantId, lojaId, l.perfil);
      await this.guardar(tenantId, lojaId, l.perfil, lido.visto, agora);
      return true;
    } catch (e) {
      if (e instanceof GoogleRecusou) await this.anotarFalha(tenantId, lojaId, l.perfil, e.motivo);
      throw e;
    }
  }

  private async ladoDoRegem(tenantId: string, lojaId: string, hoje: string): Promise<{ regem: DoRegem; feriado: string | null } | null> {
    const c = await this.regem.cardapioDaLoja(tenantId, lojaId);
    return c ? this.regem.daLoja(tenantId, c, '', hoje) : null;
  }

  private async lerLa(tenantId: string, lojaId: string, perfil: string) {
    const [g] = linhas(
      await this.db.execute(sql`select acesso_cifrado as acesso from avaliacao_google where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'ligada' and perfil = ${perfil}`),
    );
    if (!g) throw new GoogleRecusou('acesso', null, 'DESLIGADO');
    const acesso = await this.ligacao.renovar(g.acesso);
    const lido = lerOVisto(await this.ligacao.google.mostrado(acesso, perfil));
    if (!lido) throw new GoogleRecusou('fora');
    return { acesso, lido };
  }

  /** Guarda a leitura e confere as correções de dias anteriores. O perfil trocado no meio, ou desligado, não grava nada. */
  private async guardar(tenantId: string, lojaId: string, perfil: string, visto: VistoNoGoogle, agora: number): Promise<void> {
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const gravou = linhas(
          await tx.execute(sql`
            insert into assistente_google as a (unidade_id, tenant_id, perfil, visto, lida_em, avaliar_em, falha)
            select g.unidade_id, g.tenant_id, g.perfil, ${JSON.stringify(visto)}::jsonb, ${em(agora)}, ${em(amanhaCedo(agora))}, null from avaliacao_google g
             where g.unidade_id = ${lojaId}::uuid and g.tenant_id = ${tenantId}::uuid and g.perfil = ${perfil}
            on conflict (unidade_id) do update
               set perfil = excluded.perfil, visto = excluded.visto, lida_em = excluded.lida_em, avaliar_em = excluded.avaliar_em, falha = null,
                   deixados = case when a.perfil = excluded.perfil then a.deixados else '{}' end
            returning a.unidade_id`),
        );
        if (!gravou.length) return;
        // A de hoje não prova nada: o Google leva horas para publicar.
        const abertas = linhas(
          await tx.execute(sql`
            select id::text as id, item, para, ${sqlInstante(sql`criado_em`)} as em from assistente_google_correcao
             where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and situacao in ('mandada', 'incerta') for update`),
        );
        const hoje = dataNoFuso(new Date(agora));
        for (const k of abertas) {
          const dia = dataNoFuso(new Date(k.em));
          if (dia >= hoje) continue;
          const pegou = igual(k.item, k.para as DoRegem, visto);
          if (!pegou && visto.pendente.includes(k.item) && hoje < somarDias(dia, DIAS_CONFERINDO)) continue;
          await tx.execute(sql`update assistente_google_correcao set situacao = ${pegou ? 'confirmada' : 'nao_mudou'}, conferida_em = ${em(agora)} where id = ${k.id}::uuid`);
        }
      }),
    );
  }

  private async anotarFalha(tenantId: string, lojaId: string, perfil: string, motivo: MotivoDoGoogle): Promise<void> {
    const falha = motivo === 'esperando' || motivo === 'acesso' ? motivo : 'fora';
    await this.db.execute(sql`update assistente_google set falha = ${falha} where unidade_id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and perfil = ${perfil}`);
  }

  /** O que tem prazo para sair. Não depende de chave nenhuma: a guarda de 30 dias é regra do Google. O que se deixou como está fica: não é dele. */
  async limpar(agora: number, soDaEmpresa?: string): Promise<void> {
    const da = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    await this.db.execute(sql`update assistente_google set visto = null, lida_em = null where lida_em < ${em(agora - DIAS_DE_GUARDA * DIA_MS)} ${da}`);
    await this.db.execute(sql`update assistente_google_correcao set situacao = 'incerta' where situacao = 'mandando' and criado_em < ${em(agora - MANDANDO_NO_MAXIMO_MS)} ${da}`);
    await this.db.execute(sql`delete from assistente_google_correcao where criado_em < ${em(agora - GUARDA_DAS_CORRECOES * DIA_MS)} ${da}`);
  }

  // ─── deixar como está ───────────────────────────────────────────────────

  /**
   * A diferença que é de propósito: no Google, o horário do balcão; no cadastro, o da entrega. Nada muda lá nem aqui, e por isso não pede o PIN: só para de
   * contar como diferença, até um dos dois mudar. Com `deixar: false`, volta a contar.
   */
  async deixar(u: AuthUser, dto: unknown, agora = Date.now()) {
    const d = lerCorpo(dto, ['unidadeId', 'item', 'deixar', 'marca']);
    const deixar = exigirBooleano(d.deixar, 'Deixar assim');
    const { loja, item } = await this.oPedido(u, d);
    if (!seDeixaAssim(item)) throw recusa('O telefone não dá para deixar assim: quem liga para o número errado fala com outra pessoa.', 'ITEM_INVALIDO');
    const lado = deixar ? await this.ladoDoRegem(u.tenantId, loja.id, dataNoFuso(new Date(agora))) : null;
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [a] = linhas(
          await tx.execute(sql`
            select a.perfil, a.deixados, case when a.lida_em >= ${em(agora - DIAS_DE_GUARDA * DIA_MS)} then a.visto end as visto
              from assistente_google a join avaliacao_google g on g.unidade_id = a.unidade_id and g.tenant_id = a.tenant_id and g.perfil = a.perfil
             where a.unidade_id = ${loja.id}::uuid and a.tenant_id = ${u.tenantId}::uuid for update of a`),
        );
        const antes: string | null = (a?.deixados as Deixados | undefined)?.[item]?.marca ?? null;
        const marca = deixar && lado && a?.visto ? marcaDosDois(a.perfil, item, lado.regem, a.visto as VistoNoGoogle) : null;
        if (deixar && (!marca || d.marca !== marca)) throw conflito('O horário ou o que o Google mostra mudou desde que você abriu. Confira de novo.', 'MUDOU');
        if (antes === marca) return { item, deixado: deixar, mudou: false };
        const novo = JSON.stringify({ marca, por: u.colaboradorId ?? null, em: new Date(agora).toISOString() });
        await tx.execute(sql`
          update assistente_google set deixados = ${deixar ? sql`deixados || jsonb_build_object(${item}::text, ${novo}::jsonb)` : sql`deixados - ${item}::text`}
           where unidade_id = ${loja.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        // O que o Google mostra não entra na trilha: ele tem prazo para sair, e a trilha não sai.
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: u.tenantId, unidadeId: loja.id, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'cardapio',
          acao: deixar ? 'assistentes_google_deixado' : 'assistentes_google_comparado', detalhe: { item, ...(lado ? { noRegem: textoDoRegem(item, lado.regem) } : {}) },
          origem: 'web', entidadeTipo: 'assistentes_de_ia', entidadeId: loja.id,
        });
        return { item, deixado: deixar, mudou: true };
      }),
    );
  }

  // ─── corrigir lá ────────────────────────────────────────────────────────

  /** O antes e o depois, lidos agora, e o Google dizendo que aceitaria. Nada muda. */
  async previa(u: AuthUser, dto: unknown, agora = Date.now()) {
    const d = lerCorpo(dto, ['unidadeId', 'item']);
    const { loja, item } = await this.oPedido(u, d);
    const p = await this.preparar(u.tenantId, loja, item, agora, true);
    await this.naTela(() => this.ligacao.google.mudar(p.acesso, p.perfil, p.mudanca.mascara, p.mudanca.corpo, true));
    return { item, nome: NOME[item], unidadeId: loja.id, loja: loja.nome, de: p.de, para: p.para, marca: p.marca, pin: await this.pin.pagina(u) };
  }

  /**
   * Manda UMA correção ao Google. A chave nasce na tela: a mesma tentativa, repetida pela rede, devolve o que a primeira fez. O antes e o depois são lidos de
   * novo: se não são mais os que a pessoa viu, ela vê de novo.
   */
  async corrigir(u: AuthUser, dto: unknown, agora = Date.now()) {
    const d = lerCorpo(dto, ['chave', 'unidadeId', 'item', 'marca', 'pin']);
    if (typeof d.chave !== 'string' || !UUID.test(d.chave)) throw recusa('Abra a correção de novo.', 'FALTA_A_CHAVE');
    const { loja, item } = await this.oPedido(u, d);
    const antes = await this.aMesma(u.tenantId, d.chave, loja.id, item);
    if (antes) return antes;
    const p = await this.preparar(u.tenantId, loja, item, agora, false);
    if (d.marca !== p.marca) throw conflito('O horário, o telefone ou o que o Google mostra mudou desde que você abriu. Confira de novo.', 'MUDOU', { de: p.de, para: p.para });
    await this.pin.conferir(u, d.pin, 'corrigir no Google');

    const nova = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const feita = linhas(
          await tx.execute(sql`
            insert into assistente_google_correcao (id, tenant_id, unidade_id, item, dito, para, por)
            values (${d.chave}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${item}, ${p.para.slice(0, 600)}, ${JSON.stringify(p.regem)}::jsonb, ${u.colaboradorId}::uuid)
            on conflict do nothing returning id`),
        );
        // O que estava no Google não entra na trilha: o que se leu dele tem prazo para sair, e a trilha não sai.
        if (feita.length)
          await this.auditoria.registrarNaTransacao(tx, {
            tenantId: u.tenantId, unidadeId: loja.id, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'cardapio', acao: 'assistentes_google_corrigido',
            detalhe: { item, para: p.para }, origem: 'web', entidadeTipo: 'assistentes_de_ia', entidadeId: d.chave,
          });
        return feita.length > 0;
      }),
    );
    if (!nova) {
      const outra = await this.aMesma(u.tenantId, d.chave, loja.id, item);
      if (outra) return outra;
      throw conflito('Já há uma correção deste item indo para o Google. Espere um instante.', 'JA_ESTA_INDO');
    }

    let motivo: MotivoDoGoogle | null = null;
    try {
      await this.ligacao.google.mudar(p.acesso, p.perfil, p.mudanca.mascara, p.mudanca.corpo, false);
    } catch (e) {
      // Um erro que não é dele aconteceu depois de gravar "mandando": o pedido pode ter saído.
      motivo = e instanceof GoogleRecusou ? e.motivo : 'incerta';
      this.log.warn(`uma correção não foi confirmada na hora: ${e instanceof GoogleRecusou ? e.message : 'erro daqui'}`);
    }
    const situacao: SituacaoDaCorrecao = motivo === null ? 'mandada' : motivo === 'incerta' ? 'incerta' : 'recusada';
    await this.db.execute(sql`
      update assistente_google_correcao set situacao = ${situacao}, motivo = ${situacao === 'recusada' ? motivo : null} where id = ${d.chave}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'mandando'`);
    return this.resposta(d.chave, situacao, motivo, false);
  }

  private resposta(id: string, situacao: SituacaoDaCorrecao, motivo: MotivoDoGoogle | null, repetido: boolean) {
    const mensagem =
      situacao === 'mandada' ? 'Mandado ao Google. Confiro amanhã se mudou.'
      : situacao === 'incerta' || situacao === 'mandando' ? FRASE.incerta
      : situacao === 'recusada' ? FRASE[motivo ?? 'fora']
      : situacao === 'confirmada' ? 'O Google já mostra a correção.'
      : 'O Google recebeu, mas ainda mostra o de antes.';
    return { id, situacao, mensagem, repetido };
  }

  /** O que esta chave já fez. A chave de outra correção não serve para esta (V149). */
  private async aMesma(tenantId: string, chave: string, lojaId: string, item: ItemDoGoogle) {
    const [k] = linhas(
      await this.db.execute(sql`select tenant_id::text as tenant, unidade_id::text as loja, item, situacao, motivo from assistente_google_correcao where id = ${chave}::uuid`),
    );
    if (!k) return null;
    if (k.tenant !== tenantId || k.loja !== lojaId || k.item !== item) throw conflito('Esta correção já foi usada para outra coisa. Abra de novo.', 'CHAVE_USADA');
    return this.resposta(chave, k.situacao, k.motivo ?? null, true);
  }

  private async oPedido(u: AuthUser, d: Record<string, any>): Promise<{ loja: { id: string; nome: string }; item: ItemDoGoogle }> {
    if (!ehItemDoGoogle(d.item)) throw recusa('Escolha o que corrigir.', 'ITEM_INVALIDO');
    if (!googleNoAr()) throw conflito(FRASE.esperando, 'GOOGLE_ESPERANDO');
    const [loja] =
      typeof d.unidadeId === 'string' && UUID.test(d.unidadeId)
        ? linhas(await this.db.execute(sql`select id::text as id, nome from unidade where id = ${d.unidadeId}::uuid and tenant_id = ${u.tenantId}::uuid and deleted_at is null`))
        : [];
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return { loja, item: d.item };
  }

  /** Lê o cadastro e o Google agora, e monta o pedido. Recusa tudo o que já dá para saber que não vai dar certo. */
  private async preparar(tenantId: string, loja: { id: string; nome: string }, item: ItemDoGoogle, agora: number, guardar: boolean): Promise<Pronta> {
    const [g] = linhas(await this.db.execute(sql`select situacao, perfil from avaliacao_google where unidade_id = ${loja.id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (g?.situacao === 'caiu') throw conflito(FRASE.acesso, 'GOOGLE_CAIU');
    if (g?.situacao !== 'ligada' || !g.perfil) throw conflito(`Ligue a ${loja.nome} ao Google antes, em Delivery › Avaliações.`, 'GOOGLE_DESLIGADO');
    const lado = await this.ladoDoRegem(tenantId, loja.id, dataNoFuso(new Date(agora)));
    if (!lado) throw conflito('Esta loja não tem um cardápio digital ligado para comparar.', 'SEM_CARDAPIO');
    const para = textoDoRegem(item, lado.regem);
    if (para === null) throw conflito(NAO_DA.sem_cadastro, 'SEM_CADASTRO');
    const { acesso, lido } = await this.naTela(() => this.lerLa(tenantId, loja.id, g.perfil));
    if (guardar) await this.guardar(tenantId, loja.id, g.perfil, lido.visto, agora);
    if (igual(item, lado.regem, lido.visto)) throw conflito('O Google já mostra o mesmo que o seu cadastro.', 'JA_ESTA_IGUAL');
    const mudanca = mudancaDe(item, lado.regem, lido.visto, lido.antes);
    if (typeof mudanca === 'string') throw conflito(NAO_DA[mudanca], mudanca.toUpperCase());
    const de = textoDoGoogle(item, lado.regem, lido.visto);
    const marca = createHash('sha256').update(JSON.stringify([g.perfil, item, de, mudanca])).digest('hex').slice(0, 32);
    return { perfil: g.perfil, acesso, regem: lado.regem, de, para, mudanca, marca };
  }

  /** A recusa do Google vira a frase da tela. Nada é anotado na ligação: quem diz que ela caiu é a leitura das avaliações. */
  private async naTela<T>(fazer: () => Promise<T>): Promise<T> {
    try {
      return await fazer();
    } catch (e) {
      if (!(e instanceof GoogleRecusou)) throw e;
      this.log.warn(`uma loja: ${e.message}`);
      if (e.motivo === 'fora' || e.motivo === 'incerta') throw new BadGatewayException({ message: FRASE.fora, code: 'GOOGLE_FORA' });
      throw conflito(FRASE[e.motivo], { esperando: 'GOOGLE_ESPERANDO', acesso: 'GOOGLE_RECUSOU', sumiu: 'GOOGLE_SUMIU', texto: 'GOOGLE_NAO_ACEITA' }[e.motivo]);
    }
  }
}
