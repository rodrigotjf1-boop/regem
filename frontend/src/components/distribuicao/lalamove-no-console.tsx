'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { apiLalamoveNoConsole } from '@/lib/api-lalamove-no-console';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import {
  AMBIENTES, DO_AMBIENTE, SELO, chaveLimpa, comALoja, daChave, oQueElaDisse, oQueFalta, type Ambiente, type LojaNoConsole, type LojasNoConsole,
} from '@/lib/lalamove-no-console';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Confirmar } from './confirmar-no-console';

// Console da distribuição → aba "Entregador de fora" (EF3): a chave da Lalamove de cada loja. A conta na Lalamove é da loja, e a DMS guarda a chave aqui;
// quem liga o serviço é o presidente, nos ajustes da loja dele. A chave nunca volta do servidor: a tela só diz o final dela, quem guardou e quando.
// Diretoria e Técnico (o servidor confere o perfil).

const BOTAO = 'inline-flex min-h-10 items-center justify-center rounded-lg px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40';
const NEUTRO = `${BOTAO} border border-slate-600 text-slate-100 hover:bg-slate-800`;
const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const COR = { ok: 'bg-emerald-500/15 text-emerald-200', aviso: 'bg-amber-500/15 text-amber-200', neutro: 'bg-slate-700/60 text-slate-200' } as const;
const CAMPO = 'mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground';

