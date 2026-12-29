'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, getCategoria, handleApiError, podePerm } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { mandaAoFornecedor } from '@/lib/compras-prontas';
import { TOM_DA_FAIXA, TOM_DO_SELO } from '@/lib/diferencas-da-entrega';
import { fornecedorDaRecusa, nomeDoPedido, pedidoDoPe, type AcaoNoFornecedor, type FornecedorNaGaveta, type PedidoAoFornecedor } from '@/lib/fornecedores-das-compras';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, dataBr, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { ComoEleRecebe } from '@/components/cadastros/como-ele-recebe';
import { QuandoEntrega } from '@/components/cadastros/quando-entrega';
import { FotoGuardada } from '@/components/compras/campo-de-foto';
import { ehDoPin } from '@/components/compras/dialogo-com-pin';
import { OEnvio } from '@/components/compras/envio/envio';
import { Mandar } from '@/components/compras/envio/mandar';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, ComTelefone, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { avisarAMudanca } from './contato-pelas-compras';
import { DialogoDaHora, DialogoDaLicenca, DialogoDeTirarALicenca, DialogoDoContato, DialogoDoCriterio } from './dialogos';

// A GAVETA DO FORNECEDOR (protótipo `mockups/regem-compras-e-fornecedores.html`, "Fornecedores" › Abrir; CF-13 a CF-15): como ele entrega, com o dia e
// a hora de cada entrega, o que veio diferente, a licença sanitária, por onde ele recebe o pedido e por que a loja compra dele. O Regem mostra e
// avisa: quem pede, guarda e muda é a pessoa, e nada daqui segura uma compra. O que chega por mensagem nunca muda o cadastro.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; f: FornecedorNaGaveta };
type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
/** O que abre por cima da gaveta. */
type Aberto = 'licenca' | 'tirar' | 'hora' | 'criterio' | 'contato' | 'entrega' | 'recebe';
const RELER_MS = 5_000;
const naoAbriu = (e: unknown): Estado => ({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir este fornecedor agora.'), sumiu: e instanceof ApiError && e.status === 404 });

export function GavetaDoFornecedor({ id, nome, comoRecebe, voltarPara, aoFechar, aoMudar }: {
  id: string;
  nome: string;
  /** "Como ele recebe" existe para esta pessoa. */
  comoRecebe: boolean;
  voltarPara: string;
  aoFechar: () => void;
  /** Algo mudou no servidor: a lista relê. `noCadastro`: foi o contato, que o cadastro também mostra. */
  aoMudar: (noCadastro: boolean) => void;
}) {
  const base = useId();
  const idDoTopo = `${base}-topo`;
  const idDoRecado = `${base}-recado`;

  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [recado, setRecado] = useState<Recado | null>(null);
  const [fazendo, setFazendo] = useState<AcaoNoFornecedor | ''>('');
  const [aberto, setAberto] = useState<Aberto | null>(null);
  /** O recado que ficou pronto, na frente da pessoa antes de sair. */
  const [mandando, setMandando] = useState<{ tipo: 'licenca' | 'hora'; id: string } | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const f = estado.tipo === 'pronto' ? estado.f : null;
  const mudaAEntrega = getCategoria() !== 'supervisao';

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(() => apiCompras.fornecedor(id), (r) => setEstado({ tipo: 'pronto', f: r }), (e) => setEstado(naoAbriu(e)));
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  // Como está agora, sem apagar o que a pessoa lê: depois de uma recusa, e enquanto a mensagem ainda está saindo.
  const reler = useCallback(
    (aoFalhar?: () => void) =>
      void ler(
        () => apiCompras.fornecedor(id),
        (r) => setEstado({ tipo: 'pronto', f: r }),
        (e) => (e instanceof ApiError && e.status === 404 ? setEstado(naoAbriu(e)) : aoFalhar?.()),
      ),
    [id, ler],
  );
  const saindo = f?.recados.licenca?.situacao === 'mandando' || f?.recados.hora?.situacao === 'mandando';
  useEffect(() => (saindo ? lerComAbaVisivel(() => reler(), RELER_MS) : undefined), [saindo, reler]);

  const avisar = (r: Recado) => {
    setRecado(r);
    irPara(idDoRecado);
  };
  function mostrar(r: FornecedorNaGaveta, noCadastro = false) {
    ler.invalidar();
    setEstado({ tipo: 'pronto', f: r });
    setAberto(null);
    aoMudar(noCadastro);
  }
  /** A gaveta ficou para trás: fecha o que estiver por cima, diz o porquê e lê como está agora. */
  function ficouParaTras(r: Recado) {
    setAberto(null);
    aoMudar(true);
    reler();
    avisar(r);
  }
  /** O que mudou por cima da gaveta (os dias de entrega, a conta, a mensagem) aparece nela também. */
  function mudouPorCima(noCadastro = false) {
    aoMudar(noCadastro);
    reler(() => avisar({ tom: 'aviso', titulo: 'Não consegui atualizar este fornecedor agora.', texto: 'Feche e abra de novo para ver como ele ficou.' }));
  }

  /** Um passo que vai à porta. Lança só a recusa que a pessoa resolve onde está: o PIN, um campo, a rede que caiu antes de sair. */
  async function dar<T>(chamar: () => Promise<T>, depois: (r: T) => void): Promise<void> {
    try {
      const r = await chamar();
      setRecado(null);
      depois(r);
    } catch (e) {
      if (ehDoPin(e)) throw e;
      const recusa = e instanceof ApiError ? e : null;
      const agora = fornecedorDaRecusa(recusa?.details);
      if (agora) {
        mostrar(agora, true);
        return avisar({ tom: 'aviso', titulo: handleApiError(e, 'O cadastro dele mudou. Confira como está agora.') });
      }
      if (semResposta(e)) return ficouParaTras({ tom: 'critico', titulo: 'A resposta não chegou.', texto: 'Confira como ficou antes de tentar de novo.' });
      if (recusa && (recusa.status === 404 || recusa.status === 409)) return ficouParaTras({ tom: 'aviso', titulo: handleApiError(e, 'O cadastro dele mudou. Confira como está agora.') });
      throw e;
    }
  }
  /** Um passo que guarda e devolve o fornecedor como ficou. */
  const guardar = (chamar: () => Promise<FornecedorNaGaveta>, feito: string) =>
    dar(chamar, (r) => {
      mostrar(r);
      toast.success(feito);
      irPara(idDoTopo);
    });
  /** O passo de um toque, sem diálogo: a recusa aparece na própria gaveta. */
  async function noToque(qual: AcaoNoFornecedor, dado: () => Promise<void>) {
    if (fazendo) return;
    setFazendo(qual);
    setRecado(null);
    try {
      await dado();
    } catch (e) {
      avisar({ tom: 'critico', titulo: handleApiError(e, 'Não deu certo agora.') });
    } finally {
      setFazendo('');
    }
  }
  const prontoParaMandar = (tipo: 'licenca' | 'hora') => (r: { id: string }) => {
    setAberto(null);
    setMandando({ tipo, id: r.id });
  };
  const pedir = (qual: PedidoAoFornecedor) => {
    if (fazendo) return;
    if (qual === 'pedir_licenca') return void noToque(qual, () => dar(() => apiCompras.prepararRecado(id, 'licenca'), prontoParaMandar('licenca')));
    abrir('hora');
  };
  const dizerSeEAlimento = (vende: 'alimento' | 'outro') =>
    f && void noToque('ficha', () => guardar(() => apiCompras.mudarFicha(id, f.ficha.versao, { vende }), vende === 'outro' ? 'Anotado. A licença dele não pede mais você.' : 'Anotado. A licença dele volta a contar.'));
  function abrir(o: Aberto) {
    if (fazendo) return;
    setRecado(null);
    setAberto(o);
  }
  const fechar = () => setAberto(null);

  const pode = (a: AcaoNoFornecedor) => !!f?.acoes.includes(a);
  const noPe = f && pedidoDoPe(f);
  const botaoDoPedido = (qual: PedidoAoFornecedor, principal: boolean) => (
    <Button type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => pedir(qual)}>
      {fazendo === qual ? 'Um instante…' : f && nomeDoPedido(qual, f)}
    </Button>
  );
  const naParte = (rotulo: string, aoTocar: () => void, indo = false) => (
    <Button key={rotulo} type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal bg-card" disabled={!!fazendo} onClick={aoTocar}>{indo ? 'Um instante…' : rotulo}</Button>
  );
  const daMensagem = { manda: mandaAoFornecedor(getCategoria()), marca: pode('ficha'), aoMudar: () => mudouPorCima() };

  return (
    <>
      <Gaveta titulo={f?.nome ?? nome} aoFechar={aoFechar} voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
            {pode('contato') && <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => abrir('contato')}>Mudar o contato</Button>}
            {noPe && botaoDoPedido(noPe, true)}
          </>
        }>
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Carregando o fornecedor…</p>
            <SkeletonList rows={4} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="break-words">{estado.msg}</p>
            {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
          </div>
        )}
        {f && (
          <div className="space-y-4" data-fornecedor={f.situacoes.join(' ')}>
            <p className={`break-words text-sm ${texto2}`}>{f.vende ?? 'Nenhum produto do estoque está ligado a ele.'}</p>
            {recado && <Faixa id={idDoRecado} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
            <Faixa id={idDoTopo} tom={TOM_DA_FAIXA[f.topo.tom]} titulo={f.topo.titulo} texto={f.topo.texto} />

            <Secao titulo="Como entrega">
              <AsEntregas itens={f.entregas.itens} />
              <p className={`break-words text-xs ${texto2}`}>{f.entregas.frase}</p>
              <div className="flex flex-wrap gap-2">
                {mudaAEntrega && naParte('Quando entrega', () => abrir('entrega'))}
                {pode('pedir_hora') && noPe !== 'pedir_hora' && botaoDoPedido('pedir_hora', false)}
              </div>
              {f.recados.hora && <OEnvio e={f.recados.hora} {...daMensagem} />}
            </Secao>

            <OQueVeioDiferente diferencas={f.diferencas} />

            {(f.alimento.vende || f.licencaGuardada || pode('ficha')) && (
              <Secao titulo="Licença sanitária">
                <ALicenca f={f} />
                <div className="flex flex-wrap gap-2">
                  {pode('guardar_licenca') && naParte(f.licencaGuardada ? 'Trocar a licença' : 'Guardar a licença', () => abrir('licenca'))}
                  {pode('tirar_licenca') && naParte('Tirar esta licença', () => abrir('tirar'))}
                  {pode('ficha') && naParte(f.alimento.vende ? 'Não é alimento' : 'Vende alimento', () => dizerSeEAlimento(f.alimento.vende ? 'outro' : 'alimento'), fazendo === 'ficha')}
                </div>
                {f.recados.licenca && <OEnvio e={f.recados.licenca} {...daMensagem} />}
              </Secao>
            )}

            <PorOndeRecebe f={f} />

            <Secao titulo="Por que você compra dele">
              <p className={cn('whitespace-pre-wrap break-words text-sm', !f.ficha.criterio && texto2)}>{f.ficha.criterio ?? 'Ninguém escreveu ainda.'}</p>
              <p className={`break-words text-xs ${texto2}`}>A regra sanitária do país pede o critério de escolha por escrito (RDC 216/2004, item 4.7.1).</p>
              {pode('ficha') && naParte(f.ficha.criterio ? 'Mudar o critério' : 'Escrever o critério', () => abrir('criterio'))}
            </Secao>

            <Secao titulo="Só na tela">
              <p className="break-words text-sm">
                {comoRecebe
                  ? 'CNPJ, conta e chave Pix mudam em "Como ele recebe", só pelo presidente. Mensagem nenhuma muda isso.'
                  : 'O nome, o CNPJ e o contato dele só mudam aqui, na tela. Mensagem nenhuma muda isso.'}
              </p>
              {comoRecebe && naParte('Como ele recebe', () => abrir('recebe'))}
            </Secao>
          </div>
        )}
      </Gaveta>

      {mandando && (
        <Mandar tipo={mandando.tipo} itens={[{ id: mandando.id }]} voltarPara={idDoTopo}
          aoMandar={() => { setMandando(null); irPara(idDoTopo); mudouPorCima(); }}
          aoFechar={(mexeu) => {
            setMandando(null);
            if (mexeu) mudouPorCima();
          }} />
      )}
      {f && aberto === 'licenca' && <DialogoDaLicenca f={f} aoFechar={fechar} aoGuardar={(corpo) => guardar(() => apiCompras.guardarLicenca(id, corpo), 'Licença guardada.')} />}
      {f && aberto === 'tirar' && f.licencaGuardada && (
        <DialogoDeTirarALicenca f={f} aoFechar={fechar} aoTirar={() => guardar(() => apiCompras.tirarLicenca(id, f.licencaGuardada?.id ?? ''), 'Licença tirada do cadastro.')} />
      )}
      {f && aberto === 'hora' && (
        <DialogoDaHora f={f} titulo={nomeDoPedido('pedir_hora', f)} aoFechar={fechar} aoPedir={(hora) => dar(() => apiCompras.prepararRecado(id, 'hora', hora), prontoParaMandar('hora'))} />
      )}
      {f && aberto === 'criterio' && (
        <DialogoDoCriterio f={f} aoFechar={fechar} aoGuardar={(criterio) => guardar(() => apiCompras.mudarFicha(id, f.ficha.versao, { criterio }), criterio ? 'Critério guardado.' : 'Critério apagado.')} />
      )}
      {f && aberto === 'contato' && (
        <DialogoDoContato f={f} voltarPara={idDoTopo} aoFechar={fechar}
          aoMudar={(corpo) =>
            dar(() => apiCompras.mudarContato(id, corpo), (r) => {
              mostrar(r.fornecedor, true);
              avisarAMudanca(r);
              irPara(idDoTopo);
            })
          } />
      )}
      {aberto === 'entrega' && <QuandoEntrega id={id} nome={f?.nome ?? nome} aoFechar={fechar} aoMudar={() => mudouPorCima()} />}
      {aberto === 'recebe' && <ComoEleRecebe id={id} nome={f?.nome ?? nome} aoFechar={fechar} aoMudar={() => mudouPorCima(true)} />}
    </>
  );
}

