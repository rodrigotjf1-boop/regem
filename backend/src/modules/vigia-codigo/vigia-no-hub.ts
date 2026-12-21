import type { AchadoComHistoria, AchadoDoVigia, AchadoNoHub } from '../../dms/integracao-dms';

// O que o vigia de código manda à FILA DE ACHADOS do hub e o que ele lê de volta (AG4, fase 2; FA-1 a FA-8). Só contas: sem
// banco e sem rede. O que NÃO vai, nunca: a prova, o passo a passo, o relatório da volta. A falha crítica ou alta com prova
// vai só com o título e o lugar; o resto se lê aqui, no console do Regem.

export const VIGIA_NO_HUB = 'codigo';
/** Quem aparece como autor do que foi decidido na fila do hub. */
export const A_FILA_DO_HUB = 'Fila de achados do hub';
/** O hub aceita até 500 achados por chamada da história. */
export const LOTE_DA_HISTORIA = 500;

/** Um achado como está em `vigia_codigo_achado`. */
export interface AchadoGuardado {
  impressao: string;
  tipo: string;
  gravidade: string;
  titulo: string;
  arquivo: string;
  linha: number | null;
  regra: string | null;
  cenario: string | null;
  correcao: string | null;
  situacao: string;
  vezes: number;
  primeiro_em: string;
  ultimo_em: string;
  decidido_em: string | null;
  decisao_link: string | null;
  decisao_motivo: string | null;
}

const cortar = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`);

/** A regra no formato do hub (minúsculas e _): "V46" → `regra_v46`, `telemetria:ab12` → `telemetria`, sem regra → `sem_regra`. */
export function regraParaOHub(regra: string | null): string {
  const base = (regra ?? '').trim().split(':')[0];
  const limpa = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!limpa) return 'sem_regra';
  const nome = /^v\d+$/.test(limpa) || !/^[a-z]/.test(limpa) || limpa.length < 3 ? `regra_${limpa}` : limpa;
  return nome.slice(0, 60).replace(/_+$/, '');
}

/** A falha séria e provada: o que acontece e a correção ficam só no console do Regem. */
const soOTitulo = (a: Pick<AchadoGuardado, 'tipo' | 'gravidade'>) => a.tipo === 'prova' && (a.gravidade === 'critica' || a.gravidade === 'alta');

export function achadoParaOHub(a: AchadoGuardado, console: string): AchadoDoVigia {
  const suspeita = a.tipo !== 'prova';
  const lugar = `${a.arquivo}${a.linha ? `:${a.linha}` : ''}`;
  const reservado = soOTitulo(a);
  const cenario = a.cenario?.trim();
  const correcao = a.correcao?.trim();
  return {
    regra: regraParaOHub(a.regra),
    chave: a.impressao,
    assunto: 'codigo',
    gravidade: suspeita ? 'suspeita' : (a.gravidade as AchadoDoVigia['gravidade']),
    titulo: cortar(a.titulo.trim(), 200),
    consequencia: reservado
      ? 'Falha provada. O que acontece, a prova e a correção sugerida estão no console do Regem, na aba "Vigia de código".'
      : cenario
        ? cortar(cenario, 600)
        : 'O vigia não descreveu o que acontece. Veja o achado no console do Regem, na aba "Vigia de código".',
    evidencia: cortar(`${suspeita ? 'Sem prova ainda. ' : 'O vigia provou. '}Lugar: ${lugar}.${a.regra ? ` Regra: ${a.regra}.` : ''}`, 1000),
    prova_em: cortar(`Console do Regem, aba "Vigia de código": ${console}`, 300),
    ...(correcao && !reservado ? { conserto: cortar(correcao, 600) } : {}),
  };
}

function decisaoDeAqui(a: AchadoGuardado): AchadoComHistoria['decisao'] {
  const em = a.decidido_em ?? a.ultimo_em;
  const link = a.decisao_link?.trim() || null;
  if (a.situacao === 'tarefa') return { em, tarefa: link && link.length <= 200 ? link : 'Virou tarefa no console do Regem' };
  if (a.situacao === 'corrigido') return { em, desfecho: 'corrigido', motivo: link ? cortar(`Marcado como corrigido no console do Regem: ${link}`, 600) : 'Marcado como corrigido no console do Regem.' };
  if (a.situacao === 'nao_se_aplica') return { em, desfecho: 'nao_se_aplica', motivo: cortar(a.decisao_motivo?.trim() || 'Marcado como "Não se aplica" no console do Regem.', 600) };
  return undefined;
}

/** O achado com a história: quando apareceu, quantas vezes e o que já foi decidido aqui (sem o nome de quem decidiu). */
export function historiaParaOHub(a: AchadoGuardado, console: string): AchadoComHistoria {
  const decisao = decisaoDeAqui(a);
  return { ...achadoParaOHub(a, console), aberto_em: a.primeiro_em, visto_em: a.ultimo_em, vezes: Math.min(100_000, Math.max(1, Math.trunc(a.vezes) || 1)), ...(decisao ? { decisao } : {}) };
}

/** O que a fila do hub decidiu, na situação daqui. `aberto`: pede decisão lá (aqui, "Novo" ou "Voltou"). */
export interface DecisaoDoHub {
  chave: string;
  codigo: string;
  para: 'aberto' | 'tarefa' | 'corrigido' | 'nao_se_aplica';
  link: string | null;
  motivo: string | null;
  em: string | null;
}

export function decisaoDoHub(a: AchadoNoHub): DecisaoDoHub {
  const base = { chave: a.chave, codigo: a.codigo, link: null, motivo: null, em: null };
  if (a.situacao === 'decidir') return { ...base, para: 'aberto' };
  if (a.situacao === 'tarefa' || a.situacao === 'prova') {
    const tarefa = a.tarefa?.trim() || null;
    const ehLink = !!tarefa && /^https:\/\/\S+$/.test(tarefa);
    const falta = a.situacao === 'prova' ? 'Marcado como corrigido na fila do hub; falta a prova.' : null;
    return { ...base, para: 'tarefa', link: ehLink ? tarefa : null, motivo: [ehLink ? null : tarefa, falta].filter(Boolean).join(' · ') || null };
  }
  return { ...base, para: a.desfecho === 'corrigido' ? 'corrigido' : 'nao_se_aplica', motivo: a.motivo, em: a.fechado_em };
}
