// O QUE O MISTER ANOTA E PEDE NA COZINHA (fase S5 de "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "No
// celular") — regras puras. Quem lê o banco e grava é `mister-cozinha.service.ts`, sempre pelos serviços da tela.
//
//  • QUEM CONDUZ É A IA (regra do dono). Aqui se confere o pedido dela na hora de gravar e se escreve o que a pessoa vai confirmar: a mensagem
//    mostra tudo o que o toque faz, e a proposta guarda o mesmo (V125).
//  • NÃO EXISTE AQUI, nem com o PIN: preencher medida que ninguém fez, dar outra hora a ela, aumentar um prazo, dizer que a comida serve,
//    voltar um prato à venda, assinar procedimento, responder ao cliente ou falar com um órgão. Voltar a vender e assinar são da tela.
//  • A fala da pessoa é a prova na hora de propor, e não fica guardada. Fica só a nota dela, que a mensagem mostra.
import { ONDE_VOLTA_A_VENDER } from '../../common/fora-de-venda';
import { conferirGrau, ehDia, grau, minuscula, type TipoDeEquipamento } from '../cozinha/cozinha-contas';
import { comPonto, DESTINOS_DA_COMIDA, ehDestino, type DestinoDaComida } from '../cozinha/cozinha-textos';
import { emDias, type UsoDaEtiqueta } from '../etiqueta-validade/prazo-da-etiqueta';
import { daPessoa, deFora, diaEscrito } from '../governo/governo.textos';
import type { CanalDoPrato } from '../seguranca-alimentos/canais-do-prato';
import { aLoja, junta, plural } from '../seguranca-alimentos/equipe-contas';
import { nomeEMarca } from '../seguranca-alimentos/recolhidos-contas';
import { chao } from './mister-cozinha-recusas';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ACOES_DA_COZINHA = ['anotar_medida', 'comida_da_medida', 'mudar_prazo_da_etiqueta', 'pedir_conferencia_do_lote', 'tirar_de_venda', 'mandar_curso'] as const;
export type AcaoDaCozinha = (typeof ACOES_DA_COZINHA)[number];
export const ehAcaoDaCozinha = (a: unknown): a is AcaoDaCozinha => (ACOES_DA_COZINHA as readonly unknown[]).includes(a);
/** Só quem mediu conta o que viu e o que fez: estas não vão ao presidente quando falta a permissão ("Pedir ao presidente"). */
export const SO_DE_QUEM_MEDIU: readonly AcaoDaCozinha[] = ['anotar_medida', 'comida_da_medida'];

/** A medida é de agora: a pergunta vale pouco. */
const PRAZO_DA_MEDIDA_MIN = 10;
/** O que se confere de novo na hora de gravar (a medida, o prazo, o recolhido, o curso) pode esperar o turno. */
const PRAZO_DO_TURNO_MIN = 12 * 60;
const PRAZO_DA_CONVERSA_MIN = 60;

const def = <A extends AcaoDaCozinha, P extends 'checklist' | 'estoque' | 'fora_de_venda'>(id: A, permissao: P, prazoMin: number, nome: string) =>
  ({ id, nivel: 'botao', permissao, prazoMin, nome }) as const;
export const DEFINICOES_DA_COZINHA = {
  anotar_medida: def('anotar_medida', 'checklist', PRAZO_DA_MEDIDA_MIN, 'anotar uma medida da cozinha'),
  comida_da_medida: def('comida_da_medida', 'checklist', PRAZO_DO_TURNO_MIN, 'guardar o que foi feito quando a medida saiu da faixa'),
  mudar_prazo_da_etiqueta: { ...def('mudar_prazo_da_etiqueta', 'estoque', PRAZO_DA_CONVERSA_MIN, 'diminuir o prazo de uma etiqueta até o limite da regra'), crud: 'editar' as const },
  pedir_conferencia_do_lote: def('pedir_conferencia_do_lote', 'checklist', PRAZO_DO_TURNO_MIN, 'pedir a alguém que confira o lote de um produto recolhido'),
  tirar_de_venda: def('tirar_de_venda', 'fora_de_venda', PRAZO_DA_CONVERSA_MIN, 'tirar um prato de venda'),
  mandar_curso: def('mandar_curso', 'checklist', PRAZO_DO_TURNO_MIN, 'mandar o curso de alimentos à equipe'),
};

export const PORQUES_DE_TIRAR = ['passou_mal', 'recolhido', 'a_mao'] as const;
export type PorqueDeTirar = (typeof PORQUES_DE_TIRAR)[number];

export type ParametrosDaCozinha =
  | { acao: 'anotar_medida'; equipamento: string; grau: string; confirmado: boolean }
  | { acao: 'comida_da_medida'; equipamento: string | null; nota: string | null; destino: DestinoDaComida | null }
  | { acao: 'mudar_prazo_da_etiqueta'; nome: string }
  | { acao: 'pedir_conferencia_do_lote'; produto: string | null; quem: string | null }
  | { acao: 'tirar_de_venda'; prato: string; porCausaDe: PorqueDeTirar; recolhido: string | null; todas: boolean }
  | { acao: 'mandar_curso'; pessoas: string[]; prazo: string | null };

