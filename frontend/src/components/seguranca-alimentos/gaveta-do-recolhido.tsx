'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { DialogoDaFoto } from '@/components/manutencao/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiRecolhidos } from '@/lib/api-seguranca-alimentos';
import { ETIQUETAS_DO_RECOLHIDO, type GavetaDoRecolhido as Recolhido, type PratoQueLeva } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { ConferirOLote } from './conferir-o-lote';
import { ImprimirNaoUsar } from './imprimir-nao-usar';
import { AFaixa, BOTAO_DA_LINHA, BotaoDaLinha, CorpoDaGaveta, Dica, Linha, LINHAS, tratarOQueMudou, useGaveta } from './pecas';
import { TirarDeVenda } from './tirar-de-venda';

// A GAVETA DO RECOLHIDO (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"): o que a lista da Anvisa diz, o que a
// loja comprou e quanto resta, em que pratos vai, o que fazer e quem conferiu. A lista aberta não traz o motivo nem o lote.

const CORPO = 'recolhido-corpo';
type Aberto = { o: 'lote' } | { o: 'etiquetas' } | { o: 'foto'; foto: string; quando: string } | { o: 'tirar'; prato: PratoQueLeva } | null;

export function GavetaDoRecolhido({ id, nome, voltarPara, aoFechar, aoMudar }: { id: string; nome: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const { estado, g, carregar, trocar } = useGaveta(() => apiRecolhidos.abrir(id), 'Não consegui abrir este produto agora. Nada mudou.');
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = () => setAberto(null);
  return (
    <>
      <Gaveta
        titulo={g?.nome || nome}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g?.pode.etiquetas && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'etiquetas' })}>
                Imprimir &quot;NÃO USAR&quot;
              </Button>
            )}
            {g?.pode.conferir && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto({ o: 'lote' })}>
                {g.conferencias.length ? 'Conferir de novo' : 'Conferir o lote'}
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Carregando o produto" tentar={carregar}>
          {(r) => <Corpo r={r} aoAbrir={setAberto} />}
        </CorpoDaGaveta>
      </Gaveta>
      {g && aberto?.o === 'lote' && (
        <ConferirOLote
          r={g}
          voltarPara={CORPO}
          aoFechar={fechar}
          aoGravar={(x) => {
            fechar();
            trocar(x.gaveta);
            toast.success(x.feito);
            aoMudar();
          }}
          aoErro={(e) =>
            tratarOQueMudou<Recolhido>(e, {
              trocar,
              reler: carregar,
              aoFechar: () => {
                fechar();
                aoMudar();
              },
            })
          }
        />
      )}
      {g?.pode.etiquetas && aberto?.o === 'etiquetas' && (
        <ImprimirNaoUsar
          rotulo="Quantas etiquetas"
          dica={`Uma em cada embalagem. No sistema, ${g.compra.sobra.charAt(0).toLowerCase()}${g.compra.sobra.slice(1)}${g.compra.sobra.endsWith('.') ? '' : '.'}`}
          sugerida={g.pode.etiquetas}
          maximo={ETIQUETAS_DO_RECOLHIDO}
          mandar={(quantas) => apiRecolhidos.etiquetas(g.id, quantas)}
          voltarPara={CORPO}
          aoFechar={fechar}
        />
      )}
      {aberto?.o === 'foto' && <DialogoDaFoto titulo={`A foto do lote, ${aberto.quando}`} endereco={aberto.foto} aoFechar={fechar} />}
      {g && aberto?.o === 'tirar' && (
        <TirarDeVenda
          produto={aberto.prato}
          de={{ origem: 'recolhido', origemId: g.id }}
          voltarPara={CORPO}
          aoFechar={fechar}
          aoTirar={() => {
            carregar();
            aoMudar();
          }}
        />
      )}
    </>
  );
}

