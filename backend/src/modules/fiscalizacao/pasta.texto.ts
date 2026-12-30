import { junta, mil } from '../dados-da-loja/dados.frases';
import { grau } from '../cozinha/cozinha-contas';
import { contaDaBebida, quantoDaConta } from './pasta.estoque';
import { type MaterialDaPasta, veio } from './pasta.fatos';
import type { ItemSo, OsTresBlocos } from './pasta.itens';
import { aLojaResponde, quemRecebe } from './pasta.regras';
import { diaComSemana, emQue, nomeDoOrgao } from './fiscalizacao.frases';
import { NOME_DO_TIPO, type Orgao, emHoras } from './fiscalizacao.regras';

// O TEXTO QUE VAI COM A PASTA (QF-7), montado pelo Regem, sem IA: fatos com a hora, o que vai, o que falta e perguntas numeradas. A pessoa edita antes.
// Ele não admite culpa, não se defende, não promete e não diz o que decidir. Quando a loja responde sozinha, sai a resposta para a pessoa assinar e entregar.

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const AO_ORGAO: Record<Orgao, string> = {
  vigilancia: 'À Vigilância Sanitária,', procon: 'Ao Procon,', trabalho: 'À fiscalização do trabalho,', bombeiros: 'Aos Bombeiros,', prefeitura: 'À Prefeitura,', balanca: 'À fiscalização da balança,',
  outro: 'A quem responde pelo órgão,',
};

const oPapel = (m: MaterialDaPasta): string => `${NOME_DO_TIPO[m.caso.tipo]}${m.caso.numero ? ` ${m.caso.numero}` : ''}`;
function cabecalho(m: MaterialDaPasta): string {
  const { caso: c } = m;
  const hoje = c.agora.dia;
  const l = [`${oPapel(m)}, ${nomeDoOrgao(c)}, ${c.loja}.`];
  if (c.recebidoDia) l.push(`A loja soube em ${emQue({ dia: c.recebidoDia, hora: c.recebidoHora }, hoje)}.`);
  l.push(c.ultimo ? `Último ${emHoras(c.prazo) ? 'momento' : 'dia'}: ${emQue(c.ultimo, hoje)}.` : 'O prazo ainda não está confirmado.');
  return l.join('\n');
}

/** O que está anotado, com a hora: a medida fora da faixa e a que voltou, o que foi arrumado e as etiquetas. */
function oQueEstaAnotado(m: MaterialDaPasta): string[] {
  const { fatos: f, caso: c } = m;
  const hoje = c.agora.dia;
  const l: string[] = [];
  if (veio(f.temperaturas)) {
    // As do dia em que o fiscal esteve, primeiro as que o papel cita; sem elas, as últimas do período.
    const doDia = f.temperaturas.v.foras.filter((x) => x.dia === c.recebidoDia);
    for (const x of (doDia.length ? doDia : f.temperaturas.v.foras.slice(-3))) {
      const volta = x.depois ? ` ${x.depois.dia === x.dia ? 'Às' : `Em ${diaComSemana(x.depois.dia, hoje)}, às`} ${x.depois.hora}, ${grau(x.depois.valor)}.` : '';
      l.push(`${diaComSemana(x.dia, hoje)}, às ${x.hora}: ${minuscula(x.nome)} a ${grau(x.valor)}.${volta}`);
    }
  }
  if (veio(f.arrumado)) for (const x of f.arrumado.v.itens) l.push(`${x.texto}: feito em ${diaComSemana(x.dia, hoje)}.`);
  if (veio(f.etiquetas)) {
    const [p] = f.etiquetas.v.itens;
    if (p) l.push(`Etiquetas de ${junta([...new Set(f.etiquetas.v.itens.map((i) => minuscula(i.nome)))].slice(0, 6))}: impressas em ${diaComSemana(p.dia, hoje)}, às ${p.hora}.`);
  }
  return l;
}
/** Cada bebida com o que se vendeu dela. As outras linhas do que vai já dizem o número. */
const osVendidos = (m: MaterialDaPasta): string[] =>
  veio(m.fatos.vendas) ? m.fatos.vendas.v.bebidas.map(contaDaBebida).map((c) => `${c.nome}: ${quantoDaConta(c.vendeuTudo, c)}`) : [];

function asPerguntas(m: MaterialDaPasta, b: OsTresBlocos): string[] {
  const { caso: c, outras: o } = m;
  const hoje = c.agora.dia;
  const l: string[] = [];
  if (c.tipo === 'auto' && o && !o.nestaLoja && o.pequena !== false) l.push(`${o.pequena ? 'A empresa é pequena, e não' : 'Não'} achei visita antes nesta loja. A visita que só orienta vale aqui?`);
  if (c.tipo === 'auto' && o?.nestaLoja) l.push(`Já houve visita ou papel deste órgão nesta loja em ${diaComSemana(o.nestaLoja, hoje)}. Isso muda a resposta?`);
  if (c.tipo === 'auto' && o?.emOutra) l.push(`A ${o.emOutra.loja} teve um auto em ${diaComSemana(o.emOutra.dia, hoje)}. Isso muda a resposta?`);
  if (c.prazo && c.prazo !== 'sem' && 'unidade' in c.prazo && c.prazo.unidade === 'dias') l.push('O prazo conta em dias corridos?');
  const sem = b.so.filter((s) => s.chave.startsWith('sem_nota:'));
  if (sem.length) l.push(`${sem.length === 1 ? 'Uma compra está' : `${sem.length} compras estão`} sem nota. Como contar isso na resposta?`);
  for (const s of sem.filter((x) => m.pediuTirar.includes(x.chave.slice('sem_nota:'.length)))) l.push(`A loja perguntou se dá para tirar da conta ${minuscula(s.nome.replace(/^A nota de /, ''))} sem nota. A compra continua na conta. O que fazer?`);
  return l;
}