// ─── Onde cada coisa mora na tela ────────────────────────────────────────────

export const ONDE_FICAM_AS_MEDIDAS = 'Checklist & registros › Cozinha';
export const ONDE_FICA_A_EQUIPE = 'Checklist & registros › Equipe e procedimentos';
export const ONDE_FICAM_OS_PRAZOS = 'Estoque › Etiquetas, em "Conferir os prazos"';
export const ONDE_FICAM_OS_RECOLHIDOS = 'Estoque › Validades › Recolhidos';
export const ONDE_FICAM_OS_AJUSTES = 'Configurações › Cozinha e alimentos';
/** "Confira em …": onde olhar o que ficou, quando a gravação falha no meio. */
export const ondeConferirNaCozinha = (acao: AcaoDaCozinha): string =>
  ({
    anotar_medida: ONDE_FICAM_AS_MEDIDAS, comida_da_medida: ONDE_FICAM_AS_MEDIDAS, mudar_prazo_da_etiqueta: ONDE_FICAM_OS_PRAZOS,
    pedir_conferencia_do_lote: ONDE_FICAM_OS_RECOLHIDOS, tirar_de_venda: ONDE_VOLTA_A_VENDER, mandar_curso: ONDE_FICA_A_EQUIPE,
  })[acao];

const entreAspas = (nomes: readonly string[]): string => junta(nomes.map((n) => `"${n}"`));
/** "a", "b" e mais 4: a lista comprida não enche a mensagem. */
const ateTantos = (nomes: readonly string[], max: number): string =>
  nomes.length <= max ? junta(nomes) : `${nomes.slice(0, max).join(', ')} e mais ${nomes.length - max}`;

