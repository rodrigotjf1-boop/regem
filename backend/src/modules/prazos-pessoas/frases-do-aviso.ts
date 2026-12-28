import { EXAME } from '../saude-trabalho/regras-da-saude';
import { afastamentosDeHoje, licencaDoPai, margemDaDataBase, prazoDaRescisao, somarDias } from './contas-dos-prazos';
import { escolherAsFerias, semEscolha } from './escolha-das-ferias';
import { corpoDaGaveta, type ChaveDaAcao, type ContextoDaGaveta, type Topo } from './gaveta-do-prazo';
import { faltaNaRescisao, parteDaExperiencia, type LinhaDoPrazo, type PessoaDosPrazos, type TipoDePrazo } from './linhas-dos-prazos';
import { comMaiuscula, deFora, diaBr, diaComSemana, diaCurto, emReais, noDia, nomes, ONDE, plural, quantoFalta, SEMANA } from './textos';

// O QUE CADA AVISO DIZ, com as datas e os botões da gaveta (V74). O texto é fixo, e nunca escrito pela IA. Sem o porquê: o motivo de um
// afastamento o Regem não sabe e não pergunta. Valor em reais só no reajuste, que vai só ao presidente. Sem banco e sem relógio.

export interface AvisoEscrito {
  /** "Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31/12". Sem ponto no fim: quem manda põe. */
  titulo: string;
  detalhe: string;
  /** Os botões que a gaveta deste prazo oferece hoje ao presidente. */
  acoes: ChaveDaAcao[];
}
/** Quanto custa por mês cada 1% do reajuste, e de quantas pessoas falta o salário nesta conta. */
export interface UmPorCento {
  centavos: number;
  faltam: number;
}
export type ContextoDoAviso = Omit<ContextoDaGaveta, 'comValores' | 'ehPresidente'> & {
  umPorCento?: UmPorCento | null;
  /** O exame de saída já sai no aviso da saúde e segurança, que sabe quando ele é dispensado: a rescisão não fala dele. */
  exameComASaude?: boolean;
};

/** O fim do título e as frases, na ordem. A frase vazia não sai. */
type Dito = readonly [oQue: string, ...frases: string[]];
type Dizer = (p: PessoaDosPrazos, c: ContextoDoAviso, topo: Topo, l: LinhaDoPrazo) => Dito;

const AQUI = `Está em ${ONDE.prazos.texto}.`;

/** "hoje" · "amanhã, quinta, 31/12" · "na quinta, 31/12". */
const emQueDia = (dia: string, hoje: string): string =>
  dia === hoje ? 'hoje' : dia === somarDias(hoje, 1) ? `amanhã, ${diaComSemana(dia, hoje)}` : noDia(dia, hoje);
/** "até hoje" · "até amanhã, quarta, 30/12" · "até quarta, 30/12". */
const ateQueDia = (dia: string, hoje: string): string => `até ${dia > somarDias(hoje, 1) ? diaComSemana(dia, hoje) : emQueDia(dia, hoje)}`;
/** Quantos dos dias que servem para as férias cabem na mensagem. */
const PRIMEIROS = 3;
/** "27/01 (quarta)". */
const diaNaLista = (dia: string): string => `${diaCurto(dia)} (${SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]})`;

/** O que se cobra até o último dia seguro: antes dele, no dia e depois. */
const cobrar = (l: LinhaDoPrazo, hoje: string, antes: (ate: string) => string, noDiaSeguro: string, passou: string): string =>
  l.seguro! > hoje ? antes(ateQueDia(l.seguro!, hoje)) : l.seguro === hoje ? noDiaSeguro : passou;

const contar = (n: number | null, um: string, varios: string, nenhum: string): string => (n === null ? '' : n === 0 ? nenhum : plural(n, um, varios));

