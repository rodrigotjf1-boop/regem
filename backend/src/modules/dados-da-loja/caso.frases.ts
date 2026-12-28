import { diasEntre } from '../perfil-cliente/calendario-regra';
import type { LinhaDaLista } from './cameras.frases';
import {
  Aparelho, AvisouPor, CasoComConta, CasoLido, EnvioDoCaso, EventoDoCasoLido, Feito, PassosFeitos, avisouADms, naHoraDaLoja, oQueTem, regemSaiuEm,
} from './caso-lido';
import {
  Faixa, LinhaDeDados, NosProximosDias, Tom, dataInteira, diaComSemana, diaCurto, junta, maiuscula, mil, naLoja, plural, primeiroNome, quandoCai, quemFez,
} from './dados.frases';
import {
  Alcance, EventoDoCaso, GrupoDeDado, PERGUNTAS, PassoId, PerguntaId, Peso, Resposta, TEXTO_DA_PERGUNTA, UTEIS_PARA_AVISAR, ehDoRegem, minutosAberto, passosDoCaso, pesoDaResposta, pesoDoFato,
  quantasPessoas,
} from './vazamento.regras';

// OS TEXTOS DO CASO DE VAZAMENTO (CD3; protótipo `mockups/regem-dados-da-loja.html`, aba "Vazou"): a faixa, os passos, os prazos, o que estava nele,
// as perguntas da lei, a decisão e o que aconteceu. Funções puras: a tela, o aviso e o Mister mostram o que sai daqui. O que vai para FORA da loja (o
// advogado, as pessoas, a ANPD e a DMS) está em `caso-textos.ts`.
//
// O QUE NUNCA SE DIZ: que precisa avisar, ou que não precisa. O Regem mostra o que sabe de cada pergunta, e a decisão é do presidente, com o advogado.

/** "1.204 clientes", "1 cliente". */
export const quantos = (n: number, um: string, varios: string): string => `${mil(n)} ${n === 1 ? um : varios}`;

// ── datas ─────────────────────────────────────────────────────────────────────
/** "terça, 18/05, às 22:12". */
export const emQue = (q: { dia: string; hora: string }, hoje: string): string => `${diaComSemana(q.dia, hoje)}, às ${q.hora}`;
const noOuNa = (semana: string): string => (/^(sábado|domingo)/.test(semana) ? 'no' : 'na');
/** "na terça, 18/05, às 21:50": o mesmo, dentro de uma frase. */
export const naqueleDia = (q: { dia: string; hora: string }, hoje: string): string => `${noOuNa(diaComSemana(q.dia, hoje))} ${emQue(q, hoje)}`;
/** "hoje", "na terça, 18/05": o dia inteiro, dentro de uma frase. */
export const nesseDia = (dia: string, hoje: string): string => (dia === hoje ? 'hoje' : `${noOuNa(diaComSemana(dia, hoje))} ${diaComSemana(dia, hoje)}`);
/** "hoje", "na terça", "em 02/05". */
export function noDia(dia: string, hoje: string): string {
  const n = diasEntre(dia, hoje);
  if (n === 0) return 'hoje';
  if (n < 0 || n > 6) return `em ${diaCurto(dia, hoje)}`;
  const semana = diaComSemana(dia, hoje).split(',')[0];
  return `${noOuNa(semana)} ${semana}`;
}
/** "hoje", "até amanhã", "até quinta, 20/05". */
export function ateQuando(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  return n === 0 ? 'hoje' : n === 1 ? 'até amanhã' : `até ${diaComSemana(dia, hoje)}`;
}
/** "às 22:12" no mesmo dia da base; "na quarta, 19/05, às 09:40" nos outros. */
export const aHoraOuODia = (q: { dia: string; hora: string }, base: string, hoje: string): string => (q.dia === base ? `às ${q.hora}` : naqueleDia(q, hoje));
/** "22 minutos", "3 horas", "1 hora e 10 minutos", "2 dias". */
export function porQuantoTempo(minutos: number): string {
  if (minutos < 60) return plural(minutos, 'minuto', 'minutos');
  if (minutos >= 48 * 60) return plural(Math.floor(minutos / 1440), 'dia', 'dias');
  const [h, m] = [Math.floor(minutos / 60), minutos % 60];
  return `${plural(h, 'hora', 'horas')}${m ? ` e ${plural(m, 'minuto', 'minutos')}` : ''}`;
}

/** Quem fez, visto por quem olha. No papel (`eu` vazio) vai o nome inteiro: ele é lido anos depois, por quem não estava ali. */
const quemFoi = (id: string | null, nome: string | null, eu: string): string => (eu ? quemFez(id, nome, eu) : nome?.trim() || 'Alguém da equipe');

// ── o que houve ───────────────────────────────────────────────────────────────
export const NOME_DO_APARELHO: Record<Aparelho, string> = { celular: 'celular', tablet: 'tablet', computador: 'computador' };
/** "Celular furtado", "WhatsApp clonado". */
export const tituloDoCaso = (c: Pick<CasoLido, 'oQue' | 'aparelho' | 'como'>): string =>
  c.oQue === 'aparelho' ? `${maiuscula(NOME_DO_APARELHO[c.aparelho as Aparelho])} ${c.como}` : { whatsapp: 'WhatsApp clonado', pessoa_errada: 'Dado com a pessoa errada', outro: 'Dado exposto' }[c.oQue];
