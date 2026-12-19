import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { baseDoApp } from '../vagas/pagina-para-o-robo';
import { registrarEventoDaAdmissao, type VinculoDaAdmissao } from './comum/itens-da-admissao';
import {
  mandarAoTrabalhador,
  type DepsDoEnvio,
  type ParteDaMensagem,
  type ResultadoDoEnvio,
} from './comum/mensagem-ao-trabalhador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LINK SEGURO DA ADMISSÃO (frente 2 da contratação; protótipo, aba Admissão, linhas 2299–2301 e 2639–2745). A pessoa não tem
// login: o link com um código de 32 letras (`randomBytes(24)` em base64url) é a única chave. No banco fica só o sha256 do
// código (`admissao.link_hash`, índice único); vale 7 dias. Link novo troca o hash — o anterior morre na hora — e a página
// nova começa em branco (nada do que já foi mandado volta à página).

export const VALIDADE_DO_LINK_DIAS = 7;

/** Um código novo: 24 bytes aleatórios = 32 letras em base64url. */
export function novoCodigo(): string {
  return randomBytes(24).toString('base64url');
}

/** O que fica no banco: o sha256 do código, em hexadecimal (64 letras). */
export function hashDoCodigo(codigo: string): string {
  return createHash('sha256').update(String(codigo)).digest('hex');
}

/** O código tem a forma do que o Regem gera (32 letras base64url). Outro formato nem consulta o banco. */
export function codigoTemFormato(codigo: unknown): codigo is string {
  return typeof codigo === 'string' && /^[A-Za-z0-9_-]{32}$/.test(codigo);
}

/** O endereço da página: `${APP_URL}/a/<código>` (a mesma origem das outras páginas públicas — `baseDoApp`). */
export function linkDaAdmissao(codigo: string): string {
  return `${baseDoApp()}/a/${codigo}`;
}

/** O nome do contrato na mensagem e no histórico. */
export function nomeDoVinculo(v: VinculoDaAdmissao): string {
  return v === 'intermitente' ? 'intermitente' : v === 'clt_12x36' ? 'CLT 12x36' : 'CLT 5x2';
}

