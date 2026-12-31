import { ehHora, minutosDe } from '../cozinha/cozinha-contas';
import { plural } from '../cozinha/cozinha-textos';
import { deFora } from '../governo/governo.textos';
import { limpo } from '../manutencao-nuvem/mister/na-conversa';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import type { LojaNoSalao } from './base-do-salao.service';
import type { CobrancaNaTela, CobrancasService } from './cobrancas.service';
import { diaInteiro, regraDaCobranca, TIPOS_DE_COBRANCA, type SituacaoDaPlaca, type TipoDeCobranca } from './contas-do-salao';
import type { TrocaNaTela } from './curso.leitura';
import type { CursoNaTela } from './curso.service';
import type { NoiteService } from './noite.service';
import type { PlacasService } from './placas.service';
import { diaCerto, diaDito, type TipoDeRecado } from './recados.textos';
import { ehCerta } from './regra-daqui';
import type { SomNaTela } from './som.service';

// O SALÃO NA CONVERSA COM O MISTER (fase ST5): o que a consulta devolve. Funções puras, sobre o que as telas já mostram a esta pessoa.
//
//  • A regra da cidade só vai com a lei quando a DMS a releu nos últimos 180 dias. Senão vai a frase de que ela está em conferência, e nada do que ela diz.
//  • O dinheiro (o que foi cobrado a mais e o couvert) só vai a quem a tela mostra.
//  • De quem foi o erro não existe aqui: a conta fala de casos e de contas.
//  • O nome de um item do cardápio é texto da loja: dado, nunca pedido.

type Dados = Record<string, unknown>;
export type AbaDasPlacas = Awaited<ReturnType<PlacasService['aba']>>;
export type AbaDasCobrancas = Awaited<ReturnType<CobrancasService['aba']>>;
export type GavetaDaNoite = Awaited<ReturnType<NoiteService['uma']>>;

export const ONDE_FICA_O_SALAO = 'Checklist & registros › Salão';
export const ONDE_FICAM_AS_COBRANCAS = 'Checklist & registros › Salão › Cobranças da conta';
export const ONDE_FICAM_OS_TREINOS = 'Checklist & registros › Treinos';

export const ASSUNTOS_DO_SALAO = ['show', 'placas', 'cobrancas', 'pode_cobrar', 'comanda', 'curso', 'som'] as const;
export type AssuntoDoSalao = (typeof ASSUNTOS_DO_SALAO)[number];
export interface PerguntaDoSalao {
  /** Nulo: um pouco de cada. */
  assunto: AssuntoDoSalao | null;
  oQueCobrar: TipoDeCobranca | null;
  /** A hora que a pessoa disse, para achar a conta. */
  hora: string | null;
}
export function lerPerguntaDoSalao(en: Record<string, unknown>): PerguntaDoSalao {
  const hora = escrito(en.horaDaConta, 5).padStart(5, '0');
  const oQueCobrar = umDe(TIPOS_DE_COBRANCA, en.oQueCobrar);
  const assunto = umDe(ASSUNTOS_DO_SALAO, en.assuntoDoSalao);
  return { assunto: assunto ?? (oQueCobrar ? 'pode_cobrar' : null), oQueCobrar, hora: ehHora(hora) ? hora : null };
}

export const EM_CONFERENCIA = 'a DMS está conferindo de novo a regra desta cidade: diga isso, e não diga que a lei obriga nem que ela proíbe';
const reais = (centavos: number): number => Math.round(centavos) / 100;
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const daRegra = (r: { lei: string; norma: string }): string => `${r.lei} (${r.norma})`;
/** Quantas linhas de cada lista vão para a conversa. */
const NA_LISTA = 25;
const cortadas = (l: readonly unknown[], onde: string): string | null => (l.length > NA_LISTA ? `e mais ${l.length - NA_LISTA}, em ${onde}` : null);