/** "Celular furtado, Loja Norte". */
export const casoNaLoja = (c: Pick<CasoLido, 'oQue' | 'aparelho' | 'como' | 'loja'>): string => [tituloDoCaso(c), c.loja].filter(Boolean).join(', ');
/** "O celular da Loja Norte foi furtado": a frase que abre a faixa. */
export function oQueAconteceu(c: Pick<CasoLido, 'oQue' | 'aparelho' | 'como' | 'loja'>): string {
  const daLoja = c.loja ? `da ${c.loja}` : 'da loja';
  switch (c.oQue) {
    case 'aparelho': return `O ${NOME_DO_APARELHO[c.aparelho as Aparelho]} ${daLoja} foi ${c.como}`;
    case 'whatsapp': return `O WhatsApp ${daLoja} foi clonado`;
    case 'pessoa_errada': return `Um dado ${daLoja} foi parar com a pessoa errada`;
    case 'outro': return `Um dado ${daLoja} ficou exposto`;
  }
}
const SUMIU = (c: CasoLido): string =>
  c.oQue === 'aparelho' ? `O ${NOME_DO_APARELHO[c.aparelho as Aparelho]} da loja sumiu` : { whatsapp: 'O WhatsApp da loja foi clonado', pessoa_errada: 'Um dado foi parar com a pessoa errada', outro: 'Um dado da loja ficou exposto' }[c.oQue];

/** Em cima, à direita: a loja, quando ela soube e quem abriu. */
export const cabecaDoCaso = (c: CasoComConta, eu: string): string => {
  const quem = quemFez(c.criadoPor, c.criadoPorNome, eu);
  return [c.loja, emQue(naHoraDaLoja(c, c.soubeEm), c.hoje), quem === 'Você' ? 'você' : quem].filter(Boolean).join(' · ');
};

// ── a faixa ───────────────────────────────────────────────────────────────────
/** Quem ainda falta avisar. */
const quemFalta = (c: CasoComConta): string => (c.avisouPessoasDia ? 'a ANPD' : c.avisouAnpdDia ? 'as pessoas' : 'as pessoas e a ANPD');
/** As duas foram avisadas até o último dia? */
const noPrazo = (c: CasoComConta): boolean => [c.avisouPessoasDia, c.avisouAnpdDia].every((d) => !!d && d <= c.prazos.ultimo);

/** A faixa do presidente: o que ele tem a fazer agora, e até quando. */
export function faixaDoCaso(c: CasoComConta, eu: string): Faixa {
  const { hoje, prazos: p } = c;
  if (c.situacao === 'decidir' || c.situacao === 'avisar') {
    const pede = (ate: string): string => {
      const quando = ateQuando(ate, hoje);
      return c.situacao === 'decidir' ? `Decida ${quando}${/\d$/.test(quando) ? ',' : ''} se avisa as pessoas` : `Avise ${quemFalta(c)} ${quando}`;
    };
    if (p.ultimo < hoje) {
      return { tom: 'crit', titulo: 'O prazo de avisar acabou', texto: `O último dia foi ${diaComSemana(p.ultimo, hoje)}. Se for avisar, avise já e conte por que demorou.` };
    }
    if (p.seguro < hoje) {
      return { tom: 'crit', titulo: pede(p.ultimo), texto: p.ultimo === hoje ? 'Hoje é o último dia.' : `O dia seguro já passou. O último dia é ${diaComSemana(p.ultimo, hoje)}.` };
    }
    return { tom: 'crit', titulo: pede(p.seguro), texto: `O último dia é ${diaComSemana(p.ultimo, hoje)}. Conta da hora em que a loja soube.` };
  }
  if (c.situacao === 'completar') {
    const titulo = `As pessoas e a ANPD foram avisadas${noPrazo(c) ? ' no prazo' : ''}`;
    if (c.declarouDia) return { tom: 'ok', titulo, texto: `Se algo ficou sem resposta, complete na ANPD até ${diaComSemana(p.completarAte as string, hoje)}.` };
    const passou = p.declararAte < hoje;
    return {
      tom: passou ? 'warn' : noPrazo(c) ? 'ok' : 'info', titulo,
      texto: passou ? `Falta dizer à ANPD que as pessoas receberam. O último dia foi ${diaComSemana(p.declararAte, hoje)}.` : `Falta dizer à ANPD que as pessoas receberam, até ${diaComSemana(p.declararAte, hoje)}.`,
    };
  }
  const fica = `O registro fica guardado até ${dataInteira(p.guardarAte)}.`;
  if (c.decisao === 'nao_avisar') {
    return { tom: 'info', titulo: `${quemFez(c.decididoPor, c.decididoPorNome, eu)} decidiu não avisar`, texto: `Foi em ${diaComSemana(c.decididoDia as string, hoje)}. ${fica}` };
  }
  return { tom: 'ok', titulo: 'O caso está guardado', texto: fica };
}

