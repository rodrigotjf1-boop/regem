'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { enviosDaRecusa, TOM_DO_ENVIO, type EnvioNaTela, type PortaDoEnvio } from '@/lib/envio-ao-fornecedor';
import { semPartirValor } from '@/lib/gorjeta';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';

// UMA MENSAGEM QUE O REGEM MANDOU AO FORNECEDOR: no que deu, para quem foi, o que ele respondeu e o texto. Aparece no pedido pronto, no
// pedido já mandado e na cotação. O Regem não sabe se foi? Quem confere é a pessoa, com o fornecedor. O que ele escreve é só para ler: o
// Regem guarda, avisa o que olhar, e não responde, não fecha e não muda cadastro.

const RESPOSTA_MAXIMA = 4_000;

export function OEnvio({ e, manda, marca, semRespostas = false, ela = false, aoMudar, resolver: guardar = apiCompras.resolver }: {
  e: EnvioNaTela;
  /** Quem manda pedido também diz se a mensagem chegou. */
  manda: boolean;
  /** Marca a resposta que veio por fora do Regem. */
  marca: boolean;
  /** Na cotação, o que cada um escreveu fica lado a lado, fora daqui. */
  semRespostas?: boolean;
  aoMudar: (e: EnvioNaTela) => void;
  /** Quem recebeu é a operadora, e não o fornecedor. */
  ela?: boolean;
  /** Quem guarda se a mensagem chegou. Sem ela, a porta das compras. */
  resolver?: PortaDoEnvio['resolver'];
}) {
  const base = useId();
  const [fazendo, setFazendo] = useState<'' | 'sim' | 'nao' | 'resposta'>('');
  const [erro, setErro] = useState('');
  /** Nulo: o campo da resposta fechado. */
  const [resposta, setResposta] = useState<string | null>(null);
  const irPara = useLevarOFoco();
  const podeResolver = e.podeResolver && manda;
  const podeMarcar = e.podeMarcar && marca;

  async function fazer(qual: typeof fazendo, acao: () => Promise<EnvioNaTela>) {
    if (fazendo) return;
    setFazendo(qual);
    setErro('');
    try {
      aoMudar(await acao());
      setResposta(null);
      irPara(`${base}-topo`);
    } catch (x) {
      // Outra pessoa já disse: aparece como ficou.
      const [agora] = enviosDaRecusa(x instanceof ApiError ? x.details : null);
      if (agora) aoMudar(agora);
      setErro(handleApiError(x, 'Não consegui guardar agora. Tente de novo.'));
    } finally {
      setFazendo('');
    }
  }
  const resolver = (recebeu: boolean) =>
    void fazer(recebeu ? 'sim' : 'nao', async () => {
      const r = await guardar(e.id, recebeu);
      for (const a of r.avisos) toast.info(a, 9_000);
      return r.envios[0] ?? e;
    });

  return (
    <div className="space-y-3" data-envio={e.situacao}>
      <Faixa id={`${base}-topo`} tom={TOM_DO_ENVIO[e.situacao]} titulo={e.selo} texto={e.frase ?? undefined}>
        {(podeResolver || (podeMarcar && resposta === null)) && (
          <span className="mt-2 flex flex-wrap gap-2">
            {podeResolver && (
              <>
                <Button type="button" variant="outline" size="sm" className="bg-card" disabled={!!fazendo} onClick={() => resolver(true)}>{fazendo === 'sim' ? 'Guardando…' : ela ? 'Ela recebeu' : 'Ele recebeu'}</Button>
                <Button type="button" variant="outline" size="sm" className="bg-card" disabled={!!fazendo} onClick={() => resolver(false)}>{fazendo === 'nao' ? 'Guardando…' : 'Não chegou'}</Button>
              </>
            )}
            {podeMarcar && resposta === null && (
              <Button type="button" variant="outline" size="sm" className="bg-card"
                onClick={() => {
                  setErro('');
                  setResposta('');
                  irPara(`${base}-resposta`);
                }}>
                Ele respondeu
              </Button>
            )}
          </span>
        )}
      </Faixa>
      {erro && <Faixa tom="critico" alerta titulo={erro} />}
      {podeMarcar && resposta !== null && (
        <div className="space-y-2">
          <Label htmlFor={`${base}-resposta`}>O que ele respondeu (opcional)</Label>
          <textarea id={`${base}-resposta`} rows={3} maxLength={RESPOSTA_MAXIMA} className={AREA_DE_TEXTO} value={resposta} onChange={(x) => setResposta(x.target.value)} />
          <span className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo}
              onClick={() => {
                setResposta(null);
                irPara(`${base}-topo`);
              }}>
              Cancelar
            </Button>
            <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => void fazer('resposta', () => apiCompras.respondeu(e.id, resposta.trim()))}>
              {fazendo === 'resposta' ? 'Guardando…' : 'Guardar a resposta'}
            </Button>
          </span>
        </div>
      )}
      <Pares>
        <Par rotulo="Quando">{e.quando}{e.quem ? `, por ${e.quem}` : ''}</Par>
        <Par rotulo="Para">
          {e.para}
          <span className={`block break-words text-xs ${texto2}`}>{e.onde}</span>
        </Par>
        {e.telefone && <Par rotulo="Telefone"><span className="whitespace-nowrap">{e.telefone}</span></Par>}
      </Pares>
      {!semRespostas && <OQueEscreveu escritas={e.respostas} />}
      <details className="rounded-md border border-border bg-card p-3 text-sm">
        <summary className="min-h-6 cursor-pointer font-semibold">Ver a mensagem</summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{semPartirValor(e.texto)}</p>
      </details>
    </div>
  );
}

/** O que o fornecedor escreveu, com o dia e o que olhar antes de acreditar. */
export function OQueEscreveu({ escritas, nome }: { escritas: EnvioNaTela['respostas']; nome?: string }) {
  if (!escritas.length) return null;
  return (
    <ul className="space-y-2">
      {escritas.map((r, i) => (
        <li key={i} className={`break-words border-l-4 pl-3 text-sm ${r.alertas.length ? 'border-warn' : 'border-border'}`}>
          {nome && <b className="block">{nome}</b>}
          <span className={`block text-xs ${texto2}`}>{r.quando}{r.quem ? `, marcado por ${r.quem}` : ''}</span>
          <span className="block whitespace-pre-wrap">{r.texto ? `"${r.texto}"` : 'Respondeu, sem o texto.'}</span>
          {r.alertas.map((a) => <b key={a} className="mt-1 block text-xs">{a}</b>)}
        </li>
      ))}
    </ul>
  );
}
