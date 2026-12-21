import { sql } from 'drizzle-orm';
import { dataNoFuso, hojeISO, horaNoFuso } from '../../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE FALTA PARA A PESSOA TRABALHAR (frente 2 da contratação, migs 582 a 585; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Admissão", aprovado pelo dono em 18/12/2026).
//
// UMA régua só (V74): a lista dos itens, o estado de cada um e a conta de "pronta para trabalhar" saem daqui — a gaveta de
// Pessoas › Contratação › Admissões mostra o que a rota devolve (a tela NÃO calcula) e a Escala lê o sinal
// `colaborador_regra_trabalho.admissao_pendente` que `recalcularAdmissao` grava. Todo caminho que muda um item (o link
// respondido, a conferência do documento e da chave Pix, o ASO, o contrato anexado ou assinado, o recibo do eSocial, o
// encerramento) chama `recalcularAdmissao` NA MESMA TRANSAÇÃO da mudança.
//
// Os 7 itens (o protótipo, "O que falta para trabalhar"): dados do eSocial, documento com foto, chave Pix conferida (só no
// intermitente: o salário da CLT sai pela folha da contabilidade — decisão desta frente), exame admissional (ASO) "apto",
// contrato assinado, registro no eSocial com o recibo e a declaração do vale-transporte (vai no envelope do contrato).
// "Pronta" = todos feitos e nenhum bloqueio. O 1º turno só sai pronta (CI-20; Portaria Consolidada MTE 1/2025, arts. 12 e
// 13, I: o registro no eSocial até a véspera do início).
//
// Estados (a legenda do protótipo: "✓ feito … falta ! trava o 1º turno · espera outro passo"):
//   feito  — pronto;  falta — a loja ou a pessoa tem algo a fazer agora;  trava — sem ele o 1º turno não sai e já pede ação;
//   espera — depende de outro passo antes.

export type CodigoDoItem = 'dados' | 'documento' | 'pix' | 'aso' | 'contrato' | 'esocial' | 'vt';
export type EstadoDoItem = 'feito' | 'falta' | 'trava' | 'espera';
export type VinculoDaAdmissao = 'intermitente' | 'clt_12x36' | 'clt_5x2';
export type BloqueioDaAdmissao = 'idade' | 'aso_inapto' | null;

export const TITULO_DO_ITEM: Record<CodigoDoItem, string> = {
  dados: 'Dados do eSocial',
  documento: 'Documento com foto',
  pix: 'Chave Pix conferida',
  aso: 'Exame admissional (ASO) "apto"',
  contrato: 'Contrato assinado',
  esocial: 'Registro no eSocial, com o recibo',
  vt: 'Declaração do vale-transporte',
};

export const ORDEM_DOS_ITENS: CodigoDoItem[] = ['dados', 'documento', 'pix', 'aso', 'contrato', 'esocial', 'vt'];

/** Os itens que valem para o vínculo (a chave Pix só no intermitente). */
export function itensDoVinculo(vinculo: VinculoDaAdmissao): CodigoDoItem[] {
  return ORDEM_DOS_ITENS.filter((c) => c !== 'pix' || vinculo === 'intermitente');
}

export interface ItemCalculado {
  codigo: CodigoDoItem;
  titulo: string;
  estado: EstadoDoItem;
  detalhe: string;
}

