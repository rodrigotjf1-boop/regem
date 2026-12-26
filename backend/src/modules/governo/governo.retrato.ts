import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { carregarCaixas, pessoasDaEmpresa, type CaixaDeAgora } from './caixas.leitura';
import { carregarCertidoes, paraAFrase, type Certidao } from './certidoes.leitura';
import { situacaoDoQueDepende, type SituacaoDoItemQueDepende } from './certidoes.regras';
import { linhas, type Executor } from './governo.comum';
import type { Ajustes } from './governo-ajustes.service';
import { lerTarefas, type Tarefa } from './governo-tarefas.service';
import { deFora } from './governo.textos';

// O RETRATO DA EMPRESA para o Mister (fase G3): o que os avisos e as respostas da conversa precisam, pelas MESMAS leituras da tela. É a
// vista do presidente. Aqui não mora conta nenhuma, e nada se grava.
//
// ⚠️ Da publicação saem só o dia, o tribunal, o tipo e, quando é IGUAL ao que a empresa mandou procurar, o nome. O número do processo, o
// trecho e o nome parecido (que pode ser o de uma pessoa) não saem daqui: ficam na tela.

export interface QuemDepende {
  id: string;
  nome: string;
  ate: string;
  marcadaEm: string;
  itens: { certidaoId: string; situacao: SituacaoDoItemQueDepende; frase: string }[];
}

export interface PublicacaoNoRetrato {
  id: string;
  versao: number;
  dia: string;
  tribunal: string;
  tipo: string | null;
  igual: boolean;
  /** Nulo = só parecido com o procurado. */
  nome: string | null;
  /** Do processo que a pessoa já disse que é da empresa. */
  conhecida: boolean;
}

export interface RetratoDoGoverno {
  tenantId: string;
  hoje: string;
  empresa: string;
  /** O nome de cada um no cadastro; nulo = ninguém cadastrou. */
  contador: string | null;
  advogado: { nome: string | null } | null;
  lojas: number;
  /** Só as que a empresa precisa ter, na ordem de sempre: as da empresa toda, depois as de cada loja. */
  certidoes: Certidao[];
  dependencias: QuemDepende[];
  caixas: CaixaDeAgora[];
  /** As que ainda perguntam "é a sua empresa?", da mais nova para a mais antiga. */
  publicacoes: PublicacaoNoRetrato[];
  /** As abertas, o prazo mais perto primeiro. */
  tarefas: Tarefa[];
  /** A empresa tem o Domicílio Judicial Eletrônico? A dispensada do cadastro não tem caixa da Justiça para olhar. */
  domicilio: Ajustes['domicilio'];
}

/** Quantas publicações sem resposta o retrato leva. Além disso, a pessoa responde pela tela. */
export const PUBLICACOES_NO_RETRATO = 50;

/** `id`: só esta. Sem linha nenhuma, ela já foi respondida ou não é desta empresa. */
export async function lerPublicacoesSemResposta(ex: Executor, tenantId: string, id: string | null = null): Promise<PublicacaoNoRetrato[]> {
  const r = linhas(await ex.execute(sql`
    select id::text as id, versao, dia::text as dia, tribunal, tipo, igual, case when igual then nome_achado end as nome, conhecida
      from diario_publicacao where tenant_id = ${tenantId}::uuid and situacao = 'a_confirmar' ${id ? sql`and id = ${id}::uuid` : sql``}
     order by dia desc, criado_em desc, id limit ${PUBLICACOES_NO_RETRATO}`));
  return r.map((l) => ({
    id: String(l.id), versao: Number(l.versao), dia: String(l.dia), tribunal: deFora(l.tribunal, 80), tipo: deFora(l.tipo, 60) || null, igual: !!l.igual,
    nome: deFora(l.nome, 80) || null, conhecida: !!l.conhecida,
  }));
}

export async function lerRetrato(ex: Executor, tenantId: string, agora: Date): Promise<RetratoDoGoverno> {
  // As leituras são por empresa, e quem recebe estes avisos é o presidente (CG-12).
  const u = { tenantId, categoria: 'presidente' } as AuthUser;
  const hoje = dataNoFuso(agora);
  const de = await carregarCertidoes(ex, u, null, agora);
  const { caixas, ajustes } = await carregarCaixas(ex, tenantId, hoje);
  const p = await pessoasDaEmpresa(ex, tenantId);
  return {
    tenantId,
    hoje,
    empresa: p.empresa,
    contador: p.contador?.nome ?? null,
    advogado: p.advogado && { nome: p.advogado.escritorio },
    lojas: de.lojas.length,
    certidoes: de.certidoes.filter((c) => c.precisa),
    dependencias: de.dependencias.map((d) => ({
      id: d.id, nome: d.nome, ate: d.ate, marcadaEm: d.marcadaEm,
      itens: de.certidoes.filter((c) => d.certidoes.includes(c.id)).map((c) => ({ certidaoId: c.id, ...situacaoDoQueDepende(paraAFrase(c), d.ate, c.hoje) })),
    })),
    caixas,
    publicacoes: await lerPublicacoesSemResposta(ex, tenantId),
    tarefas: await lerTarefas(ex, tenantId, sql`t.situacao = 'aberta'`),
    domicilio: ajustes.domicilio,
  };
}

