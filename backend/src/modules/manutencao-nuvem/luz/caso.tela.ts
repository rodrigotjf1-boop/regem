import type { AuthUser } from '../../../auth/auth-user';
import { grau } from '../../cozinha/cozinha-contas';
import { comPonto, diaDito, diaInteiro, plural, quandoDito, textoDoPedidoAberto } from '../../cozinha/cozinha-textos';
import type { AparelhoLido } from '../../manutencao/manutencao-dados';
import { type LinhaDaFicha, nomeDaLoja } from '../../manutencao/manutencao-tela';
import { juntar, maiuscula, reais, type Tom, type Topo } from '../../manutencao/manutencao-textos';
import { diasEntre } from '../../vencimento-regras/vencimento-regras';
import { type LojaNaNuvem, quemFoi } from '../manutencao-nuvem.comum';
import type { CasoLido, EstadoDoCaso, PassoLido, TipoDoPasso } from './casos.leitura';
import { DIAS_DEPOIS_DA_QUEDA, type Perda, quantoDito, somarPerdas } from './comida-perdida';
import { papelEmAberto, SO_QUEM_MUDA, tituloDoPasso } from './passos.regras';
import { limiteDe, type MomentoDoCaso, NORMA_DA_LUZ, podeConsertar, type PrazoDela } from './prazos-da-distribuidora';
import type { AntesEDepois } from './temperatura-da-queda';
import { asHoras, cargoDito, QUEM_MANDA_E_UMA_PESSOA, type QualTexto, textosProntos } from './textos-prontos';

// "QUEIMOU COM A LUZ" NA TELA (M3; protótipo `mockups/regem-manutencao-preventiva.html`, MT-8 a MT-11). Funções puras: a gaveta do caso, a
// lista, "O que pede você", o aviso e a conversa com o Mister recebem daqui as frases prontas. Cada data sai de `prazos-da-distribuidora.ts`.
//
// O QUE NUNCA SE DIZ: que a distribuidora tem de pagar, que o pedido vai ser aceito, nem "troque". O Regem não fala com ela: quem pede, quem
// recebe a visita e quem reclama é uma pessoa.

/** Art. 421 da mesma norma: em quanto tempo a Ouvidoria deles responde. */
export const OUVIDORIA_RESPONDE = 'em até 10 dias úteis';
export const GUARDE_AS_PROVAS = 'dois orçamentos, o laudo, a nota e as peças trocadas';
/** No último dia da vistoria: o que muda amanhã. */
export const SE_NINGUEM_VIER = 'Se ninguém vier até o fim do dia, amanhã a loja já pode consertar, sem pedir autorização.';

export const DO_MOMENTO: Record<MomentoDoCaso, { nome: string; tom: Tom }> = {
  pedir: { nome: 'Falta pedir', tom: 'warn' },
  vistoria: { nome: 'Esperando a vistoria', tom: 'info' },
  passou: { nome: 'Ninguém veio', tom: 'warn' },
  resposta: { nome: 'Esperando a resposta', tom: 'info' },
  sem_resposta: { nome: 'Sem resposta', tom: 'crit' },
  negou: { nome: 'Disseram não', tom: 'crit' },
  pagar: { nome: 'Disseram sim', tom: 'ok' },
  sem_pagamento: { nome: 'Passou do prazo', tom: 'crit' },
  fim: { nome: 'Encerrado', tom: 'info' },
};

// ───────────────────────────────────────────── as datas em frase ────────────────────────────

export const CONTA_PARADA = 'A conta deles está parada: falta entregar um papel nosso';
/** "até quinta, 28/01". */
const ate = (p: PrazoDela | null, hoje: string): string => (p && limiteDe(p) ? `até ${diaDito(limiteDe(p)!, hoje)}` : 'sem data');
/** "Eles têm até quinta, 28/01 para vir olhar". Nunca inventa: com a conta parada, não há data. */
const elesTem = (p: PrazoDela | null, hoje: string, para = ''): string => (p && limiteDe(p) ? `Eles têm ${ate(p, hoje)}${para}` : CONTA_PARADA);
/** "Pagaram, em quinta, 11/02". */
function comoAcabou(e: EstadoDoCaso, hoje: string): string {
  const p = e.ultimo('fim') ?? e.ultimo('pago')!;
  return `${maiuscula(tituloDoPasso(p).replace('Caso encerrado: ', ''))}, em ${diaDito(p.dia!, hoje)}`;
}
const feriado = (p: PrazoDela, hoje: string): string =>
  p.podeSer ? ` A data é essa se o feriado da cidade não contar como dia útil para eles; se contar, é ${diaDito(p.ate!, hoje)}. Confirme com a distribuidora.` : '';
