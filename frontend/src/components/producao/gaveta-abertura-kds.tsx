'use client';

import { useId, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import {
  OPCOES_DA_ABERTURA,
  ROTULO_DO_CAMPO,
  ROTULO_DO_VALOR,
  camposDoTipo,
  oQueOCanalRecebe,
  oQueOFiltroEsconde,
  resumoDaAbertura,
  soAsEscolhas,
  type AberturaDoKds,
  type AberturaEscolhida,
  type CampoDaAbertura,
} from '@/lib/abertura-do-kds';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { EscolhaEmBotoes } from './escolha-em-botoes';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type TelaDeKds = { id: string; nome: string; escopo: string | null; unidadeId: string | null; abertura: AberturaDoKds | null };

const TIPO_DA_TELA: Record<string, string> = { producao: 'Preparo', despacho: 'Despacho', entrega: 'Entrega', avisos: 'Avisos' };
export const tipoDaTela = (escopo: string | null) => TIPO_DA_TELA[escopo ?? 'producao'] ?? 'Preparo';

// O que cada opção faz, com as palavras do ⚙ do KDS (só quando ajuda a decidir).
const AJUDA: Partial<Record<CampoDaAbertura, string>> = {
  canal: 'Os pedidos que este KDS recebe: só o balcão (com o salão, o totem e a retirada), só as entregas, ou tudo.',
  etapa: 'A etapa que fica escolhida no topo da tela.',
  ver: 'Um cartão por pedido, ou um cartão por item, somado.',
  itensIguais: 'No cartão, itens iguais um embaixo do outro ou somados numa linha.',
  dividir: 'Para duas pessoas na mesma tela: as senhas pares à esquerda e as ímpares à direita. O código do teclado também liga e desliga.',
  resumo: 'O painel ao lado com a soma do que falta produzir (só na visão por pedido).',
  letra: 'O botão de avançar fica com 48 px no mínimo em qualquer tamanho.',
  uso: 'Teclado: o campo da senha fica sempre pronto e o Enter avança o pedido. Toque: os pedidos avançam pelo botão do cartão.',
  som: 'O som do pedido novo e dos avisos. Cancelado e alterado continuam aparecendo na tela.',
};

// Os três blocos da gaveta. As opções que não valem para o tipo do KDS (despacho, entrega) somem sozinhas.
const BLOCOS: { titulo: string; nota: string; campos: { c: CampoDaAbertura; largo?: boolean }[] }[] = [
  {
    titulo: 'O que entra na tela',
    nota: 'Os filtros que ficam ligados quando o KDS abre.',
    campos: [{ c: 'canal', largo: true }, { c: 'filtroDelivery', largo: true }, { c: 'filtroBalcao', largo: true }, { c: 'etapa', largo: true }],
  },
  {
    titulo: 'Como mostra os pedidos',
    nota: 'Como os cartões aparecem.',
    campos: [{ c: 'ver' }, { c: 'itensIguais' }, { c: 'resumo' }, { c: 'dividir' }],
  },
  {
    titulo: 'Aparência e uso',
    nota: 'Para a distância e o jeito de usar de cada cozinha.',
    // A letra na largura toda (os quatro tamanhos numa linha); tema e som lado a lado; a forma de uso, com a explicação longa,
    // na largura toda.
    campos: [{ c: 'letra', largo: true }, { c: 'tema' }, { c: 'som' }, { c: 'uso', largo: true }],
  },
];

// A opção sem marca: ninguém escolheu aqui, e a tela do KDS usa a do aparelho (nada vai ao salvar).
const SEM_ESCOLHA = 'Sem escolha aqui: cada aparelho usa o que estiver nele.';

const opcoesDe = (c: CampoDaAbertura) =>
  (OPCOES_DA_ABERTURA[c] as readonly string[]).map((v) => ({ v, rotulo: (ROTULO_DO_VALOR[c] as Record<string, string>)[v] }));

/**
 * "Como o KDS … abre" (Configurações › Produção & KDS › Telas de KDS; pedido do dono, 02/12/2026). Larga e em blocos, cada
 * opção com o texto da própria tela do KDS. Salvar manda SÓ o que a pessoa escolheu ou mudou (o servidor soma ao que estava),
 * também na primeira vez: a opção que ninguém escolheu fica sem marca ("cada aparelho usa o dele") e não vai — antes a gaveta
 * partia dos padrões da tela e a primeira gravação levava todos, e o KDS do delivery passou a abrir em "Balcão / Salão" quando
 * o dono só mudou a etapa (ERR-1301). "Deixar o aparelho escolher" apaga a configuração — a tela volta a abrir como cada
 * aparelho guardou.
 */
export function GavetaAberturaKds({
  tela,
  nomeDaLoja,
  voltarPara,
  aoFechar,
  aoSalvar,
}: {
  tela: TelaDeKds;
  nomeDaLoja: string | null;
  voltarPara: string;
  aoFechar: () => void;
  aoSalvar: (abertura: AberturaDoKds | null) => void;
}) {
  const formId = useId();
  const campos = camposDoTipo(tela.escopo);
  const salva = soAsEscolhas(tela.abertura);
  // A gaveta parte do que está SALVO; a opção que ninguém escolheu fica sem marca (a tela do KDS usa a do aparelho — ERR-1301).
  const inicial = useMemo<AberturaEscolhida>(() => {
    const r: Record<string, unknown> = {};
    for (const c of campos) if ((salva as any)[c] !== undefined) r[c] = (salva as any)[c];
    return r as AberturaEscolhida;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tela.id]);
  const [escolhas, setEscolhas] = useState<AberturaEscolhida>(inicial);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [confirmarLimpar, setConfirmarLimpar] = useState(false);

  // Só o que a pessoa escolheu ou mudou em relação ao salvo — a opção sem marca nunca conta nem vai.
  const mudadas = campos.filter((c) => escolhas[c] !== undefined && escolhas[c] !== (salva as any)[c]);
  const pendentes = mudadas.length;
  const semEscolha = campos.filter((c) => escolhas[c] === undefined);
  const resumo = resumoDaAbertura(tela.escopo, { ...escolhas, em: '', por: null });
  const recebe = oQueOCanalRecebe(escolhas);
  const esconde = oQueOFiltroEsconde(escolhas);
  const mudar = (c: CampoDaAbertura, v: string) => setEscolhas((e) => ({ ...e, [c]: v }));

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando || !pendentes) return;
    setErro('');
    setSalvando(true);
    try {
      // Só as que mudaram, também na primeira vez (outra pessoa pode estar salvando outra opção — V82; a sem marca é do aparelho).
      const corpo: Record<string, unknown> = {};
      for (const c of mudadas) corpo[c] = escolhas[c];
      const r = await api.salvarKdsAbertura(tela.id, corpo as AberturaEscolhida);
      toast.success(`Salvo. O KDS ${tela.nome} passa a abrir assim; se estiver ligado, muda em instantes.`);
      aoSalvar(r.abertura);
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Não foi possível salvar. Tente de novo.');
      setSalvando(false);
    }
  }

  async function limpar() {
    setErro('');
    setSalvando(true);
    try {
      await api.salvarKdsAbertura(tela.id, null);
      toast.success(`Pronto. O KDS ${tela.nome} volta a abrir como cada aparelho escolher.`);
      setConfirmarLimpar(false);
      aoSalvar(null);
    } catch (err) {
      setConfirmarLimpar(false);
      setErro(err instanceof Error ? err.message : 'Não foi possível salvar. Tente de novo.');
      setSalvando(false);
    }
  }

  return (
    <Gaveta
      media
      titulo={`Como o KDS ${tela.nome} abre`}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className={`text-sm ${texto2}`} role="status">
            {pendentes
              ? `${pendentes} ${pendentes === 1 ? 'alteração ainda não salva' : 'alterações ainda não salvas'}`
              : tela.abertura
                ? 'Sem alterações'
                : 'Ainda não configurado'}
          </span>
          <div className="flex flex-wrap justify-end gap-2">
            {tela.abertura && (
              <Button type="button" variant="outline" onClick={() => setConfirmarLimpar(true)} disabled={salvando}>
                Deixar o aparelho escolher
              </Button>
            )}
            <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
              Cancelar
            </Button>
            <Button type="submit" form={formId} disabled={salvando || !pendentes}>
              {salvando ? 'Salvando…' : 'Salvar como este KDS abre'}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-5">
        <div className="space-y-2 rounded-lg border border-border bg-secondary/50 px-4 py-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Selo tom="info">{tipoDaTela(tela.escopo)}</Selo>
            {nomeDaLoja && <Selo>{nomeDaLoja}</Selo>}
            {tela.abertura ? (
              <span className={texto2}>
                Configurado{tela.abertura.por ? ` por ${tela.abertura.por}` : ''}
                {tela.abertura.em ? ` em ${dataHoraNaLoja(tela.abertura.em)}` : ''}.
              </span>
            ) : (
              <span className={texto2}>Hoje cada aparelho que abre este KDS usa o que foi escolhido nele.</span>
            )}
          </p>
          <p className="text-sm">
            Sempre que este KDS abrir, ele carrega o que estiver aqui. Na cozinha, mudar essas opções pede a <b>senha de um gerente</b> ou do
            presidente, e vale só até fechar a tela.
          </p>
        </div>

        {BLOCOS.map((b) => {
          const doBloco = b.campos.filter((x) => campos.includes(x.c));
          if (!doBloco.length) return null;
          return (
            <section key={b.titulo} className="space-y-4 rounded-lg border border-border p-4" aria-label={b.titulo}>
              <div>
                <h3 className="font-display text-base font-bold">{b.titulo}</h3>
                <p className={`text-sm ${texto2}`}>{b.nota}</p>
              </div>
              <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
                {doBloco.map(({ c, largo }, i) => (
                  <EscolhaEmBotoes
                    key={c}
                    nome={`${formId}-${c}`}
                    rotulo={ROTULO_DO_CAMPO[c]}
                    ajuda={escolhas[c] === undefined ? `${AJUDA[c] ? `${AJUDA[c]} ` : ''}${SEM_ESCOLHA}` : AJUDA[c]}
                    opcoes={opcoesDe(c)}
                    valor={escolhas[c] as string | undefined}
                    aoMudar={(v) => mudar(c, v)}
                    className={largo ? 'sm:col-span-2' : undefined}
                    focoInicial={b === BLOCOS[0] && i === 0}
                  />
                ))}
              </div>
              {b === BLOCOS[0] && recebe && (
                <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="note">
                  Este KDS recebe <b>{recebe}</b>. O canal decide para onde o pedido vai: o produto marcado num KDS do balcão e num do delivery
                  sai só no do canal do pedido, e o que nenhum KDS do canal marcou sai em papel. O que cada KDS marca fica no{' '}
                  <b>Direcionamento do catálogo</b> (Configurações › Direcionamento do catálogo).
                </p>
              )}
              {b === BLOCOS[0] && esconde.length > 0 && (
                <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="note">
                  Com estes filtros a tela não mostra {esconde.join(', ')}. Estes filtros <b>escondem</b>, não mandam o pedido para outro KDS:
                  os pedidos escondidos continuam na fila deste KDS, sem som.
                </p>
              )}
            </section>
          );
        })}

        <div className="rounded-lg border border-dashed border-border px-4 py-3 text-sm">
          <p>
            <b>Abre assim:</b> {resumo || 'como cada aparelho escolher'}
            {resumo && semEscolha.length > 0 ? ' · o resto, como cada aparelho escolher' : ''}
          </p>
          <p className={`mt-1 ${texto2}`}>
            Também é deste KDS, em outros lugares: os produtos e o lugar no fluxo e os avisos da tela (no ⚙ da própria tela do KDS), a ordem
            das etapas (Configurações › Rota da cozinha) e o mapa dos entregadores (Delivery › Mapa ao vivo).
          </p>
        </div>

        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">
            {erro}
          </p>
        )}
      </form>

      {confirmarLimpar && (
        <Dialogo
          alerta
          titulo="Deixar o aparelho escolher?"
          aoFechar={() => setConfirmarLimpar(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setConfirmarLimpar(false)} disabled={salvando} data-foco-inicial="">
                Não, manter
              </Button>
              <Button type="button" onClick={() => void limpar()} disabled={salvando}>
                {salvando ? 'Salvando…' : 'Sim, deixar o aparelho escolher'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            O KDS {tela.nome} deixa de abrir pela configuração daqui: cada aparelho volta a usar o que estiver escolhido nele, e a cozinha volta a
            mudar as opções sem a senha do gerente.
          </p>
        </Dialogo>
      )}
    </Gaveta>
  );
}
