import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';
import { type PlanilhaDoMes, planilhaDoMes } from '../cozinha/cozinha-contas';
import { lerDecisoes, lerRetrato } from '../cozinha/cozinha-dados';
import { desenharPlanilha, folhaDoMes } from '../cozinha/cozinha-planilha-pdf';
import { planilhaNaTela } from '../cozinha/cozinha-tela';
import { quemMediu } from '../cozinha/cozinha-textos';
import { gerarFolha } from '../dados-da-loja/copia-pdf';
import { dataInteira, naLoja } from '../dados-da-loja/dados.frases';
import { type EquipeDaLoja, lerEquipeDaLoja } from '../seguranca-alimentos/equipe.leitura';
import { type PastaEmTexto, pastaEmTexto } from '../seguranca-alimentos/pasta';
import { desenharCurso, desenharTexto, emFolhas, folhaCorrida } from '../seguranca-alimentos/pasta-pdf';
import { lerProcedimentos } from '../seguranca-alimentos/procedimentos.leitura';
import { linhas } from './fiscalizacao.comum';
import type { FatoCurso, FatoEtiquetas, FatoProcedimentos, FatoTemperaturas, Periodo } from './pasta.fatos';
import { type Alvo, type Colhido, DIA_MS, PDF, daLoja, relogioDe, umaVez, umArquivo } from './pasta.leitura.comum';
import { mesesDo, osCitados } from './pasta.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE É DA COZINHA (QF3): as medidas de Checklist & registros › Cozinha, o curso e os procedimentos da equipe e as etiquetas impressas depois da visita. As contas
// são as das telas de lá: o branco continua em branco, no número e no PDF.

// ── as temperaturas ─────────────────────────────────────────────────────────────────────────

/** Só os dias e os aparelhos que o papel pede, com os números contados de novo sobre eles. */
export function recortar(p: PlanilhaDoMes, per: Periodo, ids: ReadonlySet<string>, diaDe: (em: number) => string): PlanilhaDoMes {
  const cabe = (id: string, dia: string): boolean => ids.has(id) && dia >= per.de && dia <= per.ate;
  const equipamentos = p.equipamentos.map((e) => ({ ...e, dias: e.dias.filter((d) => cabe(e.id, d.dia)) })).filter((e) => e.dias.length > 0);
  const horas = equipamentos.flatMap((e) => e.dias.flatMap((d) => d.horas));
  const feitas = horas.filter((h) => h.situacao === 'medida').length;
  return {
    mes: p.mes, equipamentos, feitas, pedidas: feitas + horas.filter((h) => h.situacao === 'branco').length, brancos: p.brancos.filter((b) => cabe(b.equipamentoId, b.dia)),
    foras: p.foras.filter((f) => cabe(f.equipamentoId, diaDe(f.vez.medidas[0].em))),
  };
}
const mesInteiro = (mes: string, p: Periodo): boolean => p.de <= `${mes}-01` && p.ate >= somarDias(`${somarDias(`${mes}-28`, 7).slice(0, 7)}-01`, -1);

/** O que a planilha diz da vez fora da faixa, sem a medida de depois: essa a pasta mostra com a hora. */
export const soANota = (texto: string): string | null => texto.replace(/(^|\s)Depois, \S+\s°C\.$/, '').replace(/\.$/, '').trim() || null;

