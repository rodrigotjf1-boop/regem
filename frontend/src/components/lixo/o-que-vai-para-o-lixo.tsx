'use client';

import { useState } from 'react';
import { apiLixo } from '@/lib/api-o-lixo';
import { abre, type LinhaDoLixo, type LixoNaTela } from '@/lib/o-lixo';
import { nomeDaLoja } from '@/lib/quanto-preparar';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { useRelerComOFoco } from '@/components/preparo/pecas';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDoLixo, type AbertoNoLixo } from './gaveta-do-lixo';
import { ID_DO_LIXO, ListaDoLixo } from './lista-do-lixo';
import { OMes, OQueSeRepete, ValeuAMudanca, VenceAntes } from './quadros';

// ESTOQUE › DESPERDÍCIO › O QUE VAI PARA O LIXO (protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo"; mig 673, só na nuvem, desligado de
// fábrica): quanto foi no mês, o que se repete e o que ainda dá para salvar. É do presidente e do gerente; em reais, só para quem vê os valores. A
// situação de cada linha é do servidor.

const NAO_DEU = 'Não consegui somar o desperdício agora. O que foi anotado continua guardado.';
type DaTela = { vez: number; aoMudar: () => void; aoRegistrar: () => void; aoMudarPedido: () => void };

export function OQueVaiParaOLixo(p: DaTela) {
  const { l, carregar } = useLeitura(apiLixo.tela, p.vez, NAO_DEU);
  return (
    <div className="space-y-4">
      <p className={`break-words text-sm ${texto2}`}>Quanto foi, o que se repete e o que ainda dá para salvar hoje.</p>
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Somando o mês
          </p>
          <SkeletonList rows={6} />
        </div>
      )}
      {l.tipo === 'erro' && (
        <>
          <Card className="p-4">
            <Falhou msg={l.msg} tentar={carregar} />
          </Card>
          {/* O que vence hoje não espera a soma do mês. */}
          <VenceAntes vez={p.vez} aoMudar={p.aoMudar} />
        </>
      )}
      {l.tipo === 'ok' && (
        <>
          {l.velha && (
            <Card className="p-4">
              <Falhou msg={`${l.velha} O que está abaixo é da leitura de antes.`} tentar={carregar} />
            </Card>
          )}
          <Vista r={l.v} {...p} />
        </>
      )}
    </div>
  );
}

function Vista({ r, vez, aoMudar, aoRegistrar, aoMudarPedido }: DaTela & { r: LixoNaTela }) {
  const [aberto, setAberto] = useState<AbertoNoLixo | null>(null);
  const reler = useRelerComOFoco(r, ID_DO_LIXO, aoMudar);
  const ver = (l: LinhaDoLixo) => abre(l) && setAberto({ loja: l.loja, item: l.item, nome: l.nome, lojaNome: r.lojas.length > 1 ? nomeDaLoja(l.loja, r.lojas) : null });
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OMes r={r} aoRegistrar={aoRegistrar} />
        <VenceAntes vez={vez} aoMudar={reler} />
        <OQueSeRepete r={r} aoVer={ver} />
        <ValeuAMudanca r={r} aoMudar={reler} />
      </div>
      <ListaDoLixo r={r} aoVer={ver} />
      {aberto && (
        <GavetaDoLixo key={`${aberto.loja}|${aberto.item}`} de={aberto} hoje={r.hoje} vez={vez} aoMudar={aoMudar} aoMudarPedido={aoMudarPedido} aoFechar={() => setAberto(null)} voltarPara={ID_DO_LIXO} />
      )}
    </>
  );
}