/** "27/01" — o dia de um instante no fuso da operação. */
export function diaMes(instante: Date): string {
  const d = dataNoFuso(instante);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

/**
 * As 3 partes da mensagem do link (literais do protótipo). Na CLT a 2ª parte não pede a chave Pix (o salário sai pela folha
 * da contabilidade). Nunca leva CPF, documento nem chave.
 */
export function partesDoLink(p: {
  primeiroNome: string | null;
  loja: string;
  funcao: string;
  vinculo: VinculoDaAdmissao;
  venceEm: Date;
  link: string;
}): ParteDaMensagem[] {
  const nome = p.primeiroNome ? `, ${p.primeiroNome}` : '';
  const funcao = String(p.funcao ?? '').trim().toLocaleLowerCase('pt-BR') || 'colaborador';
  const pede =
    p.vinculo === 'intermitente'
      ? 'mande seus dados, um documento com foto e a sua chave Pix'
      : 'mande seus dados e um documento com foto';
  return [
    { texto: `Boa notícia${nome}! A ${p.loja} vai contratar você como ${funcao}, no contrato ${nomeDoVinculo(p.vinculo)}.` },
    {
      texto: `Para a admissão, ${pede} por este link seguro. Ele vale até ${diaMes(p.venceEm)}:`,
      link: { url: p.link, rotulo: 'Abrir o link seguro' },
    },
    { texto: 'Por segurança, não mande documento, CPF nem foto por aqui: só pelo link.' },
  ];
}

/** O nome que a pessoa vê da loja: o nome público do cardápio (o da loja vence o da empresa), senão a loja, senão a empresa. */
export async function nomeDaLoja(conn: any, tenantId: string, unidadeId: string | null): Promise<string> {
  const r: any = await conn.execute(sql`
    select coalesce(
             nullif(btrim((select c.nome_publico from cardapio_config c
                            where c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${unidadeId}::uuid limit 1)), ''),
             nullif(btrim((select c.nome_publico from cardapio_config c
                            where c.tenant_id = ${tenantId}::uuid and c.unidade_id is null limit 1)), ''),
             nullif(btrim((select u.nome from unidade u where u.id = ${unidadeId}::uuid and u.tenant_id = ${tenantId}::uuid)), ''),
             nullif(btrim((select e.nome from empresa e where e.id = ${tenantId}::uuid)), ''),
             'a loja') as nome`);
  return String((r.rows ?? r)[0]?.nome ?? 'a loja');
}

/** O que cada resultado vira no histórico da admissão (linguagem de dono; nunca o telefone). */
export function eventoDoEnvio(resultado: ResultadoDoEnvio, nome: string): string {
  switch (resultado) {
    case 'enviado':
      return `Link seguro mandado ao WhatsApp de ${nome}`;
    case 'fora_da_janela':
      return `O link não saiu pelo WhatsApp da loja: ${nome} não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.`;
    case 'equipe_na_conversa':
      return `O link não saiu pelo WhatsApp da loja: a equipe está na conversa com ${nome}. Mande pelo seu WhatsApp.`;
    case 'sem_telefone':
      return 'O link não saiu: a ficha não tem um celular que sirva.';
    default:
      return 'O link não saiu: o WhatsApp da loja não respondeu. Mande de novo ou pelo seu WhatsApp.';
  }
}

/**
 * Manda o link ao trabalhador DEPOIS do commit (rede nunca entre `begin` e `commit` — V167). A vez é reservada numa gravação
 * condicional ANTES do envio (o `link_enviado_em` nulo daquele hash vira o agora — V141/V151): o duplo toque, ou um link
 * trocado no meio, não manda duas vezes. Depois grava o `link_envio` (e o `link_enviado_em` só no `enviado`) e o evento —
 * sempre presos ao MESMO hash (o link trocado no meio não recebe o resultado do anterior). Sem a vez: `resultado` nulo.
 * Nunca lança: a falha do envio vira `falhou`, e a falha da gravação depois do envio vai ao log.
 */
export async function mandarLinkDaAdmissao(
  deps: DepsDoEnvio,
  a: { tenantId: string; admissaoId: string; hash: string; telefone: string | null; nome: string; partes: ParteDaMensagem[] },
): Promise<{ resultado: ResultadoDoEnvio | null; waMe: string | null }> {
  const reserva: any = await deps.db.execute(sql`
    update admissao set link_enviado_em = clock_timestamp()
     where id = ${a.admissaoId}::uuid and tenant_id = ${a.tenantId}::uuid and link_hash = ${a.hash}
       and link_enviado_em is null and link_envio is null and situacao <> 'encerrada'
    returning id`);
  if (!(reserva.rows ?? reserva).length) return { resultado: null, waMe: null };
  const { resultado, waMe } = await mandarAoTrabalhador(deps, a.tenantId, a.telefone, a.partes);
  try {
    await deps.db.transaction(async (tx: any) => {
      const g: any = await tx.execute(sql`
        update admissao
           set link_envio = ${resultado},
               link_enviado_em = ${resultado === 'enviado' ? sql`link_enviado_em` : sql`null`}
         where id = ${a.admissaoId}::uuid and tenant_id = ${a.tenantId}::uuid and link_hash = ${a.hash}
        returning id`);
      if ((g.rows ?? g).length)
        await registrarEventoDaAdmissao(tx, a.tenantId, a.admissaoId, resultado === 'enviado' ? 'link_enviado' : 'link_nao_saiu', eventoDoEnvio(resultado, a.nome));
    });
  } catch (e: any) {
    deps.log?.error(`Admissão ${a.admissaoId}: o resultado do envio do link (${resultado}) não ficou gravado — ${e?.code ?? e?.message ?? e}`);
  }
  return { resultado, waMe };
}
