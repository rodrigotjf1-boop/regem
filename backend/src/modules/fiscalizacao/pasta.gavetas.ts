import { quantoNoPrato } from '../compras-prontas/quanto-pedir.textos';
import { grau } from '../cozinha/cozinha-contas';
import { deMesAMes, junta, maiuscula, mil } from '../dados-da-loja/dados.frases';
import { diaDaSemana } from '../perfil-cliente/calendario-regra';
import { diaComSemana, diaCurto, type Faixa, type Tom } from './fiscalizacao.frases';
import { comNota, type ContaDaBebida, contaDaBebida, dosesDeTodas, frasesDaConta, limpo, oQueFaltaNela, oQueVeioNela, quantoDaConta, quantoEntrou, semNota } from './pasta.estoque';
import { type FatoNotas, type FatoTemperaturas, type FatoVendas, type MaterialDaPasta, type NotaDaPasta, type Periodo, veio } from './pasta.fatos';
import { type Gaveta, NOME_DO_PAPEL, type OsTresBlocos } from './pasta.itens';
import { doPeriodo } from './pasta.regras';
import { emQuantosMeses } from './pasta.texto';

// AS TRÊS GAVETAS DA PASTA (QF3; protótipo `mockups/regem-quando-o-fiscal-chega.html`): as temperaturas, os destilados vendidos e as notas de compra com a conta que o
// fiscal faz. A mesma leitura do arquivo que sai, escrita para a tela: nenhum número é refeito aqui.

export interface LinhaDaGaveta {
  id: string;
  nome: string;
  sub: string;
  chip: { tom: Tom; texto: string } | null;
  /** A foto desta nota, para abrir sozinha. */
  peca: string | null;
  /** Só na compra sem nota: alguém já pediu para tirar da conta? Nulo: não cabe aqui. */
  pediu: boolean | null;
}
export interface TabelaDaGaveta { titulo: string; colunas: string[]; linhas: { id: string; celulas: string[] }[] }
export interface ParteDaGaveta { titulo: string; texto: string | null; linhas: LinhaDaGaveta[]; tabela: TabelaDaGaveta | null; frases: string[]; dica: string | null }
export interface GavetaDaPasta { qual: Gaveta; titulo: string; sub: string; topo: Faixa; partes: ParteDaGaveta[]; baixar: string | null }

const parte = (titulo: string, o: Partial<Omit<ParteDaGaveta, 'titulo'>>): ParteDaGaveta => ({ titulo, texto: null, linhas: [], tabela: null, frases: [], dica: null, ...o });
const linha = (id: string, nome: string, sub: string, o: Partial<Omit<LinhaDaGaveta, 'id' | 'nome' | 'sub'>> = {}): LinhaDaGaveta => ({ id, nome, sub, chip: null, peca: null, pediu: null, ...o });

// ── as temperaturas ────────────────────────────────────────────────────────────────────────

/** Cada aparelho e hora que ficou sem medida, com os dias. */
function osBrancos(v: FatoTemperaturas, hoje: string): LinhaDaGaveta[] {
  const por = new Map<string, { nome: string; hora: string; dias: string[] }>();
  for (const b of v.brancos) {
    const k = `${b.equipamentoId} ${b.hora}`;
    const x = por.get(k) ?? { nome: b.nome, hora: b.hora, dias: [] };
    x.dias.push(b.dia);
    por.set(k, x);
  }
  return [...por].map(([id, x]) => {
    const dias = [...x.dias].sort();
    const quais = dias.length <= 6 ? junta(dias.map((d) => diaCurto(d, hoje))) : `${dias.length} dias, de ${diaCurto(dias[0], hoje)} a ${diaCurto(dias[dias.length - 1], hoje)}`;
    return linha(id, `${x.nome}, às ${x.hora}`, `Em ${quais}`, { chip: { tom: 'warn', texto: String(dias.length) } });
  });
}
function asTemperaturas(v: FatoTemperaturas, hoje: string): Pick<GavetaDaPasta, 'topo' | 'partes' | 'baixar'> {
  const semana = new Set(v.brancos.map((b) => diaDaSemana(b.dia)));
  const muitos = v.equipamentos.length > 1;
  const todas = semana.size === 1 && v.brancos.length > 1 ? `Todas de ${diaComSemana(v.brancos[0].dia, hoje).split(',')[0]}. ` : '';
  return {
    topo: { tom: v.brancos.length ? 'warn' : 'ok', titulo: `${mil(v.feitas)} de ${mil(v.pedidas)} medidas`, texto: 'A planilha vai como está. O Regem não completa o que ninguém mediu.' },
    partes: [
      v.brancos.length
        ? parte('Em branco', { linhas: osBrancos(v, hoje), dica: `${todas}Vale pôr a medida na tarefa de quem está na loja nessa hora.` })
        : parte('Em branco', { texto: 'Nenhuma medida ficou em branco.' }),
      v.foras.length
        ? parte('Fora da faixa', {
            linhas: v.foras.map((x) => {
              const volta = !x.depois ? 'Não há outra medida depois' : `${x.depois.dia === x.dia ? 'Às' : `Em ${diaComSemana(x.depois.dia, hoje)}, às`} ${x.depois.hora} marcava ${grau(x.depois.valor)}`;
              return linha(`${x.equipamentoId} ${x.dia} ${x.hora}`, `${maiuscula(diaComSemana(x.dia, hoje))}, às ${x.hora}`, [...(muitos ? [x.nome] : []), ...(x.nota ? [x.nota.replace(/[.\s]+$/, '')] : []), volta].join('. '), { chip: { tom: 'crit', texto: grau(x.valor) } });
            }),
          })
        : parte('Fora da faixa', { texto: 'Nenhuma medida ficou fora da faixa.' }),
      parte('Quem mediu', { texto: v.mediram.length ? `${junta(v.mediram)}. O nome vai na planilha, porque quem mede assina.` : 'Ninguém mediu nestes dias.' }),
    ],
    baixar: v.pedidas ? 'Baixar a planilha' : null,
  };
}