const quantosDias = (p: PrazoDela): string => (p.uteis ? plural(p.dias, 'dia útil', 'dias úteis') : plural(p.dias, 'dia', 'dias'));
const saoDias = (p: PrazoDela): string => `${p.dias === 1 ? 'É' : 'São'} ${quantosDias(p)}`;

/** A faixa do alto: em que pé está, e o que isso quer dizer hoje. */
export function faixaDoCaso(e: EstadoDoCaso, hoje: string): Topo {
  const { prazos, conta, momento, protocolo } = e;
  const parado = papelEmAberto(e);
  if (parado && momento !== 'fim' && momento !== 'negou')
    return { tom: 'warn', titulo: 'Falta entregar um papel', texto: `Desde ${diaDito(parado, hoje)}, a conta deles está parada. Passando de 90 dias assim, eles podem dizer não.` };
  const pedido = e.ultimo('pedido');
  const saiu = pedido ? `O pedido saiu em ${diaDito(pedido.dia!, hoje)}${pedido.hora ? `, às ${pedido.hora}` : ''}.${protocolo ? ` Protocolo ${protocolo}.` : ''}` : '';
  switch (momento) {
    case 'pedir':
      return hoje > prazos.ultimoDia
        ? { tom: 'crit', titulo: 'Passou o prazo para pedir', texto: `O último dia era ${diaInteiro(prazos.ultimoDia)}, 5 anos depois da queda.` }
        : { tom: 'warn', titulo: 'Peça hoje à distribuidora', texto: `Com o pedido de hoje, ela tem ${ate(prazos.vistoria, hoje)} para vir olhar. Não conserte antes.` };
    case 'vistoria':
      return limiteDe(prazos.vistoria) === hoje
        ? { tom: 'info', titulo: 'Hoje é o último dia da vistoria', texto: saiu }
        : { tom: 'info', titulo: 'Esperando a vistoria', texto: `${elesTem(prazos.vistoria, hoje, ' para vir olhar')}. ${saiu}` };
    case 'passou':
      return { tom: 'warn', titulo: 'Ninguém veio no prazo', texto: 'A loja já pode consertar, sem pedir autorização. O pedido continua valendo.' };
    case 'resposta':
      return { tom: 'info', titulo: 'Vieram olhar', texto: `Agora é esperar a resposta: eles têm ${ate(prazos.resposta, hoje)}. A loja já pode consertar.` };
    case 'sem_resposta':
      return { tom: 'crit', titulo: 'Passou o prazo da resposta', texto: `Era ${ate(prazos.resposta, hoje)}. Dá para reclamar na Ouvidoria deles.` };
    case 'negou':
      return { tom: 'crit', titulo: 'A distribuidora disse não', texto: 'A resposta tem de trazer o motivo e o artigo da norma. Ainda dá para reclamar.' };
    case 'pagar':
      return { tom: 'ok', titulo: 'A distribuidora disse sim', texto: `${elesTem(prazos.pagamento, hoje, ' para consertar, trocar ou pagar')}.` };
    case 'sem_pagamento':
      return { tom: 'crit', titulo: 'Passou o prazo deles', texto: `Era ${ate(prazos.pagamento, hoje)} para consertar, trocar ou pagar. Dá para reclamar na Ouvidoria deles.` };
    case 'fim':
      return { tom: conta.pago ? 'ok' : 'info', titulo: 'Caso encerrado', texto: comPonto(comoAcabou(e, hoje)) };
  }
}

// ───────────────────────────────────────────── o que fazer agora ───────────────────────────

/** O que cada botão abre: um texto pronto, um passo a anotar, a pergunta da vistoria, o pedido de conserto ou a escolha da comida. */
export type Faz = { que: 'texto'; qual: QualTexto } | { que: 'passo'; tipo: TipoDoPasso } | { que: 'vieram' } | { que: 'conserto' } | { que: 'comida' };
export interface OQueFazer {
  chave: string;
  titulo: string;
  texto: string;
  botao: { rotulo: string; principal: boolean; faz: Faz } | null;
}
const faca = (chave: string, titulo: string, texto: string, botao: [string, Faz, boolean?] | null = null): OQueFazer => ({
  chave,
  titulo,
  texto,
  botao: botao && { rotulo: botao[0], faz: botao[1], principal: botao[2] === true },
});
const passo = (tipo: TipoDoPasso): Faz => ({ que: 'passo', tipo });
const texto = (qual: QualTexto): Faz => ({ que: 'texto', qual });

