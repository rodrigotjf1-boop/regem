import { createHash } from 'node:crypto';
import { NOME_DO_NIVEL, ehNivel } from '../../common/triagem';
import { ROTULO_DO_CANAL, ROTULO_DO_TIPO, linkDoCaso, resumoDoModelo, seNinguemResponder, textoDoAviso } from '../atendimento/gestor-whatsapp';
import { depoisDeConfirmar, motivosDe, passoAtual, resumoDaEscolha, valorDoAceite, type PassoDaDecisao, type Rascunho } from '../atendimento/gestor-whatsapp-decisao';
import type { CasoParaAVoz } from '../atendimento/gestor-whatsapp.service';
import {
  LETRAS_DO_BOTAO, chaveDoCaso, comoNoMister, desdeQuando, fimDoPrazo, idDoBotaoDoCaso, tituloDaOpcao, type EscolhaDoBotao, type PedidoDoCaso,
} from './mister-avisos-da-central';
import type { Situacao } from './mister-avisos.regras';
import type { Resposta } from './mister.regras';

// O CASO DA CENTRAL COMO O MISTER O MOSTRA E PERGUNTA (PV2c): regras puras, com as frases e os passos da própria Central (`gestor-whatsapp.ts` e
// `gestor-whatsapp-decisao.ts`). Nenhuma conta nova: a opção, o motivo, o valor e o limite são os de lá.

const comMaiuscula = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);
const paragrafos = (...t: (string | null | undefined)[]): string => t.filter(Boolean).join('\n\n');

/** O WhatsApp aceita até 10 linhas numa lista. */
export const LINHAS_DA_LISTA = 10;
/** O motivo no botão: uma marca do código dele, que na 99 é uma frase inteira. */
export const marcaDoMotivo = (valor: string): string => createHash('sha256').update(valor).digest('hex').slice(0, 12);

/** O que fica gravado no aviso e aparece no cartão e no Histórico. Nunca o nome do cliente, o que ele escreveu nem o "por quê" do nível. */
export function situacaoDoCaso(c: CasoParaAVoz, agora: Date): Situacao {
  const { caso } = c;
  const decisao = c.tipo === 'decisao';
  const passo = decisao ? passoAtual(caso, {}, c.limite) : null;
  const nivel = ehNivel(caso.nivel) ? NOME_DO_NIVEL[caso.nivel].toLowerCase() : null;
  const canal = ROTULO_DO_CANAL[String(caso.canal ?? '')];
  const oQue = decisao ? resumoDoModelo(caso, 'decisao', agora) : `ninguém pegou um caso${nivel ? ` ${nivel}` : ''}`;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: comoNoMister(c.tipo),
    chave: chaveDoCaso(caso.id),
    titulo: `${c.loja} · ${oQue}`,
    detalhe: decisao
      ? passo
        ? (passo.aviso ?? 'Toque em "Ver o caso" para ler o que o cliente escreveu.')
        : 'Este caso se responde pelo Regem, em Atendimento.'
      : `${ROTULO_DO_TIPO[caso.tipo] ?? 'Atendimento'}${canal ? ` · ${canal}` : ''}${caso.pedidoNumero ? ` · pedido ${caso.pedidoNumero}` : ''}. Esperando desde ${desdeQuando(caso.criadoEm)}.`,
    dados: {
      chamadoId: caso.id,
      casoTipo: caso.tipo,
      opcoes: passo?.opcoes ?? [],
      prazoEm: caso.prazoEm ? new Date(caso.prazoEm).toISOString() : null,
      nivel: ehNivel(caso.nivel) ? caso.nivel : null,
      semResposta: decisao ? fimDoPrazo(seNinguemResponder(caso)) : null,
    },
  } as Situacao;
}

export interface ComoFalar {
  /** Pela conexão por QR Code não há botão. */
  comBotoes: boolean;
  /** Com mais de uma loja, a mensagem diz de qual é. */
  dizerALoja: boolean;
}