const experiencia: Dizer = (p, c, topo) => {
  const { hoje, detalhes: d } = c;
  const e = p.experiencia!;
  const { parte, fim } = parteDaExperiencia(e, hoje);
  const dias = parte === 1 ? 45 : 90;
  const passou = hoje > fim;
  if (e.encerraEm === fim) return [`a experiência ${passou ? 'encerrava' : 'encerra'} ${emQueDia(fim, hoje)}`, topo.texto];
  if (passou) return [`os ${dias} dias da experiência acabaram ${noDia(fim, hoje)}`, topo.texto];
  const ponto = [
    contar(d.faltas, 'falta sem justificativa', 'faltas sem justificativa', 'nenhuma falta sem justificativa'), contar(d.atrasos, 'atraso', 'atrasos', 'nenhum atraso'),
  ].filter(Boolean);
  const papel = parte === 1 && !e.renovaSozinha ? ` Para renovar, o papel tem de estar assinado ${ateQueDia(fim, hoje)}.` : '';
  const pergunta = parte === 2 ? 'Fica na equipe ou encerra?' : e.renovaSozinha ? 'Segue ou encerra?' : 'Renova ou encerra?';
  return [`a experiência completa ${dias} dias ${emQueDia(fim, hoje)}`, ponto.length ? `No ponto: ${nomes(ponto)}.` : '', topo.texto, `${pergunta}${papel}`];
};

const ferias: Dizer = (p, c, topo, l) => {
  const { hoje, loja } = c;
  const servem = semEscolha(p, loja) ? [] : escolherAsFerias(p, loja, { comeca: null, dias: null }, { comValores: false, ehPresidente: true, mexe: true }).servem;
  return [
    cobrar(
      l, hoje, (ate) => `o papel do aviso de férias tem de ser entregue ${ate}`, 'hoje é o último dia seguro para entregar o papel do aviso de férias',
      'o papel do aviso de férias já devia ter sido entregue',
    ),
    `${topo.texto}${l.situacao === 'passou' ? '' : ' Depois disso, uma parte sai em dobro.'}`,
    servem.length ? `${servem.length > PRIMEIROS ? 'Os primeiros dias que servem' : 'Os dias que ainda servem'} para começar: ${nomes(servem.slice(0, PRIMEIROS).map((s) => diaNaLista(s.dia)))}.` : '',
    'Combine o dia com a pessoa e me diga qual foi.',
  ];
};

const papel: Dizer = (_p, c, topo, l) => [
  cobrar(l, c.hoje, (ate) => `o papel das férias tem de ser entregue ${ate}`, 'hoje é o último dia seguro para entregar o papel das férias', 'o papel das férias já devia ter sido entregue'),
  topo.texto, 'São duas vias, com a assinatura.',
];

const pagar: Dizer = (_p, c, topo, l) => [
  cobrar(l, c.hoje, (ate) => `as férias têm de ser pagas ${ate}`, 'as férias têm de ser pagas hoje', 'o pagamento das férias já devia ter saído'), topo.texto,
];

const rescisao: Dizer = (p, c, topo) => {
  const { hoje } = c;
  const r = p.rescisao;
  const { prazo, seguro } = prazoDaRescisao(p.saiuEm!, c.loja.feriadosDaCidade);
  const falta = faltaNaRescisao(r, !c.exameComASaude);
  // O Regem só sabe do último exame onde a saúde e segurança está em uso. Aqui ele não sabe, e diz.
  const doExame = r.exameEm || c.exameComASaude
    ? ''
    : `O exame de saída pode não ser preciso, se o último foi há menos de ${EXAME.diasQueDispensamODeSaida} dias: a clínica confirma.`;
  if (r.pagoEm) return [`a rescisão está paga, e falta ${nomes(falta)}`, `O prazo ${hoje > prazo ? 'era' : 'é'} o mesmo do pagamento: ${diaComSemana(prazo, hoje)}.`, doExame];
  const oQue = hoje < seguro
    ? `a rescisão tem de ser paga ${ateQueDia(seguro, hoje)}`
    : hoje === seguro
      ? 'hoje é o último dia seguro para pagar a rescisão'
      : hoje <= prazo
        ? 'a rescisão tem de ser paga hoje'
        : `o prazo da rescisão era ${diaComSemana(prazo, hoje)}`;
  const resto = falta.filter((x) => x !== 'pagar');
  return [
    oQue, topo.texto, r.contaEm ? '' : 'A contabilidade ainda não mandou a conta.', [resto.length ? `Também falta, no mesmo prazo: ${nomes(resto)}.` : '', doExame].filter(Boolean).join(' '),
    hoje > prazo ? '' : 'Atrasar custa um salário a mais, para a pessoa.',
  ];
};

