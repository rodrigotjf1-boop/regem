import { SQL, sql } from 'drizzle-orm';
import { NIVEIS } from '../../auth/niveis';
import { perfilPadrao } from '../../auth/permissoes';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido, meiaNoiteNoFuso } from '../../common/dia-util';
import { ServidorDaEmpresa, servidoresDaEmpresa } from '../licenca/ativacoes-da-empresa';
import { copiaDeSegurancaParaOMister, saudeDoLojista } from '../licenca/saude-do-servidor';
import { DIAS_DA_CONVERSA } from '../vagas/pre-entrevista/perguntas';
import { MESES_DO_BANCO } from '../vagas/vagas';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { lerCameras } from './cameras-lidas';
import { nomeDaCamera, situacaoDasCameras } from './cameras.regras';
import type { CopiaDaLoja, NotasDaLoja } from './copia-e-notas.frases';
import { linhas, type Executor, type Loja } from './dados.comum';
import { naLoja } from './dados.frases';
import type { FatosDaFolha, IdDaLinha } from './folha.regras';
import { NOTA_EMITIDA } from './o-que-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE ONDE SAI A FOLHA (CD2): os prazos que JÁ VALEM, lidos de quem manda neles — a guarda das conversas, a da página de vagas, a das fotos e a dos
// gravadores. Nada é digitado de novo e nada é repetido aqui sem prova: as três guardas de foto moram dentro das rotinas que apagam, e a
// `folha-lida.spec.ts` compara os números com os de lá (V74).

/** Dias em que cada foto fica: `ponto.service.ts`, `jobs.service.ts` (vistoria e desperdício) e `tarefa-instancia.service.ts`. */
export const GUARDA_DAS_FOTOS: FatosDaFolha['fotos'] = { ponto: 90, vistoria: 90, tarefa: 30 };

/** As tabelas que dizem se a loja tem aquilo. A spec confere cada uma contra a linha dela no mapa. */
export const PRINCIPAIS: Readonly<Record<Exclude<IdDaLinha, 'fotos' | 'cameras'>, readonly string[]>> = {
  clientes: ['cliente', 'pedido_externo'],
  conversas: ['whatsapp_mensagem', 'chat_plataforma_msg', 'instagram_mensagem', 'messenger_mensagem'],
  notas: ['nota_fiscal'],
  candidatos: ['candidato', 'candidato_decisao'],
  equipe: ['colaborador'],
  negocio: ['fornecedor', 'contador', 'advogado'],
};
const COM_FOTO = ['ponto_marcacao', 'vistoria', 'desperdicio', 'tarefa_instancia'] as const;
/** As conversas que nenhuma rotina apaga hoje, com o nome que a loja dá. */
const SEM_LIMPEZA: readonly { nome: string; tabela: string; mais?: SQL }[] = [
  { nome: 'o chat do iFood', tabela: 'chat_plataforma_msg', mais: sql`canal = 'ifood'` }, { nome: 'o chat da 99', tabela: 'chat_plataforma_msg', mais: sql`canal = '99food'` },
  { nome: 'o Instagram', tabela: 'instagram_mensagem' }, { nome: 'o Messenger', tabela: 'messenger_mensagem' },
];
/** O maior nível primeiro; o que não é da loja (o suporte da DMS), no fim. */
const ordemDoNivel = (n: string): number => ((NIVEIS as readonly string[]).indexOf(n) + 1) || NIVEIS.length + 1;

