import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import {
  contaDaCertidao, TIPOS_DA_EMPRESA, TIPOS_DA_LOJA, type ContaDaCertidao, type Modo, type ParaAFrase, type TipoDeCertidao,
} from './certidoes.regras';
import type { ResultadoGuardado } from './conferencia-da-certidao';
import { ehPresidente, instante, linhas, lojasVisiveis, type Executor, type Loja } from './governo.comum';
import { folgasDe, lerAjustes, modoDosAjustes } from './governo-ajustes.service';

// AS CERTIDÕES COMO ESTÃO AGORA: as que a empresa precisa ter (as três da empresa toda, e a do estado e a da cidade de cada loja), com ou
// sem linha gravada, e a situação de cada uma pela única conta (`contaDaCertidao`). A tela e as gravações leem por aqui.

/** O id sai da chave de negócio: a certidão existe na tela antes da primeira gravação, e dois pedidos juntos criam a mesma linha. */
export const idDaCertidao = (tenantId: string, tipo: TipoDeCertidao, unidadeId: string | null): string =>
  uuidDeChave('certidao', tenantId, tipo, unidadeId);

export interface DocumentoGuardado {
  id: string;
  emitidaEm: string;
  valeAte: string;
  numero: string | null;
  /** Nulo na do FGTS (ela só sai quando está regular) e quando ninguém disse. */
  resultado: ResultadoGuardado | null;
  cnpjConferido: boolean;
  arquivo: string;
  mime: string;
  guardadaEm: string;
  quem: string | null;
}

export interface Certidao {
  id: string;
  tipo: TipoDeCertidao;
  /** `null` = a empresa toda. */
  loja: Loja | null;
  /** O dia de hoje para ela: o da loja, ou o da operação. */
  hoje: string;
  versao: number;
  precisa: boolean;
  liberadaEm: string | null;
  andamento: { desde: string; ate: string; quem: string | null } | null;
  documento: DocumentoGuardado | null;
  /** A mais nova das que ninguém disse que se resolveu. */
  pendencia: { dia: string; motivo: string; unidadeId: string | null } | null;
  /** O modo escolhido para ela, ou o dos ajustes. O que vale agora está na `conta`. */
  modo: Modo;
  dependeAte: string | null;
  conta: ContaDaCertidao;
}

export interface Dependencia {
  id: string;
  nome: string;
  ate: string;
  versao: number;
  certidoes: string[];
  marcadaEm: string;
  marcadaPor: string | null;
}

export interface CertidoesDeAgora {
  /** Hoje, para o que é da empresa toda. */
  hoje: string;
  lojas: Loja[];
  certidoes: Certidao[];
  /** As que ainda valem: ninguém encerrou, e o dia não passou. */
  dependencias: Dependencia[];
}

/** O que as frases das regras pedem. */
export const paraAFrase = (c: Certidao, comMotivo = true): ParaAFrase => ({
  conta: c.conta,
  documento: c.documento,
  pendencia: c.pendencia ? { dia: c.pendencia.dia, motivo: comMotivo ? c.pendencia.motivo : null } : null,
  andamento: c.andamento,
});

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export const documentoDe = (l: any): DocumentoGuardado => ({
  id: String(l.docId), emitidaEm: l.emitidaEm, valeAte: l.valeAte, numero: l.numero ?? null, resultado: l.resultado ?? null,
  cnpjConferido: !!l.cnpjConferido, arquivo: String(l.arquivoNome), mime: String(l.arquivoMime), guardadaEm: instante(l.docEm)!, quem: l.docQuem ?? null,
});
export const COLUNAS_DO_DOCUMENTO = sql.raw(
  `d.id::text as "docId", d.emitida_em::text as "emitidaEm", d.vale_ate::text as "valeAte", d.numero, d.resultado,
   d.cnpj_conferido as "cnpjConferido", d.arquivo_nome as "arquivoNome", d.arquivo_mime as "arquivoMime", d.criado_em as "docEm", d.por_nome as "docQuem"`,
);
/** A de agora vem primeiro. */
export const ORDEM_DOS_DOCUMENTOS = sql.raw('d.emitida_em desc, d.criado_em desc, d.id');

