import { diasEntre } from '../../common/regras-escala';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { comALoja, contagem, detalhe, pelaData, ultimaMarca, type AvisoDaSaude } from './avisos-da-saude';
import { nomeacaoAte, porQueRever, porQueReverEscrito, programaAte, quandoCresce, subDaAcao, treinoDaPrevencaoAte } from './contas-da-loja';
import { comMaiuscula, diaComSemana, minuscula, ONDE_FICA, plural } from './frases-da-saude';
import type { LojaDoAviso } from './loja.leitura';
import { LEMBRAR_DA_LOJA, LOJA } from './regras-da-saude';

// O AVISO DA SAÚDE E SEGURANÇA, a parte da LOJA (fase SS2): o que ela tem a resolver que não é de uma pessoa, uma mensagem por assunto.
//  • O programa de riscos a rever: quando algo muda, quando falta a parte da saúde mental e antes de o prazo acabar.
//  • A pessoa da prevenção: antes de a nomeação ou o treino dela vencerem, e quando ela não está mais na loja.
//  • As ações do programa: perto da data, e quando ela passa.
//  • A equipe que está a três pessoas de um tamanho que muda a regra.
//
// O que ninguém anotou não avisa: quem ainda não disse a data do programa, ou nunca nomeou ninguém, vê isso na tela.

const NA_LOJA = `em ${ONDE_FICA.equipe.texto}, na parte Loja.`;

/** "vale até quarta, 14/04", "vale até hoje", "valeu até quarta, 14/04". */
function ateQuando(dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  if (faltam === 0) return 'vale até hoje';
  return `${faltam < 0 ? 'valeu' : 'vale'} até ${faltam === 1 ? 'amanhã, ' : ''}${diaComSemana(dia, hoje)}`;
}

type SoDaMensagem = Pick<AvisoDaSaude, 'de' | 'sobre' | 'dia' | 'detalhe' | 'urgencia'> & { oQue: string; chave?: string };
const aviso = (l: LojaDoAviso, { oQue, chave, ...x }: SoDaMensagem): AvisoDaSaude => ({
  ...x, chave: `${x.de}:${l.id}${chave ? `:${chave}` : ''}`, titulo: comALoja(l.nome, oQue), unidadeId: l.id, fuso: l.fuso, soPresidente: false, esperaAClinica: false,
  faz: x.de === 'programa' ? 'texto' : null, quem: [], maquina: null, naoEspera: false,
});

function doPrograma(l: LojaDoAviso): AvisoDaSaude[] {
  const porque = l.programa ? porQueRever(l.programa, l.mudou, l.hoje) : [];
  if (!l.programa || !porque.length) return [];
  const ate = programaAte(l.programa);
  const prazo = porque.some((x) => x.tipo === 'prazo');
  // Vários aparelhos cadastrados no mesmo dia são uma mensagem: ela fala do assunto, e o texto traz cada um.
  const mudancas = (['aparelho', 'acidente'] as const).flatMap((tipo) => {
    const dias = l.mudou.filter((m) => m.tipo === tipo && m.dia > l.programa!.feitoEm).map((m) => m.dia).sort();
    return dias.length ? [{ id: tipo as string, outraVez: dias[dias.length - 1] }] : [];
  });
  return [aviso(l, {
    de: 'programa', dia: prazo ? ate : null, urgencia: prazo ? pelaData(ate) : '2',
    sobre: [
      ...mudancas, ...(porque.some((x) => x.tipo === 'saude_mental') ? [{ id: 'saude_mental', outraVez: null }] : []),
      ...(prazo ? [{ id: 'prazo', outraVez: ultimaMarca(ate, l.hoje, LEMBRAR_DA_LOJA.programa) }] : []),
    ],
    oQue: prazo && porque.length === 1 ? `o programa de riscos ${ateQuando(ate, l.hoje)}` : 'o programa de riscos precisa ser revisto',
    detalhe: detalhe(
      `O texto a quem fez o programa está pronto ${NA_LOJA} Com o papel novo, anote a data ali.`,
      prazo && porque.length === 1 ? contagem(ate, l.hoje) : `${deFora(porQueReverEscrito(porque, l.mudou, l.hoje), 400)}.`,
    ),
  })];
}

