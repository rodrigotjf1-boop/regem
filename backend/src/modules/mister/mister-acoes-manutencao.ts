import { minuscula } from '../cozinha/cozinha-contas';
import { comPonto } from '../cozinha/cozinha-textos';
import { ACOES_DA_MANUTENCAO, type AcaoDaManutencao, type AsFalas, lerDitado } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import type { Feito, RespostaDaManutencao } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { ONDE_FICA } from '../manutencao-nuvem/mister/na-conversa';
import type { VouFazer } from '../manutencao-nuvem/mister/vou-fazer';
import { juntar } from '../manutencao/manutencao-textos';
import { enderecoDoApp } from './link-de-conferencia';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { numerosDoTexto } from './mister-imagem-numeros';

// O QUE O MISTER DIZ E ANOTA DA MANUTENÇÃO (fase M4 da "Manutenção preventiva"). Regras puras; quem lê e grava é `mister-manutencao.service.ts`, pelo serviço
// da área, que é o das telas.
//
//  • As ações são do presidente e do gerente com "Manutenção" no perfil, na loja de cada um, com o toque de quem pediu.
//  • Nenhuma contrata, paga, escolhe empresa, abre protocolo ou fala com a distribuidora.

export const ehAcaoDaManutencao = (a: unknown): a is AcaoDaManutencao => (ACOES_DA_MANUTENCAO as readonly unknown[]).includes(a);

const def = <A extends AcaoDaManutencao>(id: A, nome: string) => ({ id, nivel: 'botao', permissao: 'manutencao', prazoMin: 10, nome }) as const;
export const DEFINICOES_DA_MANUTENCAO = {
  manutencao_feita: def('manutencao_feita', 'anotar uma manutenção como feita'),
  mudar_prazo_da_manutencao: def('mudar_prazo_da_manutencao', 'mudar o prazo de uma manutenção'),
  abrir_conserto: def('abrir_conserto', 'abrir um pedido de conserto'),
  queda_de_luz: def('queda_de_luz', 'guardar o que houve numa queda de luz'),
  anotar_no_caso_da_luz: def('anotar_no_caso_da_luz', 'anotar no caso de uma queda de luz'),
  guardar_fotos_do_caso: def('guardar_fotos_do_caso', 'guardar as fotos no caso de uma queda de luz'),
  cadastrar_aparelho: def('cadastrar_aparelho', 'cadastrar um aparelho'),
};

const ANOTAR = { autorizar: 'Anotar', naoAgora: 'Agora não' };
/** Até 20 letras: é o que cabe no botão do WhatsApp. */
export const BOTOES_DA_MANUTENCAO: Record<AcaoDaManutencao, { autorizar: string; naoAgora: string }> = {
  manutencao_feita: ANOTAR,
  mudar_prazo_da_manutencao: { autorizar: 'Mudar', naoAgora: 'Deixar como está' },
  abrir_conserto: { autorizar: 'Abrir o pedido', naoAgora: 'Agora não' },
  queda_de_luz: ANOTAR,
  anotar_no_caso_da_luz: ANOTAR,
  guardar_fotos_do_caso: { autorizar: 'Guardar', naoAgora: 'Agora não' },
  cadastrar_aparelho: { autorizar: 'Está certo', naoAgora: 'Corrigir' },
};

export interface ParametrosDaManutencao { acao: AcaoDaManutencao }
/** O que foi ditado se confere com a tela, no serviço. Aqui não vai adiante nada do que veio: na proposta só entra o já conferido. */
export const conferirManutencao = (acao: AcaoDaManutencao): { parametros: ParametrosDaManutencao; resumo: string } => ({ parametros: { acao }, resumo: '' });

