import { junta, maiuscula, mil } from '../dados-da-loja/dados.frases';
import { diaDaSemana, diasEntre } from '../perfil-cliente/calendario-regra';
import type { Nomes } from './caso';
import { comNota, contaDaBebida, dosesDeTodas, frasesDaConta, limpo, oQueFaltaNela, oQueVeioNela, quantoEntrou, semNota } from './pasta.estoque';
import { dizerCampos, oQueContinuaFora } from './pasta.cliente';
import { type Chave, type Fatos, type Lido, type MaterialDaPasta, type Porque, veio } from './pasta.fatos';
import { dizerPeriodo, doPeriodo, falaDeCliente } from './pasta.regras';
import { diaComSemana, diaCurto, doOrgao, plural, type Tom } from './fiscalizacao.frases';
import { valeComoLido } from './fiscalizacao.regras';

// OS TRÊS BLOCOS DA PASTA (QF3; protótipo `mockups/regem-quando-o-fiscal-chega.html`): "O que vai", "Só para você e quem responde" e "O que fica de fora".
//
// A regra que não pode falhar: O QUE FALTA NUNCA SOME. O que uma fonte não respondeu, o que está em branco, a compra sem nota e até o que a pessoa tirou
// aparecem em "Só para você", que sai numa página separada e nunca na parte do fiscal.

/** De onde o arquivo sai: daqui, ou de quem cuida dos papéis da equipe. */
export type EstadoDoItem = 'vai' | 'contabilidade';
export type Gaveta = 'temperaturas' | 'vendas' | 'notas';
export interface ItemQueVai { chave: string; nome: string; sub: string; estado: EstadoDoItem; abre: Gaveta | null }
export type Especie = 'falta' | 'favor' | 'contra' | 'confirmar' | 'saber' | 'conta' | 'tirado';
export interface ItemSo { chave: string; nome: string; sub: string; especie: Especie; tom: Tom; rotulo: string; abre: Gaveta | null }
export interface OsTresBlocos { vai: ItemQueVai[]; tirados: ItemQueVai[]; so: ItemSo[]; fora: string[] }

const COMO: Record<Especie, { tom: Tom; rotulo: string }> = {
  falta: { tom: 'warn', rotulo: 'Falta' }, favor: { tom: 'ok', rotulo: 'A favor' }, contra: { tom: 'crit', rotulo: 'Contra' }, confirmar: { tom: 'info', rotulo: 'A confirmar' },
  saber: { tom: 'info', rotulo: 'Bom saber' }, conta: { tom: 'neu', rotulo: 'Ver a conta' }, tirado: { tom: 'neu', rotulo: 'Você tirou' },
};
const so = (chave: string, especie: Especie, nome: string, sub: string, abre: Gaveta | null = null): ItemSo => ({ chave, nome, sub, especie, ...COMO[especie], abre });
const vai = (chave: string, nome: string, sub: string, abre: Gaveta | null = null, estado: EstadoDoItem = 'vai'): ItemQueVai => ({ chave, nome, sub, estado, abre });

/** O nome de cada papel, quando não há número para dizer. */
export const NOME_DO_PAPEL: Record<Chave, string> = {
  papel: 'O papel do fiscal', temperaturas: 'Temperaturas', procedimentos: 'Procedimentos assinados', curso: 'Curso de quem mexe com comida', etiquetas: 'Etiquetas de validade',
  arrumado: 'O que a loja arrumou', consertos: 'Consertos e revisões', notas: 'Notas de compra', vendas: 'Destilados vendidos', fornecedores: 'Fornecedores', ponto: 'Ponto da equipe', escala: 'Escala',
  equipamento: 'Entrega de equipamento', exames: 'Datas dos exames', recibos: 'Recibos de pagamento', registro: 'Registro dos empregados', licencas: 'Licenças e comprovantes', fotos: 'Fotos da visita',
  clientes: 'Dados de cliente',
};
const POR_QUE: Record<Porque, (m: MaterialDaPasta) => string> = {
  desligado: () => 'Esta parte ainda não está ligada no Regem',
  nao_li: () => 'Não consegui ler agora. Atualize a tela',
  nada: (m) => `Não achei registro ${doPeriodo(m.periodo, m.caso.agora.dia)}`,
};
/** Sem registro destes, não há o que cobrar: ou aconteceu, ou não. */
const SO_SE_HOUVER: ReadonlySet<Chave> = new Set(['arrumado', 'consertos', 'fotos']);

