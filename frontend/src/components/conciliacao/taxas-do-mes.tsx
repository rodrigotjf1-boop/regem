'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  celulaCobrado,
  celulaCombinado,
  comMaiuscula,
  conferidas,
  emLista,
  emReais,
  enderecoDasFormas,
  filtrarTaxas,
  fraseDaLeituraDasTaxas,
  LEGENDA_DAS_TAXAS,
  mesesDasTaxas,
  naLoja,
  nomeDoMes,
  resumoDasTaxas,
  SITUACOES_DA_TAXA,
  taxaDoRecebivel,
  TOM_DA_TAXA,
  type ItemDaTaxa,
  type SituacaoDaTaxa,
  type TaxasDoMes,
} from '@/lib/conciliacao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { ValeEMaquininha } from '@/components/lucro/taxas/vale-e-maquininha';
import { useLucroLigado } from '@/components/lucro/use-lucro-ligado';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2, type Coluna } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { quandoFoi } from './avisos-do-mes';
import { MudarOCombinado } from './dialogo-do-combinado';
import { GavetaDaTaxa } from './gaveta-da-taxa';
import { Duas } from './lista-dos-recebiveis';
import { OQueQuerDizer } from './o-que-quer-dizer';

// FINANCEIRO › FORMAS DE PAGAMENTO › TAXAS DO MÊS (protótipo `mockups/regem-conciliacao.html`, aba "Taxas"; CN-4 e CN-13): cada forma, em
// cada loja, com a taxa combinada, a cobrada e o que passou no mês. O presidente vê todas as lojas e muda o combinado com o PIN; o
// gerente vê a loja dele, e a taxa e os reais só com "Ver valores em R$": sem ela o servidor não os manda, e as colunas não existem.

type Filtro = { mes: string | null; loja: string };
type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; t: TaxasDoMes; filtro: Filtro; velha?: string };

const comValores = (): Coluna<ItemDaTaxa>[] => [
  { titulo: 'Forma', celula: (t) => <NomeComApoio nome={t.nome} apoio={`${t.loja} · ${t.quemCobra}`} /> },
  { titulo: 'Situação', celula: (t) => <SeloDaTaxa t={t} /> },
  { titulo: 'Combinado', celula: (t) => <Duas c={celulaCombinado(t)} /> },
  { titulo: 'Cobrado', celula: (t) => <Duas c={celulaCobrado(t)} /> },
  { titulo: 'Vendas conferidas', celula: (t) => <Duas c={{ valor: emReais(t.baseCentavos ?? 0), apoio: conferidas(t) ? null : 'não conferidas' }} /> },
  { titulo: 'A mais no mês', celula: (t) => <span className="whitespace-nowrap font-mono">{t.aMaisCentavos ? emReais(t.aMaisCentavos) : '—'}</span> },
];
const semValores = (): Coluna<ItemDaTaxa>[] => [
  { titulo: 'Forma', celula: (t) => <NomeComApoio nome={t.nome} apoio={t.loja} /> },
  { titulo: 'Quem cobra', celula: (t) => t.quemCobra },
  { titulo: 'Situação', celula: (t) => <SeloDaTaxa t={t} /> },
];
const SeloDaTaxa = ({ t }: { t: ItemDaTaxa }) => (
  <Selo tom={TOM_DA_TAXA[t.situacao]} quebrar>
    {t.situacaoRotulo}
  </Selo>
);