/** Como o presidente soube do caso: recebeu a mensagem do Mister, ou foi ele que abriu. */
export type ComoSabe = 'recebeu' | 'abriu';
const JA_SABE: Record<ComoSabe, string> = { recebeu: 'O presidente já recebeu o aviso.', abriu: 'Quem abriu o caso foi o presidente.' };
/** A faixa da gerência: só os passos. O prazo, a decisão e o que estava nele são do presidente (CD-13). */
export function faixaDaGerencia(c: CasoComConta, faltam: number, sabe: ComoSabe | null): Faixa {
  if (!faltam) return { tom: 'ok', titulo: 'Os passos estão feitos', texto: 'O resto é com o presidente.' };
  return { tom: 'crit', titulo: SUMIU(c), texto: `Faça nesta ordem. ${sabe ? JA_SABE[sabe] : 'Fale também com o presidente.'}` };
}

// ── os passos ─────────────────────────────────────────────────────────────────
export interface PassoNaTela {
  id: PassoId | 'equipe';
  titulo: string;
  texto: string;
  feito: boolean;
  tom: Tom;
  marca: string;
  /** O nome do botão; nulo: não há o que esta pessoa faça aqui. */
  botao: string | null;
  /** O primeiro que falta: é por ele que se começa. */
  primeiro: boolean;
  /** Marcado pela loja: dá para desfazer. */
  desfaz: boolean;
}
/** Quem olha, para saber que botões ele tem. */
export interface QuemOlha { eu: string; presidente: boolean; /** O perfil dele abre "Servidor local"? É a permissão de desligar um aparelho. */ desliga: boolean }

/** Este passo é desta pessoa? O "Perdi o celular" é da própria pessoa ou do presidente; desligar um aparelho, de quem abre Equipamentos. */
export function podeOPasso(c: CasoLido, q: QuemOlha, id: PassoId): boolean {
  if (q.presidente) return true;
  if (id === 'sessoes') return c.usavaId === q.eu;
  return id === 'aparelho' ? q.desliga : true;
}
const quandoFeito = (c: CasoComConta, id: PassoId, f: Feito): string => {
  const quando = emQue(naHoraDaLoja(c, f.em), c.hoje);
  if (f.ja) return id === 'aparelho' ? `Já estava desligado em ${quando}` : 'Essa pessoa já não entra no Regem';
  if (id === 'pins') return `Conferido em ${quando}`;
  return f.numero ? `${quando}, número ${f.numero}` : quando;
};
export function osPassos(c: CasoComConta, feitos: PassosFeitos, q: QuemOlha): PassoNaTela[] {
  const passos = passosDoCaso(oQueTem(c));
  const falta = passos.find((p) => !feitos[p.id] && podeOPasso(c, q, p.id))?.id;
  const l = passos.map((p): PassoNaTela => {
    const f = feitos[p.id];
    if (f) return { id: p.id, titulo: p.titulo, texto: quandoFeito(c, p.id, f), feito: true, tom: 'ok', marca: 'Feito', botao: null, primeiro: false, desfaz: !ehDoRegem(p.id) };
    const pode = podeOPasso(c, q, p.id);
    const texto = pode ? p.detalhe : p.id === 'sessoes' ? `Quem usava era ${primeiroNome(c.usavaNome)}. Só essa pessoa ou o presidente tira` : 'O seu perfil não abre os aparelhos da loja';
    return { id: p.id, titulo: p.titulo, texto, feito: false, tom: 'neu', marca: pode ? '' : 'Com o presidente', botao: pode ? p.botao : null, primeiro: p.id === falta, desfaz: false };
  });
  // No furto, antes de tudo: a equipe. Sai quando o primeiro passo foi dado.
  if (c.como !== 'furtado' || l.some((p) => p.feito)) return l;
  return [
    { id: 'equipe', titulo: 'A equipe está bem?', texto: 'Se alguém se machucou, isso vem antes', feito: false, tom: 'neu', marca: 'Primeiro', botao: null, primeiro: false, desfaz: false },
    ...l,
  ];
}
/** Quantos passos ainda faltam no caso (o "A equipe está bem?" não conta). */
export const quantosFaltam = (c: CasoLido, feitos: PassosFeitos): number => passosDoCaso(oQueTem(c)).filter((p) => !feitos[p.id]).length;
export const faltamPassos = (n: number): string => (n ? `${n === 1 ? 'Falta' : 'Faltam'} ${plural(n, 'passo', 'passos')}` : 'Os passos estão feitos');

// ── os prazos ─────────────────────────────────────────────────────────────────
/** Só a DMS tem botão ao lado do prazo. O que se marca depois do aviso fica nas ações do caso, como no desenho. */
export interface PrazoNaTela extends LinhaDaLista { botao: 'dms' | null }
/** O contrato da DMS com o iFood é sobre dado de cliente: o caso que só tem equipe ou candidato não pede o aviso a ela. */
export const pedeADms = (a: Alcance): boolean => !a.grupos.length || a.grupos.some((g) => g === 'clientes' || g === 'conversas' || g === 'notas');

/** Até quando avisar a DMS: "hoje, às 22:05", "quarta, 19/05, às 22:05". */
export function quandoADms(c: CasoComConta): string {
  const ate = naHoraDaLoja(c, c.prazos.dmsAte);
  return ate.dia === c.hoje ? `hoje, às ${ate.hora}` : emQue(ate, c.hoje);
}

