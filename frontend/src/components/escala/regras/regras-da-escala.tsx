'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Faixa } from '@/components/convocacao/pecas';
import { Dialogo } from '@/components/ui/sobreposto';
import { SkeletonList } from '@/components/ui/skeleton';
import { Filtros, FiltroBusca, FiltroSelect, Selo, SituacoesContadas, TituloLista, Vazio, semAcento, texto2 } from '@/components/ui/lista';
import { GavetaDaRegra } from './gaveta-da-regra';
import { origemDaRegra, valeDaRegra, type RegraDaEscala, type RegrasDaEscala } from '@/lib/regras-da-escala';
import { enderecoDaMontagem } from '@/lib/escala-montagem';

// ESCALAS › REGRAS DA ESCALA (fase E1; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Regras da escala", aprovado em
// 21/12/2026). O que vale sempre que a escala da loja for conferida (e montada, a partir da E2): as da loja, com a frase de quem
// disse e o que o Regem entendeu, e as da lei, com o cadeado. Presidente e gerente; quem decide é o servidor.

type Parte = 'valendo' | 'preferencias' | 'lei' | 'pausadas';
const PARTES: { chave: Parte; rotulo: string }[] = [
  { chave: 'valendo', rotulo: 'Valendo' },
  { chave: 'preferencias', rotulo: 'Preferências' },
  { chave: 'lei', rotulo: 'Da lei' },
  { chave: 'pausadas', rotulo: 'Pausadas' },
];
const parteDa = (r: RegraDaEscala): Parte => (r.situacao === 'pausada' ? 'pausadas' : r.forca === 'preferencia' ? 'preferencias' : 'valendo');
const mensagem = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