/** O que a loja tem hoje e os prazos que valem. `ex`: um só, usado em sequência (dentro de transação, é o dela). */
export async function lerFatos(
  ex: Executor, tenantId: string, lojas: readonly Loja[], o: { combinado: number; meses: number; contador: string | null; agora: Date },
): Promise<FatosDaFolha> {
  const t = sql`${tenantId}::uuid`;
  const existe = (tabela: string, mais?: SQL): SQL => sql`exists (select 1 from ${sql.raw(tabela)} where tenant_id = ${t}${mais ? sql` and ${mais}` : sql``})`;
  const alguma = (tabelas: readonly string[], mais?: SQL): SQL => sql.join(tabelas.map((x) => existe(x, mais)), sql` or `);
  const ids = Object.keys(PRINCIPAIS) as (keyof typeof PRINCIPAIS)[];
  const [tem] = linhas(
    await ex.execute(sql`
      select ${sql.join(ids.map((id) => sql`(${alguma(PRINCIPAIS[id])}) as ${sql.raw(id)}`), sql`, `)}, (${alguma(COM_FOTO, sql`foto_ref is not null`)}) as fotos, ${existe('caixa_recorte')} as recorte_do_caixa,
             ${sql.join(SEM_LIMPEZA.map((x, i) => sql`${existe(x.tabela, x.mais)} as ${sql.raw(`sem_limpeza_${i}`)}`), sql`, `)}`),
  );
  // A limpeza das conversas (a cada 6 horas) vale para a empresa inteira, pelo menor prazo que alguma loja escolheu.
  const [conversas] = linhas(await ex.execute(sql`select min(wa_retencao_dias) filter (where wa_retencao_dias > 0)::int as dias from cardapio_config where tenant_id = ${t}`));
  const paginas = new Map(linhas(await ex.execute(sql`select unidade_id::text as loja, guarda_meses from vaga_pagina where tenant_id = ${t}`)).map((x) => [x.loja, Number(x.guarda_meses)]));
  // Só os perfis que alguém usa. Quem não tem um escolhido segue o de fábrica do nível dele, como na entrada.
  const emUso = linhas(
    await ex.execute(sql`
      select distinct pa.nome, coalesce(pa.nivel, f.categoria::text, 'execucao') as nivel, pa.permissoes
        from colaborador c
        left join perfil_acesso pa on pa.id = c.perfil_acesso_id and pa.tenant_id = c.tenant_id
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
       where c.tenant_id = ${t} and c.deleted_at is null and c.status = 'ativo'`),
  );
  const perfis = new Map<string, FatosDaFolha['perfis'][number]>();
  for (const p of emUso) {
    const deFabrica = perfilPadrao(p.nivel);
    const nome = String(p.nome ?? '').trim() || deFabrica.nome;
    perfis.set(nome, { nome, nivel: p.nivel, permissoes: p.permissoes ?? deFabrica.permissoes });
  }
  const [suporte] = linhas(await ex.execute(sql`select suporte_bloqueado as bloqueado, suporte_acesso_total as total from empresa where id = ${t}`));
  const cameras = await lerCameras(ex, tenantId, lojas.map((l) => l.id));
  const nasLojas = lojas.map((l) => {
    const c = cameras.get(l.id)!;
    return { loja: l.nome, dias: c.guardaDias, situacao: situacaoDasCameras(c, o.combinado, o.meses, dataNoFusoDaLoja(o.agora, l.fuso)), onde: c.cameras.map(nomeDaCamera) };
  });
  return {
    tem: { ...(Object.fromEntries(ids.map((id) => [id, tem[id] === true])) as Record<keyof typeof PRINCIPAIS, boolean>), fotos: tem.fotos === true, cameras: nasLojas.some((c) => c.onde.length > 0) },
    conversas: lojas.map((l) => ({ loja: l.nome, dias: conversas?.dias ? Number(conversas.dias) : null })),
    conversasSemPrazo: SEM_LIMPEZA.filter((_, i) => tem[`sem_limpeza_${i}`] === true).map((x) => x.nome),
    candidatos: lojas.map((l) => ({ loja: l.nome, meses: paginas.get(l.id) ?? MESES_DO_BANCO })),
    candidatosSemFim: DIAS_DA_CONVERSA,
    fotos: GUARDA_DAS_FOTOS,
    cameras: nasLojas,
    recorteDoCaixa: tem.recorte_do_caixa === true,
    combinado: o.combinado,
    contador: o.contador,
    perfis: [...perfis.values()].sort((a, b) => ordemDoNivel(a.nivel) - ordemDoNivel(b.nivel) || (a.nome < b.nome ? -1 : 1)),
    suporte: suporte?.bloqueado ? 'bloqueado' : suporte?.total ? 'total' : 'gerencia',
  };
}

/**
 * A cópia de segurança de cada loja, pela régua da tela Servidor local. O computador sem loja marcada é da loja única; na empresa de mais de uma, vai
 * numa linha dele, para ninguém ler "não tem" e parar por aí.
 */