const LINHA = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm';
const LISTA = 'divide-y divide-border rounded-md border border-border bg-card';

/** Da mais nova para a mais antiga. A hora é a do lançamento, e a frase embaixo diz isso. */
function AsEntregas({ itens }: { itens: FornecedorNaGaveta['entregas']['itens'] }) {
  if (!itens.length) return null;
  return (
    <ul className={LISTA} aria-label="As últimas entregas">
      {itens.map((e, i) => (
        <li key={i} className={LINHA}>
          <span className="min-w-0 break-words">
            <b className="font-mono">{e.dia}</b> {e.hora}
            {e.loja && <span className={`block text-xs ${texto2}`}>{e.loja}</span>}
          </span>
          <Selo tom={e.atrasou ? 'aviso' : 'ok'}>{e.selo}</Selo>
        </li>
      ))}
    </ul>
  );
}

function OQueVeioDiferente({ diferencas }: { diferencas: FornecedorNaGaveta['diferencas'] }) {
  if (!diferencas.length) return null;
  const abre = podePerm('estoque', 'ver');
  return (
    <Secao titulo="Diferenças">
      <ul className={LISTA}>
        {diferencas.map((d) => (
          <li key={d.id} className={LINHA}>
            <span className="min-w-0 flex-1 basis-40 break-words">
              <b className="block">{d.titulo}</b>
              <span className={`block text-xs ${texto2}`}>{d.produto} · {dataBr(d.dia)}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Selo tom={TOM_DO_SELO[d.tom]}>{d.selo}</Selo>
              {abre && (
                <Link href={`/operacao?aba=recebimento&diferenca=${encodeURIComponent(d.id)}`} aria-label={`Ver a diferença: ${d.titulo}, ${d.produto}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')}>
                  Ver
                </Link>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

function ALicenca({ f }: { f: FornecedorNaGaveta }) {
  const l = f.licencaGuardada;
  return (
    <>
      {f.alimento.vende ? (
        <Pares>
          <Par rotulo="Situação">
            <Selo tom={TOM_DO_SELO[f.licenca.tom]}>{f.licenca.nome}</Selo>
            {!l && f.licenca.sub && <span className={`block text-xs ${texto2}`}>{f.licenca.sub}</span>}
          </Par>
          {l && <Par rotulo="Vale até">{l.vale}</Par>}
          {l?.numero && <Par rotulo="Número">{l.numero}</Par>}
          {l && <Par rotulo="Guardou">{l.guardou}</Par>}
        </Pares>
      ) : (
        <p className="break-words text-sm">{f.alimento.disse ? 'Alguém da loja disse que o que ele vende não é alimento. A licença não é pedida.' : 'O que ele vende não é alimento. A licença não é pedida.'}</p>
      )}
      {l && <FotoGuardada nome="foto da licença" endereco={l.foto} />}
      {f.regraDaLicenca && <p className={`break-words text-xs ${texto2}`}>{f.regraDaLicenca}</p>}
    </>
  );
}

/** Para onde vai o pedido hoje. Com nenhum canal, o que falta para ir. */
function PorOndeRecebe({ f }: { f: FornecedorNaGaveta }) {
  const { nome, telefone, email } = f.contato;
  return (
    <Secao titulo="Por onde recebe">
      <Pares>
        {f.recebePor && (
          <Par rotulo="Contato">
            {f.recebePor.quem}
            <span className={`block text-xs ${texto2}`}>{f.recebePor.onde}</span>
          </Par>
        )}
        {!f.recebePor && nome && <Par rotulo="Contato">{nome}</Par>}
        {telefone && <Par rotulo="Telefone"><ComTelefone texto={telefone} /></Par>}
        {email && email !== f.recebePor?.onde && <Par rotulo="E-mail">{email}</Par>}
      </Pares>
      {!f.recebePor && !nome && !telefone && !email && <p className="break-words text-sm">Nenhum contato no cadastro.</p>}
      {!f.recebePor && f.semCanal.length > 0 && (
        <Faixa tom="aviso" titulo="O pedido ainda não sai pelo Regem para ele">
          {f.semCanal.map((s) => <span key={s} className="block break-words">{s}</span>)}
        </Faixa>
      )}
    </Secao>
  );
}