export async function lerTemperaturas(a: Alvo): Promise<Colhido<FatoTemperaturas>> {
  const relogio = relogioDe(a);
  const { de, ate } = a.periodo;
  // Um dia de sobra em cada ponta: a hora perto da meia-noite, e a volta à faixa no dia seguinte.
  const janela = { de: relogio.instante(de, '00:00') - DIA_MS, ate: relogio.instante(somarDias(ate, 1), '00:00') + DIA_MS };
  const r = await lerRetrato(a.ex, a.tenantId, a.loja, a.agora.getTime(), janela);
  const ids = new Set(osCitados(r.equipamentos, (e) => e.nome, a.palavras).map((e) => e.id));
  const meses = mesesDo(a.periodo)
    .map((mes) => recortar(planilhaDoMes({ mes, agora: r.agora, relogio: r.relogio, dias: r.dias, equipamentos: r.equipamentos }), a.periodo, ids, relogio.dia))
    .filter((p) => p.pedidas > 0 || p.equipamentos.some((e) => e.dias.some((d) => d.foraDeHora.length > 0)));
  if (!meses.length) return { nao: 'nada' };
  const decisoes = await lerDecisoes(a.ex, a.tenantId, a.loja.id, janela.de);
  const medidas = meses.flatMap((p) => p.equipamentos.flatMap((e) => e.dias.flatMap((d) => [...d.horas.flatMap((h) => h.medidas), ...d.foraDeHora])));
  const emQue = (em: number) => ({ dia: relogio.dia(em), hora: relogio.hora(em) });
  const porHora = (x: { dia: string; hora: string }, y: { dia: string; hora: string }): number => `${x.dia} ${x.hora}`.localeCompare(`${y.dia} ${y.hora}`);
  const nomes = new Map(meses.flatMap((p) => p.equipamentos.map((e) => [e.id, e.nome] as const)));
  return {
    v: {
      de, ate, equipamentos: [...nomes.values()],
      pedidas: meses.reduce((n, p) => n + p.pedidas, 0), feitas: meses.reduce((n, p) => n + p.feitas, 0),
      brancos: meses.flatMap((p) => p.brancos.map(({ equipamentoId, nome, dia, hora }) => ({ equipamentoId, nome, dia, hora }))).sort(porHora),
      foras: meses
        .flatMap((p) => {
          const naTela = planilhaNaTela(p, r, decisoes).foras;
          return p.foras.map((f, i) => ({
            equipamentoId: f.equipamentoId, nome: f.nome, ...emQue(f.vez.medidas[0].em), valor: f.vez.medidas[0].valor,
            depois: f.vez.depois ? { ...emQue(f.vez.depois.em), valor: f.vez.depois.valor } : null, nota: soANota(naTela[i].texto),
          }));
        })
        .sort(porHora),
      mediram: [...new Set(medidas.map(quemMediu).filter((n): n is string => !!n))].sort((x, y) => x.localeCompare(y, 'pt-BR')),
    },
    // A medida corrigida dentro da faixa não muda número nenhum, e muda a planilha.
    marca: medidas.map((m) => [m.id, m.valor, m.antes.length]).sort(),
    arquivos: async (quer) => {
      if (!quer('temperaturas')) return [];
      const bytes = await emFolhas(`Temperaturas, ${a.loja.nome}`, `${a.loja.nome}. Medidas da cozinha`, (doc) =>
        meses.forEach((p, i) => {
          if (i) doc.addPage();
          const f = folhaDoMes({ r, p, decisoes, registros: { esfriaram: [], oleo: [], amostras: [] } }, a.quem);
          const parte = mesInteiro(p.mes, a.periodo) ? null : { de: de > `${p.mes}-01` ? de : `${p.mes}-01`, ate: ate.startsWith(p.mes) ? ate : somarDias(`${somarDias(`${p.mes}-28`, 7).slice(0, 7)}-01`, -1) };
          desenharPlanilha(doc, parte ? { ...f, titulo: `${f.titulo}, de ${dataInteira(parte.de)} a ${dataInteira(parte.ate)}` } : f);
        }),
      );
      return [umArquivo({ chave: 'temperaturas', mime: PDF, bytes }, 'Temperaturas', 'pdf')];
    },
  };
}

// ── o curso e os procedimentos ──────────────────────────────────────────────────────────────

/** A equipe e os textos assinados, como a pasta da própria cozinha os escreve. */
const daEquipe = (a: Alvo): Promise<{ e: EquipeDaLoja; faltam: { nome: string }[]; prontos: string[]; total: number; manual: boolean; escrito: PastaEmTexto }> =>
  umaVez(a, 'cozinha', async () => {
    const e = await lerEquipeDaLoja(a.ex, { tenantId: a.tenantId, presidente: true }, a.loja, a.agora);
    const p = await lerProcedimentos(a.ex, a.tenantId, e, a.agora);
    const escrito = pastaEmTexto({ e, procedimentos: p, planilhas: null, papeis: undefined }, { relogio: relogioDe(a), agora: a.agora, quem: a.quem ?? '', planilhas: [], papeis: {} });
    return {
      e, escrito, total: p.lista.length, prontos: p.lista.filter((x) => x.situacao === 'ok').map((x) => x.nome), manual: p.manual.situacao === 'ok',
      faltam: [p.manual, ...p.lista].filter((x) => x.situacao !== 'ok').map(({ nome }) => ({ nome })),
    };
  });

export async function lerOsProcedimentos(a: Alvo): Promise<Colhido<FatoProcedimentos>> {
  if (!segurancaDosAlimentosDisponivel()) return { nao: 'desligado' };
  const { escrito, prontos, faltam, total, manual } = await daEquipe(a);
  return {
    v: { total, prontos, faltam: faltam.map((x) => x.nome), manual },
    marca: escrito.textos.map((t) => [t.titulo, t.sub, t.leram]),
    arquivos: async (quer) => {
      if (!quer('procedimentos') || !escrito.textos.length) return [];
      const bytes = await emFolhas(`Procedimentos, ${a.loja.nome}`, `${a.loja.nome}. Procedimentos assinados`, (doc) => {
        const f = folhaCorrida(doc);
        escrito.textos.forEach((t, i) => {
          if (i) f.outraFolha();
          desenharTexto(f, t);
        });
      });
      return [umArquivo({ chave: 'procedimentos', mime: PDF, bytes }, 'Procedimentos assinados', 'pdf')];
    },
  };
}