export const TEXTOS_DA_COZINHA_NO_MISTER = {
  indisponivel: 'A segurança dos alimentos não está ligada nesta conta.',
  semPermissaoDeTirar: 'O seu perfil no Regem não permite tirar um prato de venda: essa ação não sai por aqui. Quem muda o perfil é o presidente.',
  semPermissaoDoPrazo: 'O seu perfil no Regem não permite mudar o Estoque, onde ficam os prazos das etiquetas: essa ação não sai por aqui. Quem muda o perfil é o presidente.',
  semBotao: (acao: AcaoDaCozinha) => `Pela conexão por QR Code o WhatsApp não tem os botões de confirmar. A pessoa faz na tela, em ${ondeConferirNaCozinha(acao)}.`,
  digaALoja: (lojas: readonly string[]) => `Falta a loja. Pergunte se é ${lojas.join(' ou ')} e mande em loja.`,
  digaOndeTirar: (lojas: readonly string[]) => `Falta a loja. Pergunte se é ${lojas.join(' ou ')} e mande em loja; se for em todas, mande emTodasAsLojas.`,
  semLoja: 'Não achei no cadastro a loja desta pessoa, e a cozinha é de cada loja.',
  naoLi: 'Não consegui ler isto agora. Diga que não deu para ler, sem estimar nada, e que a pessoa pode ver na tela.',
  naoPreparei: 'Não consegui preparar isto agora, e nada foi feito. A pessoa pode tentar de novo em instantes, ou fazer na tela.',
  emAndamento: 'Esse mesmo pedido já foi confirmado e está em andamento. O resultado chega na conversa.',
  cozinhaDesligada: `As medidas da cozinha estão desligadas nesta loja. O presidente liga em ${ONDE_FICAM_OS_AJUSTES}.`,
  semEquipamentos: `Não há equipamento da cozinha cadastrado nesta loja. O cadastro fica em ${ONDE_FICAM_OS_AJUSTES}.`,
  digaOEquipamento: 'Falta dizer qual equipamento foi medido. Pergunte e mande em equipamentoDaCozinha, com as palavras da pessoa.',
  naoAcheiOEquipamento: (dito: string, quais: readonly string[]) => `Não achei "${dito}" na cozinha. Os equipamentos são ${entreAspas(quais)}. Pergunte qual é.`,
  qualEquipamento: (quais: readonly string[]) => `Mais de um equipamento serve: ${entreAspas(quais)}. Pergunte qual é.`,
  pecaONumero: 'Falta o número. Peça o que está no visor, ou a foto dele, e mande em grauMedido.',
  confirmeONumero: (pergunta: string) => `${pergunta} Pergunte à pessoa. Se ela confirmar este número, mande de novo com grauConfirmado.`,
  numeroSemOrigem: (dito: string) => `Não achei ${dito} no que a pessoa escreveu ou falou agora, nem na foto que ela mandou. Pergunte quanto o visor marca e use a resposta dela.`,
  numeroDeOutraPessoa: 'Este número só aparece no que veio encaminhado, e não dá para saber de quando é aquele visor. Peça a medida de agora: o número, ou a foto tirada por quem está na cozinha.',
  pecaANota: 'Falta o que a pessoa fez. Pergunte o que ela fez e o que houve com a comida, e mande em oQueFoiFeito, com as palavras dela.',
  notaSemOrigem: 'O que foi feito tem de ser o que a pessoa contou nesta conversa. Pergunte e use as palavras dela.',
  nadaForaDaFaixa: `Nenhum equipamento está fora da faixa agora: não há comida esperando decisão. As medidas de antes ficam em ${ONDE_FICAM_AS_MEDIDAS}.`,
  naFaixa: (nome: string) => `${maiuscula(oEquipamento(nome))} está na faixa agora: não há comida esperando decisão.`,
  qualEstaFora: (quais: readonly string[]) => `Estão fora da faixa ${entreAspas(quais)}. Pergunte de qual a pessoa fala.`,
  digaAEtiqueta: 'Falta dizer de qual etiqueta se trata. Pergunte e mande em etiquetaDoPrazo.',
  naoAcheiAEtiqueta: (dito: string) => `Não achei "${dito}" entre os produtos e as fichas com prazo de etiqueta. Consulte cozinha_e_alimentos no assunto prazos_da_etiqueta e confirme o nome com a pessoa.`,
  qualEtiqueta: (quais: readonly string[]) => `Mais de uma etiqueta serve: ${entreAspas(quais.slice(0, 8))}. Pergunte qual é.`,
  etiquetaNoMaximo: (nome: string) => `O prazo de "${nome}" já está dentro do limite da regra: não há o que diminuir. Outro prazo se escreve na tela, em ${ONDE_FICAM_OS_PRAZOS}.`,
  digaORecolhido: 'Falta dizer de qual produto se trata. Consulte cozinha_e_alimentos no assunto recolhidos e pergunte à pessoa.',
  nadaRecolhido: 'Nenhum produto recolhido espera a conferência do lote nesta loja. Consulte cozinha_e_alimentos no assunto recolhidos antes de responder.',
  qualRecolhido: (quais: readonly string[]) => `Esperam a conferência do lote: ${entreAspas(quais)}. Pergunte de qual a pessoa fala.`,
  naoAcheiORecolhido: (dito: string, quais: readonly string[]) => `"${dito}" não está entre os que esperam a conferência do lote. ${quais.length ? `Esperam: ${entreAspas(quais)}.` : 'Nenhum espera agora.'}`,
  ninguemParaPedir: `Não achei ninguém na loja a quem pedir. Quem responde pela cozinha se escolhe em ${ONDE_FICAM_OS_AJUSTES}; ou a pessoa diz um nome.`,
  digaQuemConfere: (nomes: readonly string[]) => `Falta saber quem confere, porque ninguém foi escolhido como responsável pela cozinha. Pergunte o nome e mande em quemConfere. Na loja: ${ateTantos(nomes, 12)}.`,
  naoAcheiQuemConfere: (dito: string, nomes: readonly string[]) => `Não achei "${dito}" na equipe desta loja. Na loja: ${ateTantos(nomes, 12)}. Confirme o nome.`,
  qualPessoa: (nomes: readonly string[]) => `Mais de uma pessoa serve: ${entreAspas(nomes)}. Pergunte qual é.`,
  loteJaPedido: (quem: string | null) => `Isto já foi pedido hoje${quem ? ` para ${quem}` : ''}, e a tarefa ainda está aberta: não criei outra.`,
  semFuncao: (nome: string) => `${nome} está sem função no cadastro, e a tarefa pede uma. Escolha outra pessoa, ou complete o cadastro em Pessoas.`,
  digaOPrato: 'Falta dizer qual prato. Pergunte e mande em pratoParaTirar, um por vez.',
  digaOPratoDaConsulta: 'Falta dizer qual prato. Pergunte e mande em oQueProcura, um por vez.',
  pratoForaDosCasos: (dito: string, quais: readonly string[]) =>
    `"${dito}" não está nos pedidos dos casos abertos${quais.length ? `, que levam ${entreAspas(quais.slice(0, 8))}` : ''}. Confirme o nome. Se é outro prato, mande porCausaDe = a_mao.`,
  pratosIguais: (nome: string) => `Há mais de um "${nome}" no cardápio, e por aqui não dá para dizer qual. Cada um se pausa na tela, em Delivery › Gestão do catálogo.`,
  naoAcheiOPrato: (dito: string) => `Não achei "${dito}" no cardápio. Confirme o nome com a pessoa.`,
  qualPrato: (quais: readonly string[]) => `Mais de um prato serve: ${entreAspas(quais.slice(0, 8))}. Pergunte qual é.`,
  jaForaDeVenda: (nome: string) => `${nome} já está fora de venda. Para voltar, é na tela, com o PIN: ${ONDE_VOLTA_A_VENDER}.`,
  semCasoAberto: 'Não há caso de cliente que passou mal aberto agora. Se a pessoa quer tirar o prato por outro motivo, mande porCausaDe = a_mao.',
  digaPorQualRecolhido: (quais: readonly string[]) => (quais.length ? `Falta dizer por causa de qual produto: ${entreAspas(quais)}. Mande em produtoRecolhido.` : 'Nenhum produto recolhido está nesta loja agora. Se o motivo é outro, mande porCausaDe = a_mao.'),
  semEnderecoDoCurso: `Falta o endereço do curso, e só o presidente guarda, em ${ONDE_FICAM_OS_AJUSTES}. Sem ele, não há o que mandar.`,
  ninguemFaltaCurso: `Ninguém da cozinha desta loja está com o curso faltando. O de cada um está em ${ONDE_FICA_A_EQUIPE}.`,
  naoAcheiNoCurso: (ditos: readonly string[]) => `Não achei ${entreAspas(ditos)} entre as pessoas da cozinha desta loja. Confirme o nome.`,
  jaTemOCurso: (nomes: readonly string[]) => `${junta(nomes)} já ${nomes.length === 1 ? 'fez' : 'fizeram'} o curso. Confirme com a pessoa para quem mandar.`,
  cursoJaMandado: (nomes: readonly string[]) => `O curso já foi mandado para quem falta (${ateTantos(nomes, 12)}), e o prazo ainda não acabou. Se a pessoa quer mandar de novo, pergunte a quem e diga os nomes em pessoasDoCurso.`,
  prazoDoCurso: 'O dia de prazoDoCurso não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  prazoDoCursoPassou: 'Esse dia já passou. Pergunte até quando a equipe tem para fazer o curso.',
} as const;
const T = TEXTOS_DA_COZINHA_NO_MISTER;

