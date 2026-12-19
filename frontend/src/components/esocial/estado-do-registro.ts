import type { EnvioDoEsocial, EsocialDaAdmissaoResposta, EventoDoEsocial } from '@/lib/api-esocial';

// O ESTADO DO "REGISTRO NO eSOCIAL" na gaveta da admissão (protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "eSocial", parte 3): Com a contabilidade, Faltam dados, Pronto para enviar, Enviando, Aceito, Recusado e A confirmar. Sai só
// do que o servidor mandou (os envios da produção, do mais novo ao mais velho, e o que falta de cada registro) — a tela nunca
// decide se pode enviar: o servidor confere tudo de novo e recusa com o motivo.

/** A forma do número do recibo (`TS_nrRecibo` do XSD do eSocial S-1.3) — a mesma do servidor (`esocial-soap.ts`). */
export const FORMA_DO_RECIBO = /^1\.\d\.\d{19}$/;

export const NOME_DO_EVENTO: Record<EventoDoEsocial, string> = {
  'S-2200': 'a admissão (S-2200)',
  'S-2190': 'o registro preliminar (S-2190)',
};

export type EstadoDoRegistro =
  | { tipo: 'aceito'; envio: EnvioDoEsocial }
  | { tipo: 'enviando'; envio: EnvioDoEsocial }
  | { tipo: 'a_confirmar'; envio: EnvioDoEsocial }
  /** `evento` = o que "Enviar de novo" manda (nulo: o envio está desligado ou faltam dados). */
  | { tipo: 'recusado'; envio: EnvioDoEsocial; evento: EventoDoEsocial | null }
  | { tipo: 'encerrada' }
  | { tipo: 'contabilidade' }
  /** `evento` = o registro preliminar que já pode ir enquanto a admissão espera os dados (ou nulo). */
  | { tipo: 'faltam'; evento: EventoDoEsocial | null }
  | { tipo: 'pronto'; evento: EventoDoEsocial };

export const ROTULO_DO_ESTADO: Record<EstadoDoRegistro['tipo'], string> = {
  aceito: 'Aceito',
  enviando: 'Enviando',
  a_confirmar: 'A confirmar',
  recusado: 'Recusado',
  encerrada: 'Admissão encerrada',
  contabilidade: 'Com a contabilidade',
  faltam: 'Faltam dados',
  pronto: 'Pronto para enviar',
};

export const TOM_DO_ESTADO: Record<EstadoDoRegistro['tipo'], 'ok' | 'aviso' | 'critico' | 'info' | 'neutro'> = {
  aceito: 'ok',
  enviando: 'info',
  a_confirmar: 'aviso',
  recusado: 'critico',
  encerrada: 'neutro',
  contabilidade: 'neutro',
  faltam: 'aviso',
  pronto: 'info',
};

/** O envio aceito de um registro (o do Regem ou o recibo lançado à mão). */
export const aceitoDe = (envios: EnvioDoEsocial[], evento: EventoDoEsocial) =>
  envios.find((e) => e.evento === evento && e.situacao === 'aceito') ?? null;

/** O envio do Regem que ainda espera a resposta (no máximo um por vez: o servidor reserva a vez). */
export const emAndamento = (envios: EnvioDoEsocial[]) => envios.find((e) => e.situacao === 'enviando' || e.situacao === 'a_confirmar') ?? null;

/** O registro que vai agora: a admissão quando não falta nada; senão o registro preliminar, se ele já pode ir. */
export function eventoDaVez(d: EsocialDaAdmissaoResposta): EventoDoEsocial | null {
  if (aceitoDe(d.envios, 'S-2200')) return null;
  if (!d.oQueFaltaPorEvento['S-2200'].length) return 'S-2200';
  if (!aceitoDe(d.envios, 'S-2190') && !d.oQueFaltaPorEvento['S-2190'].length) return 'S-2190';
  return null;
}

export function estadoDoRegistro(d: EsocialDaAdmissaoResposta): EstadoDoRegistro {
  const aceito = aceitoDe(d.envios, 'S-2200');
  if (aceito) return { tipo: 'aceito', envio: aceito };
  const andando = emAndamento(d.envios);
  if (andando) {
    // Sem consulta ainda (o eSocial pede uns minutos para processar o lote): "Enviando"; depois, "A confirmar".
    const esperando = andando.situacao === 'enviando' || (andando.temProtocolo && andando.consultas === 0);
    return { tipo: esperando ? 'enviando' : 'a_confirmar', envio: andando };
  }
  if (d.situacaoDaAdmissao === 'encerrada') return { tipo: 'encerrada' };
  const vez = eventoDaVez(d);
  const ultimo = d.envios[0];
  if (ultimo?.situacao === 'recusado' && ultimo.origem === 'regem') return { tipo: 'recusado', envio: ultimo, evento: d.envioLigado ? vez : null };
  if (!d.envioLigado) return { tipo: 'contabilidade' };
  if (vez === 'S-2200') return { tipo: 'pronto', evento: 'S-2200' };
  return { tipo: 'faltam', evento: vez };
}

/** As chaves dos aceitos (para avisar a gaveta da admissão quando um recibo chega pela consulta). */
export const chaveDosAceitos = (d: EsocialDaAdmissaoResposta) =>
  d.envios
    .filter((e) => e.situacao === 'aceito')
    .map((e) => e.id)
    .sort()
    .join(',');