export function osPrazos(c: CasoComConta, envios: readonly EnvioDoCaso[], agora: Date): PrazoNaTela[] {
  const { hoje, prazos: p } = c;
  const linha = (id: string, titulo: string, texto: string, tom: Tom, marca: string, botao: PrazoNaTela['botao'] = null): PrazoNaTela => ({ id, titulo, texto, tom, marca, botao });
  const feitoEm = (dia: string): string => `Feito em ${diaComSemana(dia, hoje)}`;
  const l: PrazoNaTela[] = [];
  const dms = avisouADms(envios);
  if (dms) l.push(linha('dms', 'Avisar a DMS', feitoEm(naHoraDaLoja(c, dms.em).dia), 'ok', 'Feito'));
  else if (pedeADms(c.alcance)) {
    const quando = quandoADms(c);
    const passou = p.dmsAte < agora;
    l.push(linha('dms', 'Avisar a DMS', passou ? `Era até ${quando}. Avise agora` : `Até ${quando}`, passou ? 'crit' : 'warn', passou ? 'Passou' : 'Falta', 'dms'));
  }
  if (c.avisouPessoasDia || c.avisouAnpdDia) {
    const juntas = c.avisouPessoasDia === c.avisouAnpdDia;
    if (juntas) l.push(linha('avisar', 'Avisar as pessoas e a ANPD', feitoEm(c.avisouPessoasDia as string), 'ok', 'Feito'));
    else {
      const cada = (id: string, quem: string, dia: string | null) =>
        dia ? linha(id, `Avisar ${quem}`, feitoEm(dia), 'ok', 'Feito') : linha(id, `Avisar ${quem}`, `${p.ultimo < hoje ? 'O último dia foi' : 'Até'} ${diaComSemana(p.ultimo, hoje)}`, 'crit', 'Falta');
      l.push(cada('pessoas', 'as pessoas', c.avisouPessoasDia), cada('anpd', 'a ANPD', c.avisouAnpdDia));
    }
    if (c.avisouPessoasDia && c.avisouAnpdDia) {
      const [declarou, completou] = [c.declarouDia, c.completouDia];
      const atrasou = p.declararAte < hoje;
      l.push(
        declarou
          ? linha('declarar', 'Dizer à ANPD que as pessoas receberam', feitoEm(declarou), 'ok', 'Feito')
          : linha('declarar', 'Dizer à ANPD que as pessoas receberam', `${atrasou ? 'O último dia foi' : 'Até'} ${diaComSemana(p.declararAte, hoje)}`, atrasou ? 'crit' : 'warn', 'Falta'),
        completou
          ? linha('completar', 'Completar o que ficou sem resposta', feitoEm(completou), 'ok', 'Feito')
          : linha('completar', 'Completar o que ficou sem resposta', `${(p.completarAte as string) < hoje ? 'O último dia foi' : 'Até'} ${diaComSemana(p.completarAte as string, hoje)}`, 'neu', 'Se precisar'),
      );
    }
    return l;
  }
  if (c.decisao === 'nao_avisar') {
    l.push(linha('avisar', 'Avisar as pessoas e a ANPD', `Decidido em ${diaComSemana(c.decididoDia as string, hoje)}`, 'neu', 'Não vai'));
    if (p.ultimo >= hoje) l.push(linha('ultimo', 'Se mudar de ideia', `O último dia é ${diaComSemana(p.ultimo, hoje)}`, 'neu', maiuscula(quandoCai(p.ultimo, hoje))));
    return l;
  }
  const seguro = p.seguro < hoje;
  const falta = diasEntre(hoje, p.ultimo);
  l.push(
    linha('avisar', 'Avisar as pessoas e a ANPD, se precisar', `Dia seguro: ${diaComSemana(p.seguro, hoje)}`, seguro ? 'crit' : diasEntre(hoje, p.seguro) <= 1 ? 'warn' : 'neu', seguro ? 'Passou' : 'Decidir'),
    linha('ultimo', 'Último dia', `${diaComSemana(p.ultimo, hoje)}, ${UTEIS_PARA_AVISAR} dias úteis`, falta <= 2 ? 'crit' : 'neu', maiuscula(quandoCai(p.ultimo, hoje))),
  );
  return l;
}
/** Embaixo dos prazos, enquanto falta decidir: o dobro que a empresa pequena pode ter, e por que ele não conta. */
export const dicaDosPrazos = (c: CasoComConta): string | null =>
  c.situacao === 'decidir' && c.prazos.dobro >= c.hoje ? `A empresa pequena pode ter até ${diaComSemana(c.prazos.dobro, c.hoje)}. Não conto com isso, porque tem exceção.` : null;

// ── o que estava nele ─────────────────────────────────────────────────────────
/** Que dado cada grupo mostra. */
export const O_QUE_MOSTRA: Record<GrupoDeDado, string> = {
  clientes: 'Nome, telefone e endereço', conversas: 'No WhatsApp', equipe: 'Nome, telefone e os dados do cadastro', candidatos: 'Nome, telefone e as respostas da ficha', notas: 'Nome e CPF de quem pediu',
};
const CADA_UM: Record<GrupoDeDado, [string, string]> = {
  clientes: ['cliente', 'clientes'], conversas: ['conversa', 'conversas'], equipe: ['pessoa da equipe', 'pessoas da equipe'], candidatos: ['candidato', 'candidatos'], notas: ['nota com CPF', 'notas com CPF'],
};
export const quantosDoGrupo = (g: GrupoDeDado, a: Alcance): string | null => (a[g] === null ? null : quantos(a[g] as number, ...CADA_UM[g]));
/** O título do quadro: num aparelho, "O que estava nele"; nos outros, o que ficou à vista. */
export const tituloDoQueTinha = (c: Pick<CasoLido, 'oQue'>): string => (c.oQue === 'aparelho' ? 'O que estava nele' : 'O que dava para ver');