// ─── O equipamento no meio da frase ──────────────────────────────────────────

const FEMININOS = new Set(['geladeira', 'camara', 'estufa', 'vitrine', 'gaveta', 'ilha', 'bancada', 'caixa', 'despensa', 'adega', 'maquina', 'pista', 'sala', 'mesa', 'cuba', 'cervejeira']);
const MASCULINOS = new Set(['freezer', 'balcao', 'refrigerador', 'congelador', 'expositor', 'frigobar', 'banho', 'rechaud', 'buffet', 'bufe', 'armario', 'carrinho', 'resfriador', 'cooler', 'forno', 'container', 'aquecedor']);
/** O artigo que o nome pede; o nome que a loja inventou ("Fria 2") vai entre aspas, sem artigo. */
function artigoDe(nome: string): 'a' | 'o' | null {
  const primeira = chao(nome).split(/[^a-z]+/)[0];
  return FEMININOS.has(primeira) ? 'a' : MASCULINOS.has(primeira) ? 'o' : null;
}
const NOME_MAX = 60;
const comArtigo = (antes: string, semNada: string) => (nome: string): string => {
  const n = deFora(nome, NOME_MAX);
  const a = artigoDe(n);
  return a ? `${antes}${a} ${minuscula(n)}` : `${semNada}"${n}"`;
};
/** "a geladeira dos molhos" · "na geladeira dos molhos" · "da geladeira dos molhos". */
export const oEquipamento = comArtigo('', '');
export const noEquipamento = comArtigo('n', 'em ');
export const doEquipamento = comArtigo('d', 'de ');
export function maiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// ─── O que a IA pediu ────────────────────────────────────────────────────────

type Conferido = { parametros: ParametrosDaCozinha; resumo: string } | { erro: string };

const linha = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/** O nome que a pessoa disse, limpo; `null` = ela não disse (V134). */
const nomeDito = (v: unknown): string | null => deFora(linha(v), 80) || null;
/** O tamanho da nota, o mesmo da tela. */
const NOTA_MIN = 2;
const NOTA_MAX = 200;
const PESSOAS_MAX = 40;

/** O formato do pedido. O que depende da loja (o equipamento, a faixa, quem falta) se confere com a leitura da tela, em `mister-cozinha-conversa.ts`. */
export function conferirCozinha(acao: AcaoDaCozinha, en: Record<string, unknown>): Conferido {
  switch (acao) {
    case 'anotar_medida': {
      const equipamento = nomeDito(en.equipamentoDaCozinha);
      if (!equipamento) return { erro: T.digaOEquipamento };
      const escrito = typeof en.grauMedido === 'number' ? String(en.grauMedido) : linha(en.grauMedido);
      if (!escrito) return { erro: T.pecaONumero };
      // Sem o tipo do equipamento ainda: só o que visor nenhum marca é recusado aqui.
      const lido = conferirGrau(null, escrito);
      if ('recusa' in lido) return { erro: lido.recusa.message };
      return { parametros: { acao, equipamento, grau: escrito.slice(0, 12), confirmado: en.grauConfirmado === true }, resumo: `Anotar ${grau(lido.valor)}.` };
    }
    case 'comida_da_medida': {
      const nota = daPessoa(linha(en.oQueFoiFeito), NOTA_MAX);
      const destino = ehDestino(en.destinoDaComida) ? en.destinoDaComida : null;
      if (nota.length < NOTA_MIN && !destino) return { erro: T.pecaANota };
      return { parametros: { acao, equipamento: nomeDito(en.equipamentoDaCozinha), nota: nota.length < NOTA_MIN ? null : nota, destino }, resumo: 'Guardar o que foi feito.' };
    }
    case 'mudar_prazo_da_etiqueta': {
      const nome = nomeDito(en.etiquetaDoPrazo);
      return nome ? { parametros: { acao, nome }, resumo: 'Diminuir o prazo da etiqueta.' } : { erro: T.digaAEtiqueta };
    }
    case 'pedir_conferencia_do_lote':
      return { parametros: { acao, produto: nomeDito(en.produtoRecolhido), quem: nomeDito(en.quemConfere) }, resumo: 'Pedir a conferência do lote.' };
    case 'tirar_de_venda': {
      const prato = nomeDito(en.pratoParaTirar);
      if (!prato) return { erro: T.digaOPrato };
      const recolhido = nomeDito(en.produtoRecolhido);
      const dito = PORQUES_DE_TIRAR.find((p) => p === en.porCausaDe);
      return { parametros: { acao, prato, porCausaDe: dito ?? (recolhido ? 'recolhido' : 'a_mao'), recolhido, todas: en.emTodasAsLojas === true }, resumo: 'Tirar um prato de venda.' };
    }
    default: {
      const pessoas = (Array.isArray(en.pessoasDoCurso) ? en.pessoasDoCurso : []).map(nomeDito).filter((p): p is string => !!p).slice(0, PESSOAS_MAX);
      const prazo = linha(en.prazoDoCurso) || null;
      if (prazo && !ehDia(prazo)) return { erro: T.prazoDoCurso };
      return { parametros: { acao: 'mandar_curso', pessoas, prazo }, resumo: 'Mandar o curso à equipe.' };
    }
  }
}