export function oQueFazer(e: EstadoDoCaso, x: { guardaComida: boolean; perdas: number; hoje: string }): OQueFazer[] {
  const { momento, prazos, protocolo, ultimo } = e;
  const { hoje } = x;
  const parado = papelEmAberto(e);
  const reclamou = ultimo('ouvidoria');

  const comida = !x.guardaComida && !x.perdas ? [] : [x.perdas ? faca('comida', 'A comida perdida', 'Vai num texto à parte', ['Ver o texto', texto('comida')]) : faca('comida', 'A comida perdida', 'Escolha no Desperdício o que se perdeu. Vai num texto à parte', ['Escolher', { que: 'comida' }])];
  const papel = parado
    ? faca('papel', 'Entregar o papel que pediram', `Pediram em ${diaDito(parado, hoje)}, e a conta deles está parada`, ['Já entreguei', passo('entreguei_papel')])
    : faca('papel', 'Pediram um papel?', 'Enquanto falta papel nosso, a conta deles para', ['Anotar', passo('pediram_papel')]);
  const antes = ultimo('conserto_antes')
    ? faca('conserto', 'A loja vai consertar antes da vistoria', `Guarde ${GUARDE_AS_PROVAS}. Sem isso, eles podem dizer não`, ['Abrir o pedido', { que: 'conserto' }])
    : faca('conserto', 'Não consertar ainda', `Se não der para esperar, a loja vai precisar de ${GUARDE_AS_PROVAS}`, ['Preciso consertar já', { que: 'conserto' }]);
  const semNumero = protocolo ? [] : [faca('protocolo', 'Anotar o protocolo', 'A distribuidora é obrigada a dar o número', ['Anotar', passo('protocolo')])];
  const reclamacao = reclamou
    ? faca('ouvidoria', 'Esperar a Ouvidoria', `A reclamação saiu em ${diaDito(reclamou.dia!, hoje)}${reclamou.numero ? `, número ${reclamou.numero}` : ''}. Ela responde ${OUVIDORIA_RESPONDE}`)
    : faca('ouvidoria', 'Anotar a reclamação', 'Guardo o número e a data', ['Anotar', passo('ouvidoria')]);
  const naOuvidoria = (porque: string): OQueFazer => faca('reclamar', 'Reclamar na Ouvidoria', porque, ['Ver o texto', texto('ouvidoria'), !reclamou]);
  const aneel = ultimo('aneel')
    ? faca('aneel', 'ANEEL, telefone 167', `A reclamação saiu em ${diaDito(ultimo('aneel')!.dia!, hoje)}`)
    : faca('aneel', 'ANEEL, telefone 167', 'Se a Ouvidoria não resolver', ['Anotar a reclamação', passo('aneel')]);
  const responderam = (principal: boolean): OQueFazer => faca('resposta', 'Eles responderam?', elesTem(prazos.resposta, hoje), ['Anotar a resposta', passo('resposta'), principal]);

  switch (momento) {
    case 'pedir':
      return hoje > prazos.ultimoDia
        ? comida
        : [
            faca('pedido', 'Fazer o pedido', 'Pelo site ou pelo telefone da distribuidora. O texto está pronto', ['Ver o texto', texto('pedido'), true]),
            faca('protocolo', 'Anotar o protocolo', 'Com ele, eu conto os prazos', ['Anotar', passo('pedido')]),
            antes,
          ];
    case 'vistoria':
      return [
        faca('vieram', 'Vieram olhar o aparelho?', 'Eles têm de deixar uma cópia do que viram', ['Responder', { que: 'vieram' }, true]),
        faca('a_mao', 'Deixar o aparelho à mão', 'Impedir a entrada deles é motivo para o não'),
        ...semNumero,
        antes,
        ...comida,
      ];
    case 'passou':
      return [
        faca('conserto', 'Consertar o aparelho', 'O pedido de conserto está escrito', ['Abrir', { que: 'conserto' }, true]),
        faca('provas', 'Guardar as provas', 'Fotos, orçamento e as peças trocadas. Eles podem pedir'),
        faca('cobrar', 'Avisar que ninguém veio', 'Com a data e o protocolo', ['Ver o texto', texto('cobrar')]),
        faca('vieram', 'Vieram depois do prazo?', 'Anote o dia: a resposta conta dele', ['Responder', { que: 'vieram' }]),
        responderam(false),
        ...semNumero,
        ...comida,
      ];
    case 'resposta':
      return [
        responderam(true),
        faca('conserto', 'Consertar o aparelho', 'A loja já pode. Guarde o laudo, a nota e as peças trocadas', ['Abrir o pedido', { que: 'conserto' }]),
        ...(ultimo('vistoria')?.como === 'sem_papel' ? [faca('copia', 'Pedir a cópia da vistoria', 'Eles têm de deixar uma cópia do que viram')] : []),
        papel,
        ...semNumero,
        ...comida,
      ];
    case 'sem_resposta':
      return [naOuvidoria(`O prazo da resposta era ${ate(prazos.resposta, hoje)}`), reclamacao, faca('resposta', 'Já responderam?', 'Anote o que disseram', ['Anotar a resposta', passo('resposta')]), papel, aneel, ...comida];
    case 'negou':
      return [
        naOuvidoria('O telefone tem de estar na própria resposta'),
        reclamacao,
        faca('laudo', 'Mandar o laudo da loja', 'Eles não podem recusar. Se ele disser que a origem é elétrica, conta a favor do pedido'),
        faca('resposta', 'Veio outra resposta?', 'Anote o que disseram', ['Anotar a resposta', passo('resposta')]),
        aneel,
        ...comida,
      ];
    case 'pagar':
      return [
        faca('pago', 'Esperar o conserto, a troca ou o pagamento', elesTem(prazos.pagamento, hoje), ['Já resolveram', passo('pago'), true]),
        faca('pecas', 'Deixar as peças trocadas à mão', 'Eles podem pedir as peças, ou o aparelho antigo'),
        papel,
        ...comida,
      ];
    case 'sem_pagamento':
      return [naOuvidoria(`O prazo era ${ate(prazos.pagamento, hoje)}`), reclamacao, faca('pago', 'Já resolveram?', 'Anote o que fizeram', ['Anotar', passo('pago')]), papel, aneel, ...comida];
    case 'fim':
      return x.perdas ? comida : [];
  }
}

