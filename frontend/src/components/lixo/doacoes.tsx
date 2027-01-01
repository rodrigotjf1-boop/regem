'use client';

import { useEffect, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { ApiError, getColaboradorDaSessao, handleApiError } from '@/lib/api';
import { apiSobra } from '@/lib/api-o-lixo';
import { diaBr, emReais } from '@/lib/conciliacao';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from '@/lib/intencao-pendente';
import { loteDito, PEDE_RELER_O_LIXO, type Doacao } from '@/lib/o-lixo';
import { emQueUnidade, noCampo, quantidade, quantidadeEscrita, quantoVai } from '@/lib/quanto-preparar';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Escolha, Quadro } from '@/components/cozinha/pecas';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { Dica, Numero } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FiltroBusca, Filtros, hojeIso, ListaDados, NomeComApoio, semAcento, TituloLista, Vazio } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';

// AS DOAÇÕES DE ALIMENTO (QP-12): o que foi, quanto, para quem e quando. Só para banco de alimentos ou entidade. Saem do estoque por um movimento
// próprio e ficam fora da conta do desperdício. O que já venceu não se doa: quem recusa é o servidor, e a lista nem oferece o lote.

const ID = 'doacoes-titulo';
/** A gaveta no helper da intenção pendente: o reenvio sem resposta leva a mesma chave, e o servidor compara o que foi pedido. */
const TIPO_DA_DOACAO = 'doacao-de-alimento';

/** `loja` nula: o produto é de todas. */
export type ProdutoParaDoar = { id: string; nome: string; loja: string | null };
/** `lote`: a doação aberta na linha de um lote sai dele. */
export type DoacaoAberta = { loja: string; item: string; nome: string; unidade: string; lote?: { id: string; quanto: number } };

