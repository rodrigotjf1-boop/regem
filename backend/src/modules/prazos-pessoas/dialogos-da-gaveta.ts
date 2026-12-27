import { licencaDoPai, prazoDaRescisao, somarDias } from './contas-dos-prazos';
import type { AcaoDoEvento } from './eventos-dos-prazos';
import type { ChaveDaAcao, ContextoDaGaveta } from './gaveta-do-prazo';
import { parteDaExperiencia, type LinhaDoPrazo, type PessoaDosPrazos } from './linhas-dos-prazos';
import { diaBr, diaComSemana, primeiroNome } from './textos';

// O DIÁLOGO de cada botão da gaveta: o que vai acontecer, o dia que se diz e entre quais dias ele cabe. A tela mostra o que sai daqui, e quem
// grava confere o dia pela MESMA função (V74). Sem banco e sem relógio.

/** O dia que a pessoa informa. `valor` nulo: ela escolhe, sem sugestão. */
export interface CampoDeDia {
  rotulo: string;
  min: string;
  max: string;
  valor: string | null;
}
export interface DialogoDaAcao {
  titulo: string;
  pares: Array<{ nome: string; valor: string; nota: string | null }>;
  textos: string[];
  dia: CampoDeDia | null;
  confirmar: string;
}

type Contexto = Pick<ContextoDaGaveta, 'hoje' | 'pessoa' | 'loja'>;
type Montar = (nome: string, p: PessoaDosPrazos, l: LinhaDoPrazo, c: Contexto) => Partial<DialogoDaAcao> & Pick<DialogoDaAcao, 'titulo' | 'confirmar'>;

/** Até quando atrás se anota um passo de uma saída ou de umas férias. */
const ATRAS = 60;
const par = (nome: string, valor: string, nota: string | null = null): DialogoDaAcao['pares'][number] => ({ nome, valor, nota });
const menor = (a: string, b: string): string => (a < b ? a : b);
const ateHoje = (rotulo: string, desde: string, c: Contexto, valor: string | null = c.hoje): CampoDeDia => ({
  rotulo, min: somarDias(menor(desde, c.hoje), -ATRAS), max: c.hoje, valor,
});

/** Até que dia dá para pedir "lembrar depois": o último dia seguro; se ele já passou, a data da lei; sem nenhum à frente, uma semana. */
export function lembrarAte(l: Pick<LinhaDoPrazo, 'situacao' | 'data' | 'seguro'>, hoje: string): string {
  const aFrente = [l.seguro, l.data].find((d): d is string => d !== null && d > hoje);
  const umMes = somarDias(hoje, 30);
  if (l.situacao === 'falta') return aFrente && aFrente < umMes ? aFrente : umMes;
  return aFrente ?? somarDias(hoje, 7);
}

