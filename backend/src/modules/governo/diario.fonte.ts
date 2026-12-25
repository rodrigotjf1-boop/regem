import { Injectable } from '@nestjs/common';
import { buscarUrlPublica, lerCorpoAte } from '../../common/ssrf-guard';
import { publicacaoDaFonte, type PublicacaoDaFonte } from './diario.regras';

// O DIÁRIO DE JUSTIÇA ELETRÔNICO NACIONAL (CNJ): a consulta pública de comunicações, de graça e sem cadastro. ÚNICO arquivo deste módulo
// que chama a rede, só com GET e só para este endereço (`governo-rotas.spec.ts` confere).
//
// ⚠️ Isto NÃO é a caixa da empresa: a Caixa da Justiça (o Domicílio Judicial) é outro sistema, e o Regem não entra nele (CG-5).
//
// Especificação oficial lida em 25/12/2026 (https://comunicaapi.pje.jus.br/swagger/index.html) e conferida com chamadas de teste:
//   GET /api/v1/comunicacao?nomeParte=…&dataDisponibilizacaoInicio=AAAA-MM-DD&dataDisponibilizacaoFim=AAAA-MM-DD&pagina=1&itensPorPagina=100
//   200 { status: 'success', count, items: […] } — nome que não existe é 200 com `count: 0`; 422 = consulta recusada; 429 = chamadas demais
//   (esperar 1 minuto). O cabeçalho da resposta diz o limite: 20 por minuto, por endereço de rede — a soma de todas as empresas.

export const DIARIO = 'https://comunicaapi.pje.jus.br';
export const POR_PAGINA = 100;
/** Abaixo dos 20 da fonte: sobra para quem abrir uma publicação pela mesma rede. */
const CHAMADAS_POR_MINUTO = 15;
const MINUTO = 60_000;
const PRAZO_MS = 20_000;
/** Cem publicações com o texto inteiro passam pouco de 1 MB; acima disto, a resposta não é a que se espera. */
const CORPO_MAX = 8 * 1024 * 1024;
/** Quantas vezes a mesma chamada espera o minuto da fonte antes de desistir. */
const RECUSAS_SEGUIDAS = 3;

/** `fora_do_ar` = não respondeu; `recusou` = não quis responder; `resposta_estranha` = respondeu outra coisa. Nenhum é "nada achado". */
export type FalhaDoDiario = 'fora_do_ar' | 'recusou' | 'resposta_estranha';
export class DiarioNaoLido extends Error {
  constructor(readonly falha: FalhaDoDiario) {
    super(`O Diário não foi lido: ${falha}`);
    this.name = 'DiarioNaoLido';
  }
}

export interface PaginaDoDiario {
  /** Quantas a consulta inteira tem. */
  total: number;
  /** Quantas vieram nesta página, contadas as canceladas e a que não dá para ler. */
  vieram: number;
  publicacoes: PublicacaoDaFonte[];
}

/** O endereço da publicação no Diário, para a PESSOA abrir no navegador dela. O código já foi conferido ao guardar. */
export const enderecoNoDiario = (codigo: string | null): string | null => (codigo ? `${DIARIO}/api/v1/comunicacao/${codigo}/certidao` : null);

@Injectable()
export class DiarioFonte {
  /** Só os testes trocam: a rede, a espera e o relógio. */
  buscar: (url: string, init: RequestInit) => Promise<Response | null> = (url, init) => buscarUrlPublica(url, init, 0);
  esperar: (ms: number) => Promise<void> = (ms) => new Promise((pronto) => setTimeout(pronto, ms));
  relogio: () => number = () => Date.now();

  /** As chamadas do último minuto, neste processo (uma API só: `common/rotinas.ts`). */
  private chamadas: number[] = [];

  /** Uma página das publicações com este nome, dos dias pedidos. Falhou: `DiarioNaoLido`, com o motivo. */
  async pagina(nome: string, de: string, ate: string, pagina: number): Promise<PaginaDoDiario> {
    const consulta = new URLSearchParams({
      nomeParte: nome, dataDisponibilizacaoInicio: de, dataDisponibilizacaoFim: ate, pagina: String(pagina), itensPorPagina: String(POR_PAGINA),
    });
    const res = await this.chamar(`${DIARIO}/api/v1/comunicacao?${consulta}`);
    const corpo = await lerCorpoAte(res, CORPO_MAX).catch(() => {
      throw new DiarioNaoLido('fora_do_ar');
    });
    const r = lerJson(corpo);
    if (!r || !Array.isArray(r.items) || !Number.isSafeInteger(r.count) || (r.count as number) < 0) throw new DiarioNaoLido('resposta_estranha');
    const lidas = r.items.map(publicacaoDaFonte);
    if (lidas.length && lidas.every((p) => p === null)) throw new DiarioNaoLido('resposta_estranha');
    return {
      total: r.count as number,
      vieram: lidas.length,
      publicacoes: lidas.filter((p): p is PublicacaoDaFonte => p !== null && p !== 'cancelada'),
    };
  }

  private async chamar(url: string): Promise<Response> {
    for (let recusas = 0; ; ) {
      await this.aMinhaVez();
      let res: Response | null;
      try {
        res = await this.buscar(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(PRAZO_MS) });
      } catch {
        throw new DiarioNaoLido('fora_do_ar');
      }
      if (res?.status === 200) return res;
      await res?.body?.cancel().catch(() => undefined);
      if (!res || res.status >= 500) throw new DiarioNaoLido('fora_do_ar');
      if (res.status === 401 || res.status === 403) throw new DiarioNaoLido('recusou');
      if (res.status !== 429) throw new DiarioNaoLido('resposta_estranha');
      if (++recusas > RECUSAS_SEGUIDAS) throw new DiarioNaoLido('recusou');
      await this.esperar(MINUTO);
    }
  }

  /** No máximo 15 chamadas em qualquer minuto: a 16ª espera a mais antiga completar um minuto. */
  private async aMinhaVez(): Promise<void> {
    for (;;) {
      const agora = this.relogio();
      this.chamadas = this.chamadas.filter((quando) => agora - quando < MINUTO);
      if (this.chamadas.length < CHAMADAS_POR_MINUTO) {
        this.chamadas.push(agora);
        return;
      }
      await this.esperar(MINUTO - (agora - this.chamadas[0]));
    }
  }
}

function lerJson(corpo: Buffer | null): { items?: unknown; count?: unknown } | null {
  try {
    const r: unknown = JSON.parse(corpo?.toString('utf8') ?? '');
    return r && typeof r === 'object' && !Array.isArray(r) ? r : null;
  } catch {
    return null;
  }
}
