import { sql } from 'drizzle-orm';
import { uniformeGuardado, type Uniforme } from './uniforme';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM ASSINA PELA LOJA e O AJUSTE DA ASSINATURA (frente 2 da contratação, mig 584). As duas leituras servem ao envelope
// (`contrato.service.ts`) e a Pessoas › Contratação › Ajustes (`contratacao.service.ts`) — a MESMA régua nas duas pontas (V74).
//
// Pode assinar pela loja: um presidente da empresa ou o gerente DA LOJA (o `colaborador.unidade_id`), ativo. O nível é o do
// perfil de acesso, senão o da função (a mesma conta do login: `coalesce(pa.nivel, f.categoria, 'execucao')`), e a junção
// confere a empresa nas duas pontas (V130). Sem escolha nos Ajustes, assina o presidente mais antigo da empresa. Escolhido
// e que não vale mais (saiu, mudou de cargo ou de loja): a gaveta diz o que falta — nunca troca calado por outra pessoa.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const NIVEL = sql`coalesce(pa.nivel::text, f.categoria::text, 'execucao')`;

export interface PessoaQueAssina {
  id: string;
  nome: string;
  papel: 'presidente' | 'gerente';
  telefone: string | null;
}

/** Os presidentes da empresa e os gerentes da loja, ativos (presidentes primeiro, os mais antigos antes). */
export async function pessoasQuePodemAssinar(conn: any, tenantId: string, lojaId: string, soEsta?: string): Promise<PessoaQueAssina[]> {
  const r = linhas(
    await conn.execute(sql`
      select c.id::text as id, c.nome, c.telefone, ${NIVEL} as nivel
        from colaborador c
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status not in ('bloqueado', 'desligado')
         and (${NIVEL} = 'presidente' or (${NIVEL} = 'gerente' and c.unidade_id = ${lojaId}::uuid))
         ${soEsta ? sql`and c.id = ${soEsta}::uuid` : sql``}
       order by (${NIVEL} = 'presidente') desc, c.created_at, c.id
       limit 50`),
  );
  return r.map((x) => ({ id: x.id, nome: String(x.nome), papel: x.nivel === 'presidente' ? 'presidente' : 'gerente', telefone: x.telefone ?? null }));
}

export interface AjusteDaAssinatura {
  /** O ajuste da loja (nasce desligado). A assinatura pela internet só vale com ele E a conta da DMS ligada. */
  eletronica: boolean;
  assinanteId: string | null;
  prazoDias: 3 | 7 | 15;
  regrasTexto: string | null;
  regrasVersao: string | null;
  /** O uniforme da loja (mig 607), já conferido; nulo = a loja não escreveu. */
  uniforme: Uniforme | null;
}

export async function lerAjusteDaAssinatura(conn: any, tenantId: string, lojaId: string): Promise<AjusteDaAssinatura> {
  const [l] = linhas(
    await conn.execute(sql`
      select assinatura_eletronica, assinante_loja_id::text as assinante, assinatura_prazo_dias as prazo,
             regras_loja_texto, to_char(regras_loja_versao, 'YYYY-MM-DD') as regras_versao, uniforme
        from contratacao_ajuste where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid`),
  );
  const prazo = Number(l?.prazo);
  return {
    eletronica: l?.assinatura_eletronica === true,
    assinanteId: l?.assinante ?? null,
    prazoDias: prazo === 3 || prazo === 15 ? prazo : 7,
    regrasTexto: l?.regras_loja_texto ?? null,
    regrasVersao: l?.regras_versao ?? null,
    uniforme: uniformeGuardado(l?.uniforme),
  };
}

/**
 * Quem assina pela loja agora: o escolhido nos Ajustes (se ainda vale) ou, sem escolha, o presidente mais antigo.
 * `naoVale` = havia escolha e ela não vale mais.
 */
export async function quemAssinaPelaLoja(
  conn: any,
  tenantId: string,
  lojaId: string,
  assinanteId: string | null,
): Promise<{ pessoa: PessoaQueAssina | null; naoVale: boolean }> {
  if (assinanteId) {
    const [p] = await pessoasQuePodemAssinar(conn, tenantId, lojaId, assinanteId);
    return p ? { pessoa: p, naoVale: false } : { pessoa: null, naoVale: true };
  }
  const todos = await pessoasQuePodemAssinar(conn, tenantId, lojaId);
  return { pessoa: todos.find((p) => p.papel === 'presidente') ?? null, naoVale: false };
}