/** Tudo o que a conta precisa, lido do banco por `lerFotoDaAdmissao` (ou montado no teste). Datas = instantes ISO. */
export interface FotoDaAdmissao {
  vinculo: VinculoDaAdmissao;
  situacao: 'em_andamento' | 'pronta' | 'encerrada';
  primeiroNome: string | null;
  linkVenceEm: string | null;
  linkEnviadoEm: string | null;
  linkEnvio: string | null;
  linkAbertoEm: string | null;
  dadosRecebidosEm: string | null;
  /** Quantos arquivos do documento com foto (frente e verso) estão valendo. */
  fotosDoDocumento: number;
  documentoConferencia: 'ok' | 'recusado' | null;
  documentoConferidoEm: string | null;
  temChavePix: boolean;
  pixConferencia: 'ok' | 'recusado' | null;
  pixConferidoEm: string | null;
  asoResultado: 'apto' | 'inapto' | null;
  /** A data do exame (YYYY-MM-DD). */
  asoData: string | null;
  /** O envelope VIVO do contrato (tipo `admissao`), ou nulo. */
  contrato: { modo: 'papel' | 'eletronico'; situacao: string; feitoEm: string | null } | null;
  /** O S-2200 aceito em produção (pelo Regem ou lançado à mão), ou nulo. */
  esocialAceitoEm: string | null;
  vtQuer: boolean | null;
  vtMeios: string[] | null;
  menor18: boolean;
  vagaPede18: boolean;
}

export interface ContaDaAdmissao {
  itens: ItemCalculado[];
  total: number;
  faltam: number;
  pronta: boolean;
  bloqueio: BloqueioDaAdmissao;
  /** O próximo passo em poucas palavras ("conferir o documento e a chave Pix"), para a linha da lista. Nulo quando pronta. */
  proximo: string | null;
  linkVencido: boolean;
}

const dia = (iso: string | null): string => {
  if (!iso) return '';
  const d = String(iso).length <= 10 ? String(iso) : dataNoFuso(new Date(iso));
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
};
const hora = (iso: string | null): string => (iso ? horaNoFuso(new Date(iso)) : '');
const ou = (nome: string | null, padrao: string): string => (nome && nome.trim() ? nome.trim() : padrao);

/** O link venceu sem os dados (a gaveta mostra "Mandar um link novo"; a lista, a situação "Link vencido"). */
export function linkVenceuSemResposta(f: Pick<FotoDaAdmissao, 'linkVenceEm' | 'dadosRecebidosEm'>, agora: Date): boolean {
  return !f.dadosRecebidosEm && !!f.linkVenceEm && new Date(f.linkVenceEm).getTime() <= agora.getTime();
}

/** O CONTRATO conta como assinado: o papel anexado ou o PDF assinado pela internet. */
export function contratoFeito(c: FotoDaAdmissao['contrato']): boolean {
  return !!c && (c.situacao === 'anexado' || c.situacao === 'assinado');
}

/**
 * A CONTA (pura): o estado de cada item, quantos faltam, se está pronta e o próximo passo. Os textos saem literais do
 * protótipo, com o primeiro nome da pessoa quando ele tem ("A Carla ainda não abriu").
 */
