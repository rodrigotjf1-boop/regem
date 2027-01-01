'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { diasAtrasNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';

// O USO DA IA no Console › Mister (D-AG-79): o detalhe técnico que saiu da tela da loja — o recurso, o modelo, as chamadas, as falhas, os tokens e o custo
// em dólar —, de uma empresa ou de todas, no período. Só números. Diretoria e Técnico (o servidor confere). O presidente lê em reais, pelo que foi feito,
// em Mister › IA e uso. Em cartões que quebram a linha: nenhuma barra de rolagem para o lado (V45).

type Empresa = { id: string; nome: string; chamadas: number; falhas: number; naChaveDelaUsd: number; naDaRegemUsd: number; semPreco: boolean };
type Item = {
  recurso: string;
  naTelaDaLoja: string;
  provedor: string;
  modelo: string;
  chave: 'empresa' | 'regem';
  chamadas: number;
  falhas: number;
  tokensEntrada: number;
  tokensEntradaDoCache: number;
  tokensSaida: number;
  custoUsd: number | null;
};
type Uso = {
  de: string;
  ate: string;
  empresa: string | null;
  precosLidosEm: string;
  total: { empresas: number; chamadas: number; falhas: number; naChaveDelasUsd: number; naDaRegemUsd: number };
  empresas: Empresa[];
  itens: Item[];
};

const CARTAO = 'rounded-xl border border-slate-800 bg-slate-900/40 p-4';
const BOTAO = 'min-h-10 rounded-md border border-slate-600 px-3 text-sm font-semibold text-slate-100 hover:bg-slate-800';
const CAMPO = 'mt-1 block min-h-10 w-full rounded-md border border-slate-600 bg-slate-950 px-3 text-sm text-slate-100';
const ATALHOS = [7, 30, 90] as const;
const inteiro = (v: number) => v.toLocaleString('pt-BR');
const plural = (n: number, um: string, mais: string) => `${inteiro(n)} ${n === 1 ? um : mais}`;
/** Abaixo de um centavo, com quatro casas: aqui o número pequeno interessa. */
const usd = (v: number) => `US$\u00a0${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 0.01 ? 4 : 2 })}`;
const dia = (iso: string) => iso.split('-').reverse().join('/');

