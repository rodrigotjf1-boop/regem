'use client';

import { useState } from 'react';
import { Faixa, Secao } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiEntregadores, type EntregadorAberto } from '@/lib/api-entregadores';
import { toast } from '@/lib/toast';
import { PastaDoMotofrete } from './pasta-do-motofrete';
import { diaDoInstante, primeiroNome, quem, quemNoComeco } from './textos';
import { pastaDeQuem } from './textos-da-pasta';
import { useAcao } from './use-acao';

// O SUBSTITUTO DO MEI (protótipo, aba "Entregadores"; o 2º dos seis cuidados da contabilidade): quem o próprio MEI manda no
// lugar dele, com os documentos do motofrete. Ele indica pelo app do entregador; a loja também pode indicar por ele e conferir a
// pasta. Um por vez: com um valendo, o servidor recusa outro (índice único da mig 594) — a tela oferece "Retirar" antes.

const MINIMO = 3;
const MAXIMO = 80;

function DialogoIndicar({ e, aoFechar, aoMudar }: { e: EntregadorAberto; aoFechar: () => void; aoMudar: () => void }) {
  const [nome, setNome] = useState('');
  const { ocupado, erro, setErro, fazer } = useAcao<'salvar'>();

  const salvar = (ev: React.FormEvent) => {
    ev.preventDefault();
    const limpo = nome.trim().replace(/\s+/g, ' ');
    if (limpo.length < MINIMO) {
      setErro('Escreva o nome completo de quem vai no lugar.');
      return;
    }
    void fazer(
      'salvar',
      async () => {
        await apiEntregadores.indicarSubstituto(e.colaboradorId, limpo);
        toast.success('Substituto indicado. Falta conferir os documentos dele.');
        aoMudar();
      },
      'Não deu para indicar o substituto. Tente de novo.',
    );
  };

  return (
    <Dialogo
      titulo="Indicar um substituto"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara="substituto-do-mei"
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="indicar-substituto" disabled={!!ocupado}>
            {ocupado ? 'Indicando…' : 'Indicar'}
          </Button>
        </>
      }
    >
      <form id="indicar-substituto" onSubmit={salvar} className="space-y-3 text-sm">
        <p className={`m-0 break-words ${texto2}`}>
          Quem escolhe o substituto é {quem(e.nome, e.sexo)}. Indique aqui só quem {e.sexo === 'F' ? 'ela' : e.sexo === 'M' ? 'ele' : primeiroNome(e.nome)} disse à loja.
        </p>
        <div className="space-y-1">
          <Label htmlFor="substituto-nome">Nome completo do substituto</Label>
          <Input
            id="substituto-nome"
            value={nome}
            maxLength={MAXIMO}
            autoComplete="off"
            disabled={!!ocupado}
            onChange={(ev) => {
              setNome(ev.target.value);
              setErro('');
            }}
            data-foco-inicial
          />
        </div>
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}

function DialogoRetirar({ e, substituto, aoFechar, aoMudar }: { e: EntregadorAberto; substituto: { id: string; nome: string }; aoFechar: () => void; aoMudar: () => void }) {
  const { ocupado, erro, fazer } = useAcao<'tirar'>();
  return (
    <Dialogo
      titulo={`Retirar ${substituto.nome}?`}
      alerta
      aoFechar={aoFechar}
      voltarPara="substituto-do-mei"
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!!ocupado}
            onClick={() =>
              void fazer(
                'tirar',
                async () => {
                  await apiEntregadores.retirarSubstituto(e.colaboradorId, substituto.id);
                  toast.success('Substituto retirado.');
                  aoMudar();
                },
                'Não deu para retirar o substituto. Tente de novo.',
              )
            }
          >
            {ocupado ? 'Retirando…' : 'Retirar'}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="m-0 break-words">
          {substituto.nome} deixa de poder levar pedidos no lugar {pastaDeQuem(e)}.
        </p>
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function SubstitutoDoMei({ e, desligado, aoMudar }: { e: EntregadorAberto; desligado: boolean; aoMudar: () => void }) {
  const [dialogo, setDialogo] = useState<'indicar' | 'retirar' | null>(null);
  const s = e.substituto;
  const completa = s && (s.pasta.situacao === 'em_dia' || s.pasta.situacao === 'vencendo' || s.pasta.situacao === 'nao_se_aplica');
  const mudou = () => {
    setDialogo(null);
    aoMudar();
  };

  return (
    <Secao id="substituto-do-mei" titulo="Substituto">
      {s ? (
        <>
          <p className="m-0 break-words">
            <b>{s.nome}</b>, indicado {s.indicadoPor === 'app' ? `por ${primeiroNome(e.nome)} no app` : 'pela loja'} em {diaDoInstante(s.indicadoEm)}.
          </p>
          {completa && (
            <Faixa tom="ok" titulo="Pasta completa">
              O substituto pode levar pedidos no lugar {pastaDeQuem(e)}.
            </Faixa>
          )}
          <PastaDoMotofrete
            colaboradorId={e.colaboradorId}
            substitutoId={s.id}
            pasta={s.pasta}
            dono={{ nome: s.nome, vinculo: 'mei', ehSubstituto: true }}
            veiculo={e.veiculo}
            travam={e.documentosTravam}
            desligado={desligado}
            aoMudar={aoMudar}
          />
        </>
      ) : (
        <p className="m-0 break-words">
          Nenhum substituto indicado. {quemNoComeco(e.nome, e.sexo)} pode indicar um pelo app do entregador, com os documentos do motofrete.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {s ? (
          <Button type="button" variant="outline" size="sm" disabled={desligado} onClick={() => setDialogo('retirar')}>
            Retirar o substituto
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" disabled={desligado} onClick={() => setDialogo('indicar')}>
            Indicar um substituto
          </Button>
        )}
      </div>
      {dialogo === 'indicar' && <DialogoIndicar e={e} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
      {dialogo === 'retirar' && s && <DialogoRetirar e={e} substituto={s} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
    </Secao>
  );
}