export function contaDaAdmissao(f: FotoDaAdmissao, agora: Date = new Date()): ContaDaAdmissao {
  const nome = ou(f.primeiroNome, 'A pessoa');
  const vencido = linkVenceuSemResposta(f, agora);
  const temDados = !!f.dadosRecebidosEm;
  const docOk = f.documentoConferencia === 'ok';
  const pixOk = f.vinculo !== 'intermitente' || f.pixConferencia === 'ok';
  const contratoOk = contratoFeito(f.contrato);
  const itens: ItemCalculado[] = [];
  const por = (codigo: CodigoDoItem, estado: EstadoDoItem, detalhe: string) =>
    itens.push({ codigo, titulo: TITULO_DO_ITEM[codigo], estado, detalhe });

  for (const codigo of itensDoVinculo(f.vinculo)) {
    switch (codigo) {
      case 'dados':
        if (temDados) por(codigo, 'feito', `Recebidos pelo link em ${dia(f.dadosRecebidosEm)}, às ${hora(f.dadosRecebidosEm)}.`);
        else if (vencido) por(codigo, 'trava', `O link venceu em ${dia(f.linkVenceEm)} sem resposta. Nada anda sem os dados.`);
        else if (f.linkAbertoEm) por(codigo, 'falta', `${nome} abriu o link e ainda não mandou os dados.`);
        else if (f.linkEnvio === 'enviado' && f.linkEnviadoEm)
          por(codigo, 'falta', `O link seguro foi ao WhatsApp às ${hora(f.linkEnviadoEm)}. ${nome} ainda não abriu.`);
        else if (f.linkVenceEm)
          por(codigo, 'falta', 'O link está pronto, mas não saiu pelo WhatsApp da loja: mande pelo seu WhatsApp ou mande de novo.');
        else por(codigo, 'falta', 'O link seguro ainda não foi mandado.');
        break;
      case 'documento':
        if (docOk) por(codigo, 'feito', `Conferido em ${dia(f.documentoConferidoEm)}.`);
        else if (!temDados) por(codigo, 'espera', 'Vem pelo mesmo link: RG ou CNH (a carteira de motorista), frente e verso.');
        else if (f.documentoConferencia === 'recusado')
          por(codigo, 'falta', 'Não bateu na conferência: peça fotos novas com um link novo.');
        else
          por(
            codigo,
            'falta',
            `Chegaram ${f.fotosDoDocumento} ${f.fotosDoDocumento === 1 ? 'foto' : 'fotos'}. Confira se o rosto e o nome batem.`,
          );
        break;
      case 'pix':
        if (f.pixConferencia === 'ok') por(codigo, 'feito', `Do CPF da pessoa; conferida em ${dia(f.pixConferidoEm)}.`);
        else if (!temDados || !f.temChavePix) por(codigo, 'espera', 'Vem pelo mesmo link. Tem de ser do CPF da pessoa.');
        else if (f.pixConferencia === 'recusado')
          por(codigo, 'falta', 'Não é dela: peça outra chave, do CPF da pessoa, com um link novo.');
        else
          por(
            codigo,
            'falta',
            'Informada. Confira no app do banco da loja, antes de confirmar qualquer Pix: o nome e os 6 dígitos visíveis do CPF têm de ser os da pessoa.',
          );
        break;
      case 'aso':
        if (f.asoResultado === 'apto') por(codigo, 'feito', `Exame em ${dia(f.asoData)}.`);
        else if (f.asoResultado === 'inapto')
          por(codigo, 'trava', `"Inapto" no exame de ${dia(f.asoData)}: as convocações ficam travadas.`);
        else por(codigo, 'trava', 'Marque o exame numa clínica; a loja paga. Sem "apto", o 1º turno não sai.');
        break;
      case 'contrato':
        if (contratoOk)
          por(
            codigo,
            'feito',
            f.contrato!.modo === 'papel'
              ? `Em ${dia(f.contrato!.feitoEm)}, no papel; a cópia está anexada.`
              : `Em ${dia(f.contrato!.feitoEm)}, pela internet; o PDF assinado está guardado.`,
          );
        else if (!temDados) por(codigo, 'espera', 'Sai quando os dados chegarem: ele leva o CPF e o endereço.');
        else if (!f.contrato) por(codigo, 'trava', 'Os dados chegaram: monte o envelope do contrato.');
        else if (f.contrato.situacao === 'enviado') por(codigo, 'trava', 'O link de assinatura foi enviado. Falta assinar.');
        else if (f.contrato.situacao === 'impresso') por(codigo, 'trava', 'Impresso. Falta anexar a cópia assinada.');
        else
          por(
            codigo,
            'trava',
            'O envelope está pronto: o contrato, a declaração do vale-transporte e, se a loja escreveu, o regulamento interno e o termo do uniforme; o termo de imagem e voz vai à parte.',
          );
        break;
      case 'esocial':
        if (f.esocialAceitoEm) por(codigo, 'feito', `Aceito em ${dia(f.esocialAceitoEm)}; o recibo está guardado.`);
        else if (temDados && docOk && pixOk)
          por(codigo, 'trava', 'Prazo: até a véspera do 1º turno. O envio e o recibo ficam no registro no eSocial.');
        else if (temDados) {
          const falta = [!docOk ? 'o documento' : null, !pixOk ? 'a chave' : null].filter(Boolean).join(' e ');
          por(codigo, 'espera', `Falta conferir ${falta}. Prazo: até a véspera do 1º turno.`);
        } else por(codigo, 'espera', 'Depois dos dados conferidos. Prazo: até a véspera do 1º turno.');
        break;
      case 'vt':
        if (contratoOk) por(codigo, 'feito', `Assinada em ${dia(f.contrato!.feitoEm)}, com o contrato.`);
        else if (!temDados) por(codigo, 'espera', 'Vai no envelope do contrato.');
        else if (f.vtQuer)
          por(
            codigo,
            'falta',
            `${nome} quer o vale${f.vtMeios?.length ? `: ${f.vtMeios.join(', ')}` : ''}. A declaração vai no envelope; o crédito sai no cartão de transporte antes de cada turno, nunca no Pix.`,
          );
        else por(codigo, 'falta', `${nome} não quer o vale. A declaração vai no envelope.`);
        break;
    }
  }

  const bloqueio: BloqueioDaAdmissao =
    f.menor18 && f.vagaPede18 ? 'idade' : f.asoResultado === 'inapto' ? 'aso_inapto' : null;
  const faltam = itens.filter((i) => i.estado !== 'feito').length;
  const pronta = f.situacao !== 'encerrada' && faltam === 0 && !bloqueio;
  return { itens, total: itens.length, faltam, pronta, bloqueio, proximo: pronta ? null : proximoPasso(itens, vencido), linkVencido: vencido };
}