export function LalamoveNoConsole() {
  const [dados, setDados] = useState<LojasNoConsole | null>(null);
  const [hoje, setHoje] = useState('');
  const [erro, setErro] = useState('');
  const [texto, setTexto] = useState('');
  const [busca, setBusca] = useState('');
  const [aviso, setAviso] = useState<{ texto: string; erro: boolean } | null>(null);
  const [guardar, setGuardar] = useState<LojaNoConsole | null>(null);
  const [tirar, setTirar] = useState<LojaNoConsole | null>(null);
  const [tirando, setTirando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro('');
    setHoje(hojeNaLoja());
    void ler(() => apiLalamoveNoConsole.lojas(busca), setDados, (e) => setErro(handleApiError(e, 'Tente de novo.')));
  }, [ler, busca]);
  useEffect(() => {
    carregar();
  }, [carregar]);

  /** O que o servidor respondeu entra na lista. Se a loja mudou no meio, o diálogo fecha e a lista se lê de novo. */
  const feito = (loja: LojaNoConsole, frase: string) => {
    ler.invalidar();
    setDados((d) => d && comALoja(d, loja));
    setAviso({ texto: frase, erro: false });
  };
  const mudou = (e: unknown) => {
    if (!(e instanceof ApiError) || e.code !== 'SITUACAO_MUDOU') return false;
    setAviso({ texto: e.message, erro: true });
    setGuardar(null);
    setTirar(null);
    carregar();
    return true;
  };
  const fecharTirar = useCallback(() => setTirar(null), []);
  async function tirarAChave(l: LojaNoConsole) {
    setTirando(true);
    try {
      const r = await apiLalamoveNoConsole.tirar(l.id, l.situacao);
      feito(r.loja, `A chave saiu de ${l.loja}. A Lalamove não aparece mais nesta loja.`);
      setTirar(null);
    } catch (e) {
      if (!mudou(e)) {
        setAviso({ texto: handleApiError(e, 'Não deu para tirar a chave agora. Tente de novo.'), erro: true });
        setTirar(null);
      }
    } finally {
      setTirando(false);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="console-lalamove-titulo">
      <div>
        <h2 id="console-lalamove-titulo" className="text-lg font-bold">
          Entregador de fora · Lalamove
        </h2>
        <p className="text-sm text-slate-300">
          A conta na Lalamove é de cada loja. Guarde aqui a chave dela: fica cifrada e nunca volta à tela. Depois, o presidente liga a Lalamove nos ajustes da loja.
        </p>
      </div>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setAviso(null);
          // A mesma busca de novo também lê: a lista pode ter mudado.
          if (texto.trim() === busca) carregar();
          else setBusca(texto.trim());
        }}
      >
        <label className="min-w-0 flex-1 basis-56 text-sm text-slate-300">
          Buscar loja ou empresa
          <input
            type="search"
            value={texto}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => setTexto(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 outline-none focus:border-amber-500"
          />
        </label>
        <button type="submit" className={NEUTRO}>
          Buscar
        </button>
      </form>

      {aviso && (
        <p className={`${CARTAO} text-sm ${aviso.erro ? 'text-red-300' : 'text-emerald-200'}`} role={aviso.erro ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="min-w-0 flex-1 basis-56 text-sm text-red-300">
            Não consegui ler as lojas. {erro} {dados ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={carregar}>
            Tentar de novo
          </button>
        </div>
      )}
      {!dados && !erro && (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando as lojas">
          {[0, 1].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" />
          ))}
        </div>
      )}

      {dados && (
        <>
          {!dados.ligado && (
            <p className={`${CARTAO} text-sm text-amber-200`}>O entregador de fora está desligado no servidor (ENTREGADOR_DE_FORA). Dá para guardar a chave, e as lojas ainda não veem nada.</p>
          )}
          <p className="text-sm text-slate-300" data-quantas>
            {dados.busca ? `Lojas com "${dados.busca}" no nome` : 'Lojas com a chave da Lalamove'}: {dados.lojas.length}
            {dados.lojas.length >= dados.noMaximo ? ' (mostro só estas; busque pelo nome para achar outra)' : ''}.
          </p>
          {dados.lojas.length === 0 && (
            <p className={`${CARTAO} text-center text-sm text-slate-300`}>
              {dados.busca ? 'Nenhuma loja com esse nome. Confira como ela está escrita.' : 'Nenhuma loja tem a chave da Lalamove. Busque a loja pelo nome para guardar a dela.'}
            </p>
          )}
          <ul className="space-y-2" aria-label="As lojas">
            {dados.lojas.map((l) => (
              <li key={l.id} className={`${CARTAO} space-y-2`} data-loja={l.loja}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 basis-48 break-words font-semibold text-slate-100">
                    {l.loja}
                    <span className="block text-xs font-normal text-slate-400">
                      {l.empresa}
                      {l.cidade ? ` · ${l.cidade}` : ''}
                    </span>
                  </p>
                  <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${COR[SELO[l.situacao].cor]}`}>{SELO[l.situacao].texto}</span>
                </div>
                {[daChave(l, hoje), oQueElaDisse(l), oQueFalta(l)].filter(Boolean).map((frase) => (
                  <p key={frase} className="break-words text-sm text-slate-300">
                    {frase}
                  </p>
                ))}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={NEUTRO} onClick={() => { setAviso(null); setGuardar(l); }} aria-label={`${l.situacao === 'sem_chave' ? 'Guardar' : 'Trocar'} a chave de ${l.loja}`}>
                    {l.situacao === 'sem_chave' ? 'Guardar a chave' : 'Trocar a chave'}
                  </button>
                  {l.situacao !== 'sem_chave' && (
                    <button type="button" className={NEUTRO} onClick={() => { setAviso(null); setTirar(l); }} aria-label={`Tirar a chave de ${l.loja}`}>
                      Tirar a chave
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {guardar && (
        <GuardarChave
          key={guardar.id}
          loja={guardar}
          aoFechar={() => setGuardar(null)}
          aoGuardar={(loja) => {
            feito(loja, loja.situacao === 'ligada' ? `Chave de ${loja.loja} trocada.` : `Chave de ${loja.loja} guardada. Falta o presidente ligar a Lalamove nos ajustes da loja.`);
            setGuardar(null);
          }}
          mudou={mudou}
        />
      )}
      {tirar && (
        <Confirmar
          titulo={`Tirar a chave de ${tirar.loja}?`}
          texto="A Lalamove some desta loja na hora, e para voltar é preciso guardar a chave de novo. A conta da loja na Lalamove não muda."
          acao={tirando ? 'Tirando…' : 'Tirar a chave'}
          ocupado={tirando}
          onConfirmar={() => void tirarAChave(tirar)}
          onFechar={fecharTirar}
        />
      )}
    </section>
  );
}

function GuardarChave({ loja, aoFechar, aoGuardar, mudou }: { loja: LojaNoConsole; aoFechar: () => void; aoGuardar: (l: LojaNoConsole) => void; mudou: (e: unknown) => boolean }) {
  const [chave, setChave] = useState('');
  const [segredo, setSegredo] = useState('');
  const [ambiente, setAmbiente] = useState<Ambiente | ''>('');
  const [erro, setErro] = useState('');
  const [guardando, setGuardando] = useState(false);
  const pronta = chaveLimpa({ chave, segredo, ambiente });
  async function enviar() {
    if (!pronta || guardando) return;
    setGuardando(true);
    setErro('');
    try {
      aoGuardar((await apiLalamoveNoConsole.guardar(loja.id, pronta, loja.situacao)).loja);
    } catch (e) {
      if (mudou(e)) return;
      setErro(handleApiError(e, 'Não deu para guardar agora. Tente de novo.'));
      setGuardando(false);
    }
  }
  return (
    <Dialogo
      titulo={`Chave da Lalamove, ${loja.loja}`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="guardar-lalamove" disabled={!pronta || guardando}>
            {guardando ? 'Conferindo…' : 'Conferir e guardar'}
          </Button>
        </>
      }
    >
      <form
        id="guardar-lalamove"
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
      >
        <p>As duas ficam no painel da Lalamove da loja, em Developers. Antes de guardar, eu pergunto à Lalamove se elas valem. Nenhuma corrida sai daqui.</p>
        <label className="block font-semibold">
          API Key
          <input type="text" value={chave} onChange={(e) => setChave(e.target.value)} autoComplete="off" spellCheck={false} maxLength={300} className={`${CAMPO} font-mono`} />
        </label>
        <label className="block font-semibold">
          API Secret
          <input type="password" value={segredo} onChange={(e) => setSegredo(e.target.value)} autoComplete="new-password" spellCheck={false} maxLength={300} className={`${CAMPO} font-mono`} />
        </label>
        <fieldset className="space-y-2">
          <legend className="font-semibold">De onde é esta chave?</legend>
          {AMBIENTES.map((a) => (
            <label key={a} className="flex min-h-10 items-center gap-2">
              <input type="radio" name="ambiente-da-lalamove" checked={ambiente === a} onChange={() => setAmbiente(a)} />
              {DO_AMBIENTE[a]}
            </label>
          ))}
        </fieldset>
        {erro && (
          <p role="alert" className="break-words font-semibold text-destructive">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
