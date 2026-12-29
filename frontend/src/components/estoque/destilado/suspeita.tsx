'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api, getCategoria, handleApiError, podePerm } from '@/lib/api';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { semFraseInterna } from '@/lib/api-compras-prontas';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { totemETvDaLeitura } from '@/lib/catalogo-gestao';
import { emLista } from '@/lib/compras-prontas';
import { FONTE_DA_SUSPEITA, canaisSemLeitura, comMedida, planoDaPausa, quantosProdutos, type EntradaDaSuspeita, type PlanoDaPausa, type SuspeitaDoDestilado } from '@/lib/destilado';
import { lerComFalha, ligadoDaLeitura } from '@/lib/leitura-dos-apps';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { chaveEmGrupos } from '@/lib/notas-compra';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { dataBr, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { FotoGuardada } from '@/components/compras/campo-de-foto';
import { Quadro } from '@/components/cozinha/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';

// "DESCONFIEI DESTA BEBIDA" (CF-12; protótipo `mockups/regem-compras-e-fornecedores.html`, "A bebida destilada" › Suspeita), na nuvem e no servidor
// da loja: o que fazer agora, o que já está guardado da entrada e a pausa do que leva a bebida. Quem avisa a Vigilância, a polícia e o Procon é
// a pessoa, e o Regem não diz o que há na garrafa: mostra de onde ela veio.

type Canais = Parameters<typeof planoDaPausa>[1];
const ONDE_SE_PAUSA = 'Delivery › Gestão do catálogo';
/** Os dias de venda que a gaveta mostra. O resto está na pasta. */
const DIAS_A_VISTA = 10;
const quandoEntrou = (e: EntradaDaSuspeita): string => `${dataBr(e.dia)} às ${e.hora}`;

export function Suspeita({ item, voltarPara, aoFechar }: { item: { id: string; nome: string }; voltarPara: string; aoFechar: () => void }) {
  const base = useId();
  const idDoTopo = `${base}-topo`;
  const idDoRecado = `${base}-recado`;
  const [s, setS] = useState<SuspeitaDoDestilado | null>(null);
  const [lendo, setLendo] = useState(true);
  const [recado, setRecado] = useState<{ texto: string; sumiu: boolean } | null>(null);
  /** A entrada que a pessoa escolheu. Nula: a última. */
  const [entrada, setEntrada] = useState<string | null>(null);
  const [canais, setCanais] = useState<Canais | null>(null);
  const [pausando, setPausando] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const lerOsCanais = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const podePausar = getCategoria() === 'presidente' || podePerm('loja');

  const carregar = useCallback(
    (qual: string | null) => {
      setLendo(true);
      void ler(
        () => api.suspeitaDoDestilado(item.id, qual ?? undefined),
        (r) => setS(r),
        (e) => setRecado({ texto: handleApiError(semFraseInterna(e), 'Não consegui abrir agora o que está guardado desta bebida.'), sumiu: e instanceof ApiError && e.status === 404 }),
        () => setLendo(false),
      );
    },
    [item.id, ler],
  );
  // Onde cada produto está à venda: a leitura que falha não vira "não está lá".
  const carregarCanais = useCallback(() => {
    setCanais(null);
    void lerOsCanais(
      () => Promise.all([lerComFalha(api.ifoodPeloOrzuni()), lerComFalha(api.precosNa99()), lerComFalha(api.canaisDoCatalogo())]),
      ([ifood, n99, outros]) => setCanais({ ifood: ligadoDaLeitura(ifood, 'ligado'), n99: ligadoDaLeitura(n99, 'ligado'), ...totemETvDaLeitura(outros) }),
    );
  }, [lerOsCanais]);
  useEffect(() => {
    carregar(null);
    if (podePausar) carregarCanais();
    return () => {
      ler.invalidar();
      lerOsCanais.invalidar();
    };
  }, [carregar, carregarCanais, ler, lerOsCanais, podePausar]);

  const trocarDeEntrada = (qual: string) => {
    setRecado(null);
    setEntrada(qual);
    carregar(qual);
  };
  const plano = s && canais && podePausar ? planoDaPausa(s.drinques, canais) : null;
  const aPausar = plano?.produtos.length ?? 0;

  /** Lança a recusa que fica no diálogo. */
  async function pausar(p: PlanoDaPausa) {
    try {
      const r = await api.pausarVarios(p.produtos);
      const n = r.mudaram.length;
      toast.success(n ? `${quantosProdutos(n)} ${n === 1 ? 'saiu' : 'saíram'} do ar.` : 'Já estava tudo fora do ar.');
      setPausando(false);
      setRecado(null);
      irPara(idDoTopo);
    } catch (e) {
      if (!semResposta(e)) throw e;
      setPausando(false);
      setRecado({ texto: 'A resposta não chegou. Confira em "Tirar do bar e do cardápio" como ficou, antes de tentar de novo.', sumiu: false });
      irPara(idDoRecado);
    } finally {
      carregar(entrada);
    }
  }
  async function baixar() {
    if (!s || baixando) return;
    setBaixando(true);
    setRecado(null);
    try {
      const { blob, nome } = await api.pastaDaSuspeita(item.id, s.escolhida ?? undefined);
      baixarAnexo(blob, nome);
      toast.success(s.escolhida ? 'Baixando a pasta com a nota, as fotos e as vendas.' : 'Baixando a pasta.');
    } catch (e) {
      setRecado({ texto: handleApiError(e, 'Não consegui montar a pasta agora.'), sumiu: false });
      irPara(idDoRecado);
    } finally {
      setBaixando(false);
    }
  }

  const rodape = (
    <>
      <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
      {s && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={baixando || lendo} onClick={() => void baixar()}>
          {baixando ? 'Montando a pasta…' : 'Baixar a pasta'}
        </Button>
      )}
      {aPausar > 0 && (
        <Button type="button" className={BOTAO_DO_PE} disabled={lendo} onClick={() => setPausando(true)}>
          {aPausar === 1 ? 'Pausar o produto' : `Pausar os ${aPausar} produtos`}
        </Button>
      )}
    </>
  );
  return (
    <Gaveta media titulo={`Desconfiei desta bebida: ${item.nome}`} aoFechar={aoFechar} voltarPara={voltarPara} rodape={rodape}>
      <div className="space-y-4">
        <Faixa id={idDoTopo} tom="critico" titulo="Pare de vender esta bebida agora" texto="Se alguém bebeu e passou mal, o pronto-socorro vem antes de tudo." />
        {recado && (
          <Faixa id={idDoRecado} tom="aviso" titulo={recado.texto} alerta>
            {!s && !recado.sumiu && (
              <Button type="button" variant="outline" size="sm" className="mt-2" disabled={lendo} onClick={() => { setRecado(null); carregar(entrada); }}>
                Tentar de novo
              </Button>
            )}
          </Faixa>
        )}
        {!s && lendo && <SkeletonList rows={5} />}
        {/* Sem a leitura, os passos continuam à vista: a pessoa não espera o Regem para parar de vender. */}
        {(s || !lendo) && <OsPassos s={s} plano={plano} lendoCanais={podePausar && !canais} podePausar={podePausar} aoLerDeNovo={carregarCanais} />}
        {s && <OQueEstaJunto s={s} lendo={lendo} escolhida={lendo ? entrada : s.escolhida} aoTrocar={trocarDeEntrada} />}
      </div>
      {pausando && s && plano && <DialogoDaPausa plano={plano} complementos={s.complementos} aoFechar={() => setPausando(false)} aoPausar={() => pausar(plano)} />}
    </Gaveta>
  );
}