/** O que a pessoa não anota continua na lista dela, sem o botão e com quem falar. */
function comQuemE(f: OQueFazer, pode: { muda: boolean; mexe: boolean }): OQueFazer {
  const faz = f.botao?.faz;
  if (!pode.muda && faz?.que === 'passo' && SO_QUEM_MUDA.includes(faz.tipo)) return { ...f, texto: `${comPonto(f.texto)} Quem anota é o gerente ou o presidente`, botao: null };
  if (!pode.mexe && faz?.que === 'comida') return { ...f, texto: `${comPonto(f.texto)} Quem escolhe é quem abriu o caso, o gerente ou o presidente`, botao: null };
  return f;
}

// ───────────────────────────────────────────── os prazos deles ────────────────────────────

export interface PrazoNaTela {
  chave: 'vistoria' | 'resposta' | 'pagamento' | 'sem_nota';
  titulo: string;
  texto: string;
  selo: string;
  tom: Tom;
}

function seloDe(limite: string | null, hoje: string, feito: string | null): { selo: string; tom: Tom } {
  if (feito) return { selo: feito, tom: 'ok' };
  if (limite === null) return { selo: 'Parado', tom: 'warn' };
  const faltam = diasEntre(hoje, limite);
  if (faltam < 0) return { selo: 'Passou', tom: 'crit' };
  return faltam === 0 ? { selo: 'É hoje', tom: 'warn' } : { selo: faltam === 1 ? 'Falta 1 dia' : `Faltam ${faltam} dias`, tom: 'info' };
}

export function prazosNaTela(e: EstadoDoCaso, hoje: string): PrazoNaTela[] {
  const { prazos: p, conta } = e;
  const um = (chave: PrazoNaTela['chave'], titulo: string, prazo: PrazoDela, frase: string, feito: string | null): PrazoNaTela => ({
    chave,
    titulo,
    texto: prazo.paradoDesde && !feito ? `Parado desde ${diaDito(prazo.paradoDesde, hoje)}: falta entregar um papel nosso` : frase,
    ...seloDe(limiteDe(prazo), hoje, feito),
  });
  const conforme = (prazo: PrazoDela, se: string): string => `${maiuscula(ate(prazo, hoje))}${prazo.suposta ? `, ${se}` : ''}`;
  const { vistoria, resposta, pagamento } = p;
  const deOnde = resposta.conta === 'pedido' ? 'do pedido, porque ninguém veio' : 'depois da vistoria';
  return [
    um(
      'vistoria',
      'Olhar o aparelho',
      vistoria,
      `${maiuscula(ate(vistoria, hoje))}. ${saoDias(vistoria)}, porque ele ${vistoria.uteis ? 'guarda comida' : 'não guarda comida nem remédio'}.${feriado(vistoria, hoje)}`,
      conta.vistoria ? 'Vieram' : null,
    ),
    um('resposta', 'Responder', resposta, `${conforme(resposta, 'se vierem no último dia')}. ${saoDias(resposta)} ${deOnde}${p.tardio ? ', porque o pedido saiu mais de 90 dias depois da queda' : ''}`, conta.resposta ? 'Responderam' : null),
    ...(pagamento ? [um('pagamento', 'Consertar, trocar ou pagar', pagamento, `${conforme(pagamento, 'se responderem no último dia')}. ${saoDias(pagamento)} depois da resposta`, conta.pago ? 'Feito' : null)] : []),
    ...(p.seFosseHoje
      ? [
          {
            chave: 'sem_nota' as const,
            titulo: 'Pedir sem precisar da nota fiscal',
            texto: `${p.tardio ? 'Era até' : 'Até'} ${diaDito(p.semNotaFiscal, hoje)}. São 90 dias da queda. O último dia para pedir é ${diaInteiro(p.ultimoDia)}`,
            ...seloDe(p.semNotaFiscal, hoje, null),
          },
        ]
      : []),
  ];
}