/**
 * O presidente vê as da empresa inteira. O gerente, só as que o presidente liberou: as da loja dele e as da empresa toda (CG-12); sem loja,
 * nenhuma. Quem chama já conferiu o papel.
 */
export async function carregarCertidoes(ex: Executor, u: AuthUser, unidade: string | null, agora: Date): Promise<CertidoesDeAgora> {
  const dono = ehPresidente(u);
  const hoje = dataNoFuso(agora);
  const lojas = await lojasVisiveis(ex, u, dono ? null : unidade, agora);
  if (!dono && !lojas.length) return { hoje, lojas, certidoes: [], dependencias: [] };

  const { valores: ajustes } = await lerAjustes(ex, u.tenantId);
  const gravadas = new Map(
    linhas(await ex.execute(sql`
      select c.id::text as id, c.versao, c.modo, c.precisa, c.liberada_em as "liberadaEm",
             c.andamento_desde::text as "andamentoDesde", c.andamento_ate::text as "andamentoAte", c.andamento_por_nome as "andamentoQuem",
             d.*, p.*
        from certidao c
        left join lateral (
          select ${COLUNAS_DO_DOCUMENTO} from certidao_documento d
           where d.tenant_id = c.tenant_id and d.certidao_id = c.id order by ${ORDEM_DOS_DOCUMENTOS} limit 1) d on true
        left join lateral (
          select x.dia::text as "pendenciaDia", x.motivo, x.unidade_id::text as "pendenciaLoja" from certidao_pendencia x
           where x.tenant_id = c.tenant_id and x.certidao_id = c.id and x.resolvida_em is null
           order by x.dia desc, x.criado_em desc, x.id limit 1) p on true
       where c.tenant_id = ${u.tenantId}::uuid`)).map((l) => [String(l.id), l]),
  );
  const dependencias: Dependencia[] = linhas(await ex.execute(sql`
    select id::text as id, nome, ate::text as ate, versao, certidoes::text[] as certidoes, criado_em as "marcadaEm", por_nome as "marcadaPor"
      from certidao_dependencia
     where tenant_id = ${u.tenantId}::uuid and encerrada_em is null and ate >= ${hoje}::date
     order by ate, criado_em, id`)).map((l) => ({
    id: String(l.id), nome: String(l.nome), ate: l.ate, versao: Number(l.versao), certidoes: l.certidoes, marcadaEm: dataNoFuso(new Date(l.marcadaEm)),
    marcadaPor: l.marcadaPor ?? null,
  }));

  const montar = (tipo: TipoDeCertidao, loja: Loja | null): Certidao => {
    const id = idDaCertidao(u.tenantId, tipo, loja?.id ?? null);
    const l = gravadas.get(id);
    const doDia = loja?.hoje ?? hoje;
    const documento = l?.docId ? documentoDe(l) : null;
    const andamento = l?.andamentoAte ? { desde: l.andamentoDesde, ate: l.andamentoAte, quem: l.andamentoQuem ?? null } : null;
    const pendencia = l?.pendenciaDia ? { dia: l.pendenciaDia, motivo: String(l.motivo), unidadeId: l.pendenciaLoja ?? null } : null;
    const modo: Modo = l?.modo ?? modoDosAjustes(ajustes, tipo);
    // As dependências vêm da mais perto para a mais longe: a última que a cita é a que conta.
    const dependeAte = dependencias.filter((d) => d.certidoes.includes(id)).pop()?.ate ?? null;
    return {
      id, tipo, loja, hoje: doDia, versao: Number(l?.versao ?? 0), precisa: l?.precisa ?? true, liberadaEm: instante(l?.liberadaEm),
      andamento, documento, pendencia, modo, dependeAte,
      conta: contaDaCertidao({ documento, pendencia: !!pendencia, modo, dependeAte, andamentoAte: andamento?.ate ?? null }, folgasDe(ajustes), doDia),
    };
  };
  const todas = [...TIPOS_DA_EMPRESA.map((t) => montar(t, null)), ...lojas.flatMap((l) => TIPOS_DA_LOJA.map((t) => montar(t, l)))];
  return { hoje, lojas, certidoes: dono ? todas : todas.filter((c) => c.liberadaEm), dependencias: dono ? dependencias : [] };
}