const daContabilidade = (n: Nomes): string => n.contadora ?? 'a contabilidade';

type Dito = { vai: ItemQueVai[]; so: ItemSo[] };
type Valor<K extends Chave> = K extends keyof Fatos ? (NonNullable<Fatos[K]> extends Lido<infer V> ? V : never) : never;
type DeUm = { [K in keyof Fatos]-?: (v: Valor<K>, m: MaterialDaPasta) => Dito };

function osBrancos(l: readonly { dia: string; hora: string }[], hoje: string): string {
  const dias = [...new Set(l.map((b) => b.dia))].sort();
  const semana = new Set(dias.map(diaDaSemana));
  const nome = diaComSemana(dias[0], hoje).split(',')[0];
  if (dias.length > 1 && semana.size === 1) return `Todas de ${nome}${new Set(l.map((b) => b.hora)).size === 1 ? `, às ${l[0].hora}` : ''}`;
  return dias.length <= 3 ? `Em ${junta(dias.map((d) => diaCurto(d, hoje)))}` : `Em ${dias.length} dias, de ${diaCurto(dias[0], hoje)} a ${diaCurto(dias[dias.length - 1], hoje)}`;
}
const nomesAte = (l: readonly string[], n = 3): string => (l.length > n ? `${l.slice(0, n).join(', ')} e mais ${l.length - n}` : junta(l));