/** O que a norma não deixa a distribuidora exigir (arts. 602, 614 e 618). */
export function naoPodemExigir(e: EstadoDoCaso, guardaComida: boolean, hoje: string): string[] {
  const { prazos: p } = e;
  const nota = p.tardio ? [] : [p.seFosseHoje ? `A nota fiscal da compra, se o pedido sair até ${diaDito(p.semNotaFiscal, hoje)}.` : 'A nota fiscal da compra, porque o pedido saiu em até 90 dias da queda.'];
  return [...nota, 'Desconto pela idade do aparelho.', ...(guardaComida ? ['Abater conta atrasada, porque ele guarda comida.'] : []), 'Dinheiro pela vistoria.'];
}

// ───────────────────────────────────────────── o que já foi juntado ───────────────────────────

const linha = (rotulo: string, valor: string | null, nota: string | null = null, falta = valor === null): LinhaDaFicha => ({ rotulo, valor: valor ?? 'Falta', falta, nota });

const NOME_DA_FOTO: Record<string, string> = { etiqueta: 'etiqueta', visor: 'visor', comida: 'comida', papel: 'papel', outra: 'outra' };
const fotosDe = (valem: readonly PassoLido[]): PassoLido[] => valem.filter((p) => p.fotoRef);
const tipoDaFoto = (p: PassoLido): string => (p.tipo === 'foto' ? (p.como ?? 'outra') : 'papel');

function oQueJuntei(x: ParaATelaDoCaso, horas: { caiu: { dia: string; hora: string }; voltou: { dia: string; hora: string } | null }): LinhaDaFicha[] {
  const { caso: c, aparelho: a, estado: e, loja, temperatura: t } = x;
  const { hoje, relogio } = loja;
  const medida = (m: { valor: number; em: number } | null): string =>
    m === null ? 'Ninguém mediu' : `${grau(m.valor)}, ${relogio.dia(m.em) === horas.caiu.dia ? '' : `${diaDito(relogio.dia(m.em), hoje)}, `}às ${relogio.hora(m.em)}`;
  const fotos = fotosDe(e.valem);
  const pedido = e.ultimo('pedido');
  return [
    linha('A queda', `${maiuscula(diaDito(horas.caiu.dia, hoje))}, ${asHoras(horas, hoje)}`, c.queda.origem === 'servidor' ? `Às ${horas.caiu.hora}, o servidor da loja parou de dar sinal` : 'A hora que a loja informou'),
    linha('O aparelho', a.nome, [a.marcaModelo ?? 'Falta a marca e o modelo, que estão na etiqueta', a.compradoEm ? `comprado em ${diaInteiro(a.compradoEm)}` : ''].filter(Boolean).join(', ')),
    linha('O que aconteceu', maiuscula(c.oQueHouve)),
    linha('Antes da queda', medida(t.antes), null, t.antes === null),
    linha('Depois', medida(t.depois), t.quantasDepois > 1 ? 'A que foi mais longe, nas 24 horas seguintes' : null, t.depois === null),
    fotos.length
      ? linha('Fotos', `${fotos.length}, com a hora`, maiuscula(juntar([...new Set(fotos.map((p) => NOME_DA_FOTO[tipoDaFoto(p)] ?? 'outra'))])))
      : linha('Fotos', 'Nenhuma', `${a.etiquetaRef ? 'A da etiqueta está na ficha do aparelho. Falta' : 'Mande a da etiqueta e'} a do visor apagado`, true),
    linha('Número da instalação', c.instalacao, c.instalacao ? null : 'Está na conta de luz, no alto'),
    ...(pedido
      ? [linha('Protocolo', e.protocolo, e.protocolo ? `${maiuscula(diaDito(pedido.dia!, hoje))}${pedido.hora ? `, às ${pedido.hora}` : ''}` : 'A distribuidora é obrigada a dar o número')]
      : []),
  ];
}

// ───────────────────────────────────────────── o caso inteiro ─────────────────────────────