// ── os destilados vendidos ─────────────────────────────────────────────────────────────────────

const nomeDoMes = (mes: string, muitosAnos: boolean): string => `${maiuscula(deMesAMes(mes, mes))}${muitosAnos ? ` de ${mes.slice(0, 4)}` : ''}`;
function osVendidos(v: FatoVendas): Pick<GavetaDaPasta, 'topo' | 'partes' | 'baixar'> {
  const contas = v.bebidas.map(contaDaBebida);
  const doses = dosesDeTodas(contas);
  const meses = v.bebidas[0]?.meses.map((m) => m.mes) ?? [];
  const muitosAnos = new Set(meses.map((m) => m.slice(0, 4))).size > 1;
  const cada = (c: ContaDaBebida, i: number, consumo: number): string => {
    const n = c.emDoses ? Math.round((consumo / (v.bebidas[i].dose as number)) * 100) / 100 : limpo(consumo);
    return doses === null ? quantoDaConta(n, c) : mil(n);
  };
  const ditas = [...new Set(v.bebidas.flatMap((b) => (b.dose ? [quantoNoPrato(b.dose, b.unidade)] : [])))];
  const dose = ditas.length === 1 ? ` A dose é de ${ditas[0]}.` : ditas.length ? ` ${v.bebidas.flatMap((b) => (b.dose ? [`${b.nome}: dose de ${quantoNoPrato(b.dose, b.unidade)}`] : [])).join('. ')}.` : '';
  const vendeu = doses === null ? `${v.bebidas.length} ${v.bebidas.length === 1 ? 'bebida' : 'bebidas'}` : `${mil(doses)} ${doses === 1 ? 'dose' : 'doses'}`;
  return {
    topo: { tom: 'info', titulo: `${vendeu} ${emQuantosMeses(meses.length)}`, texto: 'Salão e entrega juntos. Sem nome de cliente e sem valor.' },
    partes: [
      parte(doses === null ? 'Por mês' : 'Por mês, em doses', {
        tabela: {
          titulo: 'Quanto saiu de cada bebida por mês', colunas: ['Bebida', ...meses.map((m) => nomeDoMes(m, muitosAnos)), 'Total'],
          linhas: v.bebidas.map((b, i) => ({ id: b.itemId, celulas: [b.nome, ...b.meses.map((m) => cada(contas[i], i, m.vendeu)), cada(contas[i], i, b.vendeu)] })),
        },
      }),
      parte('Como contei', {
        texto: `Pelo que cada venda levou da garrafa, com a ficha técnica do dia.${dose} Pedido cancelado não entra.`,
        dica: v.semOProduto ? `${v.semOProduto === 1 ? 'Uma venda antiga não tem' : `${mil(v.semOProduto)} vendas antigas não têm`} o produto anotado: contei pelo que saiu do estoque na hora.` : null,
      }),
    ],
    baixar: v.porDia.length ? 'Baixar a planilha' : null,
  };
}

// ── as notas de compra e a conta ──────────────────────────────────────────────────────────────────