// ─── O que a mensagem mostra, e a proposta guarda (V125) ─────────────────────

export interface PedidoDaCozinha {
  /** A loja em que grava; `null` só no que vale para a empresa inteira. */
  unidadeId: string | null;
  /** O assunto da proposta: pedir de novo a mesma coisa troca a pergunta anterior. */
  alvo: string;
  resumo: string;
  parametros: Record<string, unknown>;
}
const pedido = (unidadeId: string | null, alvo: string, titulo: string, linhas: readonly string[], parametros: Record<string, unknown>): PedidoDaCozinha => ({
  unidadeId, alvo, resumo: [comPonto(titulo), ...linhas].join('\n'), parametros: { ...parametros, titulo, linhas },
});

type Loja = { id: string; nome: string };

export interface MedidaLida {
  equipamento: { id: string; nome: string; tipo: TipoDeEquipamento };
  valor: number;
  /** O instante em que a pessoa contou, e a hora dele na loja: é a que fica na planilha. */
  em: number;
  hora: string;
  /** Veio da foto do visor que a pessoa mandou; senão, ela disse. */
  daFoto: boolean;
  /** "Até 4 °C", quando saiu da faixa. */
  fora: string | null;
}
export const prontaAMedida = (loja: Loja, m: MedidaLida): PedidoDaCozinha =>
  pedido(
    loja.id, `medida:${m.equipamento.id}`, `${m.daFoto ? 'Li' : 'Anotar'} ${grau(m.valor)} ${noEquipamento(m.equipamento.nome)}, às ${m.hora}`,
    m.fora ? [`Fica fora da faixa: tem de ficar ${minuscula(m.fora)}.`] : [],
    { acao: 'anotar_medida', equipamentoId: m.equipamento.id, equipamento: deFora(m.equipamento.nome, NOME_MAX), valor: m.valor, em: m.em, hora: m.hora },
  );

export interface ComidaDaMedida {
  equipamento: { id: string; nome: string };
  medidaId: string;
  nota: string | null;
  destino: DestinoDaComida | null;
}
/** O destino e a linha dele: o que o toque num dos três botões põe na proposta que esperava a resposta. */
export const comODestino = (destino: DestinoDaComida): { destino: DestinoDaComida; linhas: string[] } => ({
  destino, linhas: [`A comida que estava dentro: ${minuscula(DESTINOS_DA_COMIDA[destino])}.`],
});
export const prontaAComida = (loja: Pick<Loja, 'id'>, c: ComidaDaMedida): PedidoDaCozinha =>
  pedido(
    loja.id, `comida:${c.medidaId}`, `Vou anotar, ${doEquipamento(c.equipamento.nome)}${c.nota ? `: "${c.nota}"` : ''}`,
    c.destino ? comODestino(c.destino).linhas : [],
    { acao: 'comida_da_medida', equipamentoId: c.equipamento.id, equipamento: deFora(c.equipamento.nome, NOME_MAX), medidaId: c.medidaId, nota: c.nota, destino: c.destino },
  );
export const E_A_COMIDA = 'E a comida que estava dentro? Isso é você quem decide, e eu guardo o que me disser.';