function proximoPasso(itens: ItemCalculado[], vencido: boolean): string | null {
  const estado = (c: CodigoDoItem) => itens.find((i) => i.codigo === c)?.estado ?? 'feito';
  if (estado('dados') !== 'feito') return vencido ? 'mandar um link novo' : 'esperar os dados pelo link';
  const conferir = [estado('documento') === 'falta' ? 'o documento' : null, estado('pix') === 'falta' ? 'a chave Pix' : null].filter(
    Boolean,
  );
  if (conferir.length) return `conferir ${conferir.join(' e ')}`;
  if (estado('aso') !== 'feito') return 'registrar o exame (ASO)';
  if (estado('contrato') !== 'feito') return 'assinar o contrato';
  if (estado('esocial') !== 'feito') return 'o registro no eSocial';
  return null;
}

/** Anos completos entre a data de nascimento e o dia (as duas YYYY-MM-DD, no dia civil — sem fuso). */
export function idadeEmAnos(nascimento: string, dia: string): number {
  const [an, mn, dn] = nascimento.slice(0, 10).split('-').map(Number);
  const [ah, mh, dh] = dia.slice(0, 10).split('-').map(Number);
  let anos = ah - an;
  if (mh < mn || (mh === mn && dh < dn)) anos -= 1;
  return anos;
}

/** "Menor de 18" no dia (o hoje da operação por padrão). Sem a data de nascimento: falso (não informado). */
export function menorDe18(nascimento: string | null | undefined, dia: string = hojeISO()): boolean {
  if (!nascimento || !/^\d{4}-\d{2}-\d{2}/.test(String(nascimento))) return false;
  return idadeEmAnos(String(nascimento), dia) < 18;
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: any): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

/**
 * Lê a foto da admissão para a conta. Com `travar`, a linha da admissão fica presa (`for update of a`) até o fim da transação:
 * quem chama `recalcularAdmissao` já está dentro dela. A junção confere a empresa nas duas pontas (V130).
 */
