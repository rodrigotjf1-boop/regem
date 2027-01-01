import { Injectable, Logger } from '@nestjs/common';
import { lerCorpoAte } from '../../common/ssrf-guard';
import { oErro } from './foto.comum';
import { BYTES_DO_CORPO, type MotivoDoRecorte } from './recorte-do-caixa';

// A PORTA DO FAROL PARA O RECORTE E AS CÂMERAS (fase OL3). O contrato é o arquivo `recorte-do-caixa.farol.json`, a mesma cópia que o Farol guarda em
// `contratos/recorte-do-caixa.json`; as provas dos dois lados leem dele. Aqui só há rede: nada de banco, e nada que derrube quem chama.
//
// Configuração da distribuição, no serviço da nuvem: `FAROL_ALERTAS_URL` (a API do Farol, a mesma dos alertas da cozinha) e `FAROL_RECORTE_TOKEN` (o
// `fart_…` do tipo "recorte", emitido no Farol). Sem as duas, a tela diz que falta ligar, e o caso segue só com a hora.

export interface ConfiguracaoDoRecorte {
  url: string;
  token: string;
}
export function configuracaoDoRecorte(env: NodeJS.ProcessEnv = process.env): ConfiguracaoDoRecorte | null {
  const url = String(env.FAROL_ALERTAS_URL ?? '').trim().replace(/\/+$/, '');
  const token = String(env.FAROL_RECORTE_TOKEN ?? '').trim();
  return /^https?:\/\//i.test(url) && token.startsWith('fart_') ? { url, token } : null;
}

export type FalhaDoFarol = Extract<MotivoDoRecorte, 'farol_fora' | 'farol_velho' | 'farol_recusou' | 'loja_fora_do_farol' | 'limite' | 'resposta_torta'> | 'nao_encontrado' | 'chave_usada';
export type Veio = { ok: true; corpo: unknown } | { ok: false; falha: FalhaDoFarol };

/** Quem está olhando espera: o prazo é da chamada inteira, com a imagem junto (V106). */
export const PRAZO_DA_CHAMADA = 12_000;
/** Só estes dois "não achei" são da rota. Qualquer outro 404 é um Farol que ainda não tem a rota. */
const NAO_ACHEI: Record<string, FalhaDoFarol> = { loja_nao_ligada: 'loja_fora_do_farol', nao_encontrado: 'nao_encontrado' };

@Injectable()
export class FarolRecorteCliente {
  private readonly log = new Logger('RecorteDoCaixa');
  /** As provas põem o Farol falso no lugar. */
  rede: typeof fetch = (url, o) => fetch(url, o);
  prazo = PRAZO_DA_CHAMADA;

  pedir(p: { lojaId: string; caixa: string; hora: string }, chave: string): Promise<Veio> {
    return this.chamar('POST', '/v1/integracao/recortes', { chave, corpo: { loja_regem_id: p.lojaId, caixa: p.caixa, hora: p.hora } });
  }
  buscar(lojaId: string, farolId: string): Promise<Veio> {
    return this.chamar('GET', doRecorte(lojaId, farolId));
  }
  apagar(lojaId: string, farolId: string): Promise<Veio> {
    return this.chamar('DELETE', doRecorte(lojaId, farolId));
  }
  cameras(lojaId: string): Promise<Veio> {
    return this.chamar('GET', `/v1/integracao/cameras?loja_regem_id=${encodeURIComponent(lojaId)}`);
  }

  /** Nunca rejeita, e nunca escreve no registro o endereço, a credencial nem o corpo: só o que deu errado. */
  private async chamar(metodo: 'GET' | 'POST' | 'DELETE', caminho: string, o: { chave?: string; corpo?: unknown } = {}): Promise<Veio> {
    const cfg = configuracaoDoRecorte();
    if (!cfg) return { ok: false, falha: 'farol_fora' };
    try {
      const r = await this.rede(`${cfg.url}${caminho}`, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${cfg.token}`, Accept: 'application/json', ...(o.chave ? { 'Idempotency-Key': o.chave } : {}), ...(o.corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: o.corpo === undefined ? undefined : JSON.stringify(o.corpo),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.prazo),
      });
      const bytes = await lerCorpoAte(r, BYTES_DO_CORPO);
      if (bytes === null) return this.falhou('resposta_torta', 'a resposta passou do tamanho combinado');
      const corpo = emJson(bytes);
      if (r.ok) return corpo === undefined ? this.falhou('resposta_torta', 'a resposta não é JSON') : { ok: true, corpo };
      const codigo = String((corpo as { erro?: unknown } | null | undefined)?.erro ?? '');
      if (r.status === 404) return NAO_ACHEI[codigo] ? { ok: false, falha: NAO_ACHEI[codigo] } : this.falhou('farol_velho', 'a rota não existe lá');
      if (r.status === 429) return { ok: false, falha: 'limite' };
      if (r.status === 422 && codigo === 'chave_reutilizada') return this.falhou('chave_usada', 'a chave do pedido já era de outro');
      if (r.status >= 400 && r.status < 500) return this.falhou('farol_recusou', `status ${r.status}`);
      return this.falhou('farol_fora', `status ${r.status}`);
    } catch (e) {
      return this.falhou('farol_fora', oErro(e));
    }
  }
  private falhou(falha: FalhaDoFarol, porque: string): Veio {
    this.log.warn(`o Farol e o recorte do caixa: ${falha} (${porque}).`);
    return { ok: false, falha };
  }
}

const doRecorte = (lojaId: string, farolId: string): string => `/v1/integracao/recortes/${encodeURIComponent(farolId)}?loja_regem_id=${encodeURIComponent(lojaId)}`;
const emJson = (b: Buffer): unknown => {
  try {
    return JSON.parse(b.toString('utf8'));
  } catch {
    return undefined;
  }
};