export interface OQueTinha extends LinhaDaLista { botao: 'fotos' | 'corrigir' | null }
export function oQueEstavaNele(c: CasoComConta, disseDasFotos: EventoDoCasoLido | null, eu: string): OQueTinha[] {
  const a = c.alcance;
  const linha = (id: string, titulo: string, texto: string, tom: Tom, marca: string, botao: OQueTinha['botao'] = null): OQueTinha => ({ id, titulo, texto, tom, marca, botao });
  const l: OQueTinha[] = a.grupos
    // Grupo contado e vazio: não havia ninguém ali.
    .filter((g) => a[g] !== 0)
    .map((g) => linha(g, maiuscula(quantosDoGrupo(g, a) ?? { clientes: 'Clientes', conversas: 'Conversas', equipe: 'Quem trabalha na loja', candidatos: 'Candidatos', notas: 'Notas com CPF' }[g]),
      `${O_QUE_MOSTRA[g]}${g === 'conversas' && a.saude ? `. ${a.saude === 1 ? '1 fala' : `${mil(a.saude)} falam`} de alergia` : ''}`, 'crit', 'Dava para ver'));
  if (a.dito !== null) l.unshift(linha('dito', quantos(a.dito, 'pessoa', 'pessoas'), 'Quem abriu o caso contou', 'crit', 'Dava para ver'));
  if (!a.grupos.length) {
    l.push(linha('falta', 'Que dado dava para ver', c.oQue === 'aparelho' ? 'Diga quem usava o Regem nele, ou qual é o aparelho' : 'Ninguém disse ainda', 'warn', 'Falta dizer', 'corrigir'));
  }
  if (c.oQue !== 'aparelho') return l;
  if (c.whatsappNele === null && !a.grupos.includes('conversas')) l.push(linha('whatsapp', 'Conversas do WhatsApp', 'Falta dizer se o WhatsApp da loja estava nele', 'warn', 'Falta dizer', 'corrigir'));
  l.push(linha('cartao', 'Número de cartão', 'O Regem não guarda', 'ok', 'Não tinha'));
  const quem = disseDasFotos ? quemFoi(disseDasFotos.porId, disseDasFotos.porNome, eu) : '';
  const disse = quem === 'Você' ? 'você disse' : `disse ${quem}`;
  l.push(
    c.fotosNele === null
      ? linha('fotos', 'Fotos do aparelho', c.usavaNome ? `Só ${primeiroNome(c.usavaNome)} sabe` : 'Só quem usava sabe', 'warn', 'Falta dizer', 'fotos')
      : linha('fotos', 'Fotos do aparelho', `${c.fotosNele ? 'Tem foto de cliente' : 'Nenhuma de cliente'}, ${disse}`, c.fotosNele ? 'crit' : 'ok', c.fotosNele ? 'Dava para ver' : 'Não tinha'),
  );
  return l;
}

// ── precisa avisar? ───────────────────────────────────────────────────────────
const DO_PESO: Record<Peso, { tom: Tom; marca: string }> = { pesa: { tom: 'warn', marca: 'Pesa' }, ajuda: { tom: 'ok', marca: 'Ajuda' }, falta: { tom: 'neu', marca: 'Falta saber' } };
/** O que mudou no Regem com aquele acesso, do sumiço até o Regem sair do aparelho. Nulo: não dá para saber. */
export interface NoMeioTempo { mudancas: number | null }
export interface PerguntaNaTela extends LinhaDaLista { id: PerguntaId; resposta: Resposta | null }
export const DICA_DAS_PERGUNTAS = 'A lei pede o aviso quando pode prejudicar alguém e tem um destes dados. Quem decide é você, com o advogado.';

/** Quem são, com a conta de cada grupo: "1.204 clientes e 12 pessoas da equipe". */
export function quemEQuantos(a: Alcance): string | null {
  if (a.dito !== null) return quantos(a.dito, 'pessoa', 'pessoas');
  const deCliente = (['clientes', 'conversas', 'notas'] as const).find((g) => a[g]);
  const l = [deCliente, a.equipe ? 'equipe' as const : undefined, a.candidatos ? 'candidatos' as const : undefined].flatMap((g) => (g ? [quantosDoGrupo(g, a) as string] : []));
  return l.length ? junta(l) : null;
}