export interface ParaATelaDoCaso {
  caso: CasoLido;
  aparelho: AparelhoLido;
  loja: LojaNaNuvem;
  lojas: readonly LojaNaNuvem[];
  estado: EstadoDoCaso;
  temperatura: AntesEDepois;
  perdas: { perdas: readonly Perda[]; ate: string; mais: boolean };
  /** Desde quando há um pedido de conserto aberto deste aparelho. */
  pedidoDesde: number | null;
  veValores: boolean;
  /** Gerente ou presidente. */
  muda: boolean;
  quem: Pick<AuthUser, 'colaboradorId' | 'nome' | 'categoria'>;
}

const passoNaHistoria = (p: PassoLido, x: ParaATelaDoCaso) => ({
  id: p.id,
  titulo: tituloDoPasso(p),
  quando: `${maiuscula(diaDito(p.dia!, x.loja.hoje))}${p.hora ? `, às ${p.hora}` : ''}`,
  texto: [p.numero ? `Número ${p.numero}` : '', p.nota ?? '', x.veValores && p.valorCentavos !== null ? reais(p.valorCentavos) : '', `Anotado por ${quemFoi(p.porNome)}`]
    .filter(Boolean)
    .map(comPonto)
    .join(' '),
  foto: p.fotoRef,
});

/** Quem abriu, o gerente da loja ou o presidente mexe no caso; e quem anotou o último passo o desfaz. */
export const mexeNoCaso = (c: Pick<CasoLido, 'criadoPor'>, muda: boolean, quem: string | null | undefined): boolean => muda || (c.criadoPor !== null && c.criadoPor === (quem ?? null));
export const desfazOPasso = (p: Pick<PassoLido, 'por'>, muda: boolean, quem: string | null | undefined): boolean => muda || (p.por !== null && p.por === (quem ?? null));
/** O último passo que vale, sem as fotos: ele é o que se desfaz, porque os prazos contam na ordem. */
export const ultimoPasso = (valem: readonly PassoLido[]): PassoLido | null => valem.filter((p) => p.tipo !== 'foto').pop() ?? null;

/** O que a tela diz depois de guardar: a próxima data deles, já com o que acabou de ser anotado. */
export function feitoDoPasso(tipo: TipoDoPasso, e: EstadoDoCaso, hoje: string): string {
  if (tipo === 'foto') return 'Foto guardada, com a hora.';
  if (tipo === 'fim' || tipo === 'pago') return 'Guardado. O caso está encerrado.';
  if (tipo === 'conserto_antes') return `Anotado. Guarde ${GUARDE_AS_PROVAS}.`;
  if (tipo === 'ouvidoria') return `Guardado. Ela responde ${OUVIDORIA_RESPONDE}.`;
  if (tipo === 'aneel') return 'Guardado.';
  return `Guardado. ${comPonto(linhaDoCaso(e, hoje))}`;
}