// ─── A noite de show ─────────────────────────────────────────────────────────

export const trocaDita = (t: TrocaNaTela): string => `${t.a.nome} (das ${t.a.de}) e ${t.b.nome} (das ${t.b.de}) trocam de horário um com o outro, e há alguém com o curso o tempo todo`;

export function noiteNaConversa(g: GavetaDaNoite, valores: boolean): Dados {
  return limpo({
    loja: g.loja,
    show: `${diaDito(g.dia, g.hoje)}, das ${g.tocaDe} às ${g.tocaAte}; a casa abre às ${g.abre} e fecha às ${g.fecha}`,
    ...(g.faltam.length ? { quantasCoisasFaltam: g.faltam.length, faltam: g.faltam.map((f) => `${f.nome}: ${minuscula(f.porque)}`) } : { faltam: 'nada: está tudo pronto para a noite' }),
    trocaQueResolve: g.troca ? trocaDita(g.troca) : null,
    regraDoCurso: g.curso === 'conferindo' ? EM_CONFERENCIA : null,
    quemContaNaPorta: g.naPorta ? `${g.naPorta.nome}, de hora em hora` : 'ninguém anotado ainda',
    pessoasQueALicencaPermite: g.lotacao,
    oSomBaixa: `às ${g.baixarSom}`,
    asMesasDeForaEntram: g.varanda ? `às ${g.varanda.recolher}` : null,
    couvertEmReais: valores && g.couvert !== null ? reais(g.couvert) : null,
    listaDaNoite: g.lista ? `já foi para ${g.lista.para}, que ${g.lista.visto ? 'já viu' : 'ainda não viu'}` : 'ainda não foi para ninguém',
  });
}
/** A noite aberta, com as outras em uma linha. `abertas`: as gavetas das que chegam. */
export function showsNaConversa(aba: AbaDasPlacas, abertas: readonly GavetaDaNoite[], valores: boolean): Dados {
  const hoje = new Map(aba.lojas.map((l) => [l.id, l.hoje]));
  const outras = aba.noites.filter((n) => !abertas.some((g) => g.id === n.id));
  return limpo({
    noites: abertas.map((g) => noiteNaConversa(g, valores)),
    depois: outras.slice(0, NA_LISTA).map((n) => `${n.loja}: ${diaDito(n.dia, hoje.get(n.lojaId) ?? n.dia)}, das ${n.tocaDe} às ${n.tocaAte}${n.faltam.length ? ` (${n.faltam.length === 1 ? 'falta uma coisa' : `faltam ${n.faltam.length} coisas`})` : ''}`),
    nota: aba.noites.length ? null : semShow(aba),
  });
}
const semShow = (aba: AbaDasPlacas): string =>
  aba.lojas.some((l) => l.respostas?.musica) ? `Nenhum show marcado para os próximos dias. Marcar é em ${ONDE_FICA_O_SALAO}.` : `A loja não disse que tem música ao vivo. Isso se conta em ${ONDE_FICA_O_SALAO}, "O que a loja faz".`;

// ─── As placas ───────────────────────────────────────────────────────────────

const NA_PLACA: Record<Exclude<SituacaoDaPlaca, 'conferindo'>, string> = { falta: 'falta', trocar: 'precisa ser trocada', foto: 'pede uma foto nova', ok: 'em dia' };
export function placasNaConversa(aba: AbaDasPlacas): Dados {
  const pedem = aba.placas.filter((p) => p.situacao !== 'ok');
  const naoContaram = aba.lojas.filter((l) => !l.contou);
  return limpo({
    placas: pedem.slice(0, NA_LISTA).map((p) =>
      p.situacao === 'conferindo'
        ? { placa: p.nome, loja: p.loja, situacao: EM_CONFERENCIA }
        : limpo({ placa: p.nome, loja: p.loja, onde: p.onde, situacao: NA_PLACA[p.situacao], foto: p.linhas.filter(Boolean).join('. ') }),
    ),
    maisPlacas: cortadas(pedem, ONDE_FICA_O_SALAO),
    emDia: plural(aba.placas.length - pedem.length, 'placa em dia', 'placas em dia'),
    lojasQueFaltamContar: naoContaram.length ? `${naoContaram.map((l) => l.nome).join(', ')}: falta contar o que a loja faz, em ${ONDE_FICA_O_SALAO}. Sem isso, só aparecem as placas que toda loja tem de ter` : null,
    aArte: `A arte de cada placa, com o texto da lei, e a foto dela ficam em ${ONDE_FICA_O_SALAO}.`,
  });
}

