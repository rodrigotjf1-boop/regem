import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { exigirBooleano } from '../../common/exigir';
import { cmpVersao } from '../edge/versao';
import { saudeDoLojista, verificacoesDaSaude, type VerificacaoDaSaude } from './saude-do-servidor';
import { validadeDoServidor } from './validade-do-servidor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VÁRIAS ATIVAÇÕES POR EMPRESA — UMA POR SERVIDOR DE LOJA (lateral da auditoria do Edge, R1 do prompt único, frente C,
// 04/12/2026). A instalação do servidor da 2ª loja ganhou a ativação dela (antes derrubava o servidor da 1ª). Os leitores e os
// escritores que ainda tratavam "a" ativação da empresa (`order by criado_em desc limit 1`, V33) passam por aqui:
//  • o que é da EMPRESA (a trava da instalação, o método e o app autenticador) vale em TODAS as ativações dela, gravado numa
//    instrução só e sob a trava da empresa — a mesma da instalação, que cria a ativação nova copiando esses valores (V24);
//  • o que é de UM SERVIDOR (a validade, a versão, a saúde, o "online") vem da ativação da máquina dele e do `edge_status` dele.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A loja do pedido como o banco a aceita: vazia = nenhuma; texto que não é UUID = a loja inexistente (nunca 500 no cast). */
export function lojaDoFiltro(unidadeId: string | null | undefined): string | null {
  const u = String(unidadeId ?? '').trim();
  if (!u) return null;
  return UUID.test(u) ? u : '00000000-0000-0000-0000-000000000000';
}

/**
 * O servidor e o `edge_status` DA MÁQUINA de cada ativação `a` (precisa do apelido `a` na consulta):
 *  • `m`: o `servidor_local` de loja (nunca a credencial de integração) com o fingerprint dela — a loja do servidor;
 *  • `h`: o último `edge_status` que a máquina mandou (o fingerprint da batida, ou o equipamento dela).
 * A empresa vale de reserva SÓ quando ela tem esta ativação e nenhuma outra — o caso de antes, inclusive o vínculo antigo
 * pelo nome do PC. Ativação sem máquina numa empresa com outras: sem status (nunca o servidor de outra loja).
 */
export const MAQUINA_DA_ATIVACAO = sql.raw(`
  left join lateral (
    select eq.id, eq.unidade_id from equipamento eq
     where eq.tenant_id = a.tenant_id and eq.tipo = 'servidor_local' and eq.integrador is null
       and a.device_fingerprint is not null and eq.fingerprint = a.device_fingerprint
     order by eq.ativo desc, eq.last_push_ts desc nulls last, eq.created_at desc
     limit 1
  ) m on true
  left join lateral (
    select es.* from edge_status es
     where es.tenant_id = a.tenant_id
       and ((a.device_fingerprint is not null
             and (es.fingerprint = a.device_fingerprint
                  or exists (select 1 from equipamento eq2
                              where eq2.id = es.equipamento_id and eq2.fingerprint = a.device_fingerprint)))
            or not exists (select 1 from ativacao o where o.tenant_id = a.tenant_id and o.id <> a.id))
     order by case when a.device_fingerprint is not null
                    and (es.fingerprint = a.device_fingerprint
                         or exists (select 1 from equipamento eq3
                                     where eq3.id = es.equipamento_id and eq3.fingerprint = a.device_fingerprint))
                   then 0 else 1 end,
              es.recebido_em desc
     limit 1
  ) h on true`);

export type ServidorDaEmpresa = {
  ativacaoId: string;
  status: string;
  travaAtiva: boolean;
  metodo: string | null;
  temTotp: boolean;
  instalado: boolean;
  ativacaoAte: any;
  contaAte: any;
  unidadeId: string | null;
  versao: string | null;
  ultimoSync: any;
  discoLivreMb: any;
  saude: any;
  recebidoEm: any;
  online: boolean;
};

/**
 * Uma linha por ativação da empresa, cada uma com o servidor e o status DA MÁQUINA dela. Com a loja: só as do servidor dela e
 * as sem loja (V4 — o servidor antigo da rede, a ativação ainda sem máquina), a da loja primeiro. Sem a loja: todas.
 */