export async function lerFotoDaAdmissao(
  conn: any,
  tenantId: string,
  admissaoId: string,
  { travar = false }: { travar?: boolean } = {},
): Promise<(FotoDaAdmissao & { id: string; colaboradorId: string; nascimento: string | null; prontaEm: string | null }) | null> {
  const r = await conn.execute(sql`
    select a.id, a.colaborador_id, a.vinculo, a.situacao, a.pronta_em,
           a.link_vence_em, a.link_enviado_em, a.link_envio, a.link_aberto_em, a.dados_recebidos_em,
           a.documento_conferencia, a.documento_conferido_em, a.pix_conferencia, a.pix_conferido_em,
           a.aso_resultado, to_char(a.aso_data, 'YYYY-MM-DD') as aso_data,
           a.vt_quer, a.vt_meios, a.menor_18, a.vaga_pede_18,
           split_part(btrim(coalesce(dp.nome_social, dp.nome_civil, c.nome, '')), ' ', 1) as primeiro_nome,
           to_char(dp.data_nascimento, 'YYYY-MM-DD') as nascimento,
           (dp.pix_chave_cifrada is not null) as tem_chave_pix,
           (select count(*)::int from admissao_documento d
             where d.admissao_id = a.id and d.tenant_id = a.tenant_id
               and d.tipo in ('doc_frente', 'doc_verso') and d.substituido_em is null) as fotos,
           e.modo as env_modo, e.situacao as env_situacao, coalesce(e.assinado_em, e.anexado_em) as env_feito_em,
           s.aceito_em as esocial_aceito_em
      from admissao a
      join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
      left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
      left join lateral (
        select x.modo, x.situacao, x.assinado_em, x.anexado_em
          from contrato_envelope x
         where x.admissao_id = a.id and x.tenant_id = a.tenant_id and x.tipo = 'admissao'
           and x.situacao not in ('cancelado', 'vencido')
         order by x.created_at desc, x.id desc
         limit 1) e on true
      left join lateral (
        select coalesce(y.respondido_em, y.conferido_em, y.updated_at) as aceito_em
          from esocial_envio y
         where y.admissao_id = a.id and y.tenant_id = a.tenant_id and y.evento = 'S-2200'
           and y.ambiente = 'producao' and y.situacao = 'aceito'
         order by y.created_at desc, y.id desc
         limit 1) s on true
     where a.id = ${admissaoId}::uuid and a.tenant_id = ${tenantId}::uuid
     ${travar ? sql`for update of a` : sql``}`);
  const x = linhas(r)[0];
  if (!x) return null;
  return {
    id: String(x.id),
    colaboradorId: String(x.colaborador_id),
    nascimento: x.nascimento ?? null,
    prontaEm: iso(x.pronta_em),
    vinculo: x.vinculo,
    situacao: x.situacao,
    primeiroNome: x.primeiro_nome || null,
    linkVenceEm: iso(x.link_vence_em),
    linkEnviadoEm: iso(x.link_enviado_em),
    linkEnvio: x.link_envio ?? null,
    linkAbertoEm: iso(x.link_aberto_em),
    dadosRecebidosEm: iso(x.dados_recebidos_em),
    fotosDoDocumento: Number(x.fotos ?? 0),
    documentoConferencia: x.documento_conferencia ?? null,
    documentoConferidoEm: iso(x.documento_conferido_em),
    temChavePix: x.tem_chave_pix === true,
    pixConferencia: x.pix_conferencia ?? null,
    pixConferidoEm: iso(x.pix_conferido_em),
    asoResultado: x.aso_resultado ?? null,
    asoData: x.aso_data ?? null,
    contrato: x.env_situacao ? { modo: x.env_modo, situacao: x.env_situacao, feitoEm: iso(x.env_feito_em) } : null,
    esocialAceitoEm: iso(x.esocial_aceito_em),
    vtQuer: x.vt_quer ?? null,
    vtMeios: Array.isArray(x.vt_meios) ? x.vt_meios.map(String) : null,
    menor18: x.menor_18 === true,
    vagaPede18: x.vaga_pede_18 === true,
  };
}

export interface ResultadoDoRecalculo {
  conta: ContaDaAdmissao;
  /** A admissão ficou pronta AGORA (antes não estava). */
  ficouPronta: boolean;
  /** A marca "Menor de 18" passou a valer agora (vai à loja). */
  virouMenor: boolean;
}

