import type { Logger } from '@nestjs/common';
import { telefoneCadastro } from '../../common/telefone-chave';
import { linkWaMe, type ParteDaMensagem } from '../admissao/comum/mensagem-ao-trabalhador';
import type { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { conversaNaJanela, equipeNaConversa, type CanalDaLoja } from './canal-do-trabalhador';
import type { PorQueSemModelo } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENVIO DE UMA MENSAGEM AO TRABALHADOR (frente 3 da contratação, fase 7: a convocação, o fim do prazo e o desmarcar). O
// mesmo caminho do aviso do turno oferecido (`oferta.service.ts`, `mandarAviso`), numa função para os três (V74): sem telefone;
// a loja sem a API oficial (o QR Code nunca manda mensagem fria — o `wa.me`); a equipe na conversa; dentro da janela de 24 h,
// a mensagem com os botões (ou o texto); fora dela, o modelo aprovado pela Meta; o modelo ainda sem a aprovação, fora da janela
// (`fora_da_janela`, a seção 2.5). Chamado SEMPRE depois do commit (V167) e nunca lança (V3): a falha vira `falhou`, e a
// resposta da rota leva o `wa.me` pronto, por pessoa, com o motivo.

export type ResultadoDoEnvioAoTrabalhador =
  | 'enviado'
  | 'fora_da_janela'
  | 'equipe_na_conversa'
  | 'sem_telefone'
  | 'sem_modelo'
  | 'falhou';

export interface MensagemAoTrabalhador {
  /** O telefone do cadastro (cru: o envio tira a máscara). */
  telefone: string;
  /** Dentro da janela de 24 h: o texto (com os botões, se houver). */
  texto: string;
  /** Os botões da mensagem dentro da janela (o "Aceito" / "Não aceito"); sem eles, sai o texto. */
  opcoes?: Array<{ id: string; titulo: string }>;
  /** Dentro da janela: um PDF com o botão de link (o recibo da conta do dia, fase 8); o `texto` vai junto, sem o endereço. */
  documento?: { pdf: Buffer; arquivo: string; rotulo: string; url: string };
  /** Fora da janela: o modelo da Meta, as variáveis, os payloads das respostas rápidas e o final do link. */
  modelo: { nome: string; variaveis: string[]; payloads: string[]; urlSufixo: string };
  /** O que vai no `wa.me` quando a mensagem não sai pelo WhatsApp da loja. */
  partes: ParteDaMensagem[];
}

export interface EnvioAoTrabalhador {
  resultado: ResultadoDoEnvioAoTrabalhador;
  /** Por que o modelo não serviu (a frase do motivo): a conexão por QR Code, sem WhatsApp, o modelo sem a aprovação. */
  porque: PorQueSemModelo | null;
  wamid: string | null;
  /** O `wa.me` com o texto pronto, quando não saiu pelo WhatsApp da loja e há telefone. */
  waMe: string | null;
}

export async function mandarAoTrabalhador(
  db: any,
  cloud: WhatsappCloudService | null | undefined,
  tenantId: string,
  canal: CanalDaLoja,
  m: MensagemAoTrabalhador,
  log: Pick<Logger, 'warn'>,
): Promise<EnvioAoTrabalhador> {
  const tel = telefoneCadastro(m.telefone);
  const waMe = linkWaMe(tel, m.partes);
  let resultado: ResultadoDoEnvioAoTrabalhador;
  let porque: PorQueSemModelo | null = null;
  let wamid: string | null = null;
  try {
    if (tel.length < 10) resultado = 'sem_telefone';
    else if (canal.tipo !== 'cloud' || !cloud) {
      resultado = 'sem_modelo';
      porque = canal.tipo === 'qr' ? 'qr' : 'sem_whatsapp';
    } else if (await equipeNaConversa(db, tenantId, tel)) resultado = 'equipe_na_conversa';
    else {
      const para = await conversaNaJanela(db, tenantId, tel);
      if (para) {
        const r: any = m.documento
          ? await cloud.enviarDocumentoComLink(tenantId, para, { ...m.documento, texto: m.texto })
          : m.opcoes?.length
            ? // interna: o trabalhador não é cliente, a mensagem não entra na caixa de conversas
              await cloud.enviarOpcoes(tenantId, para, m.texto, m.opcoes, 'Ver opções', true)
            : await cloud.enviarInterno(tenantId, para, { texto: m.texto });
        wamid = r?.id ?? null;
        resultado = 'enviado';
      } else if (canal.modelo === 'aprovado') {
        const r: any = await cloud.enviarInterno(tenantId, `55${tel}`, {
          modelo: m.modelo.nome,
          variaveis: m.modelo.variaveis,
          botoes: { payloads: m.modelo.payloads, urlSufixo: m.modelo.urlSufixo },
        });
        wamid = r?.id ?? null;
        resultado = 'enviado';
      } else {
        resultado = 'fora_da_janela';
        porque = 'modelo_pendente';
      }
    }
  } catch (e: any) {
    log.warn(`a mensagem ao trabalhador não saiu (vai pelo wa.me): ${String(e?.message ?? e).slice(0, 200)}`);
    resultado = 'falhou';
  }
  return { resultado, porque, wamid, waMe: resultado === 'enviado' ? null : waMe };
}