const DIALOGOS: Partial<Record<ChaveDaAcao, Montar>> = {
  renovar: (nome, p, _l, c) => ({
    titulo: `Renovar a experiência de ${nome}?`, confirmar: 'Renovar',
    pares: [
      par('Vai até', diaComSemana(p.experiencia!.fim2, c.hoje)), par('Assinar até', diaComSemana(p.experiencia!.fim1, c.hoje)),
      par('Quem informa o governo', 'A contabilidade, com estas datas'),
    ],
    textos: ['É a única renovação que a lei permite. O papel para assinar fica pronto aqui.'],
  }),
  renovou_a_tempo: (nome, p, _l, c) => ({
    titulo: `A renovação de ${nome} foi assinada a tempo?`, confirmar: 'Foi assinada',
    pares: [par('Vai até', diaComSemana(p.experiencia!.fim2, c.hoje))],
    textos: [`Só vale com o papel assinado até ${diaComSemana(p.experiencia!.fim1, c.hoje)}. Sem ele, já é contrato normal.`],
    dia: { rotulo: 'Assinada em', min: p.admissao!, max: p.experiencia!.fim1, valor: null },
  }),
  segue: (nome, p, _l, c) => ({
    titulo: `${nome} segue até o 90º dia?`, confirmar: 'Segue',
    pares: [par('Vai até', diaComSemana(p.experiencia!.fim2, c.hoje))],
    textos: ['O contrato já diz as duas datas: não precisa de outro papel. O prazo do 90º dia aparece aqui depois do 45º.'],
  }),
  fica: (nome, p, _l, c) => ({
    titulo: `${nome} fica na equipe?`, confirmar: 'Fica',
    textos: [`Não precisa de papel. Depois de ${diaComSemana(p.experiencia!.fim2, c.hoje)}, o contrato passa a ser normal, sem prazo.`],
  }),
  virou_normal: (nome, p) => ({
    titulo: `O contrato de ${nome} já é normal?`, confirmar: 'Já é normal',
    textos: [`Sem a renovação assinada até ${diaBr(p.experiencia!.fim1)}, o contrato virou normal, sem prazo. Este aviso sai da lista.`],
  }),
  encerrar: (nome, p, _l, c) => {
    const { fim } = parteDaExperiencia(p.experiencia!, c.hoje);
    const { prazo, seguro } = prazoDaRescisao(fim, c.loja.feriadosDaCidade);
    return {
      titulo: `Encerrar no dia ${diaBr(fim)}?`, confirmar: 'Encerrar no dia',
      pares: [
        par('Último dia de trabalho', diaComSemana(fim, c.hoje)), par('Aviso prévio e 40% do FGTS', 'Não tem'),
        par('Pagar a rescisão até', diaComSemana(prazo, c.hoje), seguro === prazo ? null : `Último dia seguro: ${diaComSemana(seguro, c.hoje)}`),
      ],
      textos: [`O papel fica pronto aqui para imprimir. Quem conversa com ${nome} é você.`],
    };
  },
  conta_chegou: (nome, p, _l, c) => ({
    titulo: `A conta da rescisão de ${nome} chegou?`, confirmar: 'Anotar', textos: ['A conta e a guia do FGTS, mandadas pela contabilidade.'], dia: ateHoje('Chegou em', p.saiuEm!, c),
  }),
  paguei: (nome, p, _l, c) => ({
    titulo: `Já pagou a rescisão de ${nome}?`, confirmar: 'Guardar', textos: ['Sem o comprovante, o prazo continua aberto.'], dia: ateHoje('Pago em', p.saiuEm!, c, p.rescisao.pagoEm ?? c.hoje),
  }),
  exame_feito: (nome, p, _l, c) => ({
    titulo: `O exame de saída de ${nome} foi feito?`, confirmar: 'Anotar', textos: ['Só o dia. O resultado não entra aqui.'], dia: ateHoje('Feito em', p.saiuEm!, c),
  }),
  papeis_entregues: (nome, p, _l, c) => ({
    titulo: `Entregou os papéis da saída de ${nome}?`, confirmar: 'Anotar', textos: ['Com a assinatura de quem recebeu.'], dia: ateHoje('Entregues em', p.saiuEm!, c),
  }),
  papel_entregue: (nome, _p, l, c) => ({
    titulo: `Entregou o papel das férias de ${nome}?`, confirmar: 'Anotar', textos: ['Guarde a via assinada: é ela que prova o dia.'], dia: ateHoje('Entregue em', l.data!, c),
  }),
  ferias_pagas: (nome, _p, l, c) => ({
    titulo: `Já pagou as férias de ${nome}?`, confirmar: 'Anotar', textos: ['O aviso do pagamento sai da lista.'], dia: ateHoje('Pagas em', l.data!, c),
  }),
  ja_avisei: (nome) => ({
    titulo: `Já avisou a contabilidade sobre ${nome}?`, confirmar: 'Já avisei', textos: ['O aviso sai da lista. Se vier outro afastamento, ele volta.'],
  }),
  turnos_cobertos: (nome) => ({
    titulo: `Os turnos de ${nome} já têm gente?`, confirmar: 'Já cobri', textos: ['O aviso sai da lista. As datas da licença continuam anotadas.'],
  }),
  nasceu: (_nome, p, _l, c) => {
    const { dia } = p.licenca!;
    const desde = somarDias(menor(dia, c.hoje), -2 * ATRAS);
    return {
      titulo: 'Nasceu?', confirmar: 'Anotar', textos: [`A data prevista era ${diaBr(dia)}, com ${licencaDoPai(dia).dias} dias de licença. Com o dia certo, o Regem refaz as datas. Só a data.`],
      dia: { rotulo: 'Nasceu em', min: desde, max: c.hoje, valor: null },
    };
  },
  salario_certo: (nome) => ({
    titulo: `O salário de ${nome} está certo?`, confirmar: 'Está certo', textos: ['Anote só depois de a contabilidade responder. Se o piso mudar, o Regem confere de novo.'],
  }),
  desfazer_ferias: (nome, p, l) => {
    const m = p.naEscala.find((x) => l.id.endsWith(x.id));
    return {
      titulo: `Desfazer as férias de ${nome}?`, confirmar: 'Desfazer',
      textos: [`Elas saem daqui e da Escala${m ? `: de ${diaBr(m.comeca)} a ${diaBr(m.termina)}` : ''}. Os turnos que saíram desses dias não voltam sozinhos.`],
    };
  },
};

