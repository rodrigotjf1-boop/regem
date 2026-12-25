'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  botoesDoRecebivel,
  enderecoDasFormas,
  nomeDoMes,
  PEDE_RELER,
  TOM_DA_FAIXA,
  TOM_DA_SITUACAO,
  type AcaoDoRecebivel,
  type Feito,
  type MarcaQueSeTira,
  type ParaTirar,
  type RecebivelAberto,
} from '@/lib/conciliacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { AConta, AProva, ATaxa, DeOndeVem, OQueAconteceu, OQueDaParaDesfazer, OQueExplica, ParaCasar } from './conta-do-recebivel';
import { DialogoDoRecebivelAberto, type DialogoDoRecebivel } from './dialogos-do-recebivel';

// A GAVETA DE UM RECEBÍVEL ("Abrir" na lista e em "O que pede você"; protótipo `mockups/regem-conciliacao.html`). Tudo sai pronto do
// servidor: aqui não se decide de novo o que cabe fazer. Depois de cada decisão ela lê de novo, no mês em que o recebível ficou.

export interface Alvo { mes: string; chave: string }

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; r: RecebivelAberto };

/** O botão do pé que abre um diálogo; "Ver a taxa" é um endereço, e "Ciente do prazo" se anota na hora. */
const DIALOGO: Partial<Record<AcaoDoRecebivel, Exclude<DialogoDoRecebivel['tipo'], 'casar' | 'desfazer'>>> = {
  aceitar: 'aceitar',
  reconhecer: 'reconhecer',
  nao_reconheco: 'nao_reconheco',
  contestar: 'contestar',
  perguntar: 'perguntar',
  classificar: 'classificar',
};

export function GavetaDoRecebivel({ alvo, mesDaLista, aoFechar, aoMudar, aoIr }: {
  alvo: Alvo;
  /** O mês que está na tela: quem chega por um endereço pode abrir um recebível de outro. */
  mesDaLista: string | null;
  aoFechar: () => void;
  /** Uma decisão foi gravada, ou algo mudou no meio: a lista e os meses precisam ser lidos de novo. */
  aoMudar: () => void;
  /** O recebível passou para outro mês: o do crédito com que ele foi casado. */
  aoIr: (a: Alvo) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [dialogo, setDialogo] = useState<DialogoDoRecebivel | null>(null);
  const [anotando, setAnotando] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const { mes, chave } = alvo;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiConciliacao.recebivel(mes, chave),
      (r) => setEstado({ tipo: 'pronto', r }),
      (e) =>
        setEstado(
          e instanceof ApiError && e.status === 404
            ? { tipo: 'fora', msg: handleApiError(e, 'Este recebível não está mais neste mês.') }
            : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir este recebível agora.') },
        ),
    );
  }, [mes, chave, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const r = estado.tipo === 'pronto' ? estado.r : null;

  const reler = () => {
    setDialogo(null);
    aoMudar();
    carregar();
  };
  const feito = (f: Feito) => {
    setDialogo(null);
    aoMudar();
    if (!f.chave) return aoFechar();
    if (f.mes === mes && f.chave === chave) return carregar();
    if (r && f.mes !== mes) toast.info(`O recebível agora está em ${nomeDoMes(f.mes, r.hoje)}: é o mês em que o dinheiro caiu.`, 9000);
    aoIr({ mes: f.mes, chave: f.chave });
  };
  const anotar = async (tipo: MarcaQueSeTira, tirar = false) => {
    if (anotando) return;
    setAnotando(true);
    try {
      const f = await apiConciliacao.anotar(alvo, tipo, tirar);
      toast.success(f.feito);
      feito(f);
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui anotar agora. Tente de novo.'), 9000);
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) reler();
    } finally {
      setAnotando(false);
    }
  };
  const tocar = (acao: AcaoDoRecebivel) => {
    if (acao === 'ciente') return void anotar('ciente_prazo');
    const tipo = DIALOGO[acao];
    if (tipo) setDialogo({ tipo });
  };
  const tirar = (x: ParaTirar) => {
    if (x.que === 'marca') return void anotar(x.tipo, true);
    setDialogo(x.que === 'golpe' ? { tipo: 'desmarcar' } : { tipo: 'desfazer', item: x });
  };

  const botoes = r ? botoesDoRecebivel(r) : [];
  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o recebível…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo !== 'pronto')
    corpo = (
      <div role="alert" className="space-y-3 text-sm">
        <p className="break-words">{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  else {
    const x = estado.r;
    corpo = (
      <div className="space-y-4" data-recebivel={x.linha.situacao}>
        <div className="space-y-2">
          {x.linha.detalhe && <p className="break-words text-sm">{x.linha.detalhe}</p>}
          <Selo tom={TOM_DA_SITUACAO[x.linha.situacao]} quebrar>
            {x.linha.situacaoRotulo}
          </Selo>
        </div>
        <Faixa tom={TOM_DA_FAIXA[x.faixa.tom]} titulo={x.faixa.titulo}>
          {x.faixa.texto}
        </Faixa>
        {!x.mesAberto && (
          <Faixa tom="info">
            O mês de {nomeDoMes(x.mes, x.hoje)} está fechado: este recebível é o que foi guardado. Para mudar, reabra o mês.
          </Faixa>
        )}
        {mesDaLista && mesDaLista !== x.mes && (
          <Faixa tom="info">
            Este recebível é de {nomeDoMes(x.mes, x.hoje)}; a tela está em {nomeDoMes(mesDaLista, x.hoje)}.
          </Faixa>
        )}
        <AConta r={x} />
        <OQueExplica r={x} />
        <ATaxa r={x} />
        <DeOndeVem r={x} />
        <AProva r={x} />
        <ParaCasar r={x} aoCasar={(credito) => setDialogo({ tipo: 'casar', credito })} />
        <OQueAconteceu r={x} />
        <OQueDaParaDesfazer r={x} ocupado={anotando} aoTirar={tirar} />
      </div>
    );
  }

  return (
    <>
      <Gaveta
        titulo={r ? `${r.linha.nome} · ${r.linha.loja}` : 'Recebível'}
        aoFechar={aoFechar}
        media
        fecharNoFundo
        rodape={
          <>
            {!botoes.some((b) => b.principal) && (
              <Button type="button" variant="outline" onClick={aoFechar}>
                Fechar
              </Button>
            )}
            {botoes.map((b) =>
              b.acao === 'ver_taxa' ? (
                <Link key={b.acao} href={enderecoDasFormas('taxas', { mes, recebivel: chave })} className={cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE)}>
                  {b.rotulo}
                </Link>
              ) : (
                <Button key={b.acao} type="button" variant={b.principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={anotando} onClick={() => tocar(b.acao)}>
                  {b.rotulo}
                </Button>
              ),
            )}
          </>
        }
      >
        {corpo}
      </Gaveta>
      {dialogo && r && <DialogoDoRecebivelAberto qual={dialogo} r={r} aoFechar={() => setDialogo(null)} aoFeito={feito} aoReler={reler} />}
    </>
  );
}
