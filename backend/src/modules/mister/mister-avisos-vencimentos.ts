import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { dataNaTela, diaSeguro, ehDaLei, ehReservada } from '../vencimentos/vencimentos.regras';
import type { Situacao } from './mister-avisos.regras';

// O AVISO DO ÚLTIMO DIA SEGURO (Vencimentos, fase V1; protótipo `mockups/regem-vencimentos.html`, VD-4 e VD-2). As regras
// puras; quem lê o banco é a volta dos avisos (`mister-avisos.service.ts`, a fonte 18).
//  • Dois tipos: `vencimento_da_lei` — licença, taxa e segurança contra incêndio — é OBRIGATÓRIO (`mister-travas.ts`: não
//    se desliga nem se cala); `vencimento_dia_seguro` é o dos outros papéis, que a pessoa pode calar.
//  • Abre no último dia seguro (o vencimento menos a folga), a partir das 9h da loja — o mesmo "dia do aviso" do boleto —, e
//    lembra uma vez quando a data do papel passa. Fecha calado quando o papel é renovado ("Já renovei"), apagado ou muda
//    de data para longe: não há "resolvido" a dizer (a baixa já foi feita por alguém na tela).
//  • Contrato, seguro, auto de infração, papel de sócio e o papel que o presidente marcou "Só presidente e C&O" vão SÓ ao
//    presidente (VD-2): `soPresidente` nos dados, conferido na entrega e no "Para você".
//  • O papel de saúde (VD-9) vai sem o nome de quem é e sem dizer o exame: só "Papel de saúde".

export const TIPOS_DE_VENCIMENTO = ['vencimento_da_lei', 'vencimento_dia_seguro'] as const;
export type TipoDeVencimento = (typeof TIPOS_DE_VENCIMENTO)[number];
export const ehAvisoDeVencimento = (t: unknown): boolean => (TIPOS_DE_VENCIMENTO as readonly string[]).includes(String(t));

/** A hora da loja em que o dia do aviso vira (a mesma do boleto): ninguém recebe aviso de prazo de madrugada. */
export const HORA_DO_AVISO_DO_VENCIMENTO = 9;

/** O "hoje" do aviso na loja: o dia dela, ou o anterior antes das 9h. */
export function diaDoAvisoDaLoja(agora: Date, fuso: string | null | undefined): string {
  const f = fusoValido(fuso);
  const hoje = dataNoFusoDaLoja(agora, f);
  const hora = Number(agora.toLocaleTimeString('en-GB', { timeZone: f, hour12: false }).slice(0, 2)) % 24;
  return hora < HORA_DO_AVISO_DO_VENCIMENTO ? somarDias(hoje, -1) : hoje;
}

export interface PapelPertoDoPrazo {
  tenantId: string;
  unidadeId: string;
  papelId: string;
  nome: string;
  categoria: string;
  quemAbre: string;
  venceEm: string;
  folgaDias: number;
  loja: string;
  /** O fuso da loja (`unidade.timezone`). */
  fuso: string | null;
}

/** O aviso deste papel neste instante — ou nada, quando o último dia seguro ainda não chegou. */
export function situacaoDoVencimento(p: PapelPertoDoPrazo, agora: Date): Situacao | null {
  const dia = diaDoAvisoDaLoja(agora, p.fuso);
  const seguro = diaSeguro(p.venceEm, p.folgaDias);
  if (!seguro || seguro > dia) return null;
  const venceu = p.venceEm < dia;
  const nome = p.categoria === 'saude' ? 'Papel de saúde' : p.nome;
  const titulo = venceu
    ? `${nome} · ${p.loja}: venceu em ${dataNaTela(p.venceEm)}`
    : seguro === dia
      ? `${nome} · ${p.loja}: hoje é o último dia seguro`
      : `${nome} · ${p.loja}: passou do último dia seguro (${dataNaTela(seguro)})`;
  const detalhe = venceu
    ? 'A data do papel passou. Resolva e dê baixa com o comprovante em Vencimentos (o item do menu depois de "Checklist & registros").'
    : `Vence em ${dataNaTela(p.venceEm)}. A partir de amanhã, o prazo normal de renovação pode não caber. Em Vencimentos, use "Estou resolvendo" ou dê baixa com o comprovante em "Já renovei".`;
  return {
    tenantId: p.tenantId,
    unidadeId: p.unidadeId,
    tipo: ehDaLei(p.categoria) ? 'vencimento_da_lei' : 'vencimento_dia_seguro',
    // A chave leva a data: o papel que mudou de data (renovado ou corrigido) é outro episódio.
    chave: `papel:${p.papelId}:${p.venceEm}`,
    titulo,
    detalhe,
    dados: {
      marco: venceu ? 'vencido' : 'dia_seguro',
      papelId: p.papelId,
      venceEm: p.venceEm,
      diaSeguro: seguro,
      soPresidente: ehReservada(p.categoria) || p.quemAbre === 'presidente',
    },
  };
}

/**
 * VD-2 na entrega: o aviso deste papel pode ir a esta pessoa? O presidente recebe sempre; os outros, só o papel que não é
 * reservado. A mesma régua na entrega pelo WhatsApp (`entregar`) e no "Para você" (`ehMeu`).
 */
export function vencimentoPodeIrA(a: { tipo: string; dados?: unknown }, nivel: string | null | undefined): boolean {
  if (!ehAvisoDeVencimento(a.tipo) || nivel === 'presidente') return true;
  return (a.dados as any)?.soPresidente !== true;
}