const DE_CADA: DeUm = {
  papel: (v, m) => {
    const nome = m.caso.tipo === 'auto' ? 'O auto' : m.caso.tipo === 'informacao' ? 'O pedido' : 'O papel';
    return { vai: [vai('papel', v.paginas ? `${nome}, ${plural(v.paginas, 'página', 'páginas')}` : nome, v.porQuem ? `${v.como === 'foto' ? 'Foto' : 'Arquivo'} de ${v.porQuem}` : 'Está em Vencimentos')], so: [] };
  },
  temperaturas: (v, m) => {
    const hoje = m.caso.agora.dia;
    const um = v.equipamentos.length === 1;
    const s: ItemSo[] = [];
    if (v.brancos.length) s.push(so('brancos', 'falta', plural(v.brancos.length, 'medida em branco', 'medidas em branco'), osBrancos(v.brancos, hoje), 'temperaturas'));
    return {
      vai: [vai('temperaturas', um ? `Temperaturas: ${v.equipamentos[0].toLowerCase()}` : `Temperaturas de ${v.equipamentos.length} equipamentos`, `De ${diaCurto(v.de, hoje)} a ${diaCurto(v.ate, hoje)}: ${mil(v.feitas)} de ${mil(v.pedidas)} medidas`, 'temperaturas')],
      so: s,
    };
  },
  procedimentos: (v) => ({
    vai: v.prontos.length || v.manual ? [vai('procedimentos', NOME_DO_PAPEL.procedimentos, `${v.prontos.length} de ${v.total}${v.manual ? ', e o manual' : ''}`)] : [],
    so: v.faltam.length === 1 ? [so('procedimentos_sem', 'falta', `Procedimento: ${v.faltam[0].toLowerCase()}`, 'Não está assinado')] : v.faltam.length ? [so('procedimentos_sem', 'falta', `${v.faltam.length} procedimentos`, `Não estão assinados: ${nomesAte(v.faltam)}`)] : [],
  }),
  curso: (v) => ({
    vai: v.emDia ? [vai('curso', NOME_DO_PAPEL.curso, `${v.emDia} de ${plural(v.total, 'pessoa', 'pessoas')}`)] : [],
    so: v.faltam.length ? [so('curso_sem', 'falta', `${plural(v.faltam.length, 'pessoa', 'pessoas')} sem o curso em dia`, nomesAte(v.faltam))] : [],
  }),
  etiquetas: (v, m) => {
    const hoje = m.caso.agora.dia;
    const quando = [...new Set(v.itens.map((i) => `${diaCurto(i.dia, hoje)}, às ${i.hora}`))];
    return { vai: [vai('etiquetas', `${plural(v.itens.length, 'etiqueta', 'etiquetas')} de validade`, `${v.itens.length === 1 ? 'Impressa' : 'Impressas'} em ${quando.length === 1 ? quando[0] : `${quando[0]}, e depois`}: ${nomesAte([...new Set(v.itens.map((i) => i.nome))])}`)], so: [] };
  },
  arrumado: (v, m) => ({
    vai: v.itens.map((i) => vai(`arrumado:${i.id}`, i.texto, `Feito em ${diaCurto(i.dia, m.caso.agora.dia)}${i.comNota && i.comFoto ? ', com nota e foto' : i.comFoto ? ', com foto' : i.comNota ? ', com nota' : ', sem foto'}`)),
    so: v.itens.filter((i) => !i.comFoto && !i.comNota).map((i) => so(`sem_foto:${i.id}`, 'falta', i.texto, 'Está como feito, e sem foto nenhuma')),
  }),
  consertos: (v, m) => ({
    vai: [vai('consertos', NOME_DO_PAPEL.consertos, v.itens.length === 1 ? `${v.itens[0].nome}, em ${diaCurto(v.itens[0].dia, m.caso.agora.dia)}` : `${v.itens.length} anotados: ${nomesAte([...new Set(v.itens.map((i) => i.nome.toLowerCase()))])}`)],
    so: [],
  }),
  notas: (v, m) => {
    const hoje = m.caso.agora.dia;
    const [tem, sem] = [comNota(v.notas), semNota(v.notas)];
    const uma = tem.length === 1 ? tem[0] : null;
    return {
      vai: !tem.length ? [] : [uma
        ? vai('notas', `Nota de compra: ${oQueVeioNela(uma)}`, `Recebida em ${diaCurto(uma.dia, hoje)}${uma.fornecedor ? `, de ${uma.fornecedor}` : ''}`, 'notas')
        : vai('notas', NOME_DO_PAPEL.notas, `${tem.length} notas, ${quantoEntrou(tem)}`, 'notas')],
      so: sem.map((n) => so(`sem_nota:${n.id}`, 'falta', `A nota de ${oQueFaltaNela(n)}`, `Compra lançada em ${diaComSemana(n.dia, hoje)}${n.lancou ? `, por ${n.lancou}` : ''}${n.fornecedor ? `, de ${n.fornecedor}` : ''}`, 'notas')),
    };
  },
  vendas: (v, m) => {
    const contas = v.bebidas.map(contaDaBebida);
    const doses = dosesDeTodas(contas);
    const sem = v.bebidas.some((b) => b.semNota > 0);
    const naoContou = v.bebidas.filter((b) => !b.contou);
    const frases = frasesDaConta(contas);
    return {
      vai: [vai('vendas', NOME_DO_PAPEL.vendas, `${maiuscula(doPeriodo(v, m.caso.agora.dia))}: ${doses === null ? plural(v.bebidas.length, 'bebida', 'bebidas') : plural(limpo(doses), 'dose', 'doses').replace(/^\d+(\.\d+)?/, (n) => mil(Number(n)))}`, 'vendas')],
      so: [
        so('conta', 'conta', 'A conta do estoque', sem ? 'Mostra a compra sem nota. O fiscal faz a mesma conta' : frases.length ? `${frases[0]} O fiscal faz a mesma conta` : 'O fiscal faz a mesma conta', 'notas'),
        ...(naoContou.length ? [so('sem_contagem', 'falta', `Contagem de ${nomesAte(naoContou.map((b) => b.nome.toLowerCase()))}`, `Ninguém contou ${doPeriodo(v, m.caso.agora.dia)}`)] : []),
        ...(v.semOProduto ? [so('sem_o_produto', 'saber', `${plural(v.semOProduto, 'venda antiga', 'vendas antigas')} sem o produto anotado`, 'A bebida delas foi contada pelo que saiu do estoque na hora', 'vendas')] : []),
      ],
    };
  },
  fornecedores: (v) => {
    const sem = v.lista.filter((f) => !f.cnpj).map((f) => f.nome);
    return {
      vai: [vai('fornecedores', NOME_DO_PAPEL.fornecedores, `${nomesAte(v.lista.map((f) => f.nome))}${sem.length ? '' : ', com CNPJ'}`)],
      so: sem.length ? [so('sem_cnpj', 'falta', `O CNPJ de ${nomesAte(sem)}`, 'Não está em Cadastros › Fornecedores')] : [],
    };
  },
  ponto: (v, m) => {
    const hoje = m.caso.agora.dia;
    return {
      vai: v.pessoas ? [vai('ponto', `Ponto ${doPeriodo(v, hoje)}`, plural(v.pessoas, 'pessoa', 'pessoas'))] : [],
      so: [...(v.pelaSecullum ? [so('ponto_secullum', 'falta', `Ponto ${doPeriodo(v, hoje)}, pela Secullum`, 'A loja bate o ponto por lá: baixe o espelho na Secullum')] : []), ...v.incompletos.map((p) => so(`ponto:${p.id}`, 'falta', `O ponto de ${p.nome}`, `Falta batida em ${p.dias.length > 4 ? `${p.dias.length} dias` : junta(p.dias.map((d) => diaCurto(d, hoje)))}`))],
    };
  },
  escala: (v, m) => ({ vai: [vai('escala', `Escala ${doPeriodo(v, m.caso.agora.dia)}`, `${plural(v.pessoas, 'pessoa', 'pessoas')}, com as trocas`)], so: [] }),
  equipamento: (v) => ({
    vai: [vai('equipamento', NOME_DO_PAPEL.equipamento, `${v.confirmaram} de ${v.pessoas} confirmaram`)],
    so: v.confirmaram < v.pessoas ? [so('equipamento_sem', 'falta', 'Entrega de equipamento sem confirmação', `${plural(v.pessoas - v.confirmaram, 'pessoa ainda não confirmou', 'pessoas ainda não confirmaram')}`)] : [],
  }),
  exames: (v) => ({
    vai: v.pessoas ? [vai('exames', NOME_DO_PAPEL.exames, 'Só a data de cada um')] : [],
    so: v.semData.length ? [so('exames_sem', 'falta', 'Exame sem data anotada', nomesAte(v.semData))] : [],
  }),
  licencas: (v, m) => {
    const hoje = m.caso.agora.dia;
    const vencidas = v.itens.filter((i) => i.venceEm && i.venceEm < hoje);
    return {
      vai: v.itens.filter((i) => i.temArquivo).map((i) => vai(`licencas:${i.id}`, i.nome, i.venceEm ? `${i.venceEm < hoje ? 'Venceu em' : 'Vale até'} ${diaCurto(i.venceEm, hoje)}` : 'Sem data de vencimento')),
      so: [
        ...vencidas.map((i) => so(`vencida:${i.id}`, 'falta', i.nome, `Venceu em ${diaCurto(i.venceEm as string, hoje)}`)),
        ...v.itens.filter((i) => !i.temArquivo).map((i) => so(`sem_arquivo:${i.id}`, 'falta', i.nome, 'Está em Vencimentos sem o arquivo do papel')),
        ...v.faltam.map((f) => so(`sem_licenca:${f.tipo}`, 'falta', f.nome, 'Não está em Vencimentos')),
      ],
    };
  },
  fotos: (v) => ({ vai: [vai('fotos', NOME_DO_PAPEL.fotos, `${v.itens.length}, com a hora`)], so: [] }),
  clientes: (v) => ({ vai: [vai('clientes', NOME_DO_PAPEL.clientes, `${plural(v.pedidos, 'pedido', 'pedidos')}: ${junta(v.campos)}. Você liberou`)], so: [] }),
};