/** Quem liberou o dado de cliente é dito na tela, à pessoa, e não a quem recebe. */
const DITO_A_PESSOA = /\. Você liberou$/;
const marcadas = (l: readonly string[]): string => l.map((x) => `- ${x}`).join('\n');
const linhaDoQueFalta = (s: ItemSo): string => `${s.nome}: ${minuscula(s.sub)}`;

/** O texto para quem responde, ou a resposta para a loja assinar. Sem editar, é sempre este: o que mudou nos registros muda aqui. */
export function textoDaPasta(m: MaterialDaPasta, b: OsTresBlocos): string {
  if (aLojaResponde(m.caso)) return aRespostaDaLoja(m, b);
  const nome = quemRecebe(m.caso) === 'advogado' ? m.nomes.advogado : m.nomes.contadora;
  const partes = [nome ? `${nome}, segue a pasta.` : 'Segue a pasta.', cabecalho(m)];
  if (m.caso.assunto) partes.push(`${m.caso.tipo === 'informacao' ? 'O papel pede' : 'O papel fala de'}: ${minuscula(m.caso.assunto)}.`);
  const anotado = oQueEstaAnotado(m);
  if (anotado.length) partes.push(`O que está anotado:\n${marcadas(anotado)}`);
  const vendidos = osVendidos(m);
  const daqui = b.vai.filter((i) => i.estado === 'vai' && i.chave !== 'papel' && !i.chave.startsWith('arrumado:') && !(i.chave === 'vendas' && vendidos.length));
  if (daqui.length || vendidos.length) partes.push(`O que vai:\n${marcadas([...vendidos, ...daqui.map((i) => `${i.nome}: ${minuscula(i.sub.replace(DITO_A_PESSOA, ''))}`)])}`);
  const dela = b.vai.filter((i) => i.estado === 'contabilidade').map((i) => minuscula(i.nome));
  if (dela.length) partes.push(quemRecebe(m.caso) === 'contadora' ? `Faltam os seus: ${junta(dela)}.` : `Estão com a contabilidade: ${junta(dela)}.`);
  const falta = b.so.filter((s) => s.especie === 'falta');
  if (falta.length) partes.push(`O que falta:\n${marcadas(falta.map(linhaDoQueFalta))}`);
  const perguntas = asPerguntas(m, b);
  if (perguntas.length === 1) partes.push(`Pergunta: ${perguntas[0]}`);
  else if (perguntas.length) partes.push(`Perguntas:\n${perguntas.map((p, i) => `${i + 1}. ${p}`).join('\n')}`);
  return partes.join('\n\n');
}

/** "Aos Bombeiros,": só o que foi arrumado, com o dia, e o que vai junto. Quem confere, assina e entrega é a pessoa. */
function aRespostaDaLoja(m: MaterialDaPasta, b: OsTresBlocos): string {
  const { caso: c } = m;
  const hoje = c.agora.dia;
  const partes = [AO_ORGAO[c.orgao], `${oPapel(m)}${c.recebidoDia ? `, de que a loja soube em ${diaComSemana(c.recebidoDia, hoje)}` : ''}, na ${c.loja}.`];
  const feitos = veio(m.fatos.arrumado) ? m.fatos.arrumado.v.itens : [];
  if (feitos.length) partes.push(`O que foi feito:\n${marcadas(feitos.map((x) => `${x.texto}: ${diaComSemana(x.dia, hoje)}`))}`);
  const seguem = [
    ...(feitos.some((x) => x.comFoto) ? ['as fotos'] : []), ...(feitos.some((x) => x.comNota) ? ['a nota'] : []),
    ...b.vai.filter((i) => i.estado === 'vai' && i.chave !== 'papel' && !i.chave.startsWith('arrumado:')).map((i) => minuscula(i.nome)),
  ];
  if (seguem.length) partes.push(`Seguem ${junta(seguem)}.`);
  partes.push('[Nome e assinatura de quem responde pela loja]');
  return partes.join('\n\n');
}

export const DICA_DO_TEXTO = 'Só fatos e perguntas. Nada aqui admite culpa.';
export const DICA_DA_RESPOSTA = 'Você confere, assina e entrega. O Regem não entrega.';
/** O texto que a pessoa pode guardar: comprido o bastante para as perguntas dela, curto o bastante para alguém ler. */
export const LETRAS_DO_TEXTO = 6000;

/** "1.266 doses em 3 meses": o alto da gaveta das vendas. */
export const emQuantosMeses = (n: number): string => (n === 1 ? 'em 1 mês' : `em ${mil(n)} meses`);
