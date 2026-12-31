'use client';

import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { estadoDasPropostas, mesEscrito } from '@/lib/campanhas-com-teto';
import { emReais } from '@/lib/conciliacao';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Valor } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';

/**
 * O teto nas abas Campanhas e Automáticas: quem cria ou liga uma mensagem por ali gasta do mesmo dinheiro. É só um recado: sem a leitura, a aba
 * segue como sempre, e quem confere o teto é o servidor.
 */
export function AvisoDoTeto({ aoVer }: { aoVer: () => void }) {
  const { l } = useLeitura(apiCampanhasComTeto.tela, 0, '');
  if (l.tipo !== 'ok' || l.v.semTeto) return null;
  const t = l.v;
  const estado = estadoDasPropostas(t);
  const ver = (
    <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} onClick={aoVer}>
      Ver em Propostas
    </Button>
  );
  if (estado.tipo === 'chegou')
    return (
      <Faixa tom="aviso" titulo={`O teto de ${estado.mes} chegou`}>
        <span className="block">Nada mais sai até {estado.volta}, nem as automáticas.</span>
        {ver}
      </Faixa>
    );
  if (!t.teto) return null;
  return (
    <Faixa tom="info">
      Do teto de {mesEscrito(t)}, ainda cabem <Valor forte>{emReais(t.teto.cabe)}</Valor>. As automáticas entram na conta.
    </Faixa>
  );
}
