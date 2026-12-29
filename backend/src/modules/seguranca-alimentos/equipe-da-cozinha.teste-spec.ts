import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { CozinhaLeituraService } from '../cozinha/cozinha-leitura.service';
import { PrazosDaEtiquetaService } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from '../produto/produto.service';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { AjustesDosAlimentosService } from './ajustes.service';
import { AlimentosPinService } from './alimentos-pin.service';
import { recusou, type BancoDosAlimentos, type QuemMexe } from './banco-dos-alimentos.teste-spec';
import { EquipeDaCozinhaService } from './equipe.service';
import { OQueFaltaService } from './o-que-falta.service';
import { ParaMimService } from './para-mim.service';
import { PastaDoFiscalService } from './pasta.service';
import { PiasService } from './pias.service';
import type { Peca } from './procedimentos';
import { ProcedimentosService } from './procedimentos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS 12 PESSOAS DO DESENHO, gravadas pelas tabelas de onde o servidor as lê: a Loja Centro no Rio (só a regra nacional) e a Loja Norte em
// Campinas (a de São Paulo começa em 01/02/2027). O curso é daqui; a data do exame é a da Saúde e segurança (mig 632).

const COM = true;
const SEM = false;
type Curso = readonly [dia: string, horas: number, certificado: boolean];
export const GENTE_DO_DESENHO: ReadonlyArray<{ loja: 'centro' | 'norte'; nome: string; funcao: string; curso: Curso | null; exame: string | null; responde?: true }> = [
  { loja: 'centro', nome: 'Bia', funcao: 'Auxiliar', curso: null, exame: '2026-11-03' },
  { loja: 'centro', nome: 'Téo', funcao: 'Chapeiro', curso: ['2026-01-24', 2, SEM], exame: '2026-08-19' },
  { loja: 'centro', nome: 'Marina', funcao: 'Gerente', curso: ['2026-04-10', 12, COM], exame: '2026-08-19', responde: true },
  { loja: 'centro', nome: 'Rafael', funcao: 'Cozinheiro', curso: ['2026-06-02', 2, SEM], exame: '2026-08-19' },
  { loja: 'centro', nome: 'Ana', funcao: 'Cozinheira', curso: ['2026-06-02', 2, SEM], exame: '2026-08-19' },
  { loja: 'norte', nome: 'Diego', funcao: 'Chapeiro', curso: null, exame: '2026-09-14' },
  { loja: 'norte', nome: 'Luana', funcao: 'Auxiliar', curso: null, exame: null },
  { loja: 'norte', nome: 'Igor', funcao: 'Atendente', curso: ['2026-06-18', 4, COM], exame: '2026-07-01' },
  { loja: 'norte', nome: 'Bruna', funcao: 'Cozinheira', curso: ['2026-05-20', 8, COM], exame: '2026-02-03' },
  { loja: 'norte', nome: 'Paulo', funcao: 'Gerente', curso: ['2026-03-12', 8, COM], exame: '2026-08-05', responde: true },
  { loja: 'norte', nome: 'Sofia', funcao: 'Cozinheira', curso: ['2026-05-20', 8, COM], exame: '2026-10-02' },
  { loja: 'norte', nome: 'Caíque', funcao: 'Auxiliar', curso: ['2026-05-20', 8, COM], exame: '2026-10-02' },
];
/** Quem responde pela cozinha é gerente, e o presidente não disse que "Gerente" mexe com a comida. */
export const FUNCOES_DA_COMIDA = ['Auxiliar', 'Chapeiro', 'Cozinheiro', 'Cozinheira', 'Atendente'] as const;

export interface CenarioDaCozinha extends QuemMexe {
  /** O id de cada pessoa, pelo nome. */
  gente: Record<string, string>;
  funcoes: Record<string, string>;
}

/** `funcoes: false`: ninguém disse ainda que função mexe com a comida. */
export async function gravarAEquipe(banco: BancoDosAlimentos, o: { funcoes?: boolean } = {}): Promise<CenarioDaCozinha> {
  const { T, q } = banco;
  const quem = await banco.quemMexe();
  const gente: Record<string, string> = {};
  const funcoes: Record<string, string> = {};
  for (const x of GENTE_DO_DESENHO) {
    const nivel = x.funcao === 'Gerente' ? 'gerente' : 'execucao';
    funcoes[x.funcao] = await banco.funcao(T, x.funcao, nivel);
    await banco.grupoDa(T, funcoes[x.funcao], x.funcao === 'Atendente' ? 'salao' : 'cozinha');
    const loja = banco[x.loja];
    const id = (gente[x.nome] = await banco.pessoa(T, x.nome, loja, { funcao: x.funcao, nivel }));
    if (x.curso) await banco.novo('sst_curso', { tenant_id: T, colaborador_id: id, dia: x.curso[0], horas: x.curso[1], certificado: x.curso[2], pedido: randomUUID(), anotado_por_nome: 'Paula Presidente' });
    if (x.exame) await banco.exame(id, { dia: x.exame }, funcoes[x.funcao]);
    if (x.responde) await q(`insert into alimentos_config (unidade_id, tenant_id, responsavel_id) values ($1, $2, $3)`, [loja.id, T, id]);
  }
  if (o.funcoes !== false) {
    const diz = (id: string, mexe: boolean) => q(`insert into alimentos_funcao (funcao_id, tenant_id, mexe) values ($1, $2, $3)`, [id, T, mexe]);
    for (const f of FUNCOES_DA_COMIDA) await diz(funcoes[f], true);
    // Quem entra no app nestas provas (Gil, Nara e Sônia) não mexe com a comida.
    for (const nivel of ['gerente', 'supervisao'] as const) await diz(await banco.funcao(T, `Quem é ${nivel}`, nivel), false);
  }
  return { ...quem, gente, funcoes };
}