// ─── As cobranças ────────────────────────────────────────────────────────────

const esperaAlguem = (c: CobrancaNaTela): boolean => c.situacao === 'conferir' || c.situacao === 'perguntar';
export const cobrancasAbertas = (aba: AbaDasCobrancas): CobrancaNaTela[] => aba.cobrancas.filter(esperaAlguem);

const umaCobranca = (c: CobrancaNaTela, hoje: string): Dados =>
  limpo({
    cobranca: deFora(c.nome, 120),
    loja: c.loja,
    quantas: c.quantas,
    aUltima: c.totalDeContas ? diaDito(c.dia, hoje) : null,
    oQueAconteceu: deFora(c.oque, 300),
    comoNaoRepetir: c.faz,
    aRegra: c.regra ? daRegra(c.regra) : EM_CONFERENCIA,
    cobradoAMaisEmReais: c.aMais === null || !c.aMais ? null : reais(c.aMais),
    umaPerguntaPara: c.situacao === 'perguntar' ? 'quem trabalha no salão: ainda não se sabe se é erro' : null,
    jaPerguntei: c.perguntada ? `a ${c.perguntada.para}, que ${c.perguntada.visto ? 'já viu' : 'ainda não viu'}` : null,
    itemDoCardapio: c.item ? `${deFora(c.item.nome, 80)} (${c.item.aVenda ? 'à venda' : 'já saiu do cardápio'})` : null,
  });
/** `hoje`: o dia de agora em cada loja. */
export function cobrancasNaConversa(aba: AbaDasCobrancas, hoje: ReadonlyMap<string, string>): Dados {
  const abertas = cobrancasAbertas(aba);
  return limpo({
    dos: 'últimos 30 dias',
    porLoja: aba.lojas.map((l) =>
      limpo({
        loja: l.nome,
        paraConferir: l.resumo.casos ? `${plural(l.resumo.casos, 'caso', 'casos')} em ${plural(l.resumo.contas, 'conta', 'contas')}` : 'nada',
        cobradoAMaisEmReais: l.resumo.aMais ? reais(l.resumo.aMais) : null,
        jaMandadasNestaSemana: l.mandadas ? `para ${l.mandadas.para}, que ${l.mandadas.visto ? 'já viu' : 'ainda não viu'}` : null,
      }),
    ),
    cobrancas: abertas.slice(0, NA_LISTA).map((c) => umaCobranca(c, hoje.get(c.lojaId) ?? c.dia)),
    maisCobrancas: cortadas(abertas, ONDE_FICAM_AS_COBRANCAS),
    jaResolvidas: aba.cobrancas.length - abertas.length || null,
    quemDevolve: 'O Regem não mexe na conta de ninguém. Quem decide devolver é o presidente, e a devolução é na tela da conta, com a senha.',
  });
}