/** Um prazo que o toque muda, com o número que a pessoa viu (`de`) e o limite da regra (`para`). */
export interface PrazoAMudar {
  fonte: 'produto' | 'ficha';
  id: string;
  uso: UsoDaEtiqueta;
  de: number;
  para: number;
}
const NOME_DO_USO: Record<UsoDaEtiqueta, string> = { fechado: 'Fechado', aberto: 'Depois de aberto' };
export const VALE_PARA_AS_PROXIMAS = 'Vale para as próximas etiquetas. As que já estão coladas não mudam sozinhas.';
/** `lojaId`: a loja em que o limite foi lido. A gravação lê o mesmo (o limite é o do estado dela). */
export function prontoOPrazo(nome: string, itens: readonly PrazoAMudar[], maximo: string | null, variasLojas: boolean, lojaId: string | null): PedidoDaCozinha {
  const n = deFora(nome, 80);
  const mudanca = (i: PrazoAMudar): string => `de ${emDias(i.de)} para ${emDias(i.para)}`;
  return pedido(
    // Cadastro da empresa: a troca vale em todas as lojas.
    null, `prazo:${itens[0].fonte}:${itens[0].id}`,
    itens.length === 1 ? `Mudar a etiqueta de "${n}" ${mudanca(itens[0])}` : `Mudar a etiqueta de "${n}"`,
    [
      // O produto e a ficha com o mesmo nome e o mesmo prazo são uma linha só para quem lê.
      ...(itens.length === 1 ? [] : [...new Set(itens.map((i) => `${NOME_DO_USO[i.uso]}: ${mudanca(i)}.`))]),
      ...(maximo ? [comPonto(maximo)] : []),
      `${VALE_PARA_AS_PROXIMAS}${variasLojas ? ' Muda em todas as lojas.' : ''}`,
    ],
    { acao: 'mudar_prazo_da_etiqueta', nome: n, itens, lojaId },
  );
}

export interface ConferenciaPedida {
  recolhido: { id: string; nome: string; marca: string; naLoja: string };
  /** `hoje`: está na escala da loja hoje; `null` = a escala não diz de ninguém. */
  pessoa: { id: string; nome: string; funcaoId: string; hoje: boolean | null };
}
export const ATE_CONFERIR = 'Enquanto o lote não for conferido, o que sobrou fica separado, com a etiqueta "NÃO USAR". O destino quem diz é o fabricante.';
export const prontaAConferencia = (loja: Loja, c: ConferenciaPedida): PedidoDaCozinha => {
  const [produto, pessoa] = [nomeEMarca({ nome: deFora(c.recolhido.nome, 80), marca: deFora(c.recolhido.marca, 60) }), deFora(c.pessoa.nome, NOME_MAX)];
  return pedido(
    loja.id, `lote:${c.recolhido.id}`, `Pedir para ${pessoa} separar e conferir o lote: ${produto}`,
    [
      `${c.recolhido.naLoja}. Vira uma tarefa de hoje, na ${aLoja(deFora(loja.nome, NOME_MAX))}.`,
      ...(c.pessoa.hoje === false ? [`${pessoa} não está na escala de hoje.`] : []),
      ATE_CONFERIR,
    ],
    { acao: 'pedir_conferencia_do_lote', recolhidoId: c.recolhido.id, produto, pessoaId: c.pessoa.id, pessoa, funcaoId: c.pessoa.funcaoId },
  );
};
/** A tarefa que a pessoa recebe: o passo a passo da gaveta do recolhido, sem dizer o destino. */
export const tarefaDoLote = (produto: string): { titulo: string; descricao: string } => ({
  titulo: `Separar e conferir o lote: ${produto}`.slice(0, 120),
  descricao: `Separe o que sobrou, longe do que está em uso, e cole a etiqueta "NÃO USAR". Leia o lote na embalagem e responda em ${ONDE_FICAM_OS_RECOLHIDOS}. O destino quem diz é o fabricante.`,
});

/** O que o "Tirar de venda" da tela mostra antes, no tamanho de uma mensagem. */
export interface PratoParaTirar {
  prato: { id: string; nome: string };
  origem: 'caso' | 'recolhido' | 'a_mao';
  origemId: string | null;
  /** A pessoa disse que é em todas as lojas. */
  todas: boolean;
  lojas: { id: string | null; nome: string | null }[];
  combos: string[];
  canais: Pick<CanalDoPrato, 'canal' | 'nome' | 'situacao' | 'frase'>[];
  pedidos: number;
  aviso: string | null;
}
const DOS_APLICATIVOS: readonly string[] = ['ifood', '99food'];
/** Uma linha por canal que pede atenção, e uma só para os que saem sozinhos. */
export function canaisNaMensagem(canais: PratoParaTirar['canais'], jaSaiu = false): string[] {
  const juntos = canais.filter((c) => c.situacao === 'sai' && !DOS_APLICATIVOS.includes(c.canal)).map((c) => minuscula(c.nome));
  return [
    // "Balcão e mesas" já leva um "e": entre um lugar e outro, ponto e vírgula.
    ...(juntos.length ? [`${jaSaiu ? 'Saiu' : 'Sai'} de: ${juntos.join('; ')}.`] : []),
    ...canais.filter((c) => c.situacao !== 'sai' || DOS_APLICATIVOS.includes(c.canal)).map((c) => `${c.nome}: ${c.frase}`),
  ];
}
export function prontoParaTirar(p: PratoParaTirar): PedidoDaCozinha {
  const nome = deFora(p.prato.nome, 80);
  const lojas = p.lojas.filter((l) => l.nome).map((l) => deFora(l.nome, NOME_MAX));
  const onde = lojas.length === 1 ? ` na ${aLoja(lojas[0])}` : lojas.length > 1 ? ' em todas as lojas' : '';
  return pedido(
    p.lojas.length === 1 ? p.lojas[0].id : null, `prato:${p.prato.id}`, `Tirar "${nome}" de venda${onde}`,
    [
      ...(p.aviso ? [p.aviso] : []),
      ...canaisNaMensagem(p.canais),
      ...(p.combos.length ? [`Saem junto: ${ateTantos(p.combos.map((c) => deFora(c, NOME_MAX)), 4)}.`] : []),
      p.pedidos ? `${plural(p.pedidos, 'pedido já feito leva', 'pedidos já feitos levam')} este prato. Nenhum é cancelado: quem decide sobre cada um é você.` : 'Nenhum pedido aberto leva este prato.',
      `Para voltar a vender, só na tela, com o PIN: ${ONDE_VOLTA_A_VENDER}.`,
    ],
    {
      acao: 'tirar_de_venda', produtoId: p.prato.id, prato: nome, origem: p.origem, origemId: p.origemId, todas: p.todas,
      lojaId: p.origem === 'a_mao' && !p.todas ? (p.lojas[0]?.id ?? null) : null,
    },
  );
}

