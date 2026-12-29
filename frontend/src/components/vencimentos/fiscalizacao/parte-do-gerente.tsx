'use client';

import type { ListaDoGerente } from '@/lib/fiscalizacao';
import { Selo } from '@/components/ui/lista';
import { FaixaDe, Linhas, Quadrinho } from '@/components/dados-da-loja/pecas';
import { Pontos } from './pontos';

// A PARTE DO GERENTE (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O gerente vê só a parte dele"; QF-11): o que a loja arruma e as visitas. O papel do fiscal não
// chega aqui: o servidor nem busca o que é do presidente.

export function ParteDoGerente({ d, voltarPara, aoMudar }: { d: ListaDoGerente; voltarPara: string; aoMudar: () => void }) {
  return (
    <div className="space-y-5">
      <FaixaDe faixa={d.faixa} />
      <Quadrinho id="fiscal-sua-parte" titulo="A sua parte" vazio={d.pontos.length ? null : 'Nada para arrumar agora.'}>
        <Pontos pontos={d.pontos} hoje={d.hoje} pedeFoto={d.pedeFoto} presidente={false} voltarPara={voltarPara} aoMudar={aoMudar} />
      </Quadrinho>
      {d.visitas && (
        <Quadrinho id="fiscal-visitas" titulo="As visitas da loja" vazio={d.visitas.length ? null : 'Nenhuma visita anotada ainda.'}>
          <Linhas
            itens={d.visitas.map((v, i) => ({
              chave: String(i),
              titulo: v.orgao,
              texto: v.quando,
              lado: <Selo tom={v.soOrientou ? 'neutro' : 'info'}>{v.soOrientou ? 'Só orientou' : 'Com o presidente'}</Selo>,
            }))}
          />
        </Quadrinho>
      )}
    </div>
  );
}