function Corpo({ r, aoAbrir }: { r: Recolhido; aoAbrir: (a: Aberto) => void }) {
  // Tirar o prato só faz sentido enquanto o produto pode ser o recolhido.
  const tira = r.pode.conferir && (r.situacao === 'confira' || r.situacao === 'separado');
  return (
    <div id={CORPO} tabIndex={-1} className="space-y-4 text-sm focus:outline-none">
      <p className="break-words">{[r.marca, r.loja.nome].filter(Boolean).join(' · ')}</p>
      <AFaixa faixa={r.topo} />
      {r.passos.length > 0 && (
        <Secao titulo="O que fazer">
          <ol className="list-decimal space-y-2 pl-5">
            {r.passos.map((p) => (
              <li key={p.titulo} className="break-words">
                <b>{p.titulo}</b>
                <span className="block">{p.texto}</span>
              </li>
            ))}
          </ol>
        </Secao>
      )}
      <Secao titulo="O que a Anvisa disse">
        <Pares>
          <Par rotulo="Quando">{r.anvisa.quando}</Par>
          <Par rotulo="O quê">{r.anvisa.medida}</Par>
          {r.anvisa.empresa && <Par rotulo="Empresa">{r.anvisa.empresa}</Par>}
          <Par rotulo="Na lista">
            {r.anvisa.produtos.map((p, n) => (
              <span key={`${n}-${p.slice(0, 20)}`} className="block break-words">
                {p}
              </span>
            ))}
          </Par>
          <Par rotulo="Lote e motivo">A lista não diz. Estão na resolução, no Diário Oficial.</Par>
          <Par rotulo="Processo">{r.anvisa.processo}</Par>
        </Pares>
        <a href={r.anvisa.diario} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), BOTAO_DA_LINHA, 'gap-2')}>
          <ExternalLink className="h-4 w-4 flex-none" aria-hidden="true" />
          Procurar a resolução
        </a>
      </Secao>
      <Secao titulo="Na loja">
        <Pares>
          <Par rotulo="Comprado de">{r.compra.de}</Par>
          <Par rotulo="Em">{r.compra.em}</Par>
          <Par rotulo="Sobra">{r.compra.sobra}</Par>
          {r.compra.lotes && <Par rotulo="Lote da compra">{r.compra.lotes}</Par>}
        </Pares>
      </Secao>
      <Secao titulo="Vai em">
        {r.onde.pratos.length > 0 ? (
          <ul className={LINHAS}>
            {r.onde.pratos.map((p) => (
              <Linha key={p.id} titulo={p.nome}>
                {p.fora && <Selo tom="critico">Fora de venda</Selo>}
                {tira && <BotaoDaLinha rotulo={p.fora ? 'Ver onde saiu' : 'Tirar de venda'} de={p.nome} aoClicar={() => aoAbrir({ o: 'tirar', prato: p })} />}
              </Linha>
            ))}
          </ul>
        ) : (
          r.onde.complementos.length === 0 && <p className="break-words">Nenhuma ficha técnica usa este insumo. Confira com a cozinha onde ele vai.</p>
        )}
        {r.onde.complementos.length > 0 && <Dica>{`Também em complementos, que se pausam em Cadastros › Cardápio: ${r.onde.complementos.join(', ')}.`}</Dica>}
      </Secao>
      {r.conferencias.length > 0 && (
        <Secao titulo="Quem conferiu">
          <ul className={LINHAS}>
            {r.conferencias.map((c) => (
              <Linha key={c.id} titulo={c.respostaNome} detalhe={[c.lote && `Lote ${c.lote}`, c.quem, c.quando].filter(Boolean).join(' · ')}>
                {c.foto && <BotaoDaLinha rotulo="Ver a foto" de={c.quando} aoClicar={() => aoAbrir({ o: 'foto', foto: c.foto!, quando: c.quando })} />}
              </Linha>
            ))}
          </ul>
        </Secao>
      )}
    </div>
  );
}