/** Várias compras numa frase: a mesma bebida se soma. */
function juntas(l: readonly NotaDaPasta[]): Pick<NotaDaPasta, 'itens'> {
  const por = new Map<string, NotaDaPasta['itens'][number]>();
  for (const i of l.flatMap((n) => n.itens)) {
    const ja = por.get(i.itemId);
    por.set(i.itemId, ja ? { ...ja, quantidade: limpo(ja.quantidade + i.quantidade) } : i);
  }
  return { itens: [...por.values()] };
}
function aConta(v: FatoVendas, hoje: string): ParteDaGaveta {
  const contas = v.bebidas.map(contaDaBebida);
  const emDoses = contas.every((c) => c.emDoses);
  const q = (n: number, c: ContaDaBebida): string => (emDoses ? mil(Math.round(n * 100) / 100) : quantoDaConta(n, c));
  const dias = [...new Set(contas.flatMap((c) => (c.contouEm ? [c.contouEm] : [])))];
  const contou = (c: ContaDaBebida): string => (c.contou === null ? 'Ninguém contou' : `${q(c.contou, c)}${dias.length > 1 ? `, em ${diaCurto(c.contouEm as string, hoje)}` : ''}`);
  return parte(emDoses ? 'A conta que o fiscal faz, em doses' : 'A conta que o fiscal faz', {
    tabela: {
      titulo: 'Conta do estoque de destilados',
      colunas: ['Bebida', `Tinha em ${diaCurto(v.de, hoje)}`, 'Comprou com nota', 'Vendeu', 'Deveria ter', dias.length === 1 ? `Contou em ${diaCurto(dias[0], hoje)}` : 'Contou'],
      linhas: contas.map((c) => ({ id: c.itemId, celulas: [c.nome, q(c.tinha, c), q(c.comNota, c), q(c.vendeu, c), q(c.deveria, c), contou(c)] })),
    },
    frases: frasesDaConta(contas),
    dica: 'Esta conta é só para você e quem responde. O fiscal faz a mesma.',
  });
}
function asNotas(v: FatoNotas, m: MaterialDaPasta): Pick<GavetaDaPasta, 'topo' | 'partes' | 'baixar'> {
  const hoje = m.caso.agora.dia;
  const [tem, sem] = [comNota(v.notas), semNota(v.notas)];
  const de = (n: NotaDaPasta): string => (n.fornecedor ? `${n.fornecedor.replace(/\.$/, '')}. ` : '');
  const compras = tem.length ? quantoEntrou(tem) : '';
  return {
    topo: sem.length
      ? { tom: 'warn', titulo: `${maiuscula(oQueFaltaNela(juntas(sem)))} sem nota`, texto: tem.length ? `As outras compras têm nota: ${compras}.` : 'Nenhuma compra destes dias tem nota.' }
      : { tom: 'ok', titulo: `${tem.length} ${tem.length === 1 ? 'nota' : 'notas'}, ${compras}`, texto: 'Todas as compras destes dias têm nota.' },
    partes: [
      parte('As notas', {
        linhas: [
          ...tem.map((n) =>
            linha(n.id, `${n.numero ? `Nota ${n.numero}` : 'Nota'}, ${diaComSemana(n.dia, hoje)}`, `${de(n)}${maiuscula(oQueVeioNela(n))}`, n.temFoto ? { peca: n.id } : { chip: { tom: 'neu', texto: 'Sem a foto' } })),
          ...sem.map((n) => {
            const pediu = m.pediuTirar.includes(n.id);
            return linha(n.id, `Sem nota, ${diaComSemana(n.dia, hoje)}`, `${de(n)}${maiuscula(oQueVeioNela(n))}${n.lancou ? `, por ${n.lancou}` : ''}${pediu ? '. Vai como pergunta a quem responde, e continua na conta' : ''}`, { pediu, chip: { tom: 'warn', texto: 'Falta' } });
          }),
        ],
      }),
      ...(veio(m.fatos.vendas) ? [aConta(m.fatos.vendas.v, hoje)] : []),
    ],
    baixar: tem.length ? 'Baixar as notas' : null,
  };
}

/** A gaveta, ou nulo quando a peça não respondeu: a linha da pasta já diz por quê. */
export function aGaveta(qual: Gaveta, m: MaterialDaPasta, b: OsTresBlocos): GavetaDaPasta | null {
  const hoje = m.caso.agora.dia;
  const { temperaturas, vendas, notas } = m.fatos;
  const alto = (p: Periodo) => ({ qual, titulo: [...b.vai, ...b.tirados].find((i) => i.chave === qual)?.nome ?? NOME_DO_PAPEL[qual], sub: `${m.caso.loja} · ${doPeriodo(p, hoje)}` });
  if (qual === 'temperaturas') return veio(temperaturas) ? { ...alto(temperaturas.v), ...asTemperaturas(temperaturas.v, hoje) } : null;
  if (qual === 'vendas') return veio(vendas) ? { ...alto(vendas.v), ...osVendidos(vendas.v) } : null;
  return veio(notas) ? { ...alto(notas.v), titulo: NOME_DO_PAPEL.notas, ...asNotas(notas.v, m) } : null;
}
