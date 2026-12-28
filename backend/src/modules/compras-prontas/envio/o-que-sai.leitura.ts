import type { AuthUser } from '../../../auth/auth-user';
import { lerAjuste } from '../compras-ajustes.service';
import { agoraNaLoja, conflito, type Executor, type Loja } from '../compras-prontas.comum';
import { lerCanais, lerVias, type Canais } from './canais';
import { contatoMudou, noTeto, porOndeVai, quemManda, type Canal, type Decisao, type NoTeto } from './envio';
import { lerMandadoNoDia, lerQuemRecebe, type QuemRecebe } from './envio.banco';
import { oQueImpede } from './envio.textos';
import type { Mensagem } from './mensagens';
import { modeloDaMensagem } from './modelo-do-pedido';

// O QUE VAI SAIR, com o que o banco tem agora: cada mensagem, quem a recebe e por onde, o teto do dia e quem pode mandar. A tela (antes de
// mandar), a porta (antes do PIN) e a reserva (com a loja travada) passam todas por aqui: as três nunca dizem coisas diferentes (V74).

export type Sai = {
  mensagem: Mensagem;
  recebe: QuemRecebe;
  /** Por onde ela vai, pelo ajuste. Nulo: por nenhum canal, e `impede` diz o que falta em cada um. */
  via: { canal: Canal; para: string } | null;
  impede: string[];
  /** O número da conversa aberta no WhatsApp oficial. */
  naConversa: string | null;
  /** O fornecedor nunca entregou nada a esta empresa. */
  novo: boolean;
  /** O contato não é o do último envio a ele. */
  mudou: boolean;
};

export type OQueSai = {
  saem: Sai[];
  canais: Canais;
  /** Nulos: nenhuma destas mensagens compra nada. */
  teto: { no: NoTeto; centavos: number } | null;
  valorCentavos: number | null;
  semPreco: string[];
  decisao: Decisao;
};

export async function lerOQueSai(ex: Executor, u: AuthUser, loja: Loja, mensagens: readonly Mensagem[], agora: Date): Promise<OQueSai> {
  const ajuste = await lerAjuste(ex, u.tenantId);
  const cobranca = mensagens.some((m) => m.tipo === 'cobranca');
  const canais = await lerCanais(ex, u, modeloDaMensagem(cobranca ? 'cobranca' : 'pedido'));
  const recebem = await lerQuemRecebe(ex, u.tenantId, mensagens.map((m) => m.fornecedor.id));
  const saem: Sai[] = [];
  for (const mensagem of mensagens) {
    const recebe = recebem.get(mensagem.fornecedor.id);
    if (!recebe) throw conflito(`${mensagem.fornecedor.nome} não está mais no cadastro de fornecedores.`, 'FORNECEDOR_FORA');
    const vias = await lerVias(ex, u.tenantId, canais, recebe);
    const { via, impede } = porOndeVai(ajuste.mandarPor, vias.email, vias.whatsapp);
    saem.push({
      mensagem, recebe, via, impede: impede.map((i) => oQueImpede(i, cobranca)), naConversa: vias.naConversa,
      novo: recebe.vendeu === 0, mudou: !!via && contatoMudou(via.canal, via.para, recebe.antes),
    });
  }

  const compram = mensagens.filter((m) => m.valorCentavos !== null);
  const valorCentavos = compram.length ? compram.reduce((n, m) => n + (m.valorCentavos ?? 0), 0) : null;
  const semPreco = compram.flatMap((m) => m.semPreco);
  const teto =
    valorCentavos === null
      ? null
      : {
          no: noTeto(ajuste.tetoDiaCentavos, await lerMandadoNoDia(ex, u.tenantId, loja.id, agoraNaLoja(loja.fuso, agora).dia), valorCentavos, semPreco.length),
          centavos: ajuste.tetoDiaCentavos,
        };
  const decisao = quemManda({
    categoria: u.categoria, gerenteManda: ajuste.gerenteManda, teto: teto?.no ?? null, mudou: saem.some((s) => s.mudou), cobranca,
    // Quem se cobra já entregou, mesmo num pedido de vários fornecedores, que o histórico não soma.
    novo: !cobranca && saem.some((s) => s.novo),
  });
  return { saem, canais, teto, valorCentavos, semPreco, decisao };
}