function Passo({ titulo, children }: { titulo: string; children?: React.ReactNode }) {
  return (
    <li className="pl-1">
      <b className="block break-words">{titulo}</b>
      <div className="space-y-1 break-words">{children}</div>
    </li>
  );
}

function OsPassos({ s, plano, lendoCanais, podePausar, aoLerDeNovo }: {
  s: SuspeitaDoDestilado | null;
  plano: PlanoDaPausa | null;
  lendoCanais: boolean;
  podePausar: boolean;
  aoLerDeNovo: () => void;
}) {
  const nomes = s?.drinques.map((d) => d.nome) ?? [];
  const lote = s?.entradas.find((e) => e.id === s.escolhida)?.lote;
  return (
    <Secao titulo="O que fazer agora">
      <ol className="list-decimal space-y-3 pl-5 text-sm">
        <Passo titulo="Tirar do bar e do cardápio">
          {s && !nomes.length && !s.complementos.length && <p>Nenhum produto do cardápio leva esta bebida pela ficha técnica. Confira no bar se alguém a serve sem ficha.</p>}
          {nomes.length > 0 && <p>Está em {quantosProdutos(nomes.length)} do cardápio: {emLista(nomes)}.</p>}
          {plano && plano.jaPausados.length > 0 && (
            <p className="font-semibold">{plano.jaPausados.length === nomes.length ? 'Tudo já está fora do ar.' : `Já fora do ar: ${emLista(plano.jaPausados)}.`}</p>
          )}
          {s && s.complementos.length > 0 && <p>Também sai como complemento: {emLista(s.complementos)}. Pause em {ONDE_SE_PAUSA} › Complementos.</p>}
          {nomes.length > 0 && !podePausar && <p>Quem pausa é quem cuida do cardápio, em {ONDE_SE_PAUSA}.</p>}
          {nomes.length > 0 && lendoCanais && <p role="status" className={texto2}>Vendo onde cada um está à venda…</p>}
          {plano && plano.faltam.length > 0 && (
            <p>
              Não deu para ler agora se {canaisSemLeitura(plano.faltam)} {plano.faltam.length === 1 ? 'está ligado' : 'estão ligados'}.{' '}
              <button type="button" className="inline-flex min-h-10 items-center font-semibold underline underline-offset-2" onClick={aoLerDeNovo}>Ler de novo</button>
            </p>
          )}
        </Passo>
        <Passo titulo="Separar o lote com a etiqueta &quot;não usar&quot;">
          <p>Longe das outras garrafas.{lote ? ` É o lote ${lote}.` : ''}</p>
        </Passo>
        <Passo titulo="Guardar tudo, até a garrafa vazia">
          <p>É a prova. Não jogue fora e não devolva.</p>
        </Passo>
        <Passo titulo="Avisar a Vigilância Sanitária, a polícia, o Procon e o Ministério da Agricultura">
          <p>Quem liga é você.{s?.escolhida ? ' Os papéis já estão juntos.' : ''}</p>
        </Passo>
      </ol>
      <p className={`text-xs ${texto2}`}>
        Fonte:{' '}
        <a href={FONTE_DA_SUSPEITA.url} target="_blank" rel="noopener noreferrer" className="break-words underline underline-offset-2">{FONTE_DA_SUSPEITA.nome}</a>
      </p>
    </Secao>
  );
}