/**
 * RECALCULA a admissão DENTRO da transação de quem mudou um item (tx = a transação): trava a linha, refaz a conta, grava
 * `situacao`/`pronta_em`/`menor_18` e o sinal que DESCE à loja (`colaborador_regra_trabalho.menor_18` e
 * `admissao_pendente`), com o histórico quando fica pronta ou quando a marca de menor vai à loja. Encerrada: só tira a
 * pendência (a pessoa fica inativa pelo encerramento). Nunca chama rede (V167). Admissão de outra empresa: nulo.
 */
export async function recalcularAdmissao(tx: any, tenantId: string, admissaoId: string): Promise<ResultadoDoRecalculo | null> {
  const f = await lerFotoDaAdmissao(tx, tenantId, admissaoId, { travar: true });
  if (!f) return null;
  const menor = menorDe18(f.nascimento);
  const foto: FotoDaAdmissao = { ...f, menor18: menor };
  const conta = contaDaAdmissao(foto);
  const encerrada = f.situacao === 'encerrada';
  const novaSituacao = encerrada ? 'encerrada' : conta.pronta ? 'pronta' : 'em_andamento';
  const ficouPronta = !encerrada && conta.pronta && f.situacao !== 'pronta';
  const virouMenor = menor && !f.menor18;
  await tx.execute(sql`
    update admissao
       set situacao = ${novaSituacao},
           pronta_em = ${encerrada ? sql`pronta_em` : conta.pronta ? sql`coalesce(pronta_em, clock_timestamp())` : sql`null`},
           menor_18 = ${menor}
     where id = ${admissaoId}::uuid and tenant_id = ${tenantId}::uuid
       and (situacao is distinct from ${novaSituacao}::text or menor_18 is distinct from ${menor}::boolean
            or (${novaSituacao}::text = 'pronta' and pronta_em is null)
            or (${novaSituacao}::text = 'em_andamento' and pronta_em is not null))`);
  // O sinal que desce à loja (mig 582): a Escala bloqueia a alocação com a admissão pendente e o menor no turno das 22h às 5h.
  // Só grava quando muda (o carimbo `updated_at` faz a linha descer — mig 577).
  const pendente = !encerrada && !conta.pronta;
  await tx.execute(sql`
    insert into colaborador_regra_trabalho (id, tenant_id, menor_18, admissao_pendente)
    values (${f.colaboradorId}::uuid, ${tenantId}::uuid, ${menor}, ${pendente})
    on conflict (id) do update
       set menor_18 = excluded.menor_18, admissao_pendente = excluded.admissao_pendente, updated_at = now()
     where colaborador_regra_trabalho.tenant_id = excluded.tenant_id
       and (colaborador_regra_trabalho.menor_18 is distinct from excluded.menor_18
            or colaborador_regra_trabalho.admissao_pendente is distinct from excluded.admissao_pendente)`);
  if (virouMenor)
    await registrarEventoDaAdmissao(tx, tenantId, admissaoId, 'menor_18', 'A marca "Menor de 18" foi para a loja');
  if (ficouPronta) await registrarEventoDaAdmissao(tx, tenantId, admissaoId, 'pronta', 'Pronta para trabalhar');
  return { conta, ficouPronta, virouMenor };
}

/** Uma linha do histórico da gaveta (sem os dígitos do CPF; até 500 letras). Ator nulo = o Regem ou a pessoa pelo link. */
export async function registrarEventoDaAdmissao(
  tx: any,
  tenantId: string,
  admissaoId: string,
  tipo: string,
  texto: string,
  ator: { id?: string | null; nome?: string | null } = {},
): Promise<void> {
  await tx.execute(sql`
    insert into admissao_evento (tenant_id, admissao_id, tipo, texto, ator_id, ator_nome)
    values (${tenantId}::uuid, ${admissaoId}::uuid, ${tipo}, ${String(texto).slice(0, 500)},
            ${ator.id ?? null}, ${ator.nome ?? null})`);
}