export function Doacoes({ produtos, vez, aoMudar }: { produtos: readonly ProdutoParaDoar[]; vez: number; aoMudar: () => void }) {
  const { l, carregar } = useLeitura(apiSobra.doacoes, vez, 'Não consegui ler as doações agora.');
  const [busca, setBusca] = useState('');
  const [registrando, setRegistrando] = useState(false);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as doações
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const { valores } = l.v;
  const lojas = l.v.lojas ?? [];
  const doacoes = l.v.doacoes ?? [];
  const procura = semAcento(busca);
  const vistas = doacoes.filter((d) => !procura || semAcento(`${d.nome} ${d.quemLevou} ${d.lojaNome}`).includes(procura));
  const hoje = hojeIso();
  return (
    <section aria-labelledby={ID} className="space-y-3">
      <TituloLista id={ID} titulo="Doações" total={doacoes.length} mostrando={vistas.length} um="doação" varios="doações" extra="últimos 90 dias">
        <Button type="button" onClick={() => setRegistrando(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Registrar doação
        </Button>
      </TituloLista>
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A lista abaixo é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Filtros>
        <FiltroBusca id="doacoes-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo produto ou por quem levou" />
      </Filtros>
      {!doacoes.length ? (
        <Vazio>
          Nenhuma doação registrada nos últimos 90 dias. O que vai sobrar e ainda está na validade pode ir para um banco de alimentos ou uma entidade.
        </Vazio>
      ) : !vistas.length ? (
        <Vazio aoLimpar={() => setBusca('')} />
      ) : (
        <ListaDados<Doacao>
          legenda="Doações de alimento registradas, com a quantidade e quem levou"
          linhas={vistas}
          chave={(d) => d.id}
          nome={(d) => d.nome}
          colunas={[
            { titulo: 'O que', classe: 'min-w-48', celula: (d) => <NomeComApoio nome={d.nome} apoio={lojas.length > 1 ? d.lojaNome : undefined} /> },
            { titulo: 'Quando', celula: (d) => <Numero>{diaBr(d.dia, hoje)}</Numero> },
            { titulo: 'Quantidade', celula: (d) => <Numero>{quantoVai(d.quanto, d.unidade)}</Numero> },
            { titulo: 'Quem levou', classe: 'min-w-40', celula: (d) => <span className="break-words">{d.quemLevou}</span> },
            ...(valores ? [{ titulo: 'Custo', celula: (d: Doacao) => (d.centavos === null ? 'Sem custo no cadastro' : <Numero>{emReais(d.centavos)}</Numero>) }] : []),
          ]}
        />
      )}
      <Dica>A doação sai do estoque e não entra na conta do que foi para o lixo.</Dica>
      {registrando && <RegistrarDoacao produtos={produtos} lojas={lojas} aoMudar={aoMudar} aoFechar={() => setRegistrando(false)} />}
    </section>
  );
}

/** A gaveta da doação: com o lote já escolhido, ou pelo produto. As duas confirmações são de quem entregou, e nascem em branco. */
export function RegistrarDoacao({ de, produtos = [], lojas = [], aoMudar, aoFechar }: {
  de?: DoacaoAberta;
  produtos?: readonly ProdutoParaDoar[];
  lojas?: readonly { id: string; nome: string }[];
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const id = useId();
  const [loja, setLoja] = useState(de?.loja ?? (lojas.length === 1 ? lojas[0].id : ''));
  const [item, setItem] = useState(de?.item ?? '');
  const [lote, setLote] = useState<string | null>(de?.lote?.id ?? null);
  const [texto, setTexto] = useState(de?.lote ? noCampo(de.lote.quanto) : '');
  const [quem, setQuem] = useState('');
  const [naValidade, setNaValidade] = useState(false);
  const [naTemperatura, setNaTemperatura] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const daLoja = produtos.filter((p) => p.loja === null || p.loja === loja);
  const [lotes, setLotes] = useState<{ de: string; lidos: Awaited<ReturnType<typeof apiSobra.lotes>> | null; falhou: string } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const procura = !de && loja && item ? `${loja}|${item}|${tentativa}` : '';
  useEffect(() => {
    if (!procura) return;
    let viva = true;
    setLotes({ de: procura, lidos: null, falhou: '' });
    apiSobra.lotes(loja, item).then(
      (lidos) => {
        if (!viva) return;
        setLotes({ de: procura, lidos, falhou: '' });
        setLote(lidos.lotes.length === 1 ? lidos.lotes[0].lote : null);
      },
      (e) => viva && setLotes({ de: procura, lidos: null, falhou: handleApiError(e, 'Não consegui ler os lotes deste produto agora.') }),
    );
    return () => {
      viva = false;
    };
    // `procura` já traz a loja, o produto e a tentativa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [procura]);
  const doProduto = lotes?.de === procura ? lotes : null;
  const podem = doProduto?.lidos?.lotes ?? [];
  const unidade = de?.unidade ?? doProduto?.lidos?.unidade ?? '';
  const lida = quantidadeEscrita(texto, unidade);
  const erroDaQuantidade = 'erro' in lida && texto.trim() ? lida.erro : undefined;
  const faltaOLote = !de && (!doProduto?.lidos || (podem.length > 0 && !lote));
  const pronto = !!loja && !!(de ?? daLoja.find((p) => p.id === item)) && 'valor' in lida && quem.trim().length >= 3 && naValidade && naTemperatura && !faltaOLote;

  const registrar = async () => {
    if (!pronto || enviando || !('valor' in lida)) return;
    setEnviando(true);
    setErro('');
    const corpo = { loja, item: de?.item ?? item, lote: lote ?? undefined, quanto: lida.valor, quemLevou: quem.trim(), naValidade: true, naTemperatura: true } as const;
    const armazem = sessaoDoNavegador();
    const chave = chaveDaIntencao(armazem, TIPO_DA_DOACAO, donoDaIntencao(getColaboradorDaSessao(), loja), corpo, uuid, { qualquerConteudo: true });
    try {
      await apiSobra.doar({ chave, ...corpo });
      liberarIntencao(armazem, TIPO_DA_DOACAO, chave);
      toast.success('Doação registrada.');
      aoMudar();
      aoFechar();
    } catch (e) {
      if (respostaDecidiu(e)) liberarIntencao(armazem, TIPO_DA_DOACAO, chave);
      // Sem resposta, a frase geral de "sem conexão" não diz o que importa aqui: tocar de novo não doa duas vezes.
      const naoDeu = 'Não consegui registrar agora. Confira a internet e toque de novo: a mesma doação não entra duas vezes.';
      setErro(e instanceof ApiError && e.status === 0 ? naoDeu : handleApiError(e, naoDeu));
      if (e instanceof ApiError && e.code && PEDE_RELER_O_LIXO.has(e.code)) {
        aoMudar();
        setTentativa((n) => n + 1);
      }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Quadro titulo="Doar" botao="Registrar a doação" pronto={pronto} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void registrar()}>
      {de ? (
        <p className="break-words">
          <b>{de.nome}</b>
        </p>
      ) : (
        <>
          {lojas.length > 1 && (
            <Campo id={`${id}-loja`} rotulo="Loja">
              <Select
                id={`${id}-loja`}
                value={loja}
                onChange={(e) => {
                  setLoja(e.target.value);
                  setItem('');
                  setLote(null);
                }}
              >
                <option value="" disabled>
                  Escolha
                </option>
                {lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
            </Campo>
          )}
          <Campo id={`${id}-item`} rotulo="O que foi doado">
            <Select
              id={`${id}-item`}
              value={item}
              disabled={!loja}
              onChange={(e) => {
                setItem(e.target.value);
                setLote(null);
              }}
            >
              <option value="" disabled>
                {loja ? 'Escolha' : 'Escolha a loja antes'}
              </option>
              {daLoja.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </Select>
          </Campo>
          {doProduto?.falhou && <Falhou msg={doProduto.falhou} tentar={() => setTentativa((n) => n + 1)} />}
          {doProduto && !doProduto.lidos && !doProduto.falhou && <p role="status">Lendo os lotes…</p>}
          {podem.length > 0 && <Escolha rotulo="De qual lote" opcoes={podem.map((l) => ({ id: l.lote, nome: loteDito(l, doProduto!.lidos!.unidade, hojeIso()) }))} valor={lote} aoMudar={setLote} />}
          {!!doProduto?.lidos?.vencido && (
            <Faixa tom="aviso" titulo="Vencido não se doa">
              {quantidade(doProduto.lidos.vencido, doProduto.lidos.unidade)} deste produto já {doProduto.lidos.vencido === 1 ? 'venceu' : 'venceram'}, e não {doProduto.lidos.vencido === 1 ? 'aparece' : 'aparecem'} acima.
            </Faixa>
          )}
        </>
      )}
      <Campo id={`${id}-quanto`} rotulo={unidade ? `Quanto, em ${emQueUnidade(unidade)}` : 'Quanto'} erro={erroDaQuantidade}>
        <Input
          id={`${id}-quanto`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="max-w-40 font-mono"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          {...ligado(`${id}-quanto`, { erro: erroDaQuantidade })}
        />
      </Campo>
      <Campo id={`${id}-quem`} rotulo="Quem levou" dica="O banco de alimentos ou a entidade. Não precisa de documento nem de telefone.">
        <Input id={`${id}-quem`} type="text" autoComplete="off" maxLength={120} placeholder="Ex.: Banco de alimentos" value={quem} onChange={(e) => setQuem(e.target.value)} {...ligado(`${id}-quem`, { dica: true })} />
      </Campo>
      <div className="space-y-2">
        <Marca id={`${id}-validade`} marcada={naValidade} aoMudar={setNaValidade}>
          Está dentro da validade da etiqueta
        </Marca>
        <Marca id={`${id}-temperatura`} marcada={naTemperatura} aoMudar={setNaTemperatura}>
          Ficou guardado na temperatura certa
        </Marca>
      </div>
      <Dica>Fica guardado o que foi, quanto e quem levou. Vencido não se doa.</Dica>
    </Quadro>
  );
}
