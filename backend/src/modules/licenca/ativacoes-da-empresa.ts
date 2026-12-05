import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { exigirBooleano } from '../../common/exigir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VÁRIAS ATIVAÇÕES POR EMPRESA — UMA POR SERVIDOR DE LOJA (lateral da auditoria do Edge, R1 do prompt único, frente C,
// 04/12/2026). A instalação do servidor da 2ª loja ganhou a ativação dela (antes derrubava o servidor da 1ª). Os leitores e os
// escritores que ainda tratavam "a" ativação da empresa (`order by criado_em desc limit 1`, V33) passam por aqui:
//  • o que é da EMPRESA (a trava da instalação, o método e o app autenticador) vale em TODAS as ativações dela, gravado numa
//    instrução só e sob a trava da empresa — a mesma da instalação, que cria a ativação nova copiando esses valores (V24);
//  • o que é de UM SERVIDOR (a validade, a versão, a saúde, o "online") vem da ativação da máquina dele e do `edge_status` dele.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