export async function servidoresDaEmpresa(
  db: any,
  tenantId: string,
  opts: { unidadeId?: string | null; soAtivadas?: boolean } = {},
): Promise<ServidorDaEmpresa[]> {
  const uni = lojaDoFiltro(opts.unidadeId);
  const soAtivadas = !!opts.soAtivadas;
  const r: any = await db.execute(sql`
    select a.id as "ativacaoId", a.status,
           a.reauth_ativo as "travaAtiva", a.reauth_metodo as "metodo",
           (a.reauth_totp_secret is not null) as "temTotp",
           (a.device_fingerprint is not null) as "instalado",
           a.validade_ate as "ativacaoAte",
           (select emp.trial_ate from empresa emp where emp.id = a.tenant_id) as "contaAte",
           coalesce(m.unidade_id, h.unidade_id) as "unidadeId",
           h.versao, h.ultimo_sync as "ultimoSync", h.disco_livre_mb as "discoLivreMb", h.saude,
           h.recebido_em as "recebidoEm",
           (h.recebido_em is not null and h.recebido_em > now() - interval '5 minutes') as "online"
      from ativacao a
      ${MAQUINA_DA_ATIVACAO}
     where a.tenant_id = ${tenantId}::uuid
       and (${soAtivadas}::boolean = false or a.status = 'ativado')
       and (${uni}::uuid is null
            or coalesce(m.unidade_id, h.unidade_id) = ${uni}::uuid
            or coalesce(m.unidade_id, h.unidade_id) is null)
     order by case when coalesce(m.unidade_id, h.unidade_id) = ${uni}::uuid then 0 else 1 end,
              (a.device_fingerprint is not null) desc,
              a.criado_em desc`);
  return (r.rows ?? r) as ServidorDaEmpresa[];
}

const instanteMs = (v: any): number => {
  const t = v == null ? NaN : new Date(v).getTime();
  return Number.isFinite(t) ? t : -Infinity;
};

/** O peso de cada verificação que pede atenção na escolha do servidor (maior = pior). Sem medição vale 1. */
const PESO_DA_ATENCAO: Record<VerificacaoDaSaude['nome'], number> = {
  'Servidor online': 8,
  Manutenção: 4,
  Backup: 2,
  'Espaço livre': 2,
};

/**
 * O quanto o servidor pede atenção na tela "Servidor local" (maior = pior), pelas MESMAS verificações que a tela mostra
 * (`verificacoesDaSaude`, EDGE-R1-104 — antes o disco abaixo de 2 GB e a cópia com mais de 48 h não contavam): cada uma que pede
 * atenção soma o peso dela (offline 8, manutenção 4, backup 2, espaço livre 2) e cada uma sem medição soma 1. Não instalado: -1.
 */
export function gravidadeDoServidor(l: ServidorDaEmpresa, agoraMs = Date.now()): number {
  if (!l?.instalado) return -1;
  const medidoEm = l.saude?.fimDeCicloEm ?? (l.recebidoEm ? new Date(l.recebidoEm).toISOString() : null);
  const s = saudeDoLojista(l.saude, l.discoLivreMb, { medidoEm, agoraMs });
  let g = 0;
  for (const v of verificacoesDaSaude({ ...s, online: !!l.online }, agoraMs)) {
    if (v.estado === 'atencao') g += PESO_DA_ATENCAO[v.nome];
    else if (v.estado === 'sem_medicao') g += 1;
  }
  return g;
}

/**
 * Qual servidor a tela mostra numa linha só (não há protótipo de "uma linha por loja"): a loja em uso → o servidor dela (a
 * consulta já pôs primeiro); sem a loja (o presidente na rede, a loja única) → o que mais pede atenção; empate: o há mais
 * tempo sem notícia.
 */
export function servidorParaATela(linhas: ServidorDaEmpresa[], comLoja: boolean, agoraMs = Date.now()): ServidorDaEmpresa | null {
  if (!linhas.length) return null;
  if (comLoja) return linhas[0];
  let pior = linhas[0];
  for (const l of linhas.slice(1)) {
    const g = gravidadeDoServidor(l, agoraMs) - gravidadeDoServidor(pior, agoraMs);
    if (g > 0 || (g === 0 && l.instalado && instanteMs(l.recebidoEm) < instanteMs(pior.recebidoEm))) pior = l;
  }
  return pior;
}

/**
 * O servidor que o Mister mostra no "o que vence": o da loja em uso; sem a loja, o pior — a licença que vence primeiro (sem
 * prazo é a melhor) e, no empate, a versão mais velha. Só os instalados.
 */
export function servidorParaOVencimento(linhas: ServidorDaEmpresa[], comLoja: boolean): ServidorDaEmpresa | null {
  const instalados = linhas.filter((l) => l.instalado);
  if (!instalados.length) return null;
  if (comLoja) return instalados[0];
  const validade = (l: ServidorDaEmpresa) => validadeDoServidor(l.ativacaoAte, l.contaAte)?.getTime() ?? Infinity;
  return [...instalados].sort((x, y) => validade(x) - validade(y) || cmpVersao(String(x.versao ?? '0'), String(y.versao ?? '0')))[0];
}

/**
 * A trava da instalação (anti-clone) é da EMPRESA: o console (`distribuicao/licencas/:tenantId/trava`) e a frota
 * (`ativacao/:id/reauth`) gravam a MESMA coisa, em todas as ativações dela. O app autenticador como método só com o segredo em
 * todas — senão a loja sem ele se trancaria fora. Liga/desliga obrigatório (V15: o corpo vazio desligava a trava).
 * `aoGravar` roda na mesma transação (a auditoria do console junto do efeito).
 */