function oFato(c: CasoComConta, id: PerguntaId, feitos: PassosFeitos, meio: NoMeioTempo): string {
  const a = c.alcance;
  const deCliente = a.grupos.some((g) => g === 'clientes' || g === 'conversas' || g === 'notas');
  switch (id) {
    case 'prejudicar':
      if (!a.grupos.length) return 'Depende do que dava para ver';
      return deCliente ? `Golpe em nome da loja, com nome e ${a.grupos.includes('clientes') ? 'endereço' : a.grupos.includes('conversas') ? 'conversa' : 'CPF'}` : 'Golpe com o nome e os dados da pessoa';
    case 'saude':
      if (a.saude) return `${a.saude === 1 ? '1 conversa fala' : `${mil(a.saude)} conversas falam`} de alergia`;
      return a.grupos.includes('equipe') ? 'Atestado e exame de quem trabalha na loja: só ela sabe' : 'O Regem só procura a palavra alergia nas conversas';
    case 'senha': return c.oQue === 'aparelho' ? 'As que estavam salvas no aparelho' : 'Só a loja sabe';
    case 'muita_gente': return quemEQuantos(a) ?? 'Falta saber quantas pessoas';
    case 'idade': return a.idade ? `${quantos(a.idade, 'pessoa', 'pessoas')}, entre a equipe e os candidatos` : 'Do cliente, o Regem só tem o dia e o mês';
    case 'cartao': return c.oQue === 'aparelho' ? 'O Regem não guarda' : 'Só a loja sabe';
    case 'abriu': {
      const saiu = regemSaiuEm(feitos);
      if (!c.usavaId && !c.equipamentoId) return 'Falta dizer quem usava o aparelho';
      if (!saiu) return feitos.sessoes?.ja || feitos.aparelho?.ja ? 'O acesso já estava desligado antes' : 'O Regem ainda não saiu do aparelho';
      const minutos = minutosAberto(c.foiEm, saiu);
      const tempo = minutos === null ? 'Falta dizer a que horas ele sumiu' : `Ficou aberto por ${porQuantoTempo(minutos)}`;
      const mudou = meio.mudancas === null ? '' : meio.mudancas ? `. Nesse tempo, ${meio.mudancas === 1 ? '1 coisa mudou' : `${mil(meio.mudancas)} coisas mudaram`} com esse acesso` : '. Nesse tempo, esse acesso não mudou nada';
      return `${tempo}${mudou}. O Regem anota o que se muda, não o que se olha`;
    }
  }
}
/** As perguntas da lei neste caso, com o que o Regem sabe e a resposta de quem decide. "Alguém abriu o Regem?" só cabe num aparelho. */
export const perguntasDoCaso = (c: Pick<CasoLido, 'oQue'>): readonly PerguntaId[] => (c.oQue === 'aparelho' ? PERGUNTAS : PERGUNTAS.filter((p) => p !== 'abriu'));
export const asPerguntas = (c: CasoComConta, feitos: PassosFeitos, meio: NoMeioTempo): PerguntaNaTela[] =>
  perguntasDoCaso(c).map((id) => {
    const resposta = c.respostas[id] ?? null;
    return { id, titulo: TEXTO_DA_PERGUNTA[id], texto: oFato(c, id, feitos, meio), ...DO_PESO[resposta ? pesoDaResposta(resposta) : pesoDoFato(id, { oQue: c.oQue, alcance: c.alcance })], resposta };
  });

// ── a decisão ─────────────────────────────────────────────────────────────────
const POR_ONDE: Record<AvisouPor, string> = { whatsapp: 'pelo WhatsApp', email: 'por e-mail', telefone: 'por telefone', pessoalmente: 'pessoalmente', varios: 'por mais de um caminho' };
/** "Pelo WhatsApp", num campo do papel. */
export const porOndeAvisou = (p: AvisouPor): string => maiuscula(POR_ONDE[p]);
/** "clientes", "pessoas da equipe" ou "pessoas": quem é avisado neste caso. */
export function quemSao(a: Alcance): [string, string] {
  if (a.dito !== null) return ['pessoa', 'pessoas'];
  const cliente = a.grupos.some((g) => g === 'clientes' || g === 'conversas' || g === 'notas');
  const [equipe, candidatos] = [a.grupos.includes('equipe'), a.grupos.includes('candidatos')];
  if (Number(cliente) + Number(equipe) + Number(candidatos) !== 1) return ['pessoa', 'pessoas'];
  return cliente ? CADA_UM.clientes : equipe ? CADA_UM.equipe : CADA_UM.candidatos;
}
/** O quadro de quem já decidiu. `advogado`: o nome de quem recebeu o caso por aqui. */
export function aDecisao(c: CasoComConta, eu: string, advogado: string | null): LinhaDeDados[] {
  if (!c.decisao) return [];
  const quem = quemFez(c.decididoPor, c.decididoPorNome, eu);
  const ajudou = c.quemAjudou ? `, com ${c.quemAjudou}` : advogado ? `, com ${advogado}` : '';
  const l: LinhaDeDados[] = [{
    rotulo: quem === 'Você' ? 'Você decidiu' : `${quem} decidiu`, valor: `${c.decisao === 'avisar' ? 'Avisar' : 'Não avisar'}${ajudou}`, ...(c.motivo ? { nota: c.motivo } : {}),
  }];
  const total = quantasPessoas(c.alcance);
  const dita = c.avisouPor ? `, ${POR_ONDE[c.avisouPor]}` : '';
  if (c.receberam !== null) {
    l.push({ rotulo: 'Quem recebeu', valor: `${quantos(c.receberam, ...quemSao(c.alcance))}${dita}` });
    if (total !== null && total > c.receberam) l.push({ rotulo: 'Quem não recebeu', valor: quantos(total - c.receberam, ...quemSao(c.alcance)) });
  } else if (c.avisouPessoasDia) l.push({ rotulo: 'As pessoas', valor: `Avisadas em ${diaComSemana(c.avisouPessoasDia, c.hoje)}${dita}` });
  if (c.avisouAnpdDia) l.push({ rotulo: 'A ANPD', valor: `Avisada em ${diaComSemana(c.avisouAnpdDia, c.hoje)}${c.anpdNumero ? `, número ${c.anpdNumero}` : ''}` });
  l.push({ rotulo: 'O registro', valor: `Guardado até ${dataInteira(c.prazos.guardarAte)}` });
  return l;
}