export const TEXTOS_DA_MANUTENCAO_NO_MISTER = {
  indisponivel: 'A manutenção da loja não está disponível neste servidor.',
  semPermissao: 'O perfil desta pessoa no Regem não cuida da manutenção.',
  naoLi: `Não consegui ler a manutenção agora. Diga isso à pessoa, e que está tudo em ${ONDE_FICA}.`,
  naoPreparei: `Não consegui preparar agora. Diga isso à pessoa: ela também pode fazer na tela, em ${ONDE_FICA}.`,
  semBotao: `Pela conexão por QR Code, o WhatsApp não tem os botões. A pessoa anota, muda o prazo ou abre o pedido na tela, em ${ONDE_FICA}.`,
  noPlano: 'o que é da manutenção vai num pedido à parte, com os botões dele. Proponha os outros passos sem ele.',
  // O gerente que prefere que o presidente decida o prazo.
  comOPresidente: (nome: string) =>
    `Diga que o prazo fica como está por enquanto, e que o pedido para ${nome} decidir chega logo abaixo, com os botões "Pedir ao presidente" e "Agora não". Nada foi perguntado ainda: não diga que perguntou.`,
  semLevarAoPresidente: `Por aqui você não leva a pergunta ao presidente. Diga que o prazo fica como está, e que ele vê as últimas vezes e decide em ${ONDE_FICA}, abrindo a manutenção.`,
  // As de baixo saem depois de "Não deu:".
  desligado: 'a manutenção da loja não está disponível agora. Nada foi feito.',
  semAcesso: 'o seu perfil não cuida mais da manutenção. Nada foi feito.',
  falhou: `algo falhou no meio. Confira em ${ONDE_FICA} antes de pedir de novo.`,
} as const;

/** As telas que respondem à pergunta vão no fim da resposta; o texto para copiar, inteiro, numa mensagem só dele. */
export const respostaDaManutencao = (r: RespostaDaManutencao): ResultadoDaFerramenta => ({
  ok: r.ok,
  dados: r.dados,
  ...(r.links.length ? { abrir: r.links.map((l) => ({ rotulo: l.rotulo, url: `${enderecoDoApp()}${l.rota}` })) } : {}),
  ...(r.textos?.length ? { mensagens: r.textos.map((x) => ({ texto: x.texto, memoria: x.memoria })) } : {}),
});

const NOTA_ATE = 3;
/**
 * O que a IA recebe junto da foto quando corre um caso de queda de luz: o número da foto e as que ainda não entraram em lugar nenhum. `semGuardar`: as desta
 * pessoa, com a de agora.
 */
export function notaDaFoto(numero: number, semGuardar: readonly number[], casos: readonly string[]): string {
  const [ate, mais] = [casos.slice(0, NOTA_ATE), casos.length - NOTA_ATE];
  const asOutras = semGuardar.length > 1 ? ` (sem guardar: ${juntar(semGuardar.map(String))})` : '';
  const corre = casos.length === 1 ? 'Corre um caso de queda de luz' : `Correm ${casos.length} casos de queda de luz`;
  return `O Regem numerou esta foto: é a ${numero}${asOutras}. ${corre}: ${[...ate, ...(mais > 0 ? [`e mais ${mais}`] : [])].join('; ')}. Se as fotos são dele, proponha guardar_fotos_do_caso com todas de uma vez, cada uma com o número e o que mostra. Se não são, esqueça os números.`;
}

/** O que a pessoa disse nesta conversa, com a régua de números do Mister (V132): "450", "R$ 450" e "450,00" são o mesmo valor, e "450%" não é valor. */
export const asFalasDe = (textos: readonly string[]): AsFalas => ({
  textos,
  disseOValor: (centavos) => textos.some((t) => numerosDoTexto(t).some((n) => n.tipo !== 'pct' && n.centavos === centavos)),
});

// ─── A proposta (V125: o toque faz o que a mensagem mostrou) ─────────────────────────────────────────────────────────

export interface PropostaDaManutencao { parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string }
export const preparada = (acao: AcaoDaManutencao, v: VouFazer): PropostaDaManutencao => ({
  parametros: { acao, titulo: v.titulo, linhas: v.linhas, lojaId: v.lojaId, grava: v.grava, depois: v.depois },
  resumo: [`${v.titulo}.`, ...v.linhas].join('\n'),
  alvo: v.alvo,
  unidadeId: v.lojaId,
});

/** O gerente pode mudar o prazo, mas quer que o presidente decida. */
export const querQueOPresidenteDecida = (acao: unknown, en: Record<string, unknown>): boolean => acao === 'mudar_prazo_da_manutencao' && lerDitado(en.naManutencao).aoPresidente;