export function RegrasDaEscalaDaLoja({ gerente, podeMontar }: { gerente: boolean; podeMontar: boolean }) {
  const [dados, setDados] = useState<RegrasDaEscala | null>(null);
  const [erro, setErro] = useState<{ texto: string; escolherLoja: boolean } | null>(null);
  const [parte, setParte] = useState<Parte>('valendo');
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState('');
  const [gaveta, setGaveta] = useState<{ regra: RegraDaEscala | null; vez: number } | null>(null);
  const [excluindo, setExcluindo] = useState<RegraDaEscala | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  // O que aconteceu, acabado de anotar: a escala daqui para a frente pode precisar mudar (fase E3).
  const [anotado, setAnotado] = useState<string | null>(null);
  const leitura = useRef(0);

  const carregar = useCallback(async (): Promise<RegrasDaEscala | null> => {
    const minha = ++leitura.current;
    setErro(null);
    try {
      const r = await api.escalaRegrasDaLoja();
      if (minha === leitura.current) setDados(r);
      return r;
    } catch (e) {
      if (minha === leitura.current)
        setErro({ texto: mensagem(e, 'Não deu para ler as regras agora.'), escolherLoja: e instanceof ApiError && e.code === 'ESCOLHA_A_LOJA' });
      return null;
    }
  }, []);
  useEffect(() => {
    void carregar();
    return () => {
      leitura.current++;
    };
  }, [carregar]);

  const filtradas = useMemo(() => {
    const t = semAcento(busca.trim());
    return (dados?.regras ?? []).filter((r) => (!tipo || r.tipo === tipo) && (!t || semAcento(`${r.frase ?? ''} ${r.resumo ?? ''} ${r.nomeDoTipo}`).includes(t)));
  }, [dados, busca, tipo]);
  const lei = useMemo(() => {
    const t = semAcento(busca.trim());
    return (dados?.lei ?? []).filter((x) => !t || semAcento(x).includes(t));
  }, [dados, busca]);
  const daParte = (p: Parte) => (p === 'lei' ? [] : filtradas.filter((r) => parteDa(r) === p));
  const linhas = daParte(parte);
  const limpar = () => {
    setBusca('');
    setTipo('');
  };

  /** Abre a regra pela linha LIDA agora (com a versão de agora). */
  const abrir = (regra: RegraDaEscala | null) => setGaveta((g) => ({ regra, vez: (g?.vez ?? 0) + 1 }));

  async function abrirAtual(id: string) {
    const d = await carregar();
    const r = d?.regras.find((x) => x.id === id);
    if (r) abrir(r);
    else {
      setGaveta(null);
      if (d) toast.info('Esta regra foi excluída.');
    }
  }

  async function trocarSituacao(r: RegraDaEscala) {
    setOcupado(r.id);
    try {
      const pausar = r.situacao === 'valendo';
      await api.escalaMudarRegra(r.id, { versao: r.versao, situacao: pausar ? 'pausada' : 'valendo' });
      toast.success(pausar ? 'Regra pausada: a montagem e a conferência deixam de usar. A escala publicada não muda.' : 'A regra voltou a valer.');
    } catch (e) {
      toast.error(mensagem(e, 'Não deu para mudar a regra agora.'));
    } finally {
      setOcupado(null);
      await carregar();
    }
  }

  async function excluir(r: RegraDaEscala) {
    setOcupado(r.id);
    try {
      await api.escalaExcluirRegra(r.id, r.versao);
      toast.success('Regra excluída.');
      setExcluindo(null);
    } catch (e) {
      toast.error(mensagem(e, 'Não deu para excluir a regra agora.'));
      // Outra pessoa mudou ou excluiu: fecha para a pessoa ver como está antes de decidir de novo.
      if (e instanceof ApiError && (e.code === 'REGRA_MUDOU' || e.code === 'REGRA_NAO_ENCONTRADA')) setExcluindo(null);
    } finally {
      setOcupado(null);
      await carregar();
    }
  }

  if (erro && !dados)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
        <span className="min-w-0 flex-1 basis-56">
          {erro.escolherLoja ? (
            erro.texto
          ) : (
            <>
              <b className="block">Não deu para ler as regras agora.</b>
              {erro.texto}
            </>
          )}
        </span>
        <Button variant="outline" onClick={() => void carregar()}>
          Tentar de novo
        </Button>
      </div>
    );

  const total = dados?.regras.length ?? 0;
  return (
    <section className="space-y-4" aria-labelledby="regras-da-escala">
      <TituloLista
        id="regras-da-escala"
        titulo="Regras da escala"
        total={total}
        mostrando={parte === 'lei' ? total : linhas.length}
        um="regra"
        varios="regras"
        extra={dados?.loja.nome}
      >
        <Button type="button" onClick={() => abrir(null)} disabled={!dados || total >= (dados?.limite ?? 0)}>
          ＋ Nova regra
        </Button>
      </TituloLista>
      <p className={`max-w-3xl text-sm ${texto2}`}>
        O que vale sempre que a escala desta loja for montada ou conferida. Cada regra guarda o que foi dito e o que o Regem entendeu. As da lei já vêm prontas e não se
        desligam.
      </p>
      {gerente && (
        <p className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2 text-sm">
          Você vê as regras da sua loja. As suas mudanças valem para a sua loja, e o presidente vê quem mudou.
        </p>
      )}
      {anotado && (
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <Faixa tom="info" titulo="Anotado. A escala não mudou.">
              {anotado}. O Regem pode ver se a escala daqui para a frente precisa mudar, mexendo o mínimo.
            </Faixa>
          </div>
          <Link href={enderecoDaMontagem()} className={buttonVariants({ variant: 'default', size: 'sm' })}>
            Ver o que muda
          </Link>
          <Button type="button" size="sm" variant="outline" onClick={() => setAnotado(null)}>
            Deixar como está
          </Button>
        </div>
      )}
      {erro && dados && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          Não deu para atualizar a lista: ela pode estar atrasada.
          <Button size="sm" variant="outline" onClick={() => void carregar()}>
            Tentar de novo
          </Button>
        </div>
      )}
      {!dados ? (
        <SkeletonList rows={4} />
      ) : (
        <>
          <SituacoesContadas
            todas={{ rotulo: PARTES[0].rotulo, n: daParte('valendo').length }}
            opcoes={PARTES.slice(1).map((p) => ({ rotulo: p.rotulo, n: p.chave === 'lei' ? lei.length : daParte(p.chave).length }))}
            valor={parte === 'valendo' ? -1 : PARTES.findIndex((p) => p.chave === parte) - 1}
            aoMudar={(i) => setParte(i < 0 ? 'valendo' : PARTES[i + 1].chave)}
          />
          <Filtros emLinha>
            <FiltroBusca id="regras-escala-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar regra ou pessoa" />
            {parte !== 'lei' && (
              <FiltroSelect
                id="regras-escala-tipo"
                rotulo="Tipo"
                opcoes={[{ v: '', rotulo: 'Todos os tipos' }, ...dados.tipos.map((t) => ({ v: t.tipo, rotulo: t.nome }))]}
                valor={tipo}
                aoMudar={setTipo}
              />
            )}
          </Filtros>

          {parte === 'lei' ? (
            lei.length === 0 ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <ul className="space-y-2">
                {lei.map((t) => (
                  <li key={t}>
                    <Card className="flex flex-wrap items-start gap-2 p-3 text-sm">
                      <Lock className="mt-0.5 h-4 w-4 flex-none text-secondary-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 basis-56 break-words font-semibold">{t}</span>
                      <Selo tom="info">Da lei, não se desliga</Selo>
                    </Card>
                  </li>
                ))}
              </ul>
            )
          ) : total === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center">
              <p className="font-semibold">Nenhuma regra desta loja ainda.</p>
              <p className={`mt-1 text-sm ${texto2}`}>As {dados.lei.length} regras da lei já valem. Acrescente o que é só da sua loja: quem não folga junto, o mínimo de gente de cada dia, os dias sem folga.</p>
              <Button type="button" className="mt-3" onClick={() => abrir(null)}>
                ＋ Nova regra
              </Button>
            </div>
          ) : linhas.length === 0 ? (
            busca || tipo ? (
              <Vazio aoLimpar={limpar} />
            ) : (
              <Vazio>{parte === 'pausadas' ? 'Nenhuma regra pausada.' : parte === 'preferencias' ? 'Nenhuma preferência guardada.' : 'Nenhuma regra obrigatória valendo.'}</Vazio>
            )
          ) : (
            <ul className="space-y-2">
              {linhas.map((r) => (
                <li key={r.id}>
                  <Card className="flex flex-wrap items-start gap-3 p-3 sm:p-4">
                    <div className="min-w-0 flex-1 basis-64 space-y-1">
                      {r.frase && <p className="break-words font-semibold">&quot;{r.frase}&quot;</p>}
                      <p className={`break-words text-sm ${r.frase ? '' : 'font-semibold'}`}>
                        {r.frase ? 'O Regem entendeu: ' : ''}
                        <b>{r.nomeDoTipo}</b>
                        {r.resumo ? ` · ${r.resumo}` : ' · de uma versão mais nova do Regem: fica guardada, sem conferência aqui.'}
                      </p>
                      <p className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${texto2}`}>
                        <Selo tom={r.forca === 'preferencia' ? 'aviso' : 'neutro'}>{r.forca === 'preferencia' ? 'preferência' : 'obrigatória'}</Selo>
                        {valeDaRegra(r) && <span>{valeDaRegra(r)}</span>}
                        <span>{origemDaRegra(r)}</span>
                        {r.mudadoPorNome && r.mudadoPorNome !== r.criadoPorNome && <span>mudada por {r.mudadoPorNome}</span>}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {r.resumo && (
                        <>
                          <Button type="button" size="sm" variant="outline" aria-label={`Mudar a regra ${r.nomeDoTipo}: ${r.resumo}`} disabled={ocupado === r.id} onClick={() => abrir(r)}>
                            <Pencil className="h-4 w-4" aria-hidden="true" /> Mudar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={`${r.situacao === 'valendo' ? 'Pausar' : 'Voltar a valer'}: ${r.resumo}`}
                            disabled={ocupado === r.id}
                            onClick={() => void trocarSituacao(r)}
                          >
                            {r.situacao === 'valendo' ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                            {r.situacao === 'valendo' ? 'Pausar' : 'Voltar a valer'}
                          </Button>
                        </>
                      )}
                      <Button type="button" size="sm" variant="outline" aria-label={`Excluir a regra ${r.nomeDoTipo}: ${r.resumo ?? r.frase ?? ''}`} disabled={ocupado === r.id} onClick={() => setExcluindo(r)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" /> Excluir
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {gaveta && dados && (
        <GavetaDaRegra
          key={`regra-${gaveta.regra?.id ?? 'nova'}-${gaveta.vez}`}
          dados={dados}
          regra={gaveta.regra}
          aoFechar={() => setGaveta(null)}
          aoSalvar={(r, fato) => {
            setGaveta(null);
            setParte(r ? parteDa(r) : 'valendo');
            setAnotado(!podeMontar ? null : r ? (r.tipo === 'fato' && r.situacao === 'valendo' ? (r.resumo ?? null) : null) : (fato ?? null));
            limpar();
            void carregar();
          }}
          aoAbrirAtual={(id) => void abrirAtual(id)}
        />
      )}

      {excluindo && (
        <Dialogo
          titulo="Excluir esta regra?"
          alerta
          aoFechar={() => setExcluindo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setExcluindo(null)} disabled={ocupado === excluindo.id}>
                Cancelar
              </Button>
              <Button type="button" variant="destructive" onClick={() => void excluir(excluindo)} disabled={ocupado === excluindo.id}>
                {ocupado === excluindo.id ? 'Excluindo…' : 'Excluir'}
              </Button>
            </>
          }
        >
          <p className="break-words text-sm font-semibold">{excluindo.frase ? `"${excluindo.frase}"` : `${excluindo.nomeDoTipo} · ${excluindo.resumo ?? ''}`}</p>
          <p className={`mt-2 text-sm ${texto2}`}>A escala publicada não muda. A montagem e a conferência deixam de usar a regra. Fica no histórico.</p>
        </Dialogo>
      )}
    </section>
  );
}