export function telaDoCaso(x: ParaATelaDoCaso) {
  const { caso: c, aparelho: a, loja, estado: e, veValores: ve } = x;
  const { hoje, relogio } = loja;
  const quando = (ms: number): { dia: string; hora: string } => ({ dia: relogio.dia(ms), hora: relogio.hora(ms) });
  const horas = { caiu: quando(c.queda.caiuEm), voltou: c.queda.voltouEm === null ? null : quando(c.queda.voltouEm) };
  const marcadas = new Set(c.comida);
  const escolhidas = x.perdas.perdas.filter((p) => marcadas.has(p.id));
  const soma = somarPerdas(escolhidas);
  const pode = podeConsertar(e.conta, e.prazos, hoje);
  const ultimo = ultimoPasso(e.valem);
  const acabou = e.momento === 'fim';
  const mexe = mexeNoCaso(c, x.muda, x.quem.colaboradorId);
  return {
    id: c.id,
    versao: c.versao,
    lojaId: loja.id,
    loja: nomeDaLoja(x.lojas, loja.id),
    hoje,
    aparelho: { id: a.id, nome: a.nome },
    momento: e.momento,
    situacao: DO_MOMENTO[e.momento].nome,
    topo: faixaDoCaso(e, hoje),
    fazer: oQueFazer(e, { guardaComida: c.guardaComida, perdas: escolhidas.length, hoje }).map((f) => comQuemE(f, { muda: x.muda, mexe })),
    prazos: acabou ? [] : prazosNaTela(e, hoje),
    /** Só na conta que supõe o pedido de hoje: as datas mudam a cada dia que passa. */
    datasDeHoje: e.prazos.seFosseHoje && !acabou ? 'As datas são as de quem pede hoje.' : null,
    norma: {
      texto: `Arts. 602, 613, 617 e 618 da ${NORMA_DA_LUZ.nome}, lida em ${diaInteiro(NORMA_DA_LUZ.lidaEm)}. Vale para conta de luz em baixa tensão. Se faltar papel nosso, a conta deles para.`,
      fonte: NORMA_DA_LUZ.fonte as string,
    },
    naoPodem: acabou ? [] : naoPodemExigir(e, c.guardaComida, hoje),
    juntei: oQueJuntei(x, horas),
    fotos: fotosDe(e.valem).map((p) => ({
      id: p.id,
      nome: tituloDoPasso(p),
      ref: p.fotoRef!,
      quando: maiuscula(quandoDito(p.em, loja.agora, relogio)),
      /** A foto errada sai a qualquer hora; a que veio com a vistoria ou com a resposta sai com o passo dela. */
      tira: p.tipo === 'foto' && desfazOPasso(p, x.muda, x.quem.colaboradorId),
    })),
    comida: {
      /** De que dias saem as perdas que a tela oferece. */
      dias: `Do Desperdício de ${diaDito(horas.caiu.dia, hoje)}${x.perdas.ate > horas.caiu.dia ? ` a ${diaDito(x.perdas.ate, hoje)}` : ''}`,
      linhas: x.perdas.perdas.map((p) => ({
        id: p.id,
        nome: p.nome,
        quanto: quantoDito(p),
        quando: maiuscula(diaDito(p.dia, hoje)),
        foto: p.fotoRef,
        escolhida: marcadas.has(p.id),
        ...(ve ? { valor: p.valorCentavos === null ? null : reais(p.valorCentavos) } : {}),
      })),
      escolhidas: escolhidas.length,
      ...(ve && escolhidas.length ? { total: reais(soma.totalCentavos), semValor: soma.semValor ? `${plural(soma.semValor, 'item não tem', 'itens não têm')} o custo no estoque: o total é sem ${soma.semValor === 1 ? 'ele' : 'eles'}.` : null } : {}),
      mais: x.perdas.mais,
      vazio: `Nada no Desperdício desses dias. Anote em Estoque › Desperdício, com a foto, e escolha aqui. Vale até ${plural(DIAS_DEPOIS_DA_QUEDA, 'dia', 'dias')} depois da queda.`,
      dica: 'Não entra no pedido do aparelho: a ANEEL só cuida dele. A mesma norma diz que a distribuidora continua respondendo pelo resto (art. 599).',
    },
    textos: textosProntos({
      aparelho: { nome: a.nome, marcaModelo: a.marcaModelo },
      ...horas,
      oQueHouve: c.oQueHouve,
      guardaComida: c.guardaComida,
      instalacao: c.instalacao,
      contato: { nome: x.quem.nome || 'Alguém da equipe', cargo: cargoDito(x.quem.categoria) },
      protocolo: e.protocolo,
      pedidoEm: e.conta.pedido,
      respostaEm: e.conta.resposta?.dia ?? null,
      prazos: e.prazos,
      momento: e.momento,
      comida: escolhidas,
      veValores: ve,
      hoje,
    }),
    quemManda: QUEM_MANDA_E_UMA_PESSOA,
    conserto: {
      aberto: x.pedidoDesde === null ? null : textoDoPedidoAberto(x.pedidoDesde, loja.agora, relogio),
      pedido: {
        titulo: `${a.nome}: parou na queda de luz`,
        descricao: [`Parou na queda de luz de ${diaDito(horas.caiu.dia, hoje)}, ${asHoras(horas, hoje)}.`, comPonto(maiuscula(c.oQueHouve)), a.marcaModelo ? comPonto(`Marca e modelo: ${a.marcaModelo}`) : ''].filter(Boolean).join('\n'),
        equipamentoRef: a.nome,
        aparelhoId: a.id,
        prioridade: 'alta' as const,
      },
      aviso: pode
        ? null
        : {
            titulo: 'A vistoria ainda não aconteceu',
            texto: `Se consertar antes${limiteDe(e.prazos.vistoria) ? ` de ${diaDito(limiteDe(e.prazos.vistoria)!, hoje)}` : ''}, guarde ${GUARDE_AS_PROVAS}. Sem isso, eles podem dizer não.`,
          },
      /** Consertar antes da vistoria fica anotado no caso, no mesmo toque. */
      anota: !pode && !acabou && e.ultimo('conserto_antes') === null,
    },
    historia: [...e.valem].reverse().map((p) => passoNaHistoria(p, x)),
    abriu: `Aberto por ${quemFoi(c.criadoPorNome)} em ${diaDito(relogio.dia(c.criadoEm), hoje)}`,
    dados: {
      oQueHouve: c.oQueHouve,
      guardaComida: c.guardaComida,
      instalacao: c.instalacao,
      caiuDia: horas.caiu.dia,
      caiuHora: horas.caiu.hora,
      voltouDia: horas.voltou?.dia ?? null,
      voltouHora: horas.voltou?.hora ?? null,
      /** A que veio do servidor da loja não se muda: é ela que vale como prova. A da volta, sim: o computador pode ter ligado depois da luz. */
      mudaCaiu: c.queda.origem === 'pessoa',
    },
    pode: {
      anotar: !acabou,
      mudar: mexe && !acabou,
      decidir: x.muda && !acabou,
      /** Quanto eles pagaram, só para quem vê valores. */
      valores: ve,
      desfazer: ultimo && desfazOPasso(ultimo, x.muda, x.quem.colaboradorId) ? { passoId: ultimo.id, titulo: tituloDoPasso(ultimo) } : null,
    },
  };
}
export type TelaDoCaso = ReturnType<typeof telaDoCaso>;

