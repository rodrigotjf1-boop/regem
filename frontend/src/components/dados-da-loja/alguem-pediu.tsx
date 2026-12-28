'use client';

import { useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { mascaraTelefone } from '@/lib/br';
import {
  corpoDoPedido, DIAS_DA_LEI, faltaNoPedido, GUARDA_MAX, guardaDaLoja, O_QUE_QUER, pedeCadastro, pedidoEmBranco, POR_ONDE_PEDIU, primeiroDia, QUEM_PEDIU, soNumeros,
  type FormDoPedido, type GuardaDoGravador, type LojaNaTela,
} from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { BuscaDaEquipe, JaTemIgual, pedidoIgual, type PedidoIgual } from './dialogos-da-loja';
import { Campo, CampoDoDia, Escolhas, ligado, recadoDoPe, useEnvio, type DoDialogo } from './pecas';

const SELECIONA = 'flex h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

const FORMULARIO = 'dados-novo';

/** "Alguém pediu": quem está na loja anota, e o prazo conta do dia em que a pessoa pediu. Nenhum campo pede documento. */
export function AlguemPediu({
  presidente,
  lojas,
  guarda,
  hoje,
  oferecerCardapio,
  aoAbrir,
  aoFechar,
  aoMudar,
}: DoDialogo & {
  presidente: boolean;
  lojas: readonly LojaNaTela[];
  guarda: readonly GuardaDoGravador[];
  hoje: string;
  oferecerCardapio: boolean;
  /** Abre um pedido na gaveta dele. Só o presidente abre. */
  aoAbrir: (id: string) => void;
}) {
  const [f, setF] = useState<FormDoPedido>(() => pedidoEmBranco(lojas, guarda, hoje));
  // Uma chave por formulário aberto: o toque repetido devolve o pedido já guardado, em vez de anotar outro.
  const [chave] = useState(uuid);
  const [tentou, setTentou] = useState(false);
  const [igual, setIgual] = useState<PedidoIgual | null>(null);
  const envio = useEnvio({ aoFechar, aoMudar });
  const mudar = (campos: Partial<FormDoPedido>) => {
    setIgual(null);
    setF((a) => ({ ...a, ...campos }));
  };

  const hojeLa = lojas.find((l) => l.id === f.lojaId)?.hoje ?? hoje;
  const falta = faltaNoPedido(f, hojeLa);
  const erro = tentou ? falta : {};
  const recado = recadoDoPe(erro, envio.erro);
  const cadastro = pedeCadastro(f);
  const daEquipe = f.quem === 'equipe' && presidente;

  const guardar = () => {
    setTentou(true);
    setIgual(null);
    if (Object.keys(falta).length) return envio.setErro('');
    void envio.mandar(
      () => apiDados.criar(corpoDoPedido(f, chave)),
      (r) => {
        aoMudar();
        aoFechar();
        if (presidente && cadastro && r.achou === false) {
          toast.comAcao('info', 'Guardado, e o prazo já está contando. Falta achar o cadastro.', { rotulo: 'Abrir', aoClicar: () => aoAbrir(r.id) });
        } else toast.success('Guardado. O prazo já está contando.');
      },
      (e) => {
        if (e.code === 'CHAVE_USADA') {
          toast.error(handleApiError(e), 9000);
          aoMudar();
          aoFechar();
          return true;
        }
        const aberto = pedidoIgual(e);
        setIgual(aberto);
        return !!aberto;
      },
    );
  };

  return (
    <Gaveta
      titulo="Alguém pediu"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={FORMULARIO} className={BOTAO_DO_PE} disabled={envio.enviando}>
            {envio.enviando ? 'Um instante…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <form
        id={FORMULARIO}
        className="space-y-4 text-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar();
        }}
      >
        <Campo id="dados-nome" rotulo="Nome da pessoa" erro={erro.nome}>
          <Input id="dados-nome" value={f.nome} maxLength={120} autoComplete="off" onChange={(e) => mudar({ nome: e.target.value })} {...ligado('dados-nome', { erro: erro.nome })} />
        </Campo>
        <Campo id="dados-quem" rotulo="Ela é">
          <select id="dados-quem" className={SELECIONA} value={f.quem} onChange={(e) => mudar({ quem: e.target.value as FormDoPedido['quem'], pessoa: null })}>
            {QUEM_PEDIU.map((x) => (
              <option key={x.v} value={x.v}>
                {x.rotulo}
              </option>
            ))}
          </select>
        </Campo>
        <Escolhas legenda="O que ela quer" opcoes={O_QUE_QUER} valor={f.quer} aoMudar={(quer) => mudar({ quer })} />
        {oferecerCardapio && f.quem === 'cliente' && f.quer === 'apagar' && (
          <Faixa tom="info" titulo="Antes, conte que dá para apagar sozinho">
            No cardápio digital, em &quot;Sua conta&quot;, na aba &quot;Perfil&quot;, o botão &quot;Excluir conta&quot; apaga na hora. Se a pessoa não quiser, guarde o pedido aqui.
          </Faixa>
        )}
        {cadastro &&
          (daEquipe ? (
            <BuscaDaEquipe id="dados-equipe" pessoa={f.pessoa} aoEscolher={(pessoa) => mudar({ pessoa, ...(pessoa && !f.nome.trim() ? { nome: pessoa.nome } : {}) })} />
          ) : (
            <Campo id="dados-telefone" rotulo="Telefone que está no cadastro, se souber" dica="Serve só para achar o cadastro. O pedido não guarda o número." erro={erro.telefone}>
              <Input
                id="dados-telefone"
                className="max-w-60"
                inputMode="tel"
                autoComplete="off"
                placeholder="(11) 90000-0000"
                value={f.telefone}
                onChange={(e) => mudar({ telefone: mascaraTelefone(e.target.value) })}
                {...ligado('dados-telefone', { dica: true, erro: erro.telefone })}
              />
            </Campo>
          ))}
        {f.quer === 'gravacao' && (
          <fieldset className="min-w-0 space-y-4 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-semibold">A gravação</legend>
            <CampoDoDia id="dados-gravado" rotulo="Dia" valor={f.gravadoDia} aoMudar={(gravadoDia) => mudar({ gravadoDia })} de={primeiroDia(hojeLa)} ate={f.dia || hojeLa} erro={erro.gravadoDia} />
            <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2">
              <Campo id="dados-das" rotulo="Das" erro={erro.gravadoDe}>
                <Input id="dados-das" type="time" value={f.gravadoDe} onChange={(e) => mudar({ gravadoDe: e.target.value })} {...ligado('dados-das', { erro: erro.gravadoDe })} />
              </Campo>
              <Campo id="dados-ate" rotulo="Até">
                <Input id="dados-ate" type="time" value={f.gravadoAte} onChange={(e) => mudar({ gravadoAte: e.target.value })} />
              </Campo>
            </div>
            <Campo id="dados-onde" rotulo="Qual câmera" dica="Salão, caixa, entrada." erro={erro.gravadoOnde}>
              <Input id="dados-onde" value={f.gravadoOnde} maxLength={60} autoComplete="off" onChange={(e) => mudar({ gravadoOnde: e.target.value })} {...ligado('dados-onde', { dica: true, erro: erro.gravadoOnde })} />
            </Campo>
            {f.guardaRegistrada ? (
              <Faixa tom="info">
                O gravador desta loja guarda {f.guardaDias} dias, como está em Câmeras. É esse dia que manda no prazo: depois dele, a gravação some.
              </Faixa>
            ) : (
              <Campo id="dados-guarda" rotulo="Por quantos dias o gravador guarda" dica="É esse dia que manda no prazo: depois dele, a gravação some." erro={erro.guardaDias}>
                <Input
                  id="dados-guarda"
                  className="max-w-28"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={String(GUARDA_MAX).length}
                  value={f.guardaDias}
                  onChange={(e) => mudar({ guardaDias: soNumeros(e.target.value, 3) })}
                  {...ligado('dados-guarda', { dica: true, erro: erro.guardaDias })}
                />
              </Campo>
            )}
          </fieldset>
        )}
        <Campo id="dados-por-onde" rotulo="Por onde pediu">
          <select id="dados-por-onde" className={SELECIONA} value={f.porOnde} onChange={(e) => mudar({ porOnde: e.target.value as FormDoPedido['porOnde'] })}>
            {POR_ONDE_PEDIU.map((x) => (
              <option key={x.v} value={x.v}>
                {x.rotulo}
              </option>
            ))}
          </select>
        </Campo>
        {lojas.length > 1 && (
          <Campo id="dados-loja" rotulo="Loja" erro={erro.lojaId}>
            <select
              id="dados-loja"
              className={SELECIONA}
              value={f.lojaId}
              onChange={(e) => mudar({ lojaId: e.target.value, ...guardaDaLoja(guarda, e.target.value) })}
              {...ligado('dados-loja', { erro: erro.lojaId })}
            >
              <option value="">Escolha a loja</option>
              {lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <CampoDoDia
          id="dados-dia"
          rotulo="Pediu em"
          valor={f.dia}
          aoMudar={(dia) => mudar({ dia })}
          de={primeiroDia(hojeLa)}
          ate={hojeLa}
          dica={f.quer === 'gravacao' ? undefined : `Os ${DIAS_DA_LEI} dias contam desse dia.`}
          erro={erro.dia}
        />
        <p className={`text-xs ${texto2}`}>Não peça foto de documento.</p>
        {igual && <JaTemIgual igual={igual} aoAbrir={aoAbrir} />}
        {recado && (
          <Faixa tom="critico" aoVivo>
            {recado}
          </Faixa>
        )}
      </form>
    </Gaveta>
  );
}
