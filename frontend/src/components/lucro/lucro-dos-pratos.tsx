'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiLucro } from '@/lib/api-lucro';
import { deQuando, type MudancaVista, type TelaDoGerente, type TelaDoLucro } from '@/lib/lucro-do-prato';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDosAjustes } from './ajustes-do-lucro';
import { GavetaDoPrato, ID_DO_PRATO } from './gaveta-do-prato';
import { ID_DA_LISTA, ListaDePratos, SEM_FILTRO, type FiltroDosPratos } from './lista-de-pratos';
import { MudarOPreco, type PrecoAMudar } from './mudar-o-preco';
import { PrecosMudados } from './precos-mudados';
import { FaixaDoPrejuizo, NenhumCusto, NenhumPrato, OQuePedeVoce, QuantoSobrou } from './quadros';
import { Reajuste } from './reajuste';
import { TarefasDoGerente } from './tarefas-do-gerente';
import { VoltarAoDeAntes, type AVoltar } from './voltar';

// DELIVERY › GESTÃO DO CATÁLOGO › LUCRO DE CADA PRATO (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14; mig 645, só
// nuvem, desligado de fábrica): quanto sobra de cada prato em cada lugar, o que pede uma decisão e o preço novo com a prévia e o PIN. As
// contas são do servidor, de uma leitura só. O gerente recebe outra resposta, sem custo nem sobra, até o presidente ligar.

const NAO_DEU = 'Não consegui fazer a conta agora. Os preços não mudaram.';

/** O que a página do catálogo empresta à aba. */
export type DaPagina = {
  /** O prato do endereço: o aviso do Mister chega com ele. */
  prato: string | null;
  /** Muda quando a página gravou algo que entra na conta (as taxas). */
  versao: number;
  comTotem: boolean;
  comTv: boolean;
  aoVerEmProdutos: (nome: string) => void;
  aoAbrirTaxas: () => void;
  /** Os produtos com o preço do balcão novo: o totem mostra o mesmo. */
  aoMudarBalcao: (produtos: string[]) => void;
};

export function LucroDosPratos(pagina: DaPagina) {
  const { l, carregar } = useLeitura(apiLucro.tela, pagina.versao, NAO_DEU);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o lucro dos pratos
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {l.v.vista === 'gerente' ? <VistaDoGerente t={l.v} aoReler={carregar} /> : <VistaDoLucro t={l.v} aoReler={carregar} pagina={pagina} />}
    </div>
  );
}

function VistaDoGerente({ t, aoReler }: { t: TelaDoGerente; aoReler: () => void }) {
  return (
    <>
      <p className={`break-words text-sm ${texto2}`}>{t.loja}</p>
      <Faixa tom="info" titulo="O lucro fica com o presidente">
        Você cuida do que faz a conta ficar certa: a ficha técnica e o preço da nota de compra.
      </Faixa>
      <TarefasDoGerente tarefas={t.tarefas} hoje={t.hoje} aoConferir={aoReler} />
    </>
  );
}

/** O que está aberto por cima da aba. A gaveta do prato continua embaixo do diálogo do preço e do da volta. */
type Aberto = { qual: 'reajuste' | 'mudados' | 'ajustes' } | { qual: 'mudar'; alvo: PrecoAMudar } | { qual: 'voltar'; alvo: AVoltar };

