'use client';

import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Cartao, DE_NOVO_MS, LinhasDaFicha } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import type { TelaDosConsertos } from '@/lib/manutencao-nuvem';
import { useDaNuvem, type AoAbrir } from './pecas';

// O QUE A LISTA DOS APARELHOS GANHA NA NUVEM (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Aparelhos"): quanto cada um já custou,
// "Repete defeito" e a conta "Consertar ou trocar?". Quem não vê valores vê quantos consertos foram, e nenhum número em reais.

export function useConsertos(vez: number) {
  const { l, carregar } = useDaNuvem(api.consertos, vez, 'Não consegui ler quanto cada aparelho já custou.', DE_NOVO_MS);
  const d = l.tipo === 'ok' && Array.isArray(l.v?.aparelhos) ? l.v : null;
  return { d, falha: l.tipo === 'erro' ? l.msg : l.tipo === 'ok' ? (l.velha ?? '') : '', carregar };
}
export type Consertos = ReturnType<typeof useConsertos>;

/** Sem a resposta da nuvem, a lista continua a da agenda, e a tela diz o que falta. */
export function FaltaOsConsertos({ c }: { c: Consertos }) {
  if (!c.falha) return null;
  return (
    <Card className="p-4">
      <Falhou msg={`${c.falha} A lista continua, sem essa parte.`} tentar={c.carregar} />
    </Card>
  );
}

export const temConta = (d: TelaDosConsertos | null): d is TelaDosConsertos => !!d && (!!d.conta || !!d.semValores);

export function ContaNaLista({ d, aoAbrir }: { d: TelaDosConsertos; aoAbrir: AoAbrir }) {
  const { conta, outros, semValores } = d;
  return (
    <Cartao titulo="Consertar ou trocar?">
      {conta && (
        <>
          <p className="break-words text-sm">
            <b>{conta.nome}</b>
            {conta.loja && `, ${conta.loja}`}
          </p>
          <LinhasDaFicha linhas={conta.linhas} />
          <p className={`break-words text-sm ${texto2}`}>{conta.dica}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: 'aparelho', id: conta.aparelhoId, nome: conta.nome })}>
              Abrir a ficha
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ que: 'pedir-orcamento', de: 'aparelho', id: conta.aparelhoId, nome: conta.nome })}>
              Pedir mais orçamentos
            </Button>
          </div>
          {outros > 0 && <p className={`break-words text-sm ${texto2}`}>{outros === 1 ? 'Mais um aparelho passou do limite. Ele está' : `Mais ${outros} aparelhos passaram do limite. Eles estão`} em &quot;Repete defeito&quot;, na lista.</p>}
        </>
      )}
      {semValores && <p className="break-words text-sm">{semValores}</p>}
    </Cartao>
  );
}
