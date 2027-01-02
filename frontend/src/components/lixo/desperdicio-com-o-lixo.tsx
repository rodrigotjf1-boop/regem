'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { apiSobra } from '@/lib/api-o-lixo';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { CHAVE_DA_SOBRA, CHAVE_DO_LIXO } from '@/lib/o-lixo';
import { DesperdicioForm, DesperdicioSecao } from '@/components/estoque/desperdicio-secao';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Doacoes } from './doacoes';
import { OQueVaiParaOLixo } from './o-que-vai-para-o-lixo';
import { SobraDeHoje } from './sobra-de-hoje';

// ESTOQUE › DESPERDÍCIO EM PARTES, com a peça ligada (QP3, mig 673): a análise (`o_lixo` em `/modulos/meus`, do presidente e do gerente, só na
// nuvem), os registros de sempre e as doações; no alto, a pergunta do fim do dia (`sobra_do_dia`, também no computador do Regem na loja, pelo
// ajuste da empresa). Sem nenhuma das duas marcas, ou sem a resposta, a aba é a de sempre, e nada mais é pedido.

type Parte = 'lixo' | 'registros' | 'doacoes';
const NOME: Record<Parte, string> = { lixo: 'O que vai para o lixo', registros: 'Registros', doacoes: 'Doações' };
/** A pergunta abre na hora dela, e outra pessoa pode responder de outro aparelho: a tela acompanha enquanto está à vista. */
const RELER_A_CADA = 180_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
type DaAba = { itens: any[]; aoMudarEstoque: () => void; aoIrParaPedidos: () => void };

export function DesperdicioComOLixo({ itens, aoMudarEstoque, aoIrParaPedidos }: DaAba) {
  const [tem, setTem] = useState<{ lixo: boolean; sobra: boolean } | null>(null);
  useEffect(() => {
    let aberta = true;
    (api.modulosMeus() as Promise<Record<string, boolean> | null>).then(
      (m) => aberta && setTem({ lixo: !NO_SERVIDOR_DA_LOJA && m?.[CHAVE_DO_LIXO] === true, sobra: m?.[CHAVE_DA_SOBRA] === true }),
      () => aberta && setTem({ lixo: false, sobra: false }),
    );
    return () => {
      aberta = false;
    };
  }, []);
  if (!tem) return <SkeletonList rows={5} />;
  if (!tem.sobra) return <DesperdicioSecao itens={itens} aoMudarEstoque={aoMudarEstoque} />;
  return <EmPartes lixo={tem.lixo} itens={itens} aoMudarEstoque={aoMudarEstoque} aoIrParaPedidos={aoIrParaPedidos} />;
}

/** A parte que o endereço pede; sem pedido, a primeira. */
function parteDoEndereco(): Parte | null {
  const q = new URLSearchParams(window.location.search);
  const p = q.get('aba') === 'desperdicio' ? q.get('parte') : null;
  return p !== null && Object.keys(NOME).includes(p) ? (p as Parte) : null;
}

function EmPartes({ lixo, itens, aoMudarEstoque, aoIrParaPedidos }: DaAba & { lixo: boolean }) {
  const [vez, setVez] = useState(0);
  const [escolhida, setEscolhida] = useState<Parte | null>(parteDoEndereco);
  const [registrando, setRegistrando] = useState(false);
  const { l, carregar } = useLeitura(apiSobra.tela, vez, 'Não consegui ler a pergunta do fim do dia agora. O que já foi anotado continua guardado.');
  useEffect(() => lerComAbaVisivel(carregar, RELER_A_CADA), [carregar]);
  const sobra = l.tipo === 'ok' ? l.v : null;
  const partes: Parte[] = [...(lixo ? (['lixo'] as const) : []), 'registros', ...(sobra?.doar ? (['doacoes'] as const) : [])];
  const parte = escolhida && partes.includes(escolhida) ? escolhida : partes[0];
  const reler = () => setVez((v) => v + 1);
  const mudou = (noEstoque: boolean) => {
    reler();
    if (noEstoque) aoMudarEstoque();
  };
  return (
    <div className="space-y-6">
      {l.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
      )}
      {l.tipo === 'ok' && l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A pergunta abaixo é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {sobra && <SobraDeHoje lojas={sobra.lojas ?? []} aoMudar={mudou} aoAnotarOutro={() => setRegistrando(true)} />}
      {partes.length > 1 && (
        <Partes
          partes={partes.map((key) => ({ key, label: NOME[key] }))}
          ativa={parte}
          aoEscolher={(p) => {
            setEscolhida(p);
            window.history.replaceState(null, '', `/operacao?aba=desperdicio&parte=${p}`);
          }}
          rotulo="Partes do Desperdício"
        />
      )}
      {parte === 'lixo' && <OQueVaiParaOLixo vez={vez} aoMudar={() => mudou(true)} aoRegistrar={() => setRegistrando(true)} aoMudarPedido={aoIrParaPedidos} />}
      {parte === 'registros' && <DesperdicioSecao itens={itens} aoMudarEstoque={() => mudou(true)} reler={vez} />}
      {parte === 'doacoes' && (
        <Doacoes
          produtos={itens.map((i) => ({ id: String(i.id), nome: String(i.nome), loja: i.unidadeId ?? null }))}
          vez={vez}
          aoMudar={() => mudou(true)}
        />
      )}
      {registrando && (
        <DesperdicioForm
          itens={itens}
          aoFechar={() => setRegistrando(false)}
          aoSalvar={() => {
            setRegistrando(false);
            mudou(true);
          }}
        />
      )}
    </div>
  );
}