export function TaxasDoMesSecao({ inicial }: { /** "Ver a taxa", na conciliação, chega com o mês e o recebível. */ inicial: { mes: string | null; recebivel: string | null } }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [f, setF] = useState<Filtro>({ mes: inicial.mes, loja: '' });
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState<SituacaoDaTaxa | 'todas'>('todas');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(true);
  const [aberta, setAberta] = useState<string | null>(null);
  const [mudar, setMudar] = useState<{ item: ItemDaTaxa | null } | null>(null);
  const comVale = useLucroLigado() === true;
  const ler = useRef(soAMaisNova()).current;
  // As lojas da última leitura boa: os seletores continuam na tela quando uma leitura falha.
  const conhecida = useRef<TaxasDoMes | null>(null);
  const doEndereco = useRef(inicial.recebivel);

  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiConciliacao.taxas({ mes: f.mes, loja: f.loja }),
      (t) => {
        conhecida.current = t;
        setEstado({ tipo: 'pronto', t, filtro: f });
        const pedida = doEndereco.current && taxaDoRecebivel(t.itens, doEndereco.current);
        doEndereco.current = null;
        if (pedida) setAberta(pedida.chave);
      },
      (e) => {
        const msg = handleApiError(e, 'Não consegui abrir as taxas do mês agora. O combinado de cada forma continua guardado.');
        setEstado((antes) => (antes.tipo === 'pronto' && antes.filtro.mes === f.mes && antes.filtro.loja === f.loja ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
      () => setLendo(false),
    );
  }, [ler, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);
  const recarregar = () => {
    ler.invalidar();
    setVez((n) => n + 1);
  };
  const limpar = () => {
    setBusca('');
    setSituacao('todas');
  };

  const t = estado.tipo === 'pronto' ? estado.t : null;
  const base = t ?? conhecida.current;
  const hoje = base?.hoje ?? hojeNaLoja();
  const lojas = base?.lojas ?? [];
  const mes = f.mes ?? base?.mes ?? hoje.slice(0, 7);
  const item = t?.itens.find((x) => x.chave === aberta) ?? null;

  const seletores = (
    <div className={cn('grid w-full grid-cols-1 items-end gap-3 sm:w-auto', lojas.length > 0 && 'sm:grid-cols-2')}>
      <FiltroSelect id="taxas-mes" rotulo="Mês" opcoes={mesesDasTaxas(hoje, f.mes).map((m) => ({ v: m, rotulo: comMaiuscula(nomeDoMes(m, hoje)) }))} valor={mes} aoMudar={(m) => setF((a) => ({ ...a, mes: m }))} />
      {base && (base.podeMudar && lojas.length > 1 ? (
        <FiltroSelect id="taxas-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={f.loja} aoMudar={(loja) => setF((a) => ({ ...a, loja }))} />
      ) : lojas.length > 0 && (
        <p className="min-w-0 break-words py-2 text-sm font-semibold">{emLista(lojas.map((x) => x.nome))}</p>
      ))}
    </div>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as taxas…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <>
        {seletores}
        <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60 break-words">{estado.msg}</span>
          <Button type="button" variant="outline" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        </Card>
      </>
    );
  else {
    const x = estado.t;
    const { base: daBusca, vistos } = filtrarTaxas(x.itens, { busca, situacao });
    const quantas = (s: SituacaoDaTaxa) => daBusca.filter((i) => i.situacao === s).length;
    const opcoes = SITUACOES_DA_TAXA.filter((s) => quantas(s) > 0 || s === situacao);
    const rotulo = (s: SituacaoDaTaxa) => x.resumo.contagem.find((c) => c.situacao === s)?.rotulo ?? s;
    const resumo = resumoDasTaxas(x);
    const nenhumCombinado = x.podeMudar && !x.itens.some((i) => i.combinado);
    const daLoja = f.loja ? lojas.find((l) => l.id === f.loja) : undefined;
    corpo = (
      <div className={cn('space-y-4', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">{estado.velha} A tela é a da leitura de antes.</span>
            <Button type="button" variant="outline" size="sm" onClick={recarregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <p className={`min-w-0 flex-1 basis-72 break-words text-sm ${texto2}`} role="status">
            {fraseDaLeituraDasTaxas(x, (iso) => quandoFoi(iso, x.hoje)).join(' · ')}
          </p>
          {seletores}
        </div>
        {nenhumCombinado ? (
          <Card className="flex flex-col items-center gap-3 p-6 text-center text-sm">
            <b>Nenhuma taxa combinada ainda{daLoja && ` ${naLoja(daLoja.nome)}`}</b>
            <span className={`max-w-prose ${texto2}`}>
              Informe a taxa e o prazo que o contrato de cada forma diz. Sem o combinado, a conciliação mostra o que foi cobrado, sem dizer se está acima.
            </span>
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => setMudar({ item: null })}>
              Informar o primeiro combinado
            </Button>
          </Card>
        ) : (
          <Faixa tom={resumo.tom} titulo={resumo.titulo}>
            {resumo.texto}
          </Faixa>
        )}
        {x.itens.length > 0 ? (
          <section className="space-y-3" aria-labelledby="taxas-lista">
            <TituloLista id="taxas-lista" titulo={`Taxas de ${nomeDoMes(x.mes, x.hoje)}`} total={x.itens.length} mostrando={vistos.length} um="forma" varios="formas">
              {x.podeMudar && !nenhumCombinado && (
                <Button type="button" variant="outline" onClick={() => setMudar({ item: null })}>
                  Informar um combinado
                </Button>
              )}
            </TituloLista>
            <SituacoesContadas
              todas={{ rotulo: 'Todas', n: daBusca.length }}
              opcoes={opcoes.map((s) => ({ rotulo: rotulo(s), n: quantas(s), tom: TOM_DA_TAXA[s] === 'aviso' ? 'aviso' : undefined }))}
              valor={situacao === 'todas' ? -1 : opcoes.indexOf(situacao)}
              aoMudar={(i) => setSituacao(i < 0 ? 'todas' : opcoes[i])}
            />
            <Filtros>
              <FiltroBusca id="taxas-busca" valor={busca} aoMudar={setBusca} placeholder="Forma ou quem cobra" />
            </Filtros>
            {vistos.length === 0 ? (
              <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
                <b className="text-foreground">Nenhuma forma nesta situação</b>
                Mude a situação, a busca ou a loja.
                <Button type="button" variant="outline" size="sm" onClick={limpar}>
                  Limpar os filtros
                </Button>
              </Card>
            ) : (
              <ListaDados<ItemDaTaxa>
                key={x.veValores ? 'com-valores' : 'sem-valores'}
                legenda={`Taxas de ${nomeDoMes(x.mes, x.hoje)}`}
                linhas={vistos}
                chave={(i) => i.chave}
                nome={(i) => `${i.nome}, ${i.loja}`}
                colunas={x.veValores ? comValores() : semValores()}
                acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (i) => setAberta(i.chave), tom: 'primaria' }]}
              />
            )}
          </section>
        ) : (
          !nenhumCombinado && (
            <Card className={`p-8 text-center text-sm ${texto2}`}>
              <b className="block text-foreground">Nenhuma taxa em {nomeDoMes(x.mes, x.hoje)}</b>
              Quando houver venda no cartão, no Pix, no vale ou nos aplicativos, cada forma aparece aqui.
            </Card>
          )
        )}
        {!x.podeMudar && (
          <p className={`break-words text-sm ${texto2}`}>
            {x.veValores
              ? `Você vê ${lojas.length === 1 ? `a ${lojas[0].nome}` : 'as suas lojas'}. Mudar o combinado é do presidente.`
              : 'Sem "Ver valores em R$", o servidor não manda a taxa nem os valores: só a forma, quem cobra e a situação.'}
          </p>
        )}
        <OQueQuerDizer itens={LEGENDA_DAS_TAXAS.map((l) => ({ ...l, tom: TOM_DA_TAXA[l.situacao] }))} />
      </div>
    );
  }

  const doDialogo = {
    aoFechar: () => setMudar(null),
    aoFeito: () => {
      setMudar(null);
      recarregar();
    },
    aoReler: () => {
      setMudar(null);
      recarregar();
    },
  };
  // O vale lê por si, no mesmo mês e na mesma loja: espera só o mês de quando a tela abre, que quem diz é a primeira leitura daqui.
  const mesDoVale = f.mes ?? base?.mes ?? null;
  return (
    <div className="space-y-4">
      {corpo}
      {comVale && (mesDoVale || estado.tipo !== 'carregando') && (
        <ValeEMaquininha key={`${mesDoVale}:${f.loja}`} mes={mesDoVale} loja={f.loja} aoEscolherMes={(m) => setF((a) => ({ ...a, mes: m }))} />
      )}
      {t && item && (
        <GavetaDaTaxa
          key={`${t.mes}:${item.chave}`}
          t={t}
          item={item}
          aoFechar={() => {
            setAberta(null);
            if (window.location.search) window.history.replaceState(null, '', enderecoDasFormas('taxas'));
          }}
          aoMudarOCombinado={() => setMudar({ item })}
        />
      )}
      {t && mudar && <MudarOCombinado {...doDialogo} t={t} item={mudar.item} />}
    </div>
  );
}