const afastamento: Dizer = (p, c, topo) => [
  `${plural(afastamentosDeHoje(p.afastamentos, c.hoje)!.dias, 'dia', 'dias')} de afastamento em 60`, topo.texto,
  'O Regem não sabe se é o mesmo motivo, e não guarda: a contabilidade confirma com os atestados.',
];

const licenca: Dizer = (p, c, topo, l) => {
  const { hoje, detalhes } = c;
  const { dia, certa } = p.licenca!;
  if (!certa && hoje > dia) return ['a data prevista do nascimento já passou', 'Quando souber o dia, me diga: eu refaço as datas da licença do pai.'];
  const x = licencaDoPai(dia);
  const n = detalhes.turnosNaLicenca;
  return [
    `a licença do pai ${x.inicio > hoje ? 'começa' : 'começou'} ${emQueDia(x.inicio, hoje)}`, `São ${x.dias} dias, até ${diaComSemana(x.fim, hoje)}. ${topo.texto}`,
    n ? `${plural(n, 'turno fica', 'turnos ficam')} sem gente.` : '',
    !l.seguro || l.seguro < hoje ? '' : l.seguro === hoje ? 'Hoje é o último dia seguro para cobrir os turnos.' : `Cubra os turnos ${ateQueDia(l.seguro, hoje)}.`,
  ];
};

const piso: Dizer = (_p, { hoje }, _topo, l) => [
  'o salário está abaixo do piso da convenção', 'A contabilidade confirma qual piso vale para a função.',
  `Peça a correção ${l.seguro && l.seguro > hoje ? ateQueDia(l.seguro, hoje) : 'hoje'}, para entrar no pagamento de ${diaComSemana(l.data!, hoje)}.`,
];

const DA_PESSOA: Record<Exclude<TipoDePrazo, 'base' | 'falta'>, Dizer> = {
  exper: experiencia, rescisao, afasta: afastamento, pai: licenca, piso, ferias, papel, pagar,
};

/** O reajuste não é de uma pessoa: é da convenção, nas lojas em que ela vale. */
const reajuste = (l: LinhaDoPrazo, topo: Topo, { hoje, umPorCento: x }: ContextoDoAviso): Dito => {
  const base = l.data!;
  const vem = base > hoje;
  return [
    `reajuste da equipe (data-base) ${emQueDia(base, hoje)}`,
    `Onde vale: ${deFora(l.meta, 80).replace(/^(As|Todas) /, (t) => t.toLowerCase())}.${vem ? ` É ${quantoFalta(base, hoje)}.` : ''}`, topo.texto,
    vem && x
      ? `Cada 1% a mais custa cerca de ${emReais(x.centavos)} por mês em salário, sem os encargos.${x.faltam ? ` Falta o salário de ${plural(x.faltam, 'pessoa', 'pessoas')} nesta conta.` : ''}`
      : '',
    vem ? `O contrato que termina de ${diaBr(margemDaDataBase(base))} a ${diaBr(somarDias(base, -1))} custa um salário a mais. O aviso prévio conta.` : '',
  ];
};

/** O aviso deste prazo, como ele está hoje. A linha que só pede um dado não tem aviso. */
export function escreverOAviso(l: LinhaDoPrazo, c: ContextoDoAviso): AvisoEscrito {
  const { topo, acoes } = corpoDaGaveta(l, { ...c, comValores: false, ehPresidente: true });
  const [oQue, ...frases] = l.tipo === 'base' ? reajuste(l, topo, c) : DA_PESSOA[l.tipo as keyof typeof DA_PESSOA](c.pessoa!, c, topo, l);
  const deQuem = c.pessoa ? `${c.loja.nome ? `${deFora(c.loja.nome, 40)} · ` : ''}${deFora(c.pessoa.nome, 40)}: ` : '';
  return {
    titulo: deQuem ? `${deQuem}${oQue}` : comMaiuscula(oQue), detalhe: [...frases.filter(Boolean), AQUI].join('\n\n'),
    acoes: acoes.map((a) => a.chave).filter((a) => a !== 'exame_feito' || !c.exameComASaude),
  };
}
