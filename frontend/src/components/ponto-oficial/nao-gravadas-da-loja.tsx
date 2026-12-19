'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { frasesDaNaoGravada, type NaoGravadaDaLoja } from '@/lib/ponto-oficial';

// AS MARCAÇÕES DO REGEM QUE NÃO FORAM GRAVADAS (PS-4; protótipo `mockups/regem-ponto-secullum.html`, aba "Terminal do Regem",
// "Marcação guardada sem internet"): a marcação feita no terminal (ou no "Meu ponto") sem internet, depois de a loja passar a
// bater o ponto na Secullum, foi recusada na nuvem. A gestão vê quem, a hora, onde marcou e as batidas da pessoa na Secullum
// naquele dia — e o que fazer: se a pessoa chegou na hora que marcou, o ajuste é na Secullum, com o motivo. 30 dias, a loja em
// uso (o gerente só a dele — o servidor recorta). O CPF nunca vem.

const NA_FAIXA = 3;

function Item({ x, hoje }: { x: NaoGravadaDaLoja; hoje: string }) {
  return (
    <li className="space-y-0.5">
      {frasesDaNaoGravada(x, hoje).map((f) => (
        <span key={f} className="block">
          {f}
        </span>
      ))}
    </li>
  );
}

export function NaoGravadasDaLoja({ quantas, hoje, versao }: { quantas: number; hoje: string; versao: number }) {
  const [lista, setLista] = useState<{ total: number; maisDeCem: boolean; itens: NaoGravadaDaLoja[] } | null>(null);
  const [erro, setErro] = useState('');
  const [todas, setTodas] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro('');
    ler(() => apiPontoOficial.naoGravadas(), setLista, (e) => setErro(e instanceof Error ? e.message : 'Não consegui abrir a lista agora.'));
  }, [ler]);
  useEffect(() => {
    if (quantas > 0) carregar();
  }, [carregar, quantas, versao]);

  if (quantas <= 0) return null;
  const n = lista?.total ?? quantas;
  const titulo = n === 1 ? '1 marcação do Regem não foi gravada nos últimos 30 dias' : `${n} marcações do Regem não foram gravadas nos últimos 30 dias`;
  const mostrar = (lista?.itens ?? []).slice(0, NA_FAIXA);

  return (
    <div role="note" className="space-y-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm">
      <b className="block">{titulo}</b>
      {erro && !lista && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">Não consegui abrir a lista agora. {erro}</span>
          <Button type="button" size="sm" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        </span>
      )}
      {mostrar.length > 0 && (
        <ul className="space-y-2">
          {mostrar.map((x) => (
            <Item key={x.id} x={x} hoje={hoje} />
          ))}
        </ul>
      )}
      <span className="block">Se a pessoa chegou na hora que marcou, o ajuste é na Secullum, com o motivo.</span>
      {lista && lista.itens.length > NA_FAIXA && (
        <Button type="button" size="sm" variant="outline" onClick={() => setTodas(true)}>
          Ver as {lista.itens.length}
        </Button>
      )}
      {todas && lista && (
        <Gaveta
          titulo="Marcações que não foram gravadas"
          aoFechar={() => setTodas(false)}
          fecharNoFundo
          rodape={
            <Button type="button" variant="outline" onClick={() => setTodas(false)}>
              Fechar
            </Button>
          }
        >
          <div className="space-y-3 text-sm">
            <p className={texto2}>
              Os últimos 30 dias{lista.maisDeCem ? ', as 100 mais recentes' : ''}. A marcação feita sem internet depois de a loja passar a bater o ponto na
              Secullum não entra no ponto do Regem.
            </p>
            <ul className="space-y-3">
              {lista.itens.map((x) => (
                <li key={x.id} className="rounded-md border border-border p-3">
                  <ul>
                    <Item x={x} hoje={hoje} />
                  </ul>
                  {x.loja && <span className={`mt-1 block text-xs ${texto2}`}>Loja {x.loja}</span>}
                </li>
              ))}
            </ul>
            <p>Se a pessoa chegou na hora que marcou, o ajuste é na Secullum, com o motivo.</p>
          </div>
        </Gaveta>
      )}
    </div>
  );
}