export interface CursoParaMandar {
  pessoas: { id: string; nome: string }[];
  onde: string;
  prazo: string;
}
export const prontoOCurso = (loja: Loja, c: CursoParaMandar, hoje: string): PedidoDaCozinha =>
  pedido(
    loja.id, `curso:${loja.id}`, `Mandar o curso para ${ateTantos(c.pessoas.map((p) => deFora(p.nome, NOME_MAX)), 8)}`,
    [`Aparece em Tarefas, no turno de cada pessoa, com o endereço do curso. O prazo é até ${diaEscrito(c.prazo, hoje)}.`],
    { acao: 'mandar_curso', pessoas: c.pessoas.map((p) => p.id), nomes: c.pessoas.map((p) => deFora(p.nome, NOME_MAX)), onde: c.onde, prazo: c.prazo },
  );

// ─── As mensagens da proposta ────────────────────────────────────────────────

const porQuanto = (min: number): string => (min >= 120 ? `${Math.round(min / 60)} horas` : `${min} minutos`);
/** O WhatsApp corta em 1.024 letras a mensagem que leva botão, e o corte levaria a pergunta. */
export const CORPO_COM_BOTAO_MAX = 1024;
/** O fim da mensagem com os botões. */
export function perguntaDaCozinha(acao: AcaoDaCozinha, resumo: string, prazoMin: number, parametros: any = {}): string {
  const pergunta =
    acao === 'comida_da_medida' && !parametros?.destino
      ? E_A_COMIDA
      : ({ anotar_medida: 'É isso?', comida_da_medida: 'É isso?', mudar_prazo_da_etiqueta: 'Mudo?', pedir_conferencia_do_lote: 'Peço?', tirar_de_venda: 'Tiro de venda?', mandar_curso: 'Mando?' } as const)[acao];
  const fim = `\n\n${pergunta} A pergunta vale por ${porQuanto(prazoMin)}.`;
  const cabe = CORPO_COM_BOTAO_MAX - fim.length;
  return `${resumo.length <= cabe ? resumo : `${resumo.slice(0, cabe - 1).trimEnd()}…`}${fim}`;
}
/** O que a IA faz com a resposta de `propor_acao`. */
export const sigaDaCozinha = (acao: AcaoDaCozinha): string =>
  `Mostre o "oQueVouFazer" como veio e diga que os botões chegam logo abaixo. Nada muda antes do toque: não diga que já ${
    { anotar_medida: 'anotou', comida_da_medida: 'anotou', mudar_prazo_da_etiqueta: 'mudou', pedir_conferencia_do_lote: 'pediu', tirar_de_venda: 'tirou', mandar_curso: 'mandou' }[acao]
  }.${acao === 'comida_da_medida' || acao === 'anotar_medida' ? ' Sobre a comida que estava dentro, quem decide é a pessoa.' : ''}`;
export const comecouACozinha = (acao: AcaoDaCozinha): string =>
  ({
    anotar_medida: 'Anotando agora…', comida_da_medida: 'Anotando agora…', mudar_prazo_da_etiqueta: 'Mudando agora…',
    pedir_conferencia_do_lote: 'Pedindo agora…', tirar_de_venda: 'Tirando de venda agora…', mandar_curso: 'Mandando agora…',
  })[acao];

/** Os títulos dos dois botões, até 20 letras. */
export function titulosDosBotoes(acao: AcaoDaCozinha, parametros: any): { autorizar: string; naoAgora: string } {
  const cabe = (t: string, curto: string): string => (t.length <= 20 ? t : curto);
  switch (acao) {
    case 'anotar_medida':
    case 'comida_da_medida':
      return { autorizar: 'É isso', naoAgora: 'Corrigir' };
    case 'mudar_prazo_da_etiqueta': {
      const para = [...new Set((Array.isArray(parametros?.itens) ? parametros.itens : []).map((i: any) => Number(i?.para)))] as number[];
      return { autorizar: para.length === 1 ? cabe(`Mudar para ${emDias(para[0])}`, 'Mudar o prazo') : 'Mudar os prazos', naoAgora: 'Agora não' };
    }
    case 'pedir_conferencia_do_lote': {
      const quem = String(parametros?.pessoa ?? '').split(' ')[0];
      return { autorizar: quem ? cabe(`Pedir para ${quem}`, 'Pedir a conferência') : 'Pedir a conferência', naoAgora: 'Agora não' };
    }
    case 'tirar_de_venda':
      return { autorizar: 'Tirar de venda', naoAgora: 'Agora não' };
    default:
      return { autorizar: 'Pode mandar', naoAgora: 'Ainda não' };
  }
}