const ANOTA = { pergunta: 'Anoto assim?', comecou: 'Anotando agora…', recusada: 'Certo, não anotei nada.', semFazer: 'Nada fica anotado antes do toque: não diga que anotou.' };
const DE_CADA: Record<AcaoDaManutencao, { pergunta: string; comecou: string; recusada: string; semFazer: string; antes?: string }> = {
  manutencao_feita: ANOTA,
  mudar_prazo_da_manutencao: {
    pergunta: 'Mudo o prazo?',
    comecou: 'Mudando o prazo agora…',
    recusada: 'Combinado, o prazo fica como está.',
    semFazer: 'O prazo só muda no toque: não diga que mudou.',
  },
  abrir_conserto: {
    pergunta: 'Abro o pedido?',
    comecou: 'Abrindo o pedido agora…',
    recusada: 'Certo, não abri o pedido.',
    semFazer: 'O pedido é da loja e só abre no toque: não diga que abriu, nem que chamou alguém.',
  },
  // Quem está com um freezer parado ouve o que fazer com a comida antes de qualquer botão.
  queda_de_luz: {
    ...ANOTA,
    antes: 'Se um aparelho não ligou de novo e você ainda não disse, diga agora: tirar a comida de lá, mandar foto da etiqueta e do visor, e não chamar o técnico ainda. ',
  },
  anotar_no_caso_da_luz: { ...ANOTA, semFazer: 'Nada fica anotado antes do toque: não diga que anotou, nem que você falou com a distribuidora.' },
  guardar_fotos_do_caso: {
    pergunta: 'Guardo assim?',
    comecou: 'Guardando agora…',
    recusada: 'Certo, não guardei nenhuma foto.',
    semFazer: 'Nenhuma foto fica guardada antes do toque: não diga que guardou.',
  },
  cadastrar_aparelho: {
    pergunta: 'Está certo?',
    comecou: 'Cadastrando agora…',
    recusada: 'Me diga o que corrigir, e eu mostro de novo.',
    semFazer: 'O aparelho só fica cadastrado no toque: não diga que cadastrou.',
  },
};

/** A mensagem com os botões. */
export const perguntaDaManutencao = (acao: AcaoDaManutencao, resumo: string, prazoMin: number): string => `${resumo}\n\n${DE_CADA[acao].pergunta} A pergunta vale por ${prazoMin} minutos.`;
/** O que a IA faz com a resposta de `propor_acao`: o resumo vai na mensagem do Regem, e não na dela. */
export function sigaDaManutencao(acao: AcaoDaManutencao): string {
  const { autorizar, naoAgora } = BOTOES_DA_MANUTENCAO[acao];
  return `${DE_CADA[acao].antes ?? ''}Diga em uma frase que o resumo chega logo abaixo, com os botões "${autorizar}" e "${naoAgora}", e não o repita. ${DE_CADA[acao].semFazer}`;
}
export const comecouAManutencao = (acao: AcaoDaManutencao): string => DE_CADA[acao].comecou;
/** O toque no segundo botão. */
export const recusadaNaManutencao = (acao: AcaoDaManutencao): string => DE_CADA[acao].recusada;

/** O cartão de Mister › Para você, com o que a mensagem mostrou. */
export function apresentacaoDaManutencao(p: { procedimento: string; parametros?: unknown }): { titulo: string; itens: string[]; detalhe: null; valor: null; botao: string } | null {
  const { titulo, linhas } = (p.parametros ?? {}) as { titulo?: unknown; linhas?: unknown };
  if (!ehAcaoDaManutencao(p.procedimento) || typeof titulo !== 'string' || !titulo || !Array.isArray(linhas)) return null;
  return { titulo: `${titulo}?`, itens: linhas.map(String), detalhe: null, valor: null, botao: BOTOES_DA_MANUTENCAO[p.procedimento].autorizar };
}

// ─── O desfecho ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O que o serviço da tela respondeu e o endereço de onde continuar. */
export const textoDoToque = (f: Feito): string => [f.texto, ...f.links.map((l) => `${l.rotulo}: ${enderecoDoApp()}${l.rota}`)].join('\n\n');
/** Na proposta e na auditoria fica o que foi feito; o endereço é só da mensagem. */
export const oQueFicaDaManutencao = (resultado: string): string => resultado.split('\n\n')[0];
/** "Não deu: …": o motivo da tela (V131), começando em minúscula. A recusa vem sempre antes da primeira gravação. */
export const motivoDaRecusaDaManutencao = (frase: string): string => `${minuscula(comPonto(frase))} Nada foi feito.`;