// ───────────────────────────────────────────── a lista e o que pede você ────────────────────────

/** "Eles têm até quinta, 28/01 para vir olhar": uma linha, na lista. */
export function linhaDoCaso(e: EstadoDoCaso, hoje: string): string {
  const { prazos: p, momento } = e;
  const parado = papelEmAberto(e);
  if (parado && momento !== 'fim' && momento !== 'negou') return `Falta entregar um papel desde ${diaDito(parado, hoje)}`;
  switch (momento) {
    case 'pedir':
      return hoje > p.ultimoDia ? 'Passou o prazo para pedir' : 'Peça hoje à distribuidora. O texto está pronto';
    case 'vistoria':
      return elesTem(p.vistoria, hoje, ' para vir olhar');
    case 'passou':
      return `O prazo era ${ate(p.vistoria, hoje)}. A loja já pode consertar`;
    case 'resposta':
      return elesTem(p.resposta, hoje, ' para responder');
    case 'sem_resposta':
      return `O prazo da resposta era ${ate(p.resposta, hoje)}`;
    case 'negou':
      return e.ultimo('ouvidoria') ? 'A reclamação já está na Ouvidoria' : 'Ainda dá para reclamar';
    case 'pagar':
      return elesTem(p.pagamento, hoje, ' para consertar, trocar ou pagar');
    case 'sem_pagamento':
      return `O prazo era ${ate(p.pagamento, hoje)}`;
    case 'fim':
      return comoAcabou(e, hoje);
  }
}

export interface PedeNaLuz {
  /** O que a pessoa lê: "Freezer da batata: a vistoria é hoje". */
  titulo: string;
  texto: string;
  /** O dia de que se fala: o aviso sai uma vez por momento e por dia limite. */
  dia: string | null;
}

/** O que este caso pede hoje; nulo = só esperar. A mesma decisão em "O que pede você", no aviso e no Mister. */
export function oQuePedeOCaso(e: EstadoDoCaso, nome: string, hoje: string): PedeNaLuz | null {
  const { prazos: p, momento } = e;
  const parado = papelEmAberto(e);
  if (parado && momento !== 'fim' && momento !== 'negou') return { titulo: `${nome}: falta entregar um papel`, texto: `Desde ${diaDito(parado, hoje)}, a conta da distribuidora está parada`, dia: parado };
  switch (momento) {
    case 'pedir':
      return hoje > p.ultimoDia ? null : { titulo: `${nome}: peça hoje à distribuidora`, texto: `O texto está pronto. Com o pedido de hoje, ela tem ${ate(p.vistoria, hoje)} para vir olhar`, dia: null };
    case 'vistoria':
      return limiteDe(p.vistoria) === hoje ? { titulo: `${nome}: a vistoria é hoje`, texto: 'A distribuidora tem até o fim do dia', dia: hoje } : null;
    case 'passou':
      return { titulo: `${nome}: ninguém veio olhar`, texto: 'O prazo passou, e a loja já pode consertar', dia: limiteDe(p.vistoria) };
    case 'sem_resposta':
      return { titulo: `${nome}: passou o prazo da resposta`, texto: `Era ${ate(p.resposta, hoje)}. Dá para reclamar`, dia: limiteDe(p.resposta) };
    case 'negou':
      return e.ultimo('ouvidoria') ? null : { titulo: `${nome}: a distribuidora disse não`, texto: 'Ainda dá para reclamar na Ouvidoria. O texto está pronto', dia: e.conta.resposta!.dia };
    case 'sem_pagamento':
      return { titulo: `${nome}: passou o prazo da distribuidora`, texto: `Era ${ate(p.pagamento, hoje)} para consertar, trocar ou pagar`, dia: limiteDe(p.pagamento!) };
    default:
      return null;
  }
}
