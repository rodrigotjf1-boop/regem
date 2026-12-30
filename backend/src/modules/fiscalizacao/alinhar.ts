import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor, nomeDoAutor as nomeEscrito } from '../../common/autor-da-acao';
import { somarDias } from '../../common/data';
import { feriadosDaLoja } from '../../common/dia-util';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { pararOsLinks } from '../pacote-contador/pacote.arquivo-do-papel';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { CasoDoBanco, lerCasos, lerPontos } from './casos.leitura';
import { Autor, anotar, linhas, lojasVisiveis, nomeDoAutor, type Executor } from './fiscalizacao.comum';
import { momentoSeguro, orgaoPeloNome, soArruma, type Momento } from './fiscalizacao.regras';
import { tirarDaLista } from './na-lista-da-loja';
import { lerAjustes } from './os-ajustes';
import { QUE_DA_PASTA } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VENCIMENTOS E FISCALIZAÇÃO DIZEM SEMPRE A MESMA DATA (V74). O papel mora em `vencimento_papel`, e a lista de lá, o aviso e o Mister leem as duas colunas
// dele: o dia em que vence e a folga. Aqui essas duas colunas recebem a conta da peça: o último dia do papel, e quantos dias antes é o dia seguro.
//
// E o contrário também: o que alguém muda em Vencimentos (a data, a ficha lida pelo leitor, a defesa entregue, o papel apagado) chega ao caso, na mesma
// transação. As quatro funções de baixo são chamadas de lá. Com a peça desligada elas saem na primeira linha: Vencimentos fica como sempre foi.
//
// ⚠️ Nada aqui importa um serviço de Vencimentos: é ele que importa daqui.

const autorDe = (u: AuthUser): Autor => ({ tenantId: u.tenantId, colaboradorId: idDoAutor(u), categoria: u.categoria, nome: nomeEscrito(u) });

/** A data e a folga do papel, pela conta da peça. O que a loja tem de arrumar não é a validade do papel. */
export function noPapel(c: CasoDoBanco): { venceEm: string | null; folgaDias: number | null } {
  if (soArruma(c) || !c.ultimo || !c.seguro) return { venceEm: null, folgaDias: c.folgaDias };
  return { venceEm: c.ultimo.dia, folgaDias: diasAntes(c.seguro, c.ultimo) };
}
const diasAntes = (seguro: Momento, ultimo: Momento): number => Math.min(365, Math.max(0, diasEntre(seguro.dia, ultimo.dia)));

/**
 * O dia seguro de um auto que ainda está sendo lido: a conta é a daqui, a mesma que vale depois de guardar. O papel que já está na lista traz de lá quem
 * responde e a hora do prazo. `null` = a peça está desligada, e vale a folga de Vencimentos.
 */
export async function diaSeguroDoAuto(
  ex: Executor,
  tenantId: string,
  lojaId: string,
  lido: { ultimoDia: string; chegou: string | null; papelId: string | null },
  agora = new Date(),
): Promise<{ diaSeguro: string; folgaDias: number } | null> {
  if (!fiscalizacaoLigada()) return null;
  const folga = await lerAjustes(ex, tenantId);
  const lojas = lido.papelId ? await lojasVisiveis(ex, { tenantId, categoria: 'presidente' }, null) : [];
  const caso = lido.papelId ? (await lerCasos(ex, tenantId, { lojas, folga, agora, id: lido.papelId })).casos[0] : undefined;
  const daHora = caso?.ultimo?.dia === lido.ultimoDia ? caso : undefined;
  const ultimo: Momento = { dia: lido.ultimoDia, hora: daHora?.ultimo?.hora ?? null };
  const feriados = await feriadosDaLoja(ex, tenantId, lojaId, somarDias(lido.ultimoDia, -60), lido.ultimoDia);
  const seguro = momentoSeguro(
    { responde: caso?.responde ?? 'advogado', recebidoDia: lido.chegou ?? caso?.recebidoDia ?? null, recebidoHora: daHora?.recebidoHora ?? null, prazo: { ate: lido.ultimoDia } },
    ultimo,
    folga,
    feriados,
  );
  return seguro && { diaSeguro: seguro.dia, folgaDias: diasAntes(seguro, ultimo) };
}

/**
 * Acerta os papéis de fiscal da empresa que ainda pedem resposta (ou um só). Quem mudou no meio fica para a próxima volta: a gravação confere o que foi
 * lido. Devolve os papéis que mudaram.
 */