/** Um turno na Escala, também para quem ainda não tem nenhum. */
export async function turnoDe(banco: BancoDosAlimentos, colaboradorId: string, loja: BancoDosAlimentos['centro'], dia: string): Promise<void> {
  if (!(await banco.q(`select 1 from escala_regra where colaborador_id = $1`, [colaboradorId])).length) await banco.escala(colaboradorId, loja, []);
  await banco.alocada(colaboradorId, loja, dia);
}

/** O que a porta respondeu a quem não pode: [status, código]. */
export const recusa = async (p: Promise<unknown>): Promise<unknown[]> => (await recusou(p)).slice(0, 2);

/** Quem trabalha na loja, para entrar em Tarefas. */
export const comoQuem = (banco: BancoDosAlimentos, colaboradorId: string, nome: string, loja: { id: string }): AuthUser =>
  ({ tenantId: banco.T, colaboradorId, categoria: 'execucao', nome, unidadeId: loja.id, permissoes: {} }) as unknown as AuthUser;

/** Os serviços da S3, de verdade, contra este banco. `o` troca uma peça de fora. */
export function servicosDaEquipe(banco: BancoDosAlimentos, o: { db?: any; auditoria?: any; produto?: any; etiquetas?: any; cozinha?: any; vencimentos?: any } = {}) {
  const db = o.db ?? banco.db;
  const auditoria = o.auditoria ?? banco.auditoria;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined } as any;
  const cozinha = o.cozinha ?? new CozinhaLeituraService(db);
  const vencimentos = o.vencimentos ?? new VencimentosService(db, banco.auditoria);
  const falta = new OQueFaltaService(db, o.produto ?? new ProdutoService(db, auditoria, flash, new FichasService(db)), o.etiquetas ?? new PrazosDaEtiquetaService(db, auditoria));
  const pasta = new PastaDoFiscalService(db, auditoria, cozinha, vencimentos);
  for (const s of [falta, pasta] as any[]) s.log = { error: () => undefined };
  return {
    pasta, vencimentos,
    equipe: new EquipeDaCozinhaService(db, auditoria, falta, pasta),
    // As tentativas de PIN valem mesmo quando a trilha da gravação falha: por isso a auditoria dele é sempre a de verdade.
    procedimentos: new ProcedimentosService(db, auditoria, new AlimentosPinService(banco.db, banco.auditoria)),
    pias: new PiasService(db, auditoria),
    ajustes: new AjustesDosAlimentosService(db, auditoria, { tentarDeNovo: async () => 'espere' } as any),
    paraMim: new ParaMimService(db, auditoria),
  };
}
export type ServicosDaEquipe = ReturnType<typeof servicosDaEquipe>;

export const PIN = '482913';
/** O que a loja do desenho responde, para o texto sair. */
export const RESPOSTAS: Partial<Record<Peca, Record<string, string>>> = {
  manual: { o_que_faz: 'Hambúrguer na chapa, batata frita e bebidas', agua: 'Da rua' },
  higiene: { maos: 'Sabonete líquido neutro e álcool em gel 70%', treino: 'Duas horas, com quem responde pela cozinha' },
  limpeza: { produtos: 'Detergente neutro e hipoclorito de sódio a 2,5%', diluir: '10 ml por litro de água fria, por 10 minutos', quando: 'Todo dia, no fechamento; a coifa, toda semana', quem: 'A equipe da cozinha' },
};
/** Responde o que falta e assina, pela porta da tela. Devolve o que a gravação respondeu. */
export async function assinarPeca(s: ServicosDaEquipe, u: AuthUser, loja: { id: string }, peca: Peca, o: { pin?: string; pedido?: string } = {}) {
  let g = await s.procedimentos.abrir(u, loja.id, peca, loja.id);
  if (!g.texto) g = (await s.procedimentos.responder(u, loja.id, peca, { lojaId: loja.id, respostas: RESPOSTAS[peca] ?? {}, versao: g.versao })).gaveta;
  return s.procedimentos.assinar(u, loja.id, peca, { lojaId: loja.id, versao: g.versao, pin: o.pin ?? PIN, pedido: o.pedido ?? randomUUID() });
}
