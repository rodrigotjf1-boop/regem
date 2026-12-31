'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiVencimentos, type OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { CAIXAS_DO_GOVERNO } from '@/lib/governo';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Partes } from '@/components/ui/partes';
import { AjustesDosContratos } from './contratos/ajustes-dos-contratos';
import { ContratosDaLoja, TITULO_DOS_CONTRATOS } from './contratos/contratos';
import { usePortaDosContratos } from './contratos/porta';
import { AjustesDaFiscalizacao } from './fiscalizacao/ajustes-da-fiscalizacao';
import { Fiscalizacao, TITULO_DA_PARTE } from './fiscalizacao/fiscalizacao';
import { usePortaDoFiscal } from './fiscalizacao/porta';
import { AjustesDoGoverno } from './governo/ajustes-do-governo';
import { CaixasDoGoverno } from './governo/caixas';
import { DiarioDaJustica } from './governo/diario';
import { Carregando, NaoAbriu } from './governo/leitura';
import { SoDoPresidente } from './governo/pecas';
import { usePortaDoGoverno } from './governo/porta';
import { AjustesDoLeitor } from './leitor/ajustes-do-leitor';
import { ehId } from './partes';
import { PapeisEPrazos } from './vencimentos';

// VENCIMENTOS EM PARTES (protótipo `mockups/regem-certidoes-e-caixas.html`): "Papéis e prazos", com as certidões no meio dos papéis, "Caixas
// do governo" e "Diário da Justiça". Essas duas são só do presidente, e só com a frente ligada no servidor. Entre os papéis e elas entra a
// "Fiscalização" (`mockups/regem-quando-o-fiscal-chega.html`) e os "Contratos" (`mockups/regem-caixa-e-contratos.html`), do presidente e do
// gerente, cada uma com a peça dela ligada. Sem nenhuma delas, a tela é só a lista dos papéis, como sempre foi, e a faixa das partes nem aparece. A lista dos papéis nunca sai da tela por dentro: os filtros dela
// ficam enquanto a pessoa vai a outra parte ou aos ajustes.

type Parte = 'papeis' | 'contratos' | 'fiscalizacao' | 'caixas' | 'diario';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'papeis', label: 'Papéis e prazos' },
  { key: 'contratos', label: 'Contratos' },
  { key: 'fiscalizacao', label: 'Fiscalização' },
  { key: 'caixas', label: 'Caixas do governo' },
  { key: 'diario', label: 'Diário da Justiça' },
];
const TITULO: Record<Parte, string> = { papeis: 'venc-titulo', contratos: TITULO_DOS_CONTRATOS, fiscalizacao: TITULO_DA_PARTE, caixas: 'caixas-titulo', diario: 'diario-titulo' };
const VOLTAR: Record<Parte, string> = {
  papeis: 'Voltar aos papéis',
  contratos: 'Voltar aos contratos',
  fiscalizacao: 'Voltar à Fiscalização',
  caixas: 'Voltar às caixas',
  diario: 'Voltar ao Diário',
};
type Ajustes = 'leitor' | 'governo' | 'fiscal' | 'contratos';

interface Aberta { parte: Parte; abrir: string | null; visita: string | null; pasta: string | null }
/**
 * O "Ver" do Mister: `?parte=caixas&abrir=receita`, `?parte=diario&abrir=<id>`, `?parte=contratos&abrir=<id>` e `?parte=fiscalizacao&abrir=<id>` já abrem na gaveta, e
 * `?parte=fiscalizacao&visita=<id>`, na tela da visita que ainda não acabou. Com `&pasta=<id>`, na pasta do papel.
 */
function doEndereco(): Aberta {
  const q = new URLSearchParams(window.location.search);
  return { parte: PARTES.find((p) => p.key === q.get('parte'))?.key ?? 'papeis', abrir: q.get('abrir'), visita: q.get('visita'), pasta: q.get('pasta') };
}

