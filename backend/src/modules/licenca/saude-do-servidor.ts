// A SAÚDE DO SERVIDOR DA LOJA COMO A LOJA VÊ — uma regra só para as duas fontes (auditoria do edge, R1 do prompt único, 04/12/2026):
//  • na nuvem (`minha-loja/servidor`): a última batida rica do servidor (`edge_status.saude`), que chegou em `fimDeCicloEm`;
//  • no servidor da loja (`edge/saude`, EDGE-R1-60): a mesma medição, guardada pelo sync-daemon no `sync_state` (CHAVE abaixo) —
//    funciona sem internet.
//
// EDGE-R1-59: a idade da cópia vinha pronta da batida (`horas`, contada pelo daemon no minuto da batida) e congelava: backup em
// 1º/12, batida 1 h depois, painel aberto em 4/12 sem batida nova = "1 h", e o resumo dizia "em dia" com a cópia de 72 h. Agora
// a idade é contada AGORA, pela DATA da última cópia confirmada; e a medição traz a data dela e diz se está desatualizada
// (decisão do dono, a recomendada: a tela mostra a última cópia confirmada com a data e, sem batida recente, o estado de atenção
// "sem notícia do servidor desde …" — nunca a idade congelada como atual).
// EDGE-R1-58: o daemon novo confere o arquivo da cópia e manda a última cópia CONFIRMADA (`copia`) e o motivo (`problema`); o
// daemon antigo manda só o resultado da execução — vale como antes, com a idade pela data.
//
// Diagnóstico de infraestrutura (falha de checksum de página, proximidade do limite de transações do Postgres) é da DISTRIBUIÇÃO:
// não sai daqui em número nem em nome — vira só `precisaManutencao`. O texto do erro do backup também não (traz caminho da máquina).
import { pcsConectadosDaSaude, redeDaSaude } from '../edge/rede-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A chave do `sync_state` onde o sync-daemon guarda a medição do painel (o daemon escreve o mesmo texto — o spec confere). */
export const CHAVE_SAUDE_DO_PAINEL = 'saude_do_painel';

/** Sem medição nova há mais que isto = desatualizada. A batida rica sai a cada ciclo (~1 min); 10 min = folga para o ciclo longo. */
export const MEDICAO_VELHA_MS = 10 * 60_000;

// EDGE-R1-86/85 (auditoria do Edge, PDF 345cb252): 'corrompida' = a cópia não casa com a soma gravada com ela; 'nao_verificada' =
// o pg_restore não conferiu a cópia na gravação (sem a ferramenta) — nenhuma das duas é cópia confirmada.
export type ProblemaDoBackup = 'falhou' | 'ausente' | 'vazio' | 'ilegivel' | 'corrompida' | 'nao_verificada' | 'nenhum';
const PROBLEMAS = new Set<ProblemaDoBackup>(['falhou', 'ausente', 'vazio', 'ilegivel', 'corrompida', 'nao_verificada', 'nenhum']);
export type IntegridadeDaCopia = 'conferida' | 'sem_soma';

export type BackupDoLojista = {
  /** A última execução terminou E a cópia dela está no disco (conferida no servidor, daemon novo). */
  ok: boolean;
  /** A data da ÚLTIMA CÓPIA CONFIRMADA (null = nenhuma conhecida). */
  em: string | null;
  /** A idade dessa cópia AGORA, em horas (pela data, nunca a da batida). */
  horas: number | null;
  mb: number | null;
  /** Por que não está ok (null = está). */
  problema: ProblemaDoBackup | null;
  /** Quando foi a última execução (sucesso ou falha). */
  tentativaEm: string | null;
  /**
   * EDGE-R1-86: como a última cópia confirmada foi conferida — pela soma de integridade ('conferida') ou só pelo tamanho
   * ('sem_soma': cópia feita antes da soma). Ausente = o servidor (daemon antigo) não diz.
   */
  integridade?: IntegridadeDaCopia;
  /** EDGE-R1-86: quando a soma dessa cópia foi conferida pela última vez — à parte da data da cópia. */
  verificadaEm?: string | null;
};

export type MedicaoDaSaude = { em: string | null; desatualizada: boolean };

// Sem medição (null/vazio) fica null — `Number(null)` é 0 e virava "0 MB livres" com o aviso de disco cheio ligado
// (EDGE-R2-14). O zero de verdade continua zero.
const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const instante = (v: any): string | null => {
  if (typeof v !== 'string' || !v) return null;
  return Number.isFinite(Date.parse(v)) ? v : null;
};

/** O backup que a loja vê, com a idade contada em `agoraMs`. */
export function backupDoLojista(b: any, agoraMs: number): BackupDoLojista | null {
  if (!b || typeof b !== 'object') return null;
  const ok = b.ok !== false && !b.erro;
  // Daemon novo: a última cópia CONFIRMADA vem à parte (pode ser null). Antigo: a da execução, quando ela deu certo.
  const copia = 'copia' in b ? (b.copia && typeof b.copia === 'object' ? b.copia : null) : ok ? { em: b.em, mb: b.mb } : null;
  const em = instante(copia?.em);
  const horas = em ? Math.max(0, Math.round((agoraMs - Date.parse(em)) / 36e5)) : null;
  const problema: ProblemaDoBackup | null = PROBLEMAS.has(b.problema) ? b.problema : ok ? null : 'falhou';
  const integridade: IntegridadeDaCopia | null = em && (copia?.integridade === 'conferida' || copia?.integridade === 'sem_soma') ? copia.integridade : null;
  return {
    ok: !problema,
    em,
    horas,
    mb: em ? num(copia?.mb) : null,
    problema,
    tentativaEm: instante(b.em),
    ...(integridade ? { integridade, verificadaEm: integridade === 'conferida' ? instante(copia?.verificadaEm) : null } : {}),
  };
}

/** A data da medição e se ela está velha em `agoraMs` (sem medição = desatualizada: "não medido" não é "em dia", V153). */
export function medicaoDaSaude(medidoEm: unknown, agoraMs: number): MedicaoDaSaude {
  const em = instante(medidoEm);
  return { em, desatualizada: !em || agoraMs - Date.parse(em) > MEDICAO_VELHA_MS };
}

/** Traduz o `saude` da medição para o que a LOJA pode ver na tela "Servidor local". */
export function saudeDoLojista(saude: any, discoLivreMb: any, opcoes: { medidoEm?: unknown; agoraMs?: number } = {}) {
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const checksum = num(saude?.bancoFalhasChecksum) ?? 0;
  const pctTransacoes = num(saude?.bancoPctTransacoes) ?? 0;
  return {
    bancoMb: num(saude?.bancoMb),
    discoLivreMb: num(discoLivreMb),
    backup: backupDoLojista(saude?.backup ?? null, agoraMs),
    precisaManutencao: checksum > 0 || pctTransacoes > 50,
    // O endereço do servidor na rede da loja e os PCs ligados a ele (conexão PC ↔ servidor): é da
    // loja — o dono precisa do IP numa emergência e do MAC para fixar o IP no roteador.
    rede: redeDaSaude(saude?.rede),
    pcsConectados: pcsConectadosDaSaude(saude?.presenca),
    medicao: medicaoDaSaude(opcoes.medidoEm !== undefined ? opcoes.medidoEm : saude?.fimDeCicloEm, agoraMs),
  };
}