// ── o que o presidente faz ────────────────────────────────────────────────────
export type AcaoDoCaso = 'advogado' | 'rascunhos' | 'avisei' | 'nao_avisar' | 'responder' | 'declarei' | 'completei' | 'registro' | 'corrigir' | 'dms';
/** O que cabe agora, com a principal na frente. A tela e o servidor usam a mesma conta (V74). */
export function acoesDoCaso(c: CasoComConta, envios: readonly EnvioDoCaso[]): AcaoDoCaso[] {
  const dms: AcaoDoCaso[] = pedeADms(c.alcance) && !avisouADms(envios) ? ['dms'] : [];
  switch (c.situacao) {
    case 'decidir': return ['advogado', 'rascunhos', 'avisei', 'nao_avisar', 'responder', 'corrigir', ...dms, 'registro'];
    case 'avisar': return ['avisei', 'rascunhos', 'advogado', 'responder', 'corrigir', ...dms, 'registro'];
    case 'completar': return [...(c.declarouDia ? [] : ['declarei' as const]), ...(c.completouDia ? [] : ['completei' as const]), 'registro', 'rascunhos', 'corrigir', ...dms];
    // Quem decidiu não avisar pode mudar de ideia, e o caso guardado ainda se corrige: correção é linha nova.
    case 'guardado': return ['registro', ...(c.decisao === 'nao_avisar' ? ['avisei' as const, 'rascunhos' as const] : []), 'corrigir', ...dms];
  }
}

// ── nas outras partes da tela ─────────────────────────────────────────────────
/** Em "O que pede você" (Pedidos): "Decidir se avisa, até amanhã". Nulo: não pede nada ao presidente. */
export function oQueOCasoPede(c: CasoComConta): string | null {
  const { hoje, prazos: p } = c;
  const ate = (dia: string): string => (dia < hoje ? `. O último dia foi ${diaComSemana(dia, hoje)}` : `, ${ateQuando(dia, hoje)}`);
  const doAviso = p.seguro < hoje ? p.ultimo : p.seguro;
  if (c.situacao === 'decidir') return `Decidir se avisa${ate(doAviso)}`;
  if (c.situacao === 'avisar') return `Avisar ${quemFalta(c)}${ate(doAviso)}`;
  return c.situacao === 'completar' && !c.declarouDia ? `Dizer à ANPD que as pessoas receberam${ate(p.declararAte)}` : null;
}
/** Na lista de casos: o que pede o presidente; sem nada a pedir, onde o caso está. */
export function ondeOCasoEsta(c: CasoComConta): { pede: string; tom: Tom } {
  const pede = oQueOCasoPede(c);
  if (pede) return { pede, tom: c.situacao === 'completar' ? 'warn' : 'crit' };
  if (c.situacao === 'completar') return { pede: `Completar na ANPD, se precisar, ${ateQuando(c.prazos.completarAte as string, c.hoje)}`, tom: 'neu' };
  return { pede: `Guardado até ${dataInteira(c.prazos.guardarAte)}`, tom: 'neu' };
}
/** A faixa em Pedidos: a mesma do caso, dizendo de que caso se fala. */
export function faixaEmPedidos(c: CasoComConta, eu: string): Faixa | null {
  if (c.situacao !== 'decidir' && c.situacao !== 'avisar') return null;
  const { titulo, tom } = faixaDoCaso(c, eu);
  const quando = c.foiEm ? ` ${noDia(naHoraDaLoja(c, c.foiEm).dia, c.hoje)}` : '';
  return { tom, titulo, texto: `${oQueAconteceu(c)}${quando}. ${c.prazos.ultimo < c.hoje ? 'O último dia foi' : 'O último dia é'} ${diaComSemana(c.prazos.ultimo, c.hoje)}.` };
}
/** Uma linha de "Os próximos dias". */
export function casoNosProximosDias(e: EventoDoCaso, c: CasoComConta): NosProximosDias {
  const seguro = e.qual === 'seguro';
  const mais = { avisar: '', declarar: ': dizer à ANPD', completar: ': completar na ANPD' }[e.oQue];
  // O mesmo caso pode ter dois últimos dias (dizer e completar): o id leva qual é.
  return { id: `${c.id}-${e.oQue}`, dia: diaComSemana(e.dia, c.hoje), texto: `${casoNaLoja(c)}${mais}`, qual: seguro ? 'Dia seguro' : 'Último dia', tom: seguro ? (e.faltam <= 1 ? 'warn' : 'neu') : e.faltam <= 2 ? 'crit' : 'neu' };
}