export async function alinharAsDatas(ex: Executor, tenantId: string, agora: Date, papelId?: string): Promise<string[]> {
  const lojas = await lojasVisiveis(ex, { tenantId, categoria: 'presidente' }, null);
  const { casos } = await lerCasos(ex, tenantId, { lojas, folga: await lerAjustes(ex, tenantId), agora, ...(papelId ? { id: papelId } : {}) });
  const abertos = casos.filter((c) => c.papel === 'papel' && !c.encerrado).sort((a, b) => ((a.papelId as string) < (b.papelId as string) ? -1 : 1));
  const mudaram: string[] = [];
  for (const c of abertos) {
    const novo = noPapel(c);
    if (novo.venceEm === c.venceEm && novo.folgaDias === c.folgaDias) continue;
    const [l] = linhas(
      await ex.execute(sql`
        update vencimento_papel set vence_em = ${novo.venceEm}::date, folga_dias = ${novo.folgaDias}::int, atualizado_em = clock_timestamp()
         where id = ${c.papelId}::uuid and tenant_id = ${tenantId}::uuid and encerrado_em is null and apagado_em is null
           and vence_em is not distinct from ${c.venceEm}::date and folga_dias = ${c.folgaDias}::int
        returning id`),
    );
    if (!l) continue;
    mudaram.push(c.papelId as string);
    // O gatilho da ficha escreve "Data escolhida por uma pessoa" quando o dia muda; quem mudou foi a conta.
    if (novo.venceEm && novo.venceEm !== c.venceEm) {
      await ex.execute(sql`update vencimento_data set conta = 'Pela conta da Fiscalização' where papel_id = ${c.papelId}::uuid and tenant_id = ${tenantId}::uuid and decide`);
    }
  }
  return mudaram;
}

/**
 * O nome da ação na trilha da empresa, que a gerência de qualquer loja também lê. O que fala de um auto (guardar, ler, mandar, encerrar, reabrir) leva a marca de
 * "só o presidente lê" (QF-11). Com a peça desligada, o nome é o de sempre.
 */
export function acaoDoPapelDeFiscal(acao: string, tipo?: unknown): string {
  const doFiscal = tipo === 'auto_infracao' || acao === 'vencimento.encerrou' || acao === 'vencimento.reabriu';
  return doFiscal && fiscalizacaoLigada() ? SO_O_PRESIDENTE_LE + acao : acao;
}