export async function lerCurso(a: Alvo): Promise<Colhido<FatoCurso>> {
  if (!segurancaDosAlimentosDisponivel()) return { nao: 'desligado' };
  const { e, escrito } = await daEquipe(a);
  if (!e.jaDisse || !e.pessoas.length) return { nao: 'nada' };
  const sem = (i: number): boolean => e.pessoas[i].conta.curso.situacao === 'falta';
  // Quem está sem o curso em dia não é registro que se mostre: fica do lado de quem responde, com o nome.
  const com = escrito.curso.pessoas.filter((_, i) => !sem(i));
  return {
    v: { total: e.pessoas.length, emDia: com.length, faltam: e.pessoas.filter((_, i) => sem(i)).map((p) => p.nome) },
    marca: com,
    arquivos: async (quer) => {
      if (!quer('curso') || !com.length) return [];
      const bytes = await emFolhas(`Curso da equipe, ${a.loja.nome}`, `${a.loja.nome}. Curso de manipulação de alimentos`, (doc) => desenharCurso(folhaCorrida(doc), { ...escrito.curso, pessoas: com }));
      return [umArquivo({ chave: 'curso', mime: PDF, bytes }, 'Curso de quem mexe com comida', 'pdf')];
    },
  };
}

// ── as etiquetas ────────────────────────────────────────────────────────────────────────────

/** Quantos dias depois da visita ainda contam como "a loja etiquetou". */
const DIAS_DAS_ETIQUETAS = 30;
interface Etiqueta { id: string; nome: string; itemId: string | null; dia: string; hora: string; fabricacao: string | null; validade: string; codigo: string | null }

/** As etiquetas do primeiro dia em que a loja imprimiu depois de o fiscal ir: é o que responde ao que ele escreveu. Sem o nome de quem preparou. */
export function asEtiquetas(a: Alvo): Promise<Etiqueta[]> {
  return umaVez(a, 'etiquetas', async () => {
    const { recebidoDia, recebidoHora } = a.caso;
    if (!recebidoDia) return [];
    const relogio = relogioDe(a);
    const de = new Date(relogio.instante(recebidoDia, recebidoHora ?? '00:00'));
    const ate = new Date(Math.min(relogio.instante(somarDias(recebidoDia, DIAS_DAS_ETIQUETAS), '00:00'), a.agora.getTime() + 1));
    const todas = linhas(
      await a.ex.execute(sql`
        select x.id::text as id, x.descricao, x.item_id::text as "itemId", x.impressa_em as em, x.fabricacao::text as fabricacao, x.validade::text as validade, x.codigo
          from etiqueta_validade x
         where x.tenant_id = ${a.tenantId}::uuid and ${daLoja(a, sql`x.unidade_id`)} and x.deleted_at is null
           and x.impressa_em >= ${de.toISOString()}::timestamptz and x.impressa_em < ${ate.toISOString()}::timestamptz
         order by x.impressa_em, x.id limit 2000`),
    ).map((l): Etiqueta => {
      const em = naLoja(new Date(l.em), a.loja.fuso);
      return { id: l.id, nome: String(l.descricao).trim(), itemId: l.itemId ?? null, ...em, fabricacao: l.fabricacao ?? null, validade: l.validade, codigo: l.codigo ?? null };
    });
    const citadas = osCitados(todas, (x) => x.nome, a.palavras);
    return citadas.filter((x) => x.dia === citadas[0].dia);
  });
}
export async function lerEtiquetas(a: Alvo): Promise<Colhido<FatoEtiquetas>> {
  const l = await asEtiquetas(a);
  if (!l.length) return { nao: 'nada' };
  return {
    v: { itens: l.map(({ nome, dia, hora }) => ({ nome, dia, hora })) },
    marca: l.map((x) => x.id),
    arquivos: async (quer) => {
      if (!quer('etiquetas')) return [];
      const linha = (x: Etiqueta) => ({
        forte: x.nome,
        texto: [`Impressa em ${dataInteira(x.dia)}, às ${x.hora}`, ...(x.fabricacao ? [`feito em ${dataInteira(x.fabricacao)}`] : []), `vale até ${dataInteira(x.validade)}`, ...(x.codigo ? [`código ${x.codigo}`] : [])].join(', '),
      });
      const bytes = await gerarFolha({
        titulo: 'Etiquetas de validade', sub: [a.loja.nome, `Impressas em ${dataInteira(l[0].dia)}`], secoes: [{ titulo: 'As etiquetas', blocos: [{ linhas: l.map(linha) }] }],
        rodape: `${a.loja.nome}. Etiquetas de validade`,
      });
      return [umArquivo({ chave: 'etiquetas', mime: PDF, bytes }, 'Etiquetas de validade', 'pdf')];
    },
  };
}