/** A mensagem inteira: o texto que a Central manda pelo número da loja, com os botões do Mister. */
export function mensagemDoCaso(c: CasoParaAVoz, agora: Date, como: ComoFalar): Resposta {
  const { caso } = c;
  const loja = como.dizerALoja && c.loja ? `Loja: ${c.loja}.` : null;
  if (c.tipo === 'ninguem_pegou') {
    const texto = paragrafos(textoDoAviso(caso, c.tipo, agora, como.comBotoes), loja);
    return como.comBotoes ? { texto, link: { titulo: 'Ver o caso', url: linkDoCaso(caso.id) } } : { texto };
  }
  const passo = passoAtual(caso, {}, c.limite);
  // A Meta não junta botão de resposta e botão de endereço: com Aceitar e Recusar, o endereço do caso vai escrito no texto.
  const comEscolha = como.comBotoes && !!passo;
  return {
    texto: paragrafos(textoDoAviso(caso, c.tipo, agora, comEscolha), loja, passo?.aviso, comEscolha ? passo!.pergunta : null),
    ...(comEscolha ? { botoes: passo!.opcoes.map((o) => ({ id: idDoBotaoDoCaso(caso.id, { acao: o.valor === 'aceitar' ? 'aceitar' : 'recusar' }), titulo: tituloDaOpcao(o) })) } : {}),
  };
}

/** A escolha que o botão carrega, conferida no caso de agora. Nula: o motivo saiu da lista. */
export function escolhaTocada(c: CasoParaAVoz, e: EscolhaDoBotao): Rascunho | null {
  const r: Rascunho = { ...(e.acao ? { acao: e.acao } : {}), ...(e.reaproveitado === undefined ? {} : { reaproveitado: e.reaproveitado }) };
  if (!e.motivo) return r;
  const m = (motivosDe(c.caso, e.acao ?? 'recusar') ?? []).find((x) => marcaDoMotivo(x.valor) === e.motivo);
  return m ? { ...r, motivo: m.valor } : null;
}

/** O passo do meio: o motivo que a plataforma pede, ou o que houve com os insumos. */
export function perguntaDoPasso(c: CasoParaAVoz, r: Rascunho, passo: PassoDaDecisao): Resposta {
  const { caso } = c;
  // Sem o que houve com os insumos, que é justamente a pergunta.
  const escolhido = passo.passo === 'insumos' ? resumoDaEscolha(caso, { ...r, reaproveitado: undefined }, null).split(';')[0] : resumoDaEscolha(caso, r, valorDoAceite(caso));
  const texto = paragrafos(`${comMaiuscula(escolhido)}.`, passo.pergunta);
  if (passo.opcoes.length > LINHAS_DA_LISTA)
    return { texto: paragrafos(`${comMaiuscula(escolhido)}.`, 'São muitos motivos para mostrar aqui. Escolha o seu pelo Regem.'), link: { titulo: 'Ver o caso', url: linkDoCaso(caso.id) } };
  const botoes = passo.opcoes.map((o) => ({
    id: idDoBotaoDoCaso(caso.id, { ...(r.acao ? { acao: r.acao } : {}), ...(passo.passo === 'motivo' ? { motivo: marcaDoMotivo(o.valor) } : { reaproveitado: o.valor !== 'perda' }) }),
    titulo: o.titulo,
  }));
  const cabe = botoes.length <= 3 && botoes.every((b) => b.titulo.length <= LETRAS_DO_BOTAO);
  return { texto, botoes, ...(cabe ? {} : { lista: passo.passo === 'motivo' ? 'Ver os motivos' : 'Ver as opções' }) };
}

/** A escolha inteira, pronta para o PIN. */
export function pedidoDoCaso(c: CasoParaAVoz, r: Rascunho, quem: { colaboradorId: string; nivel: string; variasLojas: boolean }): PedidoDoCaso {
  const valor = valorDoAceite(c.caso);
  return {
    colaboradorId: quem.colaboradorId,
    nivel: quem.nivel,
    chamadoId: c.caso.id,
    acao: r.acao === 'aceitar' ? 'aceitar' : 'recusar',
    motivo: r.motivo ?? null,
    reaproveitado: r.reaproveitado ?? null,
    valorCentavos: valor,
    loja: quem.variasLojas ? c.loja : null,
    resumo: comMaiuscula(resumoDaEscolha(c.caso, r, valor)),
    detalhe: depoisDeConfirmar(c.caso, r),
  };
}

export const rascunhoDoPedido = (p: PedidoDoCaso): Rascunho => ({
  acao: p.acao,
  ...(p.motivo ? { motivo: p.motivo } : {}),
  ...(p.reaproveitado === null ? {} : { reaproveitado: p.reaproveitado }),
});