/** As lojas, os tipos de papel e o leitor. A lista, as gavetas e os ajustes usam os mesmos. */
function useOpcoes() {
  const [opcoes, setOpcoes] = useState<OpcoesDeVencimentos | null>(null);
  const [erro, setErro] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  /** `calada`: a releitura depois de gravar. Se ela falhar, valem as opções que já estão na tela. */
  const carregar = useCallback(
    (calada = false) => {
      if (!calada) setErro(false);
      ler(
        () => apiVencimentos.opcoes(),
        (o) => setOpcoes(o),
        () => {
          if (!calada) setErro(true);
        },
      );
    },
    [ler],
  );
  useEffect(() => carregar(), [carregar]);
  return { opcoes, erro, carregar };
}

export function Vencimentos() {
  const { opcoes, erro, carregar } = useOpcoes();
  const { porta, tentar } = usePortaDoGoverno();
  const { porta: portaDoFiscal, tentar: tentarOFiscal } = usePortaDoFiscal();
  const { porta: portaDosContratos, tentar: tentarOsContratos } = usePortaDosContratos();
  const [{ parte, abrir, visita, pasta }, setAberta] = useState<Aberta>(doEndereco);
  const [ajustando, setAjustando] = useState<Ajustes | null>(null);
  const [vez, setVez] = useState(0);
  const [vezDosPapeis, setVezDosPapeis] = useState(0);

  const presidente = porta.tipo === 'ligada' && porta.presidente;
  const fiscal = portaDoFiscal.tipo === 'ligada' ? portaDoFiscal : null;
  const contratos = portaDosContratos.tipo === 'ligada' ? portaDosContratos : null;
  // Cada parte espera a resposta do servidor sobre ela. Desligada ou sem resposta, só há os papéis. Enquanto o servidor não responde, a parte que
  // o endereço pediu espera por ele.
  const daParte = parte === 'fiscalizacao' ? portaDoFiscal : parte === 'contratos' ? portaDosContratos : porta;
  const naTela: Parte | null = parte === 'papeis' || daParte.tipo === 'desligada' || daParte.tipo === 'erro' ? 'papeis' : daParte.tipo === 'lendo' ? null : parte;
  const temAParte: Record<Parte, boolean> = { papeis: true, contratos: !!contratos, fiscalizacao: !!fiscal, caixas: presidente, diario: presidente };
  const partes = PARTES.filter((p) => temAParte[p.key]);
  const ir = (para: Parte, oQueAbrir: string | null = null) => setAberta({ parte: para, abrir: oQueAbrir, visita: null, pasta: null });
  /** O auto de infração e o contrato são o mesmo papel nas duas partes: o que muda lá muda a lista dos papéis e a caixa do presidente. */
  const mudouUmPapel = () => {
    setVezDosPapeis((n) => n + 1);
    if (opcoes?.leitor) carregar(true);
  };
  const ajustar = (oQue: Ajustes) => {
    setAjustando(oQue);
    // Na volta, a gaveta que o endereço abriu não abre de novo.
    ir(parte);
  };
  const aosDoGoverno = () => ajustar('governo');
  const sairDosAjustes = () => {
    setAjustando(null);
    setTimeout(() => document.getElementById(TITULO[naTela ?? 'papeis'])?.focus(), 0);
  };

  return (
    <>
      {partes.length > 1 && !ajustando && (
        <div className="mb-4">
          <Partes partes={partes} ativa={naTela ?? parte} aoEscolher={(p) => ir(p)} rotulo="Partes de Vencimentos" />
        </div>
      )}
      {porta.tipo === 'erro' && !ajustando && (
        <div className="mb-4">
          <NaoAbriu tentar={tentar}>
            {porta.presidente ? 'Não consegui ver agora as certidões, as caixas do governo e o Diário da Justiça.' : 'Não consegui ver agora se há certidão liberada para você.'} Os papéis
            abaixo não dependem disso.
          </NaoAbriu>
        </div>
      )}
      {portaDoFiscal.tipo === 'erro' && !ajustando && (
        <div className="mb-4">
          <NaoAbriu tentar={tentarOFiscal}>Não consegui ver agora a Fiscalização. Os papéis abaixo não dependem disso.</NaoAbriu>
        </div>
      )}
      {portaDosContratos.tipo === 'erro' && !ajustando && (
        <div className="mb-4">
          <NaoAbriu tentar={tentarOsContratos}>Não consegui ver agora os contratos. As datas estão guardadas, e os papéis abaixo não dependem disso.</NaoAbriu>
        </div>
      )}
      <PapeisEPrazos
        opcoes={opcoes}
        erroOpcoes={erro}
        carregarOpcoes={carregar}
        governo={porta.tipo === 'ligada' ? { presidente } : null}
        vez={vez}
        vezDosPapeis={vezDosPapeis}
        aoAbrirNaFiscalizacao={fiscal?.presidente ? (id) => ir('fiscalizacao', id) : undefined}
        escondida={!!ajustando || naTela !== 'papeis'}
        aoAjustar={ajustar}
      />
      {!ajustando && naTela === null && <Carregando oQue="Abrindo…" />}
      {!ajustando && naTela === 'contratos' && contratos && (
        <ContratosDaLoja
          presidente={contratos.presidente}
          opcoes={opcoes}
          inicial={ehId(abrir) ? abrir : null}
          aoMudarPapel={mudouUmPapel}
          aoAjustar={() => ajustar('contratos')}
          aoIrAoAdvogado={presidente ? aosDoGoverno : undefined}
        />
      )}
      {!ajustando && naTela === 'fiscalizacao' && fiscal && (
        <Fiscalizacao
          presidente={fiscal.presidente}
          opcoes={opcoes}
          inicial={ehId(abrir) ? abrir : null}
          visitaInicial={ehId(visita) ? visita : null}
          pastaInicial={ehId(pasta) ? pasta : null}
          aoMudarPapel={mudouUmPapel}
          aoAjustar={() => ajustar('fiscal')}
          aoIrAoAdvogado={presidente ? aosDoGoverno : undefined}
        />
      )}
      {!ajustando && naTela === 'caixas' && (
        presidente ? (
          <CaixasDoGoverno inicial={CAIXAS_DO_GOVERNO.find((c) => c === abrir) ?? null} aoAjustar={aosDoGoverno} />
        ) : (
          <SoDoPresidente titulo="As caixas do governo ficam com o presidente" aoVoltar={() => ir('papeis')}>
            Você vê os papéis da sua loja em Papéis e prazos. Chegou papel do governo na loja? {levarAoPresidente(opcoes)}
          </SoDoPresidente>
        )
      )}
      {!ajustando && naTela === 'diario' && (
        presidente ? (
          <DiarioDaJustica inicial={ehId(abrir) ? abrir : null} aoAjustar={aosDoGoverno} aoVerACaixaDaJustica={() => ir('caixas', 'justica')} />
        ) : (
          <SoDoPresidente titulo="O Diário da Justiça fica com o presidente" aoVoltar={() => ir('papeis')}>
            Processo e publicação são da empresa. Recebeu um papel da Justiça na loja? {levarAoPresidente(opcoes)}
          </SoDoPresidente>
        )
      )}
      {ajustando === 'leitor' && (
        <AjustesDoLeitor
          aoVoltar={sairDosAjustes}
          aoSalvar={() => carregar(true)}
          outra={presidente ? { rotulo: 'Ajustes das certidões e das caixas', aoIr: aosDoGoverno } : undefined}
        />
      )}
      {ajustando === 'governo' && (
        <AjustesDoGoverno
          voltar={VOLTAR[parte]}
          aoVoltar={sairDosAjustes}
          aoSalvar={() => setVez((n) => n + 1)}
          outra={opcoes?.leitor ? { rotulo: 'Ajustes da leitura dos papéis', aoIr: () => ajustar('leitor') } : undefined}
        />
      )}
      {ajustando === 'contratos' && <AjustesDosContratos voltar={VOLTAR.contratos} aoVoltar={sairDosAjustes} />}
      {ajustando === 'fiscal' && <AjustesDaFiscalizacao voltar={VOLTAR.fiscalizacao} aoVoltar={sairDosAjustes} aoSalvar={mudouUmPapel} />}
    </>
  );
}

/** O Mister só leva o papel do gerente ao presidente com o leitor de documentos ligado e o ajuste dele em pé. */
const levarAoPresidente = (o: OpcoesDeVencimentos | null) =>
  o?.leitor?.mandaAoPresidente.length ? 'Mande a foto ao Mister: ele leva ao presidente.' : 'Mostre ao presidente no mesmo dia: o prazo pode já estar contando.';