function OQueEstaJunto({ s, lendo, escolhida, aoTrocar }: { s: SuspeitaDoDestilado; lendo: boolean; escolhida: string | null; aoTrocar: (id: string) => void }) {
  const id = useId();
  const un = s.produto.unidade;
  const e = s.entradas.find((x) => x.id === s.escolhida);
  const dias = s.vendido.porDia.slice(-DIAS_A_VISTA).reverse();
  const aMais = s.vendido.porDia.length - dias.length;
  if (!e)
    return (
      <Secao titulo="O que já está junto">
        <Faixa tom="aviso" titulo="Nenhuma entrada com a nota guardada"
          texto="Ela entrou antes de alguém a marcar como destilada. Junte você a nota, as fotos da garrafa e a conversa com quem vendeu." />
        <p className="text-sm">No estoque agora: {comMedida(s.saldo, un)}.</p>
      </Secao>
    );
  return (
    <Secao titulo="O que já está junto">
      {s.entradas.length > 1 && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-entrada`}>De qual entrada você desconfia</Label>
          <Select id={`${id}-entrada`} value={escolhida ?? e.id} disabled={lendo} onChange={(ev) => aoTrocar(ev.target.value)}>
            {s.entradas.map((x) => (
              <option key={x.id} value={x.id}>{[quandoEntrou(x), comMedida(x.quantidade, un), x.vendedor, `lote ${x.lote}`].filter(Boolean).join(' · ')}</option>
            ))}
          </Select>
        </div>
      )}
      <div aria-busy={lendo} className="space-y-3">
        <Pares>
          <Par rotulo="Nota">
            {e.nota && <span className="block">Nº {e.nota}</span>}
            <span className="block font-mono text-xs">{chaveEmGrupos(e.chave)}</span>
          </Par>
          <Par rotulo="Quem vendeu">{e.vendedor ?? 'Não informado'}</Par>
          <Par rotulo="Entraram">{comMedida(e.quantidade, un)}</Par>
          <Par rotulo="Quem recebeu">{[e.recebeu, quandoEntrou(e)].filter(Boolean).join(', ')}</Par>
          <Par rotulo="Quem abriu a caixa">{e.pessoas.length ? emLista(e.pessoas) : 'Não informado'}</Par>
          <Par rotulo="Lote">{e.lote}</Par>
          <Par rotulo="Vendido desde então">
            {!s.vendido.porDia.length ? (
              'Nada, pelas vendas do Regem.'
            ) : (
              <>
                <span className="block font-semibold">{comMedida(s.vendido.total, un)}</span>
                <ul className="space-y-0.5">
                  {dias.map((v) => <li key={v.dia}>{dataBr(v.dia)}: {comMedida(v.quantidade, un)}</li>)}
                  {aMais > 0 && <li>E mais {aMais} {aMais === 1 ? 'dia' : 'dias'}, na pasta.</li>}
                </ul>
              </>
            )}
          </Par>
          <Par rotulo="No estoque agora">{comMedida(s.saldo, un)}</Par>
        </Pares>
        <div className="flex flex-wrap gap-3">
          <FotoGuardada nome="foto do lacre" endereco={e.fotoLacre} />
          <FotoGuardada nome="foto do rótulo com o lote" endereco={e.fotoRotulo} />
        </div>
      </div>
      <p className={`text-xs ${texto2}`}>Isto mostra de onde a bebida veio. Não diz se ela é segura: só uma análise responde isso.</p>
    </Secao>
  );
}

function DialogoDaPausa({ plano, complementos, aoFechar, aoPausar }: { plano: PlanoDaPausa; complementos: readonly string[]; aoFechar: () => void; aoPausar: () => Promise<void> }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const n = plano.produtos.length;
  async function enviar() {
    setEnviando(true);
    setErro('');
    try {
      await aoPausar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui pausar agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Quadro titulo={n === 1 ? 'Pausar o produto?' : `Pausar os ${n} produtos?`} botao="Pausar" pronto={n > 0} enviando={enviando} erro={erro}
      aoFechar={() => { if (!enviando) aoFechar(); }} aoEnviar={() => void enviar()}>
      <ul className="space-y-1.5">
        {plano.linhas.map((l) => (
          <li key={l.id} className="break-words"><b>{l.nome}</b>: {l.onde}</li>
        ))}
      </ul>
      {plano.faltam.length > 0 && (
        <Faixa tom="aviso" titulo={`Não deu para ler agora se ${canaisSemLeitura(plano.faltam)} ${plano.faltam.length === 1 ? 'está ligado' : 'estão ligados'}`}
          texto="Esta pausa não chega lá. Confira também no aplicativo." />
      )}
      {complementos.length > 0 && <p>{emLista([...complementos])} {complementos.length === 1 ? 'é complemento e fica' : 'são complementos e ficam'} de fora: pause em {ONDE_SE_PAUSA} › Complementos.</p>}
      <p>Para voltar a vender, é um por um, em {ONDE_SE_PAUSA}.</p>
    </Quadro>
  );
}
