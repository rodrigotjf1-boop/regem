'use client';

import { temPermissao } from '@/components/cozinha/pecas';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { A_PLACA, oCanal, oQueConfere, oQueOGravadorGuarda, SEMPRE_NA_MESMA_HORA, topoDaCamera, type CameraNaTela } from '@/lib/recorte-do-caixa';

// A GAVETA DE UMA CÂMERA: se está com imagem, quantas vezes parou, o relógio do gravador, por quantos dias ele guarda e a placa. Não mostra imagem.

export function GavetaDaCamera({ c, guardaDias, voltarPara, aoFechar, aoAbrir }: {
  c: CameraNaTela;
  guardaDias: number | null;
  voltarPara: string;
  aoFechar: () => void;
  aoAbrir: (o: 'manutencao' | 'relogio') => void;
}) {
  const topo = topoDaCamera(c);
  const placa = A_PLACA[c.placa];
  const pede = !!c.manutencao && !c.manutencao.pedida && temPermissao('manutencao');
  return (
    <Gaveta
      titulo={c.nome}
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {c.relogio.situacao === 'errado' && (
            <Button type="button" variant={pede ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={() => aoAbrir('relogio')}>
              Como acertar o relógio
            </Button>
          )}
          {pede && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAbrir('manutencao')}>
              Pedir a manutenção
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4" data-camera>
        {oCanal(c) && <p className="text-sm">{oCanal(c)}</p>}
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {c.manutencao?.pedida && <Dica>A manutenção já foi pedida. Acompanhe em Tarefas › Manutenção, em Pedidos.</Dica>}
        <Secao titulo="O que ela confere">
          <p className="break-words text-sm">{oQueConfere(c)}.</p>
        </Secao>
        {c.quedas.length > 0 && (
          <Secao titulo="As vezes em que parou">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {c.quedas.map((q) => (
                <li key={q} className="break-words">
                  {q.charAt(0).toUpperCase() + q.slice(1)}
                </li>
              ))}
            </ul>
            {c.mesmaHora && <Dica>{SEMPRE_NA_MESMA_HORA}</Dica>}
          </Secao>
        )}
        <Secao titulo="O relógio do gravador">
          <p className="break-words text-sm">
            {c.relogio.diz}
            {c.relogioEm ? `. Medido ${c.relogioEm}.` : '.'}
          </p>
        </Secao>
        <Secao titulo="A imagem">
          <Pares>
            <Par rotulo="No gravador">{oQueOGravadorGuarda(c, guardaDias)}</Par>
            {c.caixas && <Par rotulo="Para o Regem">{c.caixas.length ? 'Só o recorte da área do caixa, quando você pede' : 'Nada'}</Par>}
            {placa && <Par rotulo="A placa">{placa}</Par>}
          </Pares>
        </Secao>
      </div>
    </Gaveta>
  );
}
