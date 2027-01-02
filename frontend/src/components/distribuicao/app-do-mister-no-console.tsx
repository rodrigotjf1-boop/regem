'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAppNoConsole, desdeQuando, quandoFalado, usoDaEmpresa, type AppNoConsole, type EmpresaNoConsole } from '@/lib/app-do-mister';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Confirmar } from './confirmar-no-console';

// Console da distribuição → aba "App do Mister" (App F1, mig 674; protótipo `mockups/regem-mister-app.html`, 12.7): liberar o aplicativo para cada
// empresa e ver quantas pessoas usam. Só contagens: nem o nome de quem usa, nem o número, nem o celular, nem o que foi dito. Da resposta denunciada,
// a empresa, o dia e o motivo que a pessoa escreveu. Só a Diretoria (o servidor confere o perfil).

const BOTAO = 'inline-flex min-h-10 items-center justify-center rounded-lg px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40';
const NEUTRO = `${BOTAO} border border-slate-600 text-slate-100 hover:bg-slate-800`;
const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';

export function AppDoMisterNoConsole() {
  const [dados, setDados] = useState<AppNoConsole | null>(null);
  const [erro, setErro] = useState('');
  const [texto, setTexto] = useState('');
  const [busca, setBusca] = useState('');
  const [aviso, setAviso] = useState<{ texto: string; erro: boolean } | null>(null);
  const [mudar, setMudar] = useState<EmpresaNoConsole | null>(null);
  const [mudando, setMudando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro('');
    void ler(() => apiAppNoConsole.tela(busca), setDados, (e) => setErro(handleApiError(e, 'Tente de novo.')));
  }, [ler, busca]);
  useEffect(() => {
    carregar();
  }, [carregar]);
  const fechar = useCallback(() => setMudar(null), []);

  async function liberar(e: EmpresaNoConsole) {
    setMudando(true);
    try {
      const { empresa } = await apiAppNoConsole.liberar(e.id, !e.liberado, e.liberado);
      ler.invalidar();
      setDados((d) => d && { ...d, empresas: d.empresas.map((x) => (x.id === empresa.id ? empresa : x)) });
      setAviso({
        texto: empresa.liberado ? `${empresa.nome} está com o aplicativo. Quem já tem o WhatsApp ligado ao Mister pode entrar.` : `${empresa.nome} está sem o aplicativo. Os celulares deixam de abrir.`,
        erro: false,
      });
    } catch (x) {
      setAviso({ texto: handleApiError(x, 'Não deu para mudar agora. Tente de novo.'), erro: true });
      if (x instanceof ApiError && x.status === 409) carregar();
    } finally {
      setMudando(false);
      setMudar(null);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="console-app-mister-titulo">
      <div>
        <h2 id="console-app-mister-titulo" className="text-lg font-bold">
          App do Mister
        </h2>
        <p className="text-sm text-slate-300">
          Cada empresa só abre o aplicativo depois de liberada aqui. Entra quem é presidente ou gerente e já tem o WhatsApp ligado ao Mister, com o que já podia ver.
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
          Buscar empresa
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
        <p className={`${CARTAO} break-words text-sm ${aviso.erro ? 'text-red-300' : 'text-emerald-200'}`} role={aviso.erro ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="min-w-0 flex-1 basis-56 text-sm text-red-300">
            Não consegui ler as empresas. {erro} {dados ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={carregar}>
            Tentar de novo
          </button>
        </div>
      )}
      {!dados && !erro && (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando as empresas">
          {[0, 1].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" />
          ))}
        </div>
      )}

      {dados && (
        <>
          {!dados.ligado && (
            <p className={`${CARTAO} text-sm text-amber-200`}>O aplicativo está desligado no servidor (APP_DO_MISTER). Dá para liberar as empresas, e ninguém entra até ligar.</p>
          )}
          <p className="text-sm text-slate-300" data-quantas>
            {dados.busca ? `Empresas com "${dados.busca}" no nome` : 'Empresas com o aplicativo'}: {dados.empresas.length}
            {dados.empresas.length >= dados.noMaximo ? ' (mostro só estas; busque pelo nome para achar outra)' : ''}.
          </p>
          {dados.empresas.length === 0 && (
            <p className={`${CARTAO} text-center text-sm text-slate-300`}>
              {dados.busca ? 'Nenhuma empresa com esse nome. Confira como ela está escrita.' : 'Nenhuma empresa tem o aplicativo. Busque a empresa pelo nome para liberar.'}
            </p>
          )}
          <ul className="space-y-2" aria-label="As empresas">
            {dados.empresas.map((e) => (
              <li key={e.id} className={`${CARTAO} flex flex-wrap items-center justify-between gap-x-4 gap-y-3`} data-empresa={e.nome}>
                <div className="min-w-0 flex-1 basis-64">
                  <p className="break-words font-semibold text-slate-100">
                    {e.nome}{' '}
                    <span className={`ml-1 inline-flex rounded-full px-2.5 py-0.5 align-middle text-xs font-semibold ${e.liberado ? 'bg-emerald-500/15 text-emerald-200' : 'bg-slate-700/60 text-slate-200'}`}>
                      {e.liberado ? 'com o aplicativo' : 'sem o aplicativo'}
                    </span>
                  </p>
                  <p className="break-words text-sm text-slate-300">{[usoDaEmpresa(e), desdeQuando(e)].filter(Boolean).join(' ')}</p>
                </div>
                <button
                  type="button"
                  className={NEUTRO}
                  aria-label={e.liberado ? `Tirar o aplicativo de ${e.nome}` : `Liberar o aplicativo para ${e.nome}`}
                  onClick={() => {
                    setAviso(null);
                    setMudar(e);
                  }}
                >
                  {e.liberado ? 'Tirar' : 'Liberar'}
                </button>
              </li>
            ))}
          </ul>

          <div className="space-y-2">
            <h3 className="font-semibold text-slate-100">Respostas denunciadas</h3>
            {dados.denuncias.length === 0 ? (
              <p className="text-sm text-slate-300">Nenhuma até agora. Quando alguém tocar em &quot;Denunciar&quot; no aplicativo, a empresa, o dia e o motivo aparecem aqui.</p>
            ) : (
              <ul className="space-y-2" aria-label="As respostas denunciadas">
                {dados.denuncias.map((d) => (
                  <li key={d.id} className={`${CARTAO} text-sm`}>
                    <p className="break-words font-semibold text-slate-100">
                      {d.empresa} <span className="font-normal text-slate-400">{quandoFalado(d.em)}</span>
                    </p>
                    <p className="break-words text-slate-300">{d.motivo || 'Sem motivo escrito.'}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {mudar && (
        <Confirmar
          titulo={mudar.liberado ? `Tirar o aplicativo de ${mudar.nome}?` : `Liberar o aplicativo para ${mudar.nome}?`}
          texto={
            mudar.liberado
              ? 'Os celulares desta empresa deixam de abrir o aplicativo na hora. Nada é apagado: liberando de novo, eles voltam. O Mister no WhatsApp continua igual.'
              : 'O presidente e os gerentes que já têm o WhatsApp ligado ao Mister passam a poder entrar, cada um com o que já podia ver.'
          }
          acao={mudando ? 'Mudando…' : mudar.liberado ? 'Tirar o aplicativo' : 'Liberar'}
          ocupado={mudando}
          onConfirmar={() => void liberar(mudar)}
          onFechar={fechar}
        />
      )}
    </section>
  );
}