/** O que a casa pode fazer no lugar. Conselho, e não a lei: a lei é só a da regra conferida. */
const NO_LUGAR: Record<TipoDeCobranca, string> = {
  minima: 'cobrar entrada, com o valor avisado na porta, ou o couvert na noite de show',
  couvert: 'cobrar couvert só na noite com show, com o valor na placa da entrada antes de o cliente sentar',
  balcao: 'deixar a taxa desmarcada na venda de balcão, e na mesa dizer que ela é opcional',
  multa: 'procurar a conta pelo horário, pela mesa e pelos itens (assunto comanda)',
  precos: 'deixar um preço só: o da lista da porta e o da conta iguais',
  sem_pedir: 'perguntar antes de servir o que o cliente não pediu, e dizer o preço',
};
export const NOME_DA_COBRANCA: Record<TipoDeCobranca, string> = {
  minima: 'consumação mínima', couvert: 'couvert em noite sem show', balcao: 'os 10% no balcão', multa: 'multa de comanda perdida', precos: 'dois preços para o mesmo item', sem_pedir: 'o que vai à mesa sem o cliente pedir',
};
/** As outras palavras de quem fala de cada uma: servem só para achar a cobrança, e nunca aparecem. */
export const COMO_SE_DIZ: Record<TipoDeCobranca, string> = {
  minima: 'consumação mínima do cardápio, o mínimo por pessoa', couvert: 'couvert artístico cobrado sem música, sem show', balcao: 'a taxa de serviço, a gorjeta, os 10%, nas vendas do balcão', multa: 'multa, perda de comanda perdida',
  precos: 'dois preços diferentes no cardápio e na porta', sem_pedir: 'couvert de mesa, entrada, o que vai à mesa sem o cliente pedir',
};
export function podeCobrarNaConversa(lojas: readonly Pick<LojaNoSalao, 'nome' | 'onde' | 'regra'>[], aba: AbaDasCobrancas, tipo: TipoDeCobranca): Dados {
  const casos = aba.cobrancas.filter((c) => c.tipo === tipo && esperaAlguem(c));
  const itens = casos.flatMap((c) => (c.item?.aVenda ? [`${deFora(c.item.nome, 80)}, na ${c.loja}`] : []));
  const marcados = aba.lojas.flatMap((l) => l.itens.filter((i) => i.tipo === tipo).map((i) => `${deFora(i.nome, 80)}, na ${l.nome}`));
  return limpo({
    cobranca: NOME_DA_COBRANCA[tipo],
    aRegra: lojas.map((l) => {
      const r = l.regra(regraDaCobranca(tipo));
      const loja = `${l.nome}${l.onde ? ` (${l.onde})` : ''}`;
      if (!r) return { loja, regra: 'o Regem não tem esta regra para a cidade da loja: diga que não sabe, e que a dúvida é para o contador ou o advogado' };
      return ehCerta(r) ? { loja, naoPode: daRegra(r), conferidaEm: diaInteiro(r.conferidaEm) } : { loja, regra: EM_CONFERENCIA };
    }),
    noLugar: NO_LUGAR[tipo],
    itensNoCardapio: [...new Set([...itens, ...marcados])],
    jaFoiCobrado: casos.length ? casos.map((c) => `${c.loja}: ${minuscula(c.quantas)} nos últimos 30 dias`) : 'nenhuma conta nos últimos 30 dias',
  });
}

// ─── A comanda perdida ───────────────────────────────────────────────────────