/** A linha do caso deste papel; nasce agora quando ninguém tinha mexido ainda. */
async function oCaso(tx: Executor, quem: Autor, papelId: string): Promise<{ id: string } | null> {
  const ja = async () => linhas(await tx.execute(sql`select id::text as id from fiscalizacao_caso where papel_id = ${papelId}::uuid and tenant_id = ${quem.tenantId}::uuid for update`))[0] ?? null;
  const lida = await ja();
  if (lida) return lida;
  await tx.execute(sql`
    insert into fiscalizacao_caso (id, tenant_id, unidade_id, papel_id, versao, criado_por, criado_por_nome)
    select p.id, p.tenant_id, p.unidade_id, p.id, 0, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)} from vencimento_papel p
     where p.id = ${papelId}::uuid and p.tenant_id = ${quem.tenantId}::uuid and p.tipo = 'auto_infracao'
    on conflict do nothing`);
  return ja();
}
async function mudarOCaso(tx: Executor, tenantId: string, id: string, campos: readonly SQL[]): Promise<void> {
  await tx.execute(sql`
    update fiscalizacao_caso set ${sql.join([...campos, sql`versao = versao + 1`, sql`atualizado_em = clock_timestamp()`], sql`, `)} where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
}

/**
 * O papel foi guardado, ou a ficha dele foi conferida (Vencimentos e o leitor). O caso que esperava na caixa passa a ser deste papel, e o que a pessoa conferiu
 * na ficha vale daqui em diante: o dia em que chegou e o prazo. A ficha vazia não apaga o que já disseram. Devolve as datas que ficaram no papel, para quem
 * guardou dizer a mesma coisa que a lista; `null` = a peça está desligada.
 */
export async function aFichaMudou(tx: Executor, user: AuthUser, papelId: string, agora = new Date()): Promise<{ venceEm: string | null; folgaDias: number } | null> {
  if (!fiscalizacaoLigada()) return null;
  const quem = autorDe(user);
  const ligou =
    linhas(
      await tx.execute(sql`
        update fiscalizacao_caso set papel_id = ${papelId}::uuid
         where not exists (select 1 from fiscalizacao_caso o where o.papel_id = ${papelId}::uuid)
           and id = (select f.id from fiscalizacao_caso f
                       join vencimento_mandado w on w.id = f.mandado_id and w.tenant_id = f.tenant_id
                       left join vencimento_mandado j on j.id = w.junto_de and j.tenant_id = f.tenant_id
                      where f.tenant_id = ${quem.tenantId}::uuid and f.papel_id is null and not f.sem_papel and coalesce(w.papel_id, j.papel_id) = ${papelId}::uuid
                      order by f.criado_em, f.id limit 1)
        returning id`),
    ).length > 0;
  const [f] = linhas(
    await tx.execute(sql`
      select f.id::text as id, f.orgao, f.rodada, f.recebido_dia::text as "recebidoDia", f.prazo_unidade as "prazoUnidade", x.campos
        from fiscalizacao_caso f left join vencimento_ficha x on x.papel_id = f.papel_id
       where f.papel_id = ${papelId}::uuid and f.tenant_id = ${quem.tenantId}::uuid for update of f`),
  );
  if (f) {
    const parte = (chave: string): Record<string, any> => (Array.isArray(f.campos) ? f.campos.find((x: any) => x?.chave === chave)?.partes : null) ?? {};
    const campos: SQL[] = [];
    if (Number(f.rodada) === 0) {
      const dia = parte('ciencia').dia;
      // O mesmo dia: fica a hora que a loja disse.
      if (dia && f.recebidoDia && dia !== f.recebidoDia) campos.push(sql`recebido_dia = null, recebido_hora = null`);
      if (f.prazoUnidade && (parte('prazo').ate || parte('prazo').quantos)) campos.push(sql`prazo_unidade = null, prazo_quantos = null, prazo_ate = null`);
      const orgao = orgaoPeloNome(parte('orgao').nome);
      if (ligou && f.orgao && orgao && orgao !== 'outro' && orgao !== f.orgao) campos.push(sql`orgao = null, orgao_nome = null`);
    }
    if (campos.length || ligou) await mudarOCaso(tx, quem.tenantId, f.id, campos);
    if (ligou) await anotar(tx, quem, { casoId: f.id }, 'conferiu');
  }
  await alinharAsDatas(tx, quem.tenantId, agora, papelId);
  const [p] = linhas(await tx.execute(sql`select vence_em::text as "venceEm", folga_dias as "folgaDias" from vencimento_papel where id = ${papelId}::uuid and tenant_id = ${quem.tenantId}::uuid`));
  return p ? { venceEm: p.venceEm ?? null, folgaDias: Number(p.folgaDias) || 0 } : null;
}

/** A data do papel foi mudada à mão em Vencimentos: é ela que vale. A folga de lá volta à conta daqui. */
export async function aDataMudou(tx: Executor, user: AuthUser, papelId: string, antes: string | null, depois: string | null, agora = new Date()): Promise<void> {
  if (!fiscalizacaoLigada()) return;
  const quem = autorDe(user);
  if (antes !== depois) {
    const [f] = linhas(await tx.execute(sql`select id::text as id from fiscalizacao_caso where papel_id = ${papelId}::uuid and tenant_id = ${quem.tenantId}::uuid for update`));
    if (f) {
      await mudarOCaso(tx, quem.tenantId, f.id, [sql`prazo_unidade = ${depois ? 'data' : null}, prazo_quantos = null, prazo_ate = ${depois}::date`]);
      await anotar(tx, quem, { casoId: f.id }, 'mudou', { detalhe: { campos: ['prazo'], onde: 'vencimentos' } });
    }
  }
  await alinharAsDatas(tx, quem.tenantId, agora, papelId);
}

/**
 * O papel foi apagado em Vencimentos. O caso some com ele, e o que ainda faltava arrumar sai da lista da loja, com as tarefas. O que já foi feito fica. A pasta some junto,
 * e o link dela deixa de abrir.
 */
export async function oPapelSaiu(tx: Executor, user: AuthUser, papelId: string): Promise<void> {
  if (!fiscalizacaoLigada()) return;
  const quem = autorDe(user);
  const pontos = await lerPontos(tx, quem.tenantId, sql`x.caso_id = (select f.id from fiscalizacao_caso f where f.papel_id = ${papelId}::uuid and f.tenant_id = ${quem.tenantId}::uuid)`);
  await tirarDaLista(tx, quem, pontos.filter((p) => !p.feitoDia));
  await pararOsLinks(tx, quem.tenantId, QUE_DA_PASTA, sql`
    select e.id from fiscalizacao_pasta_envio e join fiscalizacao_caso f on f.id = e.caso_id and f.tenant_id = e.tenant_id where e.tenant_id = ${quem.tenantId}::uuid and f.papel_id = ${papelId}::uuid`);
}

/**
 * A defesa entregue, a multa paga ou o "desfazer", pela tela de Vencimentos. O caso anda junto, e o que se desfazia por aqui não vale mais: a pilha de
 * passos é da tela de cá.
 */
export async function oEncerramentoMudou(tx: Executor, user: AuthUser, papelId: string, e: { como: string; dia: string; protocolo: string | null } | null, agora = new Date()): Promise<void> {
  if (!fiscalizacaoLigada()) return;
  const quem = autorDe(user);
  const f = await oCaso(tx, quem, papelId);
  if (f) {
    await mudarOCaso(tx, quem.tenantId, f.id, [sql`passos = '[]'::jsonb, entregue_por = null, decisao = null, decisao_dia = null, decisao_centavos = null`]);
    if (e) await anotar(tx, quem, { casoId: f.id }, 'entregou', { dia: e.dia, detalhe: { como: e.como, protocolo: e.protocolo, onde: 'vencimentos' } });
    else await anotar(tx, quem, { casoId: f.id }, 'desfez', { detalhe: { passo: 'protocolo', onde: 'vencimentos' } });
  }
  await alinharAsDatas(tx, quem.tenantId, agora, papelId);
}