function VistaDoLucro({ t, aoReler, pagina }: { t: TelaDoLucro; aoReler: () => void; pagina: DaPagina }) {
  const [f, setF] = useState<FiltroDosPratos>(SEM_FILTRO);
  const filtrar = useCallback((m: Partial<FiltroDosPratos>) => setF((a) => ({ ...a, ...m })), []);
  const [prato, setPrato] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const fechar = () => setAberto(null);

  // O prato do endereço abre uma vez só, e sai do endereço: fechar a gaveta e recarregar não a traz de volta.
  const doEndereco = useRef(pagina.prato);
  useEffect(() => {
    const id = doEndereco.current;
    if (!id) return;
    doEndereco.current = null;
    window.history.replaceState(null, '', '/catalogo?aba=lucro');
    if (t.pratos.some((p) => p.id === id)) setPrato(id);
    else toast.info('Esse prato não está mais à venda, e saiu desta conta.');
  }, [t]);

  const verNaLista = () => {
    setF({ ...SEM_FILTRO, tipo: 'custo' });
    const titulo = document.getElementById(ID_DA_LISTA);
    titulo?.scrollIntoView({ block: 'start' });
    titulo?.focus({ preventScroll: true });
  };

  // O preço do balcão é também o do totem: a página publica o novo lá.
  const aoFeito = (m: MudancaVista) => {
    aoReler();
    const noBalcao = new Set(m.precos.filter((x) => x.lugar === 'balcao').map((x) => x.prato));
    if (noBalcao.size) pagina.aoMudarBalcao([...new Set(t.pratos.filter((x) => noBalcao.has(x.id)).map((x) => x.produtoId))]);
  };
  const doPreco = {
    textos: t.textos, hoje: t.hoje, aoFeito, aoReler, aoFechar: fechar,
    seguemOBalcao: [pagina.comTotem && 'o totem', pagina.comTv && 'a TV'].filter((x) => x !== false),
  };
  const p = t.pratos.find((x) => x.id === prato);

  const semPrato = t.pratos.length === 0;
  const semCusto = !semPrato && t.semCusto === t.pratos.length;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={`min-w-0 flex-1 basis-72 space-y-1 text-sm ${texto2}`}>
          <p className="break-words">{deQuando(t)}</p>
          {t.precoDeTodas && <p className="break-words">A conta é a da {t.lojas[0].nome}. O preço é um só: quando muda, muda em todas as lojas.</p>}
        </div>
        {t.pode.mudar && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ qual: 'mudados' })}>
              Preços mudados por aqui
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ qual: 'ajustes' })}>
              Ajustes
            </Button>
          </div>
        )}
      </div>
      {semPrato && <NenhumPrato />}
      {semCusto && <NenhumCusto pratos={t.pratos} />}
      {!semPrato && !semCusto && (
        <>
          <FaixaDoPrejuizo t={t} />
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            {t.tarefas ? <TarefasDoGerente tarefas={t.tarefas} hoje={t.hoje} aoConferir={aoReler} /> : <OQuePedeVoce t={t} aoVer={setPrato} aoReajustar={() => setAberto({ qual: 'reajuste' })} />}
            <QuantoSobrou t={t} aoVerSemCusto={verNaLista} aoAbrirTaxas={t.pode.mudar ? pagina.aoAbrirTaxas : null} />
          </div>
        </>
      )}
      {!semPrato && <ListaDePratos t={t} f={f} aoFiltrar={filtrar} aoAbrir={setPrato} />}
      {p && (
        <GavetaDoPrato
          p={p}
          t={t}
          aoFechar={() => setPrato(null)}
          aoMudarOPreco={(lugar, para) => setAberto({ qual: 'mudar', alvo: { prato: p.id, nome: p.nome, lugar, para } })}
          aoVoltar={() => p.volta && setAberto({ qual: 'voltar', alvo: { mudanca: p.volta.mudanca, pratos: [p.id], de: ID_DO_PRATO } })}
          aoVerEmProdutos={() => pagina.aoVerEmProdutos(p.nome)}
          aoReler={aoReler}
        />
      )}
      {aberto?.qual === 'mudar' && <MudarOPreco {...doPreco} alvo={aberto.alvo} />}
      {aberto?.qual === 'voltar' && <VoltarAoDeAntes {...doPreco} alvo={aberto.alvo} />}
      {aberto?.qual === 'reajuste' && <Reajuste {...doPreco} />}
      {aberto?.qual === 'mudados' && <PrecosMudados {...doPreco} />}
      {aberto?.qual === 'ajustes' && <GavetaDosAjustes aoSalvo={aoReler} aoFechar={fechar} voltarPara={ID_DA_LISTA} />}
    </>
  );
}
