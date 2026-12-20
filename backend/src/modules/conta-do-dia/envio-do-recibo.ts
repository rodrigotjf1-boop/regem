import type { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { decifrarBytes } from '../../common/cifra-segredo';
import { canalDoTrabalhador, type CanalDaLoja } from '../convocacao/canal-do-trabalhador';
import { MODELO_DO_AVISO_DA_CONVOCACAO } from '../convocacao/convocacao.service';
import { mandarAoTrabalhador, type EnvioAoTrabalhador } from '../convocacao/envio-ao-trabalhador';
import { linkDoTrabalhador, lojaParaOTrabalhador } from '../convocacao/link-do-trabalhador';
import { variavel } from '../convocacao/textos';
import type { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { gravarEvento, iso, linhas, type ContaLida } from './conta-lida';
import {
  BOTAO_DO_RECIBO,
  eventoReciboMandado,
  eventoReciboNaoSaiu,
  eventoRespostaMandada,
  eventoRespostaNaoSaiu,
  mensagemDaResposta,
  mensagemDoRecibo,
  motivoDaResposta,
  motivoDoRecibo,
  variaveisDoRecibo,
  type TextoDoRecibo,
} from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECIBO E A RESPOSTA À DÚVIDA PELO WHATSAPP (frente 3 da contratação, fase 8; seção 4). O mesmo caminho da convocação
// (`mandarAoTrabalhador`, V74): nas 24 h, o PDF com o botão "Confirmar o recibo"; fora delas, o modelo `recibo_do_dia` aprovado
// pela Meta; a conexão por QR Code, a loja sem WhatsApp, a equipe na conversa e o modelo ainda em análise, o `wa.me` pronto com
// o motivo. Chamado SEMPRE depois do commit (V167) e nunca lança (V3): o resultado vira a linha do lançamento e o histórico.

/** O modelo da Meta do recibo (`CATALOGO_UTILIDADE`). */
export const MODELO_DO_RECIBO = 'recibo_do_dia';
const RESPOSTA_NO_MODELO = 900;
const curto = (e: any) => String(e?.code ?? e?.message ?? e).slice(0, 200);

interface Deps {
  db: any;
  cloud?: WhatsappCloudService | null;
  log: Pick<Logger, 'warn'>;
}

export interface ReciboMandado {
  envio: string;
  motivo: string | null;
  waMe: string | null;
  enviadoEm: string | null;
}

async function lerCanal(d: Deps, tenantId: string, modelo: string): Promise<CanalDaLoja> {
  return canalDoTrabalhador(d.db, tenantId, modelo).catch((e: any): CanalDaLoja => {
    d.log.warn(`o canal do WhatsApp não foi lido (a mensagem vai pelo wa.me): ${curto(e)}`);
    return { tipo: 'sem_whatsapp', modelo: null };
  });
}

/** A loja na API oficial sem o modelo: pede à Meta (na próxima, ele já pode estar aprovado). Não lança. */
async function pedirModelo(d: Deps, tenantId: string, canal: CanalDaLoja, modelo: string): Promise<void> {
  if (canal.tipo !== 'cloud' || !d.cloud || (canal.modelo && canal.modelo !== 'rascunho')) return;
  try {
    await d.cloud.garantirModeloUtilidade(tenantId, modelo);
  } catch (e: any) {
    d.log.warn(`o modelo "${modelo}" não foi pedido à Meta: ${curto(e)}`);
  }
}

/** A mensagem do recibo: o texto nas 24 h (com o PDF e o botão), o modelo fora delas e o que vai no `wa.me`. */
export function mensagemComRecibo(p: { telefone: string; codigo: string; texto: TextoDoRecibo; pdf: Buffer; arquivo: string }) {
  const link = linkDoTrabalhador(p.codigo);
  const texto = mensagemDoRecibo(p.texto);
  return {
    telefone: p.telefone,
    texto,
    documento: { pdf: p.pdf, arquivo: p.arquivo, rotulo: BOTAO_DO_RECIBO, url: link },
    modelo: { nome: MODELO_DO_RECIBO, variaveis: variaveisDoRecibo(p.texto), payloads: [] as string[], urlSufixo: p.codigo },
    partes: [{ texto }, { texto: 'As parcelas, o PDF e o "Confirmo que recebi":', link: { url: link, rotulo: BOTAO_DO_RECIBO } }],
  };
}

/**
 * Manda o recibo guardado do lançamento (o MESMO PDF, nunca gerado de novo) e grava o resultado só onde a vez ainda está
 * reservada. `codigo`: o código novo da página da pessoa, criado na transação de quem chama.
 */
export async function mandarRecibo(d: Deps, c: ContaLida, lancamentoId: string, codigo: string): Promise<ReciboMandado> {
  let envio: EnvioAoTrabalhador = { resultado: 'falhou', porque: null, wamid: null, waMe: null };
  try {
    const [l] = linhas(
      await d.db.execute(sql`
        select l.valor_centavos, ${iso('l.pago_em')} as pago_em, ${iso('l.lancado_em')} as lancado_em, l.recibo_arquivo, l.recibo_cifrado
          from conta_do_dia_lancamento l
         where l.id = ${lancamentoId}::uuid and l.tenant_id = ${c.tenantId}::uuid`),
    );
    const loja = await lojaParaOTrabalhador(d.db, c.tenantId, c.unidadeId).catch(() => '');
    const texto: TextoDoRecibo = {
      loja,
      tipo: c.tipo,
      data: c.data,
      liquidoCentavos: Number(l.valor_centavos),
      pagoEm: new Date(String(l.pago_em)),
      lancadoEm: new Date(String(l.lancado_em)),
      fuso: c.fuso,
    };
    const canal = await lerCanal(d, c.tenantId, MODELO_DO_RECIBO);
    const m = mensagemComRecibo({ telefone: c.telefone, codigo, texto, pdf: decifrarBytes(String(l.recibo_cifrado)), arquivo: String(l.recibo_arquivo) });
    envio = await mandarAoTrabalhador(d.db, d.cloud, c.tenantId, canal, m, d.log);
    await pedirModelo(d, c.tenantId, canal, MODELO_DO_RECIBO);
  } catch (e: any) {
    d.log.warn(`o recibo da conta do dia não foi mandado: ${curto(e)}`);
  }
  const saiu = envio.resultado === 'enviado';
  let enviadoEm: string | null = null;
  try {
    const [g] = linhas(
      await d.db.execute(sql`
        update conta_do_dia_lancamento l
           set recibo_envio = ${envio.resultado}, recibo_wamid = coalesce(${envio.wamid}, l.recibo_wamid),
               recibo_enviado_em = case when ${saiu}::boolean then clock_timestamp() else l.recibo_enviado_em end
         where l.id = ${lancamentoId}::uuid and l.tenant_id = ${c.tenantId}::uuid and l.recibo_envio = 'reservado'
        returning ${iso('l.recibo_enviado_em')} as enviado_em`),
    );
    enviadoEm = saiu && g?.enviado_em ? String(g.enviado_em) : null;
    await gravarEvento(d.db, {
      tenantId: c.tenantId,
      contaId: c.id!,
      tipo: saiu ? 'recibo_mandado' : 'recibo_nao_saiu',
      detalhe: saiu ? eventoReciboMandado(c.nome, c.sexo) : eventoReciboNaoSaiu(envio.resultado, c.nome, envio.porque),
    });
  } catch (e: any) {
    d.log.warn(`o resultado do envio do recibo não foi gravado: ${curto(e)}`);
  }
  return { envio: envio.resultado, motivo: motivoDoRecibo(envio.resultado, c.nome, envio.porque), waMe: envio.waMe, enviadoEm };
}

/**
 * Manda a resposta à dúvida: nas 24 h, como texto; fora delas, o modelo `convocacao_aviso` (a Meta recusa quebra de linha e
 * texto longo dentro de variável). O resultado entra no histórico.
 */
export async function mandarResposta(d: Deps, c: ContaLida, codigo: string, resposta: string): Promise<{ envio: string; motivo: string | null; waMe: string | null }> {
  let envio: EnvioAoTrabalhador = { resultado: 'falhou', porque: null, wamid: null, waMe: null };
  const texto = mensagemDaResposta(c.data, resposta);
  try {
    const loja = await lojaParaOTrabalhador(d.db, c.tenantId, c.unidadeId).catch(() => '');
    const canal = await lerCanal(d, c.tenantId, MODELO_DO_AVISO_DA_CONVOCACAO);
    const link = linkDoTrabalhador(codigo);
    envio = await mandarAoTrabalhador(
      d.db,
      d.cloud,
      c.tenantId,
      canal,
      {
        telefone: c.telefone,
        texto,
        modelo: {
          nome: MODELO_DO_AVISO_DA_CONVOCACAO,
          variaveis: [variavel(loja), variavel(texto, RESPOSTA_NO_MODELO)],
          payloads: [],
          urlSufixo: codigo,
        },
        partes: [{ texto }, { texto: 'Sua conta:', link: { url: link, rotulo: 'Ver meus turnos' } }],
      },
      d.log,
    );
    await pedirModelo(d, c.tenantId, canal, MODELO_DO_AVISO_DA_CONVOCACAO);
  } catch (e: any) {
    d.log.warn(`a resposta à dúvida não foi mandada: ${curto(e)}`);
  }
  const saiu = envio.resultado === 'enviado';
  try {
    await gravarEvento(d.db, {
      tenantId: c.tenantId,
      contaId: c.id!,
      tipo: 'duvida_respondida',
      detalhe: saiu ? eventoRespostaMandada(c.nome, c.sexo) : eventoRespostaNaoSaiu(envio.resultado, c.nome, envio.porque),
    });
  } catch (e: any) {
    d.log.warn(`o resultado da resposta à dúvida não entrou no histórico: ${curto(e)}`);
  }
  return { envio: envio.resultado, motivo: motivoDaResposta(envio.resultado, c.nome, envio.porque), waMe: envio.waMe };
}
