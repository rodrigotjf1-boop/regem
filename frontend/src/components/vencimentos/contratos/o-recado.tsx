'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { diaBr, TEXTO_DO_RECADO, type RecadoDaGaveta } from '@/lib/contratos-da-loja';
import { enviosDaRecusa, TOM_DO_ENVIO } from '@/lib/envio-ao-fornecedor';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { OQueEscreveu } from '@/components/compras/envio/envio';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';

// UM RECADO QUE SAIU DE UM CONTRATO: no que deu, para quem foi, o que responderam e o texto. O Regem não sabe se foi? Quem confere é a pessoa, com quem ia receber. O que a
// outra parte escreve é só para ler: o Regem guarda e mostra, e não muda data, valor nem contato por causa dela.

export function ORecado({ r, aoMudar }: { r: RecadoDaGaveta; aoMudar: () => void }) {
  const e = r.envio;
  const base = useId();
  const [fazendo, setFazendo] = useState<'' | 'sim' | 'nao' | 'resposta'>('');
  const [erro, setErro] = useState('');
  /** Nulo: o campo da resposta fechado. */
  const [resposta, setResposta] = useState<string | null>(null);
  const irPara = useLevarOFoco();

  async function fazer(qual: typeof fazendo, acao: () => Promise<unknown>) {
    if (fazendo) return;
    setFazendo(qual);
    setErro('');
    try {
      await acao();
      setResposta(null);
      irPara(`${base}-topo`);
      aoMudar();
    } catch (x) {
      // Outra pessoa já disse: a gaveta lê de novo e mostra como ficou.
      if (enviosDaRecusa(x instanceof ApiError ? x.details : null).length) aoMudar();
      setErro(handleApiError(x, 'Não consegui guardar agora. Tente de novo.'));
    } finally {
      setFazendo('');
    }
  }
  const resolver = (recebeu: boolean) =>
    void fazer(recebeu ? 'sim' : 'nao', async () => {
      for (const a of (await apiContratos.resolverRecado(e.id, recebeu)).avisos) toast.info(a, 9_000);
    });

  return (
    <div className="space-y-3" data-recado={r.qual}>
      <Faixa id={`${base}-topo`} tom={TOM_DO_ENVIO[e.situacao]} titulo={`${r.nome}: ${e.selo.charAt(0).toLowerCase()}${e.selo.slice(1)}`} texto={e.frase ?? undefined}>
        {r.lembroEm && <span className="block break-words">Sem resposta, eu lembro em <span className="whitespace-nowrap">{diaBr(r.lembroEm)}</span>.</span>}
        {(e.podeResolver || (e.podeMarcar && resposta === null)) && (
          <span className="mt-2 flex flex-wrap gap-2">
            {e.podeResolver && (
              <>
                <Button type="button" variant="outline" size="sm" className="bg-card" disabled={!!fazendo} onClick={() => resolver(true)}>
                  {fazendo === 'sim' ? 'Guardando…' : 'Recebeu'}
                </Button>
                <Button type="button" variant="outline" size="sm" className="bg-card" disabled={!!fazendo} onClick={() => resolver(false)}>
                  {fazendo === 'nao' ? 'Guardando…' : 'Não chegou'}
                </Button>
              </>
            )}
            {e.podeMarcar && resposta === null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="bg-card"
                onClick={() => {
                  setErro('');
                  setResposta('');
                  irPara(`${base}-resposta`);
                }}
              >
                Responderam
              </Button>
            )}
          </span>
        )}
      </Faixa>
      {erro && <Faixa tom="critico" alerta titulo={erro} />}
      {e.podeMarcar && resposta !== null && (
        <div className="space-y-2 text-sm">
          <Label htmlFor={`${base}-resposta`}>O que responderam (opcional)</Label>
          <textarea id={`${base}-resposta`} rows={3} maxLength={TEXTO_DO_RECADO.maximo} className={AREA_DE_TEXTO} value={resposta} onChange={(x) => setResposta(x.target.value)} />
          <span className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className={BOTAO_DO_PE}
              disabled={!!fazendo}
              onClick={() => {
                setResposta(null);
                irPara(`${base}-topo`);
              }}
            >
              Cancelar
            </Button>
            <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void fazer('resposta', () => apiContratos.responderam(e.id, resposta.trim()))}>
              {fazendo === 'resposta' ? 'Guardando…' : 'Guardar a resposta'}
            </Button>
          </span>
        </div>
      )}
      <Pares>
        <Par rotulo="Quando">
          {e.quando}
          {e.quem ? `, por ${e.quem}` : ''}
        </Par>
        <Par rotulo="Para">
          {e.para}
          <span className={`block break-words text-xs ${texto2}`}>{e.onde}</span>
        </Par>
        {e.telefone && (
          <Par rotulo="Telefone">
            <span className="whitespace-nowrap">{e.telefone}</span>
          </Par>
        )}
      </Pares>
      <OQueEscreveu escritas={e.respostas} />
      <details className="rounded-md border border-border bg-card p-3 text-sm">
        <summary className="min-h-6 cursor-pointer font-semibold">Ver a mensagem</summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{e.texto}</p>
      </details>
    </div>
  );
}