/** Nulo: o botão não abre diálogo (leva a outra tela, imprime, ou tem formulário próprio). */
export function dialogoDa(chave: ChaveDaAcao, l: LinhaDoPrazo, c: Contexto): DialogoDaAcao | null {
  const fechado = (d: ReturnType<Montar>): DialogoDaAcao => ({ pares: [], textos: [], dia: null, ...d });
  if (chave === 'adiar') {
    const amanha = somarDias(c.hoje, 1);
    return fechado({
      titulo: 'Lembrar depois', confirmar: 'Lembrar nesse dia', textos: ['Até lá, este prazo não pede você. Ele continua na lista, com a mesma data.'],
      dia: { rotulo: 'Lembrar em', min: amanha, max: lembrarAte(l, c.hoje), valor: amanha },
    });
  }
  if (chave === 'reajuste_feito')
    return fechado({ titulo: 'O reajuste já está na folha?', confirmar: 'Já está', textos: ['O próximo aviso é o do reajuste do ano que vem.'] });
  const montar = DIALOGOS[chave];
  return montar && c.pessoa ? fechado(montar(primeiroNome(c.pessoa.nome), c.pessoa, l, c)) : null;
}

/** O que cada botão grava no histórico, e em que tipo de prazo ele existe. Os outros só mostram, levam a outra tela ou mandam um recado. */
export const O_QUE_GRAVA: Partial<Record<ChaveDaAcao, readonly [acao: AcaoDoEvento, tipo: LinhaDoPrazo['tipo'] | null]>> = {
  ja_avisei: ['feito', 'afasta'], turnos_cobertos: ['feito', 'pai'], salario_certo: ['feito', 'piso'], reajuste_feito: ['feito', 'base'], papel_entregue: ['feito', 'papel'],
  ferias_pagas: ['feito', 'pagar'], renovar: ['renovou', 'exper'], renovou_a_tempo: ['renovou', 'exper'], segue: ['segue', 'exper'], fica: ['fica', 'exper'],
  virou_normal: ['normal', 'exper'], encerrar: ['encerra', 'exper'], conta_chegou: ['conta', 'rescisao'], paguei: ['pago', 'rescisao'], exame_feito: ['exame', 'rescisao'],
  papeis_entregues: ['papeis', 'rescisao'], nasceu: ['licenca', 'pai'], desfazer_ferias: ['desfeito', null], adiar: ['adiado', null],
};

/** O evento de um botão: o dia dito (ou o de hoje) e até quando. */
export function eventoDa(chave: ChaveDaAcao, dito: string | null, c: Contexto): { acao: AcaoDoEvento; dia: string; ate: string | null } | null {
  const grava = O_QUE_GRAVA[chave];
  if (!grava) return null;
  const [acao] = grava;
  if (acao === 'adiado') return { acao, dia: c.hoje, ate: dito };
  if (acao === 'renovou') return { acao, dia: dito ?? c.hoje, ate: c.pessoa!.experiencia!.fim2 };
  if (acao === 'encerra') return { acao, dia: parteDaExperiencia(c.pessoa!.experiencia!, c.hoje).fim, ate: null };
  return { acao, dia: dito ?? c.hoje, ate: null };
}