/** O que o cartão de Mister › Para você mostra: só o que ficou gravado na proposta, nunca relido. Os botões são os da mensagem. */
export function apresentacaoDaCozinha(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDaCozinha(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  const semDestino = p.procedimento === 'comida_da_medida' && !d.destino;
  return {
    titulo: semDestino && !d.nota ? `${maiuscula(oEquipamento(d.equipamento))} saiu da faixa.` : `${String(d.titulo).replace(/^(?:Li|Vou anotar)\b/, 'Anotar')}?`,
    itens: d.linhas.map(String),
    detalhe: semDestino ? E_A_COMIDA : null,
  };
}

/** O "não" de quem recebeu a pergunta. */
export const recusadaNaCozinha = (acao: AcaoDaCozinha): string =>
  ({
    anotar_medida: 'Certo, não anotei. Me diga quanto o visor marca agora, ou mande a foto dele.',
    comida_da_medida: 'Certo, não anotei. Me conte como foi.',
    mudar_prazo_da_etiqueta: `Certo, o prazo ficou como estava. Ele também muda em ${ONDE_FICAM_OS_PRAZOS}.`,
    pedir_conferencia_do_lote: `Certo, não pedi a ninguém. O lote continua esperando a conferência, em ${ONDE_FICAM_OS_RECOLHIDOS}.`,
    tirar_de_venda: 'Certo, não tirei. O prato continua como estava.',
    mandar_curso: 'Certo, não mandei a ninguém.',
  })[acao];

/** O registro do Regem não repete o que a pessoa contou: isso fica com a medida, na tela. */
export const NA_AUDITORIA_DA_COZINHA = `O que foi feito fica em ${ONDE_FICAM_AS_MEDIDAS}.`;

// ─── O que foi feito ─────────────────────────────────────────────────────────

export interface MedidaFeita {
  equipamento: string;
  valor: number;
  hora: string;
  /** Só quando saiu da faixa: o que a gaveta da tela diz agora. */
  fora: { detalhe: string; conferir: readonly string[]; regra: string | null } | null;
}
export function fraseDaMedida(m: MedidaFeita): string {
  const dita = `${grau(m.valor)} ${noEquipamento(m.equipamento)}, às ${m.hora}`;
  if (!m.fora) return `Anotado: ${dita}. Está na faixa.`;
  return [`Anotado: ${dita}, fora da faixa. ${comPonto(m.fora.detalhe)}`, `Confira: ${m.fora.conferir.map((c) => minuscula(c)).join(' ')}`, m.fora.regra].filter(Boolean).join('\n');
}
/** Depois da medida fora da faixa, com os três botões do destino. */
export const comOsBotoesDaComida = (frase: string): string => `${frase}\n\n${E_A_COMIDA}`;

export const fraseDaComida = (equipamento: string, nota: string | null, destino: DestinoDaComida | null): string =>
  `Anotado, ${doEquipamento(equipamento)}${nota ? `: "${nota}"` : ''}.${destino ? ` A comida que estava dentro: ${minuscula(DESTINOS_DA_COMIDA[destino])}.` : ''}`;

export const PRAZO_MUDADO = 'Mudado. As que já estão coladas não mudam sozinhas: confira o que está na geladeira. Etiqueta vencida não se refaz.';
export const conferenciaPedida = (pessoa: string): string => `Pedi para ${pessoa}. ${ATE_CONFERIR} Imprima a etiqueta em ${ONDE_FICAM_OS_RECOLHIDOS}.`;

/** A frase da tela já conta os canais que faltam e os pedidos: aqui entram o nome, o que fazer em cada canal e como volta. */
export function fraseDaRetirada(prato: string, r: { frase: string; canais: PratoParaTirar['canais']; pedidos: number }): string {
  return [
    `"${deFora(prato, 80)}": ${minuscula(comPonto(r.frase))}`, ...canaisNaMensagem(r.canais, true),
    ...(r.pedidos ? ['Nenhum pedido foi cancelado: quem decide sobre cada um é você.'] : []),
    `Para voltar a vender, só na tela, com o PIN: ${ONDE_VOLTA_A_VENDER}.`,
  ].join('\n');
}

/** "Não deu: …": o motivo exato (V131), começando em minúscula e sem o ponto final. */
export function motivoDaRecusaDaCozinha(r: { message?: unknown; code?: unknown }): string {
  if (r.code === 'MUDOU') return 'isso mudou depois da mensagem. Nada foi gravado: me peça de novo, e eu mostro como está agora';
  const frase = deFora(String(r.message ?? ''), 260).replace(/[.\s]+$/, '');
  return /^\p{Lu}{2}/u.test(frase) ? frase : minuscula(frase);
}