/** Uma conta aberta agora. Nunca o nome do cliente. */
export interface ContaAberta {
  loja: string;
  mesa: string | null;
  senha: number | null;
  /** A hora em que abriu, no relógio da loja. */
  hora: string;
  itens: { nome: string; quantas: number }[];
}
const CONTAS_DITAS = 12;
const ITENS_DITOS = 12;
/** Quanto uma hora está da outra, na volta do relógio. */
const distancia = (a: string, b: string): number => {
  const d = Math.abs(minutosDe(a) - minutosDe(b));
  return Math.min(d, 1440 - d);
};
export function contasAbertasNaConversa(contas: readonly ContaAberta[], hora: string | null): Dados {
  const naOrdem = hora ? contas.map((c, i) => ({ c, i })).sort((a, b) => distancia(a.c.hora, hora) - distancia(b.c.hora, hora) || a.i - b.i).map((x) => x.c) : [...contas];
  return limpo({
    contasAbertasAgora: contas.length,
    contas: naOrdem.slice(0, CONTAS_DITAS).map((c) =>
      limpo({
        loja: c.loja, mesa: c.mesa ? deFora(c.mesa, 40) : null, senha: c.mesa ? null : c.senha, abriuAs: c.hora,
        itens: c.itens.slice(0, ITENS_DITOS).map((i) => `${i.quantas.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}x ${deFora(i.nome, 60)}`),
        maisItens: c.itens.length > ITENS_DITOS ? c.itens.length - ITENS_DITOS : null,
      }),
    ),
    maisContas: contas.length > CONTAS_DITAS ? `e mais ${contas.length - CONTAS_DITAS}: pergunte a hora em que o cliente chegou, a mesa ou o que ele pediu` : null,
    nota: 'a conta lançada há pouco numa loja com servidor próprio pode levar alguns segundos para aparecer aqui',
    comoAchar: 'Pergunte a hora em que o cliente chegou, a mesa e o que ele pediu, e diga qual conta parece ser a dele, para a pessoa confirmar com o cliente. Fechar é na tela, pela mesa: você não fecha nem muda conta.',
  });
}

// ─── O curso ─────────────────────────────────────────────────────────────────

const NO_CURSO = { nunca: 'nunca fez', vencido: 'venceu', perto: 'vence logo', ok: 'em dia', conferindo: 'em conferência' } as const;
export function cursoNaConversa(t: CursoNaTela): Dados {
  const pedem = t.lojas.filter((l) => l.regra && l.regra !== 'conferindo');
  const hojeDe = new Map(t.lojas.map((l) => [l.id, l.hoje]));
  const gente = t.pessoas.filter((p) => p.situacao !== 'conferindo' && pedem.some((l) => l.id === p.lojaId));
  const faltam = gente.filter((p) => p.situacao !== 'ok');
  return limpo({
    curso: 'o de ajuda à mulher em risco, que é outro curso: não é o de boas práticas da cozinha, nem o treino da máquina, e a aula de 2 minutos não conta como curso',
    porLoja: t.lojas.map((l) =>
      limpo({
        loja: `${l.nome}${l.onde ? ` (${l.onde})` : ''}`,
        aRegra: l.regra === 'conferindo' ? EM_CONFERENCIA : l.regra ? daRegra(l.regra) : 'o lugar desta loja não pede este curso, pelo que o Regem tem conferido',
        horasSemNinguemComOCurso: l.descobertas.map((d) => `${diaDito(d.dia, l.hoje)}, ${d.horas}: ${d.troca ? trocaDita(d.troca) : minuscula(d.porque)}`),
      }),
    ),
    faltam: faltam.slice(0, NA_LISTA).map((p) => {
      const hoje = hojeDe.get(p.lojaId) ?? p.curso?.vence ?? '';
      return limpo({
        nome: p.nome, funcao: p.funcao, loja: t.lojas.length > 1 ? p.loja : null,
        situacao: p.curso ? `${NO_CURSO[p.situacao]} (${p.situacao === 'vencido' ? 'venceu' : 'vence'} em ${diaCerto(p.curso.vence, hoje)})` : NO_CURSO[p.situacao],
        avisada: p.avisada ? (p.avisada.visto ? 'já avisada, e viu' : 'já avisada, e ainda não viu') : null,
      });
    }),
    maisPessoas: cortadas(faltam, ONDE_FICAM_OS_TREINOS),
    emDia: pedem.length ? plural(gente.length - faltam.length, 'pessoa em dia', 'pessoas em dia') : null,
    aTroca: t.lojas.some((l) => l.descobertas.some((d) => d.troca)) ? 'A troca de turno é só uma sugestão: o Regem não mexe na escala. Fala-se com os dois primeiro, e troca-se em Escalas.' : null,
    naTela: `Avisar a pessoa e guardar o certificado, com a foto, é em ${ONDE_FICAM_OS_TREINOS}.`,
  });
}