function daNomeacao(l: LojaDoAviso): AvisoDaSaude[] {
  // Com 51 pessoas no endereço, a nomeada dá lugar à comissão eleita.
  if (l.pessoas >= LOJA.pessoasDaComissao) return [];
  if (l.nomeadaSaiu)
    return [aviso(l, {
      de: 'nomeacao', dia: null, urgencia: '2', sobre: [{ id: 'saiu', outraVez: null }], oQue: 'falta nomear a pessoa da prevenção',
      detalhe: detalhe(`Nomeie outra pessoa, com o seu PIN, ${NA_LOJA}`, `${deFora(l.nomeadaSaiu, 40)} era a pessoa nomeada, e não está mais nesta loja.`),
    })];
  if (!l.nomeacao) return [];
  const nome = deFora(l.nomeacao.nome, 40);
  const treino = treinoDaPrevencaoAte(l.nomeacao);
  const vencem = [
    { id: 'nomeacao', ate: nomeacaoAte(l.nomeacao), oQue: `a nomeação de ${nome} para a prevenção` },
    ...(treino ? [{ id: 'treino', ate: treino, oQue: `o treino de ${LOJA.horasDaPrevencao} horas de ${nome}` }] : []),
  ]
    .flatMap((x) => {
      const marca = ultimaMarca(x.ate, l.hoje, LEMBRAR_DA_LOJA.nomeacao);
      return marca ? [{ ...x, marca, frase: `${x.oQue} ${ateQuando(x.ate, l.hoje)}` }] : [];
    })
    .sort((a, b) => (a.ate < b.ate ? -1 : a.ate > b.ate ? 1 : 0));
  if (!vencem.length) return [];
  const [primeiro, ...outros] = vencem;
  return [aviso(l, {
    de: 'nomeacao', dia: primeiro.ate, urgencia: pelaData(primeiro.ate), sobre: vencem.map((x) => ({ id: x.id, outraVez: x.marca })), oQue: primeiro.frase,
    detalhe: detalhe(
      vencem.some((x) => x.id === 'nomeacao') ? `Renove a nomeação, com o seu PIN, ${NA_LOJA}` : `Depois do treino novo, anote o dia ${NA_LOJA}`,
      contagem(primeiro.ate, l.hoje), ...outros.map((x) => `${comMaiuscula(x.frase)}.`),
    ),
  })];
}

/** Quantas ações a mensagem escreve. As outras ficam para a tela. */
const ACOES_ESCRITAS = 5;

function dasAcoes(l: LojaDoAviso): AvisoDaSaude[] {
  const pedem = l.acoes.flatMap((a) => {
    const marca = ultimaMarca(a.ate, l.hoje, LEMBRAR_DA_LOJA.acao);
    return marca ? [{ a: { ...a, oQue: deFora(a.oQue, 160), quem: deFora(a.quem, 40) }, marca }] : [];
  });
  if (!pedem.length) return [];
  const [{ a: primeira }] = pedem;
  const atrasadas = pedem.filter(({ a }) => a.ate < l.hoje).length;
  const perto = pedem.length - atrasadas;
  const umaSo = pedem.length === 1;
  const faltam = diasEntre(l.hoje, primeira.ate);
  const oQue = umaSo
    ? `a ação "${deFora(primeira.oQue, 60)}" ${atrasadas ? 'está atrasada' : `é até ${faltam === 0 ? 'hoje' : `${faltam === 1 ? 'amanhã, ' : ''}${diaComSemana(primeira.ate, l.hoje)}`}`}`
    : `${pedem.length} ações do programa de riscos ${!perto ? 'estão atrasadas' : !atrasadas ? 'estão perto da data' : `pedem você: ${plural(atrasadas, 'atrasada', 'atrasadas')} e ${perto} perto da data`}`;
  const escritas = pedem.slice(0, ACOES_ESCRITAS).map(({ a }) => `• ${a.oQue}. ${subDaAcao(a, l.hoje)}`);
  return [aviso(l, {
    de: 'acoes', dia: primeira.ate, urgencia: pelaData(primeira.ate), sobre: pedem.map(({ a, marca }) => ({ id: a.id, outraVez: marca })), oQue,
    detalhe: detalhe(
      `Quando ${umaSo ? 'for feita' : 'cada uma for feita'}, anote o dia ${NA_LOJA}`,
      umaSo
        ? [`Quem cuida é ${primeira.quem}.`, atrasadas ? `Era até ${diaComSemana(primeira.ate, l.hoje)}.` : '', contagem(primeira.ate, l.hoje)].filter(Boolean).join(' ')
        : [...escritas, ...(pedem.length > ACOES_ESCRITAS ? [`E mais ${pedem.length - ACOES_ESCRITAS}.`] : [])].join('\n'),
    ),
  })];
}

const daEquipeQueCresce = (l: LojaDoAviso): AvisoDaSaude[] =>
  quandoCresce(l.pessoas).filter((x) => x.perto).map((x) =>
    aviso(l, {
      de: 'cresce', chave: String(x.pessoas), dia: null, urgencia: '3', sobre: [{ id: 'perto', outraVez: null }],
      oQue: `a equipe está com ${plural(l.pessoas, 'pessoa', 'pessoas')}, e com ${x.pessoas} a regra muda`,
      detalhe: detalhe(`Veja antes de contratar, ${NA_LOJA}`, `Com ${x.pessoas} pessoas na loja, a regra pede: ${minuscula(x.oQue)}.`),
    }));

/** O que esta loja tem a resolver hoje. */
export const avisosDaLoja = (l: LojaDoAviso): AvisoDaSaude[] => [doPrograma, daNomeacao, dasAcoes, daEquipeQueCresce].flatMap((f) => f(l));