/** Os papéis que a contabilidade guarda: aparecem no que vai, e o arquivo é dela. */
const COM_ELA: Partial<Record<Chave, (m: MaterialDaPasta) => string>> = {
  recibos: (m) => `Recibos de pagamento ${doPeriodo(m.periodo, m.caso.agora.dia)}`,
  registro: () => NOME_DO_PAPEL.registro,
};

function deUmaChave(chave: Chave, m: MaterialDaPasta): Dito {
  const comEla = COM_ELA[chave];
  if (comEla) return { vai: [vai(chave, comEla(m), `Com ${daContabilidade(m.nomes)}`, null, 'contabilidade')], so: [] };
  const lido = m.fatos[chave as keyof Fatos];
  if (veio(lido as Lido<unknown>)) return (DE_CADA[chave as keyof Fatos] as (v: unknown, m: MaterialDaPasta) => Dito)((lido as { v: unknown }).v, m);
  const porque: Porque = lido ? (lido as { nao: Porque }).nao : 'nao_li';
  if (porque === 'nada' && SO_SE_HOUVER.has(chave)) return { vai: [], so: [] };
  if (porque === 'nada' && chave === 'clientes') return { vai: [], so: m.liberado ? [so(chave, 'falta', NOME_DO_PAPEL[chave], 'Não achei pedido nos dias que você liberou')] : [] };
  return { vai: [], so: [so(chave, 'falta', NOME_DO_PAPEL[chave], POR_QUE[porque](m))] };
}

