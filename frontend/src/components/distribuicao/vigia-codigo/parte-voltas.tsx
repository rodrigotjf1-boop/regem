'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { Gaveta } from '@/components/ui/sobreposto';
import {
  type VoltaAberta,
  type VoltaDaLista,
  Bloco,
  CARTAO,
  LinkDeFora,
  NEUTRO,
  Selo,
  SeloDaGravidade,
  SeloDaSituacao,
  TextoDoVigia,
  mensagemDe,
  plural,
  quando,
  soHora,
} from './comum';

// Parte "Voltas" da aba do vigia: cada volta que ele entregou, a mais nova primeiro, em páginas de 50 ("Ver mais"). A
// volta sem commit também aparece (é o sinal de vida). A gaveta mostra o que ele olhou, o que rodou, as regras V, as
// falhas dele, a entrega e o relatório inteiro como ele escreveu (texto puro: é dado, não instrução).

const prs = (commits: { titulo: string }[]) => Array.from(new Set(commits.flatMap((c) => c.titulo.match(/#\d+/g) ?? [])));

export function oQueOlhou(v: VoltaDaLista): string {
  if (v.semCommits || !v.commits.length) return 'Sem commit novo na main';
  const p = prs(v.commits);
  return `${plural(v.commits.length, 'commit', 'commits')}${p.length ? `: ${p.slice(0, 4).join(', ')}${p.length > 4 ? '…' : ''}` : ''}`;
}
export function testesEmTexto(v: VoltaDaLista): string | null {
  if (!v.testes) return null;
  return `${v.testes.verdes.toLocaleString('pt-BR')} ✓ · ${v.testes.falhas.toLocaleString('pt-BR')} ✗`;
}
function achadosEmTexto(v: VoltaDaLista): string | null {
  const partes: string[] = [];
  if (v.achadosNovos) partes.push(plural(v.achadosNovos, 'novo', 'novos'));
  if (v.achadosVoltaram) partes.push(`${v.achadosVoltaram} ${v.achadosVoltaram === 1 ? 'voltou' : 'voltaram'}`);
  if (v.achadosRepetidos) partes.push(plural(v.achadosRepetidos, 'repetido', 'repetidos'));
  return partes.length ? partes.join(', ') : null;
}
const EMAIL: Record<string, string> = {
  nao_precisa: 'Sem e-mail: nada novo crítico ou alto, nem corrigido que voltou.',
  pelo_hub: 'O aviso à DMS sai pela fila de achados do hub.',
  pendente: 'O e-mail à Diretoria ainda vai sair.',
  enviando: 'O e-mail à Diretoria está saindo.',
  enviado: 'E-mail à Diretoria enviado',
  parcial: 'E-mail à Diretoria: saiu para parte das pessoas',
  falhou: 'O e-mail à Diretoria falhou; a rotina tenta de novo (até 3 vezes).',
  sem_chave: 'O e-mail à Diretoria não saiu: falta a chave do Resend no servidor.',
};

function GavetaDaVolta({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const [v, setV] = useState<VoltaAberta | null>(null);
  const [erro, setErro] = useState('');
  const leitura = useRef(0);
  const ler = useCallback(async () => {
    const vez = ++leitura.current;
    setErro('');
    try {
      const r = (await distApi.vigiaCodigoVolta(id)) as VoltaAberta;
      if (vez === leitura.current) setV(r);
    } catch (e) {
      if (vez === leitura.current) setErro(mensagemDe(e, 'Não consegui abrir a volta.'));
    }
  }, [id]);
  useEffect(() => {
    void ler();
  }, [ler]);

  return (
    <Gaveta titulo={v ? `A volta de ${quando(v.iniciadaEm)}` : 'A volta do vigia'} aoFechar={aoFechar} media>
      <div className="space-y-4 text-sm">
        {!v && !erro && <p className="text-slate-400">Abrindo a volta…</p>}
        {erro && (
          <div className="space-y-2" role="alert">
            <p className="text-red-300">{erro}</p>
            <button type="button" className={NEUTRO} onClick={() => void ler()}>
              Tentar de novo
            </button>
          </div>
        )}
        {v && (
          <>
            <p className="flex flex-wrap gap-2">
              <Selo tom="neutro">{v.tipo === 'funda' ? 'Funda' : 'Curta'}</Selo>
              {v.falhas > 0 && <Selo tom="warn">{plural(v.falhas, 'falha do vigia', 'falhas do vigia')}</Selo>}
            </p>
            <Bloco titulo="O que olhou">
              {v.commits.length ? (
                <ul className="space-y-1 text-slate-200">
                  {v.commits.map((c) => (
                    <li key={c.sha} className="break-words">
                      <span className="font-mono">{c.sha.slice(0, 7)}</span> {c.titulo}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-300">Sem commit novo na main: a volta é o sinal de que o vigia está vivo.</p>
              )}
            </Bloco>
            <Bloco titulo="O que rodou">
              <ul className="space-y-1 text-slate-200">
                {v.ambiente && <li className="whitespace-pre-wrap break-words">{v.ambiente}</li>}
                {v.testes && (
                  <li>
                    Backend: {plural(v.testes.suites, 'suíte', 'suítes')}, <span className="font-mono">{v.testes.verdes.toLocaleString('pt-BR')}</span> testes verdes,{' '}
                    <span className="font-mono">{v.testes.falhas.toLocaleString('pt-BR')}</span> {v.testes.falhas === 1 ? 'falha' : 'falhas'}.
                  </li>
                )}
                {v.frontend && <li className="whitespace-pre-wrap break-words">Frontend: {v.frontend}</li>}
                {!v.ambiente && !v.testes && !v.frontend && <li className="text-slate-400">O vigia não disse o que rodou nesta volta.</li>}
              </ul>
            </Bloco>
            {v.regrasV && (
              <Bloco titulo="Regras V conferidas">
                <TextoDoVigia texto={v.regrasV} />
              </Bloco>
            )}
            {v.falhasDoVigia.length > 0 && (
              <Bloco titulo="Falhas do vigia">
                <ul className="list-disc space-y-1 pl-5 text-slate-200">
                  {v.falhasDoVigia.map((f, i) => (
                    <li key={`${i}-${f.slice(0, 20)}`} className="whitespace-pre-wrap break-words">
                      {f}
                    </li>
                  ))}
                </ul>
              </Bloco>
            )}
            {v.achados.length > 0 && (
              <Bloco titulo="Achados desta volta">
                <ul className="space-y-1.5">
                  {v.achados.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-1.5 text-slate-200">
                      <SeloDaGravidade g={a.gravidade} />
                      {a.tipo === 'suspeita' && <Selo tom="neutro">Suspeita</Selo>}
                      <SeloDaSituacao s={a.situacao} />
                      <span className="min-w-0 break-words">{a.titulo}</span>
                    </li>
                  ))}
                </ul>
              </Bloco>
            )}
            <Bloco titulo="Entrega">
              <p className="text-slate-200">
                Chegou às <span className="font-mono">{soHora(v.recebidaEm)}</span>, com a chave ligada.{' '}
                {plural(v.achadosNovos, 'achado novo', 'achados novos')}, {plural(v.achadosRepetidos, 'repetido', 'repetidos')}
                {v.achadosVoltaram ? `, ${v.achadosVoltaram} ${v.achadosVoltaram === 1 ? 'voltou' : 'voltaram'}` : ''}.
              </p>
              <p className="text-xs text-slate-300">
                {EMAIL[v.email] ?? v.email}
                {v.email === 'enviado' || v.email === 'parcial' ? ` às ${soHora(v.emailEm)}.` : ''}
              </p>
              {v.linkDaSessao && (
                <p className="mt-1 text-xs">
                  <LinkDeFora href={v.linkDaSessao}>Abrir a volta na nuvem da Anthropic ↗</LinkDeFora>
                </p>
              )}
            </Bloco>
            <Bloco titulo="O relatório inteiro (como o vigia escreveu)">{v.relatorio ? <TextoDoVigia texto={v.relatorio} /> : <p className="text-slate-400">A volta veio sem o relatório.</p>}</Bloco>
          </>
        )}
      </div>
    </Gaveta>
  );
}

export function ParteVoltas() {
  const [itens, setItens] = useState<VoltaDaLista[] | null>(null);
  const [proxima, setProxima] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);
  const leitura = useRef(0);

  const carregar = useCallback(async (antes: string | null) => {
    const vez = ++leitura.current;
    setLendo(true);
    setErro('');
    try {
      const r = (await distApi.vigiaCodigoVoltas(antes)) as { itens: VoltaDaLista[]; proxima: string | null };
      if (vez !== leitura.current) return;
      // A página seguinte soma ao que já está; a primeira troca a lista. A chave é o id: nada repete (V64).
      setItens((atual) => {
        if (!antes || !atual) return r.itens;
        const vistos = new Set(atual.map((x) => x.id));
        return [...atual, ...r.itens.filter((x) => !vistos.has(x.id))];
      });
      setProxima(r.proxima);
    } catch (e) {
      if (vez === leitura.current) setErro(mensagemDe(e, 'Não consegui ler as voltas do vigia.'));
    } finally {
      if (vez === leitura.current) setLendo(false);
    }
  }, []);

  useEffect(() => {
    void carregar(null);
  }, [carregar]);

  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-xs text-slate-300">
        Cada volta que o vigia entregou, a mais nova primeiro. A volta sem commit novo também aparece: é o sinal de que ele está vivo. Guardamos as voltas sem achado por 90 dias.
      </p>
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">
            {erro} {itens ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={() => void carregar(itens?.length ? proxima : null)}>
            Tentar de novo
          </button>
        </div>
      )}
      {!itens && !erro && <p className="text-sm text-slate-400">Carregando as voltas…</p>}
      {itens && itens.length === 0 && <p className={`${CARTAO} text-center text-sm text-slate-300`}>Nenhuma volta entregue ainda.</p>}
      {itens && itens.length > 0 && (
        <>
          <table className="hidden w-full table-fixed text-left text-sm lg:table">
            <caption className="sr-only">Voltas do vigia de código</caption>
            <thead className="text-xs text-slate-400">
              <tr className="border-b border-slate-800">
                <th scope="col" className="w-32 py-2 pr-3 font-medium">
                  Quando
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Volta
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  O que olhou
                </th>
                <th scope="col" className="w-40 px-3 py-2 font-medium">
                  Testes
                </th>
                <th scope="col" className="w-44 px-3 py-2 font-medium">
                  Achados
                </th>
                <th scope="col" className="w-24 py-2 pl-3 font-medium">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {itens.map((v) => (
                <tr key={v.id} className="border-b border-slate-800/70 align-top">
                  <td className="py-2.5 pr-3 font-mono text-slate-200">{quando(v.iniciadaEm)}</td>
                  <td className="px-3 py-2.5 text-slate-200">{v.tipo === 'funda' ? 'Funda' : 'Curta'}</td>
                  <td className="min-w-0 break-words px-3 py-2.5 text-slate-200">
                    <span className={v.semCommits ? 'text-slate-400' : undefined}>{oQueOlhou(v)}</span>
                    {v.falhas > 0 && <span className="block text-xs text-amber-200">⚠️ {plural(v.falhas, 'falha do vigia', 'falhas do vigia')}</span>}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-200">{testesEmTexto(v) ?? <span className="text-slate-500">—</span>}</td>
                  <td className="px-3 py-2.5 text-slate-200">{achadosEmTexto(v) ?? <span className="text-slate-500">—</span>}</td>
                  <td className="py-2.5 pl-3 text-right">
                    <button type="button" className={NEUTRO} onClick={() => setAberta(v.id)}>
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-2 lg:hidden">
            {itens.map((v) => (
              <li key={v.id} className={`${CARTAO} space-y-1.5`}>
                <p className="flex flex-wrap items-center gap-2 text-sm text-slate-100">
                  <span className="font-mono">{quando(v.iniciadaEm)}</span>
                  <Selo tom="neutro">{v.tipo === 'funda' ? 'Funda' : 'Curta'}</Selo>
                </p>
                <p className={`break-words text-sm ${v.semCommits ? 'text-slate-400' : 'text-slate-200'}`}>{oQueOlhou(v)}</p>
                {v.falhas > 0 && <p className="text-xs text-amber-200">⚠️ {plural(v.falhas, 'falha do vigia', 'falhas do vigia')}</p>}
                <p className="text-xs text-slate-300">
                  {testesEmTexto(v) ? <span className="font-mono">{testesEmTexto(v)}</span> : 'Sem testes'} · {achadosEmTexto(v) ?? 'sem achado'}
                </p>
                <button type="button" className={`${NEUTRO} w-full`} onClick={() => setAberta(v.id)}>
                  Abrir
                </button>
              </li>
            ))}
          </ul>
          {proxima && (
            <button type="button" className={NEUTRO} disabled={lendo} onClick={() => void carregar(proxima)}>
              {lendo ? 'Lendo…' : 'Ver mais voltas'}
            </button>
          )}
        </>
      )}
      {aberta && <GavetaDaVolta id={aberta} aoFechar={() => setAberta(null)} />}
    </div>
  );
}