export function UsoDaIaNoConsole() {
  // As datas entram depois do primeiro desenho da tela (V35).
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [empresa, setEmpresa] = useState<{ id: string; nome: string } | null>(null);
  const [dados, setDados] = useState<Uso | null>(null);
  const [erro, setErro] = useState('');
  const leitura = useRef(0);

  useEffect(() => {
    setAte(hojeNaLoja());
    setDe(diasAtrasNaLoja(6));
  }, []);

  const invertido = !!de && !!ate && de > ate;
  const carregar = useCallback(async () => {
    if (!de || !ate || de > ate) return;
    const vez = ++leitura.current;
    setErro('');
    try {
      const r = (await distApi.misterUsoDaIa(de, ate, empresa?.id)) as Uso;
      if (vez === leitura.current) setDados(r);
    } catch (e) {
      if (vez !== leitura.current) return;
      setDados(null);
      setErro(e instanceof Error ? e.message : 'Não consegui carregar o uso da IA.');
    }
  }, [de, ate, empresa?.id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const atalho = (dias: number) => {
    setAte(hojeNaLoja());
    setDe(diasAtrasNaLoja(dias - 1));
  };
  const marcado = (dias: number) => !!de && ate === hojeNaLoja() && de === diasAtrasNaLoja(dias - 1);
  // A empresa escolhida continua na lista mesmo sem uso no período novo.
  const lista = dados?.empresas ?? [];
  const opcoes = empresa && !lista.some((e) => e.id === empresa.id) ? [empresa, ...lista] : lista;

  return (
    <section className="space-y-3 border-t border-slate-800 pt-6" aria-labelledby="mister-uso-da-ia">
      <div>
        <h2 id="mister-uso-da-ia" className="text-sm font-semibold text-slate-100">
          Uso da IA
        </h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-300">
          O detalhe técnico de cada empresa: recurso, modelo, chamadas, falhas, tokens e o custo em dólar. Só números. O presidente vê o mesmo uso em reais, pelo que foi feito, em Mister › IA e uso.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Período do uso da IA">
          {ATALHOS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={marcado(d)}
              onClick={() => atalho(d)}
              className={`min-h-10 rounded-full border px-3 text-sm font-semibold ${marcado(d) ? 'border-amber-500 bg-amber-500 text-slate-950' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
            >
              {d} dias
            </button>
          ))}
        </div>
        <label className="w-full max-w-[10rem] text-xs font-semibold text-slate-300">
          De
          <input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} className={CAMPO} />
        </label>
        <label className="w-full max-w-[10rem] text-xs font-semibold text-slate-300">
          Até
          <input type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} className={CAMPO} />
        </label>
        <label className="w-full min-w-0 max-w-sm text-xs font-semibold text-slate-300">
          Empresa
          <select
            value={empresa?.id ?? ''}
            onChange={(e) => {
              const x = opcoes.find((o) => o.id === e.target.value);
              setEmpresa(x ? { id: x.id, nome: x.nome } : null);
            }}
            className={CAMPO}
          >
            <option value="">Todas as empresas</option>
            {opcoes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nome || 'Empresa sem nome'}
              </option>
            ))}
          </select>
        </label>
      </div>
      {invertido && (
        <p className="text-sm text-red-300" role="alert">
          A data inicial vem depois da final.
        </p>
      )}
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center gap-3 text-sm text-red-300`} role="alert">
          <span className="min-w-0 flex-1 basis-60">{erro}</span>
          <button type="button" className={BOTAO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!dados && !erro && !invertido && <p className="text-sm text-slate-400">Carregando…</p>}
      {dados && !invertido && <Resposta dados={dados} escolhida={empresa?.nome ?? ''} aoEscolher={(e) => setEmpresa({ id: e.id, nome: e.nome })} />}
    </section>
  );
}

function Resposta({ dados, escolhida, aoEscolher }: { dados: Uso; escolhida: string; aoEscolher: (e: Empresa) => void }) {
  const { total } = dados;
  // O nome é o da empresa DESTA resposta: enquanto a próxima chega, a lista ainda é a da anterior.
  const nome = dados.empresa ? dados.empresas.find((e) => e.id === dados.empresa)?.nome || escolhida || 'Esta empresa' : null;
  const periodo = `de ${dia(dados.de)} a ${dia(dados.ate)}`;
  return (
    <>
      <p className="text-sm text-slate-300" data-uso-total>
        {total.empresas === 0 ? (
          `Nenhuma empresa usou a IA ${periodo}.`
        ) : (
          <>
            {plural(total.empresas, 'empresa', 'empresas')} {periodo}: <span className="font-mono">{plural(total.chamadas, 'chamada', 'chamadas')}</span>,{' '}
            <span className="font-mono">{plural(total.falhas, 'falha', 'falhas')}</span> · na chave delas <strong className="font-mono text-slate-100">{usd(total.naChaveDelasUsd)}</strong> · na chave da Regem{' '}
            <strong className="font-mono text-slate-100">{usd(total.naDaRegemUsd)}</strong>
          </>
        )}
      </p>
      {!dados.empresa && dados.empresas.length > 0 && (
        <div className={CARTAO}>
          <h3 className="mb-2 text-sm font-semibold text-slate-100">Por empresa</h3>
          <ul className="divide-y divide-slate-800" data-uso-empresas>
            {dados.empresas.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm text-slate-300">
                <span className="min-w-0 flex-[1_1_220px] break-words text-slate-100">{e.nome || 'Empresa sem nome'}</span>
                <span className="font-mono">{plural(e.chamadas, 'chamada', 'chamadas')}</span>
                <span className="font-mono">{plural(e.falhas, 'falha', 'falhas')}</span>
                <span className="font-mono">{usd(e.naChaveDelaUsd)}</span>
                {e.naDaRegemUsd > 0 && <span>+ {usd(e.naDaRegemUsd)} na chave da Regem</span>}
                {e.semPreco && <span className="text-amber-200">uma parte sem preço</span>}
                <button type="button" className={BOTAO} aria-label={`Ver o detalhe de ${e.nome || 'empresa sem nome'}`} onClick={() => aoEscolher(e)}>
                  Ver o detalhe
                </button>
              </li>
            ))}
          </ul>
          {total.empresas > dados.empresas.length && (
            <p className="mt-2 text-xs text-slate-400">
              As {inteiro(dados.empresas.length)} que mais gastaram, de {inteiro(total.empresas)}. O total é o de todas.
            </p>
          )}
        </div>
      )}
      {dados.itens.length > 0 ? (
        <div className={CARTAO}>
          <h3 className="mb-2 break-words text-sm font-semibold text-slate-100">Por recurso e modelo · {nome ?? 'todas as empresas'}</h3>
          <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2" data-uso-itens>
            {dados.itens.map((i) => (
              <li key={`${i.recurso}|${i.provedor}|${i.modelo}|${i.chave}`} className="rounded-lg border border-slate-800 p-3">
                <p className="break-words font-mono text-sm font-semibold text-slate-100">{i.recurso}</p>
                <p className="mt-0.5 break-words text-xs text-slate-300">
                  Na loja: {i.naTelaDaLoja} · {i.modelo}
                  {i.chave === 'regem' && ' · na chave da Regem'}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3">
                  <Numero rotulo="Chamadas" valor={inteiro(i.chamadas)} />
                  <Numero rotulo="Falhas" valor={inteiro(i.falhas)} />
                  <Numero rotulo="Custo" valor={i.custoUsd === null ? 'sem preço' : usd(i.custoUsd)} />
                  <Numero rotulo="Tokens de entrada" valor={inteiro(i.tokensEntrada)} />
                  <Numero rotulo="Deles, do cache" valor={inteiro(i.tokensEntradaDoCache)} />
                  <Numero rotulo="Tokens de saída" valor={inteiro(i.tokensSaida)} />
                </dl>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        dados.empresa && <p className={`${CARTAO} text-center text-sm text-slate-400`}>{nome} não usou a IA {periodo}.</p>
      )}
      <p className="text-xs text-slate-400">Custo estimado pela tabela de preços lida em {dia(dados.precosLidosEm)}. A conta de verdade é a da empresa de IA.</p>
    </>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-400">{rotulo}</dt>
      <dd className="break-words font-mono text-sm text-slate-100">{valor}</dd>
    </div>
  );
}