export async function gravarTravaDaEmpresa(
  db: any,
  tenantId: string,
  dto: { ativo?: unknown; metodo?: unknown },
  aoGravar?: (tx: any, r: { reauthAtivo: boolean; reauthMetodo: string; ativacoes: number }) => Promise<void>,
): Promise<{ id: string; reauthAtivo: boolean; reauthMetodo: string; ativacoes: number }> {
  const ativo = exigirBooleano(dto?.ativo, 'ativo');
  const metodo = dto?.metodo === 'totp' ? 'totp' : 'email';
  return db.transaction(async (tx: any) => {
    await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for update`);
    const c: any = await tx.execute(sql`
      select count(*)::int as n, count(*) filter (where reauth_totp_secret is null)::int as "semTotp"
        from ativacao where tenant_id = ${tenantId}::uuid`);
    const conta = (c.rows ?? c)[0] ?? { n: 0, semTotp: 0 };
    if (!Number(conta.n)) throw new NotFoundException('Loja sem ativação (edge nunca instalado).');
    if (metodo === 'totp' && Number(conta.semTotp) > 0) {
      throw new BadRequestException('Configure o app autenticador (QR) antes de escolher esse método.');
    }
    const r: any = await tx.execute(sql`
      update ativacao set reauth_ativo = ${ativo}, reauth_metodo = ${metodo}, atualizado_em = now()
       where tenant_id = ${tenantId}::uuid
      returning id, reauth_ativo as "reauthAtivo", reauth_metodo as "reauthMetodo"`);
    const linhas = r.rows ?? r;
    const feito = { id: linhas[0].id, reauthAtivo: !!linhas[0].reauthAtivo, reauthMetodo: String(linhas[0].reauthMetodo), ativacoes: linhas.length };
    if (aoGravar) await aoGravar(tx, feito);
    return feito;
  });
}

/**
 * "Liberar máquina" do console: solta SÓ a máquina pedida (`ativacaoId`), nunca todas as da empresa (isso desligava o
 * anti-clone das outras lojas). Sem o pedido, solta a única máquina vinculada; com mais de uma, recusa (409) dizendo quais —
 * o console ainda não tem a escolha da máquina (sem protótipo). `aoGravar` roda na mesma transação.
 */
export async function liberarMaquinaDaEmpresa(
  db: any,
  tenantId: string,
  dto: Record<string, unknown> | null | undefined,
  aoGravar?: (tx: any, ativacaoId: string | null) => Promise<void>,
): Promise<{ ok: true; ativacaoId: string | null }> {
  const corpo = dto && typeof dto === 'object' ? dto : {};
  const extras = Object.keys(corpo).filter((k) => k !== 'ativacaoId');
  if (extras.length) throw new BadRequestException(`Campo não aceito: ${extras.join(', ')}.`);
  const bruto = corpo.ativacaoId;
  const pedida = bruto === undefined || bruto === null || bruto === '' ? null : String(bruto);
  if (pedida && !UUID.test(pedida)) throw new BadRequestException('Informe a ativação (ativacaoId) da máquina a liberar.');
  return db.transaction(async (tx: any) => {
    await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for update`);
    const r: any = await tx.execute(sql`
      select a.id, (a.device_fingerprint is not null) as "temMaquina", u.nome as loja
        from ativacao a
        left join lateral (
          select eq.unidade_id from equipamento eq
           where eq.tenant_id = a.tenant_id and eq.tipo = 'servidor_local' and eq.integrador is null
             and a.device_fingerprint is not null and eq.fingerprint = a.device_fingerprint
           order by eq.ativo desc, eq.last_push_ts desc nulls last, eq.created_at desc
           limit 1
        ) m on true
        left join unidade u on u.id = m.unidade_id
       where a.tenant_id = ${tenantId}::uuid
       order by a.criado_em`);
    const linhas: { id: string; temMaquina: boolean; loja: string | null }[] = r.rows ?? r;
    if (!linhas.length) throw new NotFoundException('Loja sem ativação (edge nunca instalado).');
    let alvo: string | null;
    if (pedida) {
      if (!linhas.some((l) => l.id === pedida)) throw new NotFoundException('Esta ativação não é desta empresa.');
      alvo = pedida;
    } else {
      const comMaquina = linhas.filter((l) => l.temMaquina);
      if (comMaquina.length > 1) {
        const lojas = comMaquina.map((l) => l.loja ?? 'sem loja').join(', ');
        throw new ConflictException(
          `Esta empresa tem servidor em ${comMaquina.length} máquinas (${lojas}): informe qual liberar (ativacaoId). ` +
            'Liberar todas desligaria a trava de instalação de todas as lojas.',
        );
      }
      alvo = comMaquina[0]?.id ?? null;
    }
    if (alvo) {
      await tx.execute(sql`
        update ativacao set device_fingerprint = null, atualizado_em = now()
         where id = ${alvo}::uuid and tenant_id = ${tenantId}::uuid`);
    }
    if (aoGravar) await aoGravar(tx, alvo);
    return { ok: true as const, ativacaoId: alvo };
  });
}