export async function lerCopias(db: any, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<CopiaDaLoja[]> {
  const servidores = (await servidoresDaEmpresa(db, tenantId)).filter((s) => s.instalado);
  const de = (lojaId: string, loja: string, fuso: string | null, s: ServidorDaEmpresa | undefined): CopiaDaLoja => {
    if (!s) return { lojaId, loja, situacao: null, em: null, haHoras: null, conferida: false };
    const medidoEm = s.saude?.fimDeCicloEm ?? (s.recebidoEm ? new Date(s.recebidoEm).toISOString() : null);
    const saude = saudeDoLojista(s.saude, s.discoLivreMb, { medidoEm, agoraMs: agora.getTime() });
    const c = copiaDeSegurancaParaOMister({ ...saude, online: !!s.online }, agora.getTime());
    return { lojaId, loja, situacao: c.situacao, em: saude.backup?.em ? naLoja(new Date(saude.backup.em), fuso) : null, haHoras: c.haHoras, conferida: saude.backup?.integridade === 'conferida' };
  };
  const semLoja = servidores.filter((s) => !s.unidadeId);
  const soUma = lojas.length === 1;
  return [
    ...lojas.map((l) => de(l.id, l.nome, l.fuso, servidores.find((s) => s.unidadeId === l.id) ?? (soUma ? semLoja[0] : undefined))),
    ...(soUma ? [] : semLoja.map((s) => de(s.ativacaoId, 'Computador sem loja marcada', null, s))),
  ];
}

/** A linha das notas que não dizem de que loja são, na empresa de mais de uma. */
const SEM_LOJA = 'sem-loja';
/** As notas que cada loja emitiu de verdade no mês passado e neste, no relógio dela. A nota sem loja é da loja única; com mais de uma, vai numa linha dela. */
export async function lerNotas(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<NotasDaLoja[]> {
  if (!lojas.length) return [];
  const soUma = lojas.length === 1;
  const cada = [...lojas, ...(soUma ? [] : [{ id: SEM_LOJA, nome: 'Notas sem loja marcada', fuso: lojas[0].fuso }])].map((l) => {
    const fuso = fusoValido(l.fuso);
    const atual = `${dataNoFusoDaLoja(agora, fuso).slice(0, 7)}-01`;
    const passado = somarMeses(atual, -1);
    return { ...l, fuso, atual: atual.slice(0, 7), passado: passado.slice(0, 7), desde: meiaNoiteNoFuso(passado, fuso) };
  });
  const lidas = linhas(
    await ex.execute(sql`
      select l.id as loja, to_char(coalesce(n.emitida_em, n.created_at) at time zone l.fuso, 'YYYY-MM') as mes, count(*)::int as notas,
             count(*) filter (where nullif(trim(n.xml), '') is null)::int as sem_arquivo
        from (values ${sql.join(cada.map((l) => sql`(${l.id}::text, ${l.id === SEM_LOJA ? null : l.id}::uuid, ${l.fuso}::text, ${l.desde.toISOString()}::timestamptz)`), sql`, `)}) as l (id, unidade, fuso, desde)
        join nota_fiscal n on n.tenant_id = ${tenantId}::uuid and (n.unidade_id is not distinct from l.unidade ${soUma ? sql`or n.unidade_id is null` : sql``})
         and coalesce(n.emitida_em, n.created_at) >= l.desde
       where ${NOTA_EMITIDA}
       group by 1, 2`),
  );
  return cada
    .map((l) => {
      const doMes = (mes: string) => lidas.find((x) => x.loja === l.id && x.mes === mes);
      const notas = (mes: string) => ({ mes, notas: Number(doMes(mes)?.notas ?? 0) });
      return { lojaId: l.id, loja: l.nome, passado: notas(l.passado), atual: notas(l.atual), semArquivo: Number(doMes(l.passado)?.sem_arquivo ?? 0) + Number(doMes(l.atual)?.sem_arquivo ?? 0) };
    })
    .filter((l) => l.lojaId !== SEM_LOJA || l.passado.notas + l.atual.notas > 0);
}