/** O que ajuda e o que atrapalha, e quem decide é quem responde. */
function oQuePesa(m: MaterialDaPasta): ItemSo[] {
  const { caso: c, outras: o } = m;
  const hoje = c.agora.dia;
  const l: ItemSo[] = [];
  if (c.tipo === 'auto' && o) {
    if (o.nestaLoja) l.push(so('nesta_loja', 'contra', 'Já teve visita ou papel', `${maiuscula(doOrgao(c.orgao))}, nesta loja, em ${diaCurto(o.nestaLoja, hoje)}`));
    else if (o.pequena) l.push(so('primeira', 'favor', 'Primeira visita', `A empresa é pequena, e não achei visita ${doOrgao(c.orgao)} antes na ${c.loja}`));
    else if (o.pequena === null) l.push(so('primeira', 'confirmar', 'Primeira visita', `Não achei visita ${doOrgao(c.orgao)} antes na ${c.loja}. O porte da empresa, confirme com a contabilidade`));
    if (o.emOutra) l.push(so('parecido', 'contra', 'Auto parecido', `Na ${o.emOutra.loja}, em ${diaCurto(o.emOutra.dia, hoje)}`));
  }
  if (c.orgao === 'trabalho' && c.caixaDia) {
    l.push(so('caixa', 'saber', 'O aviso na caixa', `Chegou em ${diaCurto(c.caixaDia, hoje)}. Fechado, valeria como lido em ${diaCurto(valeComoLido(c.caixaDia), hoje)}`));
  }
  return l;
}
function oQueEstaAberto(m: MaterialDaPasta): ItemSo[] {
  const hoje = m.caso.agora.dia;
  return m.abertos.map((p) => so(`aberto:${p.id}`, 'falta', p.texto, `Ainda não está feito${p.ate ? `. ${diasEntre(hoje, p.ate) < 0 ? 'Era até' : 'Até'} ${diaComSemana(p.ate, hoje)}` : ''}${p.com ? `, com ${p.com}` : ''}`));
}

/** O que não vai, e por quê. */
export function oQueFicaDeFora(m: MaterialDaPasta): string[] {
  const { caso: c, chaves } = m;
  const cliente = falaDeCliente(c.assunto ?? '') ? 'O papel fala de cliente: só vai se você liberar.' : 'O papel não pede.';
  const campos = m.liberado && !m.tirados.includes('clientes') ? m.liberado.campos : [];
  const semLiberar = oQueContinuaFora(campos);
  const l = !semLiberar ? [] : [`${maiuscula(semLiberar)} de cliente. ${campos.length ? `Você liberou só ${junta(dizerCampos(campos))}.` : cliente}`];
  if (chaves.includes('vendas')) l.push('Quanto a loja ganha em cada dose.', 'Os outros produtos do cardápio.');
  if (c.orgao === 'vigilancia') l.push('O nome de quem preparou o alimento.');
  if (c.orgao === 'trabalho') l.push('O motivo de falta e de afastamento. Vão só os dias.', `O papel do exame. Quem tem é ${daContabilidade(m.nomes)}.`, `O ponto de quem não trabalhou ${m.periodo.de.slice(0, 7) === m.periodo.ate.slice(0, 7) ? 'em' : 'de'} ${dizerPeriodo(m.periodo, c.agora.dia)}.`);
  else l.push('As conversas da equipe.', 'As imagens das câmeras.');
  return l;
}

/** Os três blocos, a partir do que as peças responderam. */
export function osTresBlocos(m: MaterialDaPasta): OsTresBlocos {
  const cada = m.chaves.map((c) => deUmaChave(c, m));
  const todos = cada.flatMap((d) => d.vai);
  const saiu = (i: ItemQueVai): boolean => m.tirados.includes(i.chave);
  // Os procedimentos são olhados junto das temperaturas mesmo sem ir na pasta: o que falta assinar aparece.
  const olhados = !m.chaves.includes('procedimentos') && veio(m.fatos.procedimentos) ? DE_CADA.procedimentos(m.fatos.procedimentos.v, m).so : [];
  const tirados = todos.filter(saiu);
  return {
    vai: todos.filter((i) => !saiu(i)), tirados,
    so: [...cada.flatMap((d) => d.so), ...olhados, ...oQueEstaAberto(m), ...tirados.map((i) => so(`tirado:${i.chave}`, 'tirado', i.nome, `${i.sub}. Não vai na parte do fiscal`, i.abre)), ...oQuePesa(m)],
    fora: oQueFicaDeFora(m),
  };
}
/** Quantos arquivos saem daqui: o que é da contabilidade aparece, e não conta. */
export const quantosVao = (b: Pick<OsTresBlocos, 'vai'>): number => b.vai.filter((i) => i.estado === 'vai').length;