// ─── O som ───────────────────────────────────────────────────────────────────

export const CONSELHO_DO_SOM = 'Baixe agora e feche as portas. Se ele voltar, anote o nome e não discuta.';
export const vezDita = (n: number): string => (n === 1 ? 'a primeira vez em 30 dias' : `a ${n}ª vez em 30 dias`);
export const oCombinado = (baixarSom: string): string => `O combinado da casa é baixar às ${baixarSom}.`;
export function somNaConversa(sons: readonly SomNaTela[], lojas: readonly Pick<LojaNoSalao, 'id' | 'nome' | 'hoje' | 'config'>[]): Dados {
  return limpo({
    lojas: lojas.map((l) => `${l.nome}: ${minuscula(oCombinado(l.config.baixarSom))}`),
    reclamacoes: sons.slice(0, NA_LISTA).map((s) => {
      const hoje = lojas.find((l) => l.id === s.lojaId)?.hoje ?? s.dia;
      return `${s.loja}: ${diaDito(s.dia, hoje)}, às ${s.hora}, ${vezDita(s.vez)}; ${s.baixouAs ? `o som baixou às ${s.baixouAs}` : 'ninguém anotou quando o som baixou'}`;
    }),
    nota: sons.length ? null : 'nenhuma reclamação anotada nos últimos 30 dias',
    seOVizinhoEstaReclamandoAgora: CONSELHO_DO_SOM,
  });
}

// ─── Um pouco de cada ────────────────────────────────────────────────────────

export function tudoDoSalaoNaConversa(p: { placas: AbaDasPlacas; cobrancas: AbaDasCobrancas; curso: CursoNaTela }): Dados {
  const hoje = new Map(p.placas.lojas.map((l) => [l.id, l.hoje]));
  const [proxima] = p.placas.noites;
  const pedem = p.placas.placas.filter((x) => x.situacao !== 'ok' && x.situacao !== 'conferindo');
  const abertas = cobrancasAbertas(p.cobrancas);
  const semOCurso = p.curso.pessoas.filter((x) => x.situacao === 'nunca' || x.situacao === 'vencido');
  return limpo({
    proximoShow: proxima
      ? `${proxima.loja}: ${diaDito(proxima.dia, hoje.get(proxima.lojaId) ?? proxima.dia)}, das ${proxima.tocaDe} às ${proxima.tocaAte}, ${proxima.faltam.length ? `e ${proxima.faltam.length === 1 ? 'falta uma coisa' : `faltam ${proxima.faltam.length} coisas`}` : 'e nada falta'}`
      : semShow(p.placas),
    placas: pedem.length ? `${plural(pedem.length, 'placa pede', 'placas pedem')} alguma coisa: ${pedem.slice(0, 6).map((x) => `${x.nome} (${x.loja})`).join('; ')}` : 'nenhuma placa pede nada',
    cobrancas: abertas.length ? abertas.slice(0, 6).map((c) => `${deFora(c.nome, 120)}, na ${c.loja}: ${minuscula(c.quantas)}`) : 'nenhuma para conferir nos últimos 30 dias',
    curso: semOCurso.length ? `${plural(semOCurso.length, 'pessoa', 'pessoas')} sem o curso de ajuda à mulher em risco em dia` : null,
    paraSaberMais: 'Pergunte de novo com o assunto: show, placas, cobrancas, pode_cobrar, comanda, curso ou som.',
  });
}

// ─── O recado, com "enviar" e o número ───────────────────────────────────────

export const NOME_DO_RECADO_DO_SALAO: Record<Extract<TipoDeRecado, 'lista' | 'cobrancas'>, string> = { lista: 'a lista da noite de show', cobrancas: 'as cobranças para conferir' };