// ── o que aconteceu ───────────────────────────────────────────────────────────
/** O que se fez em cada passo, dentro de uma frase: "o Regem saiu do aparelho às 22:12". */
export const FEZ_O_PASSO: Record<PassoId, string> = {
  sessoes: 'o Regem saiu do aparelho', aparelho: 'o aparelho foi desligado do Regem', whatsapp: 'o WhatsApp foi para outro aparelho', chip: 'o chip foi bloqueado',
  pins: 'o PIN de quem usava foi trocado',
  senhas: 'as senhas foram trocadas', boletim: 'o boletim foi feito', aparelhos_ligados: 'os outros aparelhos saíram do WhatsApp', duas_etapas: 'a confirmação em duas etapas foi ligada',
  operadora: 'a operadora foi avisada', pedir_apagar: 'a loja pediu para a pessoa apagar', tirar_acesso: 'o acesso ao que foi mandado saiu', parar: 'o que vazava parou',
};
/** O que falta, dentro de uma lista: "o chip, as senhas e o boletim". */
export const FALTA_O_PASSO: Record<PassoId, string> = {
  sessoes: 'tirar o Regem do aparelho', aparelho: 'desligar o aparelho do Regem', whatsapp: 'o WhatsApp', chip: 'o chip', pins: 'o PIN de quem usava', senhas: 'as senhas', boletim: 'o boletim',
  aparelhos_ligados: 'os outros aparelhos do WhatsApp', duas_etapas: 'a confirmação em duas etapas', operadora: 'a operadora', pedir_apagar: 'pedir para apagar', tirar_acesso: 'tirar o acesso', parar: 'parar o que vaza',
};
const NOME_DO_CAMPO: Record<string, string> = {
  foi: 'quando aconteceu', soube: 'quando a loja soube', quantas: 'quantas pessoas', dados: 'que dado dava para ver', descricao: 'o que houve', usava: 'quem usava', aparelho: 'qual era o aparelho', whatsapp: 'se o WhatsApp estava nele',
};
const SIM_NAO: Record<string, string> = { sim: 'sim', nao: 'não' };

/** Uma linha do registro: quem, e o quê. O dia e a hora vão do lado. */
export function fraseDoEventoDoCaso(e: EventoDoCasoLido, c: CasoLido, hoje: string, eu: string): string {
  const quem = quemFoi(e.porId, e.porNome, eu);
  const d = e.detalhe;
  const dia = (iso: unknown): string => diaComSemana(String(iso), hoje);
  switch (e.tipo) {
    case 'abriu': return `${quem} abriu o caso.`;
    case 'passo': return `${quem} marcou: ${FEZ_O_PASSO[d.passo as PassoId] ?? 'um passo'}, ${naqueleDia(naLoja(new Date(d.em), c.fuso), hoje)}.${d.numero ? ` Número ${d.numero}.` : ''}`;
    case 'desmarcou': return `${quem} desmarcou: ${FEZ_O_PASSO[d.passo as PassoId] ?? 'um passo'}.`;
    case 'sessoes': return `${quem} tirou o Regem de todos os aparelhos de ${d.de ?? 'quem usava'}.`;
    case 'aparelho': return `${quem} desligou o aparelho${d.nome ? ` ${d.nome}` : ''} do Regem.`;
    case 'pins': return `${quem} conferiu: ${FEZ_O_PASSO.pins}.`;
    case 'fotos': return `${quem} disse que ${d.tem ? 'tinha' : 'não tinha'} foto de cliente no aparelho.`;
    case 'respostas': {
      const l = PERGUNTAS.flatMap((p) => (p in (d.respostas ?? {}) ? [`${TEXTO_DA_PERGUNTA[p]} ${maiuscula(SIM_NAO[d.respostas[p]] ?? 'não sei')}.`] : []));
      return `${quem} respondeu. ${l.join(' ')}`.trim();
    }
    case 'corrigiu': return `${quem} corrigiu: ${junta((d.campos as { campo: string; antes: string | null; agora: string | null }[]).map((x) => `${NOME_DO_CAMPO[x.campo] ?? x.campo}, de "${x.antes ?? 'sem resposta'}" para "${x.agora ?? 'sem resposta'}"`))}.`;
    case 'dms': return d.situacao === 'mandado' ? `${quem} avisou a DMS.` : `${quem} tentou avisar a DMS, e ${d.situacao === 'nao_saiu' ? 'o aviso não saiu' : 'o Regem não sabe se saiu'}.`;
    case 'advogado': {
      const para = d.nome ? ` a ${d.nome}` : ' ao advogado';
      if (d.situacao === 'aberto') return `${quem} abriu o WhatsApp com o caso escrito${d.nome ? ` para ${d.nome}` : ''}.`;
      if (d.situacao === 'mandado') return `${quem} mandou o caso${para}, por e-mail.`;
      return `${quem} tentou mandar o caso${para}, e ${d.situacao === 'nao_saiu' ? 'o e-mail não saiu' : 'o Regem não sabe se saiu'}.`;
    }
    case 'decidiu': return d.decisao === 'nao_avisar' ? `${quem} decidiu não avisar.${d.quemAjudou ? ` Quem ajudou: ${d.quemAjudou}.` : ''} Por quê: ${d.motivo}` : `${quem} decidiu avisar.`;
    case 'avisou': {
      const l = [d.pessoas ? 'as pessoas' : '', d.anpd ? 'a ANPD' : ''].filter(Boolean);
      return `${quem} marcou que avisou ${junta(l)} em ${dia(d.dia)}.${d.numero ? ` Número ${d.numero}.` : ''}`;
    }
    case 'declarou': return `${quem} marcou que disse à ANPD que as pessoas receberam, em ${dia(d.dia)}.`;
    case 'completou': return `${quem} marcou que completou o que faltava na ANPD, em ${dia(d.dia)}.`;
  }
}
